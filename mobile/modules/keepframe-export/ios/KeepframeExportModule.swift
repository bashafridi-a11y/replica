import AVFoundation
import ExpoModulesCore
import UIKit

// The render plan built by mobile/src/plan.ts.
struct PlanVideo: Decodable { let uri: String; let kind: String; let startMs: Double; let durationMs: Double; let inMs: Double; let speed: Double; let srcW: Double; let srcH: Double; let scale: Double; let x: Double; let y: Double; let rotation: Double; let opacity: Double }
struct PlanOverlay: Decodable { let clipId: String; let startMs: Double; let durationMs: Double }
struct PlanAudio: Decodable { let uri: String; let startMs: Double; let inMs: Double; let durationMs: Double; let speed: Double; let volume: Double; let fadeInMs: Double; let fadeOutMs: Double }
struct RenderPlan: Decodable { let width: Int; let height: Int; let fps: Int; let durationMs: Double; let background: String; let video: [PlanVideo]; let overlays: [PlanOverlay]; let audio: [PlanAudio] }

enum ExportError: LocalizedError {
  case message(String)
  var errorDescription: String? { if case .message(let m) = self { return m }; return nil }
}

private func ms(_ v: Double) -> CMTime { CMTime(value: CMTimeValue(v.rounded()), timescale: 1000) }
private func url(_ s: String) -> URL { s.hasPrefix("file://") || s.contains("://") ? URL(string: s)! : URL(fileURLWithPath: s) }
private func hexColor(_ hex: String) -> CGColor {
  var v: UInt64 = 0
  Scanner(string: hex.replacingOccurrences(of: "#", with: "")).scanHexInt64(&v)
  return CGColor(red: CGFloat((v >> 16) & 0xff) / 255, green: CGFloat((v >> 8) & 0xff) / 255, blue: CGFloat(v & 0xff) / 255, alpha: 1)
}

public class KeepframeExportModule: Module {
  private var session: AVAssetExportSession?
  private var timer: Timer?

  public func definition() -> ModuleDefinition {
    Name("KeepframeExport")
    Events("onProgress")

    AsyncFunction("exportVideo") { (planJson: String, overlays: [String: String], outputPath: String, promise: Promise) in
      Task {
        do {
          let plan = try JSONDecoder().decode(RenderPlan.self, from: Data(planJson.utf8))
          let out = try await self.run(plan: plan, overlays: overlays, outputPath: outputPath)
          promise.resolve(out)
        } catch {
          promise.reject("E_EXPORT", error.localizedDescription)
        }
      }
    }

    Function("cancel") { self.session?.cancelExport() }
  }

  /// A black clip of the full length: the base video track, so photo-only projects and gaps still export.
  private func blankVideo(seconds: Double) async throws -> URL {
    let file = FileManager.default.temporaryDirectory.appendingPathComponent("kf-blank-\(UUID().uuidString).mp4")
    let writer = try AVAssetWriter(outputURL: file, fileType: .mp4)
    let input = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: 64, AVVideoHeightKey: 64])
    let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA, kCVPixelBufferWidthKey as String: 64, kCVPixelBufferHeightKey as String: 64])
    writer.add(input)
    writer.startWriting()
    writer.startSession(atSourceTime: .zero)
    var buffer: CVPixelBuffer?
    CVPixelBufferCreate(nil, 64, 64, kCVPixelFormatType_32BGRA, nil, &buffer)
    guard let pb = buffer else { throw ExportError.message("Could not make a blank frame") }
    CVPixelBufferLockBaseAddress(pb, [])
    memset(CVPixelBufferGetBaseAddress(pb), 0, CVPixelBufferGetDataSize(pb))
    CVPixelBufferUnlockBaseAddress(pb, [])
    let frames = Int(ceil(seconds)) + 1 // one frame a second is plenty for black
    for i in 0...frames {
      while !input.isReadyForMoreMediaData { try await Task.sleep(nanoseconds: 2_000_000) }
      adaptor.append(pb, withPresentationTime: CMTime(value: CMTimeValue(i), timescale: 1))
    }
    input.markAsFinished()
    await writer.finishWriting()
    if writer.status != .completed { throw ExportError.message(writer.error?.localizedDescription ?? "Could not make a blank clip") }
    return file
  }

  private func run(plan: RenderPlan, overlays: [String: String], outputPath: String) async throws -> String {
    let W = CGFloat(plan.width), H = CGFloat(plan.height)
    let total = ms(plan.durationMs)
    let comp = AVMutableComposition()

    // base: black for the whole length
    let blank = AVURLAsset(url: try await blankVideo(seconds: plan.durationMs / 1000))
    guard let baseSrc = try await blank.loadTracks(withMediaType: .video).first,
          let base = comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) else { throw ExportError.message("Could not prepare the video") }
    try base.insertTimeRange(CMTimeRange(start: .zero, duration: total), of: baseSrc, at: .zero)

    // main track video clips, in order
    guard let vTrack = comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) else { throw ExportError.message("Could not prepare the video") }
    let top = AVMutableVideoCompositionLayerInstruction(assetTrack: vTrack)
    let bottom = AVMutableVideoCompositionLayerInstruction(assetTrack: base)
    bottom.setTransform(CGAffineTransform(scaleX: W / 64, y: H / 64), at: .zero)
    top.setOpacity(0, at: .zero)
    for v in plan.video where v.kind == "video" {
      let asset = AVURLAsset(url: url(v.uri))
      guard let src = try await asset.loadTracks(withMediaType: .video).first else { continue }
      let at = ms(v.startMs)
      let srcRange = CMTimeRange(start: ms(v.inMs), duration: ms(v.durationMs * v.speed))
      if vTrack.timeRange.end < at { vTrack.insertEmptyTimeRange(CMTimeRange(start: vTrack.timeRange.end, duration: at - vTrack.timeRange.end)) }
      try vTrack.insertTimeRange(srcRange, of: src, at: at)
      if abs(v.speed - 1) > 0.001 { vTrack.scaleTimeRange(CMTimeRange(start: at, duration: srcRange.duration), toDuration: ms(v.durationMs)) }
      // fit the (oriented) frame into the output, then the clip's own scale and offset
      let natural = try await src.load(.naturalSize)
      let pref = try await src.load(.preferredTransform)
      let oriented = natural.applying(pref)
      let ow = abs(oriented.width), oh = abs(oriented.height)
      let fit = min(W / ow, H / oh) * CGFloat(v.scale)
      let tx = W / 2 + CGFloat(v.x) - ow * fit / 2
      let ty = H / 2 + CGFloat(v.y) - oh * fit / 2
      top.setTransform(pref.concatenating(CGAffineTransform(scaleX: fit, y: fit)).concatenating(CGAffineTransform(translationX: tx, y: ty)), at: at)
      top.setOpacity(Float(v.opacity), at: at)
      top.setOpacity(0, at: at + ms(v.durationMs))
    }

    // sound: each clip on its own track, with volume and fades
    var params: [AVMutableAudioMixInputParameters] = []
    for a in plan.audio {
      let asset = AVURLAsset(url: url(a.uri))
      guard let src = try await asset.loadTracks(withMediaType: .audio).first,
            let t = comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else { continue }
      let at = ms(a.startMs)
      let srcRange = CMTimeRange(start: ms(a.inMs), duration: ms(a.durationMs * a.speed))
      try t.insertTimeRange(srcRange, of: src, at: at)
      if abs(a.speed - 1) > 0.001 { t.scaleTimeRange(CMTimeRange(start: at, duration: srcRange.duration), toDuration: ms(a.durationMs)) }
      let p = AVMutableAudioMixInputParameters(track: t)
      let vol = Float(a.volume)
      p.setVolume(vol, at: .zero)
      if a.fadeInMs > 0 { p.setVolumeRamp(fromStartVolume: 0, toEndVolume: vol, timeRange: CMTimeRange(start: at, duration: ms(a.fadeInMs))) }
      if a.fadeOutMs > 0 { p.setVolumeRamp(fromStartVolume: vol, toEndVolume: 0, timeRange: CMTimeRange(start: at + ms(a.durationMs - a.fadeOutMs), duration: ms(a.fadeOutMs))) }
      params.append(p)
    }
    let mix = AVMutableAudioMix()
    mix.inputParameters = params

    let instruction = AVMutableVideoCompositionInstruction()
    instruction.timeRange = CMTimeRange(start: .zero, duration: total)
    instruction.backgroundColor = hexColor(plan.background)
    instruction.layerInstructions = [top, bottom]

    // photos and text: Core Animation layers shown only during their time range
    let parent = CALayer()
    parent.frame = CGRect(x: 0, y: 0, width: W, height: H)
    parent.isGeometryFlipped = true // top-left origin, like the app
    let videoLayer = CALayer()
    videoLayer.frame = parent.frame
    parent.addSublayer(videoLayer)
    func timed(_ layer: CALayer, startMs: Double, durationMs: Double) {
      layer.opacity = 0
      let show = CABasicAnimation(keyPath: "opacity")
      show.fromValue = 1
      show.toValue = 1
      show.beginTime = startMs <= 0 ? AVCoreAnimationBeginTimeAtZero : startMs / 1000
      show.duration = durationMs / 1000
      show.isRemovedOnCompletion = true
      layer.add(show, forKey: "show")
    }
    for v in plan.video where v.kind == "image" {
      guard let img = UIImage(contentsOfFile: url(v.uri).path)?.cgImage else { continue }
      let iw = CGFloat(img.width), ih = CGFloat(img.height)
      let fit = min(W / iw, H / ih) * CGFloat(v.scale)
      let l = CALayer()
      l.contents = img
      l.frame = CGRect(x: W / 2 + CGFloat(v.x) - iw * fit / 2, y: H / 2 + CGFloat(v.y) - ih * fit / 2, width: iw * fit, height: ih * fit)
      timed(l, startMs: v.startMs, durationMs: v.durationMs)
      parent.addSublayer(l)
    }
    for o in plan.overlays {
      guard let file = overlays[o.clipId], let img = UIImage(contentsOfFile: url(file).path)?.cgImage else { continue }
      let l = CALayer()
      l.contents = img
      l.frame = parent.frame
      timed(l, startMs: o.startMs, durationMs: o.durationMs)
      parent.addSublayer(l)
    }

    let vc = AVMutableVideoComposition()
    vc.renderSize = CGSize(width: W, height: H)
    vc.frameDuration = CMTime(value: 1, timescale: CMTimeScale(plan.fps))
    vc.instructions = [instruction]
    vc.animationTool = AVVideoCompositionCoreAnimationTool(postProcessingAsVideoLayer: videoLayer, in: parent)

    let outURL = url(outputPath)
    try? FileManager.default.removeItem(at: outURL)
    guard let session = AVAssetExportSession(asset: comp, presetName: AVAssetExportPresetHighestQuality) else { throw ExportError.message("This device can't export video") }
    session.outputURL = outURL
    session.outputFileType = .mp4
    session.videoComposition = vc
    session.audioMix = mix
    session.audioTimePitchAlgorithm = .spectral // keep voices at their pitch when sped up
    session.shouldOptimizeForNetworkUse = true
    self.session = session
    await MainActor.run {
      self.timer = Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] _ in
        self?.sendEvent("onProgress", ["progress": session.progress])
      }
    }
    await session.export()
    await MainActor.run { self.timer?.invalidate() }
    switch session.status {
    case .completed: return outURL.absoluteString
    case .cancelled: throw ExportError.message("cancelled")
    default: throw ExportError.message(session.error?.localizedDescription ?? "Export failed")
    }
  }
}

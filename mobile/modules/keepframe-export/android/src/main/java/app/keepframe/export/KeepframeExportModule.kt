package app.keepframe.export

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.media3.common.Effect
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.ChannelMixingAudioProcessor
import androidx.media3.common.audio.ChannelMixingMatrix
import androidx.media3.common.audio.SonicAudioProcessor
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.BitmapOverlay
import androidx.media3.effect.MatrixTransformation
import androidx.media3.effect.OverlayEffect
import androidx.media3.effect.OverlaySettings
import androidx.media3.effect.Presentation
import androidx.media3.effect.SpeedChangeEffect
import androidx.media3.effect.StaticOverlaySettings
import androidx.media3.transformer.Composition
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.EditedMediaItemSequence
import androidx.media3.transformer.Effects
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.ProgressHolder
import androidx.media3.transformer.Transformer
import com.google.common.collect.ImmutableList
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONObject
import java.io.File

/** A full-frame image shown only between start and end (composition time, microseconds). */
@UnstableApi
private class TimedOverlay(private val bitmap: Bitmap, private val startUs: Long, private val endUs: Long) : BitmapOverlay() {
  override fun getBitmap(presentationTimeUs: Long): Bitmap = bitmap
  override fun getOverlaySettings(presentationTimeUs: Long): OverlaySettings =
    StaticOverlaySettings.Builder().setAlphaScale(if (presentationTimeUs in startUs until endUs) 1f else 0f).build()
}

@UnstableApi
class KeepframeExportModule : Module() {
  private var transformer: Transformer? = null
  private val main = Handler(Looper.getMainLooper())

  override fun definition() = ModuleDefinition {
    Name("KeepframeExport")
    Events("onProgress")

    AsyncFunction("exportVideo") { planJson: String, overlays: Map<String, String>, outputPath: String, promise: Promise ->
      main.post {
        try {
          start(JSONObject(planJson), overlays, outputPath, promise)
        } catch (e: Exception) {
          promise.reject("E_EXPORT", e.message ?: "Export failed", e)
        }
      }
    }

    Function("cancel") { main.post { transformer?.cancel() } }
  }

  private fun path(uri: String): String = if (uri.startsWith("file://")) Uri.parse(uri).path!! else uri

  private fun volume(v: Float): AudioProcessor = ChannelMixingAudioProcessor().apply {
    putChannelMixingMatrix(ChannelMixingMatrix.create(1, 1).scaleBy(v))
    putChannelMixingMatrix(ChannelMixingMatrix.create(2, 2).scaleBy(v))
  }

  private fun speed(s: Float): AudioProcessor = SonicAudioProcessor().apply { setSpeed(s); setPitch(1f) }

  private fun start(plan: JSONObject, overlays: Map<String, String>, outputPath: String, promise: Promise) {
    val w = plan.getInt("width")
    val h = plan.getInt("height")
    val fps = plan.getInt("fps")
    val context = appContext.reactContext ?: throw IllegalStateException("No context")

    // main track: clips (and photos) in order, each fitted into the frame then scaled and moved
    val video = plan.getJSONArray("video")
    val mainItems = ImmutableList.builder<EditedMediaItem>()
    val audioByClip = plan.getJSONArray("audio")
    for (i in 0 until video.length()) {
      val v = video.getJSONObject(i)
      val dur = v.getDouble("durationMs")
      val sp = v.getDouble("speed").toFloat()
      val image = v.getString("kind") == "image"
      val item = if (image) {
        MediaItem.Builder().setUri(v.getString("uri")).setImageDurationMs(dur.toLong()).build()
      } else {
        val inMs = v.getDouble("inMs").toLong()
        MediaItem.Builder().setUri(v.getString("uri")).setClippingConfiguration(
          MediaItem.ClippingConfiguration.Builder().setStartPositionMs(inMs).setEndPositionMs(inMs + (dur * sp).toLong()).build(),
        ).build()
      }
      val scale = v.getDouble("scale").toFloat()
      val tx = (2 * v.getDouble("x") / w).toFloat()
      val ty = (-2 * v.getDouble("y") / h).toFloat()
      val effects = mutableListOf<Effect>(Presentation.createForWidthAndHeight(w, h, Presentation.LAYOUT_SCALE_TO_FIT))
      if (scale != 1f || tx != 0f || ty != 0f) effects.add(MatrixTransformation { Matrix().apply { postScale(scale, scale); postTranslate(tx, ty) } })
      val audio = mutableListOf<AudioProcessor>()
      if (!image && sp != 1f) {
        effects.add(SpeedChangeEffect(sp))
        audio.add(speed(sp))
      }
      // the clip's own sound volume comes from the plan's audio entry for the same source and start
      var vol = 0f
      for (j in 0 until audioByClip.length()) {
        val a = audioByClip.getJSONObject(j)
        if (a.getString("uri") == v.getString("uri") && a.getDouble("startMs") == v.getDouble("startMs")) vol = a.getDouble("volume").toFloat()
      }
      if (vol != 1f) audio.add(volume(vol))
      val b = EditedMediaItem.Builder(item).setEffects(Effects(audio, effects)).setRemoveAudio(image || vol <= 0f)
      if (image) b.setFrameRate(fps)
      mainItems.add(b.build())
    }
    val mainSeq = EditedMediaItemSequence.Builder(mainItems.build()).experimentalSetForceAudioTrack(true).build()

    // music: audio-only items placed with gaps on a second sequence
    val musicSeq = EditedMediaItemSequence.Builder()
    var cursorMs = 0.0
    var hasMusic = false
    val mainUris = (0 until video.length()).map { video.getJSONObject(it).getString("uri") }.toSet()
    val audios = (0 until audioByClip.length()).map { audioByClip.getJSONObject(it) }.filter { it.getString("uri") !in mainUris }.sortedBy { it.getDouble("startMs") }
    for (a in audios) {
      val start = a.getDouble("startMs")
      if (start > cursorMs) musicSeq.addGap(((start - cursorMs) * 1000).toLong())
      val dur = a.getDouble("durationMs")
      val sp = a.getDouble("speed").toFloat()
      val inMs = a.getDouble("inMs").toLong()
      val item = MediaItem.Builder().setUri(a.getString("uri")).setClippingConfiguration(
        MediaItem.ClippingConfiguration.Builder().setStartPositionMs(inMs).setEndPositionMs(inMs + (dur * sp).toLong()).build(),
      ).build()
      val procs = mutableListOf<AudioProcessor>()
      if (sp != 1f) procs.add(speed(sp))
      procs.add(volume(a.getDouble("volume").toFloat()))
      musicSeq.addItem(EditedMediaItem.Builder(item).setRemoveVideo(true).setEffects(Effects(procs, emptyList())).build())
      cursorMs = start + dur
      hasMusic = true
    }

    // text: full-frame PNGs over the whole composition, each visible in its own time range
    val textOverlays = mutableListOf<TimedOverlay>()
    val ov = plan.getJSONArray("overlays")
    for (i in 0 until ov.length()) {
      val o = ov.getJSONObject(i)
      val file = overlays[o.getString("clipId")] ?: continue
      val bmp = BitmapFactory.decodeFile(path(file)) ?: continue
      val s = (o.getDouble("startMs") * 1000).toLong()
      textOverlays.add(TimedOverlay(bmp, s, s + (o.getDouble("durationMs") * 1000).toLong()))
    }
    val compEffects = if (textOverlays.isEmpty()) Effects.EMPTY else Effects(emptyList(), listOf(OverlayEffect(ImmutableList.copyOf(textOverlays))))
    val sequences = if (hasMusic) listOf(mainSeq, musicSeq.build()) else listOf(mainSeq)
    val composition = Composition.Builder(sequences).setEffects(compEffects).build()

    File(path(outputPath)).delete()
    val t = Transformer.Builder(context)
      .setVideoMimeType(MimeTypes.VIDEO_H264)
      .setAudioMimeType(MimeTypes.AUDIO_AAC)
      .addListener(object : Transformer.Listener {
        override fun onCompleted(composition: Composition, exportResult: ExportResult) {
          transformer = null
          promise.resolve("file://" + path(outputPath))
        }
        override fun onError(composition: Composition, exportResult: ExportResult, exportException: ExportException) {
          transformer = null
          promise.reject("E_EXPORT", exportException.message ?: "Export failed", exportException)
        }
      })
      .build()
    transformer = t
    t.start(composition, path(outputPath))
    val holder = ProgressHolder()
    main.post(object : Runnable {
      override fun run() {
        val tr = transformer ?: return
        if (tr.getProgress(holder) == Transformer.PROGRESS_STATE_AVAILABLE) sendEvent("onProgress", mapOf("progress" to holder.progress / 100.0))
        main.postDelayed(this, 250)
      }
    })
  }
}

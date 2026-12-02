// AI eraser, main side: the LaMa model file (downloaded once), and processing jobs. Main decodes each frame at full
// size, the renderer repaints the areas with the model (onnxruntime-web, WebAssembly) and sends the frame back, and
// main encodes the processed copy of the clip (sound copied from the original). Photos come back as a PNG.
import { ChildProcess, spawn } from 'child_process';
import crypto from 'crypto';
import { app, net } from 'electron';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { EraseArea } from '../shared/erase';
import { eraseKey, inpaintFrame, LAMA_SIZE } from '../shared/inpaint';
import { uid } from '../shared/timeline';
import type { FrameLayer, MediaAsset } from '../shared/types';
import { AAC, workingVideoArgs } from './encoders';
import { FrameReader } from './exporter';
import { FFMPEG, run } from './ffmpeg';
import { decodeMatrix } from './media';

// LaMa ("big-lama"), Apache-2.0, ONNX export from the original PyTorch model (advimman/lama)
export const LAMA = {
  file: 'lama_fp32.onnx',
  url: 'https://huggingface.co/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx',
  mb: 208,
  // pinned from the release workflow's download (2026-12-01, 208044816 bytes)
  sha256: '1faef5301d78db7dda502fe59966957ec4b79dd64e16f03ed96913c7a4eb68d6',
};
const modelPath = () => path.join(process.env.KEEPFRAME_MODELS || path.join(app.getPath('userData'), 'models'), LAMA.file); // KEEPFRAME_MODELS: tests
const stub = () => process.env.KEEPFRAME_INPAINT_STUB === '1'; // tests: a stand-in model in the renderer

/**
 * The model run natively in main (onnxruntime-node: all CPU cores, plus CoreML on Apple Silicon and DirectML on
 * Windows). Null where there is no native build (Intel Macs): the renderer's WebAssembly runner is used instead.
 */
type Model = (image: Float32Array, mask: Float32Array) => Promise<Float32Array>;
let native: Promise<Model | null> | null = null;
function nativeModel(file: string): Promise<Model | null> {
  native ??= (async () => {
    let ort: typeof import('onnxruntime-node');
    try {
      ort = await import('onnxruntime-node');
    } catch {
      return null;
    }
    const providers: string[] = process.platform === 'darwin' && process.arch === 'arm64' ? ['coreml', 'cpu'] : process.platform === 'win32' ? ['dml', 'cpu'] : ['cpu'];
    const opts = { intraOpNumThreads: Math.max(1, os.cpus().length - 1), graphOptimizationLevel: 'all' as const };
    let session: import('onnxruntime-node').InferenceSession;
    try {
      session = await ort.InferenceSession.create(file, { ...opts, executionProviders: providers });
    } catch {
      session = await ort.InferenceSession.create(file, { ...opts, executionProviders: ['cpu'] }); // GPU provider unavailable
    }
    const maskName = session.inputNames.find((x) => /mask/i.test(x)) ?? session.inputNames[1];
    const imageName = session.inputNames.find((x) => x !== maskName) ?? session.inputNames[0];
    return async (image, mask) => {
      const r = await session.run({
        [imageName]: new ort.Tensor('float32', image, [1, 3, LAMA_SIZE, LAMA_SIZE]),
        [maskName]: new ort.Tensor('float32', mask, [1, 1, LAMA_SIZE, LAMA_SIZE]),
      });
      return r[session.outputNames[0]].data as Float32Array;
    };
  })();
  native.catch(() => (native = null));
  return native;
}
/** Tests: fills with the average colour outside the mask (same as the renderer's stand-in). */
const stubModel: Model = async (image, mask) => {
  const n = LAMA_SIZE * LAMA_SIZE;
  const sum = [0, 0, 0];
  let k = 0;
  for (let i = 0; i < n; i++) if (!mask[i]) { sum[0] += image[i]; sum[1] += image[n + i]; sum[2] += image[2 * n + i]; k++; }
  const out = new Float32Array(3 * n);
  for (let c = 0; c < 3; c++) out.fill(sum[c] / Math.max(1, k), c * n, (c + 1) * n);
  return out;
};

/** True when main can run the model itself (the fast path). */
export async function hasNativeInpaint(): Promise<boolean> {
  if (stub()) return process.env.KEEPFRAME_INPAINT_STUB_NATIVE !== '0';
  if (process.env.KEEPFRAME_NO_NATIVE_AI === '1') return false; // tests: behave like an Intel Mac (no native runtime)
  const f = modelPath();
  return fs.existsSync(f) && !!(await nativeModel(f).catch(() => null));
}

export function inpaintStatus(): { ready: boolean; mb: number; stub: boolean; file?: string } {
  if (stub()) return { ready: true, mb: LAMA.mb, stub: true };
  const f = modelPath();
  return fs.existsSync(f) ? { ready: true, mb: LAMA.mb, stub: false, file: f } : { ready: false, mb: LAMA.mb, stub: false };
}

/**
 * The AI eraser model (LaMa) is Apache-2.0, but it was trained on Places365, whose terms allow only non-commercial
 * research. Until that's cleared, it's switched off in the app; tests switch it on with KEEPFRAME_ALLOW_RESEARCH_MODELS.
 */
export const researchModelsAllowed = () => process.env.KEEPFRAME_ALLOW_RESEARCH_MODELS === '1';

export async function downloadInpaintModel(onProgress: (p: number) => void): Promise<void> {
  if (!researchModelsAllowed()) throw new Error('The AI eraser is not available in this version.');
  const dest = modelPath();
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const part = `${dest}.part`;
  const res = await net.fetch(LAMA.url);
  if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}). Check your internet connection.`);
  const total = Number(res.headers.get('content-length')) || LAMA.mb * 1048576;
  const out = fs.createWriteStream(part);
  let got = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    got += value.length;
    if (!out.write(value)) await new Promise((r) => out.once('drain', r));
    onProgress(Math.min(0.999, got / total));
  }
  await new Promise<void>((r, j) => out.end((e?: Error | null) => (e ? j(e) : r())));
  // an ONNX file is a protobuf whose first field is the IR version (tag 0x08)
  const head = Buffer.alloc(1);
  const fd = fs.openSync(part, 'r');
  fs.readSync(fd, head, 0, 1, 0);
  fs.closeSync(fd);
  const sha = await new Promise<string>((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(part).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
  if (head[0] !== 0x08 || sha !== LAMA.sha256) {
    fs.rmSync(part, { force: true });
    throw new Error('The downloaded model is not valid (it does not match the expected file). Try again.');
  }
  fs.renameSync(part, dest);
  onProgress(1);
}

interface Job {
  image: boolean;
  file: string;
  matrix: string;
  reader: FrameReader | null;
  enc: ChildProcess | null;
  done: Promise<number>;
  err: string;
  out: string;
  tmp: string;
  w: number;
  h: number;
  fps: number;
  last: Uint8Array | null; // photos: the one processed frame
}
const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

export class InpaintJobs {
  private jobs = new Map<string, Job>();

  async begin(asset: MediaAsset, dir: string, key: string) {
    if (!asset.hasVideo) throw new Error('This clip has no picture');
    fs.mkdirSync(dir, { recursive: true });
    const image = asset.kind === 'image';
    const w = even(Math.min(image ? 2048 : 1920, asset.width));
    const h = even((w * asset.height) / asset.width);
    const fps = image ? 1 : Math.min(60, Math.max(1, asset.fps || 30));
    const frames = image ? 1 : Math.max(1, Math.round((asset.durationMs / 1000) * fps));
    const tag = Buffer.from(key).toString('base64url').slice(-10);
    const out = path.join(dir, `${asset.id}.erased-${tag}.${image ? 'png' : 'mp4'}`);
    const tmp = `${out}.part.${image ? 'png' : 'mp4'}`;
    const matrix = decodeMatrix(asset);
    let enc: ChildProcess | null = null;
    let done: Promise<number> = Promise.resolve(0);
    const job: Job = { image, file: asset.path, matrix, reader: null, enc: null, done, err: '', out, tmp, w, h, fps, last: null };
    if (!image) {
      job.reader = new FrameReader(asset.path, 0, fps, w, h, matrix);
      const video = await workingVideoArgs('variant', w, h, fps);
      enc = spawn(FFMPEG(), [
        '-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${w}x${h}`, '-r', String(fps), '-i', 'pipe:0',
        '-i', asset.path, '-map', '0:v', ...(asset.hasAudio ? ['-map', `1:a:${asset.audioStream ?? 0}`, '-c:a', AAC(), '-b:a', '192k'] : ['-an']),  ...video, '-shortest', '-movflags', '+faststart', tmp,
      ], { windowsHide: true });
      done = new Promise((r) => enc!.on('close', (c) => r(c ?? -1)));
      enc.stderr!.on('data', (d: Buffer) => (job.err = (job.err + d.toString()).slice(-2000)));
      enc.stdin!.on('error', () => {});
      job.enc = enc;
      job.done = done;
    }
    const id = uid('inp');
    this.jobs.set(id, job);
    return { jobId: id, frames, width: w, height: h, fps };
  }

  private get(id: string) {
    const j = this.jobs.get(id);
    if (!j) throw new Error('cancelled');
    return j;
  }

  async frame(id: string, n: number): Promise<FrameLayer | null> {
    const j = this.get(id);
    if (j.image) {
      const r = await run(FFMPEG(), ['-hide_banner', '-loglevel', 'error', '-nostdin', '-i', j.file, '-frames:v', '1', '-vf', `scale=${j.w}:${j.h}:flags=bicubic:in_color_matrix=${j.matrix},format=rgba`, '-f', 'rawvideo', 'pipe:1']);
      const bytes = j.w * j.h * 4;
      return r.code === 0 && r.stdout.length >= bytes ? { w: j.w, h: j.h, data: new Uint8Array(r.stdout.subarray(0, bytes)) } : null;
    }
    const data = await j.reader!.frameAt((n * 1000) / j.fps);
    return data ? { w: j.w, h: j.h, data } : null;
  }

  async write(id: string, rgba: Uint8Array) {
    const j = this.get(id);
    if (rgba.length !== j.w * j.h * 4) throw new Error('frame size mismatch');
    if (j.image) {
      j.last = rgba;
      return;
    }
    if (!j.enc!.stdin!.write(Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength))) await new Promise<void>((r) => j.enc!.stdin!.once('drain', () => r()));
  }

  async finish(id: string): Promise<string> {
    const j = this.get(id);
    this.jobs.delete(id);
    if (j.image) {
      if (!j.last) throw new Error('Nothing was processed');
      const r = await new Promise<number>((resolve) => {
        const p = spawn(FFMPEG(), ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${j.w}x${j.h}`, '-i', 'pipe:0', '-frames:v', '1', j.tmp], { windowsHide: true });
        p.on('close', (c) => resolve(c ?? -1));
        p.stdin!.end(Buffer.from(j.last!.buffer, j.last!.byteOffset, j.last!.byteLength));
      });
      if (r !== 0) throw new Error('Could not save the processed photo');
    } else {
      j.enc!.stdin!.end();
      const code = await j.done;
      j.reader!.close();
      if (code !== 0) {
        fs.rmSync(j.tmp, { force: true });
        throw new Error(`Could not save the processed clip: ${j.err.trim().split('\n').pop()}`);
      }
    }
    fs.renameSync(j.tmp, j.out);
    return j.out;
  }

  /** The fast path: decode, repaint and encode here in main. */
  async runNative(asset: MediaAsset, dir: string, areas: EraseArea[], onProgress: (p: number) => void, cancelled: () => boolean): Promise<{ key: string; file: string }> {
    const run = stub() ? stubModel : await nativeModel(modelPath());
    if (!run) throw new Error('The fast AI eraser is not available on this computer');
    const key = eraseKey(areas);
    const job = await this.begin(asset, dir, key);
    try {
      for (let n = 0; n < job.frames; n++) {
        if (cancelled()) throw new Error('cancelled');
        const f = await this.frame(job.jobId, n);
        if (!f) break;
        await inpaintFrame(f.data, f.w, f.h, areas, run);
        await this.write(job.jobId, f.data);
        onProgress((n + 1) / job.frames);
      }
      return { key, file: await this.finish(job.jobId) };
    } catch (e) {
      this.cancel(job.jobId);
      throw e;
    }
  }

  cancel(id: string) {
    const j = this.jobs.get(id);
    if (!j) return;
    this.jobs.delete(id);
    j.reader?.close();
    j.enc?.kill('SIGKILL');
    setTimeout(() => fs.rmSync(j.tmp, { force: true }), 300);
  }
}

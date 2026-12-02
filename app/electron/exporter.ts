// Frame-based export. Main decodes exactly the source frames each output frame needs;
// the renderer composites them with the same WebGL compositor as the preview and
// streams RGBA back; ffmpeg encodes it with the pre-rendered audio.

import { expandCompounds } from '../shared/compound';
import { chapters, ffmetadata } from '../shared/chapters';
import { disclosureMetadata } from '../shared/disclosure';
import { ChildProcess, spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { maxScale } from '../shared/anim';
import { buildAudio } from '../shared/audio';
import { describeFrame, frameLayers, LayerDesc, sourceKey } from '../shared/frame';
import { exportSize } from '../shared/layout';
import { findClip, projectDuration, uid } from '../shared/timeline';
import type { ExportSettings, FrameLayer, Project } from '../shared/types';
import { AAC, detectEncoders } from './encoders';
import { FFMPEG, FFPROBE, run } from './ffmpeg';
import { decodeMatrix } from './media';
export { detectEncoders };
import { LOUDNESS_TARGETS, normalizeLoudness, STALL_MS, verifyExport, withTimeout, writeWithTimeout } from './verify';

/** Sequential decoder of one file from a start time, at a fixed rate and size. */
export class FrameReader {
  private proc: ChildProcess;
  private chunks: Buffer[] = [];
  private bytes = 0;
  private ended = false;
  private waiter: (() => void) | null = null;
  private index = -1; // index of `last`
  private last: Uint8Array | null = null;
  readonly frameBytes: number;

  constructor(readonly file: string, readonly startMs: number, readonly rate: number, readonly w: number, readonly h: number, matrix = 'auto') {
    this.frameBytes = w * h * 4;
    this.proc = spawn(
      FFMPEG(),
      ['-hide_banner', '-loglevel', 'error', '-nostdin', '-ss', (startMs / 1000).toFixed(4), '-i', file, '-an',
        '-vf', `fps=${rate},scale=${w}:${h}:flags=bicubic:in_color_matrix=${matrix},format=rgba`, '-f', 'rawvideo', 'pipe:1'],
      { windowsHide: true },
    );
    this.proc.stdout!.on('data', (d: Buffer) => {
      this.chunks.push(d);
      this.bytes += d.length;
      if (this.bytes > this.frameBytes * 4) this.proc.stdout!.pause(); // backpressure
      this.waiter?.();
    });
    const end = () => {
      this.ended = true;
      this.waiter?.();
    };
    this.proc.stdout!.on('end', end);
    this.proc.on('error', end);
  }

  private async nextFrame(): Promise<Uint8Array | null> {
    while (this.bytes < this.frameBytes && !this.ended) {
      this.proc.stdout!.resume();
      await new Promise<void>((r) => (this.waiter = r));
      this.waiter = null;
    }
    if (this.bytes < this.frameBytes) return null;
    const all = Buffer.concat(this.chunks);
    const frame = new Uint8Array(all.subarray(0, this.frameBytes));
    const rest = all.subarray(this.frameBytes);
    this.chunks = rest.length ? [rest] : [];
    this.bytes = rest.length;
    if (this.bytes <= this.frameBytes * 2) this.proc.stdout!.resume();
    return frame;
  }

  /** Frame nearest to `ms` (must not go backwards). */
  async frameAt(ms: number): Promise<Uint8Array | null> {
    const want = Math.max(0, Math.round(((ms - this.startMs) / 1000) * this.rate));
    while (this.index < want) {
      const f = await this.nextFrame();
      if (!f) break; // past the end: hold the last frame
      this.last = f;
      this.index++;
    }
    return this.last;
  }

  canServe(ms: number) {
    const idx = Math.round(((ms - this.startMs) / 1000) * this.rate);
    return idx >= this.index && idx - this.index < this.rate * 3; // forward and not too far
  }

  close() {
    this.proc.kill('SIGKILL');
  }
}

interface Job {
  id: string;
  project: Project;
  fps: number;
  frames: number;
  w: number;
  h: number;
  k: number;
  outPath: string;
  tmpOut: string;
  dir: string;
  enc: ChildProcess;
  encErr: string;
  encDone: Promise<number>;
  readers: Map<string, FrameReader>;
  images: Map<string, FrameLayer>;
  failed: string | null;
  format?: 'mp4' | 'gif' | 'audio';
  durationMs?: number;
  sound?: boolean;
  brightest?: number; // brightest sampled pixel among rendered frames
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

const sizeCache = new Map<string, { w: number; h: number; fps: number }>();
async function videoSize(file: string) {
  let s = sizeCache.get(file);
  if (!s) {
    const r = await run(FFPROBE(), ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,r_frame_rate', '-of', 'csv=p=0', file]);
    const [w, h, fr] = r.stdout.toString().trim().split(',');
    const [a, b] = fr.split('/').map(Number);
    s = { w: Number(w), h: Number(h), fps: Math.max(1, Math.round(a / (b || 1))) };
    sizeCache.set(file, s);
  }
  return s;
}

// ---------- encoders ----------

const isSoftware = (enc: string) => enc === 'libx264' || enc === 'libx265' || enc === 'libopenh264';

/** Master files: ProRes (LT / 422 / HQ) or DNxHR (LB / SQ / HQ), 4:2:2, with uncompressed sound. */
export function masterArgs(s: ExportSettings): { video: string[]; pixFmt: string } {
  if (s.codec === 'dnxhr') {
    const profile = { low: 'dnxhr_lb', recommended: 'dnxhr_sq', high: 'dnxhr_hq' }[s.quality];
    return { video: ['-c:v', 'dnxhd', '-profile:v', profile], pixFmt: 'yuv422p' };
  }
  const profile = { low: '1', recommended: '2', high: '3' }[s.quality]; // LT, 422, HQ
  return { video: ['-c:v', 'prores_ks', '-profile:v', profile, '-vendor', 'apl0'], pixFmt: 'yuv422p10le' };
}

function encoderArgs(enc: string, s: ExportSettings, w: number, h: number): string[] {
  const crf = { low: 28, recommended: 21, high: 17 }[s.quality] + (enc === 'libx265' ? 4 : 0);
  if (enc === 'libopenh264') {
    // no CRF in OpenH264: aim for a bitrate by pixel rate
    const mbps = ((w * h * s.fps) / (1920 * 1080 * 30)) * { low: 5, recommended: 10, high: 16 }[s.quality];
    return ['-c:v', enc, '-b:v', `${Math.max(1, mbps).toFixed(1)}M`, '-allow_skip_frames', '0'];
  }
  if (isSoftware(enc)) return ['-c:v', enc, '-preset', 'medium', '-crf', String(crf), ...(enc === 'libx265' ? ['-tag:v', 'hvc1'] : [])];
  // hardware: target a bitrate by pixel rate
  const mbps = ((w * h * s.fps) / (1920 * 1080 * 30)) * { low: 5, recommended: 10, high: 18 }[s.quality] * (s.codec === 'hevc' ? 0.7 : 1);
  return ['-c:v', enc, '-b:v', `${Math.max(1, mbps).toFixed(1)}M`, ...(s.codec === 'hevc' ? ['-tag:v', 'hvc1'] : [])];
}

// ---------- jobs ----------

export class Exporter {
  private jobs = new Map<string, Job>();

  async begin(args: { project: Project; outPath: string; settings: ExportSettings; workDir: string }) {
    const { settings } = args;
    const project = expandCompounds(args.project); // compound clips play the clips inside them
    const missing = project.assets.filter((a) => a.status === 'offline' && project.tracks.some((t) => t.clips.some((c) => c.assetId === a.id)));
    if (missing.length) throw new Error(`Media offline: ${missing.map((a) => a.name).join(', ')}. Relink it before exporting.`);
    const id = uid('exp');
    const dir = path.join(args.workDir, id);
    fs.mkdirSync(dir, { recursive: true });
    const total = Math.max(100, projectDuration(project));
    const { w, h } = exportSize(project.canvas, settings.height);
    const frames = Math.max(1, Math.round((total / 1000) * settings.fps));

    // 1. audio first, to a WAV
    const wav = path.join(dir, 'audio.wav');
    const ap = buildAudio(project, wav);
    const ar = await run(FFMPEG(), ap.args);
    if (ar.code !== 0) throw new Error(`Audio render failed: ${ar.stderr.trim().split('\n').slice(-2).join(' ')}`);
    let mix = wav;
    if (settings.loudness && settings.loudness !== 'off' && ap.clips > 0) {
      mix = path.join(dir, 'audio.norm.wav');
      await normalizeLoudness(wav, mix, LOUDNESS_TARGETS[settings.loudness]);
    }
    const sound = ap.clips > 0 && (await hasSound(mix));

    const fmt = settings.format ?? 'mp4';
    // chapters from named markers, written into MP4 and M4A files
    const chap = fmt === 'gif' ? [] : chapters(project, total, settings.chapterIntro);
    const chapIn: string[] = [];
    if (chap.length) {
      const meta = path.join(dir, 'chapters.txt');
      fs.writeFileSync(meta, ffmetadata(chap));
      chapIn.push('-f', 'ffmetadata', '-i', meta);
    }
    const chapMap = (index: number) => [...(chap.length ? ['-map_metadata', String(index), '-map_chapters', String(index)] : []), ...disclosureMetadata(args.project)];
    const ext = path.extname(args.outPath) || (fmt === 'gif' ? '.gif' : fmt === 'audio' ? '.m4a' : fmt === 'mov' ? '.mov' : '.mp4');
    const tmpOutFor = path.join(path.dirname(args.outPath), `.${path.basename(args.outPath, ext)}.part${ext}`);
    if (fmt === 'audio') {
      // audio only: no frames to render, just encode the mix
      const proc = spawn(FFMPEG(), ['-hide_banner', '-loglevel', 'error', '-y', '-i', mix, ...chapIn, '-map', '0:a', ...chapMap(1), '-c:a', AAC(), '-b:a', '256k', '-movflags', '+faststart', tmpOutFor], { windowsHide: true });
      const job: Job = {
        id, project, fps: settings.fps, frames: 0, w, h, k: 1, outPath: args.outPath, tmpOut: tmpOutFor, dir, enc: proc, encErr: '',
        encDone: new Promise((r) => proc.on('close', (c) => r(c ?? -1))), readers: new Map(), images: new Map(), failed: null,
      };
      proc.stderr!.on('data', (d: Buffer) => (job.encErr = (job.encErr + d.toString()).slice(-4000)));
      Object.assign(job, { format: 'audio', durationMs: total, sound, brightest: 0 });
      this.jobs.set(id, job);
      return { jobId: id, frames: 0, width: 0, height: 0, encoder: 'aac' };
    }
    if (fmt === 'gif') {
      const gfps = Math.min(settings.fps, 15);
      const proc = spawn(
        FFMPEG(),
        ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${w}x${h}`, '-r', String(settings.fps), '-i', 'pipe:0',
          '-vf', `vflip,fps=${gfps},split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4`, '-loop', '0', tmpOutFor],
        { windowsHide: true },
      );
      const job: Job = {
        id, project, fps: settings.fps, frames, w, h, k: w / project.canvas.width, outPath: args.outPath, tmpOut: tmpOutFor, dir, enc: proc, encErr: '',
        encDone: new Promise((r) => proc.on('close', (c) => r(c ?? -1))), readers: new Map(), images: new Map(), failed: null,
      };
      proc.stderr!.on('data', (d: Buffer) => (job.encErr = (job.encErr + d.toString()).slice(-4000)));
      proc.stdin!.on('error', () => {});
      Object.assign(job, { format: 'gif', durationMs: total, sound: false, brightest: 0 });
      this.jobs.set(id, job);
      return { jobId: id, frames, width: w, height: h, encoder: 'gif' };
    }

    // 2. encoder fed with raw RGBA on stdin (rows arrive bottom-up from WebGL: vflip)
    const master = fmt === 'mov' ? masterArgs({ ...settings, codec: settings.codec === 'dnxhr' ? 'dnxhr' : 'prores' }) : null;
    let enc = master ? (settings.codec === 'dnxhr' ? 'dnxhd' : 'prores_ks') : '';
    if (!master) {
      const encs = await detectEncoders();
      const list = encs[settings.codec === 'hevc' ? 'hevc' : 'h264'];
      if (!list.length) throw new Error(`No ${settings.codec.toUpperCase()} encoder available`);
      enc = settings.hardware ? list[0] : list[list.length - 1];
    }
    const tmpOut = tmpOutFor;
    const proc = spawn(
      FFMPEG(),
      ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${w}x${h}`, '-r', String(settings.fps), '-i', 'pipe:0',
        '-i', mix, ...chapIn, '-map', '0:v', '-map', '1:a', ...chapMap(2), '-vf', `vflip,format=${master ? master.pixFmt : 'yuv420p'}`, ...(master ? master.video : encoderArgs(enc, settings, w, h)),
        ...(master ? ['-c:a', 'pcm_s16le'] : ['-c:a', AAC(), '-b:a', '192k']), '-t', (total / 1000).toFixed(3), '-movflags', '+faststart', tmpOut],
      { windowsHide: true },
    );
    const job: Job = {
      id, project, fps: settings.fps, frames, w, h, k: w / project.canvas.width, outPath: args.outPath, tmpOut, dir,
      enc: proc, encErr: '', encDone: new Promise((r) => proc.on('close', (c) => r(c ?? -1))), readers: new Map(), images: new Map(), failed: null,
    };
    proc.stderr!.on('data', (d: Buffer) => (job.encErr = (job.encErr + d.toString()).slice(-4000)));
    proc.stdin!.on('error', () => {});
    void job.encDone.then((code) => {
      if (code !== 0 && !job.failed) job.failed = job.encErr.trim().split('\n').slice(-3).join(' ') || `encoder exited with ${code}`;
    });
    Object.assign(job, { format: 'mp4', durationMs: total, sound, brightest: 0 });
    this.jobs.set(id, job);
    return { jobId: id, frames, width: w, height: h, encoder: enc };
  }

  private get(id: string): Job {
    const j = this.jobs.get(id);
    if (!j) throw new Error('Export was cancelled');
    if (j.failed) throw new Error(/No space left/i.test(j.failed) ? 'Not enough disk space.' : j.failed);
    return j;
  }

  /** Decode size for a layer: big enough for its largest on-screen size, never above the source. */
  private decodeSize(job: Job, l: LayerDesc) {
    const clip = findClip(job.project, l.clipId)?.clip;
    const sw = l.srcW * l.crop.w;
    const sh = l.srcH * l.crop.h;
    const fit = Math.min(job.project.canvas.width / sw, job.project.canvas.height / sh);
    const k = Math.min(1, fit * (clip ? maxScale(clip) : 1) * job.k);
    return { w: even(l.srcW * k), h: even(l.srcH * k) };
  }

  async frame(id: string, n: number): Promise<Record<string, FrameLayer>> {
    const job = this.get(id);
    const t = (n * 1000) / job.fps;
    const out: Record<string, FrameLayer> = {};
    for (const l of frameLayers(describeFrame(job.project, t))) {
      if (l.kind !== 'media' || !l.file) continue;
      const a = job.project.assets.find((x) => x.id === l.assetId)!;
      const key = sourceKey(l);
      const size = this.decodeSize(job, l);
      if (a.kind === 'image') {
        let img = job.images.get(key);
        if (!img) {
          const r = await run(FFMPEG(), ['-hide_banner', '-loglevel', 'error', '-i', l.file, '-frames:v', '1', '-vf', `scale=${size.w}:${size.h}:flags=bicubic,format=rgba`, '-f', 'rawvideo', 'pipe:1']);
          if (r.code !== 0 || r.stdout.length < size.w * size.h * 4) throw new Error(`Couldn't read ${a.name}`);
          img = { w: size.w, h: size.h, data: new Uint8Array(r.stdout.subarray(0, size.w * size.h * 4)) };
          job.images.set(key, img);
        }
        out[key] = img;
        continue;
      }
      let reader = job.readers.get(key);
      const ms = l.sourceMs ?? 0;
      if (!reader || !reader.canServe(ms)) {
        reader?.close();
        // the smooth slow-motion copy has 4x the frames: read all of them, or the in-between frames are dropped
        const smooth = l.file === a.variants?.smooth;
        const rate = smooth ? Math.min(240, Math.max(24, Math.round((a.fps || 30) * 4))) : Math.min(60, Math.max(1, Math.round(a.fps || 30)));
        reader = new FrameReader(l.file, Math.max(0, ms - 1), rate, size.w, size.h, decodeMatrix(a));
        job.readers.set(key, reader);
      }
      const data = await withTimeout(reader.frameAt(ms), STALL_MS, `Reading ${a.name}`);
      if (data) out[key] = { w: size.w, h: size.h, data };
      if (l.matte) {
        const mkey = `matte|${l.clipId}|${l.matte.file}`;
        let mr = job.readers.get(mkey);
        if (!mr || !mr.canServe(l.matte.ms)) {
          mr?.close();
          const dims = await videoSize(l.matte.file);
          mr = new FrameReader(l.matte.file, Math.max(0, l.matte.ms - 1), dims.fps, dims.w, dims.h);
          job.readers.set(mkey, mr);
        }
        const md = await withTimeout(mr.frameAt(l.matte.ms), STALL_MS, 'Reading the background cut-out');
        if (md) out[mkey] = { w: mr.w, h: mr.h, data: md };
      }
    }
    // readers of clips that ended
    if (n % 30 === 0) {
      const live = new Set(Object.keys(out));
      for (const [k, r] of job.readers) if (!live.has(k)) {
        r.close();
        job.readers.delete(k);
      }
    }
    return out;
  }

  async write(id: string, rgba: Uint8Array) {
    const job = this.get(id);
    if (rgba.length !== job.w * job.h * 4) throw new Error('frame size mismatch');
    // remember whether we rendered anything visible, to catch encoders that output black
    if ((job.brightest ?? 0) < 40) {
      for (let i = 0; i < rgba.length; i += 4 * 997) job.brightest = Math.max(job.brightest ?? 0, rgba[i], rgba[i + 1], rgba[i + 2]);
    }
    try {
      await writeWithTimeout(job.enc.stdin!, Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength), STALL_MS, 'The video encoder');
    } catch (e) {
      job.failed = (e as Error).message;
      job.enc.kill('SIGKILL');
      throw e;
    }
  }

  async finish(id: string): Promise<string> {
    const job = this.get(id);
    job.enc.stdin!.end();
    let code: number;
    try {
      code = await withTimeout(job.encDone, STALL_MS * 3, 'The video encoder');
    } catch (e) {
      job.enc.kill('SIGKILL');
      this.cleanup(job);
      fs.rmSync(job.tmpOut, { force: true });
      throw e;
    }
    this.cleanup(job);
    if (code !== 0) {
      fs.rmSync(job.tmpOut, { force: true });
      throw new Error(job.failed ?? `encoder exited with ${code}`);
    }
    // check the file before saying "done"
    const problem = await verifyExport(job.tmpOut, {
      format: job.format ?? 'mp4',
      durationMs: job.durationMs ?? 0,
      ...(job.format === 'audio' ? {} : { width: job.w, height: job.h }),
      picture: (job.brightest ?? 0) >= 40,
      sound: !!job.sound,
    });
    if (problem) {
      fs.rmSync(job.tmpOut, { force: true });
      throw new Error(`${problem} Nothing was saved. Try again, or turn off hardware encoding.`);
    }
    fs.renameSync(job.tmpOut, job.outPath);
    return job.outPath;
  }

  cancel(id: string) {
    const job = this.jobs.get(id);
    if (!job) return;
    job.failed = 'cancelled';
    job.enc.kill('SIGKILL');
    this.cleanup(job);
    setTimeout(() => fs.rmSync(job.tmpOut, { force: true }), 300);
  }

  private cleanup(job: Job) {
    for (const r of job.readers.values()) r.close();
    this.jobs.delete(job.id);
    fs.rmSync(job.dir, { recursive: true, force: true });
  }
}

async function hasSound(wav: string): Promise<boolean> {
  const r = await run(FFMPEG(), ['-hide_banner', '-nostats', '-i', wav, '-af', 'volumedetect', '-f', 'null', '-']);
  const m = /max_volume:\s*(-?[\d.]+|-inf) dB/.exec(r.stderr);
  return !!m && m[1] !== '-inf' && Number(m[1]) > -70;
}

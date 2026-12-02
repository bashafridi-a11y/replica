import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { FILMSTRIP_TILE_W, MediaAsset, VariantKind, WAVEFORM_RATE } from '../shared/types';
import { uid } from '../shared/timeline';
import { AAC, workingVideoArgs } from './encoders';
import { FFMPEG, FFPROBE, run } from './ffmpeg';
import { hdrOf } from '../shared/hdr';

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif', '.tif', '.tiff', '.heic']);
const PLAYABLE_VIDEO = new Set(['h264', 'vp8', 'vp9', 'av1']);
const PLAYABLE_CONTAINERS = new Set(['.mp4', '.m4v', '.mov', '.webm']);
const PLAYABLE_AUDIO = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac', 'pcm_s16le', 'pcm_s24le', 'pcm_f32le']);
const PLAYABLE_AUDIO_EXT = new Set(['.mp3', '.m4a', '.aac', '.wav', '.ogg', '.opus', '.flac', '.webm', '.mp4']);
export const MAX_PREVIEW_W = 1920;

interface ProbeStream {
  channels?: number;
  color_space?: string;
  color_transfer?: string;
  pix_fmt?: string;
  codec_type: string;
  codec_name: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  duration?: string;
  tags?: Record<string, string>;
  side_data_list?: { rotation?: number }[];
}

export async function probe(file: string): Promise<Omit<MediaAsset, 'id' | 'status'>> {
  const st = fs.statSync(file);
  const r = await run(FFPROBE(), ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file]);
  if (r.code !== 0) throw new Error(`Can't read ${path.basename(file)}: ${r.stderr.trim().split('\n').pop() ?? 'unknown format'}`);
  const info = JSON.parse(r.stdout.toString()) as { streams: ProbeStream[]; format: { duration?: string } };
  const v = info.streams.find((s) => s.codec_type === 'video' && s.codec_name !== 'mjpeg' && s.codec_name !== 'png') ??
    info.streams.find((s) => s.codec_type === 'video');
  const { stream: a, index: audioStream, count: audioTracks } = pickAudio(info.streams);
  const ext = path.extname(file).toLowerCase();
  const isImage = IMAGE_EXT.has(ext) || (!!v && !a && !info.format.duration) || (!!v && ['png', 'mjpeg', 'webp', 'bmp'].includes(v.codec_name) && !a && Number(info.format.duration ?? 0) < 0.1);
  if (!v && !a) throw new Error(`${path.basename(file)} has no video or audio`);
  const kind = isImage ? 'image' : v ? 'video' : 'audio';
  const durationMs = kind === 'image' ? 0 : Math.round(Number(info.format.duration ?? v?.duration ?? a?.duration ?? 0) * 1000);
  if (kind !== 'image' && !(durationMs > 0)) throw new Error(`${path.basename(file)} has no duration`);
  let width = v?.width ?? 0;
  let height = v?.height ?? 0;
  const rot = Number(v?.tags?.rotate ?? v?.side_data_list?.find((s) => s.rotation !== undefined)?.rotation ?? 0);
  if (Math.abs(rot) % 180 === 90) [width, height] = [height, width];
  const fr = (v?.avg_frame_rate && v.avg_frame_rate !== '0/0' ? v.avg_frame_rate : v?.r_frame_rate) ?? '30/1';
  const [nu, de] = fr.split('/').map(Number);
  return {
    kind,
    path: file,
    name: path.basename(file),
    durationMs,
    width,
    height,
    fps: de ? Math.round((nu / de) * 100) / 100 : 30,
    hasAudio: !!a && kind !== 'image',
    channels: a?.channels,
    ...(a && audioStream > 0 ? { audioStream } : {}),
    ...(audioTracks > 1 || (audioTracks === 1 && !a) ? { audioTracks } : {}),
    ...(kind === 'video' && v?.pix_fmt ? { pixFmt: v.pix_fmt } : {}),
    colorSpace: kind === 'video' ? (v?.color_space ?? 'unknown') : undefined,
    ...(kind === 'video' && hdrOf(v?.color_transfer) ? { hdr: hdrOf(v?.color_transfer) } : {}),
    hasVideo: !!v,
    codec: (kind === 'audio' ? a?.codec_name : v?.codec_name) ?? 'unknown',
    sizeBytes: st.size,
  };
}

/**
 * The audio track to use: the first one ffmpeg can decode. iPhones also store spatial audio (APAC), which it can't,
 * sometimes as the first track and sometimes as the only one (then the clip counts as silent).
 */
export function pickAudio(streams: ProbeStream[]): { stream: ProbeStream | undefined; index: number; count: number } {
  const all = streams.filter((s) => s.codec_type === 'audio');
  const index = all.findIndex((s) => !!s.codec_name && s.codec_name !== 'unknown' && s.codec_name !== 'none');
  return { stream: index >= 0 ? all[index] : undefined, index: Math.max(0, index), count: all.length };
}

/** ffmpeg args that take the asset's chosen audio track from input `input` (only for the original file). */
export const audioMap = (a: Pick<MediaAsset, 'audioStream'>, input = 0) => ['-map', `${input}:a:${a.audioStream ?? 0}`];

// The browser only plays plain 8-bit 4:2:0 H.264 (not 4:4:4 or 10-bit).
const PLAYABLE_PIX = new Set(['yuv420p', 'yuvj420p']);

export function needsProxy(a: Omit<MediaAsset, 'id' | 'status'>, audioCodec?: string): boolean {
  const ext = path.extname(a.path).toLowerCase();
  // HDR always gets a working copy: the app converts it to normal colour itself, so the browser mustn't as well.
  // So do files with several audio tracks (the browser plays the first, which may be one it can't decode).
  if (a.kind === 'video') return !!a.hdr || !PLAYABLE_VIDEO.has(a.codec) || !PLAYABLE_CONTAINERS.has(ext) || a.width > MAX_PREVIEW_W * 1.1 || a.height > MAX_PREVIEW_W * 1.1
    || (a.codec === 'h264' && !!a.pixFmt && !PLAYABLE_PIX.has(a.pixFmt)) || (a.audioTracks ?? 1) > 1 || (a.audioStream ?? 0) > 0 || (!a.hasAudio && (a.audioTracks ?? 0) > 0);
  if (a.kind === 'audio') return !PLAYABLE_AUDIO.has(audioCodec ?? a.codec) || !PLAYABLE_AUDIO_EXT.has(ext);
  if (a.kind === 'image') return ext === '.heic' || ext === '.tif' || ext === '.tiff';
  return false;
}

export async function makeProxy(a: MediaAsset, cacheDir: string): Promise<string> {
  fs.mkdirSync(cacheDir, { recursive: true });
  if (a.kind === 'image') {
    const out = path.join(cacheDir, `${a.id}.proxy.png`);
    const r = await run(FFMPEG(), ['-hide_banner', '-y', '-loglevel', 'error', '-i', a.path, '-frames:v', '1', out]);
    if (r.code !== 0) throw new Error(r.stderr);
    return out;
  }
  if (a.kind === 'audio') {
    const out = path.join(cacheDir, `${a.id}.proxy.m4a`);
    const r = await run(FFMPEG(), ['-hide_banner', '-y', '-loglevel', 'error', '-i', a.path, ...audioMap(a), '-vn', '-c:a', AAC(), '-b:a', '160k', out]);
    if (r.code !== 0) throw new Error(r.stderr);
    return out;
  }
  const out = path.join(cacheDir, `${a.id}.proxy.mp4`);
  const tmp = `${out}.part.mp4`;
  const pw = Math.min(1280, a.width || 1280);
  const ph = Math.round((pw * (a.height || 720)) / (a.width || 1280));
  const r = await run(FFMPEG(), [
    '-hide_banner', '-y', '-loglevel', 'error', '-i', a.path, '-map', '0:v:0', ...(a.hasAudio ? audioMap(a) : []),
    '-vf', `scale='min(1280,iw)':-2${hdrFix(a)}`, ...(await workingVideoArgs('proxy', pw, ph, a.fps || 30)), ...hdrTags(a),
    ...(a.hasAudio ? ['-c:a', AAC(), '-b:a', '128k'] : ['-an']), '-movflags', '+faststart', tmp,
  ]);
  if (r.code !== 0) throw new Error(r.stderr);
  fs.renameSync(tmp, out);
  return out;
}

export async function makeFilmstrip(a: MediaAsset, cacheDir: string): Promise<{ file: string; tiles: number }> {
  fs.mkdirSync(cacheDir, { recursive: true });
  const out = path.join(cacheDir, `${a.id}.strip.jpg`);
  const tileH = Math.max(2, Math.round((FILMSTRIP_TILE_W * (a.height || 9)) / (a.width || 16) / 2) * 2);
  const scale = `scale=${FILMSTRIP_TILE_W}:${tileH}`;
  if (a.kind === 'image') {
    const r = await run(FFMPEG(), ['-hide_banner', '-y', '-loglevel', 'error', '-i', a.path, '-frames:v', '1', '-vf', scale, out]);
    if (r.code !== 0) throw new Error(r.stderr);
    return { file: out, tiles: 1 };
  }
  const secs = a.durationMs / 1000;
  const tiles = Math.max(1, Math.min(200, Math.ceil(secs)));
  const every = secs / tiles;
  const r = await run(FFMPEG(), [
    '-hide_banner', '-y', '-loglevel', 'error', '-i', a.path,
    '-vf', `fps=1/${every.toFixed(4)},${scale},tile=${tiles}x1`, '-frames:v', '1', '-q:v', '5', out,
  ]);
  if (r.code !== 0) throw new Error(r.stderr);
  return { file: out, tiles };
}

/** Streams decoded mono PCM and keeps one peak per 1/WAVEFORM_RATE s. Never holds the file in memory. */
export function makeWaveform(a: MediaAsset, cacheDir: string): Promise<string> {
  fs.mkdirSync(cacheDir, { recursive: true });
  const out = path.join(cacheDir, `${a.id}.wave.json`);
  const sr = 8000;
  const per = sr / WAVEFORM_RATE;
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG(), ['-hide_banner', '-loglevel', 'error', '-i', a.path, ...audioMap(a), '-vn', '-ac', '1', '-ar', String(sr), '-f', 's16le', 'pipe:1'], { windowsHide: true });
    const peaks: number[] = [];
    let max = 0;
    let count = 0;
    let carry: Buffer | null = null;
    p.stdout.on('data', (d: Buffer) => {
      const buf: Buffer = carry ? Buffer.concat([carry, d]) : d;
      const usable = buf.length - (buf.length % 2);
      for (let i = 0; i < usable; i += 2) {
        const v = Math.abs(buf.readInt16LE(i));
        if (v > max) max = v;
        if (++count >= per) {
          peaks.push(Math.round((max / 32768) * 255));
          max = 0;
          count = 0;
        }
      }
      carry = usable < buf.length ? buf.subarray(usable) : null;
    });
    p.on('error', reject);
    p.on('close', (code) => {
      if (code !== 0) return reject(new Error(`waveform failed for ${a.name}`));
      fs.writeFileSync(out, JSON.stringify(peaks));
      resolve(out);
    });
  });
}

/** Tiny job queue so imports don't fork 50 ffmpegs at once. */
export class Queue {
  private running = 0;
  private q: (() => Promise<void>)[] = [];
  constructor(private concurrency = 2) {}
  push(job: () => Promise<void>) {
    this.q.push(job);
    this.tick();
  }
  private tick() {
    while (this.running < this.concurrency && this.q.length) {
      const job = this.q.shift()!;
      this.running++;
      job()
        .catch((e) => console.error('[media job]', e))
        .finally(() => {
          this.running--;
          this.tick();
        });
    }
  }
}

export async function importOne(file: string): Promise<MediaAsset> {
  const meta = await probe(file);
  return { ...meta, id: uid('ast'), status: 'processing' };
}

export async function audioCodecOf(file: string): Promise<string | undefined> {
  const r = await run(FFPROBE(), ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', file]);
  return r.stdout.toString().trim() || undefined;
}

// ---------- derived media (variants) ----------

let filterCache: Promise<string> | null = null;
const hasFilter = async (name: string) => {
  filterCache ??= run(FFMPEG(), ['-hide_banner', '-filters']).then((r) => r.stdout.toString());
  return new RegExp(`\\s${name}\\s`).test(await filterCache);
};

/** Encoder args for a derived clip at the source's size (capped at 4K wide, like the filters below). */
const variantVideo = async (a: MediaAsset) => {
  const w = Math.min(3840, a.width || 1920);
  return [...(await workingVideoArgs('variant', w, Math.round((w * (a.height || 1080)) / (a.width || 1920)), a.fps || 30)), ...hdrTags(a)];
};

/**
 * HDR working copies keep their HDR picture values (the app's shader turns them into normal colour, the same way it
 * does for the export) but are labelled with normal transfer and primaries, so the browser shows the values as they
 * are instead of converting them a second time. The colour matrix label stays BT.2020, so they decode exactly like
 * the original (no lossy conversion of the picture itself).
 */
export const hdrFix = (_a: Pick<MediaAsset, 'hdr'>) => '';
export const hdrTags = (a: Pick<MediaAsset, 'hdr'>) => (a.hdr ? ['-colorspace', 'bt2020nc', '-color_primaries', 'bt709', '-color_trc', 'bt709'] : []);

async function ff(args: string[]) {
  const r = await run(FFMPEG(), ['-hide_banner', '-y', '-loglevel', 'error', '-nostdin', ...args]);
  if (r.code !== 0) throw new Error(r.stderr.trim().split('\n').slice(-2).join(' '));
}

/** Reverse in chunks sized to keep memory bounded (ffmpeg's reverse filter buffers the whole input). */
async function makeReversed(a: MediaAsset, dir: string): Promise<string> {
  const out = path.join(dir, `${a.id}.reversed.mp4`);
  const tmp = path.join(dir, `${a.id}.rev`);
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  const secs = a.durationMs / 1000;
  const frameBytes = Math.max(1, a.width * a.height * 1.5);
  const segSec = Math.min(5, Math.max(0.5, 1.2e9 / frameBytes / Math.max(1, a.fps || 30)));
  const n = Math.ceil(secs / segSec);
  const parts: string[] = [];
  for (let i = 0; i < n; i++) {
    const seg = path.join(tmp, `seg${String(i).padStart(5, '0')}.mp4`);
    const vf = ['reverse', ...(a.width > 3840 ? ['scale=3840:-2'] : [])].join(',') + hdrFix(a);
    await ff(['-ss', (i * segSec).toFixed(3), '-t', segSec.toFixed(3), '-i', a.path, '-map', '0:v:0', ...(a.hasAudio ? audioMap(a) : []), '-vf', vf,
      ...(a.hasAudio ? ['-af', 'areverse', '-c:a', AAC(), '-b:a', '192k', '-ar', '48000'] : ['-an']), ...(await variantVideo(a)), seg]);
    parts.unshift(seg); // last segment first
  }
  const list = path.join(tmp, 'list.txt');
  fs.writeFileSync(list, parts.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'));
  await ff(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', out]);
  fs.rmSync(tmp, { recursive: true, force: true });
  return out;
}

async function makeStabilized(a: MediaAsset, dir: string): Promise<string> {
  const out = path.join(dir, `${a.id}.stabilized.mp4`);
  const audio = ['-map', '0:v:0', ...(a.hasAudio ? [...audioMap(a), '-c:a', AAC(), '-b:a', '192k'] : ['-an'])];
  if (await hasFilter('vidstabdetect')) {
    const trf = path.join(dir, `${a.id}.trf`);
    const trfEsc = trf.replace(/\\/g, '/').replace(/:/g, '\\:');
    await ff(['-i', a.path, '-vf', `vidstabdetect=shakiness=6:accuracy=12:result='${trfEsc}'`, '-f', 'null', '-']);
    const scale = a.width > 3840 ? ',scale=3840:-2' : '';
    await ff(['-i', a.path, '-vf', `vidstabtransform=input='${trfEsc}':smoothing=18:zoom=4:interpol=bicubic${scale}${hdrFix(a)}`, ...audio, ...(await variantVideo(a)), '-movflags', '+faststart', out]);
    fs.rmSync(trf, { force: true });
  } else {
    await ff(['-i', a.path, '-vf', `deshake${a.width > 3840 ? ',scale=3840:-2' : ''}${hdrFix(a)}`, ...audio, ...(await variantVideo(a)), '-movflags', '+faststart', out]);
  }
  return out;
}

async function makeDenoised(a: MediaAsset, dir: string): Promise<string> {
  const out = path.join(dir, `${a.id}.denoised.m4a`);
  await ff(['-i', a.path, ...audioMap(a), '-vn', '-af', 'highpass=f=70,afftdn=nr=14:nf=-35:tn=1,lowpass=f=15000', '-c:a', AAC(), '-b:a', '192k', '-ar', '48000', out]);
  return out;
}

/** A copy with four times the frames, the new ones made by motion interpolation: smooth slow motion. */
async function makeSmooth(a: MediaAsset, dir: string): Promise<string> {
  const out = path.join(dir, `${a.id}.smooth.mp4`);
  const fps = Math.min(240, Math.max(24, Math.round((a.fps || 30) * 4)));
  // large frames take very long to interpolate: work at 1080p at most
  const scale = a.height > 1080 ? 'scale=-2:1080,' : '';
  const h = Math.min(1080, a.height || 1080);
  const w = Math.round((h * (a.width || 1920)) / (a.height || 1080) / 2) * 2;
  await ff(['-i', a.path, '-an', '-vf', `${scale}minterpolate=fps=${fps}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1${hdrFix(a)}`, ...(await workingVideoArgs('variant', w, h, fps)), ...hdrTags(a), '-movflags', '+faststart', out]);
  return out;
}

export async function makeVariant(a: MediaAsset, kind: VariantKind, dir: string): Promise<string> {
  fs.mkdirSync(dir, { recursive: true });
  if (kind === 'smooth') return makeSmooth(a, dir);
  if (kind === 'reversed') return makeReversed(a, dir);
  if (kind === 'stabilized') return makeStabilized(a, dir);
  return makeDenoised(a, dir);
}

/** A still PNG of one frame, for freeze frames. */
export async function grabFrame(file: string, ms: number, out: string) {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  await ff(['-ss', (ms / 1000).toFixed(3), '-i', file, '-frames:v', '1', out]);
}


/**
 * YUV->RGB matrix for decoding, matching Chromium's preview: tagged streams use their tag;
 * untagged HD (720+ rows) is BT.709 and untagged SD is BT.601. (ffmpeg alone would use BT.601.)
 */
export function decodeMatrix(a: Pick<MediaAsset, 'colorSpace' | 'width' | 'height'>): string {
  const cs = a.colorSpace;
  if (cs && cs !== 'unknown' && cs !== 'unspecified') return 'auto';
  return Math.min(a.width, a.height) >= 720 || a.height >= 720 ? 'bt709' : 'bt601';
}

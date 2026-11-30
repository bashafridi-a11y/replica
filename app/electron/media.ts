import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { FILMSTRIP_TILE_W, MediaAsset, WAVEFORM_RATE } from '../shared/types';
import { uid } from '../shared/timeline';
import { FFMPEG, FFPROBE, run } from './ffmpeg';

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif', '.tif', '.tiff', '.heic']);
const PLAYABLE_VIDEO = new Set(['h264', 'vp8', 'vp9', 'av1']);
const PLAYABLE_CONTAINERS = new Set(['.mp4', '.m4v', '.mov', '.webm']);
const PLAYABLE_AUDIO = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac', 'pcm_s16le', 'pcm_s24le', 'pcm_f32le']);
const PLAYABLE_AUDIO_EXT = new Set(['.mp3', '.m4a', '.aac', '.wav', '.ogg', '.opus', '.flac', '.webm', '.mp4']);
export const MAX_PREVIEW_W = 1920;

interface ProbeStream {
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
  const a = info.streams.find((s) => s.codec_type === 'audio');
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
    hasVideo: !!v,
    codec: (kind === 'audio' ? a?.codec_name : v?.codec_name) ?? 'unknown',
    sizeBytes: st.size,
  };
}

export function needsProxy(a: Omit<MediaAsset, 'id' | 'status'>, audioCodec?: string): boolean {
  const ext = path.extname(a.path).toLowerCase();
  if (a.kind === 'video') return !PLAYABLE_VIDEO.has(a.codec) || !PLAYABLE_CONTAINERS.has(ext) || a.width > MAX_PREVIEW_W * 1.1 || a.height > MAX_PREVIEW_W * 1.1;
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
    const r = await run(FFMPEG(), ['-hide_banner', '-y', '-loglevel', 'error', '-i', a.path, '-vn', '-c:a', 'aac', '-b:a', '160k', out]);
    if (r.code !== 0) throw new Error(r.stderr);
    return out;
  }
  const out = path.join(cacheDir, `${a.id}.proxy.mp4`);
  const tmp = `${out}.part.mp4`;
  const r = await run(FFMPEG(), [
    '-hide_banner', '-y', '-loglevel', 'error', '-i', a.path,
    '-vf', `scale='min(1280,iw)':-2`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
    '-g', '15', // short GOP so scrubbing is snappy
    '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', tmp,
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
    const p = spawn(FFMPEG(), ['-hide_banner', '-loglevel', 'error', '-i', a.path, '-vn', '-ac', '1', '-ar', String(sr), '-f', 's16le', 'pipe:1'], { windowsHide: true });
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

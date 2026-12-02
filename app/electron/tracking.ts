// Object tracking in the main process: small grey frames from ffmpeg, followed by the shared tracker.
import { spawn } from 'child_process';
import { trackPatch, type Gray, type TrackPoint } from '../shared/tracker';
import type { MediaAsset } from '../shared/types';
import { FFMPEG } from './ffmpeg';

const W = 320; // tracking width, px
const FPS = 15;

export async function trackObject(a: MediaAsset, fromMs: number, toMs: number, start: { x: number; y: number }, box: { w: number; h: number }): Promise<TrackPoint[]> {
  if (a.kind !== 'video') throw new Error('Only video can be tracked');
  const h = Math.max(2, Math.round((W * (a.height || 720)) / (a.width || 1280) / 2) * 2);
  const dur = Math.max(0.1, (Math.min(toMs, a.durationMs) - fromMs) / 1000);
  const raw = await new Promise<Buffer>((res, rej) => {
    const chunks: Buffer[] = [];
    let err = '';
    const p = spawn(FFMPEG(), ['-hide_banner', '-loglevel', 'error', '-nostdin', '-ss', (fromMs / 1000).toFixed(3), '-t', dur.toFixed(3), '-i', a.path, '-an',
      '-vf', `fps=${FPS},scale=${W}:${h}:flags=area,format=gray`, '-f', 'rawvideo', 'pipe:1'], { windowsHide: true });
    p.stdout.on('data', (d: Buffer) => chunks.push(d));
    p.stderr.on('data', (d: Buffer) => (err += d.toString()));
    p.on('error', rej);
    p.on('close', (code) => (code === 0 ? res(Buffer.concat(chunks)) : rej(new Error(`Tracking couldn't read the video: ${err.trim().split('\n').pop()}`))));
  });
  const size = W * h;
  const frames: Gray[] = [];
  const times: number[] = [];
  for (let i = 0; (i + 1) * size <= raw.length; i++) {
    frames.push({ w: W, h, data: new Uint8Array(raw.buffer, raw.byteOffset + i * size, size) });
    times.push(Math.round(fromMs + (i * 1000) / FPS));
  }
  return trackPatch(frames, times, start, box);
}

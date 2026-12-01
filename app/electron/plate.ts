// The magic eraser's "clean plate": an image of the scene with everything that moves taken out, made from a
// per-pixel median over many moments of the clip. Saved as a PNG next to the source.
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { medianFrames } from '../shared/erase';
import type { MediaAsset } from '../shared/types';
import { FrameReader } from './exporter';
import { FFMPEG } from './ffmpeg';
import { decodeMatrix } from './media';

const SAMPLES = 31; // odd, so the median is a real value
const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

export async function makePlate(asset: MediaAsset, dir: string, onProgress: (p: number) => void = () => {}): Promise<string> {
  if (asset.kind !== 'video') throw new Error('A clean plate needs a video: on a photo, use Fill instead.');
  if (asset.durationMs < 1500) throw new Error('This clip is too short for a clean plate: use Fill instead.');
  const w = even(Math.min(1920, asset.width));
  const h = even((w * asset.height) / asset.width);
  // spread the samples over the whole clip, a little in from each end
  const step = (asset.durationMs * 0.94) / SAMPLES;
  const reader = new FrameReader(asset.path, asset.durationMs * 0.03, 1000 / step, w, h, decodeMatrix(asset));
  const frames: Uint8Array[] = [];
  try {
    for (let i = 0; i < SAMPLES; i++) {
      const f = await reader.frameAt(i * step);
      if (!f) break;
      frames.push(new Uint8Array(f));
      onProgress((i + 1) / (SAMPLES + 2));
    }
  } finally {
    reader.close();
  }
  if (frames.length < 5) throw new Error('Could not read enough of this clip to make a clean plate.');
  if (frames.length % 2 === 0) frames.pop();
  const plate = new Uint8Array(w * h * 4);
  medianFrames(frames, plate);
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, `${asset.id}.plate.png`);
  await new Promise<void>((resolve, reject) => {
    const p = spawn(FFMPEG(), ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${w}x${h}`, '-i', 'pipe:0', '-frames:v', '1', `${out}.part.png`], { windowsHide: true });
    let err = '';
    p.stderr!.on('data', (d: Buffer) => (err += d.toString()));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`Could not save the clean plate: ${err.trim().split('\n').pop()}`))));
    p.stdin!.end(Buffer.from(plate.buffer));
  });
  fs.renameSync(`${out}.part.png`, out);
  onProgress(1);
  return out;
}

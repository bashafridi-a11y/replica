// Background removal: main decodes small frames, the renderer runs the segmenter (MediaPipe, WebAssembly)
// and sends back a grey mask per frame, which is encoded into a "matte" video next to the source.
import { ChildProcess, spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { uid } from '../shared/timeline';
import type { FrameLayer, MediaAsset } from '../shared/types';
import { FrameReader } from './exporter';
import { workingVideoArgs } from './encoders';
import { FFMPEG } from './ffmpeg';
import { decodeMatrix } from './media';

interface Job {
  reader: FrameReader;
  enc: ChildProcess;
  done: Promise<number>;
  err: string;
  out: string;
  tmp: string;
  fps: number;
  w: number;
  h: number;
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

export class MatteJobs {
  private jobs = new Map<string, Job>();

  async begin(asset: MediaAsset, dir: string) {
    if (asset.kind !== 'video') throw new Error('Background removal works on video clips');
    fs.mkdirSync(dir, { recursive: true });
    const w = 384;
    const h = even((w * asset.height) / asset.width);
    const fps = Math.min(30, Math.max(1, Math.round(asset.fps || 30)));
    const frames = Math.max(1, Math.ceil((asset.durationMs / 1000) * fps));
    const id = uid('mat');
    const out = path.join(dir, `${asset.id}.matte.mp4`);
    const tmp = `${out}.part.mp4`;
    const video = await workingVideoArgs('matte', w, h, fps);
    const reader = new FrameReader(asset.path, 0, fps, w, h, decodeMatrix(asset));
    const enc = spawn(FFMPEG(), ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${w}x${h}`, '-r', String(fps), '-i', 'pipe:0',
      ...video, '-movflags', '+faststart', tmp], { windowsHide: true });
    const job: Job = { reader, enc, done: new Promise((r) => enc.on('close', (c) => r(c ?? -1))), err: '', out, tmp, fps, w, h };
    enc.stderr!.on('data', (d: Buffer) => (job.err = (job.err + d.toString()).slice(-2000)));
    enc.stdin!.on('error', () => {});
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
    const data = await j.reader.frameAt((n * 1000) / j.fps);
    return data ? { w: j.w, h: j.h, data } : null;
  }

  async write(id: string, gray: Uint8Array) {
    const j = this.get(id);
    if (gray.length !== j.w * j.h) throw new Error('mask size mismatch');
    if (!j.enc.stdin!.write(Buffer.from(gray.buffer, gray.byteOffset, gray.byteLength))) await new Promise<void>((r) => j.enc.stdin!.once('drain', () => r()));
  }

  async finish(id: string): Promise<string> {
    const j = this.get(id);
    j.enc.stdin!.end();
    const code = await j.done;
    j.reader.close();
    this.jobs.delete(id);
    if (code !== 0) {
      fs.rmSync(j.tmp, { force: true });
      throw new Error(`Could not save the cut-out: ${j.err.trim().split('\n').pop()}`);
    }
    fs.renameSync(j.tmp, j.out);
    return j.out;
  }

  cancel(id: string) {
    const j = this.jobs.get(id);
    if (!j) return;
    j.reader.close();
    j.enc.kill('SIGKILL');
    this.jobs.delete(id);
    setTimeout(() => fs.rmSync(j.tmp, { force: true }), 300);
  }
}

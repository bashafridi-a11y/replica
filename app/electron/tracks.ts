// Landmark tracks for face retouch and body shape: main decodes small frames, the renderer finds the face or body
// in each (MediaPipe, WebAssembly) and sends back the points, which are saved as JSON next to the source.
import fs from 'fs';
import path from 'path';
import { uid } from '../shared/timeline';
import type { FrameLayer, MediaAsset } from '../shared/types';
import { FrameReader } from './exporter';
import { FFMPEG, run } from './ffmpeg';
import { decodeMatrix } from './media';

interface Job { reader: FrameReader | null; file: string; matrix: string; fps: number; w: number; h: number }
const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
export const TRACK_FPS = 15; // landmarks are interpolated between analysed frames

export class TrackJobs {
  private jobs = new Map<string, Job>();

  begin(asset: MediaAsset) {
    if (!asset.hasVideo) throw new Error('This clip has no picture');
    const w = 512;
    const h = even((w * asset.height) / asset.width);
    const image = asset.kind === 'image';
    const fps = image ? 1 : TRACK_FPS;
    const frames = image ? 1 : Math.max(1, Math.ceil((asset.durationMs / 1000) * fps));
    const id = uid('trk');
    // a photo has no duration, so the fps filter would give no frames: read its one frame directly instead
    const matrix = decodeMatrix(asset);
    this.jobs.set(id, { reader: image ? null : new FrameReader(asset.path, 0, fps, w, h, matrix), file: asset.path, matrix, fps, w, h });
    return { jobId: id, frames, width: w, height: h, fps };
  }

  async frame(id: string, n: number): Promise<FrameLayer | null> {
    const j = this.jobs.get(id);
    if (!j) throw new Error('cancelled');
    if (!j.reader) {
      const r = await run(FFMPEG(), ['-hide_banner', '-loglevel', 'error', '-nostdin', '-i', j.file, '-frames:v', '1', '-vf', `scale=${j.w}:${j.h}:flags=bicubic:in_color_matrix=${j.matrix},format=rgba`, '-f', 'rawvideo', 'pipe:1']);
      const bytes = j.w * j.h * 4;
      return r.code === 0 && r.stdout.length >= bytes ? { w: j.w, h: j.h, data: new Uint8Array(r.stdout.subarray(0, bytes)) } : null;
    }
    const data = await j.reader.frameAt((n * 1000) / j.fps);
    return data ? { w: j.w, h: j.h, data } : null;
  }

  /** Save the track as JSON in `dir`; returns the file. */
  save(id: string, dir: string, assetId: string, kind: 'face' | 'pose', json: string): string {
    const j = this.jobs.get(id);
    if (!j) throw new Error('cancelled');
    j.reader?.close();
    this.jobs.delete(id);
    fs.mkdirSync(dir, { recursive: true });
    const out = path.join(dir, `${assetId}.${kind}.json`);
    fs.writeFileSync(`${out}.part`, json);
    fs.renameSync(`${out}.part`, out);
    return out;
  }

  cancel(id: string) {
    this.jobs.get(id)?.reader?.close();
    this.jobs.delete(id);
  }
}

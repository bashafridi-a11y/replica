// Person segmentation with MediaPipe (WebAssembly), used for background removal and auto reframe.
import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';
import type { FrameLayer, MediaAsset } from '../../shared/types';
import { api } from './api';

let segmenter: Promise<ImageSegmenter> | null = null;

function get(): Promise<ImageSegmenter> {
  segmenter ??= (async () => {
    const fileset = await FilesetResolver.forVisionTasks(new URL('./mediapipe', window.location.href).href.replace(/\/$/, ''));
    const model = await api.segmenterModel();
    return ImageSegmenter.createFromOptions(fileset, {
      baseOptions: { modelAssetBuffer: model, delegate: 'CPU' },
      runningMode: 'IMAGE',
      outputConfidenceMasks: true,
      outputCategoryMask: false,
    });
  })();
  segmenter.catch(() => (segmenter = null));
  return segmenter;
}

/** Person probability per pixel (0..255), same size as the frame. */
export async function personMask(f: FrameLayer): Promise<Uint8Array> {
  const seg = await get();
  const img = new ImageData(new Uint8ClampedArray(f.data.buffer, f.data.byteOffset, f.data.byteLength), f.w, f.h);
  const res = seg.segment(img);
  const masks = res.confidenceMasks ?? [];
  // single-class models give the person mask; multi-class ones put background first
  const m = masks[masks.length - 1];
  const conf = m.getAsFloat32Array();
  const out = new Uint8Array(f.w * f.h);
  for (let i = 0; i < out.length; i++) out[i] = Math.round(Math.min(1, Math.max(0, conf[i])) * 255);
  res.close();
  return out;
}

/**
 * Make the matte video for an asset: every frame is segmented here and streamed to main for encoding.
 * A little temporal smoothing keeps edges from flickering.
 */
export async function makeMatte(projectId: string, a: MediaAsset, onProgress: (p: number) => void, cancelled: () => boolean): Promise<MediaAsset> {
  const job = await api.matteBegin(projectId, a);
  try {
    let prev: Uint8Array | null = null;
    let next = api.matteFrame(job.jobId, 0);
    for (let n = 0; n < job.frames; n++) {
      if (cancelled()) throw new Error('cancelled');
      const f = await next;
      if (n + 1 < job.frames) next = api.matteFrame(job.jobId, n + 1);
      let mask: Uint8Array = f ? await personMask(f) : prev ?? new Uint8Array(job.width * job.height);
      if (prev) {
        const smooth = new Uint8Array(mask.length);
        for (let i = 0; i < mask.length; i++) smooth[i] = (mask[i] * 3 + prev[i]) >> 2;
        mask = smooth;
      }
      prev = mask;
      await api.matteWrite(job.jobId, mask);
      if (n % 3 === 0) onProgress(n / job.frames);
    }
    return await api.matteFinish(job.jobId, projectId, a.id);
  } catch (e) {
    await api.matteCancel(job.jobId, projectId, a.id).catch(() => {});
    throw e;
  }
}

/** Horizontal centre of the person in a frame (0..1), or null if nobody is found. */
export async function subjectCenter(f: FrameLayer): Promise<{ x: number; y: number } | null> {
  const m = await personMask(f);
  let sum = 0;
  let sx = 0;
  let sy = 0;
  for (let y = 0; y < f.h; y++)
    for (let x = 0; x < f.w; x++) {
      const v = m[y * f.w + x];
      if (v < 128) continue;
      sum += v;
      sx += x * v;
      sy += y * v;
    }
  if (sum < 255 * f.w * f.h * 0.01) return null; // under 1% of the frame
  return { x: sx / sum / f.w, y: sy / sum / f.h };
}

// Find faces or bodies in every frame of a clip once, with MediaPipe (WebAssembly, on this computer), and save the
// points as a landmark track. Face retouch and body shape then read the track in preview and export.
import { FaceLandmarker, FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import { packLandmarks, type LandmarkTrack } from '../../shared/retouch';
import type { FrameLayer, MediaAsset } from '../../shared/types';
import { api } from './api';
import { t } from './i18n';

let fileset: ReturnType<typeof FilesetResolver.forVisionTasks> | null = null;
const files = () => (fileset ??= FilesetResolver.forVisionTasks(new URL('./mediapipe', window.location.href).href.replace(/\/$/, '')));
const detectors: { face?: Promise<FaceLandmarker>; pose?: Promise<PoseLandmarker> } = {};

function face(): Promise<FaceLandmarker> {
  detectors.face ??= (async () =>
    FaceLandmarker.createFromOptions(await files(), {
      baseOptions: { modelAssetBuffer: await api.visionModel('face'), delegate: 'CPU' },
      runningMode: 'IMAGE',
      numFaces: 1,
    }))();
  detectors.face.catch(() => (detectors.face = undefined));
  return detectors.face;
}
function pose(): Promise<PoseLandmarker> {
  detectors.pose ??= (async () =>
    PoseLandmarker.createFromOptions(await files(), {
      baseOptions: { modelAssetBuffer: await api.visionModel('pose'), delegate: 'CPU' },
      runningMode: 'IMAGE',
      numPoses: 1,
    }))();
  detectors.pose.catch(() => (detectors.pose = undefined));
  return detectors.pose;
}

const toImage = (f: FrameLayer) => new ImageData(new Uint8ClampedArray(f.data.buffer, f.data.byteOffset, f.data.byteLength), f.w, f.h);

/** Points for one frame, or null if nobody is in it. */
export async function landmarksIn(kind: 'face' | 'pose', f: FrameLayer): Promise<number[] | null> {
  const img = toImage(f);
  if (kind === 'face') {
    const r = (await face()).detect(img);
    return r.faceLandmarks[0] ? packLandmarks('face', r.faceLandmarks[0]) : null;
  }
  const r = (await pose()).detect(img);
  return r.landmarks[0] ? packLandmarks('pose', r.landmarks[0]) : null;
}

/** Track a whole clip and save it; returns the asset with its new variant. Throws if nobody was found at all. */
export async function trackClip(projectId: string, a: MediaAsset, kind: 'face' | 'pose', onProgress: (p: number) => void, cancelled: () => boolean): Promise<MediaAsset> {
  const job = await api.trackBegin(a);
  const frames: (number[] | null)[] = [];
  try {
    let next = api.trackFrame(job.jobId, 0);
    for (let n = 0; n < job.frames; n++) {
      if (cancelled()) throw new Error('cancelled');
      const f = await next;
      if (n + 1 < job.frames) next = api.trackFrame(job.jobId, n + 1);
      frames.push(f ? await landmarksIn(kind, f) : null);
      if (n % 5 === 0) onProgress(n / job.frames);
    }
    if (!frames.some(Boolean)) throw new Error(kind === 'face' ? t("No face found in this clip.") : t("No person found in this clip."));
    const track: LandmarkTrack = { kind, fps: job.fps, frames };
    onProgress(1);
    return await api.trackSave(job.jobId, projectId, a.id, kind, JSON.stringify(track));
  } catch (e) {
    await api.trackCancel(job.jobId).catch(() => {});
    throw e;
  }
}

// ---- reading tracks for drawing (preview and export) ----
const cache = new Map<string, LandmarkTrack | null>();
const loading = new Map<string, Promise<void>>();

/** The track if loaded; otherwise starts loading it and returns null (onLoad runs when it arrives). */
export function getTrack(file: string, onLoad?: () => void): LandmarkTrack | null {
  if (cache.has(file)) return cache.get(file)!;
  if (!loading.has(file)) loading.set(file, loadTrack(file).then(() => onLoad?.()));
  return null;
}
export async function loadTrack(file: string): Promise<void> {
  if (cache.has(file)) return;
  try {
    const { mediaUrl } = await import('./api');
    const res = await fetch(mediaUrl(file));
    cache.set(file, res.ok ? ((await res.json()) as LandmarkTrack) : null);
  } catch {
    cache.set(file, null);
  }
}

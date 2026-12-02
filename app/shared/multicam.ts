// Multicam: several cameras that filmed the same moment, lined up by their sound, in one clip that shows one angle
// at a time. Switching angle cuts the clip at the playhead and shows the new angle from there, so every switch is an
// ordinary cut that can be trimmed, rolled or undone. The sound stays on one angle (the best microphone) throughout.
// Pure.
import { tk } from './tk';
import { baseClip, clipFromAsset, finalize, findClip, newTrack, placeClips, splitAt, uid, updateClip } from './timeline';
import type { Clip, MediaAsset, Project, Timeline } from './types';
import { WAVEFORM_RATE } from './types';

const STEP = 1000 / WAVEFORM_RATE; // ms per waveform peak

/** Where the sound gets louder: the part that lines up between microphones, whatever their level or tone. */
function onsets(peaks: Uint8Array): Float32Array {
  const out = new Float32Array(peaks.length);
  for (let i = 1; i < peaks.length; i++) out[i] = Math.max(0, peaks[i] - peaks[i - 1]);
  let m = 0;
  for (const v of out) m += v;
  m /= out.length || 1;
  let s = 0;
  for (let i = 0; i < out.length; i++) {
    out[i] -= m;
    s += out[i] * out[i];
  }
  s = Math.sqrt(s / (out.length || 1)) || 1;
  for (let i = 0; i < out.length; i++) out[i] /= s;
  return out;
}

/**
 * How many ms after recording `a` started recording `b` started (negative: before), from their waveforms
 * (peaks at WAVEFORM_RATE per second), with a confidence 0..1. They must share at least `minOverlapMs` of sound.
 */
export function syncOffset(a: Uint8Array, b: Uint8Array, minOverlapMs = 2000): { offsetMs: number; confidence: number } {
  const A = onsets(a);
  const B = onsets(b);
  const minOv = Math.max(10, Math.min(Math.round(minOverlapMs / STEP), Math.floor(Math.min(A.length, B.length) * 0.5)));
  let best = -Infinity;
  let second = -Infinity;
  let bestLag = 0;
  const scores = new Map<number, number>();
  // b[j] lines up with a[j + lag]
  for (let lag = -(B.length - minOv); lag <= A.length - minOv; lag++) {
    const j0 = Math.max(0, -lag);
    const j1 = Math.min(B.length, A.length - lag);
    let s = 0;
    for (let j = j0; j < j1; j++) s += A[j + lag] * B[j];
    s /= j1 - j0;
    scores.set(lag, s);
    if (s > best) {
      best = s;
      bestLag = lag;
    }
  }
  // the best peak should stand out from everything not right next to it
  for (const [lag, s] of scores) if (Math.abs(lag - bestLag) > 5 && s > second) second = s;
  const confidence = best <= 0 ? 0 : Math.max(0, Math.min(1, (best - Math.max(0, second)) / best));
  return { offsetMs: Math.round(bestLag * STEP), confidence };
}

/** Start times (ms, the earliest at 0) of each angle on a shared clock, from their waveforms. The first is the reference. */
export function syncAngles(peaks: Uint8Array[]): { startMs: number[]; confidence: number[] } {
  const raw = peaks.map((p, i) => (i === 0 ? { offsetMs: 0, confidence: 1 } : syncOffset(peaks[0], p)));
  const min = Math.min(...raw.map((r) => r.offsetMs));
  return { startMs: raw.map((r) => r.offsetMs - min), confidence: raw.map((r) => r.confidence) };
}

/**
 * A multicam clip from video assets and their start times: a timeline with one track per angle (lined up), and a
 * clip on the main track at `atMs` that shows `angle` 0 and plays the sound of angle `audio` (default the first).
 */
export function makeMulticam(p: Project, assets: MediaAsset[], startMs: number[], atMs: number, name: string = tk('Multicam'), audio = 0): { project: Project; clipId: string } {
  const tracks = [newTrack('main')];
  const angles: string[] = [];
  assets.forEach((a, k) => {
    const tr = newTrack('video');
    tr.clips = [{ ...clipFromAsset(a), startMs: startMs[k] ?? 0 }];
    tracks.push(tr);
    angles.push(tr.id);
  });
  const inner: Timeline = { id: uid('tl'), name, tracks, angles };
  const length = Math.max(...assets.map((a, k) => (startMs[k] ?? 0) + a.durationMs));
  const clip: Clip = { ...baseClip({ kind: 'compound', durationMs: length }), compound: { timelineId: inner.id }, multicam: { angle: 0, audio } };
  const q: Project = { ...p, timelines: [...(p.timelines ?? []), inner], timelineOrder: [...(p.timelineOrder ?? []), inner.id] };
  return { project: finalize(placeClips(q, [clip], atMs)), clipId: clip.id };
}

/** The angles' names (their files'), for a multicam clip. */
export function angleNames(p: Project, c: Clip): string[] {
  const tl = c.compound && (p.timelines ?? []).find((t) => t.id === c.compound!.timelineId);
  if (!tl?.angles) return [];
  return tl.angles.map((id) => {
    const tr = tl.tracks.find((t) => t.id === id);
    const a = tr?.clips[0]?.assetId ? p.assets.find((x) => x.id === tr.clips[0].assetId) : undefined;
    return a?.name ?? '?';
  });
}

/** The multicam clip on the main track under the playhead, if any. */
export function multicamAt(p: Project, t: number): Clip | undefined {
  const main = p.tracks.find((tr) => tr.kind === 'main');
  return main?.clips.find((c) => c.multicam && t >= c.startMs && t < c.startMs + c.durationMs);
}

const MIN_PIECE = 100; // ms: closer than this to a cut, switching changes the piece instead of cutting again

/**
 * Switch to `angle` at time `t`: the multicam clip under `t` is cut there and the part after it shows the angle
 * (until its next cut). Near the start of a piece, the whole piece changes instead.
 */
export function switchAngle(p: Project, t: number, angle: number): { project: Project; clipId: string | null } {
  const c = multicamAt(p, t);
  if (!c || c.multicam!.angle === angle) return { project: p, clipId: c?.id ?? null };
  if (t - c.startMs < MIN_PIECE) return { project: updateClip(p, c.id, (x) => { x.multicam = { ...x.multicam!, angle }; }), clipId: c.id };
  if (c.startMs + c.durationMs - t < MIN_PIECE) return { project: p, clipId: c.id };
  const { project, created } = splitAt(p, t, [c.id]);
  const right = created[0] ?? findRight(project, t);
  if (!right) return { project: p, clipId: null };
  return { project: updateClip(project, right, (x) => { x.multicam = { ...x.multicam!, angle }; }), clipId: right };
}
function findRight(p: Project, t: number): string | undefined {
  return multicamAt(p, t + 1)?.id;
}

/** Use another angle's sound for every piece of this multicam (they share one timeline). */
export function setMulticamAudio(p: Project, timelineId: string, audio: number): Project {
  const q = structuredClone(p);
  for (const tr of q.tracks) for (const c of tr.clips) if (c.multicam && c.compound?.timelineId === timelineId) c.multicam.audio = audio;
  return q;
}

export { findClip };

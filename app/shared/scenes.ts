// Scene (shot) changes: where a clip should be split. ffmpeg finds the changes in the source; this maps them onto a
// clip on the timeline, through its trim and speed.
import { sourceTime } from './anim';
import { MIN_CLIP_MS } from './timeline';
import type { Clip } from './types';

/** Clip-local timeline time at which the clip shows source time `s` (speed curves included). */
export function clipTimeAt(c: Clip, s: number): number {
  let lo = 0;
  let hi = c.durationMs;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (sourceTime(c, mid) < s) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * Where to split a clip (clip-local ms, ascending) for scene changes at source times `scenes`. Changes outside the
 * trimmed part, or too close to an edge or to the previous cut to leave a usable clip, are skipped.
 */
export function sceneCuts(c: Clip, scenes: number[], minGapMs = 500): number[] {
  if (c.reversed) return []; // a reversed clip plays a processed copy: its times don't map simply
  const end = sourceTime(c, c.durationMs);
  const gap = Math.max(minGapMs, MIN_CLIP_MS);
  const out: number[] = [];
  for (const s of [...scenes].sort((a, b) => a - b)) {
    if (s <= c.inMs || s >= end) continue;
    const t = Math.round(clipTimeAt(c, s));
    if (t < gap || c.durationMs - t < gap) continue;
    if (out.length && t - out[out.length - 1] < gap) continue;
    out.push(t);
  }
  return out;
}

/** Parse ffmpeg's `metadata=print` output: the time of each frame that passed the scene filter. */
export function parseSceneTimes(text: string): number[] {
  return [...text.matchAll(/pts_time:([\d.]+)/g)].map((m) => Math.round(Number(m[1]) * 1000));
}

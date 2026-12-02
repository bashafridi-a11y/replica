// Trim tools from pro editors, each keeping the rest of the timeline in place:
//   roll  — move the cut between two touching clips: one gets longer, the other shorter
//   slip  — show a different part of the source in the same place and length
//   slide — move a clip between its neighbours: the one before grows, the one after shrinks
// Moves are limited by the media available and the shortest allowed clip. Pure.
import { avgSpeed, shiftKeyframes } from './anim';
import { assetOf, clipEnd, findClip, finalize, MIN_CLIP_MS } from './timeline';
import type { Clip, Project, Track } from './types';

const clone = <T>(x: T): T => structuredClone(x);
const isFootage = (p: Project, c: Clip) => c.kind === 'media' && assetOf(p, c)?.kind !== 'image' && assetOf(p, c)?.kind !== undefined;
const sp = (c: Clip) => avgSpeed(c.speed);

/** How far (timeline ms) a clip's end can move later, and its start earlier, with the media it has. */
function room(p: Project, c: Clip): { later: number; earlier: number } {
  if (!isFootage(p, c)) return { later: Infinity, earlier: Infinity };
  const a = assetOf(p, c)!;
  return { later: Math.max(0, (a.durationMs - c.inMs) / sp(c) - c.durationMs), earlier: Math.max(0, c.inMs / sp(c)) };
}
const touching = (a: Clip | undefined, b: Clip | undefined) => !!a && !!b && Math.abs(clipEnd(a) - b.startMs) <= 1;

/** Move the end of `left` and the start of `right` together by d (they must touch). */
function rollPair(p: Project, track: Track, left: Clip, right: Clip, d: number): number {
  const max = Math.min(room(p, left).later, right.durationMs - MIN_CLIP_MS);
  const min = -Math.min(left.durationMs - MIN_CLIP_MS, room(p, right).earlier);
  const dd = Math.round(Math.max(min, Math.min(max, d)));
  if (!dd) return 0;
  left.durationMs += dd;
  shiftKeyframes(left, 0, left.durationMs);
  if (isFootage(p, right)) right.inMs = Math.round(right.inMs + dd * sp(right));
  right.durationMs -= dd;
  if (track.kind !== 'main') right.startMs += dd;
  shiftKeyframes(right, -dd, right.durationMs);
  return dd;
}

/** Roll the cut at the end of `clipId` (with the clip after it on the same track) by d ms. */
export function rollEdit(project: Project, clipId: string, d: number): Project {
  const p = clone(project);
  const hit = findClip(p, clipId);
  if (!hit || hit.track.locked) return project;
  const next = hit.track.clips[hit.index + 1];
  if (!next || (hit.track.kind !== 'main' && !touching(hit.clip, next)) || next.transition || hit.clip.transition) return project;
  if (!rollPair(p, hit.track, hit.clip, next, d)) return project;
  return finalize(p, hit.clip.linkId ? hit.clip.id : undefined);
}

/** Slip: the clip stays where it is and as long, showing source d ms later (or earlier). */
export function slipEdit(project: Project, clipId: string, d: number): Project {
  const p = clone(project);
  const hit = findClip(p, clipId);
  if (!hit || hit.track.locked || !isFootage(p, hit.clip)) return project;
  const c = hit.clip;
  const r = room(p, c);
  const dd = Math.max(-r.earlier, Math.min(r.later, d));
  const inMs = Math.round(c.inMs + dd * sp(c));
  if (inMs === c.inMs) return project;
  c.inMs = inMs;
  return finalize(p, c.linkId ? c.id : undefined);
}

/** Slide: the clip moves d ms along the track, the clip before it grows and the clip after it shrinks to match. */
export function slideEdit(project: Project, clipId: string, d: number): Project {
  const p = clone(project);
  const hit = findClip(p, clipId);
  if (!hit || hit.track.locked) return project;
  const { track, index, clip: c } = hit;
  const prev = track.clips[index - 1];
  const next = track.clips[index + 1];
  const hasPrev = track.kind === 'main' ? !!prev : touching(prev, c);
  const hasNext = track.kind === 'main' ? !!next : touching(c, next);
  if (!hasPrev || !hasNext) return project; // slide needs a neighbour each side to give and take the time
  // later: prev grows by d (needs media), next loses d at its start; earlier: the reverse
  const max = Math.min(room(p, prev).later, next.durationMs - MIN_CLIP_MS);
  const min = -Math.min(prev.durationMs - MIN_CLIP_MS, room(p, next).earlier);
  const dd = Math.round(Math.max(min, Math.min(max, d)));
  if (!dd) return project;
  prev.durationMs += dd;
  shiftKeyframes(prev, 0, prev.durationMs);
  if (track.kind !== 'main') c.startMs += dd;
  if (isFootage(p, next)) next.inMs = Math.round(next.inMs + dd * sp(next));
  next.durationMs -= dd;
  if (track.kind !== 'main') next.startMs += dd;
  shiftKeyframes(next, -dd, next.durationMs);
  return finalize(p, c.linkId ? c.id : undefined);
}

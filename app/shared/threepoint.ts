// Three-point editing: mark in and out on a source, then put that part on the timeline at the playhead.
//   insert    — the timeline opens up at the playhead (later clips move along)
//   overwrite — it replaces what is there for its length on the main track (nothing moves)
//   append    — at the end of the main track
// Video and photos go on the main track; sound on an audio track. Pure.
import { clipFromAsset, deleteClips, finalize, mainInsertIndex, mainTrack, MIN_CLIP_MS, placeClips, splitAt } from './timeline';
import type { Clip, MediaAsset, Project } from './types';

/** The marked part of a source as a clip. Photos take `photoMs`. */
export function sourceClip(a: MediaAsset, inMs?: number, outMs?: number, photoMs = 3000): Clip {
  const c = clipFromAsset(a);
  if (a.kind === 'image') return { ...c, durationMs: photoMs };
  const i = Math.max(0, Math.min(a.durationMs - MIN_CLIP_MS, inMs ?? 0));
  const o = Math.max(i + MIN_CLIP_MS, Math.min(a.durationMs, outMs ?? a.durationMs));
  return { ...c, inMs: Math.round(i), durationMs: Math.round(o - i) };
}

const visual = (a: MediaAsset) => a.kind === 'video' || a.kind === 'image';

/** Split the main track's clip under `atMs` so a clip can go in exactly there. */
function cutMainAt(p: Project, atMs: number): Project {
  const under = mainTrack(p).clips.filter((c) => atMs > c.startMs + 1 && atMs < c.startMs + c.durationMs - 1).map((c) => c.id);
  return under.length ? splitAt(p, atMs, under).project : p;
}

function putOnMain(p: Project, c: Clip, atMs: number): Project {
  const q = structuredClone(p);
  const main = mainTrack(q);
  main.clips.splice(mainInsertIndex(main, atMs), 0, c);
  return finalize(q);
}

export function insertEdit(p: Project, a: MediaAsset, c: Clip, atMs: number): Project {
  if (!visual(a)) return placeClips(p, [c], atMs);
  return putOnMain(cutMainAt(p, atMs), c, atMs);
}

export function overwriteEdit(p: Project, a: MediaAsset, c: Clip, atMs: number): Project {
  if (!visual(a)) return placeClips(p, [c], atMs);
  const end = atMs + c.durationMs;
  let q = cutMainAt(cutMainAt(p, end), atMs);
  const covered = mainTrack(q).clips.filter((x) => x.startMs >= atMs - 1 && x.startMs + x.durationMs <= end + 1).map((x) => x.id);
  q = deleteClips(q, covered);
  return putOnMain(q, c, atMs);
}

export function appendEdit(p: Project, a: MediaAsset, c: Clip): Project {
  if (!visual(a)) return placeClips(p, [c], Math.max(0, ...p.tracks.map((t) => t.clips.reduce((m, x) => Math.max(m, x.startMs + x.durationMs), 0))));
  const main = mainTrack(p);
  return putOnMain(p, c, main.clips.reduce((m, x) => Math.max(m, x.startMs + x.durationMs), 0));
}

// Several timelines in one project (sequences): alternative cuts, versions, and the insides of compound clips.
// The open one lives in project.tracks / markers as always, so every other feature works on it unchanged; the others
// wait in project.timelines. Switching swaps them, as one undo step.
import { tk } from './tk';
import { finalize, newTrack, uid } from './timeline';
import type { Project, Timeline } from './types';

export const MAIN_TIMELINE = 'tl_main';
export const currentId = (p: Project) => p.timelineId ?? MAIN_TIMELINE;
export const currentName = (p: Project) => p.timelineName ?? tk('Timeline 1');

/** Every timeline, the open one included, in order. */
export function listTimelines(p: Project): { id: string; name: string; open: boolean }[] {
  const open = { id: currentId(p), name: currentName(p), open: true };
  return [open, ...(p.timelines ?? []).map((t) => ({ id: t.id, name: t.name, open: false }))].sort((a, b) => order(p, a.id) - order(p, b.id));
}
/** Creation order: the main timeline first, then by id (ids are time-ordered). */
const order = (p: Project, id: string) => (id === MAIN_TIMELINE ? -1 : (p.timelineOrder ?? []).indexOf(id));

const pack = (p: Project): Timeline => ({ id: currentId(p), name: currentName(p), tracks: p.tracks, ...(p.markers ? { markers: p.markers } : {}), ...(p.soundEvents ? { soundEvents: p.soundEvents } : {}) });
function unpack(p: Project, t: Timeline): Project {
  const { markers: _m, soundEvents: _s, ...rest } = p;
  return { ...rest, timelineId: t.id, timelineName: t.name, tracks: t.tracks, ...(t.markers ? { markers: t.markers } : {}), ...(t.soundEvents ? { soundEvents: t.soundEvents } : {}) };
}

/** Open another timeline (the open one is kept with the others). */
export function switchTimeline(p: Project, id: string): Project {
  if (id === currentId(p)) return p;
  const target = (p.timelines ?? []).find((t) => t.id === id);
  if (!target) return p;
  const others = [...(p.timelines ?? []).filter((t) => t.id !== id), pack(p)];
  return finalize({ ...unpack(p, target), timelines: others });
}

function add(p: Project, t: Timeline): Project {
  const q = { ...p, timelines: [...(p.timelines ?? []), t], timelineOrder: [...(p.timelineOrder ?? []), t.id] };
  return switchTimeline(q, t.id);
}

/** A new empty timeline, opened. */
export function newTimeline(p: Project, name: string): Project {
  return add(p, { id: uid('tl'), name, tracks: [newTrack('main')] });
}

/** A copy of the open timeline (new clip ids), opened. */
export function duplicateTimeline(p: Project, name: string): Project {
  const tracks = structuredClone(p.tracks).map((tr) => ({ ...tr, id: uid('trk'), clips: tr.clips.map((c) => ({ ...c, id: uid('clp') })) }));
  // linked clips (video + its audio) stay linked to each other in the copy
  const links = new Map<string, string>();
  for (const tr of tracks) for (const c of tr.clips) if (c.linkId) c.linkId = links.get(c.linkId) ?? links.set(c.linkId, uid('lnk')).get(c.linkId)!;
  return add(p, { id: uid('tl'), name, tracks, ...(p.markers ? { markers: structuredClone(p.markers) } : {}) });
}

export function renameTimeline(p: Project, id: string, name: string): Project {
  if (id === currentId(p)) return { ...p, timelineName: name };
  return { ...p, timelines: (p.timelines ?? []).map((t) => (t.id === id ? { ...t, name } : t)) };
}

/** Remove a timeline that isn't open (the open one can't be removed; open another first). */
export function deleteTimeline(p: Project, id: string): Project {
  if (id === currentId(p)) return p;
  return { ...p, timelines: (p.timelines ?? []).filter((t) => t.id !== id), timelineOrder: (p.timelineOrder ?? []).filter((x) => x !== id) };
}

/** Every track in the project, open timeline or not (for "is this media used anywhere?"). */
export const allTracks = (p: Project) => [...p.tracks, ...(p.timelines ?? []).flatMap((t) => t.tracks)];

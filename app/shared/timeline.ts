// Pure timeline operations. Every edit is (project, args) => project.
// Callers pass drafts from Immer or plain objects; functions never mutate inputs.

import { tk } from './tk';
import { durationForSpan, shiftKeyframes, sourceSpan, sourceTime, avgSpeed } from './anim';
import {
  Clip,
  Marker,
  MediaAsset,
  Speed,
  Transition,
  Project,
  PROJECT_VERSION,
  TextStyle,
  Track,
  TrackKind,
} from './types';

export const MIN_CLIP_MS = 100;
export const DEFAULT_IMAGE_MS = 3000;
export const DEFAULT_TEXT_MS = 3000;

let counter = 0;
export function uid(prefix = 'id'): string {
  counter = (counter + 1) % 1e6;
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}${counter.toString(36)}`;
}

const clone = <T>(v: T): T => structuredClone(v);

export function newProject(opts: { id?: string; name: string; width: number; height: number; fps: number }): Project {
  const now = new Date().toISOString();
  return {
    version: PROJECT_VERSION,
    id: opts.id ?? uid('prj'),
    name: opts.name,
    createdAt: now,
    updatedAt: now,
    canvas: { width: opts.width, height: opts.height, fps: opts.fps, background: '#000000' },
    assets: [],
    tracks: [newTrack('main')],
  };
}

export function newTrack(kind: TrackKind): Track {
  return { id: uid('trk'), kind, locked: false, muted: false, hidden: false, clips: [] };
}

export const defaultTextStyle = (): TextStyle => ({
  content: tk('Your text'),
  fontFamily: 'Inter',
  fontSize: 96,
  color: '#ffffff',
  bold: true,
  italic: false,
  align: 'center',
  strokeColor: '#000000',
  strokeWidth: 0,
  shadow: true,
  background: null,
});

export function baseClip(partial: Partial<Clip> & Pick<Clip, 'kind' | 'durationMs'>): Clip {
  return {
    id: uid('clp'),
    startMs: 0,
    inMs: 0,
    volume: 1,
    fadeInMs: 0,
    fadeOutMs: 0,
    transform: { x: 0, y: 0, scale: 1, rotation: 0, flipH: false, flipV: false },
    crop: { l: 0, t: 0, r: 0, b: 0 },
    opacity: 1,
    ...partial,
  };
}

export function clipFromAsset(a: MediaAsset): Clip {
  return baseClip({
    kind: 'media',
    assetId: a.id,
    durationMs: a.kind === 'image' ? DEFAULT_IMAGE_MS : Math.max(MIN_CLIP_MS, a.durationMs),
  });
}

export const clipEnd = (c: Clip) => c.startMs + c.durationMs;

export function trackDuration(t: Track): number {
  return t.clips.reduce((m, c) => Math.max(m, clipEnd(c)), 0);
}

export function projectDuration(p: Project): number {
  return p.tracks.reduce((m, t) => Math.max(m, trackDuration(t)), 0);
}

export function mainTrack(p: Project): Track {
  const t = p.tracks.find((t) => t.kind === 'main');
  if (!t) throw new Error('project has no main track');
  return t;
}

export function findClip(p: Project, clipId: string): { track: Track; clip: Clip; index: number } | null {
  for (const track of p.tracks) {
    const index = track.clips.findIndex((c) => c.id === clipId);
    if (index >= 0) return { track, clip: track.clips[index], index };
  }
  return null;
}

export function assetOf(p: Project, c: Clip): MediaAsset | undefined {
  return c.assetId ? p.assets.find((a) => a.id === c.assetId) : undefined;
}

/** Longest the clip may be given its source, in-point and speed. */
export function maxDuration(p: Project, c: Clip): number {
  if (c.kind === 'compound') {
    // as far as the timeline inside it goes
    const tl = (p.timelines ?? []).find((t) => t.id === c.compound?.timelineId);
    const len = tl ? tl.tracks.reduce((m, t) => Math.max(m, trackDuration(t)), 0) : c.durationMs;
    return Math.max(MIN_CLIP_MS, len - c.inMs);
  }
  const a = assetOf(p, c);
  if (!a || a.kind === 'image' || c.kind !== 'media') return Number.POSITIVE_INFINITY;
  return Math.max(MIN_CLIP_MS, (a.durationMs - c.inMs) / avgSpeed(c.speed));
}

export const MIN_TRANSITION_MS = 100;
/** A transition can use at most half of either neighbouring clip. */
export function maxTransition(a: Clip, b: Clip): number {
  return Math.floor(Math.min(a.durationMs, b.durationMs) / 2);
}

function sortClips(t: Track) {
  t.clips.sort((a, b) => a.startMs - b.startMs);
}

/**
 * Main track is magnetic: clips are packed contiguously from 0, in their current order.
 * A transition overlaps the next clip onto the end of its clip.
 */
export function packMain(t: Track) {
  let at = 0;
  t.clips.forEach((c, i) => {
    const next = t.clips[i + 1];
    if (c.transition) {
      if (!next) delete c.transition;
      else c.transition.durationMs = Math.max(MIN_TRANSITION_MS, Math.min(c.transition.durationMs, maxTransition(c, next)));
      if (c.transition && c.transition.durationMs < MIN_TRANSITION_MS) delete c.transition;
    }
    c.startMs = at;
    at += c.durationMs - (c.transition?.durationMs ?? 0);
  });
}

function overlaps(t: Track, startMs: number, durationMs: number, ignoreIds: Set<string>): boolean {
  const end = startMs + durationMs;
  return t.clips.some((c) => !ignoreIds.has(c.id) && c.startMs < end && clipEnd(c) > startMs);
}

const kindForClip = (p: Project, c: Clip): TrackKind => {
  if (c.kind === 'text') return 'text';
  if (c.kind === 'effect') return 'effect';
  if (c.audioOnly) return 'audio';
  const a = assetOf(p, c);
  return a?.kind === 'audio' ? 'audio' : 'video';
};

/** Track kinds that accept a clip. */
export function accepts(track: Track, p: Project, c: Clip): boolean {
  const k = kindForClip(p, c);
  if (track.kind === 'main') return k === 'video';
  return track.kind === k;
}

/** Insert a new track of `kind` in its band: video/text above main, audio below everything visual. */
function insertTrack(p: Project, kind: TrackKind, nearIndex?: number): Track {
  const t = newTrack(kind);
  if (kind === 'effect') {
    p.tracks.push(t);
    return t;
  }
  if (kind === 'audio') {
    // audio tracks sit at the start (bottom of the stack, shown below main in the UI)
    const mainIdx = p.tracks.findIndex((x) => x.kind === 'main');
    p.tracks.splice(mainIdx, 0, t);
  } else {
    const idx = nearIndex !== undefined ? nearIndex + 1 : p.tracks.length;
    p.tracks.splice(Math.min(idx, p.tracks.length), 0, t);
  }
  return t;
}

/** Index on the main track at which a clip dropped at `atMs` lands (nearest boundary). */
export function mainInsertIndex(t: Track, atMs: number, ignoreId?: string): number {
  const clips = t.clips.filter((c) => c.id !== ignoreId);
  for (let i = 0; i < clips.length; i++) {
    const mid = clips[i].startMs + clips[i].durationMs / 2;
    if (atMs < mid) return i;
  }
  return clips.length;
}

/**
 * Place clips. `target` is a track id or a track kind to create/find.
 * Main track: inserted at the nearest boundary and rippled.
 * Other tracks: at startMs if free, else on the next free track of the same kind (created if needed).
 */
export function placeClips(project: Project, clips: Clip[], atMs: number, targetTrackId?: string): Project {
  const p = clone(project);
  let cursor = Math.max(0, atMs);
  const main = mainTrack(p);
  // a batch dropped on an empty (or explicitly targeted) main track all lands on main
  const toMain = !main.locked && (main.clips.length === 0 || targetTrackId === main.id);
  for (const c0 of clips) {
    const c = clone(c0);
    const kind = kindForClip(p, c);
    let track = targetTrackId ? p.tracks.find((t) => t.id === targetTrackId) : undefined;
    if (track && (!accepts(track, p, c) || track.locked)) track = undefined;
    if (!track && kind === 'video' && toMain) track = main;
    if (track?.kind === 'main') {
      const idx = mainInsertIndex(track, cursor);
      track.clips.splice(idx, 0, c);
      packMain(track);
      cursor = clipEnd(c);
      continue;
    }
    c.startMs = cursor;
    const candidates = p.tracks.filter((t) => t.kind !== 'main' && t.kind === kind && !t.locked);
    const ordered = track ? [track, ...candidates.filter((t) => t !== track)] : candidates;
    let dest = ordered.find((t) => !overlaps(t, c.startMs, c.durationMs, new Set()));
    if (!dest) dest = insertTrack(p, kind, track ? p.tracks.indexOf(track) : undefined);
    dest.clips.push(c);
    sortClips(dest);
    cursor = clipEnd(c);
  }
  return finalize(p);
}

/** Split every clip in `ids` (or every unlocked clip under the playhead if ids is empty) at `atMs`. */
export function splitAt(project: Project, atMs: number, ids: string[]): { project: Project; created: string[] } {
  const p = clone(project);
  const created: string[] = [];
  const want = new Set(ids);
  // linked partners split too
  for (const t of p.tracks) for (const c of t.clips) if (want.has(c.id) && c.linkId) linkedIds(p, c.linkId).forEach((i) => want.add(i));
  const newLinks = new Map<string, string>();
  for (const t of p.tracks) {
    if (t.locked) continue;
    const next: Clip[] = [];
    for (const c of t.clips) {
      const inside = atMs > c.startMs + MIN_CLIP_MS / 2 && atMs < clipEnd(c) - MIN_CLIP_MS / 2;
      if (inside && (want.size === 0 || want.has(c.id))) {
        const leftDur = atMs - c.startMs;
        const right: Clip = clone(c);
        right.id = uid('clp');
        right.startMs = atMs;
        right.durationMs = c.durationMs - leftDur;
        if (c.kind === 'media') {
          const mid = sourceTime(c, leftDur);
          const end = sourceTime(c, c.durationMs);
          right.inMs = mid;
          if (c.speed?.curve) {
            // each half keeps its exact source range at its own average speed
            c.speed = { rate: (mid - c.inMs) / leftDur, keepPitch: c.speed.keepPitch };
            right.speed = { rate: (end - mid) / right.durationMs, keepPitch: c.speed.keepPitch };
          }
        } else if (c.kind === 'compound') right.inMs = c.inMs + leftDur;
        right.fadeInMs = 0;
        c.fadeOutMs = 0;
        shiftKeyframes(right, -leftDur, right.durationMs);
        shiftKeyframes(c, 0, leftDur);
        c.durationMs = leftDur;
        delete c.transition; // the out-transition belongs to the right half now
        if (c.anim?.out) c.anim = { ...c.anim, out: undefined };
        if (right.anim?.in) right.anim = { ...right.anim, in: undefined };
        if (c.linkId) {
          if (!newLinks.has(c.linkId)) newLinks.set(c.linkId, uid('lnk'));
          right.linkId = newLinks.get(c.linkId);
        }
        next.push(c, right);
        created.push(right.id);
      } else next.push(c);
    }
    t.clips = next;
  }
  return { project: finalize(p), created };
}

export function linkedIds(p: Project, linkId: string): string[] {
  return p.tracks.flatMap((t) => t.clips.filter((c) => c.linkId === linkId).map((c) => c.id));
}

export function deleteClips(project: Project, ids: string[]): Project {
  const p = clone(project);
  const kill = new Set(ids);
  for (const t of p.tracks) for (const c of t.clips) if (kill.has(c.id) && c.linkId) linkedIds(p, c.linkId).forEach((i) => kill.add(i));
  for (const t of p.tracks) {
    if (t.locked) continue;
    t.clips = t.clips.filter((c) => !kill.has(c.id));
  }
  return finalize(p);
}

/**
 * Trim an edge to an absolute timeline time.
 * Main track: the clip changes length and the rest ripples (start edge keeps the clip's position).
 * Other tracks: clamped by neighbours.
 */
export function trimClip(project: Project, clipId: string, edge: 'start' | 'end', toMs: number): Project {
  const p = clone(project);
  const hit = findClip(p, clipId);
  if (!hit || hit.track.locked) return project;
  const { track, clip: c, index } = hit;
  // clips with a start point in a source: footage, and compound clips (in the timeline inside them)
  const isMedia = (c.kind === 'media' && assetOf(p, c)?.kind !== 'image') || c.kind === 'compound';
  if (edge === 'end') {
    let end = toMs;
    if (track.kind !== 'main') {
      const nextClip = track.clips[index + 1];
      if (nextClip) end = Math.min(end, nextClip.startMs);
    }
    let dur = Math.max(MIN_CLIP_MS, end - c.startMs);
    if (isMedia) dur = Math.min(dur, maxDuration(p, c));
    c.durationMs = Math.round(dur);
    shiftKeyframes(c, 0, c.durationMs);
  } else {
    const end = clipEnd(c);
    let start = toMs;
    if (track.kind !== 'main') {
      const prev = track.clips[index - 1];
      start = Math.max(start, prev ? clipEnd(prev) : 0);
    }
    start = Math.min(start, end - MIN_CLIP_MS);
    let delta = start - c.startMs; // >0 shortens
    const sp = avgSpeed(c.speed);
    if (isMedia) delta = Math.max(delta, -c.inMs / sp);
    if (track.kind === 'main') {
      if (isMedia) c.inMs = Math.round(c.inMs + delta * sp);
      c.durationMs = Math.round(c.durationMs - delta);
    } else {
      c.startMs = Math.round(c.startMs + delta);
      if (isMedia) c.inMs = Math.round(c.inMs + delta * sp);
      c.durationMs = Math.round(end - c.startMs);
    }
    shiftKeyframes(c, -Math.round(delta), c.durationMs);
  }
  c.fadeInMs = Math.min(c.fadeInMs, c.durationMs);
  c.fadeOutMs = Math.min(c.fadeOutMs, c.durationMs);
  return finalize(p, c.linkId ? c.id : undefined);
}

/**
 * Move a clip to `toTrackId` at `toMs`. Main track reorders; other tracks need a free slot,
 * otherwise the clip lands on a new track. Returns the original project if the move is impossible.
 */
export function moveClip(project: Project, clipId: string, toTrackId: string | 'new', toMs: number): Project {
  const p = clone(project);
  const hit = findClip(p, clipId);
  if (!hit || hit.track.locked) return project;
  const { track: from, clip: c } = hit;
  let dest = toTrackId === 'new' ? undefined : p.tracks.find((t) => t.id === toTrackId);
  if (dest && (!accepts(dest, p, c) || dest.locked)) dest = from;
  if (!dest) {
    const kind = from.kind === 'main' ? 'video' : from.kind;
    dest = insertTrack(p, kind, p.tracks.indexOf(from));
  }
  from.clips = from.clips.filter((x) => x.id !== c.id);
  if (from.kind === 'main') packMain(from);
  if (dest.kind === 'main') {
    const idx = mainInsertIndex(dest, toMs);
    dest.clips.splice(idx, 0, c);
    packMain(dest);
  } else {
    c.startMs = Math.max(0, Math.round(toMs));
    if (overlaps(dest, c.startMs, c.durationMs, new Set([c.id]))) {
      // try snapping into the gap after/before the overlapped clip, else new track
      const fit = nearestFreeStart(dest, c.startMs, c.durationMs, c.id);
      if (fit !== null) c.startMs = fit;
      else {
        dest = insertTrack(p, dest.kind, p.tracks.indexOf(dest));
      }
    }
    dest.clips.push(c);
    sortClips(dest);
  }
  return finalize(p, c.linkId ? c.id : undefined);
}

function nearestFreeStart(t: Track, startMs: number, durationMs: number, ignoreId: string): number | null {
  const others = t.clips.filter((c) => c.id !== ignoreId).sort((a, b) => a.startMs - b.startMs);
  const candidates = [0, ...others.map(clipEnd), ...others.map((c) => c.startMs - durationMs)].filter((s) => s >= 0);
  let best: number | null = null;
  for (const s of candidates) {
    if (overlaps(t, s, durationMs, new Set([ignoreId]))) continue;
    if (best === null || Math.abs(s - startMs) < Math.abs(best - startMs)) best = s;
  }
  // only accept a fit that is close (within the clip's own length)
  return best !== null && Math.abs(best - startMs) <= durationMs ? best : null;
}

/** Extract the audio of a video clip onto an audio track, linked. The video clip goes silent. */
export function extractAudio(project: Project, clipId: string): Project {
  const hit = findClip(project, clipId);
  if (!hit) return project;
  const a = assetOf(project, hit.clip);
  if (!a || a.kind !== 'video' || !a.hasAudio) return project;
  const linkId = hit.clip.linkId ?? uid('lnk');
  const audio = baseClip({
    kind: 'media',
    assetId: a.id,
    startMs: hit.clip.startMs,
    inMs: hit.clip.inMs,
    durationMs: hit.clip.durationMs,
    volume: hit.clip.volume,
    fadeInMs: hit.clip.fadeInMs,
    fadeOutMs: hit.clip.fadeOutMs,
    linkId,
    audioOnly: true,
  });
  const p = clone(project);
  const h = findClip(p, clipId)!;
  h.clip.linkId = linkId;
  h.clip.volume = 0;
  // put on an audio track at the same time
  let dest = p.tracks.find((t) => t.kind === 'audio' && !t.locked && !overlaps(t, audio.startMs, audio.durationMs, new Set()));
  if (!dest) dest = insertTrack(p, 'audio');
  dest.clips.push(audio);
  sortClips(dest);
  return finalize(p);
}

export function unlink(project: Project, clipId: string): Project {
  const hit = findClip(project, clipId);
  if (!hit?.clip.linkId) return project;
  const p = clone(project);
  const link = hit.clip.linkId;
  for (const t of p.tracks) for (const c of t.clips) if (c.linkId === link) delete c.linkId;
  return p;
}

export function duplicateClips(project: Project, ids: string[]): { project: Project; created: string[] } {
  let p = project;
  const created: string[] = [];
  for (const id of ids) {
    const hit = findClip(p, id);
    if (!hit) continue;
    const copy = { ...structuredClone(hit.clip), id: uid('clp') };
    delete copy.linkId;
    p = placeClips(p, [copy], clipEnd(hit.clip), hit.track.id);
    created.push(copy.id);
  }
  return { project: p, created };
}

/** Paste copies of clips at `atMs`, keeping their relative offsets, onto tracks of the same kind. */
export function pasteClips(project: Project, clips: Clip[], atMs: number): { project: Project; created: string[] } {
  if (!clips.length) return { project, created: [] };
  const first = Math.min(...clips.map((c) => c.startMs));
  let p = project;
  const created: string[] = [];
  for (const src of clips) {
    if (src.assetId && !p.assets.some((a) => a.id === src.assetId)) continue;
    const copy = { ...structuredClone(src), id: uid('clp') };
    delete copy.linkId;
    p = placeClips(p, [copy], atMs + (src.startMs - first));
    created.push(copy.id);
  }
  return { project: p, created };
}

export function updateClip(project: Project, clipId: string, patch: (c: Clip) => void): Project {
  const p = clone(project);
  const hit = findClip(p, clipId);
  if (!hit) return project;
  patch(hit.clip);
  hit.clip.durationMs = Math.max(MIN_CLIP_MS, Math.round(hit.clip.durationMs));
  return finalize(p, hit.clip.linkId ? hit.clip.id : undefined);
}

export function updateTrack(project: Project, trackId: string, patch: Partial<Pick<Track, 'locked' | 'muted' | 'hidden'>>): Project {
  const p = clone(project);
  const t = p.tracks.find((t) => t.id === trackId);
  if (t) Object.assign(t, patch);
  return p;
}

export function addAssets(project: Project, assets: MediaAsset[]): Project {
  const p = clone(project);
  for (const a of assets) {
    const i = p.assets.findIndex((x) => x.id === a.id);
    if (i >= 0) p.assets[i] = a;
    else p.assets.push(a);
  }
  return p;
}

export function removeAsset(project: Project, assetId: string): Project {
  const ids = project.tracks.flatMap((t) => t.clips.filter((c) => c.assetId === assetId).map((c) => c.id));
  const p = clone(deleteClips(project, ids));
  p.assets = p.assets.filter((a) => a.id !== assetId);
  // the project's other timelines lose their clips of it too (main tracks close up)
  p.timelines = p.timelines?.map((tl) => ({ ...tl, tracks: tl.tracks.map((t) => ({ ...t, clips: t.clips.filter((c) => c.assetId !== assetId) })) }));
  for (const tl of p.timelines ?? []) for (const t of tl.tracks) if (t.kind === 'main') packMain(t);
  return p;
}

/**
 * Keep invariants: main track packed, tracks sorted, linked clips follow their leader,
 * empty non-main tracks removed.
 */
export function finalize(p: Project, leaderId?: string): Project {
  for (const t of p.tracks) {
    if (t.kind === 'main') packMain(t);
    else sortClips(t);
  }
  syncLinks(p, leaderId);
  for (const t of p.tracks) if (t.kind === 'main') packMain(t);
  p.tracks = p.tracks.filter((t) => t.kind === 'main' || t.clips.length > 0);
  return p;
}

/** Linked clips copy start/in/duration from a leader: the given clip, else the clip on a visual track. */
function syncLinks(p: Project, leaderId?: string) {
  const groups = new Map<string, { clip: Clip; track: Track }[]>();
  for (const t of p.tracks)
    for (const c of t.clips) if (c.linkId) groups.set(c.linkId, [...(groups.get(c.linkId) ?? []), { clip: c, track: t }]);
  for (const members of groups.values()) {
    if (members.length < 2) {
      delete members[0].clip.linkId;
      continue;
    }
    const leader =
      members.find((m) => m.clip.id === leaderId && m.track.kind !== 'audio') ??
      members.find((m) => m.track.kind !== 'audio') ??
      members.find((m) => m.clip.id === leaderId) ??
      members[0];
    for (const m of members) {
      if (m === leader) continue;
      m.clip.startMs = leader.clip.startMs;
      m.clip.inMs = leader.clip.inMs;
      m.clip.durationMs = leader.clip.durationMs;
    }
    for (const m of members) if (m.track.kind !== 'main') sortClips(m.track);
  }
}

/** If an audio-track leader was edited, push its timing to the visual partner first. */
export function leaderFor(p: Project, clipId: string): string {
  const hit = findClip(p, clipId);
  if (!hit?.clip.linkId || hit.track.kind !== 'audio') return clipId;
  const partner = p.tracks.flatMap((t) => (t.kind !== 'audio' ? t.clips : [])).find((c) => c.linkId === hit.clip.linkId);
  return partner?.id ?? clipId;
}

/** Snap `ms` to the nearest point within `thresholdMs`; returns the snapped value and the point hit. */
export function snap(ms: number, points: number[], thresholdMs: number): { ms: number; hit: number | null } {
  let best: number | null = null;
  for (const pt of points) if (Math.abs(pt - ms) <= thresholdMs && (best === null || Math.abs(pt - ms) < Math.abs(best - ms))) best = pt;
  return best === null ? { ms, hit: null } : { ms: best, hit: best };
}

export function snapPoints(p: Project, playheadMs: number, excludeIds: Set<string>): number[] {
  const pts = [0, playheadMs, ...(p.markers ?? []).map((m) => m.t)];
  for (const t of p.tracks)
    for (const c of t.clips) {
      if (excludeIds.has(c.id)) continue;
      pts.push(c.startMs, clipEnd(c));
      pts.push(...beatTimes(p, c));
    }
  return pts;
}

/** Detected beats of a clip's source, mapped onto the timeline. */
export function beatTimes(p: Project, c: Clip): number[] {
  const a = assetOf(p, c);
  if (!a?.beats?.length || c.speed?.curve || c.reversed) return [];
  const r = avgSpeed(c.speed);
  const out: number[] = [];
  for (const b of a.beats) {
    const t = (b - c.inMs) / r;
    if (t >= 0 && t <= c.durationMs) out.push(c.startMs + t);
  }
  return out;
}

/** Change speed, keeping the same source range (the clip gets shorter or longer; main ripples). */
export function setSpeed(project: Project, clipId: string, speed: Speed | undefined): Project {
  return updateClip(project, clipId, (c) => {
    const span = sourceSpan(c);
    const oldDur = c.durationMs;
    if (!speed || (speed.rate === 1 && !speed.curve)) delete c.speed;
    else c.speed = speed;
    c.durationMs = Math.max(MIN_CLIP_MS, Math.round(durationForSpan(span, c.speed)));
    // keyframes and fades scale with the clip
    const k = c.durationMs / oldDur;
    if (c.keyframes) for (const kfs of Object.values(c.keyframes)) kfs?.forEach((kf) => (kf.t = Math.round(kf.t * k)));
    c.fadeInMs = Math.min(c.durationMs, Math.round(c.fadeInMs * k));
    c.fadeOutMs = Math.min(c.durationMs, Math.round(c.fadeOutMs * k));
  });
}

export function setTransition(project: Project, clipId: string, t: Transition | null): Project {
  return updateClip(project, clipId, (c) => {
    if (t) c.transition = t;
    else delete c.transition;
  });
}

/** The main-track clip after `clipId`, if any. */
export function nextOnMain(p: Project, clipId: string): Clip | undefined {
  const m = mainTrack(p);
  const i = m.clips.findIndex((c) => c.id === clipId);
  return i >= 0 ? m.clips[i + 1] : undefined;
}

/** Clips visible at time t, bottom to top. Audio tracks excluded. */
export function visibleAt(p: Project, t: number): { track: Track; clip: Clip }[] {
  const out: { track: Track; clip: Clip }[] = [];
  for (const track of p.tracks) {
    if (track.hidden || track.kind === 'audio' || track.kind === 'effect') continue;
    for (const clip of track.clips) if (t >= clip.startMs && t < clipEnd(clip)) out.push({ track, clip });
  }
  return out;
}

/** Validate and migrate a loaded project. Throws with a readable message on garbage. */
export function validateProject(raw: unknown): Project {
  const p = raw as Project;
  if (!p || typeof p !== 'object') throw new Error('Project file is empty or unreadable');
  if (p.version !== 1 && p.version !== PROJECT_VERSION) throw new Error(`Unsupported project version ${String(p.version)}`);
  if (!p.canvas || !Array.isArray(p.tracks) || !Array.isArray(p.assets)) throw new Error('Project file is missing required fields');
  if (!p.tracks.some((t) => t.kind === 'main')) p.tracks.unshift(newTrack('main'));
  // markers were plain times before they could have names
  if (Array.isArray(p.markers)) p.markers = (p.markers as unknown[]).map((m) => (typeof m === 'number' ? { t: m } : (m as Marker))).filter((m) => Number.isFinite(m.t));
  const out = finalize(clone(p));
  out.version = PROJECT_VERSION; // v1 -> v2: every new field is optional
  return out;
}

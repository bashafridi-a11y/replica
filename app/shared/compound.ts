// Compound clips: a group of clips folded into one clip that plays another timeline of the project (like a nested
// sequence). For playing and exporting, compound clips are expanded back into the clips inside them, moved to the
// compound's place and time, cut to the part it shows, and placed/sized/turned/faded with it. Preview, export and
// the sound mix all read the expanded project, so they agree.
import { avgSpeed, shiftKeyframes } from './anim';
import { tk } from './tk';
import { baseClip, deleteClips, finalize, newTrack, trackDuration, uid } from './timeline';
import type { Clip, Keyframe, Project, Timeline, Track } from './types';

export const timelineOf = (p: Project, c: Clip): Timeline | undefined => (c.compound ? (p.timelines ?? []).find((t) => t.id === c.compound!.timelineId) : undefined);
export const timelineLength = (t: Timeline) => t.tracks.reduce((m, tr) => Math.max(m, trackDuration(tr)), 0);

const has = (p: Project) => p.tracks.some((t) => t.clips.some((c) => c.kind === 'compound'));
const cache = new WeakMap<Project, Project>();

/** The project with every compound clip replaced by the clips inside it. The same object when there are none. */
export function expandCompounds(p: Project): Project {
  if (!has(p)) return p;
  let out = cache.get(p);
  if (!out) {
    out = { ...p, tracks: expandTracks(p, p.tracks, 0) };
    cache.set(p, out);
  }
  return out;
}

function expandTracks(p: Project, tracks: Track[], depth: number): Track[] {
  const out: Track[] = [];
  for (const track of tracks) {
    const compounds = track.clips.filter((c) => c.kind === 'compound');
    if (!compounds.length) {
      out.push(track);
      continue;
    }
    out.push({ ...track, clips: track.clips.filter((c) => c.kind !== 'compound') });
    if (depth > 4) continue; // a compound inside itself (or very deep): stop
    for (const c of compounds) {
      const inner = timelineOf(p, c);
      if (!inner) continue;
      // compounds inside compounds first
      // multicam: only the angle shown (silent unless it's also the one heard) and the angle heard (sound only)
      const pick = (tracks: Track[]): Track[] => {
        if (!c.multicam || !inner.angles) return tracks;
        const out2: Track[] = [];
        for (const it of tracks) {
          const k = inner.angles.indexOf(it.id);
          if (k < 0) continue;
          const shown = k === c.multicam.angle;
          const heard = k === c.multicam.audio;
          if (!shown && !heard) continue;
          out2.push(shown && heard ? it : { ...it, clips: it.clips.map((ic) => (shown ? { ...ic, volume: 0, keyframes: ic.keyframes ? { ...ic.keyframes, volume: undefined } : undefined } : { ...ic, audioOnly: true })) });
        }
        return out2;
      };
      for (const it of expandTracks(p, pick(inner.tracks), depth + 1)) {
        out.push({ ...it, id: `${track.id}~${c.id}~${it.id}`, hidden: track.hidden || it.hidden, muted: track.muted || it.muted, clips: it.clips.flatMap((ic) => placeInside(c, ic)) });
      }
    }
  }
  return out;
}

const rad = (deg: number) => (deg * Math.PI) / 180;

/** An inner clip as it plays inside compound clip `c` on the outer timeline, or nothing if outside its stretch. */
function placeInside(c: Clip, ic: Clip): Clip[] {
  const w0 = c.inMs;
  const w1 = c.inMs + c.durationMs;
  const end = ic.startMs + ic.durationMs;
  if (end <= w0 || ic.startMs >= w1) return [];
  const left = Math.max(0, w0 - ic.startMs);
  const right = Math.max(0, end - w1);
  const n: Clip = structuredClone(ic);
  n.id = `${c.id}~${ic.id}`;
  if (n.linkId) n.linkId = `${c.id}~${n.linkId}`;
  n.startMs = c.startMs + ic.startMs + left - w0;
  n.durationMs = ic.durationMs - left - right;
  if (n.kind === 'media') n.inMs = Math.round(n.inMs + left * avgSpeed(n.speed));
  if (left || right) shiftKeyframes(n, -left, n.durationMs);
  if (left && n.transition) delete n.transition; // cut through on the left: no transition from before the stretch
  // the compound's place, size, turn and fade apply to everything inside it
  const T = c.transform;
  const s = T.scale;
  const r = rad(T.rotation);
  const pos = (x: number, y: number) => ({ x: T.x + s * (Math.cos(r) * x - Math.sin(r) * y), y: T.y + s * (Math.sin(r) * x + Math.cos(r) * y) });
  const p0 = pos(n.transform.x, n.transform.y);
  n.transform = { ...n.transform, x: p0.x, y: p0.y, scale: n.transform.scale * s, rotation: n.transform.rotation + T.rotation };
  n.opacity = n.opacity * c.opacity;
  const k = n.keyframes;
  if (k) {
    const map = (kfs: Keyframe[] | undefined, f: (v: number) => number) => kfs?.map((x) => ({ ...x, v: f(x.v) }));
    // keyframed positions move and scale with the compound (its turn is applied to still positions only)
    if (k.x) k.x = map(k.x, (v) => T.x + s * v);
    if (k.y) k.y = map(k.y, (v) => T.y + s * v);
    if (k.scale) k.scale = map(k.scale, (v) => v * s);
    if (k.rotation) k.rotation = map(k.rotation, (v) => v + T.rotation);
    if (k.opacity) k.opacity = map(k.opacity, (v) => v * c.opacity);
    if (k.volume) k.volume = map(k.volume, (v) => v * c.volume);
  }
  n.volume = n.volume * c.volume;
  return [n];
}

/**
 * Fold clips into a compound clip: they move into a new timeline (keeping their tracks and timing) and one clip
 * playing it takes their place. Linked partners come along. Returns the project and the new clip's id.
 */
export function makeCompound(p: Project, clipIds: string[], name: string = tk('Compound clip')): { project: Project; clipId: string | null } {
  const want = new Set(clipIds);
  for (const t of p.tracks) for (const c of t.clips) if (want.has(c.id) && c.linkId) for (const t2 of p.tracks) for (const c2 of t2.clips) if (c2.linkId === c.linkId) want.add(c2.id);
  const picked = p.tracks.flatMap((t) => t.clips.filter((c) => want.has(c.id) && c.kind !== 'effect').map((c) => ({ t, c })));
  if (!picked.length) return { project: p, clipId: null };
  const start = Math.min(...picked.map((x) => x.c.startMs));
  const end = Math.max(...picked.map((x) => x.c.startMs + x.c.durationMs));
  // the inside: one track per track the clips came from, in the same order, times from 0
  const tracks: Track[] = [];
  for (const t of p.tracks) {
    const cs = picked.filter((x) => x.t === t).map((x) => ({ ...structuredClone(x.c), startMs: x.c.startMs - start }));
    if (cs.length) tracks.push({ ...newTrack(t.kind === 'main' ? 'main' : t.kind), clips: cs });
  }
  if (!tracks.some((t) => t.kind === 'main')) tracks.unshift(newTrack('main'));
  const inner: Timeline = { id: uid('tl'), name, tracks: finalize({ ...p, tracks }).tracks };
  const onMain = picked.some((x) => x.t.kind === 'main');
  const home = onMain ? p.tracks.find((t) => t.kind === 'main')! : picked[0].t;
  let q = deleteClips(p, [...want]);
  const clip: Clip = { ...baseClip({ kind: 'compound', startMs: start, durationMs: Math.max(1, Math.min(end - start, timelineLength(inner))) }), compound: { timelineId: inner.id } };
  q = structuredClone(q);
  const tr = q.tracks.find((t) => t.id === home.id)!;
  if (tr.kind === 'main') {
    // on the magnetic track, it goes where the first folded clip was
    const at = tr.clips.findIndex((c) => c.startMs >= start - 1);
    tr.clips.splice(at < 0 ? tr.clips.length : at, 0, clip);
  } else tr.clips.push(clip);
  q.timelines = [...(q.timelines ?? []), inner];
  q.timelineOrder = [...(q.timelineOrder ?? []), inner.id];
  return { project: finalize(q), clipId: clip.id };
}

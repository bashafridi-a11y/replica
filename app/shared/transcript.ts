// Edit by transcript: cutting words (or pauses) out of the transcript cuts the video.
// rippleDeleteRange removes a time range from every track and closes the gap, keeping captions in sync.
import { avgSpeed, shiftKeyframes } from './anim';
import { wordsFor } from './captions';
import { deleteClips, finalize, mainTrack, MIN_CLIP_MS, splitAt, uid } from './timeline';
import type { Clip, Project, Track } from './types';

export interface TWord {
  id: string; // `${clipId}:${index}`
  clipId: string;
  index: number;
  start: number; // timeline ms
  end: number;
  text: string;
}

export function transcriptWords(p: Project): TWord[] {
  const t = p.tracks.find((x) => x.captions);
  if (!t) return [];
  return [...t.clips]
    .sort((a, b) => a.startMs - b.startMs)
    .flatMap((c) => wordsFor(c).map((w, i) => ({ id: `${c.id}:${i}`, clipId: c.id, index: i, start: c.startMs + w.t0, end: c.startMs + w.t1, text: w.text })));
}

const FILLERS = /^(um+|uh+|erm+|er|ah+|hmm+|mm+|uhm|like|you know)[.,!?]*$/i;
export const isFiller = (w: TWord) => FILLERS.test(w.text);

/** Ranges to cut for a set of selected words: each run of words up to where the next kept word starts. */
export function rangesForWords(words: TWord[], selected: Set<string>): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < words.length; i++) {
    if (!selected.has(words[i].id)) continue;
    let j = i;
    while (j + 1 < words.length && selected.has(words[j + 1].id)) j++;
    const start = words[i].start;
    const next = words[j + 1];
    // take the pause after the last deleted word too, unless it's long (then keep a natural breath)
    const end = next && next.start - words[j].end < 1000 ? next.start : words[j].end + 120;
    out.push([Math.round(start), Math.round(end)]);
    i = j;
  }
  return out;
}

/** Silences between words longer than `minGap`, leaving `keep` ms of air on each side. */
export function pauseRanges(words: TWord[], minGap = 800, keep = 150): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < words.length; i++) {
    const gap = words[i + 1].start - words[i].end;
    if (gap > minGap) out.push([Math.round(words[i].end + keep), Math.round(words[i + 1].start - keep)]);
  }
  return out;
}

/** Cut [a, b) out of a non-main clip; returns the clips that remain (shifted to close the gap). */
function cutClip(c: Clip, a: number, b: number, captions: boolean): Clip[] {
  const d = b - a;
  const end = c.startMs + c.durationMs;
  if (end <= a) return [c];
  if (c.startMs >= b) return [{ ...c, startMs: c.startMs - d }];
  if (captions && c.kind === 'text') {
    // keep the words whose middle is outside the cut, and move the later ones back
    const kept = wordsFor(c)
      .map((w) => ({ ...w, s: c.startMs + w.t0, e: c.startMs + w.t1 }))
      .filter((w) => {
        const mid = (w.s + w.e) / 2;
        return mid < a || mid >= b;
      })
      .map((w) => (w.s >= b ? { ...w, s: w.s - d, e: w.e - d } : { ...w, e: Math.min(w.e, w.s >= a ? w.e : Math.max(w.s + 50, Math.min(w.e, a))) }));
    if (!kept.length) return [];
    const s = kept[0].s;
    const e = Math.max(...kept.map((w) => w.e));
    return [{
      ...c,
      startMs: s,
      durationMs: Math.max(100, e - s),
      text: { ...c.text!, content: kept.map((w) => w.text).join(' ') },
      caption: { words: kept.map((w) => ({ t0: w.s - s, t1: w.e - s, text: w.text })) },
    }];
  }
  const sp = c.kind === 'media' ? avgSpeed(c.speed) : 0;
  if (c.startMs >= a && end <= b) return []; // entirely inside
  if (c.startMs < a && end > b) {
    // spans the cut: keep the part before and the part after, joined
    const left: Clip = { ...structuredClone(c), durationMs: a - c.startMs, fadeOutMs: 0 };
    shiftKeyframes(left, 0, left.durationMs);
    const right: Clip = { ...structuredClone(c), id: uid('clp'), startMs: a, durationMs: end - b, inMs: c.inMs + (b - c.startMs) * sp, fadeInMs: 0 };
    shiftKeyframes(right, -(b - c.startMs), right.durationMs);
    delete left.linkId;
    delete right.linkId;
    return [left, right];
  }
  if (c.startMs < a) {
    const left: Clip = { ...structuredClone(c), durationMs: a - c.startMs };
    shiftKeyframes(left, 0, left.durationMs);
    return [left];
  }
  // starts inside the cut, ends after it
  const cutIn = b - c.startMs;
  const right: Clip = { ...structuredClone(c), startMs: a, durationMs: end - b, inMs: c.inMs + cutIn * sp };
  shiftKeyframes(right, -cutIn, right.durationMs);
  return [right];
}

/** Remove [a, b) from the whole timeline. Main track ripples; everything else shifts to stay in sync. */
export function rippleDeleteRange(project: Project, a: number, b: number): Project {
  if (b - a < 20) return project;
  let p = project;
  // A main clip can't be split within MIN_CLIP_MS/2 of its edge, so a cut ending there would remove less video than
  // captions/music and drift them apart. Snap such cut ends onto the clip edge, for every track alike.
  const edges = mainTrack(p).clips.flatMap((c) => [c.startMs, c.startMs + c.durationMs]);
  const snapTo = (t: number) => edges.find((e) => Math.abs(e - t) < MIN_CLIP_MS / 2 + 1) ?? t;
  [a, b] = [snapTo(a), snapTo(b)];
  if (b - a < 20) return project;
  // main track (and anything linked to it) via split + delete, so transitions and links stay valid
  const main = mainTrack(p);
  if (!main.locked) {
    const at = (t: number) => mainTrack(p).clips.filter((c) => t > c.startMs + 1 && t < c.startMs + c.durationMs - 1).map((c) => c.id);
    p = splitAt(p, b, at(b)).project;
    p = splitAt(p, a, at(a)).project;
    const inside = mainTrack(p).clips.filter((c) => c.startMs >= a - 1 && c.startMs + c.durationMs <= b + 1).map((c) => c.id);
    p = deleteClips(p, inside);
  }
  const linked = new Set(mainTrack(p).clips.map((c) => c.linkId).filter(Boolean));
  p = structuredClone(p);
  p.tracks = p.tracks.map((t: Track) => {
    if (t.kind === 'main' || t.locked) return t;
    const clips = t.clips.flatMap((c) => (c.linkId && linked.has(c.linkId) ? [c] : cutClip(c, a, b, !!t.captions)));
    return { ...t, clips };
  });
  p.markers = (p.markers ?? []).filter((m) => m.t < a || m.t >= b).map((m) => (m.t >= b ? { ...m, t: m.t - (b - a) } : m));
  if (p.soundEvents?.length) p.soundEvents = shiftEvents(p.soundEvents, a, b);
  return finalize(p);
}

/** Sound events after removing [a, b): later ones move back, overlapping ones shrink, ones inside go. */
export function shiftEvents<T extends { start: number; end: number }>(events: T[], a: number, b: number): T[] {
  const d = b - a;
  const at = (t: number) => (t <= a ? t : t >= b ? t - d : a);
  return events.map((e) => ({ ...e, start: at(e.start), end: at(e.end) })).filter((e) => e.end - e.start >= 50);
}

/** Apply several cuts, latest first so earlier times stay valid. */
export function cutRanges(p: Project, ranges: [number, number][]): Project {
  const merged = [...ranges].sort((x, y) => x[0] - y[0]).reduce<[number, number][]>((acc, r) => {
    const last = acc[acc.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else acc.push([...r]);
    return acc;
  }, []);
  return merged.reverse().reduce((acc, [a, b]) => rippleDeleteRange(acc, a, b), p);
}

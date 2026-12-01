// Auto-edit for talking videos, fully offline: cut filler sounds, stutters, abandoned takes and long silences,
// then add punch-in zooms at sentence changes. Works from the caption words (their timings), so it needs captions.
// Pure: the UI generates captions first when there are none.
import { setKeyframe } from './anim';
import { tk } from './tk';
import { assetOf, mainTrack } from './timeline';
import { cutRanges, transcriptWords, type TWord } from './transcript';
import type { Project } from './types';

export interface AutoEditOptions {
  fillers: boolean; // um, uh, erm… (not "like"/"you know": too often meant)
  retakes: boolean; // false starts and repeated phrases: keep the last take
  pauses: boolean; // silences longer than pauseMs
  zooms: boolean; // alternate a gentle zoom-in at each new sentence (jump-cut "punch-ins")
  pacing?: Pacing;
  pauseMs?: number; // overrides the pacing's threshold
  zoom?: number; // scale for punched-in sentences
}
export const DEFAULT_AUTO_EDIT: AutoEditOptions = { fillers: true, retakes: true, pauses: true, zooms: true, pacing: 'natural', zoom: 1.12 };

export interface AutoEditReport {
  fillers: number; // words removed
  retakes: number; // words removed as repeats or abandoned takes
  pauses: number; // silences shortened
  beats: number; // pauses kept on purpose (after a question, a punchline, laughter)
  zooms: number; // punch-ins added
  removedMs: number; // how much shorter the timeline got
  plannedMs: number; // total length of the cut ranges (equal to removedMs unless cuts fall past the end)
  beforeMs: number;
  afterMs: number;
}

const STRICT_FILLER = /^(um+|uh+|uhm+|erm+|er|ah+|hmm+|mm+)$/i;
// one-word repeats that are usually on purpose ("very very", "no no")
const INTENDED_REPEAT = new Set(['very', 'really', 'so', 'no', 'yes', 'yeah', 'ha', 'bye', 'go', 'more', 'again', 'okay', 'ok']);
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}']+/gu, '');

/** Sentences: break after . ! ? or at a gap longer than gapMs. */
export function sentences(words: TWord[], gapMs = 700): TWord[][] {
  const out: TWord[][] = [];
  let cur: TWord[] = [];
  words.forEach((w, i) => {
    if (cur.length && w.start - words[i - 1].end > gapMs) {
      out.push(cur);
      cur = [];
    }
    cur.push(w);
    if (/[.!?]["')\]]*$/.test(w.text)) {
      out.push(cur);
      cur = [];
    }
  });
  if (cur.length) out.push(cur);
  return out;
}

/** Word ids to remove as retakes: stutters ("I I think", "we should we should") and abandoned sentence starts. */
export function retakeWords(words: TWord[]): Set<string> {
  const cut = new Set<string>();
  const n = words.map((w) => norm(w.text));
  // 1. immediate repeats of up to 6 words ("so today I want, so today I want…"): cut the first copy, longest match first
  for (let i = 0; i < words.length; i++) {
    for (const k of [6, 5, 4, 3, 2, 1]) {
      if (i + 2 * k > words.length) continue;
      let same = true;
      for (let j = 0; j < k && same; j++) same = !!n[i + j] && n[i + j] === n[i + k + j] && words[i + k + j].start - words[i + j].end < 4000;
      if (!same) continue;
      if (k === 1 && (INTENDED_REPEAT.has(n[i]) || STRICT_FILLER.test(n[i]))) continue;
      for (let j = 0; j < k; j++) cut.add(words[i + j].id);
      break;
    }
  }
  // 2. a sentence that starts like one of the next two (within 15 s) was abandoned: keep the later take
  const ss = sentences(words);
  for (let i = 0; i < ss.length; i++) {
    for (let j = i + 1; j <= i + 2 && j < ss.length; j++) {
      if (ss[j][0].start - ss[i][ss[i].length - 1].end > 15000) break;
      const a = ss[i].map((w) => norm(w.text)).filter(Boolean);
      const b = ss[j].map((w) => norm(w.text)).filter(Boolean);
      const k = Math.min(3, a.length, b.length);
      if (k >= 2 && a.slice(0, k).every((x, q) => x === b[q])) {
        ss[i].forEach((w) => cut.add(w.id));
        break;
      }
    }
  }
  return cut;
}

const mergedLength = (ranges: [number, number][]) =>
  [...ranges].sort((x, y) => x[0] - y[0]).reduce<{ end: number; sum: number }>((acc, [a, b]) => {
    const s = Math.max(a, acc.end);
    return { end: Math.max(acc.end, b), sum: acc.sum + Math.max(0, b - s) };
  }, { end: -Infinity, sum: 0 }).sum;

/** Punch-ins: on video clips of the main track, every other sentence is zoomed in (held, like a jump cut). */
export function addPunchIns(p: Project, zoom: number, gapMs = 700, minMs = 1500): { project: Project; zooms: number } {
  // merge sentences shorter than minMs into the next one, so zooms don't flicker
  const ss: TWord[][] = [];
  for (const s of sentences(transcriptWords(p), gapMs)) {
    const prev = ss[ss.length - 1];
    if (prev && prev[prev.length - 1].end - prev[0].start < minMs) prev.push(...s);
    else ss.push([...s]);
  }
  if (ss.length < 2) return { project: p, zooms: 0 };
  const q = structuredClone(p);
  const main = mainTrack(q);
  const zoomed = new Set<number>(); // sentences that got a punch-in
  const sentenceAt = (t: number) => {
    let idx = 0;
    for (let i = 0; i < ss.length; i++) if (ss[i][0].start <= t + 1) idx = i;
    return idx;
  };
  const level = (t: number) => (sentenceAt(t) % 2 === 1 ? zoom : 1);
  for (const c of main.clips) {
    const a = assetOf(q, c);
    if (a?.kind !== 'video' || c.keyframes?.scale?.length) continue; // leave clips the user already animated
    const base = c.transform.scale;
    let kfs = setKeyframe(undefined, 0, base * level(c.startMs), 'hold');
    if (level(c.startMs) !== 1) zoomed.add(sentenceAt(c.startMs));
    for (const s of ss) {
      const t = s[0].start - c.startMs;
      if (t <= 50 || t >= c.durationMs - 50) continue;
      const v = base * level(s[0].start);
      kfs = setKeyframe(kfs, t, v, 'hold');
      if (v !== base) zoomed.add(sentenceAt(s[0].start));
    }
    if (kfs.length > 1 || kfs[0].v !== base) c.keyframes = { ...(c.keyframes ?? {}), scale: kfs };
  }
  return { project: q, zooms: zoomed.size };
}

export type Pacing = 'tight' | 'natural' | 'beats';
/**
 * How much room each pacing leaves. A silence longer than pauseMs is cut down to `air`. A beat (a pause after a
 * question, an exclamation, a trailing "…", or around laughter) is the timing of a joke or a point: it is kept
 * whole up to beatMs, and only trimmed down to beatMs when it is longer.
 */
export const PACING: Record<Pacing, { label: string; pauseMs: number; air: number; beatMs: number }> = {
  tight: { label: tk('Tight'), pauseMs: 450, air: 240, beatMs: 600 },
  natural: { label: tk('Natural'), pauseMs: 700, air: 300, beatMs: 1000 },
  beats: { label: tk('Keep beats'), pauseMs: 1200, air: 500, beatMs: 1600 },
};

export type PlanKind = 'filler' | 'retake' | 'pause' | 'beat';
export interface PlanItem {
  id: string;
  kind: PlanKind;
  start: number; // timeline ms, what the item is about (for playing it)
  end: number;
  /** what will be removed; empty for a beat that is kept whole */
  range: [number, number] | null;
  cut: boolean; // false if the user chose to keep it, or for a beat kept whole
  text: string; // the words, or the words either side of the pause
  reason: string; // in English
  /** the reason as translatable text: `t(note.key, note.vars)`, where a var named `why` is itself translatable */
  note: { key: string; vars?: Record<string, string> };
  words?: string[]; // word ids (filler / retake)
}
export interface AutoEditPlan {
  items: PlanItem[];
  pacing: Pacing;
  air: number;
}

const BEAT_END = /(\?|!|…|\.\.\.|—|-)["')\]]*$/;
const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
/** A reason in English (reason) and as translatable text (note). */
const say = (key: string, vars?: Record<string, string>) => ({ reason: key.replace(/\{(\w+)\}/g, (_, k) => vars?.[k] ?? ''), note: { key, vars } });

/**
 * Everything auto-edit would do, as a list the user can review. `keep` holds ids of items the user unticked:
 * they stay listed, not cut, and the pauses around kept words are worked out with those words in place.
 */
export function planAutoEdit(p: Project, opts: AutoEditOptions = DEFAULT_AUTO_EDIT, keep: Set<string> = new Set()): AutoEditPlan {
  const words = transcriptWords(p);
  if (!words.length) throw new Error('Make captions first: auto-edit works from what is said.');
  const pacing = opts.pacing ?? 'natural';
  const pc = PACING[pacing];
  const pauseMs = opts.pauseMs ?? pc.pauseMs;
  const items: PlanItem[] = [];

  // 1. words: fillers and retakes, grouped into runs of the same kind
  const fillerIds = new Set(opts.fillers ? words.filter((w) => STRICT_FILLER.test(norm(w.text))).map((w) => w.id) : []);
  const retakeIds = opts.retakes ? retakeWords(words) : new Set<string>();
  const kindOf = (id: string): PlanKind | null => (retakeIds.has(id) ? 'retake' : fillerIds.has(id) ? 'filler' : null);
  const removed = new Set<string>();
  for (let i = 0; i < words.length; i++) {
    const k = kindOf(words[i].id);
    if (!k) continue;
    let j = i;
    while (j + 1 < words.length && kindOf(words[j + 1].id) === k) j++;
    const run = words.slice(i, j + 1);
    const id = `w:${run[0].id}`;
    const cut = !keep.has(id);
    if (cut) run.forEach((w) => removed.add(w.id));
    items.push({
      id, kind: k, start: run[0].start, end: run[run.length - 1].end, range: [Math.round(run[0].start), Math.round(run[run.length - 1].end)], cut,
      text: run.map((w) => w.text).join(' '), words: run.map((w) => w.id),
      ...say(k === 'filler' ? tk('Filler sound') : run.length > 2 ? tk('Earlier take: you said it again after') : tk('Repeated word')),
    });
    i = j;
  }

  // 2. the silences between the words that stay; removed words count as silence
  const kept = words.filter((w) => !removed.has(w.id));
  // a cut word run takes the short silence after it up to the next kept word (no slivers of video between cuts);
  // after a long silence it leaves a breath. A run at the very start also opens the video on speech.
  for (const it of items) {
    if (!it.cut || !it.range) continue;
    const next = kept.find((w) => w.start >= it.end - 1);
    it.range = [it.range[0], Math.round(next && (next.start - it.end < 1000 || it.end <= kept[0].start + 1) ? next.start : it.end + 120)];
  }
  const laughs = p.soundEvents?.filter((e) => e.kind === 'laugh') ?? [];
  for (let i = 0; i + 1 < kept.length; i++) {
    const a = kept[i];
    const b = kept[i + 1];
    const inside = items.filter((it) => it.cut && it.range && it.start >= a.end - 1 && it.end <= b.start + 1);
    const silence = b.start - a.end - inside.reduce((sum, it) => sum + (it.range![1] - it.range![0]), 0);
    if (!opts.pauses || silence <= pauseMs) continue;
    const laugh = laughs.some((e) => e.start < b.start + 200 && e.end > a.end - 200);
    const why = laugh ? tk('laughter') : /\?["')\]]*$/.test(a.text) ? tk('after a question') : /(…|\.\.\.)["')\]]*$/.test(a.text) ? tk('after a trailing pause') : BEAT_END.test(a.text) ? tk('after an exclamation') : null;
    const around = `“${a.text} … ${b.text}”`;
    const room = why ? pc.beatMs : pc.air;
    if (why && silence <= pc.beatMs) {
      items.push({ id: `b:${a.id}`, kind: 'beat', start: a.end, end: b.start, range: null, cut: false, text: around, ...say(tk('Kept {time} {why}'), { time: secs(silence), why }) });
      continue;
    }
    const id = `p:${a.id}`;
    const gap = b.start - a.end;
    const range: [number, number] = [Math.round(a.end + room / 2), Math.round(b.start - room / 2)];
    if (range[1] - range[0] < 20) continue;
    // a cut pause swallows the removed words inside it
    if (!keep.has(id)) inside.forEach((it) => (it.range = null));
    items.push({
      id, kind: 'pause', start: a.end, end: b.start, range, cut: !keep.has(id), text: around,
      ...(why ? say(tk('{gap} silence {why}: shortened, keeping a {room} beat'), { gap: secs(gap), why, room: secs(room) }) : say(tk('{gap} silence, leaving {room}'), { gap: secs(gap), room: secs(room) })),
    });
  }
  items.sort((x, y) => x.start - y.start);
  return { items, pacing, air: pc.air };
}

/** Make the planned cuts (the ticked items) and the punch-ins. Pure; the caller commits it as one undo step. */
export function applyAutoEdit(p: Project, plan: AutoEditPlan, opts: AutoEditOptions = DEFAULT_AUTO_EDIT): { project: Project; report: AutoEditReport } {
  const beforeMs = Math.max(...p.tracks.flatMap((t) => t.clips.map((c) => c.startMs + c.durationMs)), 0);
  const cuts = plan.items.filter((it) => it.cut && it.range);
  const ranges = cuts.map((it) => it.range!);
  let project = ranges.length ? cutRanges(p, ranges) : p;
  let zooms = 0;
  // after trimming, a kept pause is about `air` long: treat that as a sentence break (the basic engine has no punctuation)
  if (opts.zooms) ({ project, zooms } = addPunchIns(project, opts.zoom ?? 1.12, opts.pauses ? Math.min(280, plan.air - 30) : 700));
  const afterMs = Math.max(...project.tracks.flatMap((t) => t.clips.map((c) => c.startMs + c.durationMs)), 0);
  const count = (k: PlanKind) => plan.items.filter((it) => it.kind === k && it.cut).reduce((n, it) => n + (it.words?.length ?? 1), 0);
  return {
    project,
    report: {
      fillers: count('filler'),
      retakes: count('retake'),
      pauses: count('pause'),
      beats: plan.items.filter((it) => it.kind === 'beat').length,
      zooms,
      removedMs: Math.round(beforeMs - afterMs),
      plannedMs: Math.round(mergedLength(ranges)),
      beforeMs,
      afterMs,
    },
  };
}

/** Plan and apply in one go, with every suggestion accepted. */
export function autoEdit(p: Project, opts: AutoEditOptions = DEFAULT_AUTO_EDIT): { project: Project; report: AutoEditReport } {
  return applyAutoEdit(p, planAutoEdit(p, opts), opts);
}

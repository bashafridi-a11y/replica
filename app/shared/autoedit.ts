// Auto-edit for talking videos, fully offline: cut filler sounds, stutters, abandoned takes and long silences,
// then add punch-in zooms at sentence changes. Works from the caption words (their timings), so it needs captions.
// Pure: the UI generates captions first when there are none.
import { setKeyframe } from './anim';
import { assetOf, mainTrack } from './timeline';
import { cutRanges, pauseRanges, rangesForWords, transcriptWords, type TWord } from './transcript';
import type { Project } from './types';

export interface AutoEditOptions {
  fillers: boolean; // um, uh, erm… (not "like"/"you know": too often meant)
  retakes: boolean; // false starts and repeated phrases: keep the last take
  pauses: boolean; // silences longer than pauseMs
  zooms: boolean; // alternate a gentle zoom-in at each new sentence (jump-cut "punch-ins")
  pauseMs?: number;
  zoom?: number; // scale for punched-in sentences
}
export const DEFAULT_AUTO_EDIT: AutoEditOptions = { fillers: true, retakes: true, pauses: true, zooms: true, pauseMs: 700, zoom: 1.12 };

export interface AutoEditReport {
  fillers: number; // words removed
  retakes: number; // words removed as repeats or abandoned takes
  pauses: number; // silences shortened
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
  let zooms = 0;
  const level = (t: number) => {
    let idx = 0;
    for (let i = 0; i < ss.length; i++) if (ss[i][0].start <= t + 1) idx = i;
    return idx % 2 === 1 ? zoom : 1;
  };
  for (const c of main.clips) {
    const a = assetOf(q, c);
    if (a?.kind !== 'video' || c.keyframes?.scale?.length) continue; // leave clips the user already animated
    const base = c.transform.scale;
    let kfs = setKeyframe(undefined, 0, base * level(c.startMs), 'hold');
    for (const s of ss) {
      const t = s[0].start - c.startMs;
      if (t <= 50 || t >= c.durationMs - 50) continue;
      const v = base * level(s[0].start);
      kfs = setKeyframe(kfs, t, v, 'hold');
      if (v !== base) zooms++;
    }
    if (kfs.length > 1 || kfs[0].v !== base) c.keyframes = { ...(c.keyframes ?? {}), scale: kfs };
  }
  return { project: q, zooms };
}

export function autoEdit(p: Project, opts: AutoEditOptions = DEFAULT_AUTO_EDIT): { project: Project; report: AutoEditReport } {
  const words = transcriptWords(p);
  if (!words.length) throw new Error('Make captions first: auto-edit works from what is said.');
  const beforeMs = Math.max(...p.tracks.flatMap((t) => t.clips.map((c) => c.startMs + c.durationMs)), 0);
  const fillerIds = new Set(opts.fillers ? words.filter((w) => STRICT_FILLER.test(norm(w.text))).map((w) => w.id) : []);
  const retakeIds = opts.retakes ? retakeWords(words) : new Set<string>();
  const remove = new Set([...fillerIds, ...retakeIds]);
  // two passes: cut the words, then trim the silences that are left, so every kept pause keeps its air
  // (in one pass, a removed take inside a long silence swallowed the breathing room after it)
  const wordRanges = rangesForWords(words, remove);
  let project = wordRanges.length ? cutRanges(p, wordRanges) : p;
  const pauses = opts.pauses ? pauseRanges(transcriptWords(project), opts.pauseMs ?? 700, 150) : [];
  if (pauses.length) project = cutRanges(project, pauses);
  let zooms = 0;
  // after trimming, a kept pause is ~300 ms of air: treat that as a sentence break (the basic engine has no punctuation)
  if (opts.zooms) ({ project, zooms } = addPunchIns(project, opts.zoom ?? 1.12, opts.pauses ? 280 : 700));
  const afterMs = Math.max(...project.tracks.flatMap((t) => t.clips.map((c) => c.startMs + c.durationMs)), 0);
  return {
    project,
    report: {
      fillers: [...fillerIds].filter((id) => !retakeIds.has(id)).length,
      retakes: retakeIds.size,
      pauses: pauses.length,
      zooms,
      removedMs: Math.round(beforeMs - afterMs),
      plannedMs: Math.round(mergedLength(wordRanges) + mergedLength(pauses)),
      beforeMs,
      afterMs,
    },
  };
}

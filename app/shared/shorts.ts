// Long video → short clips, fully offline. Finds self-contained moments in what is said (captions), scores them on
// the things that make a short work (a hook in the first sentence, a clean ending, lively delivery, laughter,
// loudness), and builds each chosen moment into its own vertical project. Pure: the renderer supplies loudness
// and does the reframing.
import { sentences } from './autoedit';
import { tk } from './tk';
import { CAPTION_STYLES, captionStyle, presetLayout, rechunkCaptions } from './captions';
import { assetOf, finalize, newProject, projectDuration } from './timeline';
import { rippleDeleteRange, transcriptWords, type TWord } from './transcript';
import type { Project } from './types';

export interface ShortsOptions {
  count: number;
  minMs: number;
  maxMs: number;
}
export const SHORT_LENGTHS = {
  short: { label: tk('15–30 s'), minMs: 15000, maxMs: 30000 },
  medium: { label: tk('30–60 s'), minMs: 30000, maxMs: 60000 },
  long: { label: tk('60–90 s'), minMs: 60000, maxMs: 90000 },
} as const;
export type ShortLength = keyof typeof SHORT_LENGTHS;
export const SHORT_ASPECTS = {
  '9:16': { width: 1080, height: 1920 },
  '1:1': { width: 1080, height: 1080 },
  '4:5': { width: 1080, height: 1350 },
} as const;
export type ShortAspect = keyof typeof SHORT_ASPECTS;

export interface Moment {
  id: string;
  start: number; // timeline ms of the source project
  end: number;
  score: number; // 0..100, relative to the other candidates in this video
  title: string; // the opening line
  reasons: string[];
}

const HOOK = /^(here'?s|the (secret|truth|problem|reason|best|worst|biggest|one|real)|why|how|what (if|happens|nobody)|stop|never|don'?t|nobody|no one|everyone|most people|this is|imagine|did you|have you|you (need|should|won'?t|can'?t|have)|i (never|wish|was|can'?t|almost|lost|made|quit|once)|one time|true story|let me tell you|so this happened|\d+)\b/i;
const DANGLING = /^(and|but|because|or|also|which|plus|then|anyway|so anyway|as i said|like i said)\b/i;
const BACKREF = /^(it|they|he|she|that|those|these)\b/i;
const STRONG = /^(amazing|crazy|insane|incredible|love|hate|never|always|secret|mistake|best|worst|wow|huge|shocking|honestly|literally|perfect|terrible|wrong|biggest|favourite|favorite)$/i;

const clean = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}' ]+/gu, '');
const join = (ws: TWord[]) => ws.map((w) => w.text).join(' ');

/**
 * The best moments to cut as shorts, best first, not overlapping. `energy(a, b)` is the loudness of the timeline
 * range (any scale); without it, loudness doesn't count.
 */
export function findMoments(p: Project, opts: ShortsOptions, energy?: (a: number, b: number) => number): Moment[] {
  const words = transcriptWords(p);
  if (!words.length) throw new Error('Make captions first: shorts are found from what is said.');
  const ss = sentences(words, 900);
  const laughs = p.soundEvents?.filter((e) => e.kind === 'laugh') ?? [];
  const total = words[words.length - 1].end - words[0].start;
  const meanEnergy = energy ? energy(words[0].start, words[words.length - 1].end) || 1 : 1;
  const target = (opts.minMs + opts.maxMs) / 2;

  type Cand = Moment & { raw: number };
  const cands: Cand[] = [];
  for (let i = 0; i < ss.length; i++) {
    for (let j = i; j < ss.length; j++) {
      const start = ss[i][0].start;
      const end = ss[j][ss[j].length - 1].end;
      const d = end - start;
      if (d > opts.maxMs) break;
      if (d < opts.minMs) continue;
      const ws = ss.slice(i, j + 1).flat();
      const first = join(ss[i]);
      const firstClean = clean(first);
      const reasons: string[] = [];
      let raw = 0;
      // hook: the first sentence decides whether people keep watching
      if (/\?["')\]]*$/.test(first)) {
        raw += 2;
        reasons.push(tk('Opens with a question'));
      }
      if (HOOK.test(firstClean)) {
        raw += 2;
        reasons.push(tk('Strong opening line'));
      }
      if (ss[i].length <= 12) raw += 0.5;
      if (DANGLING.test(firstClean)) break; // never open mid-thought
      if (BACKREF.test(firstClean)) raw -= 1.5;
      // a clean ending, not mid-thought
      const last = ss[j][ss[j].length - 1].text;
      if (/[.!?]["')\]]*$/.test(last)) {
        raw += 1;
        reasons.push(tk('Ends on a full sentence'));
      }
      if (j + 1 < ss.length && DANGLING.test(clean(join(ss[j + 1])))) raw -= 1; // the next line continues the thought
      // delivery: steady talking, little dead air
      let dead = 0;
      for (let k = 1; k < ws.length; k++) dead += Math.max(0, ws[k].start - ws[k - 1].end - 700);
      const deadFrac = dead / d;
      const wps = ws.length / (d / 1000);
      raw += Math.max(0, 1 - Math.abs(wps - 3) / 2) - deadFrac * 4;
      if (wps >= 2.4 && deadFrac < 0.08) reasons.push(tk('Lively, no dead air'));
      // emotion: exclamations, strong words, laughter
      const excl = ws.filter((w) => /!["')\]]*$/.test(w.text)).length;
      const strong = ws.filter((w) => STRONG.test(clean(w.text))).length;
      const laughing = laughs.filter((e) => e.start < end && e.end > start).length;
      raw += Math.min(1.5, (excl + strong) * 0.4) + Math.min(2, laughing * 1.2);
      if (laughing) reasons.push(tk('Laughter'));
      else if (excl + strong >= 2) reasons.push(tk('Strong words'));
      // loudness compared with the whole video
      if (energy) {
        const rel = energy(start, end) / meanEnergy;
        raw += Math.max(-1, Math.min(1, (rel - 1) * 3));
        if (rel > 1.12) reasons.push(tk('Louder, more energy'));
      }
      raw += 0.5 * (1 - Math.abs(d - target) / (opts.maxMs - opts.minMs + 1));
      cands.push({ id: `m:${ss[i][0].id}:${ss[j][0].id}`, start, end, score: 0, title: first.length > 90 ? `${first.slice(0, 87)}…` : first, reasons, raw });
    }
  }
  if (!cands.length) {
    if (total < opts.minMs) throw new Error(`This video has ${Math.round(total / 1000)} s of talking; pick a shorter length.`);
    return [];
  }
  cands.sort((a, b) => b.raw - a.raw || a.start - b.start);
  const picked: Cand[] = [];
  for (const c of cands) {
    if (picked.length >= opts.count) break;
    if (picked.some((x) => c.start < x.end && c.end > x.start)) continue;
    picked.push(c);
  }
  const hi = cands[0].raw;
  const lo = cands[cands.length - 1].raw;
  return picked.map(({ raw, ...m }) => ({ ...m, score: Math.round(hi === lo ? 100 : 40 + (60 * (raw - lo)) / (hi - lo)) }));
}

/**
 * One moment as its own project at the given size: everything outside the moment is cut (captions, music and
 * overlays stay in sync), video fills the frame (reframe it afterwards to follow the speaker) and the captions get a
 * short-form style.
 */
export function buildShort(src: Project, m: Moment, size: { width: number; height: number }, header: { id: string; name: string }, captionPreset = 'pop'): Project {
  let p = structuredClone(src);
  const total = projectDuration(p);
  // a little air either side of the words
  const a = Math.max(0, m.start - 150);
  const b = Math.min(total, m.end + 250);
  if (b < total) p = rippleDeleteRange(p, b, total + 1);
  if (a > 0) p = rippleDeleteRange(p, 0, a);
  const base = newProject({ id: header.id, name: header.name, width: size.width, height: size.height, fps: src.canvas.fps });
  const kx = size.width / src.canvas.width;
  const ky = size.height / src.canvas.height;
  const out: Project = { ...p, id: base.id, name: base.name, createdAt: base.createdAt, updatedAt: base.updatedAt, canvas: { ...src.canvas, width: size.width, height: size.height } };
  for (const t of out.tracks) {
    for (const c of t.clips) {
      const asset = assetOf(out, c);
      if (t.kind === 'main' && asset && (asset.kind === 'video' || asset.kind === 'image')) {
        // scale 1 fits the frame; cover it instead
        const fit = Math.min(size.width / asset.width, size.height / asset.height);
        const cover = Math.max(size.width / asset.width, size.height / asset.height);
        c.transform = { ...c.transform, x: 0, y: 0, scale: cover / fit };
        if (c.keyframes) {
          delete c.keyframes.x;
          delete c.keyframes.y;
          delete c.keyframes.scale;
        }
      } else if (!t.captions) {
        c.transform = { ...c.transform, x: Math.round(c.transform.x * kx), y: Math.round(c.transform.y * ky) };
      }
    }
    if (t.captions && t.clips.length) {
      const preset = CAPTION_STYLES.find((s) => s.id === captionPreset) ?? CAPTION_STYLES[0];
      const lay = presetLayout(preset, size);
      const style = { ...captionStyle(preset.id), maxWidth: lay.maxWidth };
      const clips = rechunkCaptions(t.clips, style, preset.words ?? 3).map((c) => ({ ...c, transform: { ...c.transform, x: lay.x, y: lay.y } }));
      t.clips = clips;
      t.captionWords = preset.words ?? 3; // short lines read better on a phone
    }
  }
  return finalize(out);
}

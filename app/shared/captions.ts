// Captions: engine output parsing, line building, SRT, styles. Pure.
import { tk } from './tk';
import { baseClip, defaultTextStyle } from './timeline';
import type { CaptionWord, Clip, SoundEvent, TextStyle } from './types';

export interface Word {
  start: number; // timeline ms
  end: number;
  text: string;
}
export interface Line {
  start: number;
  end: number;
  text: string;
  words: Word[];
}

/**
 * whisper.cpp `--output-json-full`: transcription[].tokens[] with offsets (ms).
 * Tokens that start with a space begin a new word; special tokens ([_BEG_], [_TT_123]…) are dropped.
 */
const LAUGH = /^\s*[\[(*]\s*(laugh\w*|chuckl\w*|giggl\w*)\s*[\])*]\s*$/i;
/** A transcript word that is a sound tag, not speech: "[laughter]", "(laughs)", "*chuckles*". */
const SOUND_TAG = /^[\[(*][^\])*]*[\])*][.,!?]*$/;

/**
 * Take sound tags out of the words: laughter becomes a timed event (auto-edit keeps the room for it), and no tag
 * ends up in the captions as if it were said.
 */
export function splitSoundEvents(words: Word[]): { words: Word[]; events: SoundEvent[] } {
  const events: SoundEvent[] = [];
  const kept: Word[] = [];
  for (const w of words) {
    const t = w.text.trim();
    if (!SOUND_TAG.test(t)) {
      kept.push(w);
      continue;
    }
    if (LAUGH.test(t.replace(/[.,!?]+$/, ''))) {
      const last = events[events.length - 1];
      if (last && w.start - last.end < 300) last.end = Math.max(last.end, w.end);
      else events.push({ start: w.start, end: Math.max(w.end, w.start + 300), kind: 'laugh' });
    }
  }
  return { words: kept, events };
}

export function parseWhisperJson(json: unknown, offsetMs = 0): Word[] {
  const doc = json as { transcription?: { offsets: { from: number; to: number }; text: string; tokens?: { text: string; offsets: { from: number; to: number } }[] }[] };
  const words: Word[] = [];
  for (const seg of doc.transcription ?? []) {
    const spelled = seg.text.trim().split(/\s+/).filter(Boolean);
    // drop Whisper's control tokens ([_BEG_], [BLANK_AUDIO]…) but keep sound tags like [LAUGHTER]: splitSoundEvents uses them
    const toks = (seg.tokens ?? []).filter((t) => (!/^\s*\[_?[A-Z_0-9]+_?\]\s*$/.test(t.text) || LAUGH.test(t.text)) && !/^\[_/.test(t.text.trim()));
    const local: Word[] = [];
    for (const t of toks) {
      const txt = t.text.replace(/\s+/g, ' ');
      if (/^\s/.test(t.text) || !local.length) local.push({ start: offsetMs + t.offsets.from, end: offsetMs + t.offsets.to, text: txt.trim() });
      else {
        const w = local[local.length - 1];
        w.text += txt.trim();
        w.end = offsetMs + t.offsets.to;
      }
    }
    const timed = local.filter((w) => w.text.length > 0);
    if (timed.length === spelled.length) {
      // tokens give the timing; the segment text gives the spelling. Tokens can split a multi-byte
      // character (é, ñ, ü, Arabic, CJK…) and come back as "\uFFFD" pieces, so never trust their text.
      timed.forEach((w, i) => words.push({ ...w, text: spelled[i] }));
    } else if (spelled.length) {
      // can't line them up: spread the correctly spelled words over the segment
      const from = offsetMs + (timed[0]?.start ?? seg.offsets.from);
      const to = offsetMs + Math.max(timed[timed.length - 1]?.end ?? 0, seg.offsets.to) - (timed.length ? offsetMs : 0);
      const d = (to - from) / spelled.length;
      spelled.forEach((p, i) => words.push({ start: from + i * d, end: from + (i + 1) * d, text: p }));
    }
  }
  return words;
}

/** pocketsphinx `single` output: one JSON object per utterance, times in seconds ({b, d, t, w: [{b, d, t}]}). */
export function parsePocketsphinx(out: string, offsetMs = 0): Word[] {
  const words: Word[] = [];
  for (const line of out.split(/\r?\n/)) {
    const s = line.trim();
    if (!s.startsWith('{')) continue;
    const u = JSON.parse(s) as { b?: number; d?: number; t?: string; w?: { b: number; d: number; t: string }[] };
    if (!u.w?.length && u.t?.trim() && u.b !== undefined && u.d) {
      // no word timings in this utterance: spread its words evenly over it
      const ts = u.t.trim().split(/\s+/);
      const each = u.d / ts.length;
      ts.forEach((t, i) => words.push({ start: offsetMs + (u.b! + i * each) * 1000, end: offsetMs + (u.b! + (i + 1) * each) * 1000, text: t }));
      continue;
    }
    for (const w of u.w ?? []) {
      if (!w.t || w.t.startsWith('<') || w.t.startsWith('[') || w.t === '(NULL)') continue;
      words.push({ start: offsetMs + w.b * 1000, end: offsetMs + (w.b + w.d) * 1000, text: w.t.replace(/\(\d+\)$/, '') });
    }
  }
  return words;
}

/** Group words into readable caption lines. */
export function buildLines(words: Word[], opts: { maxChars?: number; maxMs?: number; gapMs?: number; maxWords?: number } = {}): Line[] {
  const maxChars = opts.maxChars ?? 32;
  const maxMs = opts.maxMs ?? 3500;
  const gapMs = opts.gapMs ?? 600;
  const lines: Line[] = [];
  let cur: Word[] = [];
  const flush = () => {
    if (!cur.length) return;
    lines.push({ start: cur[0].start, end: cur[cur.length - 1].end, text: cur.map((w) => w.text).join(' '), words: cur });
    cur = [];
  };
  for (const w of words) {
    if (cur.length) {
      const last = cur[cur.length - 1];
      const len = cur.map((x) => x.text).join(' ').length + 1 + w.text.length;
      if (w.start - last.end > gapMs || len > maxChars || w.end - cur[0].start > maxMs || /[.!?]$/.test(last.text) || (opts.maxWords && cur.length >= opts.maxWords)) flush();
    }
    cur.push(w);
  }
  flush();
  // no overlaps, and a minimum on-screen time
  for (let i = 0; i < lines.length; i++) {
    const next = lines[i + 1];
    lines[i].end = Math.max(lines[i].end, lines[i].start + 400);
    if (next && lines[i].end > next.start) lines[i].end = next.start;
  }
  return lines;
}

export function lineToClip(l: Line, style: TextStyle): Clip {
  const c = baseClip({ kind: 'text', startMs: Math.round(l.start), durationMs: Math.max(100, Math.round(l.end - l.start)), text: { ...style, content: l.text } });
  c.caption = { words: l.words.map((w) => ({ t0: Math.round(w.start - l.start), t1: Math.round(w.end - l.start), text: w.text })) };
  return c;
}

/** Word timings for a caption whose text was edited: keep them if the words still match, else spread evenly. */
export function wordsFor(c: Clip): CaptionWord[] {
  const parts = (c.text?.content ?? '').split(/\s+/).filter(Boolean);
  const w = c.caption?.words ?? [];
  if (w.length === parts.length) return w.map((x, i) => ({ ...x, text: parts[i] }));
  const d = c.durationMs / Math.max(1, parts.length);
  return parts.map((p, i) => ({ t0: Math.round(i * d), t1: Math.round((i + 1) * d), text: p }));
}

export function activeWord(c: Clip, localMs: number): number {
  const w = wordsFor(c);
  for (let i = 0; i < w.length; i++) if (localMs >= w[i].t0 && localMs < w[i].t1) return i;
  // between words: keep the last spoken one lit
  let last = -1;
  for (let i = 0; i < w.length; i++) if (w[i].t0 <= localMs) last = i;
  return last;
}

// ---------- SRT ----------

const srtTime = (ms: number) => {
  const t = Math.max(0, Math.round(ms));
  const h = Math.floor(t / 3600000);
  const m = Math.floor((t % 3600000) / 60000);
  const s = Math.floor((t % 60000) / 1000);
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(h)}:${p(m)}:${p(s)},${p(t % 1000, 3)}`;
};

export function toSrt(clips: Clip[]): string {
  return [...clips]
    .sort((a, b) => a.startMs - b.startMs)
    .map((c, i) => `${i + 1}\n${srtTime(c.startMs)} --> ${srtTime(c.startMs + c.durationMs)}\n${(c.text?.content ?? '').trim()}\n`)
    .join('\n');
}

export function parseSrt(text: string): Line[] {
  const lines: Line[] = [];
  const time = (s: string) => {
    const m = /(\d+):(\d+):(\d+)[,.](\d+)/.exec(s);
    if (!m) throw new Error(`Bad SRT time "${s}"`);
    return ((+m[1] * 60 + +m[2]) * 60 + +m[3]) * 1000 + Math.round(+m[4].padEnd(3, '0').slice(0, 3));
  };
  for (const block of text.replace(/^﻿/, '').split(/\r?\n\s*\r?\n/)) {
    const rows = block.split(/\r?\n/).map((r) => r.trim()).filter(Boolean);
    const ti = rows.findIndex((r) => r.includes('-->'));
    if (ti < 0) continue;
    const [a, b] = rows[ti].split('-->');
    const body = rows.slice(ti + 1).join('\n').replace(/<[^>]+>/g, '');
    if (!body) continue;
    const start = time(a);
    const end = time(b);
    lines.push({ start, end, text: body, words: [] });
  }
  if (!lines.length) throw new Error('No captions found in that file');
  return lines;
}

// ---------- styles ----------

export const CAPTION_STYLES: { id: string; name: string; style: Partial<TextStyle>; y: number; words?: number }[] = [
  { id: 'classic', name: tk('Classic'), style: { fontFamily: 'Inter', fontSize: 64, bold: true, color: '#ffffff', strokeWidth: 0, shadow: true, background: null, highlight: null }, y: 0.36 },
  { id: 'boxed', name: tk('Boxed'), style: { fontFamily: 'Inter', fontSize: 58, bold: true, color: '#ffffff', background: '#000000', shadow: false, strokeWidth: 0, highlight: null }, y: 0.36 },
  { id: 'pop', name: tk('Pop'), style: { fontFamily: 'Montserrat', fontSize: 78, bold: true, color: '#ffffff', strokeColor: '#000000', strokeWidth: 7, shadow: false, background: null, highlight: '#ffd24d' }, y: 0.22 },
  { id: 'karaoke', name: tk('Karaoke'), style: { fontFamily: 'Inter', fontSize: 68, bold: true, color: '#ffffff', strokeColor: '#000000', strokeWidth: 4, shadow: true, background: null, highlight: '#3ccf91' }, y: 0.3 },
  { id: 'bold', name: tk('Bold caps'), style: { fontFamily: 'Bebas Neue', fontSize: 110, bold: false, color: '#ffd24d', strokeColor: '#000000', strokeWidth: 6, shadow: true, background: null, highlight: null }, y: 0.25 },
  { id: 'minimal', name: tk('Minimal'), style: { fontFamily: 'Inter', fontSize: 46, bold: false, color: '#ffffff', strokeWidth: 0, shadow: true, background: null, highlight: null }, y: 0.4 },
  // short-form styles: a few words at a time, the spoken word stands out, placed clear of the apps' buttons and text
  { id: 'punch', name: tk('Punch'), style: { fontFamily: 'Montserrat', fontSize: 84, bold: true, color: '#ffffff', strokeColor: '#000000', strokeWidth: 8, shadow: false, background: null, highlight: '#ffd24d', uppercase: true, pop: true }, y: 0.16, words: 3 },
  { id: 'oneword', name: tk('One word'), style: { fontFamily: 'Bebas Neue', fontSize: 170, bold: false, color: '#ffffff', strokeColor: '#000000', strokeWidth: 9, shadow: true, background: null, highlight: '#3ccf91', uppercase: true, pop: true }, y: 0.12, words: 1 },
  { id: 'wordbox', name: tk('Word box'), style: { fontFamily: 'Inter', fontSize: 76, bold: true, color: '#ffffff', strokeWidth: 0, shadow: true, background: null, highlight: '#6d4cff', highlightBox: true }, y: 0.18, words: 4 },
  { id: 'neon', name: tk('Neon'), style: { fontFamily: 'Montserrat', fontSize: 78, bold: true, color: '#7df9ff', strokeColor: '#00323d', strokeWidth: 4, shadow: true, background: null, highlight: '#ff4fd8', uppercase: true }, y: 0.16, words: 3 },
];

/**
 * Where a caption preset sits on a canvas. Short-form presets (with `words`) are centred in the area the apps leave
 * free (a little left of centre, away from the like/share column) and shrink to fit its width.
 */
export function presetLayout(preset: (typeof CAPTION_STYLES)[number], canvas: { width: number; height: number }): { x: number; y: number; maxWidth?: number } {
  const y = Math.round(preset.y * canvas.height);
  if (!preset.words) return { x: 0, y };
  return { x: Math.round(-0.05 * canvas.width), y, maxWidth: Math.round(0.76 * canvas.width) };
}

/** Rebuild caption lines from their words, `maxWords` per line (undefined = the normal length-based lines). */
export function rechunkCaptions(clips: Clip[], style: TextStyle, maxWords?: number): Clip[] {
  const words: Word[] = [...clips].sort((a, b) => a.startMs - b.startMs).flatMap((c) => wordsFor(c).map((w) => ({ start: c.startMs + w.t0, end: c.startMs + w.t1, text: w.text })));
  const { x = 0, y = 0 } = clips[0]?.transform ?? {};
  return buildLines(words, { maxWords }).map((l) => {
    const c = lineToClip(l, style);
    c.transform.x = x;
    c.transform.y = y;
    return c;
  });
}

export function captionStyle(id: string): TextStyle {
  const s = CAPTION_STYLES.find((x) => x.id === id) ?? CAPTION_STYLES[0];
  return { ...defaultTextStyle(), ...s.style, content: '' };
}

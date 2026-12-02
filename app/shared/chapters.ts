// Chapters from named markers: written into exported MP4/M4A files, and as text for a YouTube description.
import { tk } from './tk';
import type { Project } from './types';

export interface Chapter {
  start: number; // ms
  end: number;
  title: string;
}

/** Named markers as chapters, up to `totalMs`. Video before the first named marker becomes an untitled opening. */
export function chapters(p: Project, totalMs: number, introTitle: string = tk('Intro')): Chapter[] {
  const named = (p.markers ?? []).filter((m) => m.name?.trim() && m.t >= 0 && m.t < totalMs).sort((a, b) => a.t - b.t);
  if (!named.length) return [];
  const starts = named[0].t > 0 ? [{ t: 0, name: introTitle }, ...named] : named;
  return starts.map((m, i) => ({ start: Math.round(m.t), end: Math.round(i + 1 < starts.length ? starts[i + 1].t : totalMs), title: m.name!.trim() }));
}

const clock = (ms: number) => {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
};

/**
 * Chapters as YouTube reads them from a description ("0:00 Intro" lines), and what stops YouTube using them: it
 * needs at least 3, starting at 0:00, each at least 10 seconds long.
 */
export function youtubeChapters(list: Chapter[]): { text: string; problem: string | null } {
  const text = list.map((c) => `${clock(c.start)} ${c.title}`).join('\n');
  const problem = list.length < 3 ? tk('YouTube needs at least 3 chapters.') : list.some((c) => c.end - c.start < 10000) ? tk('YouTube needs every chapter to be at least 10 seconds long.') : null;
  return { text, problem };
}

/** ffmpeg's metadata file format, for writing chapters into an MP4/M4A. */
export function ffmetadata(list: Chapter[], title?: string): string {
  const esc = (s: string) => s.replace(/[=;#\\\n]/g, (c) => `\\${c}`);
  return [';FFMETADATA1', ...(title ? [`title=${esc(title)}`] : []), ...list.flatMap((c) => ['[CHAPTER]', 'TIMEBASE=1/1000', `START=${c.start}`, `END=${c.end}`, `title=${esc(c.title)}`]), ''].join('\n');
}

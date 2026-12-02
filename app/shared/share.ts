// Share helper: checks an exported video against each platform's upload limits and prepares the text to paste
// (title, description with chapters, hashtags), then the app opens the platform's own upload page. No accounts and
// no API: the person uploads with their own login. Limits change often; these are general guidance (late 2026).
import { tk } from './tk';

export type PlatformId = 'youtube' | 'shorts' | 'tiktok' | 'reels' | 'facebook' | 'x' | 'linkedin';
export interface Platform {
  id: PlatformId;
  name: string;
  url: string; // the platform's own upload page
  aspect: 'any' | 'vertical'; // vertical = taller than wide
  maxSec: number;
  maxMB: number;
  titleMax?: number; // a separate title field
  textMax: number; // description / caption
  hashtagsMax?: number;
  chapters?: boolean; // YouTube chapters from named markers
}

export const PLATFORMS: Platform[] = [
  { id: 'youtube', name: 'YouTube', url: 'https://www.youtube.com/upload', aspect: 'any', maxSec: 12 * 3600, maxMB: 256_000, titleMax: 100, textMax: 5000, hashtagsMax: 15, chapters: true },
  { id: 'shorts', name: 'YouTube Shorts', url: 'https://www.youtube.com/upload', aspect: 'vertical', maxSec: 180, maxMB: 256_000, titleMax: 100, textMax: 5000, hashtagsMax: 15 },
  { id: 'tiktok', name: 'TikTok', url: 'https://www.tiktok.com/upload', aspect: 'vertical', maxSec: 60 * 60, maxMB: 10_000, textMax: 2200 },
  { id: 'reels', name: 'Instagram Reels', url: 'https://www.instagram.com/', aspect: 'vertical', maxSec: 180, maxMB: 4_000, textMax: 2200, hashtagsMax: 30 },
  { id: 'facebook', name: 'Facebook', url: 'https://www.facebook.com/', aspect: 'any', maxSec: 4 * 3600, maxMB: 10_000, textMax: 63_206 },
  { id: 'x', name: 'X', url: 'https://x.com/compose/post', aspect: 'any', maxSec: 140, maxMB: 512, textMax: 280 },
  { id: 'linkedin', name: 'LinkedIn', url: 'https://www.linkedin.com/feed/', aspect: 'any', maxSec: 15 * 60, maxMB: 5_000, textMax: 3000 },
];

export interface VideoInfo {
  durationMs: number;
  width: number;
  height: number;
  sizeBytes: number;
}
export interface Check {
  ok: boolean;
  text: string; // a tk() key
  vars?: Record<string, string | number>;
}

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Does the video fit the platform? One line per limit, failures first. */
export function checkVideo(p: Platform, v: VideoInfo): Check[] {
  const sec = v.durationMs / 1000;
  const mb = v.sizeBytes / 1e6;
  const out: Check[] = [];
  if (p.aspect === 'vertical') out.push(v.height > v.width ? { ok: true, text: tk('Vertical video') } : { ok: false, text: tk('{name} expects a vertical video (9:16). This one is {w}×{h}.'), vars: { name: p.name, w: v.width, h: v.height } });
  out.push(sec <= p.maxSec ? { ok: true, text: tk('Length {len} (limit {max})'), vars: { len: mmss(sec), max: mmss(p.maxSec) } } : { ok: false, text: tk('Too long for {name}: {len}, the limit is {max}.'), vars: { name: p.name, len: mmss(sec), max: mmss(p.maxSec) } });
  out.push(mb <= p.maxMB ? { ok: true, text: tk('Size {mb} MB (limit {max} MB)'), vars: { mb: Math.ceil(mb), max: p.maxMB } } : { ok: false, text: tk('Too big for {name}: {mb} MB, the limit is {max} MB. Export at a lower resolution.'), vars: { name: p.name, mb: Math.ceil(mb), max: p.maxMB } });
  return out.sort((a, b) => Number(a.ok) - Number(b.ok));
}

/** Clean hashtags from free text: "#Travel, food trip" → ["#Travel", "#food", "#trip"], no repeats. */
export function parseHashtags(s: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of s.split(/[\s,;]+/)) {
    const tag = w.replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, '');
    if (!tag || seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    out.push(`#${tag}`);
  }
  return out;
}

export interface ShareText {
  title: string;
  description: string;
  hashtags: string[];
  chapters?: string; // YouTube chapter lines, already checked
}

/**
 * The text to paste for a platform: for YouTube a title plus description (with chapters and hashtags); elsewhere
 * one caption (title, description, hashtags). Cut to the platform's limits, never mid-word.
 */
export function composeText(p: Platform, t: ShareText): { title?: string; text: string; cut: boolean } {
  const tags = t.hashtags.slice(0, p.hashtagsMax ?? t.hashtags.length).join(' ');
  const parts = p.titleMax ? [t.description.trim(), p.chapters && t.chapters ? t.chapters : '', tags] : [t.title.trim(), t.description.trim(), tags];
  const full = parts.filter(Boolean).join('\n\n');
  const fit = (s: string, max: number) => {
    if (s.length <= max) return { s, cut: false };
    const cut = s.slice(0, max - 1);
    const sp = cut.lastIndexOf(' ');
    return { s: `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).trimEnd()}…`, cut: true };
  };
  const body = fit(full, p.textMax);
  if (!p.titleMax) return { text: body.s, cut: body.cut };
  const title = fit(t.title.trim(), p.titleMax);
  return { title: title.s, text: body.s, cut: body.cut || title.cut };
}

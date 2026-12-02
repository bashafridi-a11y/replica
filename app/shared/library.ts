// The media library: bins (folders), keywords, star ratings and search, as in pro editors. Search looks in file
// names, keywords and what's said in the clip (once its speech has been indexed), ignoring case and accents. Pure.
import type { Bin, MediaAsset, Project, SpeechLine } from './types';
import { clipFromAsset, newTrack, uid } from './timeline';

export const fold = (s: string) => s.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase();

export interface LibraryFilter {
  query?: string;
  bin?: string | null; // null/undefined: every bin; '' : not in a bin
  minRating?: number; // 0..5
  keyword?: string;
}
export interface SpeechHit {
  ms: number; // source ms
  text: string;
}
export interface LibraryHit {
  asset: MediaAsset;
  /** where the words were said, when the query matched speech (and not the name or a keyword) */
  speech: SpeechHit[];
}

/** The assets that pass the filter, with the moments where the query was said. Every word must match somewhere. */
export function searchLibrary(assets: MediaAsset[], f: LibraryFilter): LibraryHit[] {
  const words = fold(f.query ?? '').split(/\s+/).filter(Boolean);
  const kw = f.keyword ? fold(f.keyword) : '';
  const out: LibraryHit[] = [];
  for (const a of assets) {
    if (f.bin !== undefined && f.bin !== null && (a.bin ?? '') !== f.bin) continue;
    if ((f.minRating ?? 0) > 0 && (a.rating ?? 0) < f.minRating!) continue;
    if (kw && !(a.keywords ?? []).some((k) => fold(k) === kw)) continue;
    if (!words.length) {
      out.push({ asset: a, speech: [] });
      continue;
    }
    const label = fold([a.name, ...(a.keywords ?? [])].join(' '));
    const lines = (a.speech ?? []).map((l) => ({ l, f: fold(l.text) }));
    const all = fold(lines.map((x) => x.f).join(' '));
    // each word in the name/keywords or anywhere in what's said
    if (!words.every((w) => label.includes(w) || all.includes(w))) continue;
    const inSpeech = words.filter((w) => !label.includes(w));
    const phrase = words.join(' ');
    // moments: lines holding the whole phrase first, else lines holding any of the words the label didn't cover
    let hits = lines.filter((x) => x.f.includes(phrase));
    if (!hits.length && inSpeech.length) hits = lines.filter((x) => inSpeech.some((w) => x.f.includes(w)));
    out.push({ asset: a, speech: inSpeech.length || hits.length ? hits.slice(0, 20).map((x) => ({ ms: x.l.start, text: x.l.text })) : [] });
  }
  return out;
}

/** Every keyword used in the library, most used first. */
export function allKeywords(assets: MediaAsset[]): string[] {
  const n = new Map<string, { k: string; c: number }>();
  for (const a of assets) for (const k of a.keywords ?? []) {
    const e = n.get(fold(k)) ?? { k, c: 0 };
    e.c++;
    n.set(fold(k), e);
  }
  return [...n.values()].sort((a, b) => b.c - a.c || a.k.localeCompare(b.k)).map((e) => e.k);
}

const editAssets = (p: Project, ids: string[], fn: (a: MediaAsset) => MediaAsset): Project => {
  const set = new Set(ids);
  return { ...p, assets: p.assets.map((a) => (set.has(a.id) ? fn(a) : a)) };
};

export function newBin(p: Project, name: string): { project: Project; binId: string } {
  const bin: Bin = { id: uid('bin'), name: name.trim() || 'Bin' };
  return { project: { ...p, bins: [...(p.bins ?? []), bin] }, binId: bin.id };
}
export const renameBin = (p: Project, id: string, name: string): Project => ({ ...p, bins: (p.bins ?? []).map((b) => (b.id === id ? { ...b, name: name.trim() || b.name } : b)) });
/** Delete a bin; its media go back to the top level (nothing is removed from the project). */
export function deleteBin(p: Project, id: string): Project {
  return { ...editAssets(p, p.assets.filter((a) => a.bin === id).map((a) => a.id), ({ bin: _, ...a }) => a), bins: (p.bins ?? []).filter((b) => b.id !== id) };
}
export const moveToBin = (p: Project, ids: string[], bin: string | null): Project =>
  editAssets(p, ids, (a) => {
    const { bin: _, ...rest } = a;
    return bin ? { ...rest, bin } : rest;
  });

export const setRating = (p: Project, ids: string[], rating: number): Project =>
  editAssets(p, ids, (a) => {
    const { rating: _, ...rest } = a;
    const r = Math.max(0, Math.min(5, Math.round(rating)));
    return r ? { ...rest, rating: r } : rest;
  });

/** Parse "beach, drone,  sunset" into clean keywords (no blanks, no repeats, case kept from the first). */
export function parseKeywords(s: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const k of s.split(/[,;\n]/).map((x) => x.trim().replace(/\s+/g, ' ')).filter(Boolean)) {
    if (seen.has(fold(k))) continue;
    seen.add(fold(k));
    out.push(k.slice(0, 40));
  }
  return out;
}
export const addKeywords = (p: Project, ids: string[], kws: string[]): Project =>
  editAssets(p, ids, (a) => ({ ...a, keywords: parseKeywords([...(a.keywords ?? []), ...kws].join(',')) }));
export const removeKeyword = (p: Project, ids: string[], kw: string): Project =>
  editAssets(p, ids, (a) => {
    const keywords = (a.keywords ?? []).filter((k) => fold(k) !== fold(kw));
    const { keywords: _, ...rest } = a;
    return keywords.length ? { ...rest, keywords } : rest;
  });

/**
 * Caption lines of one asset (made by transcribing a project that holds only that asset from 0 ms), stored in
 * source time. Lines are cut to sentence size, enough to show where something was said.
 */
export function speechFromLines(lines: { start: number; end: number; text: string }[]): SpeechLine[] {
  return lines.filter((l) => l.text.trim()).map((l) => ({ start: Math.round(l.start), end: Math.round(l.end), text: l.text.trim() }));
}

/** A one-clip project for transcribing an asset on its own (its sound from 0 ms, so times are source times). */
export function soloProject(p: Project, a: MediaAsset): Project {
  const track = newTrack('main');
  track.clips = [{ ...clipFromAsset(a), id: 'solo' }];
  return { ...p, tracks: [track], timelines: [], soundEvents: [] };
}

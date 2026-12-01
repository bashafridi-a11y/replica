// Auto montage to music: the project's videos and photos cut together on the music's beats. Pure: the renderer finds
// the beats (shared/beats.ts) and passes them in.
import { setKeyframe } from './anim';
import { tk } from './tk';
import { baseClip, finalize, mainTrack, MIN_CLIP_MS, newTrack } from './timeline';
import type { Clip, MediaAsset, Project } from './types';

export type MontagePace = 'fast' | 'medium' | 'slow';
/** About how long each shot lasts; the cut lands on the nearest whole number of beats. */
export const MONTAGE_PACE: Record<MontagePace, { label: string; shotMs: number }> = {
  fast: { label: tk('Fast'), shotMs: 700 },
  medium: { label: tk('Medium'), shotMs: 1400 },
  slow: { label: tk('Slow'), shotMs: 2800 },
};

export interface MontageOptions {
  music: MediaAsset;
  media: MediaAsset[]; // videos and photos, in the order to use them
  beats: number[]; // ms into the music
  pace: MontagePace;
  maxMs?: number; // stop at the last cut before this (default: the whole song)
  bump?: boolean; // a small zoom on each cut
}

export interface MontageReport {
  shots: number;
  beatsPerShot: number;
  durationMs: number;
}

/** Cut points (ms): the start, then every n-th beat, up to the end. */
export function cutPoints(beats: number[], n: number, endMs: number): number[] {
  const cuts = [0];
  // the first beat after the start that leaves room for a shot
  const usable = beats.filter((b) => b > MIN_CLIP_MS && b < endMs - MIN_CLIP_MS);
  for (let i = n - 1; i < usable.length; i += n) if (usable[i] - cuts[cuts.length - 1] >= MIN_CLIP_MS) cuts.push(usable[i]);
  cuts.push(endMs);
  return cuts;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};

export function buildMontage(p: Project, o: MontageOptions): { project: Project; report: MontageReport } {
  const media = o.media.filter((a) => (a.kind === 'video' || a.kind === 'image') && a.status !== 'offline');
  if (!media.length) throw new Error(tk('Import some videos or photos first.'));
  if (o.beats.length < 4) throw new Error(tk('No steady beat found in this music. Try another song.'));
  const gaps = o.beats.slice(1).map((b, i) => b - o.beats[i]);
  const beatMs = median(gaps);
  const n = Math.max(1, Math.min(8, Math.round(MONTAGE_PACE[o.pace].shotMs / beatMs)));
  const endMs = Math.min(o.music.durationMs, o.maxMs ?? Infinity);
  // end on a beat rather than mid-bar when the length is limited
  const end = o.maxMs ? Math.max(MIN_CLIP_MS, [...o.beats].reverse().find((b) => b <= endMs) ?? endMs) : endMs;
  const cuts = cutPoints(o.beats, n, end);

  const q = structuredClone(p);
  const W = q.canvas.width;
  const H = q.canvas.height;
  const next = new Map<string, number>(); // where in each video the next shot starts
  const clips: Clip[] = [];
  let turn = 0;
  for (let i = 0; i + 1 < cuts.length; i++) {
    const dur = cuts[i + 1] - cuts[i];
    // take turns through the media; skip a video too short for this shot (a photo or a longer video fits)
    let a = media[turn % media.length];
    for (let k = 0; k < media.length; k++) {
      const cand = media[(turn + k) % media.length];
      if (cand.kind === 'image' || cand.durationMs >= dur + 200) {
        a = cand;
        turn += k;
        break;
      }
    }
    turn++;
    const c = baseClip({ kind: 'media', assetId: a.id, startMs: cuts[i], durationMs: dur });
    const fit = Math.min(W / a.width, H / a.height);
    const cover = Math.max(W / a.width, H / a.height);
    const base = cover / fit; // fill the frame
    c.transform = { ...c.transform, scale: base };
    let from = base;
    let to = base;
    if (a.kind === 'video') {
      c.volume = 0; // the music plays; the clips' own sound would fight it
      // walk through each video so repeats show new moments: start a little in, step past the last shot
      const len = a.durationMs;
      let at = next.get(a.id) ?? Math.min(len * 0.1, 1500);
      if (at + dur > len - 100) at = Math.max(0, Math.min(len * 0.1, len - dur - 100));
      c.inMs = Math.max(0, Math.round(at));
      next.set(a.id, at + dur + 400);
      if (dur > len) c.durationMs = Math.max(MIN_CLIP_MS, Math.floor(len - 50)); // nothing long enough: a short gap
    } else {
      // photos drift: zoom in on one shot, out on the next
      [from, to] = i % 2 ? [base * 1.08, base] : [base, base * 1.08];
    }
    if (from !== to || o.bump) {
      const d = c.durationMs;
      let kfs = setKeyframe(undefined, 0, o.bump ? from * 1.06 : from, o.bump ? 'easeOut' : 'linear');
      if (o.bump) {
        const at = Math.min(180, d / 2);
        kfs = setKeyframe(kfs, at, from + ((to - from) * at) / d, 'linear');
      }
      c.keyframes = { scale: setKeyframe(kfs, d, to, 'linear') };
    }
    clips.push(c);
  }
  const t = cuts[cuts.length - 1];
  const main = mainTrack(q);
  main.clips = clips;
  // the music on its own audio track, from the start, as long as the montage
  const music = baseClip({ kind: 'media', assetId: o.music.id, startMs: 0, durationMs: t });
  music.fadeOutMs = Math.min(1500, t / 4);
  const audioTracks = q.tracks.filter((tr_) => tr_.kind === 'audio');
  const free = audioTracks.find((tr_) => !tr_.clips.length);
  if (free) free.clips = [music];
  else q.tracks.push({ ...newTrack('audio'), clips: [music] });
  return { project: finalize(q), report: { shots: clips.length, beatsPerShot: n, durationMs: t } };
}

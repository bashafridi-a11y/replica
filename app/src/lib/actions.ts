import { sourceTime } from '../../shared/anim';
import { assetOf, setTransition as setTransitionOp, updateClip, visibleAt } from '../../shared/timeline';
import type { Clip, EffectType, Keyframe, TransitionType, VariantKind } from '../../shared/types';
import { loadPeaks } from './peaks';
// Editor commands. Toolbar, keyboard, menus and context menus all call these.
import {
  addAssets,
  baseClip,
  clipFromAsset,
  defaultTextStyle,
  deleteClips,
  duplicateClips,
  extractAudio,
  findClip,
  leaderFor,
  mainTrack,
  pasteClips,
  placeClips,
  projectDuration,
  removeAsset,
  splitAt,
  unlink,
  DEFAULT_TEXT_MS,
} from '../../shared/timeline';
import type { MediaAsset, Project, TextStyle } from '../../shared/types';
import { api } from './api';
import { useStore } from './store';

const S = () => useStore.getState();
const P = () => S().project!;

export function split() {
  const { selection, playheadMs } = S();
  const p = P();
  // split the selection if the playhead is inside it, else every unlocked clip under the playhead
  const ids = selection.filter((id) => {
    const h = findClip(p, id);
    return h && playheadMs > h.clip.startMs && playheadMs < h.clip.startMs + h.clip.durationMs;
  });
  const res = splitAt(p, playheadMs, ids);
  if (!res.created.length) return S().toast('Move the playhead over a clip to split it');
  S().commit(() => res.project);
}

export function remove() {
  const { selection } = S();
  if (!selection.length) return;
  S().commit((p) => deleteClips(p, selection), []);
}

export function duplicate() {
  const { selection } = S();
  if (!selection.length) return;
  const r = duplicateClips(P(), selection);
  S().commit(() => r.project, r.created);
}

export function copy() {
  const p = P();
  const clips = S().selection.map((id) => findClip(p, id)?.clip).filter(Boolean) as NonNullable<ReturnType<typeof findClip>>['clip'][];
  if (clips.length) S().setClipboard(structuredClone(clips));
}

export function cut() {
  copy();
  remove();
}

export function paste() {
  const { clipboard, playheadMs } = S();
  if (!clipboard.length) return;
  const r = pasteClips(P(), clipboard, playheadMs);
  S().commit(() => r.project, r.created);
}

export function selectAll() {
  S().select(P().tracks.flatMap((t) => (t.locked ? [] : t.clips.map((c) => c.id))));
}

export function detachAudio() {
  const id = S().selection[0];
  if (!id) return;
  const before = P();
  const next = extractAudio(before, id);
  if (next === before) return S().toast('Select a video clip with sound to extract its audio');
  S().commit(() => next);
}

export function unlinkSel() {
  const id = S().selection[0];
  if (id) S().commit((p) => unlink(p, id));
}

export function togglePlay() {
  const s = S();
  if (!s.project) return;
  const dur = projectDuration(s.project);
  if (!s.playing && s.playheadMs >= dur - 1) s.setPlayhead(0);
  s.setPlaying(!s.playing);
}

export function stepFrames(n: number) {
  const s = S();
  s.setPlaying(false);
  s.setPlayhead(s.playheadMs + (n * 1000) / P().canvas.fps);
}

export function seek(ms: number) {
  S().setPlayhead(ms);
}

/** "+" on a media tile: video/images go onto the main track at the playhead, audio onto an audio track. */
export function addAsset(a: MediaAsset, atMs = S().playheadMs, trackId?: string) {
  const p = P();
  const clip = clipFromAsset(a);
  const target = trackId ?? (a.kind === 'audio' ? undefined : mainTrack(p).id);
  S().commit((pp) => placeClips(pp, [clip], atMs, target), [clip.id]);
  // advance past the inserted clip so repeated adds land in order
  const placed = findClip(P(), clip.id);
  if (placed) S().setPlayhead(placed.clip.startMs + placed.clip.durationMs);
}

export function addText(style: Partial<TextStyle> = {}, atMs = S().playheadMs, trackId?: string) {
  const clip = baseClip({ kind: 'text', durationMs: DEFAULT_TEXT_MS, text: { ...defaultTextStyle(), ...style } });
  S().commit((p) => placeClips(p, [clip], atMs, trackId), [clip.id]);
}

export async function importPaths(paths: string[]): Promise<MediaAsset[]> {
  if (!paths.length) return [];
  const p = P();
  try {
    const assets = await api.importMedia(p.id, paths);
    S().commit((pp) => addAssets(pp, assets));
    if (assets.length < paths.length) S().toast(`${paths.length - assets.length} file(s) couldn't be imported`, 'error');
    return assets;
  } catch (e) {
    S().toast((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'error');
    return [];
  }
}

export async function pickAndImport() {
  const paths = await api.pickMedia();
  return importPaths(paths);
}

export async function relink(a: MediaAsset) {
  const file = await api.pickRelink();
  if (!file) return;
  try {
    const next = await api.relinkMedia(P().id, a, file);
    S().patchAsset(next);
    S().toast(`Relinked ${a.name}`, 'success');
  } catch (e) {
    S().toast((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'error');
  }
}

export function removeMedia(a: MediaAsset) {
  const used = P().tracks.some((t) => t.clips.some((c) => c.assetId === a.id));
  if (used && !window.confirm(`"${a.name}" is used on the timeline. Remove it and its clips?`)) return;
  S().commit((p) => removeAsset(p, a.id));
}

export function updateProject(fn: (p: Project) => Project) {
  S().commit(fn);
}

export { leaderFor };

// ---------- phase 2 ----------

const selectedClip = () => {
  const id = S().selection[0];
  return id ? findClip(P(), id) : null;
};

/** The clip the user means: the selection, else the main-track clip under the playhead. */
function targetMainClip() {
  const sel = selectedClip();
  if (sel && sel.track.kind === 'main') return sel;
  const t = S().playheadMs;
  const m = mainTrack(P());
  const c = m.clips.find((c) => t >= c.startMs && t < c.startMs + c.durationMs);
  return c ? { track: m, clip: c, index: m.clips.indexOf(c) } : null;
}

export function addEffect(type: EffectType, atMs = S().playheadMs, trackId?: string) {
  const clip = baseClip({ kind: 'effect', durationMs: 3000, effect: { type, intensity: 0.7 } });
  S().commit((p) => placeClips(p, [clip], atMs, trackId), [clip.id]);
}

export function applyFilter(id: string | null) {
  const p = P();
  const ids = S().selection.filter((cid) => {
    const h = findClip(p, cid);
    return h && h.clip.kind !== 'effect' && h.track.kind !== 'audio';
  });
  if (!ids.length) return S().toast('Select a clip on the timeline to apply a filter');
  S().commit((pp) => ids.reduce((acc, cid) => updateClip(acc, cid, (c) => {
    if (id) c.filter = { id, intensity: c.filter?.intensity ?? 0.8 };
    else delete c.filter;
  }), pp));
}

export function applyTransition(type: TransitionType | null) {
  const hit = targetMainClip();
  if (!hit) return S().toast('Select a clip on the main track first');
  if (hit.index === hit.track.clips.length - 1) return S().toast('Transitions go between two clips: pick a clip that has one after it');
  S().commit((p) => setTransitionOp(p, hit.clip.id, type ? { type, durationMs: hit.clip.transition?.durationMs ?? 500 } : null), [hit.clip.id]);
}

export function toggleMarker() {
  const t = Math.round(S().playheadMs);
  S().commit((p) => {
    const m = p.markers ?? [];
    const near = m.find((x) => Math.abs(x - t) < 1000 / p.canvas.fps);
    return { ...p, markers: near !== undefined ? m.filter((x) => x !== near) : [...m, t].sort((a, b) => a - b) };
  });
}

export function setVariantFlag(kind: VariantKind, on: boolean) {
  const hit = selectedClip();
  if (!hit) return;
  const a = assetOf(P(), hit.clip);
  if (!a || a.kind === 'image') return;
  const flag = kind === 'reversed' ? 'reversed' : kind === 'stabilized' ? 'stabilize' : 'denoise';
  S().commit((p) => updateClip(p, hit.clip.id, (c) => {
    c[flag] = on || undefined;
    if (kind === 'reversed' && on) delete c.stabilize; // one picture variant at a time
    if (kind === 'stabilized' && on) delete c.reversed;
  }));
  if (on && !a.variants?.[kind]) {
    void api.requestVariant(P().id, a, kind);
    S().toast(kind === 'reversed' ? 'Reversing… the preview updates when it is ready' : kind === 'stabilized' ? 'Stabilising… this can take a while' : 'Reducing noise…');
  }
}

export async function freezeFrame() {
  const sel = selectedClip();
  const t = S().playheadMs;
  const hit = sel && t >= sel.clip.startMs && t < sel.clip.startMs + sel.clip.durationMs ? sel : (() => {
    const v = visibleAt(P(), t).reverse().find(({ clip }) => assetOf(P(), clip)?.kind === 'video');
    return v ? findClip(P(), v.clip.id) : null;
  })();
  const a = hit && assetOf(P(), hit.clip);
  if (!hit || !a || a.kind !== 'video') return S().toast('Put the playhead over a video clip to freeze a frame');
  const src = sourceTime(hit.clip, t - hit.clip.startMs);
  try {
    const still = await api.freezeFrame(P().id, a, src, !!hit.clip.reversed);
    const img = { ...clipFromAsset(still), transform: { ...hit.clip.transform }, crop: { ...hit.clip.crop } };
    S().commit((p) => {
      let pp = addAssets(p, [still]);
      pp = splitAt(pp, t, [hit.clip.id]).project;
      return placeClips(pp, [img], t, hit.track.kind === 'main' ? mainTrack(pp).id : undefined);
    }, [img.id]);
  } catch (e) {
    S().toast(`Couldn't freeze: ${(e as Error).message}`, 'error');
  }
}

/** Beats from the waveform: onsets of energy above the local average. */
export async function detectBeats(a: MediaAsset) {
  if (!a.waveformPath) return S().toast('Waveform still processing, try again in a moment');
  const peaks = await loadPeaks(a.waveformPath);
  const n = peaks.length;
  const env = new Float32Array(n);
  for (let i = 0; i < n; i++) env[i] = (peaks[i] + (peaks[i - 1] ?? peaks[i]) + (peaks[i + 1] ?? peaks[i])) / 3;
  const flux = new Float32Array(n);
  for (let i = 10; i < n; i++) {
    let m = 0;
    for (let j = i - 10; j < i; j++) m += env[j];
    flux[i] = Math.max(0, env[i] - m / 10);
  }
  const mean = flux.reduce((x, y) => x + y, 0) / n;
  const sd = Math.sqrt(flux.reduce((x, y) => x + (y - mean) ** 2, 0) / n);
  const thr = mean + 1.5 * sd;
  const beats: number[] = [];
  for (let i = 1; i < n - 1; i++) {
    if (flux[i] > thr && flux[i] >= flux[i - 1] && flux[i] >= flux[i + 1] && (!beats.length || i * 10 - beats[beats.length - 1] >= 250)) beats.push(i * 10);
  }
  S().patchAsset({ ...a, beats });
  S().toast(beats.length ? `Found ${beats.length} beats: clips now snap to them` : 'No clear beats found', beats.length ? 'success' : 'info');
}

/**
 * Lower this clip's volume wherever voice (sound on the main/overlay tracks) is playing,
 * by writing volume keyframes. Preview and export follow the keyframes exactly.
 */
export async function autoDuck(clipId: string, level = 0.25) {
  const p = P();
  const hit = findClip(p, clipId);
  if (!hit) return;
  const c = hit.clip;
  const BIN = 100;
  const bins = Math.ceil(c.durationMs / BIN);
  const active = new Uint8Array(bins);
  for (const t of p.tracks) {
    if (t.kind !== 'main' && t.kind !== 'video') continue;
    if (t.muted) continue;
    for (const v of t.clips) {
      const a = assetOf(p, v);
      if (!a?.hasAudio || !a.waveformPath || v.volume <= 0 || v.speed?.curve) continue;
      const peaks = await loadPeaks(a.waveformPath);
      for (let b = 0; b < bins; b++) {
        const tl = c.startMs + b * BIN; // timeline ms
        if (tl < v.startMs || tl >= v.startMs + v.durationMs) continue;
        const src = sourceTime(v, tl - v.startMs);
        let m = 0;
        for (let k = Math.floor(src / 10); k < Math.floor((src + BIN) / 10) && k < peaks.length; k++) m = Math.max(m, peaks[k]);
        if (m > 25) active[b] = 1;
      }
    }
  }
  // merge gaps shorter than 400ms
  for (let b = 0; b < bins; b++) if (!active[b]) {
    let e = b;
    while (e < bins && !active[e]) e++;
    if (b > 0 && e < bins && (e - b) * BIN < 400) active.fill(1, b, e);
    b = e;
  }
  const base = c.volume;
  const kfs: Keyframe[] = [];
  const RAMP = 250;
  for (let b = 0; b < bins; b++) {
    if (!active[b] || (b > 0 && active[b - 1])) continue;
    let e = b;
    while (e < bins && active[e]) e++;
    const s = b * BIN;
    const end = e * BIN;
    kfs.push({ t: Math.max(0, s - RAMP), v: base, ease: 'easeInOut' }, { t: s, v: base * level, ease: 'linear' }, { t: Math.min(c.durationMs, end), v: base * level, ease: 'easeInOut' }, { t: Math.min(c.durationMs, end + RAMP), v: base, ease: 'linear' });
    b = e;
  }
  if (!kfs.length) return S().toast('No voice found under this clip');
  const clean = kfs.filter((k, i) => i === 0 || k.t > kfs[i - 1].t).sort((x, y) => x.t - y.t);
  S().commit((pp) => updateClip(pp, clipId, (cc) => {
    cc.keyframes = { ...(cc.keyframes ?? {}), volume: clean };
  }));
  S().toast(`Ducked under voice in ${Math.ceil(clean.length / 4)} place(s)`, 'success');
}

export async function importLut() {
  try {
    const lut = await api.pickLut(P().id);
    if (!lut) return;
    const ids = S().selection;
    S().commit((p) => {
      let pp: Project = { ...p, luts: [...(p.luts ?? []), lut] };
      for (const id of ids) pp = updateClip(pp, id, (c: Clip) => { if (c.kind !== 'effect') c.lut = { id: lut.id, intensity: 1 }; });
      return pp;
    });
    S().toast(`Imported LUT "${lut.name}"`, 'success');
  } catch (e) {
    S().toast((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'error');
  }
}

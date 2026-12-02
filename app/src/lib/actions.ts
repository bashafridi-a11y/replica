import { sourceTime } from '../../shared/anim';
import { CAPTION_STYLES, captionStyle, lineToClip, parseSrt, presetLayout, rechunkCaptions, toSrt, wordsFor } from '../../shared/captions';
import { finalize, newTrack } from '../../shared/timeline';
import type { CaptionLine, SoundEvent } from '../../shared/types';
import { subjectCenter } from './segment';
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
import { soloProject, speechFromLines } from '../../shared/library';
import { pinKeyframes } from '../../shared/tracker';
import { makeMulticam, multicamAt, switchAngle, syncAngles } from '../../shared/multicam';
import { useStore } from './store';
import { t, tk, tn } from './i18n';
import { onsets } from '../../shared/beats';
import { sceneCuts } from '../../shared/scenes';
import { allTracks, switchTimeline } from '../../shared/timelines';
import { makeCompound } from '../../shared/compound';
import { appendEdit, insertEdit, overwriteEdit, sourceClip } from '../../shared/threepoint';
import { autoCurves, matchCurves } from '../../shared/grade';
import { NEUTRAL } from '../../shared/looks';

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
  if (!res.created.length) return S().toast(t("Put the playhead over a clip, then split"));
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
  S().select(P().tracks.flatMap((tr_) => (tr_.locked ? [] : tr_.clips.map((c) => c.id))));
}

export function detachAudio() {
  const id = S().selection[0];
  if (!id) return;
  const before = P();
  const next = extractAudio(before, id);
  if (next === before) return S().toast(t("Select a video clip with sound to extract its audio"));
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

/** Jump the playhead to the previous or next cut (any clip's start or end) on the timeline. */
export function seekEdit(dir: -1 | 1) {
  const s = S();
  const edges = [...new Set(P().tracks.flatMap((tr_) => tr_.clips.flatMap((c) => [c.startMs, c.startMs + c.durationMs])))].sort((a, b) => a - b);
  const at = s.playheadMs;
  const to = dir > 0 ? edges.find((e) => e > at + 1) : [...edges].reverse().find((e) => e < at - 1);
  if (to !== undefined) {
    s.setPlaying(false);
    s.setPlayhead(to);
  }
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
  const text = { ...defaultTextStyle(), ...style };
  const clip = baseClip({ kind: 'text', durationMs: DEFAULT_TEXT_MS, text: { ...text, content: t(text.content) } });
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
    S().toast(t("Relinked {name}", { name: a.name }), 'success');
  } catch (e) {
    S().toast((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'error');
  }
}

export function removeMedia(a: MediaAsset) {
  const used = allTracks(P()).some((tr_) => tr_.clips.some((c) => c.assetId === a.id));
  if (used && !window.confirm(t("\"{name}\" is used on the timeline. Remove it and its clips?", { name: a.name }))) return;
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
  const tr_ = S().playheadMs;
  const m = mainTrack(P());
  const c = m.clips.find((c) => tr_ >= c.startMs && tr_ < c.startMs + c.durationMs);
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
  if (!ids.length) return S().toast(t("Select a clip on the timeline to apply a filter"));
  S().commit((pp) => ids.reduce((acc, cid) => updateClip(acc, cid, (c) => {
    if (id) c.filter = { id, intensity: c.filter?.intensity ?? 0.8 };
    else delete c.filter;
  }), pp));
}

export function applyTransition(type: TransitionType | null) {
  const hit = targetMainClip();
  if (!hit) return S().toast(t("Select a clip on the main track first"));
  if (hit.index === hit.track.clips.length - 1) return S().toast(t("Transitions go between two clips: pick a clip that has one after it"));
  S().commit((p) => setTransitionOp(p, hit.clip.id, type ? { type, durationMs: hit.clip.transition?.durationMs ?? 500 } : null), [hit.clip.id]);
}

export function toggleMarker() {
  const tr_ = Math.round(S().playheadMs);
  S().commit((p) => {
    const m = p.markers ?? [];
    const near = m.find((x) => Math.abs(x.t - tr_) < 1000 / p.canvas.fps);
    return { ...p, markers: near ? m.filter((x) => x !== near) : [...m, { t: tr_ }].sort((a, b) => a.t - b.t) };
  });
}

export function setVariantFlag(kind: VariantKind, on: boolean) {
  const hit = selectedClip();
  if (!hit) return;
  const a = assetOf(P(), hit.clip);
  if (!a || a.kind === 'image') return;
  const flag = kind === 'reversed' ? 'reversed' : kind === 'stabilized' ? 'stabilize' : kind === 'smooth' ? 'smoothSlow' : 'denoise';
  S().commit((p) => updateClip(p, hit.clip.id, (c) => {
    c[flag] = on || undefined;
    if (kind === 'reversed' && on) delete c.stabilize; // one picture variant at a time
    if (kind === 'stabilized' && on) delete c.reversed;
  }));
  if (on && !a.variants?.[kind]) {
    void api.requestVariant(P().id, a, kind);
    S().toast(kind === 'reversed' ? t("Reversing… the preview updates when it is ready") : kind === 'stabilized' ? t("Stabilising… this can take a while") : kind === 'smooth' ? t("Making in-between frames… this can take a while") : t("Reducing noise…"));
  }
}

export async function freezeFrame() {
  const sel = selectedClip();
  const tr_ = S().playheadMs;
  const hit = sel && tr_ >= sel.clip.startMs && tr_ < sel.clip.startMs + sel.clip.durationMs ? sel : (() => {
    const v = visibleAt(P(), tr_).reverse().find(({ clip }) => assetOf(P(), clip)?.kind === 'video');
    return v ? findClip(P(), v.clip.id) : null;
  })();
  const a = hit && assetOf(P(), hit.clip);
  if (!hit || !a || a.kind !== 'video') return S().toast(t("Put the playhead over a video clip to freeze a frame"));
  const src = sourceTime(hit.clip, tr_ - hit.clip.startMs);
  try {
    const still = await api.freezeFrame(P().id, a, src, !!hit.clip.reversed);
    const img = { ...clipFromAsset(still), transform: { ...hit.clip.transform }, crop: { ...hit.clip.crop } };
    S().commit((p) => {
      let pp = addAssets(p, [still]);
      pp = splitAt(pp, tr_, [hit.clip.id]).project;
      return placeClips(pp, [img], tr_, hit.track.kind === 'main' ? mainTrack(pp).id : undefined);
    }, [img.id]);
  } catch (e) {
    S().toast(t("Couldn't freeze: {message}", { message: (e as Error).message }), 'error');
  }
}

/** Beats from the waveform: onsets of energy above the local average. */
export async function detectBeats(a: MediaAsset) {
  if (!a.waveformPath) return S().toast(t("Waveform still processing, try again in a moment"));
  const beats = onsets(await loadPeaks(a.waveformPath));
  S().patchAsset({ ...a, beats });
  S().toast(beats.length ? t("Found {length} beats: clips now snap to them", { length: beats.length }) : t("No clear beats found"), beats.length ? 'success' : 'info');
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
  for (const tr_ of p.tracks) {
    if (tr_.kind !== 'main' && tr_.kind !== 'video') continue;
    if (tr_.muted) continue;
    for (const v of tr_.clips) {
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
  if (!kfs.length) return S().toast(t("No voice found under this clip"));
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
    S().toast(t("Imported LUT \"{name}\"", { name: lut.name }), 'success');
  } catch (e) {
    S().toast((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'error');
  }
}

// ---------- phase 3 ----------

export const captionTrack = (p: Project) => p.tracks.find((tr_) => tr_.captions);

/** Replace the caption track with these lines, all in one style. */
/** Replace the caption track; `events` are the sounds heard with them (laughter), kept for auto-edit. */
export function setCaptionTrack(lines: CaptionLine[], styleId: string, yFrac?: number, events: SoundEvent[] = [], language?: string) {
  const p = P();
  const preset = CAPTION_STYLES.find((s) => s.id === styleId) ?? CAPTION_STYLES[0];
  const lay = presetLayout(preset, p.canvas);
  const style = { ...captionStyle(preset.id), maxWidth: lay.maxWidth };
  const y = yFrac !== undefined ? yFrac * p.canvas.height : lay.y;
  let clips = lines.map((l) => {
    const c = lineToClip(l, style);
    c.transform.x = lay.x;
    c.transform.y = Math.round(y);
    return c;
  });
  if (preset.words) clips = rechunkCaptions(clips, style, preset.words);
  S().commit((pp) => {
    const tracks = pp.tracks.filter((tr_) => !tr_.captions);
    const track = { ...newTrack('text'), captions: true, captionWords: preset.words, clips, ...(language ? { captionLang: language } : {}) };
    return finalize({ ...pp, tracks: [...tracks, track], soundEvents: events });
  });
}

function editCaptions(fn: (c: Clip) => void, coalesce?: string) {
  S().commit((p) => {
    const tr_ = captionTrack(p);
    if (!tr_) return p;
    let out = p;
    for (const c of tr_.clips) out = updateClip(out, c.id, fn);
    return out;
  }, undefined, coalesce);
}

export function applyCaptionStyle(styleId: string) {
  const preset = CAPTION_STYLES.find((s) => s.id === styleId) ?? CAPTION_STYLES[0];
  const lay = presetLayout(preset, P().canvas);
  const st = { ...captionStyle(preset.id), maxWidth: lay.maxWidth };
  const tr_ = captionTrack(P());
  if (tr_ && (tr_.captionWords ?? 0) !== (preset.words ?? 0)) {
    // a different words-per-line: rebuild the lines from their words, in the new style
    S().commit((p) => {
      const tr = captionTrack(p);
      if (!tr) return p;
      const clips = rechunkCaptions(tr.clips, st, preset.words).map((c) => ({ ...c, transform: { ...c.transform, x: lay.x, y: lay.y } }));
      return finalize({ ...p, tracks: p.tracks.map((x) => (x.id === tr.id ? { ...x, clips, captionWords: preset.words } : x)) });
    });
    return;
  }
  editCaptions((c) => {
    c.text = { ...st, content: c.text?.content ?? '' };
    c.transform.x = lay.x;
    c.transform.y = lay.y;
  });
}

export function setCaptionY(frac: number) {
  const h = P().canvas.height;
  editCaptions((c) => { c.transform.y = Math.round(frac * h); }, 'caption-y');
}

export function setCaptionPatch(patch: Partial<TextStyle>) {
  editCaptions((c) => { c.text = { ...c.text!, ...patch }; }, `caption-${Object.keys(patch).join()}`);
}

export function mergeCaptionWithNext(clipId: string) {
  S().commit((p) => {
    const tr_ = captionTrack(p);
    if (!tr_) return p;
    const i = tr_.clips.findIndex((c) => c.id === clipId);
    const a = tr_.clips[i];
    const b = tr_.clips[i + 1];
    if (!a || !b) return p;
    const end = b.startMs + b.durationMs;
    const wa = wordsFor(a);
    const wb = wordsFor(b).map((w) => ({ ...w, t0: w.t0 + (b.startMs - a.startMs), t1: w.t1 + (b.startMs - a.startMs) }));
    const merged = updateClip(p, a.id, (c) => {
      c.durationMs = end - c.startMs;
      c.text!.content = `${a.text!.content} ${b.text!.content}`.trim();
      c.caption = { words: [...wa, ...wb] };
    });
    return deleteClips(merged, [b.id]);
  });
}

/** Split a caption line in two at the word nearest its middle. */
export function splitCaption(clipId: string) {
  S().commit((p) => {
    const hit = findClip(p, clipId);
    if (!hit) return p;
    const c = hit.clip;
    const w = wordsFor(c);
    if (w.length < 2) return p;
    const k = Math.ceil(w.length / 2);
    const cut = w[k].t0;
    const right = baseClip({ kind: 'text', startMs: c.startMs + cut, durationMs: c.durationMs - cut, text: { ...c.text!, content: w.slice(k).map((x) => x.text).join(' ') }, transform: { ...c.transform } });
    right.caption = { words: w.slice(k).map((x) => ({ ...x, t0: x.t0 - cut, t1: x.t1 - cut })) };
    let out = updateClip(p, c.id, (cc) => {
      cc.durationMs = cut;
      cc.text!.content = w.slice(0, k).map((x) => x.text).join(' ');
      cc.caption = { words: w.slice(0, k) };
    });
    out = structuredClone(out);
    out.tracks.find((tr_) => tr_.id === hit.track.id)!.clips.push(right);
    return finalize(out);
  });
}

export async function exportSrt() {
  const tr_ = captionTrack(P());
  if (!tr_?.clips.length) return S().toast(t("There are no captions to export"));
  const file = await api.saveText(P().name, 'srt', toSrt(tr_.clips));
  if (file) S().toast(t("Saved {file}", { file: file }), 'success');
}

export async function importSrt(styleId = 'classic') {
  const text = await api.pickSrt();
  if (!text) return;
  try {
    const lines = parseSrt(text).map((l) => ({ ...l, words: [] }));
    setCaptionTrack(lines, styleId);
    S().toast(t("Imported {length} captions", { length: lines.length }), 'success');
  } catch (e) {
    S().toast((e as Error).message, 'error');
  }
}

/** Speak a text clip with the computer's voice and put the audio under it. */
export async function makeVoiceOver(clipId: string, voice: string, rate: number) {
  const hit = findClip(P(), clipId);
  if (!hit?.clip.text?.content.trim()) return S().toast(t("Type some text first"));
  try {
    const a = await api.ttsSpeak({ projectId: P().id, text: hit.clip.text.content, voice, rate });
    const clip = clipFromAsset(a);
    S().commit((p) => placeClips(addAssets(p, [a]), [clip], hit.clip.startMs), [clip.id]);
    S().toast(t("Voice-over added on an audio track"), 'success');
  } catch (e) {
    S().toast((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'error');
  }
}

/**
 * How to point the canvas at the person in a clip: cover-scale it and keyframe its x to follow them. Returns a
 * message instead when there is nothing to do. Works on any project, not only the open one (shorts use it).
 */
export async function planReframe(p: Project, clipId: string): Promise<{ scale: number; kfs: Keyframe[] } | string> {
  const hit = findClip(p, clipId);
  const a = hit && assetOf(p, hit.clip);
  if (!hit || !a || a.kind !== 'video') return tk('Select a video clip to reframe');
  const c = hit.clip;
  const fit = Math.min(p.canvas.width / a.width, p.canvas.height / a.height);
  const cover = Math.max(p.canvas.width / a.width, p.canvas.height / a.height);
  const scale = cover / fit;
  const boxW = a.width * fit * scale;
  const slack = Math.max(0, (boxW - p.canvas.width) / 2);
  if (slack < 1) return tk('This clip already fills the frame sideways; nothing to reframe');
  const step = Math.max(400, Math.min(1000, c.durationMs / 12));
  const times: number[] = [];
  for (let tr_ = 0; tr_ <= c.durationMs; tr_ += step) times.push(tr_);
  const frames = await api.sampleFrames(a, times.map((tr_) => sourceTime(c, tr_)), 256);
  const xs: (number | null)[] = [];
  for (const f of frames) xs.push((await subjectCenter(f))?.x ?? null);
  const found = xs.filter((x): x is number => x !== null);
  if (!found.length) return tk('No person found in this clip; it stays centred');
  // fill gaps with the nearest detection, then smooth
  const filled = xs.map((x, i) => x ?? found[Math.min(found.length - 1, Math.round((i / xs.length) * found.length))]);
  const smooth = filled.map((_, i) => {
    const w = filled.slice(Math.max(0, i - 1), i + 2);
    return w.reduce((sum, v) => sum + v, 0) / w.length;
  });
  const kfs = smooth.map((fx, i) => ({ t: Math.round(times[i]), v: Math.round(Math.max(-slack, Math.min(slack, -(fx - 0.5) * boxW))), ease: 'easeInOut' as const }));
  return { scale, kfs };
}

/** Apply a planned reframe to a clip of a project (pure). */
export function withReframe(p: Project, clipId: string, r: { scale: number; kfs: Keyframe[] }): Project {
  return updateClip(p, clipId, (cc) => {
    cc.transform.scale = r.scale;
    cc.keyframes = { ...(cc.keyframes ?? {}), x: r.kfs };
    delete cc.keyframes.scale;
  });
}

/** Point the canvas at the person: cover-scale the clip and keyframe its x to follow them. */
export async function autoReframe(clipId: string) {
  const r = await planReframe(P(), clipId);
  if (typeof r === 'string') return S().toast(t(r), /No person/.test(r) ? 'info' : undefined);
  S().commit((pp) => withReframe(pp, clipId, r));
  S().toast(t("Reframed: follows the person across {length} keyframes", { length: r.kfs.length }), 'success');
}

/** Rasterise an SVG sticker to PNG and drop it on an overlay track at the playhead. */
export async function addSticker(svg: string, name: string) {
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  c.getContext('2d')!.drawImage(img, 0, 0, 512, 512);
  const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/png'));
  const a = await api.saveImage(P().id, name, new Uint8Array(await blob.arrayBuffer()));
  const clip = { ...clipFromAsset(a), durationMs: 3000 };
  clip.transform.scale = 0.3;
  S().commit((p) => placeClips(addAssets(p, [a]), [clip], S().playheadMs), [clip.id]);
}

export async function saveAsTemplate(name: string) {
  await api.saveTemplate(P(), name);
  S().toast(t("Saved template \"{name}\"", { name: name }), 'success');
}

/**
 * Put new caption lines in place of the current ones (a translation), keeping their style, position and words per
 * line; one undo step. `language` is the language of the new text.
 */
export function replaceCaptionLines(lines: CaptionLine[], language: string) {
  S().commit((p) => {
    const tr_ = captionTrack(p);
    if (!tr_ || !tr_.clips.length) return p;
    const first = [...tr_.clips].sort((a, b) => a.startMs - b.startMs)[0];
    const style = { ...first.text!, content: '' };
    let clips = lines.map((l) => {
      const c = lineToClip(l, style);
      c.transform = { ...c.transform, x: first.transform.x, y: first.transform.y };
      return c;
    });
    if (tr_.captionWords) clips = rechunkCaptions(clips, style, tr_.captionWords);
    return finalize({ ...p, tracks: p.tracks.map((t) => (t.id === tr_.id ? { ...t, clips, captionLang: language } : t)) });
  });
}

/** Split a video clip at every shot change in it (found once per video, then remembered). One undo step. */
export async function splitAtScenes(clipId: string) {
  const hit = findClip(P(), clipId);
  const a = hit && assetOf(P(), hit.clip);
  if (!hit || a?.kind !== 'video') return S().toast(t('Select a video clip to split at its shot changes'));
  let scenes = a.scenes;
  if (!scenes) {
    S().toast(t('Looking for shot changes…'));
    try {
      scenes = await api.detectScenes(a);
    } catch (e) {
      return S().toast((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'error');
    }
    S().patchAsset({ ...a, scenes });
  }
  const c = findClip(P(), clipId)?.clip;
  if (!c) return;
  const cuts = sceneCuts(c, scenes);
  if (!cuts.length) return S().toast(t('No shot changes found in this clip'), 'info');
  S().commit((p) => {
    let q = p;
    // latest first, so the earlier times still fall inside the original clip
    for (const at of [...cuts].reverse()) q = splitAt(q, c.startMs + at, [clipId]).project;
    return q;
  });
  S().toast(tn(cuts.length + 1, 'Split into {n} shot', 'Split into {n} shots'), 'success');
}

/** Fold the selected clips into one compound clip (their own timeline inside). One undo step. */
export function makeCompoundSel() {
  const { selection } = S();
  if (!selection.length) return S().toast(t('Select the clips to fold into a compound clip'));
  const n = (P().timelines ?? []).length + 1;
  const { project, clipId } = makeCompound(P(), selection, t('Compound clip {n}', { n }));
  if (!clipId) return;
  S().commit(() => project, [clipId]);
  S().toast(t('Compound clip made. Double-click it to edit what is inside.'), 'success');
}

/** Open the timeline inside a compound clip. */
export function openCompound(clipId: string) {
  const c = findClip(P(), clipId)?.clip;
  if (!c?.compound) return;
  S().commit((p) => switchTimeline(p, c.compound!.timelineId), []);
}

/** Open a media file in the source viewer (or close it with null). */
export function openSource(a: MediaAsset | null) {
  S().setSource(a ? { assetId: a.id, atMs: 0 } : null);
}
export function markSource(which: 'in' | 'out') {
  const s = S().source;
  if (!s) return;
  S().setSource({ ...s, [which === 'in' ? 'inMs' : 'outMs']: Math.round(s.atMs) });
}
/** Put the source's marked part on the timeline: insert at the playhead, overwrite there, or append. One undo step. */
export function sourceEdit(how: 'insert' | 'overwrite' | 'append') {
  const s = S().source;
  const a = s && P().assets.find((x) => x.id === s.assetId);
  if (!s || !a) return S().toast(t('Open a clip in the source viewer first (Media tab)'));
  const c = sourceClip(a, s.inMs, s.outMs);
  const at = S().playheadMs;
  S().commit((p) => (how === 'insert' ? insertEdit(p, a, c, at) : how === 'overwrite' ? overwriteEdit(p, a, c, at) : appendEdit(p, a, c)), [c.id]);
  if (how !== 'overwrite') S().setPlayhead(how === 'insert' ? at + c.durationMs : projectDuration(P()));
}

/** Auto colour: levels and white balance from the clip's frame under the playhead (or its middle). One undo step. */
export async function autoColour(clipId: string) {
  const hit = findClip(P(), clipId);
  const a = hit && assetOf(P(), hit.clip);
  if (!hit || !a || (a.kind !== 'video' && a.kind !== 'image')) return S().toast(t('Select a video or photo'));
  const c = hit.clip;
  const local = S().playheadMs - c.startMs;
  const at = local > 0 && local < c.durationMs ? local : c.durationMs / 2;
  const [f] = await api.sampleFrames(a, [a.kind === 'image' ? 0 : sourceTime(c, at)], 320);
  if (!f) return S().toast(t("Couldn't read the picture"), 'error');
  const curves = autoCurves(f.data);
  S().commit((p) => updateClip(p, clipId, (cc) => { cc.color = { ...(cc.color ?? NEUTRAL), curves }; }));
  S().toast(t('Auto colour: levels and colour balance set in Curves. Undo puts it back.'), 'success');
}

/** The picture of a clip at a moment of it (its middle by default), small, for colour analysis. */
async function clipFrame(clipId: string, atLocal?: number): Promise<Uint8Array | null> {
  const hit = findClip(P(), clipId);
  const a = hit && assetOf(P(), hit.clip);
  if (!hit || !a || (a.kind !== 'video' && a.kind !== 'image')) return null;
  const c = hit.clip;
  const local = atLocal !== undefined && atLocal > 0 && atLocal < c.durationMs ? atLocal : c.durationMs / 2;
  const [f] = await api.sampleFrames(a, [a.kind === 'image' ? 0 : sourceTime(c, local)], 320);
  return f ? f.data : null;
}

/** Colour match: give a clip the levels and colour of another shot, as editable curves. One undo step. */
export async function matchColour(clipId: string, refId: string) {
  const c = findClip(P(), clipId)?.clip;
  if (!c) return;
  const [mine, ref] = await Promise.all([clipFrame(clipId, S().playheadMs - c.startMs), clipFrame(refId)]);
  if (!mine || !ref) return S().toast(t("Couldn't read the picture"), 'error');
  const curves = matchCurves(mine, ref);
  S().commit((p) => updateClip(p, clipId, (cc) => { cc.color = { ...(cc.color ?? NEUTRAL), curves }; }));
  S().toast(t('Colour matched: the change is in Curves. Undo puts it back.'), 'success');
}

// ---------- media library ----------
/** Open an asset in the source viewer at a moment (search results: where something was said). */
export function openSourceAt(a: MediaAsset, ms: number) {
  S().setSource({ assetId: a.id, atMs: Math.max(0, Math.round(ms)) });
}

/**
 * Index what's said in each clip with sound that isn't indexed yet, so search finds it. Runs offline with the best
 * ready caption engine. Returns how many clips were indexed.
 */
export async function indexSpeech(onProgress?: (done: number, total: number) => void): Promise<number> {
  const todo = P().assets.filter((a) => a.hasAudio && a.status === 'ok' && !a.speech && a.kind !== 'image');
  if (!todo.length) return 0;
  const engines = await api.captionEngines();
  const engine = engines.find((e) => e.ready && e.languages === 'many') ?? engines.find((e) => e.ready);
  if (!engine) throw new Error(t('No caption engine is ready. Open the Captions tab to download one.'));
  let n = 0;
  for (const a of todo) {
    onProgress?.(n, todo.length);
    const { lines } = await api.transcribe({ project: soloProject(P(), a), engine: engine.id, language: 'auto', includeMusic: false });
    const speech = speechFromLines(lines);
    // not an undo step: it's an index, like thumbnails
    const cur = P().assets.find((x) => x.id === a.id);
    if (cur) S().patchAsset({ ...cur, speech });
    n++;
  }
  onProgress?.(n, todo.length);
  return n;
}

// ---------- object tracking ----------
/**
 * Track the object boxed on the preview (centre and size in source fractions) from the playhead to the clip's end.
 * One undo step; the clip keeps the track so blur and pins can use it.
 */
export async function trackClip(clipId: string, centre: { u: number; v: number }, box: { w: number; h: number }) {
  const p = P();
  const hit = findClip(p, clipId);
  const a = hit && assetOf(p, hit.clip);
  if (!hit || !a || a.kind !== 'video') return;
  const c = hit.clip;
  const local = Math.min(c.durationMs, Math.max(0, S().playheadMs - c.startMs));
  const from = sourceTime(c, local);
  const to = sourceTime(c, c.durationMs);
  try {
    const pts = await api.trackObject(a, Math.min(from, to), Math.max(from, to), { x: centre.u, y: centre.v }, box);
    if (!pts.length) throw new Error(t('Nothing to track here.'));
    const lost = pts.findIndex((q) => q.score < 0.35);
    S().commit((pp) => updateClip(pp, clipId, (cc) => { cc.tracking = { points: pts.map(({ ms, x, y }) => ({ ms, x: Math.round(x * 10000) / 10000, y: Math.round(y * 10000) / 10000 })), box: { w: box.w, h: box.h } }; }), [clipId]);
    S().toast(lost > 0 ? t('Tracked, but the object was lost after {s} s: check the end.', { s: ((pts[lost].ms - pts[0].ms) / 1000).toFixed(1) }) : t('Tracked'), lost > 0 ? 'info' : 'success');
  } catch (e) {
    S().toast(t("Couldn't track: {message}", { message: (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') }), 'error');
  }
}

/** Make another clip follow the tracked object (position keyframes, editable). One undo step. */
export function pinToTrack(trackedId: string, targetId: string) {
  const p = P();
  const a = findClip(p, trackedId)?.clip;
  const b = findClip(p, targetId)?.clip;
  if (!a || !b) return;
  const kf = pinKeyframes(p, a, b);
  if (!kf) return S().toast(t('That clip doesn\'t overlap the tracked part.'));
  S().commit((pp) => updateClip(pp, targetId, (cc) => { cc.keyframes = { ...(cc.keyframes ?? {}), x: kf.x, y: kf.y }; }), [targetId]);
  S().toast(t('Pinned: it now follows the object'), 'success');
}

// ---------- multicam ----------
/**
 * Make a multicam clip from video assets, lined up by their sound, at the playhead. Waits for waveforms that are
 * still being made. Warns when an angle couldn't be lined up with confidence.
 */
export async function createMulticam(assetIds: string[]) {
  const assets = assetIds.map((id) => P().assets.find((a) => a.id === id)).filter((a): a is MediaAsset => !!a && a.kind === 'video');
  if (assets.length < 2) return S().toast(t('Pick at least two videos filmed at the same time'));
  const silent = assets.filter((a) => !a.hasAudio);
  if (silent.length) return S().toast(t('“{name}” has no sound, so it can’t be lined up by sound', { name: silent[0].name }), 'error');
  // waveforms are made at import; wait for any still coming
  for (let i = 0; i < 120 && assets.some((a) => !P().assets.find((x) => x.id === a.id)?.waveformPath); i++) await new Promise((r) => setTimeout(r, 500));
  const fresh = assets.map((a) => P().assets.find((x) => x.id === a.id)!);
  if (fresh.some((a) => !a.waveformPath)) return S().toast(t('Still reading the sound of these clips. Try again in a moment.'));
  const peaks = await Promise.all(fresh.map((a) => loadPeaks(a.waveformPath!)));
  const { startMs, confidence } = syncAngles(peaks);
  let id = '';
  S().commit((p) => {
    const r = makeMulticam(p, fresh, startMs, S().playheadMs, tk('Multicam'));
    id = r.clipId;
    return r.project;
  });
  S().select([id]);
  const unsure = fresh.filter((_, k) => k > 0 && confidence[k] < 0.15);
  S().toast(unsure.length ? t('Lined up, but “{name}” may be off: check it, and move its clip inside the multicam if needed.', { name: unsure[0].name }) : t('Multicam ready: press 1–{n} to switch angle at the playhead', { n: Math.min(9, fresh.length) }), unsure.length ? 'info' : 'success');
}

/** Switch the multicam angle at the playhead (keys 1–9). One undo step. */
export function multicamSwitch(angle: number): boolean {
  const s = S();
  const c = multicamAt(P(), s.playheadMs);
  if (!c) return false;
  const tl = (P().timelines ?? []).find((x) => x.id === c.compound!.timelineId);
  if (!tl?.angles || angle >= tl.angles.length) return true;
  s.commit((p) => switchAngle(p, s.playheadMs, angle).project, undefined, `multicam:${Math.round(s.playheadMs)}`);
  return true;
}

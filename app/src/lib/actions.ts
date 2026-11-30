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

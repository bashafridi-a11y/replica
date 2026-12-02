import { create } from 'zustand';
import { projectDuration } from '../../shared/timeline';
import type { KeymapId } from '../../shared/keymap';
import type { Clip, MediaAsset, Project } from '../../shared/types';

const HISTORY = 200;

export interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'error' | 'success';
}

interface State {
  project: Project | null;
  past: Project[];
  future: Project[];
  gestureBase: Project | null;
  selection: string[];
  playheadMs: number;
  playing: boolean;
  pxPerSec: number;
  snapping: boolean;
  /** timeline tool: select/move, or a pro trim tool */
  tool: 'select' | 'roll' | 'slip' | 'slide';
  keymap: KeymapId;
  /** recording a voice-over: the preview plays silently */
  recording: boolean;
  /** the source viewer: a media file with its marked in and out (ms) */
  source: { assetId: string; inMs?: number; outMs?: number; atMs: number } | null;
  fitTick: number; // bumped to ask the timeline to fit the project in view
  clipboard: Clip[];
  dirty: number; // bumps on every project change, drives autosave
  toasts: Toast[];
  picking: ((hex: string) => void) | null; // eyedropper on the preview
  trackPick: string | null; // object tracking: the clip whose object is being boxed on the preview
  multicamPick: string[] | null; // the Create multicam dialog, with the assets ticked
  setMulticamPick(ids: string[] | null): void;
  setTrackPick(id: string | null): void;
  previewQuality: 'full' | 'half' | 'quarter';
  setPreviewQuality(q: 'full' | 'half' | 'quarter'): void;
  setPicking(cb: ((hex: string) => void) | null): void;

  open(p: Project): void;
  close(): void;
  /** `coalesce`: consecutive commits with the same key within 1.5s form one undo step (typing, number fields). */
  commit(fn: (p: Project) => Project, select?: string[], coalesce?: string): void;
  begin(): void;
  live(fn: (base: Project) => Project): void;
  end(): void;
  undo(): void;
  redo(): void;
  patchAsset(a: MediaAsset): void;
  setAssetsOffline(ids: string[]): void;
  select(ids: string[], additive?: boolean): void;
  setPlayhead(ms: number): void;
  setPlaying(v: boolean): void;
  setZoom(pxPerSec: number): void;
  toggleSnapping(): void;
  setTool(t: 'select' | 'roll' | 'slip' | 'slide'): void;
  setKeymap(k: KeymapId): void;
  setRecording(v: boolean): void;
  setSource(s: { assetId: string; inMs?: number; outMs?: number; atMs: number } | null): void;
  requestFit(): void;
  setClipboard(c: Clip[]): void;
  toast(text: string, kind?: Toast['kind']): void;
}

/** Assets are not part of undo: restoring a snapshot keeps the newest media state (filmstrips, proxies). */
function withAssets(snapshot: Project, current: Project): Project {
  const byId = new Map(current.assets.map((a) => [a.id, a]));
  const merged = snapshot.assets.map((a) => byId.get(a.id) ?? a);
  for (const a of current.assets) if (!merged.some((m) => m.id === a.id)) merged.push(a);
  return { ...snapshot, assets: merged };
}

let toastId = 0;
const earlyAssets = new Map<string, MediaAsset>();
let lastCoalesce = { key: '', t: 0 };

export const useStore = create<State>((set, get) => ({
  project: null,
  past: [],
  future: [],
  gestureBase: null,
  selection: [],
  playheadMs: 0,
  playing: false,
  pxPerSec: 60,
  snapping: true,
  tool: 'select',
  keymap: 'keepframe',
  recording: false,
  source: null,
  fitTick: 0,
  clipboard: [],
  dirty: 0,
  toasts: [],
  picking: null,
  trackPick: null,
  multicamPick: null,
  setMulticamPick: (ids) => set({ multicamPick: ids }),
  setTrackPick: (id) => set({ trackPick: id }),
  previewQuality: 'full',
  setPreviewQuality: (q) => set({ previewQuality: q }),
  setPicking: (cb) => set({ picking: cb }),

  open: (p) => set({ project: p, past: [], future: [], selection: [], playheadMs: 0, playing: false, gestureBase: null }),
  close: () => set({ project: null, past: [], future: [], selection: [], playing: false }),

  commit: (fn, select, coalesce) => {
    const { project, past, dirty } = get();
    if (!project) return;
    const next = fn(project);
    if (next === project) return;
    const now = Date.now();
    const merge = !!coalesce && lastCoalesce.key === coalesce && now - lastCoalesce.t < 1500 && past.length > 0;
    lastCoalesce = { key: coalesce ?? '', t: now };
    set({
      project: next,
      past: merge ? past : [...past.slice(-HISTORY + 1), project],
      future: [],
      dirty: dirty + 1,
      ...(select ? { selection: select } : {}),
    });
    get().setPlayhead(get().playheadMs); // clamp to new duration
    if (earlyAssets.size) for (const [id, a] of [...earlyAssets]) if (next.assets.some((x) => x.id === id)) {
      earlyAssets.delete(id);
      get().patchAsset(a);
    }
  },

  begin: () => {
    lastCoalesce = { key: '', t: 0 };
    set({ gestureBase: get().project });
  },
  live: (fn) => {
    const base = get().gestureBase;
    if (!base) return;
    set({ project: fn(base) });
  },
  end: () => {
    const { gestureBase, project, past, dirty } = get();
    if (!gestureBase) return;
    if (project !== gestureBase) set({ past: [...past.slice(-HISTORY + 1), gestureBase], future: [], dirty: dirty + 1 });
    set({ gestureBase: null });
  },

  undo: () => {
    lastCoalesce = { key: '', t: 0 };
    const { past, future, project, dirty } = get();
    if (!past.length || !project) return;
    const prev = withAssets(past[past.length - 1], project);
    set({ project: prev, past: past.slice(0, -1), future: [project, ...future], dirty: dirty + 1, selection: get().selection.filter((id) => exists(prev, id)) });
  },
  redo: () => {
    const { past, future, project, dirty } = get();
    if (!future.length || !project) return;
    const next = withAssets(future[0], project);
    set({ project: next, past: [...past, project], future: future.slice(1), dirty: dirty + 1 });
  },

  patchAsset: (a) => {
    const { project, dirty } = get();
    if (!project) return;
    if (!project.assets.some((x) => x.id === a.id)) {
      // update for an asset the renderer hasn't added yet (import still returning): apply it later
      earlyAssets.set(a.id, a);
      return;
    }
    // beats and the library (bin, keywords, rating, speech index) live in the renderer: keep them when main sends a newer asset
    const keep = (x: MediaAsset) => Object.fromEntries((['beats', 'bin', 'keywords', 'rating', 'speech'] as const).filter((k) => x[k] !== undefined && a[k] === undefined).map((k) => [k, x[k]]));
    set({ project: { ...project, assets: project.assets.map((x) => (x.id === a.id ? { ...a, ...keep(x) } : x)) }, dirty: dirty + 1 });
  },
  setAssetsOffline: (ids) => {
    const { project, dirty } = get();
    if (!project || !ids.length) return;
    const s = new Set(ids);
    set({ project: { ...project, assets: project.assets.map((a) => (s.has(a.id) ? { ...a, status: 'offline' } : a)) }, dirty: dirty + 1 });
  },

  select: (ids, additive) => {
    if (!additive) return set({ selection: ids });
    const cur = new Set(get().selection);
    for (const id of ids) (cur.has(id) ? cur.delete(id) : cur.add(id));
    set({ selection: [...cur] });
  },
  setPlayhead: (ms) => {
    const p = get().project;
    const max = p ? projectDuration(p) : 0;
    set({ playheadMs: Math.max(0, Math.min(ms, max)) });
  },
  setPlaying: (v) => set({ playing: v }),
  setZoom: (pxPerSec) => set({ pxPerSec: Math.max(4, Math.min(800, pxPerSec)) }),
  toggleSnapping: () => set({ snapping: !get().snapping }),
  setTool: (tool) => set({ tool }),
  setKeymap: (keymap) => set({ keymap }),
  setRecording: (recording) => set({ recording }),
  setSource: (source) => set({ source }),
  requestFit: () => set({ fitTick: get().fitTick + 1 }),
  setClipboard: (c) => set({ clipboard: c }),
  toast: (text, kind = 'info') => {
    const id = ++toastId;
    set({ toasts: [...get().toasts, { id, text, kind }] });
    setTimeout(() => set({ toasts: get().toasts.filter((t) => t.id !== id) }), kind === 'error' ? 6000 : 3000);
  },
}));

function exists(p: Project, clipId: string) {
  return p.tracks.some((t) => t.clips.some((c) => c.id === clipId));
}

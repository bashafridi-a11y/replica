import { create } from 'zustand';
import { projectDuration } from '@core/timeline';
import type { Project } from '@core/types';

interface State {
  project: Project | null;
  past: Project[];
  future: Project[];
  gestureBase: Project | null;
  selection: string | null;
  playheadMs: number;
  playing: boolean;
  pxPerSec: number;
  dirty: number;
  toast: string | null;
  open(p: Project): void;
  close(): void;
  commit(fn: (p: Project) => Project, select?: string | null): void;
  begin(): void;
  live(fn: (base: Project) => Project): void;
  end(): void;
  undo(): void;
  redo(): void;
  select(id: string | null): void;
  setPlayhead(ms: number): void;
  setPlaying(v: boolean): void;
  zoom(f: number): void;
  say(msg: string): void;
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;

export const useStore = create<State>((set, get) => ({
  project: null,
  past: [],
  future: [],
  gestureBase: null,
  selection: null,
  playheadMs: 0,
  playing: false,
  pxPerSec: 60,
  dirty: 0,
  toast: null,
  open: (p) => set({ project: p, past: [], future: [], selection: null, playheadMs: 0, playing: false }),
  close: () => set({ project: null, playing: false, selection: null }),
  commit: (fn, select) => {
    const { project, past, dirty } = get();
    if (!project) return;
    const next = fn(project);
    if (next === project) return;
    set({ project: next, past: [...past.slice(-99), project], future: [], dirty: dirty + 1, ...(select !== undefined ? { selection: select } : {}) });
    get().setPlayhead(get().playheadMs);
  },
  begin: () => set({ gestureBase: get().project }),
  live: (fn) => {
    const b = get().gestureBase;
    if (b) set({ project: fn(b) });
  },
  end: () => {
    const { gestureBase, project, past, dirty } = get();
    if (gestureBase && project !== gestureBase) set({ past: [...past.slice(-99), gestureBase], future: [], dirty: dirty + 1 });
    set({ gestureBase: null });
  },
  undo: () => {
    const { past, future, project, dirty } = get();
    if (!past.length || !project) return;
    set({ project: past[past.length - 1], past: past.slice(0, -1), future: [project, ...future], dirty: dirty + 1, selection: null });
  },
  redo: () => {
    const { past, future, project, dirty } = get();
    if (!future.length || !project) return;
    set({ project: future[0], past: [...past, project], future: future.slice(1), dirty: dirty + 1 });
  },
  select: (id) => set({ selection: id }),
  setPlayhead: (ms) => {
    const p = get().project;
    set({ playheadMs: Math.max(0, Math.min(ms, p ? projectDuration(p) : 0)) });
  },
  setPlaying: (v) => set({ playing: v }),
  zoom: (f) => set({ pxPerSec: Math.max(8, Math.min(400, get().pxPerSec * f)) }),
  say: (msg) => {
    clearTimeout(toastTimer);
    set({ toast: msg });
    toastTimer = setTimeout(() => set({ toast: null }), 2600);
  },
}));

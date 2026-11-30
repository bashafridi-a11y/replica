// Preview compositor. Draws the project at time t onto a canvas using pooled media elements.
// Geometry comes from shared/layout so preview and export agree.

import { gainAt, placeMedia } from '../../shared/layout';
import { assetOf, clipEnd } from '../../shared/timeline';
import type { Clip, MediaAsset, Project, Track } from '../../shared/types';
import { previewSrc } from './api';
import { drawText } from './text';

const PRELOAD_MS = 2000;
const DRIFT_S = 0.12;

interface Slot {
  el: HTMLVideoElement | HTMLImageElement | HTMLAudioElement;
  src: string;
  gain?: GainNode;
  pendingSeek?: number;
}

export class Engine {
  private slots = new Map<string, Slot>(); // key: clipId + usage
  private ctx: CanvasRenderingContext2D;
  private audio: AudioContext | null = null;
  private needsDraw = true;
  private last = { project: null as Project | null, t: -1, w: 0, h: 0 };

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
  }

  invalidate() {
    this.needsDraw = true;
  }

  private audioCtx() {
    if (!this.audio) this.audio = new AudioContext({ latencyHint: 'interactive' });
    if (this.audio.state === 'suspended') void this.audio.resume();
    return this.audio;
  }

  private slot(key: string, a: MediaAsset, kind: 'video' | 'image' | 'audio'): Slot {
    const src = previewSrc(a);
    let s = this.slots.get(key);
    if (s && s.src !== src) {
      this.drop(key);
      s = undefined;
    }
    if (s) return s;
    let el: Slot['el'];
    if (kind === 'image') {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => this.invalidate();
      img.src = src;
      el = img;
    } else {
      const m = kind === 'video' ? document.createElement('video') : document.createElement('audio');
      m.crossOrigin = 'anonymous';
      m.preload = 'auto';
      if (m instanceof HTMLVideoElement) m.playsInline = true;
      m.src = src;
      m.addEventListener('seeked', () => {
        const slot = this.slots.get(key);
        if (slot?.pendingSeek !== undefined) {
          const t = slot.pendingSeek;
          slot.pendingSeek = undefined;
          if (Math.abs(m.currentTime - t) > 0.01) m.currentTime = t;
        }
        this.invalidate();
      });
      m.addEventListener('loadeddata', () => this.invalidate());
      el = m;
    }
    s = { el, src };
    this.slots.set(key, s);
    return s;
  }

  private ensureGain(s: Slot): GainNode | undefined {
    if (s.gain || s.el instanceof HTMLImageElement) return s.gain;
    const ac = this.audioCtx();
    const node = ac.createMediaElementSource(s.el);
    s.gain = ac.createGain();
    node.connect(s.gain).connect(ac.destination);
    return s.gain;
  }

  private drop(key: string) {
    const s = this.slots.get(key);
    if (!s) return;
    if (!(s.el instanceof HTMLImageElement)) {
      s.el.pause();
      s.el.removeAttribute('src');
      s.el.load();
    }
    s.gain?.disconnect();
    this.slots.delete(key);
  }

  private seek(s: Slot, t: number) {
    const m = s.el as HTMLMediaElement;
    if (m.seeking) s.pendingSeek = t;
    else m.currentTime = t;
  }

  /** Sync one media element to timeline time `t`. */
  private sync(s: Slot, clip: Clip, t: number, playing: boolean, fps: number, gain: number) {
    const m = s.el as HTMLMediaElement;
    const inside = t >= clip.startMs && t < clipEnd(clip);
    const local = Math.max(0, (Math.min(Math.max(t, clip.startMs), clipEnd(clip)) - clip.startMs + clip.inMs) / 1000);
    if (s.gain) s.gain.gain.value = gain;
    if (playing && inside) {
      if (m.paused) {
        this.ensureGain(s);
        if (s.gain) s.gain.gain.value = gain;
        m.currentTime = local;
        void m.play().catch(() => {});
      } else if (Math.abs(m.currentTime - local) > DRIFT_S) this.seek(s, local);
    } else {
      if (!m.paused) m.pause();
      if (Math.abs(m.currentTime - local) > 0.5 / fps && Math.abs((s.pendingSeek ?? -1) - local) > 0.001) this.seek(s, local);
    }
  }

  /** Called every animation frame. */
  frame(p: Project, t: number, playing: boolean) {
    const { canvas } = p;
    const want = new Set<string>();
    const visuals: { track: Track; clip: Clip; slot?: Slot; asset?: MediaAsset }[] = [];

    for (const track of p.tracks) {
      for (const clip of track.clips) {
        const near = t >= clip.startMs - PRELOAD_MS && t < clipEnd(clip);
        const inside = t >= clip.startMs && t < clipEnd(clip);
        if (clip.kind === 'text') {
          if (inside && !track.hidden && track.kind !== 'audio') visuals.push({ track, clip });
          continue;
        }
        if (!near) continue;
        const a = assetOf(p, clip);
        if (!a || a.status === 'offline') continue;
        const audioUse = track.kind === 'audio' || clip.audioOnly || a.kind === 'audio';
        if (a.kind === 'image') {
          const key = `${clip.id}:img`;
          want.add(key);
          const s = this.slot(key, a, 'image');
          if (inside && !track.hidden) visuals.push({ track, clip, slot: s, asset: a });
          continue;
        }
        if (audioUse) {
          if (!a.hasAudio) continue;
          const key = `${clip.id}:aud`;
          want.add(key);
          const s = this.slot(key, a, 'audio');
          const g = track.muted ? 0 : gainAt(clip, t - clip.startMs);
          this.sync(s, clip, t, playing, canvas.fps, g);
          continue;
        }
        const key = `${clip.id}:vid`;
        want.add(key);
        const s = this.slot(key, a, 'video');
        const g = track.muted || !a.hasAudio ? 0 : gainAt(clip, t - clip.startMs);
        this.sync(s, clip, t, playing, canvas.fps, g);
        if (inside && !track.hidden) visuals.push({ track, clip, slot: s, asset: a });
      }
    }
    for (const key of [...this.slots.keys()]) if (!want.has(key)) this.drop(key);

    // draw only when something changed, or continuously while playing
    const dw = this.canvas.width;
    const dh = this.canvas.height;
    if (!playing && !this.needsDraw && this.last.project === p && this.last.t === t && this.last.w === dw && this.last.h === dh) return;
    this.needsDraw = false;
    this.last = { project: p, t, w: dw, h: dh };

    const ctx = this.ctx;
    const k = dw / canvas.width;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = canvas.background;
    ctx.fillRect(0, 0, dw, dh);
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.imageSmoothingQuality = 'high';
    for (const v of visuals) {
      if (v.clip.kind === 'text') {
        drawText(ctx, v.clip, canvas);
        continue;
      }
      const a = v.asset!;
      const el = v.slot!.el;
      let ew: number, eh: number;
      if (el instanceof HTMLImageElement) {
        if (!el.complete || !el.naturalWidth) continue;
        ew = el.naturalWidth;
        eh = el.naturalHeight;
      } else {
        const vid = el as HTMLVideoElement;
        if (vid.readyState < 2) continue;
        ew = vid.videoWidth;
        eh = vid.videoHeight;
      }
      const srcW = a.width || ew;
      const srcH = a.height || eh;
      const pl = placeMedia(canvas, srcW, srcH, v.clip);
      const fx = ew / srcW; // proxies are smaller than the source
      const fy = eh / srcH;
      ctx.save();
      ctx.globalAlpha = v.clip.opacity;
      ctx.translate(pl.cx, pl.cy);
      ctx.rotate((pl.rotation * Math.PI) / 180);
      ctx.scale(pl.flipH ? -1 : 1, pl.flipV ? -1 : 1);
      ctx.drawImage(el as HTMLVideoElement | HTMLImageElement, pl.sx * fx, pl.sy * fy, pl.sw * fx, pl.sh * fy, -pl.w / 2, -pl.h / 2, pl.w, pl.h);
      ctx.restore();
    }
  }

  pauseAll() {
    for (const s of this.slots.values()) if (!(s.el instanceof HTMLImageElement)) s.el.pause();
  }

  dispose() {
    for (const key of [...this.slots.keys()]) this.drop(key);
    void this.audio?.close();
  }
}

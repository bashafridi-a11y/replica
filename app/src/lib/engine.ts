// Preview engine: keeps pooled media elements in sync with the playhead and asks the
// WebGL compositor to draw describeFrame(project, t). Picture and sound are separate
// elements so speed, pitch, reverse and denoise variants all work the same way.

import { useStore } from './store';
import { expandCompounds } from '../../shared/compound';
import { propAt, speedAt, avgSpeed } from '../../shared/anim';
import { getTrack } from './landmarks';
import { audioSource, describeFrame, frameLayers, hasSound, LayerDesc, sourceKey } from '../../shared/frame';
import { gainAt } from '../../shared/layout';
import { assetOf, clipEnd } from '../../shared/timeline';
import type { MediaAsset, Project } from '../../shared/types';
import { mediaUrl } from './api';
import { Compositor, matteKey, MediaSource } from './gl/compositor';

const PRELOAD_MS = 2000;
const clampRate = (r: number) => Math.min(16, Math.max(0.0625, r));

/** Preview plays the proxy of an original file when there is one; variants are already H.264. */
const previewFile = (a: MediaAsset, file: string) => mediaUrl(file === a.path ? (a.proxyPath ?? a.path) : file);

interface MediaSlot {
  el: HTMLVideoElement | HTMLImageElement;
  url: string;
  pendingSeek?: number;
}
interface AudioSlot {
  el: HTMLAudioElement;
  url: string;
  gain?: GainNode;
  pendingSeek?: number;
}

export class Engine {
  readonly gl: Compositor;
  private video = new Map<string, MediaSlot>();
  private audio = new Map<string, AudioSlot>();
  private ac: AudioContext | null = null;
  private needsDraw = true;
  private last = { project: null as Project | null, t: -1, w: 0, h: 0 };

  constructor(canvas: HTMLCanvasElement) {
    this.gl = new Compositor(canvas);
    this.gl.onLutLoaded = () => this.invalidate();
  }

  invalidate() {
    this.needsDraw = true;
  }

  setSize(w: number, h: number, canvasW: number) {
    this.gl.setSize(w, h, canvasW);
    this.invalidate();
  }

  private audioCtx() {
    this.ac ??= new AudioContext({ latencyHint: 'interactive' });
    if (this.ac.state === 'suspended') void this.ac.resume();
    return this.ac;
  }

  private seek(slot: { el: HTMLMediaElement; pendingSeek?: number }, t: number) {
    if (slot.el.seeking) slot.pendingSeek = t;
    else slot.el.currentTime = t;
  }

  private mediaSlot(key: string, url: string, image: boolean): MediaSlot {
    let s = this.video.get(key);
    if (s && s.url === url) return s;
    if (s) this.dropVideo(key);
    let el: HTMLVideoElement | HTMLImageElement;
    if (image) {
      el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => this.invalidate();
      el.src = url;
    } else {
      const v = document.createElement('video');
      v.crossOrigin = 'anonymous';
      v.muted = true;
      v.preload = 'auto';
      v.playsInline = true;
      v.src = url;
      v.addEventListener('loadeddata', () => this.invalidate());
      v.addEventListener('seeked', () => {
        const slot = this.video.get(key);
        if (slot?.pendingSeek !== undefined) {
          const t = slot.pendingSeek;
          slot.pendingSeek = undefined;
          if (Math.abs(v.currentTime - t) > 0.01) v.currentTime = t;
        }
        this.invalidate();
      });
      el = v;
    }
    s = { el, url };
    this.video.set(key, s);
    return s;
  }

  private dropVideo(key: string) {
    const s = this.video.get(key);
    if (!s) return;
    if (s.el instanceof HTMLVideoElement) {
      s.el.pause();
      s.el.removeAttribute('src');
      s.el.load();
    }
    this.video.delete(key);
  }

  private audioSlot(key: string, url: string): AudioSlot {
    let s = this.audio.get(key);
    if (s && s.url === url) return s;
    if (s) this.dropAudio(key);
    const el = document.createElement('audio');
    el.crossOrigin = 'anonymous';
    el.preload = 'auto';
    el.src = url;
    el.addEventListener('seeked', () => {
      const slot = this.audio.get(key);
      if (slot?.pendingSeek !== undefined) {
        const t = slot.pendingSeek;
        slot.pendingSeek = undefined;
        el.currentTime = t;
      }
    });
    s = { el, url };
    this.audio.set(key, s);
    return s;
  }

  private dropAudio(key: string) {
    const s = this.audio.get(key);
    if (!s) return;
    s.el.pause();
    s.el.removeAttribute('src');
    s.el.load();
    s.gain?.disconnect();
    this.audio.delete(key);
  }

  /** Sync a video element to a layer. */
  private syncVideo(s: MediaSlot, l: LayerDesc, rate: number, playing: boolean, fps: number) {
    const v = s.el as HTMLVideoElement;
    const target = (l.sourceMs ?? 0) / 1000;
    if (playing) {
      const r = clampRate(rate);
      if (Math.abs(v.playbackRate - r) > 0.01) v.playbackRate = r;
      if (v.paused) {
        v.currentTime = target;
        void v.play().catch(() => {});
      } else if (Math.abs(v.currentTime - target) > 0.15 * Math.max(1, rate)) this.seek(s as { el: HTMLMediaElement }, target);
    } else {
      if (!v.paused) v.pause();
      if (Math.abs(v.currentTime - target) > 0.5 / fps && Math.abs((s.pendingSeek ?? -1) - target) > 0.001) this.seek(s as { el: HTMLMediaElement; pendingSeek?: number }, target);
    }
  }

  frame(project: Project, t: number, playing: boolean) {
    const p = expandCompounds(project); // compound clips play the clips inside them
    const fps = p.canvas.fps;
    const desc = describeFrame(p, t);
    const active = frameLayers(desc);
    const wantVideo = new Set<string>();
    const sources = new Map<string, MediaSource | null>();
    const mattes = new Map<string, MediaSource | null>();
    const clipsById = new Map(p.tracks.flatMap((tr) => tr.clips.map((c) => [c.id, c] as const)));

    const handle = (l: LayerDesc, isActive: boolean) => {
      if (l.kind !== 'media' || !l.file) return;
      const a = p.assets.find((x) => x.id === l.assetId);
      const c = clipsById.get(l.clipId);
      if (!a || !c) return;
      const key = sourceKey(l);
      wantVideo.add(key);
      const s = this.mediaSlot(key, previewFile(a, l.file), a.kind === 'image');
      if (a.kind !== 'image') this.syncVideo(s, l, speedAt(c, l.localMs), playing && isActive, fps);
      if (isActive) {
        const v = s.el as HTMLVideoElement;
        const ready = s.el instanceof HTMLImageElement ? s.el.complete && s.el.naturalWidth > 0 : v.readyState >= 2;
        sources.set(key, ready ? s.el : null);
        const settled = s.el instanceof HTMLImageElement ? ready : ready && !v.seeking && s.pendingSeek === undefined;
        if (!settled) complete = false;
      }
      if (l.matte) {
        // background removal: the matte video plays in lockstep with the picture
        const mk = matteKey(l);
        wantVideo.add(mk);
        const ms = this.mediaSlot(mk, mediaUrl(l.matte.file), false);
        this.syncVideo(ms, { ...l, sourceMs: l.matte.ms }, speedAt(c, l.localMs), playing && isActive, fps);
        if (isActive) {
          const mv = ms.el as HTMLVideoElement;
          const ready = mv.readyState >= 2;
          mattes.set(mk, ready ? mv : null);
          if (!ready || mv.seeking || ms.pendingSeek !== undefined) complete = false;
        }
      }
    };
    let complete = true;
    for (const l of active) handle(l, true);
    // warm up clips that start soon
    for (const ahead of [700, PRELOAD_MS]) for (const l of frameLayers(describeFrame(p, t + ahead))) if (!wantVideo.has(sourceKey(l))) handle({ ...l }, false);
    for (const key of [...this.video.keys()]) if (!wantVideo.has(key)) this.dropVideo(key);

    // sound
    const wantAudio = new Set<string>();
    for (const track of p.tracks) {
      if (track.kind === 'text' || track.kind === 'effect') continue;
      for (const c of track.clips) {
        if (c.kind !== 'media' || t < c.startMs - PRELOAD_MS || t >= clipEnd(c)) continue;
        const a = assetOf(p, c);
        if (!a || a.status === 'offline' || !hasSound(track, c, a)) continue;
        const src = audioSource(a, c);
        const key = `${c.id}|${src.file}`;
        wantAudio.add(key);
        const s = this.audioSlot(key, previewFile(a, src.file));
        const inside = t >= c.startMs;
        const local = Math.max(0, t - c.startMs);
        const r = avgSpeed(c.speed);
        const target = (src.inMs + local * r) / 1000;
        // while recording a voice-over the preview is silent, so it doesn't leak into the microphone
        const gain = inside && !useStore.getState().recording ? Math.max(0, propAt(c, 'volume', local)) * gainAt({ ...c, volume: 1 }, local) : 0;
        if (s.gain) s.gain.gain.value = gain;
        const el = s.el;
        if (playing && inside) {
          if (!s.gain) {
            const ac = this.audioCtx();
            s.gain = ac.createGain();
            ac.createMediaElementSource(el).connect(s.gain).connect(ac.destination);
            s.gain.gain.value = gain;
          }
          el.preservesPitch = c.speed?.keepPitch !== false;
          const pr = clampRate(r);
          if (Math.abs(el.playbackRate - pr) > 0.01) el.playbackRate = pr;
          if (el.paused) {
            el.currentTime = target;
            void el.play().catch(() => {});
          } else if (Math.abs(el.currentTime - target) > 0.15 * Math.max(1, r)) this.seek(s, target);
        } else {
          if (!el.paused) el.pause();
          if (Math.abs(el.currentTime - target) > 0.05 && Math.abs((s.pendingSeek ?? -1) - target) > 0.001) this.seek(s, target);
        }
      }
    }
    for (const key of [...this.audio.keys()]) if (!wantAudio.has(key)) this.dropAudio(key);

    // draw when something changed, or continuously while playing
    const size = { w: this.gl.canvas.width, h: this.gl.canvas.height };
    if (!complete) this.needsDraw = true; // keep drawing until every layer is ready
    if (!playing && !this.needsDraw && this.last.project === p && this.last.t === t && this.last.w === size.w && this.last.h === size.h) return;
    this.needsDraw = false;
    this.last = { project: p, t, ...size };
    this.gl.render(desc, p, { media: (l) => sources.get(sourceKey(l)) ?? null, matte: (l) => mattes.get(matteKey(l)) ?? null, track: (f) => getTrack(f, () => this.invalidate()) });
    if (this.gl.pendingText) this.needsDraw = true;
    this.complete = complete && !playing && !this.gl.pendingText;
  }

  /** True when the last drawn frame had every layer decoded at the right time (tests, thumbnails). */
  complete = false;

  pauseAll() {
    for (const s of this.video.values()) if (s.el instanceof HTMLVideoElement) s.el.pause();
    for (const s of this.audio.values()) s.el.pause();
  }

  dispose() {
    for (const k of [...this.video.keys()]) this.dropVideo(k);
    for (const k of [...this.audio.keys()]) this.dropAudio(k);
    void this.ac?.close();
    this.gl.dispose();
  }
}

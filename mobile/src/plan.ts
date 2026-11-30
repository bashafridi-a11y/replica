// The render plan: a flat description of a project that the native exporters (Swift/AVFoundation,
// Kotlin/Media3) turn into an MP4. Pure: no React Native imports, unit-tested.
import { avgSpeed, propAt } from '@core/anim';
import { exportSize } from '@core/layout';
import { assetOf, mainTrack, projectDuration } from '@core/timeline';
import type { Clip, Project } from '@core/types';

export interface PlanVideo {
  uri: string;
  kind: 'video' | 'image';
  startMs: number; // on the timeline
  durationMs: number; // on the timeline
  inMs: number; // in the source
  speed: number;
  srcW: number;
  srcH: number;
  // placement in output pixels: the clip is fitted to the frame, then scaled and moved
  scale: number;
  x: number;
  y: number;
  rotation: number;
  opacity: number;
}
export interface PlanOverlay {
  clipId: string; // the app rasterises this text clip to a full-frame PNG before export
  startMs: number;
  durationMs: number;
}
export interface PlanAudio {
  uri: string;
  startMs: number;
  inMs: number;
  durationMs: number;
  speed: number;
  volume: number;
  fadeInMs: number;
  fadeOutMs: number;
}
export interface RenderPlan {
  width: number;
  height: number;
  fps: number;
  durationMs: number;
  background: string;
  video: PlanVideo[];
  overlays: PlanOverlay[];
  audio: PlanAudio[];
}

/**
 * Features the phone exporters support. The mobile editor only offers these, so nothing in the
 * preview is lost on export. Projects made on desktop with more (keyframes, effects…) are flagged.
 */
export function unsupportedOnMobile(p: Project): string[] {
  const out = new Set<string>();
  for (const t of p.tracks) {
    if (t.kind === 'effect' && t.clips.length) out.add('effects');
    if (t.kind === 'video' && t.clips.length) out.add('overlay tracks');
    for (const c of t.clips) {
      if (c.keyframes && Object.keys(c.keyframes).length) out.add('keyframes');
      if (c.transition) out.add('transitions');
      if (c.speed?.curve) out.add('speed curves');
      if (c.mask || c.chroma || c.removeBg) out.add('masks and cut-outs');
      if (c.color || c.filter || c.lut) out.add('colour grading');
      if (c.anim) out.add('animations');
      if (c.reversed || c.stabilize) out.add('reverse and stabilise');
      if (c.blend && c.blend !== 'normal') out.add('blend modes');
    }
  }
  return [...out];
}

export function buildPlan(p: Project, shortSide: number): RenderPlan {
  const { w, h } = exportSize(p.canvas, shortSide);
  const k = w / p.canvas.width;
  const video: PlanVideo[] = [];
  for (const c of mainTrack(p).clips) {
    const a = assetOf(p, c);
    if (!a || a.status === 'offline' || !a.hasVideo) continue;
    video.push({
      uri: a.path,
      kind: a.kind === 'image' ? 'image' : 'video',
      startMs: c.startMs,
      durationMs: c.durationMs,
      inMs: c.inMs,
      speed: a.kind === 'image' ? 1 : avgSpeed(c.speed),
      srcW: a.width,
      srcH: a.height,
      scale: propAt(c, 'scale', 0),
      x: propAt(c, 'x', 0) * k,
      y: propAt(c, 'y', 0) * k,
      rotation: propAt(c, 'rotation', 0),
      opacity: propAt(c, 'opacity', 0),
    });
  }
  const overlays: PlanOverlay[] = [];
  for (const t of p.tracks)
    if (t.kind === 'text' && !t.hidden) for (const c of t.clips) if (c.text?.content.trim()) overlays.push({ clipId: c.id, startMs: c.startMs, durationMs: c.durationMs });
  const audio: PlanAudio[] = [];
  const add = (c: Clip) => {
    const a = assetOf(p, c);
    if (!a || !a.hasAudio || a.status === 'offline' || c.volume <= 0) return;
    audio.push({ uri: a.path, startMs: c.startMs, inMs: c.inMs, durationMs: c.durationMs, speed: avgSpeed(c.speed), volume: c.volume, fadeInMs: c.fadeInMs, fadeOutMs: c.fadeOutMs });
  };
  // clip sound first, then music tracks: a stable order makes plans easy to compare and debug
  for (const kind of ['main', 'audio'] as const) for (const t of p.tracks) if (t.kind === kind && !t.muted) t.clips.forEach(add);
  return { width: w, height: h, fps: p.canvas.fps, durationMs: projectDuration(p), background: p.canvas.background, video, overlays, audio };
}

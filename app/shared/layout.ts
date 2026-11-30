// Geometry shared by the preview compositor and the export graph.
// If preview and export disagree, it is a bug here, not in either renderer.

import { Canvas, Clip } from './types';

export interface Placement {
  /** source crop rectangle in source pixels */
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  /** drawn size on the canvas before rotation, canvas px (integers) */
  w: number;
  h: number;
  /** centre on the canvas */
  cx: number;
  cy: number;
  rotation: number; // degrees
  flipH: boolean;
  flipV: boolean;
}

export function placeMedia(canvas: Canvas, srcW: number, srcH: number, clip: Clip): Placement {
  const { l, t, r, b } = clip.crop;
  const sx = Math.round(srcW * l);
  const sy = Math.round(srcH * t);
  const sw = Math.max(2, Math.round(srcW * (1 - l - r)));
  const sh = Math.max(2, Math.round(srcH * (1 - t - b)));
  const fit = Math.min(canvas.width / sw, canvas.height / sh);
  const k = fit * clip.transform.scale;
  return {
    sx,
    sy,
    sw,
    sh,
    w: Math.max(2, Math.round(sw * k)),
    h: Math.max(2, Math.round(sh * k)),
    cx: canvas.width / 2 + clip.transform.x,
    cy: canvas.height / 2 + clip.transform.y,
    rotation: clip.transform.rotation,
    flipH: clip.transform.flipH,
    flipV: clip.transform.flipV,
  };
}

/** Axis-aligned bounds of the rotated rect (what ffmpeg's rotate=…:ow=rotw:oh=roth produces). */
export function rotatedBounds(w: number, h: number, deg: number): { w: number; h: number } {
  const a = (deg * Math.PI) / 180;
  const c = Math.abs(Math.cos(a));
  const s = Math.abs(Math.sin(a));
  return { w: Math.ceil(w * c + h * s), h: Math.ceil(w * s + h * c) };
}

/** Output size for an export: the shorter side becomes `shortSide`; both even. */
export function exportSize(canvas: Canvas, shortSide: number): { w: number; h: number } {
  const k = shortSide / Math.min(canvas.width, canvas.height);
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  return { w: even(canvas.width * k), h: even(canvas.height * k) };
}

/** Gain at time `localMs` into a clip, including fades. */
export function gainAt(clip: Clip, localMs: number): number {
  let g = clip.volume;
  if (clip.fadeInMs > 0 && localMs < clip.fadeInMs) g *= Math.max(0, localMs / clip.fadeInMs);
  const tail = clip.durationMs - localMs;
  if (clip.fadeOutMs > 0 && tail < clip.fadeOutMs) g *= Math.max(0, tail / clip.fadeOutMs);
  return g;
}

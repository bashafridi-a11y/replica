// Magic eraser: oval areas of a clip to remove. Pure helpers; the layer shader does the drawing.
//  - 'plate': fill from the clip's empty-scene picture (per-pixel median over many moments), for anything that moves
//    through a shot on a still camera: passers-by, cars, birds.
//  - 'fill': fill smoothly from the area's surroundings, for still objects and small marks on plain backgrounds.
//  - 'ai': repaint with an inpainting model (LaMa, downloaded once), baked into a processed copy of the clip.
//    Until it's processed (or after its areas change), it previews as 'fill'.
import type { Clip } from './types';

export interface EraseArea {
  id: string;
  method: 'plate' | 'fill' | 'ai';
  x: number; // centre, fraction of the source frame
  y: number;
  w: number; // full width / height, fractions of the source frame
  h: number;
  feather: number; // 0..1 of the radius
}
export const MAX_ERASE = 4;

export function newEraseArea(method: EraseArea['method'] = 'plate'): EraseArea {
  return { id: `er_${Math.random().toString(36).slice(2, 9)}`, method, x: 0.5, y: 0.5, w: 0.25, h: 0.35, feather: 0.25 };
}

export const activeAreas = (c: Clip) => (c.erase ?? []).filter((a) => a.w > 0.001 && a.h > 0.001).slice(0, MAX_ERASE);
export const needsPlate = (c: Clip) => activeAreas(c).some((a) => a.method === 'plate');

/** How much of a source point an area covers: 1 inside, feathered to 0 at the oval's edge. Same as the shader. */
export function areaCover(a: EraseArea, x: number, y: number): number {
  const d = Math.hypot((x - a.x) / (a.w / 2), (y - a.y) / (a.h / 2));
  const f = Math.max(0.001, Math.min(1, a.feather));
  if (d <= 1 - f) return 1;
  if (d >= 1) return 0;
  const t = (1 - d) / f;
  return t * t * (3 - 2 * t);
}

/** Per-pixel median of frames (RGBA, same size): what stays still wins, anything passing through disappears. */
export function medianFrames(frames: Uint8Array[], out: Uint8Array): void {
  const n = frames.length;
  const v = new Uint8Array(n);
  for (let i = 0; i < out.length; i++) {
    if ((i & 3) === 3) {
      out[i] = 255;
      continue;
    }
    for (let k = 0; k < n; k++) v[k] = frames[k][i];
    v.sort();
    out[i] = v[n >> 1];
  }
}

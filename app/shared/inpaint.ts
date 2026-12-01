// AI eraser (LaMa inpainting): the pure parts. For each frame: crop a square around the AI areas, make a mask,
// run the model at its fixed size, and blend the result back with the areas' soft edges. The model itself is
// passed in, so this is testable without it.
import { activeAreas, areaCover, type EraseArea } from './erase';
import type { Clip } from './types';

export const LAMA_SIZE = 512;

export const aiAreas = (c: Clip): EraseArea[] => activeAreas(c).filter((a) => a.method === 'ai');
/** Identifies a set of AI areas: a processed copy is only used while the areas still match it. */
export const eraseKey = (areas: EraseArea[]) => areas.map((a) => [a.x, a.y, a.w, a.h, a.feather].map((v) => v.toFixed(4)).join(',')).join('|');

export interface Crop {
  x: number;
  y: number;
  size: number; // square, in frame pixels
}

/** A square around all the areas with room around them (the model needs context), inside the frame. */
export function cropFor(areas: EraseArea[], W: number, H: number): Crop {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const a of areas) {
    x0 = Math.min(x0, (a.x - a.w / 2) * W);
    x1 = Math.max(x1, (a.x + a.w / 2) * W);
    y0 = Math.min(y0, (a.y - a.h / 2) * H);
    y1 = Math.max(y1, (a.y + a.h / 2) * H);
  }
  const size = Math.round(Math.min(Math.min(W, H), Math.max(256, Math.max(x1 - x0, y1 - y0) * 1.8)));
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  return {
    x: Math.round(Math.max(0, Math.min(W - size, cx - size / 2))),
    y: Math.round(Math.max(0, Math.min(H - size, cy - size / 2))),
    size,
  };
}

/** Model input: the crop resampled to n×n, RGB planes 0..1, and the mask (1 = repaint), slightly grown. */
export function modelInput(rgba: Uint8Array, W: number, H: number, crop: Crop, areas: EraseArea[], n = LAMA_SIZE): { image: Float32Array; mask: Float32Array } {
  const image = new Float32Array(3 * n * n);
  const mask = new Float32Array(n * n);
  const grown = areas.map((a) => ({ ...a, w: a.w * 1.08, h: a.h * 1.08, feather: 0.001 }));
  const k = crop.size / n;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const fx = crop.x + (i + 0.5) * k - 0.5;
      const fy = crop.y + (j + 0.5) * k - 0.5;
      const rgb = sample(rgba, W, H, fx, fy);
      const o = j * n + i;
      image[o] = rgb[0] / 255;
      image[n * n + o] = rgb[1] / 255;
      image[2 * n * n + o] = rgb[2] / 255;
      const u = (fx + 0.5) / W;
      const v = (fy + 0.5) / H;
      mask[o] = grown.some((a) => areaCover(a, u, v) > 0) ? 1 : 0;
    }
  }
  return { image, mask };
}

/** Blend the model output (RGB planes, 0..255 or 0..1) back into the frame, inside the areas, with their soft edges. */
export function composite(rgba: Uint8Array, W: number, H: number, crop: Crop, areas: EraseArea[], out: Float32Array, n = LAMA_SIZE): void {
  let max = 0;
  for (let i = 0; i < out.length; i += 97) max = Math.max(max, out[i]);
  const scale = max <= 1.5 ? 255 : 1;
  const planes = [0, n * n, 2 * n * n];
  for (let y = crop.y; y < crop.y + crop.size && y < H; y++) {
    for (let x = crop.x; x < crop.x + crop.size && x < W; x++) {
      const u = (x + 0.5) / W;
      const v = (y + 0.5) / H;
      let cov = 0;
      for (const a of areas) cov = Math.max(cov, areaCover(a, u, v));
      if (cov <= 0) continue;
      // where this pixel falls in the model's n×n output
      const mx = ((x - crop.x + 0.5) / crop.size) * n - 0.5;
      const my = ((y - crop.y + 0.5) / crop.size) * n - 0.5;
      const p = (y * W + x) * 4;
      for (let c = 0; c < 3; c++) {
        const val = bilinear(out, planes[c], n, mx, my) * scale;
        rgba[p + c] = Math.round(Math.max(0, Math.min(255, rgba[p + c] * (1 - cov) + val * cov)));
      }
    }
  }
}

/** Repaint one RGBA frame in place, with `model(image, mask)` returning n×n RGB planes. */
export async function inpaintFrame(rgba: Uint8Array, W: number, H: number, areas: EraseArea[], model: (image: Float32Array, mask: Float32Array) => Promise<Float32Array>): Promise<void> {
  if (!areas.length) return;
  const crop = cropFor(areas, W, H);
  const { image, mask } = modelInput(rgba, W, H, crop, areas);
  composite(rgba, W, H, crop, areas, await model(image, mask));
}

function sample(rgba: Uint8Array, W: number, H: number, fx: number, fy: number): [number, number, number] {
  const x0 = Math.max(0, Math.min(W - 1, Math.floor(fx)));
  const y0 = Math.max(0, Math.min(H - 1, Math.floor(fy)));
  const x1 = Math.min(W - 1, x0 + 1);
  const y1 = Math.min(H - 1, y0 + 1);
  const tx = Math.max(0, Math.min(1, fx - x0));
  const ty = Math.max(0, Math.min(1, fy - y0));
  const px = (x: number, y: number, c: number) => rgba[(y * W + x) * 4 + c];
  const ch = (c: number) => (px(x0, y0, c) * (1 - tx) + px(x1, y0, c) * tx) * (1 - ty) + (px(x0, y1, c) * (1 - tx) + px(x1, y1, c) * tx) * ty;
  return [ch(0), ch(1), ch(2)];
}

function bilinear(plane: Float32Array, off: number, n: number, x: number, y: number): number {
  const x0 = Math.max(0, Math.min(n - 1, Math.floor(x)));
  const y0 = Math.max(0, Math.min(n - 1, Math.floor(y)));
  const x1 = Math.min(n - 1, x0 + 1);
  const y1 = Math.min(n - 1, y0 + 1);
  const tx = Math.max(0, Math.min(1, x - x0));
  const ty = Math.max(0, Math.min(1, y - y0));
  const g = (xx: number, yy: number) => plane[off + yy * n + xx];
  return (g(x0, y0) * (1 - tx) + g(x1, y0) * tx) * (1 - ty) + (g(x0, y1) * (1 - tx) + g(x1, y1) * tx) * ty;
}

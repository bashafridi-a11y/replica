import { FILMSTRIP_TILE_W, MediaAsset } from '../../shared/types';
import { mediaUrl } from './api';

const peaks = new Map<string, Promise<Uint8Array>>();
export function loadPeaks(file: string): Promise<Uint8Array> {
  let p = peaks.get(file);
  if (!p) {
    p = fetch(mediaUrl(file))
      .then((r) => r.json() as Promise<number[]>)
      .then((a) => Uint8Array.from(a));
    peaks.set(file, p);
  }
  return p;
}

const sprites = new Map<string, Promise<HTMLImageElement>>();
export function loadSprite(file: string): Promise<HTMLImageElement> {
  let p = sprites.get(file);
  if (!p) {
    p = new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = mediaUrl(file);
    });
    sprites.set(file, p);
  }
  return p;
}

export const tileHeight = (a: MediaAsset) => Math.max(2, Math.round((FILMSTRIP_TILE_W * (a.height || 9)) / (a.width || 16) / 2) * 2);

/** Draw peaks from `fromMs` for `durMs` across the canvas. */
export function drawPeaks(c: HTMLCanvasElement, data: Uint8Array, fromMs: number, durMs: number, color: string) {
  const ctx = c.getContext('2d')!;
  const { width: w, height: h } = c;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = color;
  const perPx = durMs / 10 / w; // peaks are 10ms each
  const start = fromMs / 10;
  for (let x = 0; x < w; x++) {
    const i0 = Math.floor(start + x * perPx);
    const i1 = Math.max(i0 + 1, Math.floor(start + (x + 1) * perPx));
    let m = 0;
    for (let i = i0; i < i1 && i < data.length; i++) if (data[i] > m) m = data[i];
    const bar = Math.max(1, (m / 255) * h);
    ctx.fillRect(x, (h - bar) / 2, 1, bar);
  }
}

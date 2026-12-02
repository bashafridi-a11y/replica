import { describe, expect, it } from 'vitest';
import { scope, SCOPE_H, SCOPE_W, vectorPoint } from '../shared/scopes';

/** A w×h frame where each column is a grey level from black to white. */
function ramp(w = 64, h = 8): Uint8Array {
  const d = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set([(x / (w - 1)) * 255, (x / (w - 1)) * 255, (x / (w - 1)) * 255, 255], (y * w + x) * 4);
  return d;
}
const lit = (img: { data: Uint8ClampedArray; w: number }, x: number, y: number) => img.data[(y * img.w + x) * 4 + 1] > 0;

describe('scopes', () => {
  it('waveform: a grey ramp is a diagonal from bottom left to top right', () => {
    const img = scope('waveform', ramp(), 64, 8);
    expect([img.w, img.h]).toEqual([SCOPE_W, SCOPE_H]);
    expect(lit(img, 0, SCOPE_H - 1)).toBe(true); // black at the left, at the bottom
    expect(lit(img, 252, 0)).toBe(true); // white at the right, at the top
    expect(lit(img, 0, 0)).toBe(false);
  });

  it('vectorscope: grey sits in the middle, red up and to the left of it, blue to the right', () => {
    expect(vectorPoint(128, 128, 128).map((v) => Math.round(v * 100) / 100)).toEqual([0.5, 0.5]);
    const [rx, ry] = vectorPoint(255, 0, 0);
    expect(ry).toBeLessThan(0.5);
    expect(rx).toBeLessThan(0.5);
    expect(vectorPoint(0, 0, 255)[0]).toBeGreaterThan(0.8);
  });

  it('histogram and parade cover the levels present', () => {
    const red = new Uint8Array(16 * 4).fill(0).map((_, i) => (i % 4 === 0 ? 255 : i % 4 === 3 ? 255 : 0));
    const h = scope('histogram', red, 4, 4);
    expect(h.data[((SCOPE_H - 1) * SCOPE_W + SCOPE_W - 1) * 4]).toBeGreaterThan(0); // red bar at 255
    expect(h.data[((SCOPE_H - 1) * SCOPE_W + SCOPE_W - 1) * 4 + 1]).toBe(0); // no green there
    const p = scope('parade', ramp(), 64, 8);
    expect(p.data.some((v, i) => i % 4 === 2 && v > 0)).toBe(true); // the blue third is drawn
  });
});

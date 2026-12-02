import { describe, expect, it } from 'vitest';
import { canvasPoint, censorAt, pinKeyframes, pointAt, trackPatch, type Gray } from '../shared/tracker';
import { baseClip } from '../shared/timeline';
import type { Clip, MediaAsset, Project } from '../shared/types';

// a frame: smooth background noise plus a checkered 16×16 object at (ox, oy)
function frame(w: number, h: number, ox: number, oy: number, seed = 1): Gray {
  const data = new Uint8Array(w * h);
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let i = 0; i < data.length; i++) data[i] = 90 + rnd() * 40;
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const px = Math.round(ox) - 8 + x;
    const py = Math.round(oy) - 8 + y;
    if (px >= 0 && py >= 0 && px < w && py < h) data[py * w + px] = ((x >> 2) + (y >> 2)) % 2 ? 250 : 10;
  }
  return { w, h, data };
}

describe('tracker', () => {
  it('follows an object moving across the frame, including a change of direction', () => {
    const W = 160, H = 90;
    const path = Array.from({ length: 40 }, (_, i) => (i < 25 ? { x: 30 + i * 3, y: 40 + i } : { x: 102 - (i - 25) * 2, y: 64 - (i - 25) * 1.5 }));
    const frames = path.map((p, i) => frame(W, H, p.x, p.y, i + 1));
    const times = path.map((_, i) => i * 66);
    const pts = trackPatch(frames, times, { x: 30 / W, y: 40 / H }, { w: 18 / W, h: 18 / H });
    expect(pts.length).toBe(40);
    for (let i = 0; i < 40; i++) {
      expect(Math.abs(pts[i].x * W - path[i].x)).toBeLessThan(2.5);
      expect(Math.abs(pts[i].y * H - path[i].y)).toBeLessThan(2.5);
    }
    expect(Math.min(...pts.map((p) => p.score))).toBeGreaterThan(0.5);
  });

  it('holds still when the object disappears instead of jumping to noise', () => {
    const W = 120, H = 80;
    const frames = [frame(W, H, 40, 40, 1), frame(W, H, 44, 40, 2), frame(W, H, -100, -100, 3), frame(W, H, -100, -100, 4)];
    const pts = trackPatch(frames, [0, 66, 133, 200], { x: 40 / W, y: 40 / H }, { w: 18 / W, h: 18 / H });
    expect(Math.abs(pts[3].x * W - pts[1].x * W)).toBeLessThan(6);
    expect(pts[3].score).toBeLessThan(0.5);
  });

  it('interpolates between samples', () => {
    const pts = [{ ms: 0, x: 0, y: 0 }, { ms: 100, x: 1, y: 0.5 }];
    expect(pointAt(pts, 50)).toEqual({ x: 0.5, y: 0.25 });
    expect(pointAt(pts, -10)).toEqual({ x: 0, y: 0 });
    expect(pointAt(pts, 500)).toEqual({ x: 1, y: 0.5 });
  });
});

const asset: MediaAsset = { id: 'a', kind: 'video', path: '/v.mp4', name: 'v', durationMs: 10_000, width: 1920, height: 1080, fps: 30, hasAudio: false, hasVideo: true, codec: 'h264', sizeBytes: 1, status: 'ok' };
const proj = (clips: Clip[]): Project => ({ version: 2, id: 'p', name: 'p', createdAt: '', updatedAt: '', canvas: { width: 1920, height: 1080, fps: 30, background: '#000' }, assets: [asset], tracks: [{ id: 't', kind: 'main', locked: false, muted: false, hidden: false, clips }] } as unknown as Project);

describe('using a track', () => {
  it('maps a picture point to the canvas through fit, position and size', () => {
    const c = baseClip({ kind: 'media', assetId: 'a', durationMs: 4000 });
    const p = proj([c]);
    expect(canvasPoint(p, c, 0, 0.5, 0.5)).toEqual({ x: 0, y: 0 });
    expect(canvasPoint(p, c, 0, 1, 1)).toEqual({ x: 960, y: 540 });
    const moved = { ...c, transform: { ...c.transform, x: 100, scale: 0.5 } };
    const q = canvasPoint(p, moved, 0, 1, 0.5)!;
    expect(q.x).toBeCloseTo(100 + 480);
    expect(q.y).toBeCloseTo(0);
    const flipped = { ...c, transform: { ...c.transform, flipH: true } };
    expect(canvasPoint(p, flipped, 0, 1, 0.5)!.x).toBeCloseTo(-960);
  });

  it('pins a sticker so it keeps its offset from the tracked point', () => {
    const c: Clip = { ...baseClip({ kind: 'media', assetId: 'a', durationMs: 2000 }), tracking: { points: [{ ms: 0, x: 0.25, y: 0.5 }, { ms: 2000, x: 0.75, y: 0.5 }], box: { w: 0.1, h: 0.1 } } };
    const sticker: Clip = { ...baseClip({ kind: 'text', durationMs: 2000 }), transform: { x: -480, y: -100, scale: 1, rotation: 0, flipH: false, flipV: false } };
    const kf = pinKeyframes(proj([c]), c, sticker)!;
    expect(kf.x[0]).toMatchObject({ t: 0, v: -480 });
    expect(kf.y[0].v).toBe(-100);
    const last = kf.x[kf.x.length - 1];
    expect(last.t).toBeGreaterThan(1800);
    expect(Math.abs(last.v - 480)).toBeLessThan(30); // moved with the point, half the canvas
    expect(kf.y.every((k) => k.v === -100)).toBe(true);
  });

  it('places the blur patch on the tracked point', () => {
    const c: Clip = { ...baseClip({ kind: 'media', assetId: 'a', durationMs: 2000 }), tracking: { points: [{ ms: 0, x: 0.2, y: 0.3 }, { ms: 2000, x: 0.6, y: 0.3 }], box: { w: 0.1, h: 0.2 } } };
    expect(censorAt(c, 1000)).toBeNull(); // no blur asked for
    const z = censorAt({ ...c, censor: { kind: 'blur' } }, 1000)!;
    expect(z.x).toBeCloseTo(0.4);
    expect(z.w).toBeCloseTo(0.12);
  });
});

describe('sourcePoint', () => {
  it('undoes canvasPoint', async () => {
    const { sourcePoint } = await import('../shared/tracker');
    const c: Clip = { ...baseClip({ kind: 'media', assetId: 'a', durationMs: 2000 }), transform: { x: 50, y: -30, scale: 0.7, rotation: 20, flipH: true, flipV: false }, crop: { l: 0.1, t: 0, r: 0.2, b: 0.1 } };
    const p = proj([c]);
    const q = canvasPoint(p, c, 0, 0.3, 0.6)!;
    const s = sourcePoint(p, c, 0, q.x, q.y)!;
    expect(s.u).toBeCloseTo(0.3);
    expect(s.v).toBeCloseTo(0.6);
  });
});

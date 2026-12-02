// Object tracking: follow a patch of the picture from frame to frame (template matching with normalised
// cross-correlation, searched around where the motion says it should be), then pin text or stickers to it, or
// blur / pixelate it. Pure; the main process feeds it small grey frames.
import { sourceTime, visualAt } from './anim';
import { assetOf } from './timeline';
import type { Clip, Keyframe, Project, Tracking } from './types';

export interface Gray {
  w: number;
  h: number;
  data: Uint8Array;
}
export interface TrackPoint {
  ms: number; // source ms
  x: number; // centre, 0..1 of the frame
  y: number;
  score: number; // match quality 0..1
}

/** Mean-removed patch of `g` centred on (cx, cy), size w×h (pixels), as a vector; null if outside. */
function patch(g: Gray, cx: number, cy: number, w: number, h: number): Float32Array | null {
  const x0 = Math.round(cx - w / 2);
  const y0 = Math.round(cy - h / 2);
  if (x0 < 0 || y0 < 0 || x0 + w > g.w || y0 + h > g.h) return null;
  const out = new Float32Array(w * h);
  let sum = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = g.data[(y0 + y) * g.w + x0 + x];
    out[y * w + x] = v;
    sum += v;
  }
  const mean = sum / out.length;
  let ss = 0;
  for (let i = 0; i < out.length; i++) {
    out[i] -= mean;
    ss += out[i] * out[i];
  }
  const n = Math.sqrt(ss) || 1;
  for (let i = 0; i < out.length; i++) out[i] /= n;
  return out;
}
const ncc = (a: Float32Array, b: Float32Array) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};

/**
 * Follow the patch at `start` (centre, 0..1) of size `box` (fractions of the frame) through `frames`
 * (frame k at `times[k]` source ms). The template adapts slowly so lighting and turning don't lose it. When the
 * match gets poor, the point holds still rather than jumping to something else.
 */
export function trackPatch(frames: Gray[], times: number[], start: { x: number; y: number }, box: { w: number; h: number }): TrackPoint[] {
  if (!frames.length) return [];
  const f0 = frames[0];
  const pw = Math.max(8, Math.round(box.w * f0.w)) & ~1;
  const ph = Math.max(8, Math.round(box.h * f0.h)) & ~1;
  let cx = start.x * f0.w;
  let cy = start.y * f0.h;
  // clamp the box inside the frame
  const clampC = () => {
    cx = Math.min(f0.w - pw / 2, Math.max(pw / 2, cx));
    cy = Math.min(f0.h - ph / 2, Math.max(ph / 2, cy));
  };
  clampC();
  const first = patch(f0, cx, cy, pw, ph)!;
  let tmpl = Float32Array.from(first);
  let vx = 0;
  let vy = 0;
  const R = Math.max(8, Math.round(Math.max(pw, ph) * 0.75)); // search radius, px
  const out: TrackPoint[] = [{ ms: times[0], x: cx / f0.w, y: cy / f0.h, score: 1 }];
  for (let k = 1; k < frames.length; k++) {
    const g = frames[k];
    const px = cx + vx;
    const py = cy + vy;
    let best = -2;
    let bx = px;
    let by = py;
    const tryAt = (x: number, y: number) => {
      const p = patch(g, x, y, pw, ph);
      if (!p) return;
      const s = ncc(tmpl, p);
      if (s > best) {
        best = s;
        bx = x;
        by = y;
      }
    };
    // coarse grid, then fine around the best
    for (let dy = -R; dy <= R; dy += 2) for (let dx = -R; dx <= R; dx += 2) tryAt(px + dx, py + dy);
    const cxb = bx;
    const cyb = by;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) tryAt(cxb + dx, cyb + dy);
    if (best > 0.5) {
      vx = (bx - cx) * 0.7 + vx * 0.3;
      vy = (by - cy) * 0.7 + vy * 0.3;
      cx = bx;
      cy = by;
      clampC();
      // adapt, but keep the first look anchored so drift can't take over
      const cur = patch(g, cx, cy, pw, ph);
      if (cur && best > 0.7) {
        for (let i = 0; i < tmpl.length; i++) tmpl[i] = 0.8 * tmpl[i] + 0.1 * cur[i] + 0.1 * first[i];
        let n = 0;
        for (const v of tmpl) n += v * v;
        n = Math.sqrt(n) || 1;
        tmpl = tmpl.map((v) => v / n);
      }
    } else {
      vx = 0;
      vy = 0;
    }
    out.push({ ms: times[k], x: cx / g.w, y: cy / g.h, score: Math.max(0, best) });
  }
  return out;
}

/** The tracked point at source time `ms` (linear between samples, held at the ends). */
export function pointAt(points: TrackPoint[] | Tracking['points'], ms: number): { x: number; y: number } | null {
  if (!points.length) return null;
  if (ms <= points[0].ms) return { x: points[0].x, y: points[0].y };
  const last = points[points.length - 1];
  if (ms >= last.ms) return { x: last.x, y: last.y };
  let lo = 0;
  let hi = points.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (points[m].ms <= ms) lo = m;
    else hi = m;
  }
  const a = points[lo];
  const b = points[hi];
  const f = (ms - a.ms) / Math.max(1, b.ms - a.ms);
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
}

/**
 * Where a point of a media clip's picture (u, v: 0..1 of the source frame) is on the canvas at timeline time `t`,
 * relative to the canvas centre (the same units as a clip's x/y), following the clip's crop, fit, position, size,
 * turn and flips. Null if the clip isn't media.
 */
export function canvasPoint(p: Project, c: Clip, t: number, u: number, v: number): { x: number; y: number } | null {
  const a = assetOf(p, c);
  if (!a || !a.width || !a.height) return null;
  const W = p.canvas.width;
  const H = p.canvas.height;
  const vis = visualAt(c, t - c.startMs, W, H);
  const cw = Math.max(0.01, 1 - c.crop.l - c.crop.r);
  const ch = Math.max(0.01, 1 - c.crop.t - c.crop.b);
  const sw = a.width * cw;
  const sh = a.height * ch;
  const fit = Math.min(W / sw, H / sh);
  const bw = sw * fit * vis.scale;
  const bh = sh * fit * vis.scale;
  let lx = ((u - c.crop.l) / cw - 0.5) * bw;
  let ly = ((v - c.crop.t) / ch - 0.5) * bh;
  if (c.transform.flipH) lx = -lx;
  if (c.transform.flipV) ly = -ly;
  const r = (vis.rotation * Math.PI) / 180;
  return { x: vis.x + Math.cos(r) * lx - Math.sin(r) * ly, y: vis.y + Math.sin(r) * lx + Math.cos(r) * ly };
}

/**
 * Position keyframes that make `target` follow the tracked point of `tracked`, keeping the offset it has from the
 * point at the start of their overlap. One keyframe per ~1/10 s; the result stays editable like any keyframes.
 */
export function pinKeyframes(p: Project, tracked: Clip, target: Clip): { x: Keyframe[]; y: Keyframe[] } | null {
  const tr = tracked.tracking;
  if (!tr?.points.length) return null;
  const t0 = Math.max(tracked.startMs, target.startMs);
  const t1 = Math.min(tracked.startMs + tracked.durationMs, target.startMs + target.durationMs);
  if (t1 <= t0) return null;
  const at = (t: number) => {
    const q = pointAt(tr.points, sourceTime(tracked, t - tracked.startMs));
    return q && canvasPoint(p, tracked, t, q.x, q.y);
  };
  const start = at(t0);
  if (!start) return null;
  const tv = visualAt(target, t0 - target.startMs, p.canvas.width, p.canvas.height);
  const off = { x: tv.x - start.x, y: tv.y - start.y };
  const xs: Keyframe[] = [];
  const ys: Keyframe[] = [];
  const step = 100;
  for (let t = t0; t <= t1; t += step) {
    const q = at(Math.min(t, t1 - 1));
    if (!q) continue;
    xs.push({ t: Math.round(t - target.startMs), v: Math.round(q.x + off.x), ease: 'linear' });
    ys.push({ t: Math.round(t - target.startMs), v: Math.round(q.y + off.y), ease: 'linear' });
  }
  return { x: xs, y: ys };
}

/** The blur/pixelate patch of a clip at clip-local time, in source uv (centre and size), or null. */
export function censorAt(c: Clip, localMs: number): { x: number; y: number; w: number; h: number } | null {
  if (!c.censor || !c.tracking?.points.length) return null;
  const q = pointAt(c.tracking.points, sourceTime(c, localMs));
  if (!q) return null;
  const s = c.censor.grow ?? 1.2;
  return { x: q.x, y: q.y, w: c.tracking.box.w * s, h: c.tracking.box.h * s };
}

/** The inverse of `canvasPoint`: which point of the source frame (0..1) is under canvas point (x, y), centre-relative. */
export function sourcePoint(p: Project, c: Clip, t: number, x: number, y: number): { u: number; v: number } | null {
  const a = assetOf(p, c);
  if (!a || !a.width || !a.height) return null;
  const W = p.canvas.width;
  const H = p.canvas.height;
  const vis = visualAt(c, t - c.startMs, W, H);
  const cw = Math.max(0.01, 1 - c.crop.l - c.crop.r);
  const ch = Math.max(0.01, 1 - c.crop.t - c.crop.b);
  const sw = a.width * cw;
  const sh = a.height * ch;
  const fit = Math.min(W / sw, H / sh);
  const bw = sw * fit * vis.scale;
  const bh = sh * fit * vis.scale;
  const r = (-vis.rotation * Math.PI) / 180;
  const dx = x - vis.x;
  const dy = y - vis.y;
  let lx = Math.cos(r) * dx - Math.sin(r) * dy;
  let ly = Math.sin(r) * dx + Math.cos(r) * dy;
  if (c.transform.flipH) lx = -lx;
  if (c.transform.flipV) ly = -ly;
  return { u: c.crop.l + (lx / bw + 0.5) * cw, v: c.crop.t + (ly / bh + 0.5) * ch };
}

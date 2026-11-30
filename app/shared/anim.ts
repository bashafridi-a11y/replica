// Time-dependent clip state: keyframes, speed mapping, in/out/combo animations.
// Pure and deterministic: preview, export and audio all call these with the same inputs.

import type { Anim, AnimType, Clip, Easing, Keyframe, KeyProp, Speed } from './types';

export const EASINGS: Easing[] = ['linear', 'easeIn', 'easeOut', 'easeInOut', 'hold'];

export function ease(e: Easing, x: number): number {
  const t = Math.min(1, Math.max(0, x));
  switch (e) {
    case 'easeIn': return t * t * t;
    case 'easeOut': return 1 - (1 - t) ** 3;
    case 'easeInOut': return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
    case 'hold': return 0;
    default: return t;
  }
}

/** Value of a keyframed property at clip-local time `t`; `base` when there are no keyframes. */
export function keyValue(kfs: Keyframe[] | undefined, t: number, base: number): number {
  if (!kfs || kfs.length === 0) return base;
  if (t <= kfs[0].t) return kfs[0].v;
  const last = kfs[kfs.length - 1];
  if (t >= last.t) return last.v;
  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i];
    const b = kfs[i + 1];
    if (t >= a.t && t < b.t) return a.v + (b.v - a.v) * ease(a.ease, (t - a.t) / (b.t - a.t));
  }
  return last.v;
}

export function baseValue(c: Clip, prop: KeyProp): number {
  switch (prop) {
    case 'x': return c.transform.x;
    case 'y': return c.transform.y;
    case 'scale': return c.transform.scale;
    case 'rotation': return c.transform.rotation;
    case 'opacity': return c.opacity;
    case 'volume': return c.volume;
  }
}

export function propAt(c: Clip, prop: KeyProp, t: number): number {
  return keyValue(c.keyframes?.[prop], t, baseValue(c, prop));
}

/** Add or replace a keyframe at `t` (within 1 frame), keeping the list sorted. */
export function setKeyframe(kfs: Keyframe[] | undefined, t: number, v: number, ease: Easing = 'linear', tol = 20): Keyframe[] {
  const list = (kfs ?? []).filter((k) => Math.abs(k.t - t) > tol);
  const prev = (kfs ?? []).find((k) => Math.abs(k.t - t) <= tol);
  list.push({ t: Math.round(t), v, ease: prev?.ease ?? ease });
  return list.sort((a, b) => a.t - b.t);
}

export function keyframeNear(kfs: Keyframe[] | undefined, t: number, tol = 20): Keyframe | undefined {
  return kfs?.find((k) => Math.abs(k.t - t) <= tol);
}

/** Shift keyframes by `delta` ms and drop the ones outside [0, duration], keeping boundary values. */
export function shiftKeyframes(c: Clip, delta: number, duration: number) {
  if (!c.keyframes) return;
  for (const prop of Object.keys(c.keyframes) as KeyProp[]) {
    const kfs = c.keyframes[prop]!;
    const startV = keyValue(kfs, -delta, baseValue(c, prop));
    const endV = keyValue(kfs, duration - delta, baseValue(c, prop));
    let next = kfs.map((k) => ({ ...k, t: k.t + delta })).filter((k) => k.t >= 0 && k.t <= duration);
    if (kfs.length > 1) {
      if (!next.some((k) => k.t === 0) && kfs[0].t + delta < 0) next = [{ t: 0, v: startV, ease: 'linear' as Easing }, ...next];
      if (!next.some((k) => k.t === duration) && kfs[kfs.length - 1].t + delta > duration) next.push({ t: duration, v: endV, ease: 'linear' });
    }
    if (next.length) c.keyframes[prop] = next;
    else delete c.keyframes[prop];
  }
}

// ---------- speed ----------

export const SPEED_CURVES: { name: string; points: { x: number; y: number }[] }[] = [
  { name: 'Montage', points: [{ x: 0, y: 1 }, { x: 0.25, y: 3 }, { x: 0.5, y: 0.6 }, { x: 0.75, y: 3 }, { x: 1, y: 1 }] },
  { name: 'Hero', points: [{ x: 0, y: 2 }, { x: 0.4, y: 2 }, { x: 0.5, y: 0.3 }, { x: 0.6, y: 2 }, { x: 1, y: 2 }] },
  { name: 'Bullet', points: [{ x: 0, y: 3 }, { x: 0.35, y: 0.25 }, { x: 0.65, y: 0.25 }, { x: 1, y: 3 }] },
  { name: 'Jump cut', points: [{ x: 0, y: 1 }, { x: 0.45, y: 1 }, { x: 0.5, y: 6 }, { x: 0.55, y: 1 }, { x: 1, y: 1 }] },
  { name: 'Flash in', points: [{ x: 0, y: 5 }, { x: 0.3, y: 1 }, { x: 1, y: 1 }] },
  { name: 'Flash out', points: [{ x: 0, y: 1 }, { x: 0.7, y: 1 }, { x: 1, y: 5 }] },
];

const rate = (s: Speed | undefined) => (s ? Math.min(100, Math.max(0.1, s.rate)) : 1);

function curveAt(pts: { x: number; y: number }[], x: number): number {
  if (x <= pts[0].x) return pts[0].y;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (x <= b.x) return a.y + ((b.y - a.y) * (x - a.x)) / Math.max(1e-9, b.x - a.x);
  }
  return pts[pts.length - 1].y;
}

/** ∫0^x curve(u) du for a piecewise-linear curve. */
function curveIntegral(pts: { x: number; y: number }[], x: number): number {
  let acc = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (x <= a.x) break;
    const hi = Math.min(x, b.x);
    const yhi = curveAt(pts, hi);
    acc += ((a.y + yhi) / 2) * (hi - a.x);
  }
  return acc;
}

/** Average speed multiplier of a clip (1 for constant speed). */
export function avgSpeed(s: Speed | undefined): number {
  if (!s?.curve) return rate(s);
  return rate(s) * curveIntegral(s.curve.points, 1);
}

/** Source ms consumed by the clip. */
export const sourceSpan = (c: Clip) => c.durationMs * avgSpeed(c.speed);

/** Timeline duration for a source span at a given speed. */
export const durationForSpan = (span: number, s: Speed | undefined) => span / avgSpeed(s);

/** Source time (ms, from the asset start, forward direction) at clip-local timeline time t. */
export function sourceTime(c: Clip, t: number): number {
  const tt = Math.min(Math.max(0, t), c.durationMs);
  if (!c.speed?.curve) return c.inMs + tt * rate(c.speed);
  const D = c.durationMs || 1;
  return c.inMs + rate(c.speed) * D * curveIntegral(c.speed.curve.points, tt / D);
}

/** Instantaneous speed at clip-local time t. */
export function speedAt(c: Clip, t: number): number {
  if (!c.speed?.curve) return rate(c.speed);
  return rate(c.speed) * curveAt(c.speed.curve.points, Math.min(1, Math.max(0, t / (c.durationMs || 1))));
}

/** Audio follows speed only for constant speed; curves are silent (preview and export agree). */
export const audioSilencedBySpeed = (c: Clip) => !!c.speed?.curve;

// ---------- animations ----------

export const IN_ANIMS: AnimType[] = ['fade', 'slideLeft', 'slideRight', 'slideUp', 'slideDown', 'zoomIn', 'zoomOut', 'spin', 'pop'];
export const COMBO_ANIMS: AnimType[] = ['pulse', 'swing', 'float'];
export const TEXT_ONLY_ANIMS: AnimType[] = ['typewriter'];

export interface Visual {
  x: number;
  y: number;
  scale: number;
  rotation: number;
  opacity: number;
  reveal: number; // 0..1 fraction of text characters shown (typewriter)
}

/** Effect of one in/out animation at progress p (0 = start of anim, 1 = settled). */
function animDelta(type: AnimType, p: number, w: number, h: number): Partial<Visual> & { mulScale?: number } {
  const q = 1 - p; // amount still "away"
  switch (type) {
    case 'fade': return { opacity: p };
    case 'slideLeft': return { x: q * w, opacity: Math.min(1, p * 2) };
    case 'slideRight': return { x: -q * w, opacity: Math.min(1, p * 2) };
    case 'slideUp': return { y: q * h, opacity: Math.min(1, p * 2) };
    case 'slideDown': return { y: -q * h, opacity: Math.min(1, p * 2) };
    case 'zoomIn': return { mulScale: 0.4 + 0.6 * p, opacity: p };
    case 'zoomOut': return { mulScale: 1 + 0.6 * q, opacity: p };
    case 'spin': return { rotation: -180 * q, mulScale: 0.3 + 0.7 * p, opacity: p };
    case 'pop': {
      // overshoot to 1.12 then settle
      const s = p < 0.7 ? (p / 0.7) * 1.12 : 1.12 - 0.12 * ((p - 0.7) / 0.3);
      return { mulScale: Math.max(0.01, s), opacity: Math.min(1, p * 3) };
    }
    case 'typewriter': return { reveal: p };
    default: return {};
  }
}

/** Full visual state of a clip at clip-local time t, in canvas px. */
export function visualAt(c: Clip, t: number, canvasW: number, canvasH: number): Visual {
  const v: Visual = {
    x: propAt(c, 'x', t),
    y: propAt(c, 'y', t),
    scale: propAt(c, 'scale', t),
    rotation: propAt(c, 'rotation', t),
    opacity: Math.min(1, Math.max(0, propAt(c, 'opacity', t))),
    reveal: 1,
  };
  const apply = (d: ReturnType<typeof animDelta>) => {
    if (d.x) v.x += d.x * 0.5;
    if (d.y) v.y += d.y * 0.5;
    if (d.rotation) v.rotation += d.rotation;
    if (d.mulScale !== undefined) v.scale *= d.mulScale;
    if (d.opacity !== undefined) v.opacity *= Math.min(1, Math.max(0, d.opacity));
    if (d.reveal !== undefined) v.reveal = Math.min(v.reveal, d.reveal);
  };
  const a = c.anim;
  if (a?.in && t < a.in.durationMs) apply(animDelta(a.in.type, ease('easeOut', t / a.in.durationMs), canvasW, canvasH));
  if (a?.out && t > c.durationMs - a.out.durationMs) {
    const p = (c.durationMs - t) / a.out.durationMs; // 1 -> 0 at the end
    apply(animDelta(a.out.type, ease('easeIn', Math.max(0, p)), canvasW, canvasH));
  }
  if (a?.combo) {
    const period = Math.max(200, a.combo.durationMs);
    const ph = (t / period) * Math.PI * 2;
    if (a.combo.type === 'pulse') v.scale *= 1 + 0.06 * Math.sin(ph);
    if (a.combo.type === 'swing') v.rotation += 6 * Math.sin(ph);
    if (a.combo.type === 'float') v.y += 0.015 * canvasH * Math.sin(ph);
  }
  return v;
}

/** Largest scale a clip reaches (used to pick the decode size for export). */
export function maxScale(c: Clip): number {
  const ks = c.keyframes?.scale?.map((k) => k.v) ?? [];
  let m = Math.max(c.transform.scale, ...ks);
  if (c.anim?.in?.type === 'zoomOut' || c.anim?.out?.type === 'zoomOut') m *= 1.6;
  if (c.anim?.in?.type === 'pop' || c.anim?.out?.type === 'pop') m *= 1.12;
  if (c.anim?.combo?.type === 'pulse') m *= 1.06;
  return m;
}

export const animLabel = (a: AnimType) =>
  ({ fade: 'Fade', slideLeft: 'Slide left', slideRight: 'Slide right', slideUp: 'Slide up', slideDown: 'Slide down', zoomIn: 'Zoom in', zoomOut: 'Zoom out', spin: 'Spin', pop: 'Pop', typewriter: 'Typewriter', pulse: 'Pulse', swing: 'Swing', float: 'Float' })[a];

export type { Anim };

/**
 * Edit a property at clip-local time `t`: if it is keyframed, add/update a keyframe there;
 * otherwise change the base value. (Mutates `c`; call inside updateClip.)
 */
export function applyProp(c: Clip, prop: KeyProp, v: number, t: number) {
  const kfs = c.keyframes?.[prop];
  if (kfs?.length) {
    c.keyframes![prop] = setKeyframe(kfs, Math.min(Math.max(0, t), c.durationMs), v);
    return;
  }
  switch (prop) {
    case 'x': c.transform.x = v; break;
    case 'y': c.transform.y = v; break;
    case 'scale': c.transform.scale = v; break;
    case 'rotation': c.transform.rotation = v; break;
    case 'opacity': c.opacity = v; break;
    case 'volume': c.volume = v; break;
  }
}

/** Toggle a keyframe for `prop` at `t`: removes one there, or adds one with the current value. */
export function toggleKeyframe(c: Clip, prop: KeyProp, t: number) {
  const kfs = c.keyframes?.[prop];
  if (keyframeNear(kfs, t)) {
    const next = kfs!.filter((k) => Math.abs(k.t - t) > 20);
    if (next.length) c.keyframes![prop] = next;
    else {
      // last keyframe removed: keep its value as the base
      setBase(c, prop, kfs![0].v);
      delete c.keyframes![prop];
    }
    return;
  }
  c.keyframes = { ...(c.keyframes ?? {}), [prop]: setKeyframe(kfs, Math.min(Math.max(0, t), c.durationMs), propAt(c, prop, t)) };
}

function setBase(c: Clip, prop: KeyProp, v: number) {
  const saved = c.keyframes;
  c.keyframes = undefined;
  applyProp(c, prop, v, 0);
  c.keyframes = saved;
}

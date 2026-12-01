// Face retouch and body shape, from tracked landmarks. Pure: the renderer finds the landmarks (MediaPipe) once per
// clip and saves them; preview and export both call retouchUniforms() and draw with the same shader, so they match.
//
// Coordinates: landmarks are stored normalised to the source frame (0..1, y down). Warps work in "q space",
// where x is multiplied by the frame's aspect ratio so circles stay round: q = (u * aspect, v).

/** Face points we keep, as MediaPipe face-mesh indices. */
export const FACE_IDX = { forehead: 10, chin: 152, leftEdge: 234, rightEdge: 454, leftJaw: 172, rightJaw: 397, nose: 1, leftIris: 468, rightIris: 473, mouthTop: 13, mouthBottom: 14, mouthLeft: 61, mouthRight: 291 } as const;
/** Body points we keep, as MediaPipe pose indices. */
export const POSE_IDX = { leftShoulder: 11, rightShoulder: 12, leftHip: 23, rightHip: 24, leftKnee: 25, rightKnee: 26, leftAnkle: 27, rightAnkle: 28 } as const;
const FACE_KEYS = Object.keys(FACE_IDX) as (keyof typeof FACE_IDX)[];
const POSE_KEYS = Object.keys(POSE_IDX) as (keyof typeof POSE_IDX)[];

export interface LandmarkTrack {
  kind: 'face' | 'pose';
  fps: number;
  /** per frame: x,y pairs in FACE_IDX / POSE_IDX order, or null where nobody was found */
  frames: (number[] | null)[];
}

export interface Retouch {
  smooth: number; // skin smoothing, 0..1
  slimFace: number; // 0..1
  eyes: number; // bigger eyes, 0..1
  whiten: number; // teeth whitening, 0..1
}
export interface Figure {
  waist: number; // slimmer waist, 0..1
  legs: number; // longer legs, 0..1
}
export const NO_RETOUCH: Retouch = { smooth: 0, slimFace: 0, eyes: 0, whiten: 0 };
export const NO_FIGURE: Figure = { waist: 0, legs: 0 };
export const hasRetouch = (r?: Retouch) => !!r && (r.smooth > 0 || r.slimFace > 0 || r.eyes > 0 || r.whiten > 0);
export const hasFigure = (f?: Figure) => !!f && (f.waist > 0 || f.legs > 0);

/** Pick our points out of a full MediaPipe landmark list. */
export function packLandmarks(kind: 'face' | 'pose', all: { x: number; y: number }[]): number[] {
  const idx = kind === 'face' ? FACE_KEYS.map((k) => FACE_IDX[k]) : POSE_KEYS.map((k) => POSE_IDX[k]);
  return idx.flatMap((i) => [Math.round(all[i].x * 1e4) / 1e4, Math.round(all[i].y * 1e4) / 1e4]);
}

/**
 * Points at a moment: interpolated between analysed frames and lightly smoothed over neighbouring frames,
 * so warps don't jitter. Null if nobody is near that moment.
 */
export function trackAt(t: LandmarkTrack, ms: number): number[] | null {
  const f = (ms / 1000) * t.fps;
  const lo = Math.floor(f);
  const acc: number[] = [];
  let wsum = 0;
  for (let i = lo - 2; i <= lo + 3; i++) {
    const fr = t.frames[Math.max(0, Math.min(t.frames.length - 1, i))];
    if (!fr) continue;
    const d = Math.abs(i - f);
    const w = Math.max(0, 1 - d / 3); // triangle window, 3 frames each side
    if (w <= 0) continue;
    fr.forEach((v, k) => (acc[k] = (acc[k] ?? 0) + v * w));
    wsum += w;
  }
  if (!wsum) return null;
  return acc.map((v) => v / wsum);
}

export interface Warp {
  x: number; // centre, q space
  y: number;
  r: number; // radius, q space
  s: number; // strength: bulge factor (mode 0) or push distance in q units (mode 1)
  dx: number; // push direction (mode 1), unit vector
  dy: number;
  mode: 0 | 1; // 0 bulge (magnify), 1 push
}
export interface Ellipse {
  x: number;
  y: number;
  rx: number;
  ry: number;
  angle: number; // radians
  amount: number;
}
export interface RetouchUniforms {
  aspect: number;
  warps: Warp[]; // at most MAX_WARPS
  skin: Ellipse | null;
  mouth: Ellipse | null;
  legs: { y: number; stretch: number } | null; // below y (v), stretch the picture downwards
}
export const MAX_WARPS = 6;

type P = { x: number; y: number };
const pt = (pts: number[], i: number, aspect: number): P => ({ x: pts[i * 2] * aspect, y: pts[i * 2 + 1] });
const dist = (a: P, b: P) => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a: P, b: P): P => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const unit = (a: P, b: P) => {
  const d = dist(a, b) || 1;
  return { dx: (b.x - a.x) / d, dy: (b.y - a.y) / d };
};

export function retouchUniforms(aspect: number, face: number[] | null, pose: number[] | null, r?: Retouch, f?: Figure): RetouchUniforms {
  const out: RetouchUniforms = { aspect, warps: [], skin: null, mouth: null, legs: null };
  if (face && r && hasRetouch(r)) {
    const F = (k: keyof typeof FACE_IDX) => pt(face, FACE_KEYS.indexOf(k), aspect);
    const width = dist(F('leftEdge'), F('rightEdge'));
    const nose = F('nose');
    if (r.slimFace > 0) {
      // pull each jaw line in towards the nose
      for (const k of ['leftJaw', 'rightJaw'] as const) {
        const p = F(k);
        out.warps.push({ ...p, r: 0.5 * width, s: r.slimFace * 0.07 * width, ...unit(p, nose), mode: 1 });
      }
    }
    if (r.eyes > 0) for (const k of ['leftIris', 'rightIris'] as const) out.warps.push({ ...F(k), r: 0.2 * width, s: r.eyes * 0.3, dx: 0, dy: 0, mode: 0 });
    if (r.smooth > 0) {
      const top = F('forehead');
      const chin = F('chin');
      const c = mid(mid(top, chin), mid(F('leftEdge'), F('rightEdge')));
      out.skin = { ...c, rx: (width / 2) * 0.95, ry: (dist(top, chin) / 2) * 1.08, angle: Math.atan2(chin.y - top.y, chin.x - top.x) - Math.PI / 2, amount: r.smooth };
    }
    if (r.whiten > 0) {
      const mt = F('mouthTop');
      const mb = F('mouthBottom');
      out.mouth = { ...mid(mt, mb), rx: (dist(F('mouthLeft'), F('mouthRight')) / 2) * 1.05, ry: Math.max(dist(mt, mb) / 2, width * 0.03) * 1.3, angle: 0, amount: r.whiten };
    }
  }
  if (pose && f && hasFigure(f)) {
    const B = (k: keyof typeof POSE_IDX) => pt(pose, POSE_KEYS.indexOf(k), aspect);
    const hipW = dist(B('leftHip'), B('rightHip'));
    if (f.waist > 0 && hipW > 0) {
      // the waist sits about a third of the way from hips to shoulders; pull both sides in to the middle
      const wl = { x: B('leftHip').x + 0.3 * (B('leftShoulder').x - B('leftHip').x), y: B('leftHip').y + 0.3 * (B('leftShoulder').y - B('leftHip').y) };
      const wr = { x: B('rightHip').x + 0.3 * (B('rightShoulder').x - B('rightHip').x), y: B('rightHip').y + 0.3 * (B('rightShoulder').y - B('rightHip').y) };
      const c = mid(wl, wr);
      for (const p of [wl, wr]) out.warps.push({ ...p, r: 0.6 * hipW, s: f.waist * 0.12 * hipW, ...unit(p, c), mode: 1 });
    }
    if (f.legs > 0) out.legs = { y: mid(B('leftHip'), B('rightHip')).y, stretch: f.legs * 0.15 };
  }
  out.warps = out.warps.slice(0, MAX_WARPS);
  return out;
}

/**
 * Where a point of the output picture samples the source (q space), applying the warps and the leg stretch.
 * The shader does exactly this; it lives here too so it can be tested.
 */
export function warpSample(u: RetouchUniforms, q: P): P {
  let x = q.x;
  let y = q.y;
  for (const w of u.warps) {
    const ddx = x - w.x;
    const ddy = y - w.y;
    const d = Math.hypot(ddx, ddy);
    if (d >= w.r) continue;
    const k = (1 - (d / w.r) ** 2) ** 2;
    if (w.mode === 0) {
      x = w.x + ddx * (1 - w.s * k);
      y = w.y + ddy * (1 - w.s * k);
    } else {
      x -= w.dx * w.s * k;
      y -= w.dy * w.s * k;
    }
  }
  if (u.legs && y > u.legs.y) y = u.legs.y + (y - u.legs.y) / (1 + u.legs.stretch);
  return { x, y };
}

import { describe, expect, it } from 'vitest';
import { FACE_IDX, hasRetouch, NO_RETOUCH, packLandmarks, POSE_IDX, retouchUniforms, trackAt, warpSample, type LandmarkTrack } from '../shared/retouch';

// a face centred at (0.5, 0.5) in a square frame, 0.4 wide
function face(): number[] {
  const all: { x: number; y: number }[] = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
  const set = (k: keyof typeof FACE_IDX, x: number, y: number) => (all[FACE_IDX[k]] = { x, y });
  set('forehead', 0.5, 0.25); set('chin', 0.5, 0.75); set('leftEdge', 0.3, 0.5); set('rightEdge', 0.7, 0.5);
  set('leftJaw', 0.34, 0.65); set('rightJaw', 0.66, 0.65); set('nose', 0.5, 0.52);
  set('leftIris', 0.42, 0.45); set('rightIris', 0.58, 0.45);
  set('mouthTop', 0.5, 0.63); set('mouthBottom', 0.5, 0.66); set('mouthLeft', 0.44, 0.645); set('mouthRight', 0.56, 0.645);
  return packLandmarks('face', all);
}
function body(): number[] {
  const all: { x: number; y: number }[] = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5 }));
  const set = (k: keyof typeof POSE_IDX, x: number, y: number) => (all[POSE_IDX[k]] = { x, y });
  set('leftShoulder', 0.4, 0.25); set('rightShoulder', 0.6, 0.25); set('leftHip', 0.43, 0.55); set('rightHip', 0.57, 0.55);
  set('leftKnee', 0.44, 0.72); set('rightKnee', 0.56, 0.72); set('leftAnkle', 0.44, 0.9); set('rightAnkle', 0.56, 0.9);
  return packLandmarks('pose', all);
}
const r = (patch: Partial<typeof NO_RETOUCH>) => ({ ...NO_RETOUCH, ...patch });

describe('face retouch and body shape', () => {
  it('does nothing at zero', () => {
    const u = retouchUniforms(1, face(), body(), NO_RETOUCH, { waist: 0, legs: 0 });
    expect(u.warps).toEqual([]);
    expect(u.skin).toBeNull();
    expect(u.legs).toBeNull();
    expect(hasRetouch(NO_RETOUCH)).toBe(false);
  });

  it('slims the face: just inside the jaw, the picture comes from further out', () => {
    const u = retouchUniforms(1, face(), null, r({ slimFace: 1 }));
    expect(u.warps).toHaveLength(2);
    const p = { x: 0.36, y: 0.64 }; // inside the left jaw
    const s = warpSample(u, p);
    expect(s.x).toBeLessThan(p.x); // samples from the left: the jaw line moves in
    // far from the face, nothing moves
    expect(warpSample(u, { x: 0.05, y: 0.05 })).toEqual({ x: 0.05, y: 0.05 });
  });

  it('enlarges the eyes: around the iris, the picture comes from nearer its centre', () => {
    const u = retouchUniforms(1, face(), null, r({ eyes: 1 }));
    const p = { x: 0.44, y: 0.46 };
    const s = warpSample(u, p);
    expect(Math.hypot(s.x - 0.42, s.y - 0.45)).toBeLessThan(Math.hypot(p.x - 0.42, p.y - 0.45));
  });

  it('places the skin and teeth areas on the face and mouth', () => {
    const u = retouchUniforms(1, face(), null, r({ smooth: 0.5, whiten: 0.7 }));
    expect(u.skin!.x).toBeCloseTo(0.5);
    expect(u.skin!.y).toBeCloseTo(0.5);
    expect(u.skin!.rx).toBeCloseTo(0.19);
    expect(u.skin!.amount).toBe(0.5);
    expect(u.mouth!.y).toBeCloseTo(0.645);
    expect(u.mouth!.rx).toBeCloseTo(0.063);
  });

  it('works in wide frames: circles stay round (q space)', () => {
    const u = retouchUniforms(16 / 9, face(), null, r({ eyes: 1 }));
    expect(u.warps[0].x).toBeCloseTo(0.42 * (16 / 9));
  });

  it('slims the waist and lengthens the legs', () => {
    const u = retouchUniforms(1, null, body(), undefined, { waist: 1, legs: 1 });
    expect(u.warps).toHaveLength(2);
    const side = { x: 0.425, y: 0.46 }; // left edge of the waist
    expect(warpSample(u, side).x).toBeLessThan(side.x);
    // below the hips the picture stretches down: a point near the feet samples from higher up
    const foot = { x: 0.44, y: 0.9 };
    expect(warpSample(u, foot).y).toBeLessThan(0.9);
    expect(warpSample(u, { x: 0.5, y: 0.3 }).y).toBe(0.3); // above the hips nothing moves
  });

  it('reads tracks smoothly: interpolates, ignores frames with nobody, and is null when nobody is near', () => {
    const t: LandmarkTrack = { kind: 'face', fps: 10, frames: [[0, 0], [1, 1], null, [1, 1], null, null, null, null, null, null] };
    const at1 = trackAt(t, 100)!;
    expect(at1[0]).toBeGreaterThan(0.5);
    expect(trackAt(t, 250)).not.toBeNull(); // frame 2 is empty, neighbours fill it
    expect(trackAt(t, 900)).toBeNull();
  });
});

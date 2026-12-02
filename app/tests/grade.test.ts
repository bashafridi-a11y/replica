import { describe, expect, it } from 'vitest';
import { autoCurves, curvesActive, matchCurves, curvesTexture, gradePixel, LINEAR, NO_CURVES, NO_WHEELS, puckFromWheel, sampleCurve, wheelFromPuck, wheelsActive, type RGB } from '../shared/grade';

describe('curves', () => {
  it('pass through their points and never overshoot', () => {
    const s = sampleCurve([[0, 0], [0.25, 0.4], [0.5, 0.42], [1, 1]], 256);
    expect(s[0]).toBe(0);
    expect(s[255]).toBeCloseTo(1);
    expect(s[64]).toBeCloseTo(0.4, 1);
    for (let i = 1; i < 256; i++) expect(s[i]).toBeGreaterThanOrEqual(s[i - 1] - 1e-6); // stays monotone
    for (let i = 64; i < 128; i++) expect(s[i]).toBeLessThanOrEqual(0.42 + 1e-6); // no bulge between close points
  });

  it('a straight line changes nothing', () => {
    expect(curvesActive(NO_CURVES)).toBe(false);
    const t = curvesTexture(NO_CURVES);
    for (const v of [0, 37, 128, 255]) expect([t[v * 4], t[v * 4 + 1], t[v * 4 + 2]]).toEqual([v, v, v]);
  });

  it('a red curve only touches red; master applies first', () => {
    const c = { master: [[0, 0], [1, 0.5]] as [number, number][], r: [[0, 0], [0.5, 1], [1, 1]] as [number, number][], g: LINEAR, b: LINEAR };
    const [r, g, b] = gradePixel([1, 1, 1], undefined, c);
    expect(r).toBeCloseTo(1, 1); // master to 0.5, then red's 0.5 → 1
    expect(g).toBeCloseTo(0.5, 1);
    expect(b).toBeCloseTo(0.5, 1);
  });
});

describe('colour wheels', () => {
  it('lift moves the shadows, gain the highlights, gamma the mids', () => {
    const lift = { ...NO_WHEELS, lift: [0.4, 0.4, 0.4] as RGB };
    expect(gradePixel([0, 0, 0], lift)[0]).toBeGreaterThan(0.08);
    expect(gradePixel([1, 1, 1], lift)[0]).toBeCloseTo(1);
    const gain = { ...NO_WHEELS, gain: [-0.5, -0.5, -0.5] as RGB };
    expect(gradePixel([1, 1, 1], gain)[0]).toBeCloseTo(0.7);
    expect(gradePixel([0, 0, 0], gain)[0]).toBe(0);
    const gamma = { ...NO_WHEELS, gamma: [0.5, 0.5, 0.5] as RGB };
    expect(gradePixel([0.5, 0.5, 0.5], gamma)[0]).toBeGreaterThan(0.55);
    expect(wheelsActive(NO_WHEELS)).toBe(false);
  });

  it('a puck pushed towards red warms the picture; round trip', () => {
    const v = wheelFromPuck(0, 0.6);
    expect(v[0]).toBeGreaterThan(0);
    expect(v[2]).toBeLessThan(0);
    const back = puckFromWheel(v);
    expect(back.angle).toBeCloseTo(0, 1);
    expect(back.dist).toBeCloseTo(0.6, 1);
  });
});

describe('auto colour', () => {
  it('removes a blue cast and stretches a flat picture', () => {
    // a dull, blue-tinted gradient: red and green 40..160, blue 90..210
    const px = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i++) {
      const v = 40 + (i / 255) * 120;
      px.set([v, v, v + 50, 255], i * 4);
    }
    const c = autoCurves(px);
    const mid = gradePixel([100 / 255, 100 / 255, 150 / 255], undefined, c);
    expect(Math.abs(mid[0] - mid[2])).toBeLessThan(0.05); // grey again
    const top = gradePixel([160 / 255, 160 / 255, 210 / 255], undefined, c);
    expect(top[0]).toBeGreaterThan(0.95); // the brightest becomes white
  });
});

describe('colour match', () => {
  it('gives a warm, bright shot the colour of a cool, dark one', () => {
    const frame = (f: (i: number) => [number, number, number]) => {
      const px = new Uint8Array(256 * 4);
      for (let i = 0; i < 256; i++) px.set([...f(i), 255], i * 4);
      return px;
    };
    const warm = frame((i) => [80 + i * 0.6, 60 + i * 0.5, 40 + i * 0.4]);
    const cool = frame((i) => [20 + i * 0.4, 30 + i * 0.45, 50 + i * 0.6]);
    const c = matchCurves(warm, cool);
    const mean = (px: Uint8Array, k: number, curves?: typeof c) => {
      let s = 0;
      for (let i = 0; i < px.length; i += 4) s += curves ? gradePixel([px[i] / 255, px[i + 1] / 255, px[i + 2] / 255], undefined, curves)[k] * 255 : px[i + k];
      return s / (px.length / 4);
    };
    for (const k of [0, 1, 2]) expect(Math.abs(mean(warm, k, c) - mean(cool, k))).toBeLessThan(6);
  });
});

import { describe, expect, it } from 'vitest';
import { activeAreas, areaCover, medianFrames, needsPlate, newEraseArea } from '../shared/erase';
import { baseClip } from '../shared/timeline';

describe('magic eraser', () => {
  it('the median of frames removes something passing through', () => {
    // 5 frames of a 4-pixel strip: a grey background, with a red "person" on a different pixel each frame
    const bg = [100, 110, 120, 255];
    const frames = [0, 1, 2, 3, 0].map((p) => {
      const f = new Uint8Array(16);
      for (let i = 0; i < 4; i++) f.set(i === p ? [250, 20, 20, 255] : bg, i * 4);
      return f;
    });
    const out = new Uint8Array(16);
    medianFrames(frames, out);
    for (let i = 0; i < 4; i++) expect([...out.subarray(i * 4, i * 4 + 4)]).toEqual(bg);
  });

  it('areas cover fully inside, fade at a soft edge, and nothing outside', () => {
    const a = { ...newEraseArea('fill'), x: 0.5, y: 0.5, w: 0.2, h: 0.4, feather: 0.5 };
    expect(areaCover(a, 0.5, 0.5)).toBe(1);
    expect(areaCover(a, 0.5 + 0.1 * 0.3, 0.5)).toBe(1); // inside the hard core
    const edge = areaCover(a, 0.5 + 0.1 * 0.8, 0.5);
    expect(edge).toBeGreaterThan(0);
    expect(edge).toBeLessThan(1);
    expect(areaCover(a, 0.65, 0.5)).toBe(0);
    expect(areaCover(a, 0.5, 0.75)).toBe(0);
  });

  it('knows when a clean plate is needed, and ignores empty areas', () => {
    const c = baseClip({ kind: 'media', durationMs: 1000 });
    expect(needsPlate(c)).toBe(false);
    c.erase = [newEraseArea('fill'), { ...newEraseArea('plate'), w: 0 }];
    expect(activeAreas(c)).toHaveLength(1);
    expect(needsPlate(c)).toBe(false);
    c.erase.push(newEraseArea('plate'));
    expect(needsPlate(c)).toBe(true);
  });
});

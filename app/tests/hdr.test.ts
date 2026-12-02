import { describe, expect, it } from 'vitest';
import { gamutMatrix, hdrOf, inputPixel, rec709, resolveInput, shoulder, toLinear } from '../shared/hdr';

describe('HDR and camera log', () => {
  it('recognises HDR from the transfer tag', () => {
    expect(hdrOf('smpte2084')).toBe('pq');
    expect(hdrOf('arib-std-b67')).toBe('hlg');
    expect(hdrOf('bt709')).toBeUndefined();
    expect(resolveInput(undefined, { hdr: 'pq' })).toBe('pq');
    expect(resolveInput('auto', {})).toBe('none');
    expect(resolveInput('slog3', { hdr: 'hlg' })).toBe('slog3');
  });

  it('decodes each log curve so 18% grey comes back as 0.18', () => {
    // published code values for 18% grey
    expect(toLinear('slog3', 420 / 1023)).toBeCloseTo(0.18, 3);
    expect(toLinear('vlog', 0.423)).toBeCloseTo(0.18, 2);
    expect(toLinear('logc', 0.391)).toBeCloseTo(0.18, 2);
    expect(toLinear('applelog', 0.4874)).toBeCloseTo(0.18, 2);
  });

  it('decodes PQ to nits (100 nits = code 0.508) and HLG reference white', () => {
    expect(toLinear('pq', 0.5081) * 203).toBeCloseTo(100, 0);
    expect(toLinear('pq', 1) * 203).toBeCloseTo(10000, -1);
    expect(toLinear('hlg', 0.75) * 203).toBeGreaterThan(150); // HLG 75% ≈ 203 nits on a 1000-nit display
    expect(toLinear('hlg', 0.75) * 203).toBeLessThan(260);
  });

  it('gamut matrices keep white white and Rec.2020 matches the published matrix', () => {
    for (const k of ['pq', 'slog3', 'vlog', 'logc', 'applelog'] as const) {
      const m = gamutMatrix(k);
      for (let r = 0; r < 3; r++) expect(m[r * 3] + m[r * 3 + 1] + m[r * 3 + 2]).toBeCloseTo(1, 4);
    }
    const m = gamutMatrix('pq');
    expect(m[0]).toBeCloseTo(1.6605, 3);
    expect(m[1]).toBeCloseTo(-0.5876, 3);
    expect(m[4]).toBeCloseTo(1.1329, 3);
  });

  it('rolls highlights off without clipping, and leaves the mids alone', () => {
    expect(shoulder(0.3)).toBe(0.3);
    expect(shoulder(1)).toBeLessThan(1);
    expect(shoulder(5)).toBeLessThan(1);
    expect(shoulder(5)).toBeGreaterThan(shoulder(2));
  });

  it('turns flat log grey into normal mid grey, and keeps neutral colours neutral', () => {
    const g = inputPixel('slog3', [420 / 1023, 420 / 1023, 420 / 1023]);
    expect(g[0]).toBeCloseTo(rec709(0.18), 2);
    expect(Math.abs(g[0] - g[2])).toBeLessThan(0.005);
    // log footage looks flat: its black is grey. After conversion, black is black.
    expect(inputPixel('slog3', [95 / 1023, 95 / 1023, 95 / 1023])[0]).toBeLessThan(0.02);
    expect(inputPixel('none', [0.2, 0.3, 0.4])).toEqual([0.2, 0.3, 0.4]);
  });

  it('HDR: paper white lands bright but below clipping, and specular highlights still fit', () => {
    const white = 0.58; // ≈ 203 nits in PQ
    const w = inputPixel('pq', [white, white, white]);
    expect(w[0]).toBeGreaterThan(0.75);
    expect(w[0]).toBeLessThan(1);
    const peak = inputPixel('pq', [0.75, 0.75, 0.75]); // ≈ 1000 nits
    expect(peak[0]).toBeGreaterThan(w[0]);
    expect(peak[0]).toBeLessThanOrEqual(1);
    // saturated HDR red stays red, not pink or clipped to white
    const red = inputPixel('pq', [0.6, 0.3, 0.3]);
    expect(red[0]).toBeGreaterThan(red[1] + 0.2);
  });
});

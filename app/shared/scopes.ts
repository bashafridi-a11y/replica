// Video scopes from a frame (RGBA, top row first): what colourists read instead of trusting a screen.
//   waveform   — brightness of every column, bottom black, top white
//   parade     — the same for red, green and blue side by side
//   vectorscope — colour: angle is the hue, distance from the centre the saturation
//   histogram  — how many pixels have each level, per channel
// Each returns an RGBA image `size` wide for a canvas. Pure.

export type ScopeKind = 'waveform' | 'parade' | 'vectorscope' | 'histogram';
export const SCOPE_W = 256;
export const SCOPE_H = 128;

const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Accumulate hits into a W×H grid, then light them up: more hits, brighter. */
function plot(w: number, h: number, hits: (add: (x: number, y: number, k: number) => void) => void, colours: [number, number, number][]): Uint8ClampedArray {
  const layers = colours.map(() => new Float32Array(w * h));
  hits((x, y, k) => {
    const xi = Math.min(w - 1, Math.max(0, Math.floor(x)));
    const yi = Math.min(h - 1, Math.max(0, Math.floor(y)));
    layers[k][yi * w + xi] += 1;
  });
  const out = new Uint8ClampedArray(w * h * 4);
  const max = Math.max(1, ...layers.map((l) => l.reduce((m, v) => (v > m ? v : m), 0)));
  for (let i = 0; i < w * h; i++) {
    let r = 0, g = 0, b = 0;
    layers.forEach((l, k) => {
      if (!l[i]) return;
      const v = Math.min(1, 0.25 + Math.sqrt(l[i] / max) * 1.5);
      r += colours[k][0] * v;
      g += colours[k][1] * v;
      b += colours[k][2] * v;
    });
    out[i * 4] = r;
    out[i * 4 + 1] = g;
    out[i * 4 + 2] = b;
    out[i * 4 + 3] = 255;
  }
  return out;
}

export function scope(kind: ScopeKind, rgba: Uint8Array | Uint8ClampedArray, w: number, h: number): { data: Uint8ClampedArray; w: number; h: number } {
  const W = SCOPE_W;
  const H = SCOPE_H;
  const each = (f: (x: number, r: number, g: number, b: number) => void) => {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      f(x, rgba[i], rgba[i + 1], rgba[i + 2]);
    }
  };
  if (kind === 'waveform') return { w: W, h: H, data: plot(W, H, (add) => each((x, r, g, b) => add((x / w) * W, H - 1 - (luma(r, g, b) / 255) * (H - 1), 0)), [[120, 255, 140]]) };
  if (kind === 'parade') {
    const third = W / 3;
    return { w: W, h: H, data: plot(W, H, (add) => each((x, r, g, b) => [r, g, b].forEach((v, k) => add(k * third + (x / w) * (third - 2), H - 1 - (v / 255) * (H - 1), k))), [[255, 70, 70], [70, 255, 90], [80, 130, 255]]) };
  }
  if (kind === 'vectorscope') {
    const S = H; // square
    const out = plot(S, S, (add) =>
      each((_x, r, g, b) => {
        const cb = -0.1146 * r - 0.3854 * g + 0.5 * b; // BT.709, -127..127
        const cr = 0.5 * r - 0.4542 * g - 0.0458 * b;
        add(S / 2 + (cb / 255) * S * 0.9, S / 2 - (cr / 255) * S * 0.9, 0);
      }), [[230, 230, 230]]);
    return { w: S, h: S, data: out };
  }
  // histogram: bars per level, channels added
  const counts = [new Float32Array(256), new Float32Array(256), new Float32Array(256)];
  each((_x, r, g, b) => {
    counts[0][r]++;
    counts[1][g]++;
    counts[2][b]++;
  });
  const max = Math.max(1, ...counts.map((c) => c.reduce((m, v) => (v > m ? v : m), 0)));
  const out = new Uint8ClampedArray(W * H * 4);
  for (let x = 0; x < W; x++) {
    const lv = Math.floor((x / W) * 256);
    for (let k = 0; k < 3; k++) {
      if (!counts[k][lv]) continue; // no pixels at this level: no bar
      const top = Math.round((1 - Math.sqrt(counts[k][lv] / max)) * (H - 1));
      for (let y = top; y < H; y++) out[(y * W + x) * 4 + k] = Math.min(255, out[(y * W + x) * 4 + k] + 200);
    }
    for (let y = 0; y < H; y++) out[(y * W + x) * 4 + 3] = 255;
  }
  return { w: W, h: H, data: out };
}

/** Where a colour lands on the vectorscope (fractions of its size), for the skin-tone line and tests. */
export function vectorPoint(r: number, g: number, b: number): [number, number] {
  const cb = -0.1146 * r - 0.3854 * g + 0.5 * b;
  const cr = 0.5 * r - 0.4542 * g - 0.0458 * b;
  return [0.5 + (cb / 255) * 0.9, 0.5 - (cr / 255) * 0.9];
}

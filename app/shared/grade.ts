// Colour grading beyond the sliders: curves (master + red/green/blue) and colour wheels (lift, gamma, gain), as in
// pro editors, plus auto colour from a frame. Pure; the shader applies the same maths (see `gradePixel`).

export type Pt = [number, number]; // input, output, 0..1
export interface Curves {
  master: Pt[];
  r: Pt[];
  g: Pt[];
  b: Pt[];
}
export type RGB = [number, number, number];
/** Each wheel: a colour push (-1..1 per channel; 0 = none). Lift moves the shadows, gamma the mids, gain the highlights. */
export interface Wheels {
  lift: RGB;
  gamma: RGB;
  gain: RGB;
}

export const LINEAR: Pt[] = [[0, 0], [1, 1]];
export const NO_CURVES: Curves = { master: LINEAR, r: LINEAR, g: LINEAR, b: LINEAR };
export const NO_WHEELS: Wheels = { lift: [0, 0, 0], gamma: [0, 0, 0], gain: [0, 0, 0] };

const isLinear = (pts: Pt[]) => pts.every(([x, y]) => Math.abs(x - y) < 1e-4);
export const curvesActive = (c?: Curves) => !!c && !(isLinear(c.master) && isLinear(c.r) && isLinear(c.g) && isLinear(c.b));
export const wheelsActive = (w?: Wheels) => !!w && [...w.lift, ...w.gamma, ...w.gain].some((v) => Math.abs(v) > 1e-4);

/**
 * A smooth curve through the points that never overshoots (monotone cubic, Fritsch–Carlson): pulling one point
 * doesn't make a ripple elsewhere. Returns `n` samples of the output over inputs 0..1.
 */
export function sampleCurve(points: Pt[], n = 256): Float32Array {
  const pts = [...points].sort((a, b) => a[0] - b[0]).filter((p, i, a) => i === 0 || p[0] - a[i - 1][0] > 1e-6);
  const out = new Float32Array(n);
  if (pts.length < 2) {
    out.fill(pts[0]?.[1] ?? 0);
    return out;
  }
  const k = pts.length;
  const d: number[] = [];
  for (let i = 0; i < k - 1; i++) d.push((pts[i + 1][1] - pts[i][1]) / (pts[i + 1][0] - pts[i][0]));
  const m: number[] = [d[0]];
  for (let i = 1; i < k - 1; i++) m.push(d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2);
  m.push(d[k - 2]);
  for (let i = 0; i < k - 1; i++) {
    if (d[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * a * d[i];
      m[i + 1] = t * b * d[i];
    }
  }
  for (let j = 0; j < n; j++) {
    const x = j / (n - 1);
    let y: number;
    if (x <= pts[0][0]) y = pts[0][1];
    else if (x >= pts[k - 1][0]) y = pts[k - 1][1];
    else {
      let i = 0;
      while (x > pts[i + 1][0]) i++;
      const h = pts[i + 1][0] - pts[i][0];
      const t = (x - pts[i][0]) / h;
      const t2 = t * t;
      const t3 = t2 * t;
      y = (2 * t3 - 3 * t2 + 1) * pts[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * pts[i + 1][1] + (t3 - t2) * h * m[i + 1];
    }
    out[j] = Math.min(1, Math.max(0, y));
  }
  return out;
}

/** The curves as a 256×1 RGBA texture: each colour channel through the master curve, then its own. */
export function curvesTexture(c: Curves): Uint8Array {
  const master = sampleCurve(c.master);
  const ch = [sampleCurve(c.r), sampleCurve(c.g), sampleCurve(c.b)];
  const out = new Uint8Array(256 * 4);
  for (let i = 0; i < 256; i++) {
    const m = master[i];
    for (let k = 0; k < 3; k++) out[i * 4 + k] = Math.round(ch[k][Math.round(m * 255)] * 255);
    out[i * 4 + 3] = 255;
  }
  return out;
}

/** The shader's wheel uniforms: out = (x·gain + lift·(1−x)) ^ (1/gamma), per channel. */
export function wheelUniforms(w: Wheels): { lift: RGB; gamma: RGB; gain: RGB } {
  return {
    lift: w.lift.map((v) => v * 0.25) as RGB,
    gamma: w.gamma.map((v) => Math.max(0.2, 1 + v * 0.6)) as RGB,
    gain: w.gain.map((v) => Math.max(0, 1 + v * 0.6)) as RGB,
  };
}

/** One pixel (0..1) through the wheels then the curves, exactly as the shader does it. */
export function gradePixel(rgb: RGB, w?: Wheels, c?: Curves): RGB {
  let out = [...rgb] as RGB;
  if (wheelsActive(w)) {
    const u = wheelUniforms(w!);
    out = out.map((x, k) => Math.pow(Math.min(1, Math.max(0, x * u.gain[k] + u.lift[k] * (1 - x))), 1 / u.gamma[k])) as RGB;
  }
  if (curvesActive(c)) {
    const t = curvesTexture(c!);
    out = out.map((x, k) => t[Math.min(255, Math.max(0, Math.round(x * 255))) * 4 + k] / 255) as RGB;
  }
  return out;
}

/** A colour push from a wheel's puck: angle (hue) and distance (0..1), plus brightness (−1..1). */
export function wheelFromPuck(angle: number, dist: number, brightness = 0): RGB {
  const d = Math.min(1, Math.max(0, dist));
  return [0, 1, 2].map((k) => d * Math.cos(angle - (k * 2 * Math.PI) / 3) * 0.66 + brightness) as RGB;
}
/** Back from a colour push to the puck (for drawing it). */
export function puckFromWheel(v: RGB): { angle: number; dist: number; brightness: number } {
  const brightness = (v[0] + v[1] + v[2]) / 3;
  const c = v.map((x) => x - brightness);
  // project on the three channel directions
  const x = (c[0] - 0.5 * c[1] - 0.5 * c[2]) / 0.99;
  const y = ((Math.sqrt(3) / 2) * (c[1] - c[2])) / 0.99;
  return { angle: Math.atan2(y, x), dist: Math.min(1, Math.hypot(x, y)), brightness };
}

/**
 * Auto colour from a frame (RGBA bytes): per-channel levels (darkest 0.5% to black, brightest 0.5% to white)
 * remove a colour cast and stretch the contrast. A channel with almost no range is left alone.
 */
export function autoCurves(rgba: Uint8Array | Uint8ClampedArray): Curves {
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  let n = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] < 8) continue;
    hist[0][rgba[i]]++;
    hist[1][rgba[i + 1]]++;
    hist[2][rgba[i + 2]]++;
    n++;
  }
  if (!n) return NO_CURVES;
  const pct = (h: Uint32Array, q: number) => {
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += h[v];
      if (acc >= q * n) return v / 255;
    }
    return 1;
  };
  const levels = (h: Uint32Array): Pt[] => {
    // guard against extremes: a nearly flat channel (fog, a plain wall) isn't stretched to noise
    const lo = Math.min(0.5, pct(h, 0.005));
    const hi = Math.max(0.5, pct(h, 0.995));
    return hi - lo < 0.2 ? LINEAR : [[lo, 0], [hi, 1]];
  };
  return { master: LINEAR, r: levels(hist[0]), g: levels(hist[1]), b: levels(hist[2]) };
}

/**
 * Colour match: curves that give `target`'s picture the levels and colour of `reference` (both RGBA bytes). Each
 * channel is matched at several points of its distribution (darkest to brightest), so shadows, mids and highlights
 * all line up; the result stays editable as ordinary curves.
 */
export function matchCurves(target: Uint8Array | Uint8ClampedArray, reference: Uint8Array | Uint8ClampedArray): Curves {
  const hists = (px: Uint8Array | Uint8ClampedArray) => {
    const h = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
    let n = 0;
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3] < 8) continue;
      h[0][px[i]]++;
      h[1][px[i + 1]]++;
      h[2][px[i + 2]]++;
      n++;
    }
    return { h, n };
  };
  const a = hists(target);
  const b = hists(reference);
  if (!a.n || !b.n) return NO_CURVES;
  const at = (h: Uint32Array, n: number, q: number) => {
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += h[v];
      if (acc >= q * n) return v / 255;
    }
    return 1;
  };
  const QS = [0.01, 0.1, 0.3, 0.5, 0.7, 0.9, 0.99];
  const channel = (k: number): Pt[] => {
    const pts: Pt[] = [[0, 0]];
    for (const q of QS) {
      const x = at(a.h[k], a.n, q);
      const y = at(b.h[k], b.n, q);
      if (x > pts[pts.length - 1][0] + 0.02 && x < 0.98) pts.push([x, Math.max(pts[pts.length - 1][1], y)]);
    }
    pts.push([1, 1]);
    return pts;
  };
  return { master: LINEAR, r: channel(0), g: channel(1), b: channel(2) };
}

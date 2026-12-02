// HDR and camera log footage: turn it into normal (Rec.709) pictures, so it looks right on the timeline and in the
// export. HDR video (PQ or HLG, as phones record) is recognised from the file; log footage (S-Log3, V-Log, LogC,
// Apple Log) is chosen per clip, because cameras rarely tag it. Pure; the shader does the same maths (`inputPixel`).
import { tk } from './tk';
import type { MediaAsset } from './types';

export type InputKind = 'none' | 'pq' | 'hlg' | 'slog3' | 'vlog' | 'logc' | 'applelog';
/** What a clip's "Camera / HDR" setting can be: automatic (from the file) or a fixed kind. */
export type InputSetting = 'auto' | InputKind;

export const INPUTS: { id: InputSetting; label: string }[] = [
  { id: 'auto', label: tk('Automatic') },
  { id: 'none', label: tk('Normal (Rec.709)') },
  { id: 'pq', label: tk('HDR (PQ / HDR10 / Dolby Vision)') },
  { id: 'hlg', label: tk('HDR (HLG)') },
  { id: 'slog3', label: tk('Sony S-Log3') },
  { id: 'vlog', label: tk('Panasonic V-Log') },
  { id: 'logc', label: tk('ARRI LogC3') },
  { id: 'applelog', label: tk('Apple Log') },
];
/** The shader's number for each kind. */
export const INPUT_CODE: Record<InputKind, number> = { none: 0, pq: 1, hlg: 2, slog3: 3, vlog: 4, logc: 5, applelog: 6 };

/** HDR transfer from ffprobe's `color_transfer`. */
export function hdrOf(transfer?: string): 'pq' | 'hlg' | undefined {
  if (transfer === 'smpte2084') return 'pq';
  if (transfer === 'arib-std-b67') return 'hlg';
  return undefined;
}

/** The kind a clip's setting means for its media. */
export function resolveInput(setting: InputSetting | undefined, asset?: Pick<MediaAsset, 'hdr'>): InputKind {
  if (setting && setting !== 'auto') return setting;
  return asset?.hdr ?? 'none';
}

// --- gamuts: RGB → Rec.709 matrices, worked out from each camera's primaries (all D65 white) ---
type Prim = [[number, number], [number, number], [number, number]];
const D65: [number, number] = [0.3127, 0.329];
const PRIMARIES: Record<'rec709' | 'rec2020' | 'sgamut3cine' | 'vgamut' | 'awg3', Prim> = {
  rec709: [[0.64, 0.33], [0.3, 0.6], [0.15, 0.06]],
  rec2020: [[0.708, 0.292], [0.17, 0.797], [0.131, 0.046]],
  sgamut3cine: [[0.766, 0.275], [0.225, 0.8], [0.089, -0.087]],
  vgamut: [[0.73, 0.28], [0.165, 0.84], [0.1, -0.03]],
  awg3: [[0.684, 0.313], [0.221, 0.848], [0.0861, -0.102]],
};
type M3 = number[]; // row-major 3×3

const mul = (a: M3, b: M3): M3 => {
  const o: M3 = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o.push(a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]);
  return o;
};
function inv(m: M3): M3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d].map((v) => v / det);
}
function toXYZ(p: Prim): M3 {
  const xyz = (x: number, y: number) => [x / y, 1, (1 - x - y) / y];
  const cols = p.map(([x, y]) => xyz(x, y));
  const P: M3 = [cols[0][0], cols[1][0], cols[2][0], cols[0][1], cols[1][1], cols[2][1], cols[0][2], cols[1][2], cols[2][2]];
  const W = xyz(...D65);
  const Pi = inv(P);
  const S = [0, 1, 2].map((r) => Pi[r * 3] * W[0] + Pi[r * 3 + 1] * W[1] + Pi[r * 3 + 2] * W[2]);
  return P.map((v, k) => v * S[k % 3]);
}
const gamut = (from: keyof typeof PRIMARIES): M3 => mul(inv(toXYZ(PRIMARIES.rec709)), toXYZ(PRIMARIES[from]));
const GAMUT: Record<InputKind, M3> = {
  none: [1, 0, 0, 0, 1, 0, 0, 0, 1],
  pq: gamut('rec2020'),
  hlg: gamut('rec2020'),
  slog3: gamut('sgamut3cine'),
  vlog: gamut('vgamut'),
  logc: gamut('awg3'),
  applelog: gamut('rec2020'),
};
/** The gamut matrix (row-major) into Rec.709. */
export const gamutMatrix = (k: InputKind): M3 => GAMUT[k];

// --- transfer curves: code value (0..1) → linear light, where 1.0 = diffuse white (HDR) or scene reflectance (log) ---
const REF_WHITE = 203; // nits of HDR "paper white" (BT.2408)
export function toLinear(k: InputKind, x: number): number {
  switch (k) {
    case 'pq': {
      const m1 = 0.1593017578125, m2 = 78.84375, c1 = 0.8359375, c2 = 18.8515625, c3 = 18.6875;
      const p = Math.pow(Math.max(x, 0), 1 / m2);
      return (10000 * Math.pow(Math.max(p - c1, 0) / (c2 - c3 * p), 1 / m1)) / REF_WHITE;
    }
    case 'hlg': {
      const a = 0.17883277, b = 0.28466892, c = 0.55991073;
      const s = x <= 0.5 ? (x * x) / 3 : (Math.exp((x - c) / a) + b) / 12;
      return (1000 * Math.pow(s, 1.2)) / REF_WHITE; // 1000-nit display, system gamma 1.2
    }
    case 'slog3':
      return x >= 171.2102946929 / 1023 ? Math.pow(10, (x * 1023 - 420) / 261.5) * 0.19 - 0.01 : ((x * 1023 - 95) * 0.01125) / (171.2102946929 - 95);
    case 'vlog':
      return x < 0.181 ? (x - 0.125) / 5.6 : Math.pow(10, (x - 0.598206) / 0.241514) - 0.00873;
    case 'logc':
      return x > 0.149658 ? (Math.pow(10, (x - 0.385537) / 0.24719) - 0.052272) / 5.555556 : (x - 0.092809) / 5.367655;
    case 'applelog': {
      const R0 = -0.05641088, c = 47.28711236, b = 0.00964052, g = 0.08550479, be = 0.69336945;
      const Pt = c * (0.01 - R0) ** 2;
      return x >= Pt ? Math.pow(2, (x - be) / g) - b : x > 0 ? Math.sqrt(x / c) + R0 : R0;
    }
    default:
      return x;
  }
}

/** Highlights roll off softly instead of clipping: straight up to `KNEE`, then a curve that never reaches past 1. */
const KNEE = 0.55;
export function shoulder(m: number): number {
  if (m <= KNEE) return m;
  return KNEE + (1 - KNEE) * Math.tanh((m - KNEE) / (1 - KNEE));
}
/** Rec.709 camera curve (linear → code value). */
export const rec709 = (v: number) => (v < 0.018 ? 4.5 * v : 1.099 * Math.pow(v, 0.45) - 0.099);
/** Log footage is exposed so 18% grey sits in the middle; HDR's paper white is brighter than SDR's, so scale down. */
const GAIN: Record<InputKind, number> = { none: 1, pq: 0.8, hlg: 0.8, slog3: 1, vlog: 1, logc: 1, applelog: 1 };
export const inputGain = (k: InputKind) => GAIN[k];

/** One pixel (0..1 code values) to Rec.709, exactly as the shader does it. */
export function inputPixel(k: InputKind, rgb: [number, number, number]): [number, number, number] {
  if (k === 'none') return rgb;
  const lin = rgb.map((v) => toLinear(k, v));
  const M = GAMUT[k];
  const g = GAIN[k];
  const out = [0, 1, 2].map((r) => Math.max(0, (M[r * 3] * lin[0] + M[r * 3 + 1] * lin[1] + M[r * 3 + 2] * lin[2]) * g));
  // the roll-off works on the brightest channel, so colours keep their hue as they get brighter
  const m = Math.max(out[0], out[1], out[2], 1e-6);
  const s = shoulder(m) / m;
  return out.map((v) => Math.min(1, Math.max(0, rec709(v * s)))) as [number, number, number];
}

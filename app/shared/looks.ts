// Built-in filters ("looks"), effects and transitions: names and parameters.
// Original presets; the shaders that render them live in src/lib/gl/.

import type { ColorAdjust, EffectType, TransitionType } from './types';

export const NEUTRAL: ColorAdjust = { exposure: 0, contrast: 0, saturation: 0, temperature: 0, tint: 0, highlights: 0, shadows: 0, vignette: 0, sharpen: 0 };

export interface Look {
  id: string;
  name: string;
  adjust: Partial<ColorAdjust>;
  mono?: boolean; // convert to black and white first
  fade?: number; // lift blacks 0..1
  tone?: [number, number, number]; // multiply tint
}

export const FILTERS: Look[] = [
  { id: 'vivid', name: 'Vivid', adjust: { saturation: 0.35, contrast: 0.15 } },
  { id: 'warm', name: 'Golden', adjust: { temperature: 0.45, saturation: 0.1, highlights: 0.1 } },
  { id: 'cool', name: 'Glacier', adjust: { temperature: -0.45, tint: -0.05, contrast: 0.05 } },
  { id: 'film', name: 'Film', adjust: { contrast: -0.1, saturation: -0.15 }, fade: 0.12, tone: [1.03, 1.0, 0.94] },
  { id: 'noir', name: 'Noir', adjust: { contrast: 0.35, shadows: -0.2 }, mono: true },
  { id: 'silver', name: 'Silver', adjust: { contrast: -0.05 }, mono: true, fade: 0.1 },
  { id: 'teal', name: 'Teal & Orange', adjust: { saturation: 0.15, contrast: 0.1 }, tone: [1.06, 0.98, 0.95] },
  { id: 'faded', name: 'Faded', adjust: { saturation: -0.3, contrast: -0.2 }, fade: 0.18 },
  { id: 'punch', name: 'Punch', adjust: { contrast: 0.3, saturation: 0.25, shadows: -0.1 } },
  { id: 'dream', name: 'Dream', adjust: { exposure: 0.1, contrast: -0.2, saturation: -0.05, highlights: 0.2 }, tone: [1.04, 0.98, 1.04] },
  { id: 'night', name: 'Night', adjust: { exposure: -0.2, temperature: -0.35, saturation: -0.2 }, tone: [0.92, 0.98, 1.08] },
  { id: 'retro', name: 'Retro', adjust: { saturation: -0.1, temperature: 0.25, contrast: 0.05 }, fade: 0.08, tone: [1.05, 0.98, 0.88] },
];

export const EFFECTS: { type: EffectType; name: string }[] = [
  { type: 'blur', name: 'Blur' },
  { type: 'vignette', name: 'Vignette' },
  { type: 'blackWhite', name: 'Black & white' },
  { type: 'sepia', name: 'Sepia' },
  { type: 'rgbSplit', name: 'RGB split' },
  { type: 'glitch', name: 'Glitch' },
  { type: 'shake', name: 'Shake' },
  { type: 'zoomPulse', name: 'Zoom pulse' },
  { type: 'flash', name: 'Flash' },
  { type: 'grain', name: 'Film grain' },
  { type: 'vhs', name: 'VHS' },
  { type: 'mirror', name: 'Mirror' },
  { type: 'pixelate', name: 'Pixelate' },
  { type: 'invert', name: 'Invert' },
];

export const TRANSITIONS: { type: TransitionType; name: string }[] = [
  { type: 'dissolve', name: 'Dissolve' },
  { type: 'fadeBlack', name: 'Dip to black' },
  { type: 'fadeWhite', name: 'Dip to white' },
  { type: 'wipeLeft', name: 'Wipe left' },
  { type: 'wipeRight', name: 'Wipe right' },
  { type: 'wipeUp', name: 'Wipe up' },
  { type: 'wipeDown', name: 'Wipe down' },
  { type: 'slideLeft', name: 'Slide left' },
  { type: 'slideRight', name: 'Slide right' },
  { type: 'pushLeft', name: 'Push left' },
  { type: 'pushRight', name: 'Push right' },
  { type: 'zoomIn', name: 'Zoom' },
  { type: 'circle', name: 'Circle' },
  { type: 'blur', name: 'Blur' },
];

export const BLEND_MODES = ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'add', 'difference', 'softLight'] as const;

/** Parse an Adobe/Resolve .cube 3D LUT into RGBA8 data (size³ texels, r fastest). */
export function parseCube(text: string): { size: number; data: Uint8Array } {
  let size = 0;
  const vals: number[] = [];
  let dmin = [0, 0, 0];
  let dmax = [1, 1, 1];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    const key = parts[0].toUpperCase();
    if (key === 'LUT_3D_SIZE') size = Number(parts[1]);
    else if (key === 'DOMAIN_MIN') dmin = parts.slice(1, 4).map(Number);
    else if (key === 'DOMAIN_MAX') dmax = parts.slice(1, 4).map(Number);
    else if (/^[-\d.]/.test(parts[0]) && parts.length >= 3) vals.push(Number(parts[0]), Number(parts[1]), Number(parts[2]));
  }
  if (!size || size < 2 || size > 128) throw new Error('Not a 3D .cube LUT (missing LUT_3D_SIZE)');
  if (vals.length !== size ** 3 * 3) throw new Error(`LUT has ${vals.length / 3} entries, expected ${size ** 3}`);
  const data = new Uint8Array(size ** 3 * 4);
  for (let i = 0; i < size ** 3; i++) {
    for (let c = 0; c < 3; c++) {
      const v = (vals[i * 3 + c] - dmin[c]) / (dmax[c] - dmin[c] || 1);
      data[i * 4 + c] = Math.round(Math.min(1, Math.max(0, v)) * 255);
    }
    data[i * 4 + 3] = 255;
  }
  return { size, data };
}

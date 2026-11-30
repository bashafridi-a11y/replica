// Text measuring and rasterising. The WebGL compositor turns the raster into a texture,
// so preview and export draw text identically.
import type { TextStyle } from '../../shared/types';

const LINE = 1.2;

import { FALLBACK_FONTS } from './fonts';

const families = (s: TextStyle) => [s.fontFamily, ...FALLBACK_FONTS.filter((f) => f !== s.fontFamily)].map((f) => `"${f}"`).join(', ');
export const fontCss = (s: TextStyle) => `${s.italic ? 'italic ' : ''}${s.bold ? 700 : 400} ${s.fontSize}px ${families(s)}, sans-serif`;

const loading = new Map<string, Promise<unknown>>();
/**
 * True when every glyph this text needs is loaded. Fonts are split by unicode range and fetched on demand,
 * so a caption in a new script starts a load and returns false; `onReady` runs when it lands.
 */
export function glyphsReady(s: TextStyle, onReady?: () => void): boolean {
  const font = fontCss({ ...s, fontSize: 32 });
  const text = s.content || ' ';
  if (document.fonts.check(font, text)) return true;
  const key = `${font}|${text}`;
  if (!loading.has(key)) loading.set(key, document.fonts.load(font, text).catch(() => []).then(() => onReady?.()));
  return false;
}

/** Load every glyph a project's text needs (export waits for this). */
export async function loadGlyphs(styles: TextStyle[]): Promise<void> {
  await Promise.all(styles.map((s) => document.fonts.load(fontCss({ ...s, fontSize: 32 }), s.content || ' ').catch(() => [])));
}

let measureCtx: CanvasRenderingContext2D | null = null;
export function measureText(s: TextStyle): { w: number; h: number; lines: string[]; widths: number[] } {
  measureCtx ??= document.createElement('canvas').getContext('2d')!;
  measureCtx.font = fontCss(s);
  const lines = (s.content || ' ').split('\n');
  const widths = lines.map((l) => measureCtx!.measureText(l || ' ').width);
  const pad = s.background ? s.fontSize * 0.3 : s.strokeWidth;
  return { w: Math.max(...widths) + pad * 2, h: lines.length * s.fontSize * LINE + pad * 2, lines, widths };
}

/**
 * Rasterise a text style centred on a transparent canvas, `k` output px per canvas px.
 * `reveal` (0..1) shows that fraction of characters, keeping the full layout (typewriter).
 */
export function rasterText(s: TextStyle, reveal: number, k: number, target?: HTMLCanvasElement, activeWord = -1): HTMLCanvasElement {
  const m = measureText(s);
  const c = target ?? document.createElement('canvas');
  c.width = Math.max(2, Math.ceil(m.w * k) + 4);
  c.height = Math.max(2, Math.ceil(m.h * k) + 4);
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.save();
  ctx.translate(c.width / 2, c.height / 2);
  ctx.scale(k, k);
  ctx.font = fontCss(s);
  ctx.textBaseline = 'middle';
  ctx.textAlign = s.align;
  const lh = s.fontSize * LINE;
  const top = -((m.lines.length - 1) * lh) / 2;
  const maxW = Math.max(...m.widths);
  const ax = s.align === 'left' ? -maxW / 2 : s.align === 'right' ? maxW / 2 : 0;
  if (s.background) {
    ctx.fillStyle = s.background;
    ctx.beginPath();
    ctx.roundRect(-m.w / 2, -m.h / 2, m.w, m.h, s.fontSize * 0.18);
    ctx.fill();
  }
  const total = m.lines.reduce((n, l) => n + l.length, 0);
  let budget = reveal >= 1 ? Number.POSITIVE_INFINITY : Math.floor(reveal * total);
  let wordBase = 0;
  m.lines.forEach((full, i) => {
    if (budget <= 0) return;
    const line = full.slice(0, budget);
    budget -= full.length;
    // keep alignment of a partial line identical to the full one
    let x = ax;
    if (line.length < full.length) {
      const wFull = ctx.measureText(full).width;
      if (s.align === 'center') x = -wFull / 2;
      else if (s.align === 'right') x = ax - wFull;
      ctx.textAlign = 'left';
    }
    const y = top + i * lh;
    if (s.shadow) {
      ctx.shadowColor = 'rgba(0,0,0,0.6)';
      ctx.shadowBlur = s.fontSize * 0.08 * k;
      ctx.shadowOffsetY = s.fontSize * 0.04 * k;
    }
    if (s.strokeWidth > 0) {
      ctx.lineJoin = 'round';
      ctx.lineWidth = s.strokeWidth * 2;
      ctx.strokeStyle = s.strokeColor;
      ctx.strokeText(line, x, y);
      ctx.shadowColor = 'transparent';
    }
    ctx.fillStyle = s.color;
    ctx.fillText(line, x, y);
    ctx.shadowColor = 'transparent';
    // caption highlight: repaint the word being spoken in the highlight colour
    if (s.highlight && activeWord >= 0) {
      const words = line.split(/(\s+)/);
      let idx = wordBase;
      let prefix = '';
      const lineW = ctx.measureText(line).width;
      const left = s.align === 'center' ? x - lineW / 2 : s.align === 'right' ? x - lineW : x;
      for (const part of words) {
        if (part.trim()) {
          if (idx === activeWord) {
            ctx.textAlign = 'left';
            const wx = left + ctx.measureText(prefix).width;
            if (s.strokeWidth > 0) ctx.strokeText(part, wx, y);
            ctx.fillStyle = s.highlight;
            ctx.fillText(part, wx, y);
          }
          idx++;
        }
        prefix += part;
      }
    }
    wordBase += line.split(/\s+/).filter(Boolean).length;
    ctx.textAlign = s.align;
  });
  ctx.restore();
  return c;
}

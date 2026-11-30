// The one text renderer: used by the preview and to rasterise text layers for export.
import type { Canvas, Clip, TextStyle } from '../../shared/types';

const LINE = 1.2;

export const fontCss = (s: TextStyle) => `${s.italic ? 'italic ' : ''}${s.bold ? 700 : 400} ${s.fontSize}px "${s.fontFamily}"`;

let measureCtx: CanvasRenderingContext2D | null = null;
export function measureText(s: TextStyle): { w: number; h: number; lines: string[]; widths: number[] } {
  measureCtx ??= document.createElement('canvas').getContext('2d')!;
  measureCtx.font = fontCss(s);
  const lines = (s.content || ' ').split('\n');
  const widths = lines.map((l) => measureCtx!.measureText(l || ' ').width);
  const pad = s.background ? s.fontSize * 0.3 : s.strokeWidth;
  return { w: Math.max(...widths) + pad * 2, h: lines.length * s.fontSize * LINE + pad * 2, lines, widths };
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
}

/** Draws centred on the clip's transform. Canvas coordinates are project canvas px. */
export function drawText(ctx: CanvasRenderingContext2D, clip: Clip, canvas: Canvas) {
  const s = clip.text;
  if (!s) return;
  const m = measureText(s);
  const { x, y, scale, rotation, flipH, flipV } = clip.transform;
  ctx.save();
  ctx.globalAlpha = clip.opacity;
  ctx.translate(canvas.width / 2 + x, canvas.height / 2 + y);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.scale(scale * (flipH ? -1 : 1), scale * (flipV ? -1 : 1));
  ctx.font = fontCss(s);
  ctx.textBaseline = 'middle';
  ctx.textAlign = s.align;
  const lh = s.fontSize * LINE;
  const top = -((m.lines.length - 1) * lh) / 2;
  const ax = s.align === 'left' ? -m.w / 2 + (m.w - Math.max(...m.widths)) / 2 : s.align === 'right' ? m.w / 2 - (m.w - Math.max(...m.widths)) / 2 : 0;
  if (s.background) {
    ctx.fillStyle = s.background;
    roundRect(ctx, -m.w / 2, -m.h / 2, m.w, m.h, s.fontSize * 0.18);
  }
  m.lines.forEach((line, i) => {
    const ly = top + i * lh;
    if (s.shadow) {
      ctx.shadowColor = 'rgba(0,0,0,0.6)';
      ctx.shadowBlur = s.fontSize * 0.08;
      ctx.shadowOffsetY = s.fontSize * 0.04;
    }
    if (s.strokeWidth > 0) {
      ctx.lineJoin = 'round';
      ctx.lineWidth = s.strokeWidth * 2;
      ctx.strokeStyle = s.strokeColor;
      ctx.strokeText(line, ax, ly);
      ctx.shadowColor = 'transparent';
    }
    ctx.fillStyle = s.color;
    ctx.fillText(line, ax, ly);
    ctx.shadowColor = 'transparent';
  });
  ctx.restore();
}

/** Full-canvas transparent PNG of one text clip, for the export graph. */
export function renderTextPng(clip: Clip, canvas: Canvas): string {
  const c = document.createElement('canvas');
  c.width = canvas.width;
  c.height = canvas.height;
  drawText(c.getContext('2d')!, clip, canvas);
  return c.toDataURL('image/png');
}

/**
 * Rasterise a text style centred on a transparent canvas, `k` output px per canvas px.
 * `reveal` (0..1) shows that fraction of characters, keeping the full layout (typewriter).
 */
export function rasterText(s: TextStyle, reveal: number, k: number, target?: HTMLCanvasElement): HTMLCanvasElement {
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
    ctx.textAlign = s.align;
  });
  ctx.restore();
  return c;
}

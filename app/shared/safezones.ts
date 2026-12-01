// Where TikTok, Reels and Shorts draw their own buttons, names and captions over a vertical video.
// Approximate: each app changes its layout now and then, and it varies by device. Fractions of the frame.
import type { Project } from './types';

export interface SafeZone {
  id: 'tiktok' | 'reels' | 'shorts';
  name: string;
  top: number; // covered by the top bar
  bottom: number; // covered by name, caption and music line
  right: number; // covered by the like/comment/share column
  left: number; // small margin
}

export const SAFE_ZONES: SafeZone[] = [
  { id: 'tiktok', name: 'TikTok', top: 0.11, bottom: 0.22, right: 0.15, left: 0.05 },
  { id: 'reels', name: 'Instagram Reels', top: 0.12, bottom: 0.24, right: 0.14, left: 0.05 },
  { id: 'shorts', name: 'YouTube Shorts', top: 0.1, bottom: 0.2, right: 0.14, left: 0.05 },
];

/** Rough box of a text clip on the canvas, from its style (canvas px). Good enough to warn; not for drawing. */
export function textBox(p: Project, c: Project['tracks'][number]['clips'][number]): { x0: number; x1: number; y0: number; y1: number } | null {
  if (!c.text) return null;
  const s = c.text;
  const lines = (s.content || ' ').split('\n');
  const k = c.transform.scale;
  // per-character width, calibrated on the rendered Punch style (bold Montserrat capitals measured 0.78 em a character
  // including word spacing) and erring wide, plus the extra word spacing of popped styles
  const charW = s.fontSize * (s.fontFamily === 'Bebas Neue' ? 0.45 : s.uppercase || s.bold ? 0.75 : 0.58) + (s.pop ? s.fontSize * 0.05 : 0);
  const w = Math.min(Math.max(...lines.map((l) => l.length)) * charW, s.maxWidth ?? Infinity) * k;
  const h = lines.length * s.fontSize * 1.2 * k;
  const cx = p.canvas.width / 2 + c.transform.x;
  const cy = p.canvas.height / 2 + c.transform.y;
  return { x0: cx - w / 2, x1: cx + w / 2, y0: cy - h / 2, y1: cy + h / 2 };
}

/** Text clips (titles, captions) that the app's own interface would cover. */
export function coveredText(p: Project, z: SafeZone): { clipId: string; where: 'top' | 'bottom' | 'right' | 'left'; text: string }[] {
  const W = p.canvas.width;
  const H = p.canvas.height;
  const out: { clipId: string; where: 'top' | 'bottom' | 'right' | 'left'; text: string }[] = [];
  for (const t of p.tracks) {
    if (t.kind !== 'text' || t.hidden) continue;
    for (const c of t.clips) {
      const b = textBox(p, c);
      if (!b) continue;
      const where = b.y1 > H * (1 - z.bottom) ? 'bottom' : b.y0 < H * z.top ? 'top' : b.x1 > W * (1 - z.right) ? 'right' : b.x0 < W * z.left ? 'left' : null;
      if (where) out.push({ clipId: c.id, where, text: c.text!.content.slice(0, 40) });
    }
  }
  return out;
}

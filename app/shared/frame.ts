// What to draw at time t: a pure description consumed by the WebGL compositor
// (preview and export) and by the main process (which frames to decode for export).

import { expandCompounds } from './compound';
import { audioSilencedBySpeed, visualAt, sourceTime } from './anim';
import { activeAreas, type EraseArea } from './erase';
import { aiAreas, eraseKey } from './inpaint';
import { hasFigure, hasRetouch, type Figure, type Retouch } from './retouch';
import { activeWord } from './captions';
import { assetOf, clipEnd } from './timeline';
import { resolveInput, type InputKind } from './hdr';
import { censorAt } from './tracker';
import type { BlendMode, Chroma, Clip, ColorAdjust, Effect, MediaAsset, Mask, Project, Track, Transition } from './types';

export interface LayerDesc {
  clipId: string;
  kind: 'media' | 'text';
  localMs: number;
  // media
  assetId?: string;
  file?: string; // file to read for this frame (original or a variant)
  sourceMs?: number; // time in `file`
  srcW: number;
  srcH: number;
  crop: { x: number; y: number; w: number; h: number }; // normalised source rect
  // placement on the canvas (canvas px); text sizes are measured by the renderer
  cx: number;
  cy: number;
  scale: number;
  rotation: number;
  flipH: boolean;
  flipV: boolean;
  opacity: number;
  reveal: number;
  blend: BlendMode;
  color?: ColorAdjust;
  input?: InputKind; // HDR / camera log to Rec.709, first thing in the shader
  censor?: { x: number; y: number; w: number; h: number; kind: 'blur' | 'pixelate'; amount: number }; // tracked blur, source uv
  filter?: { id: string; intensity: number };
  lut?: { id: string; intensity: number };
  mask?: Mask;
  chroma?: Chroma;
  matte?: { file: string; ms: number }; // background removal: alpha from a matte video
  look?: { face?: { file: string; ms: number }; pose?: { file: string; ms: number }; retouch?: Retouch; figure?: Figure }; // face retouch, body shape
  erase?: { areas: EraseArea[]; plate?: string }; // magic eraser (plate: the clip's empty-scene picture)
  activeWord?: number; // captions with a highlight colour
}

export type FrameItem =
  | { type: 'layer'; layer: LayerDesc }
  | { type: 'transition'; a: LayerDesc; b: LayerDesc; transition: Transition; progress: number }
  | { type: 'effect'; clipId: string; effect: Effect; localMs: number };

export interface FrameDesc {
  t: number;
  background: string;
  items: FrameItem[];
}

/** Which file holds the picture for a clip, and the time in it. */
export function videoSource(a: MediaAsset, c: Clip, localMs: number): { file: string; ms: number; fallback: boolean } {
  const fwd = sourceTime(c, localMs);
  if (c.reversed) {
    const rev = a.variants?.reversed;
    if (rev) return { file: rev, ms: Math.max(0, a.durationMs - fwd), fallback: false };
    return { file: a.path, ms: fwd, fallback: true };
  }
  if (c.stabilize && a.variants?.stabilized) return { file: a.variants.stabilized, ms: fwd, fallback: false };
  // smooth slow motion: the copy with in-between frames, same timing as the original
  if (c.smoothSlow && !c.stabilize && a.variants?.smooth) return { file: a.variants.smooth, ms: fwd, fallback: false };
  return { file: a.path, ms: fwd, fallback: !!c.stabilize };
}

/** Which file holds the sound for a clip, and where its range starts (forward in that file). */
export function audioSource(a: MediaAsset, c: Clip): { file: string; inMs: number } {
  const span = sourceTime(c, c.durationMs) - c.inMs;
  if (c.reversed && a.variants?.reversed) return { file: a.variants.reversed, inMs: Math.max(0, a.durationMs - c.inMs - span) };
  if (c.denoise && a.variants?.denoised) return { file: a.variants.denoised, inMs: c.inMs };
  return { file: a.path, inMs: c.inMs };
}

export const hasSound = (track: Track, c: Clip, a: MediaAsset | undefined) =>
  !!a && a.hasAudio && a.kind !== 'image' && !track.muted && !audioSilencedBySpeed(c);

function layerFor(p: Project, track: Track, c: Clip, t: number): LayerDesc | null {
  const local = t - c.startMs;
  const v = visualAt(c, local, p.canvas.width, p.canvas.height);
  const base = {
    clipId: c.id,
    localMs: local,
    cx: p.canvas.width / 2 + v.x,
    cy: p.canvas.height / 2 + v.y,
    scale: v.scale,
    rotation: v.rotation,
    flipH: c.transform.flipH,
    flipV: c.transform.flipV,
    opacity: v.opacity,
    reveal: v.reveal,
    blend: c.blend ?? 'normal',
    color: c.color,
    filter: c.filter,
    lut: c.lut,
    mask: c.mask,
    chroma: c.chroma,
  };
  if (c.kind === 'text') {
    const hl = c.caption && c.text?.highlight ? activeWord(c, local) : undefined;
    return { ...base, kind: 'text', srcW: 0, srcH: 0, crop: { x: 0, y: 0, w: 1, h: 1 }, ...(hl !== undefined ? { activeWord: hl } : {}) };
  }
  const a = assetOf(p, c);
  if (!a || !a.hasVideo || a.status === 'offline' || c.audioOnly || track.kind === 'audio') return null;
  // AI eraser: a processed copy of the source replaces it while its areas still match (made from forward, unstabilised frames)
  const ai = aiAreas(c);
  const baked = ai.length && c.eraseBaked && c.eraseBaked.key === eraseKey(ai) && !c.reversed && !c.stabilize ? c.eraseBaked.file : null;
  const src = baked ? { file: baked, ms: a.kind === 'image' ? 0 : sourceTime(c, local) } : a.kind === 'image' ? { file: a.path, ms: 0 } : videoSource(a, c, local);
  const { l, t: ct, r, b } = c.crop;
  // the matte is made from the original frames, so it can't follow a stabilised copy
  const matte = c.removeBg && a.variants?.matte && !c.stabilize && a.kind === 'video' ? { file: a.variants.matte, ms: sourceTime(c, local) } : undefined;
  // face retouch and body shape read landmark tracks made from the original frames (like the matte)
  const ms = a.kind === 'image' ? 0 : sourceTime(c, local);
  const face = hasRetouch(c.retouch) && a.variants?.face && !c.stabilize ? { file: a.variants.face, ms } : undefined;
  const pose = hasFigure(c.figure) && a.variants?.pose && !c.stabilize ? { file: a.variants.pose, ms } : undefined;
  const look = face || pose ? { ...(face ? { face, retouch: c.retouch } : {}), ...(pose ? { pose, figure: c.figure } : {}) } : undefined;
  // magic eraser: areas filled from the empty-scene picture (made from the original frames) or their surroundings
  // AI areas already in the processed copy are skipped; unprocessed (or changed) ones preview as Fill
  const areas = c.stabilize ? [] : activeAreas(c).filter((e) => !(baked && e.method === 'ai')).map((e) => (e.method === 'ai' ? { ...e, method: 'fill' as const } : e));
  const erase = areas.length ? { areas, ...(a.variants?.plate && a.kind === 'video' ? { plate: a.variants.plate } : {}) } : undefined;
  const input = resolveInput(c.colorInput, a);
  const cz = censorAt(c, local);
  return {
    ...(cz ? { censor: { ...cz, kind: c.censor!.kind, amount: c.censor!.amount ?? 0.6 } } : {}),
    ...(input !== 'none' ? { input } : {}),
    ...base,
    ...(matte ? { matte } : {}),
    ...(look ? { look } : {}),
    ...(erase ? { erase } : {}),
    kind: 'media',
    assetId: a.id,
    file: src.file,
    sourceMs: src.ms,
    srcW: a.width,
    srcH: a.height,
    crop: { x: l, y: ct, w: Math.max(0.01, 1 - l - r), h: Math.max(0.01, 1 - ct - b) },
  };
}

export function describeFrame(project: Project, t: number): FrameDesc {
  const p = expandCompounds(project); // compound clips play the clips inside them
  const items: FrameItem[] = [];
  for (const track of p.tracks) {
    if (track.hidden || track.kind === 'audio') continue;
    if (track.kind === 'effect') {
      for (const c of track.clips)
        if (c.effect && t >= c.startMs && t < clipEnd(c)) items.push({ type: 'effect', clipId: c.id, effect: c.effect, localMs: t - c.startMs });
      continue;
    }
    const clips = track.clips;
    for (let i = 0; i < clips.length; i++) {
      const c = clips[i];
      if (t < c.startMs || t >= clipEnd(c)) continue;
      // inside a transition window: the next main clip overlaps this one
      if (track.kind === 'main' && c.transition) {
        const next = clips[i + 1];
        if (next && t >= next.startMs) {
          const a = layerFor(p, track, c, t);
          const b = layerFor(p, track, next, t);
          if (a && b) items.push({ type: 'transition', a, b, transition: c.transition, progress: (t - next.startMs) / c.transition.durationMs });
          else if (a || b) items.push({ type: 'layer', layer: (a ?? b)! });
          i++; // `next` is consumed
          continue;
        }
      }
      // the right half of a transition was handled with its left neighbour
      if (track.kind === 'main' && i > 0 && clips[i - 1].transition && t < clipEnd(clips[i - 1])) continue;
      const l = layerFor(p, track, c, t);
      if (l) items.push({ type: 'layer', layer: l });
    }
  }
  return { t, background: p.canvas.background, items };
}

/** Every media layer in a frame (including both sides of transitions). */
export function frameLayers(f: FrameDesc): LayerDesc[] {
  const out: LayerDesc[] = [];
  for (const it of f.items) {
    if (it.type === 'layer') out.push(it.layer);
    else if (it.type === 'transition') out.push(it.a, it.b);
  }
  return out;
}

/** A stable key for a decoded source: one reader per clip and file. */
export const sourceKey = (l: LayerDesc) => `${l.clipId}|${l.file}`;

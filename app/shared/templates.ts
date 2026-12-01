// Templates: a project whose media clips point at "slot:N" placeholders.
// Built-in templates are original designs built with the normal timeline operations.

import { tk } from './tk';
import { addAssets, baseClip, clipFromAsset, defaultTextStyle, finalize, mainTrack, newProject, placeClips, setTransition, uid, updateClip } from './timeline';
import type { Clip, MediaAsset, Project, TemplateInfo, TextStyle, TransitionType } from './types';

type Region = { x: number; y: number; w: number; h: number }; // fractions of the canvas
interface SlotMeta {
  kind: 'video' | 'image';
  durationMs: number;
  label: string;
  region?: Region;
}

const slotAsset = (i: number): MediaAsset => ({
  id: `slot:${i}`, kind: 'image', path: '', name: `Slot ${i + 1}`, durationMs: 0, width: 1920, height: 1080, fps: 30,
  hasAudio: false, hasVideo: true, codec: 'slot', sizeBytes: 0, status: 'ok',
});

const text = (content: string, s: Partial<TextStyle>): Clip => baseClip({ kind: 'text', durationMs: 1000, text: { ...defaultTextStyle(), ...s, content } });

function build(name: string, description: string, w: number, h: number, slots: SlotMeta[], make: (p: Project) => Project): TemplateInfo {
  let p = newProject({ id: `tpl_${name.toLowerCase().replace(/\W+/g, '_')}`, name, width: w, height: h, fps: 30 });
  p = addAssets(p, slots.map((_, i) => slotAsset(i)));
  p = make(p);
  p = { ...p, assets: p.assets.filter((a) => !a.id.startsWith('slot:')) };
  return { id: p.id, name, description, builtIn: true, width: w, height: h, slots: slots.map(({ kind, durationMs, label, region }) => ({ kind, durationMs, label, ...(region ? { region } : {}) })), project: p };
}

/** Place slot clips on the main track with a transition between each. */
function mainSequence(p: Project, n: number, ms: number, transition: TransitionType | null, tweak?: (c: Clip, i: number) => void): Project {
  const clips = Array.from({ length: n }, (_, i) => {
    const c = { ...clipFromAsset(slotAsset(i)), durationMs: ms };
    tweak?.(c, i);
    return c;
  });
  p = placeClips(p, clips, 0, mainTrack(p).id);
  if (transition) for (const c of mainTrack(p).clips.slice(0, -1)) p = setTransition(p, c.id, { type: transition, durationMs: 400 });
  return p;
}

const timelineEnd = (p: Project) => Math.max(...p.tracks.flatMap((t) => t.clips.map((c) => c.startMs + c.durationMs)));

export const BUILT_IN_TEMPLATES: TemplateInfo[] = [
  build(tk('Three-shot reel'), tk('Three quick shots with zoom-ins, a dissolve between each and a bold title.'), 1080, 1920,
    [0, 1, 2].map((i) => ({ kind: 'video', durationMs: 2500, label: `Shot ${i + 1}` })),
    (p) => {
      p = mainSequence(p, 3, 2500, 'dissolve', (c) => {
        c.anim = { in: { type: 'zoomOut', durationMs: 600 } };
        c.transform.scale = 1.78; // fill the vertical frame with landscape footage
      });
      const title = { ...text('YOUR TITLE', { fontFamily: 'Montserrat', fontSize: 120, bold: true, strokeColor: '#000000', strokeWidth: 6, shadow: false }), durationMs: 2200 };
      title.transform.y = -620;
      title.anim = { in: { type: 'pop', durationMs: 500 }, out: { type: 'fade', durationMs: 300 } };
      p = placeClips(p, [title], 200);
      p = placeClips(p, [baseClip({ kind: 'effect', durationMs: timelineEnd(p), effect: { type: 'grain', intensity: 0.35 } })], 0);
      return p;
    }),
  build(tk('Quick intro'), tk('One clip with a film look, a flash and a typewriter headline.'), 1920, 1080,
    [{ kind: 'video', durationMs: 5000, label: 'Background clip' }],
    (p) => {
      p = mainSequence(p, 1, 5000, null, (c) => {
        c.filter = { id: 'film', intensity: 0.9 };
      });
      const t = { ...text('BIG IDEA', { fontFamily: 'Bebas Neue', fontSize: 220, bold: false, shadow: true }), durationMs: 4200 };
      t.anim = { in: { type: 'typewriter', durationMs: 1200 }, out: { type: 'fade', durationMs: 400 } };
      p = placeClips(p, [t], 600);
      const sub = { ...text('subtitle goes here', { fontSize: 56, bold: false, color: '#dddddd', shadow: true }), durationMs: 3000 };
      sub.transform.y = 150;
      sub.anim = { in: { type: 'slideUp', durationMs: 500 } };
      p = placeClips(p, [sub], 1800);
      p = placeClips(p, [baseClip({ kind: 'effect', durationMs: 600, effect: { type: 'flash', intensity: 0.9 } })], 0);
      return p;
    }),
  build(tk('Before / After'), tk('Two clips stacked in a vertical split screen with labels.'), 1080, 1920,
    [
      { kind: 'video', durationMs: 5000, label: 'Before', region: { x: 0, y: 0, w: 1, h: 0.5 } },
      { kind: 'video', durationMs: 5000, label: 'After', region: { x: 0, y: 0.5, w: 1, h: 0.5 } },
    ],
    (p) => {
      p = mainSequence(p, 1, 5000, null);
      p = placeClips(p, [{ ...clipFromAsset(slotAsset(1)), durationMs: 5000 }], 0); // overlay track
      const lbl = (s: string, y: number) => {
        const c = { ...text(s, { fontSize: 64, bold: true, color: '#111111', background: '#ffd24d', shadow: false }), durationMs: 5000 };
        c.transform.y = y;
        return c;
      };
      p = placeClips(p, [lbl('BEFORE', -840)], 0);
      p = placeClips(p, [lbl('AFTER', 120)], 0);
      return p;
    }),
  build(tk('Photo slideshow'), tk('Five photos that push into each other with a gentle pulse and a caption.'), 1080, 1080,
    [0, 1, 2, 3, 4].map((i) => ({ kind: 'image', durationMs: 2000, label: `Photo ${i + 1}` })),
    (p) => {
      p = mainSequence(p, 5, 2000, 'pushLeft', (c) => {
        c.anim = { combo: { type: 'pulse', durationMs: 2000 } };
        c.transform.scale = 1.78;
      });
      const t = { ...text('Memories', { fontFamily: 'Playfair Display', fontSize: 110, italic: true, bold: false, shadow: true }), durationMs: timelineEnd(p) };
      t.transform.y = 380;
      t.anim = { in: { type: 'fade', durationMs: 800 } };
      return placeClips(p, [t], 0);
    }),
];

/** Crop and place media so it covers a region of the canvas. */
function cover(c: Clip, a: MediaAsset, canvas: { width: number; height: number }, r: Region) {
  const rw = r.w * canvas.width;
  const rh = r.h * canvas.height;
  const target = rw / rh;
  const src = a.width / a.height;
  c.crop = { l: 0, t: 0, r: 0, b: 0 };
  if (src > target) {
    const cut = (1 - target / src) / 2;
    c.crop.l = cut;
    c.crop.r = cut;
  } else {
    const cut = (1 - src / target) / 2;
    c.crop.t = cut;
    c.crop.b = cut;
  }
  // after cropping, the clip fits the canvas; scale it so it fits the region instead
  const fitW = Math.min(canvas.width / target, canvas.height) * target; // width when fitted to canvas
  c.transform = { ...c.transform, scale: rw / fitW, x: (r.x + r.w / 2 - 0.5) * canvas.width, y: (r.y + r.h / 2 - 0.5) * canvas.height };
}

/** Fill a template's slots with imported media (cycled if there are fewer files than slots). */
export function applyTemplate(t: TemplateInfo, base: Project, media: MediaAsset[]): Project {
  media = media.filter((m) => m.kind === 'video' || m.kind === 'image');
  if (!media.length) throw new Error('Pick at least one photo or video');
  const p: Project = structuredClone({ ...t.project, id: base.id, name: base.name, createdAt: base.createdAt, updatedAt: base.updatedAt });
  p.assets = [...base.assets, ...media.filter((m) => !base.assets.some((b) => b.id === m.id)), ...t.project.assets];
  let out = p;
  for (const track of p.tracks)
    for (const c of track.clips) {
      const m = /^slot:(\d+)$/.exec(c.assetId ?? '');
      if (!m) continue;
      const i = Number(m[1]);
      const a = media[i % media.length];
      const region = t.slots[i]?.region;
      out = updateClip(out, c.id, (cc) => {
        cc.assetId = a.id;
        cc.inMs = 0;
        if (a.kind === 'video') cc.durationMs = Math.min(cc.durationMs, a.durationMs);
        if (region) cover(cc, a, p.canvas, region);
        // landscape templates scale up for vertical frames assuming 16:9; recompute for the real media
        else if (cc.transform.scale > 1.01 && !region) {
          const coverScale = Math.max(p.canvas.width / a.width, p.canvas.height / a.height) / Math.min(p.canvas.width / a.width, p.canvas.height / a.height);
          cc.transform.scale = coverScale;
        }
      });
    }
  return finalize(out);
}

/** Turn a project into a template: picture clips on the main/overlay tracks become slots. */
export function projectToTemplate(project: Project, name: string): TemplateInfo {
  const p = structuredClone(project);
  const order: Clip[] = p.tracks
    .filter((t) => t.kind === 'main' || t.kind === 'video')
    .flatMap((t) => t.clips)
    .filter((c) => {
      const a = p.assets.find((x) => x.id === c.assetId);
      return a && (a.kind === 'video' || a.kind === 'image') && !c.audioOnly && !a.generated; // stickers etc. stay part of the template
    })
    .sort((a, b) => a.startMs - b.startMs);
  const slots: TemplateInfo['slots'] = [];
  const slotOfAsset = new Map<string, number>();
  for (const c of order) {
    const a = p.assets.find((x) => x.id === c.assetId)!;
    let i = slotOfAsset.get(a.id);
    if (i === undefined) {
      i = slots.length;
      slotOfAsset.set(a.id, i);
      slots.push({ kind: a.kind === 'video' ? 'video' : 'image', durationMs: c.durationMs, label: `Clip ${i + 1}` });
    }
    c.assetId = `slot:${i}`;
    delete c.linkId;
  }
  p.assets = p.assets.filter((a) => !slotOfAsset.has(a.id));
  // linked extracted audio of slot media can't survive: drop clips that still point at removed assets
  for (const t of p.tracks) t.clips = t.clips.filter((c) => !c.assetId || c.assetId.startsWith('slot:') || p.assets.some((a) => a.id === c.assetId));
  const id = uid('tpl');
  return { id, name, description: `${slots.length} clip${slots.length === 1 ? '' : 's'}, ${Math.round(Math.max(0, ...p.tracks.flatMap((t) => t.clips.map((c) => c.startMs + c.durationMs))) / 1000)}s`, builtIn: false, width: p.canvas.width, height: p.canvas.height, slots, project: { ...p, id } };
}

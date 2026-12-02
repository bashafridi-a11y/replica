import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { applyProp, propAt } from '../../shared/anim';
import { describeFrame, frameLayers, LayerDesc } from '../../shared/frame';
import { findClip, projectDuration, updateClip } from '../../shared/timeline';
import type { Project } from '../../shared/types';
import * as A from '../lib/actions';
import { api } from '../lib/api';
import { Engine } from '../lib/engine';
import { timecode } from '../lib/format';
import { useStore } from '../lib/store';
import { scope, type ScopeKind } from '../../shared/scopes';
import { sourcePoint } from '../../shared/tracker';
import { coveredText, SAFE_ZONES, type SafeZone } from '../../shared/safezones';
import { measureText } from '../lib/text';
import { IconPause, IconPlay } from './icons';
import { t, tk, tn } from '../lib/i18n';

/** On-canvas box of a drawn layer (canvas px, before rotation), matching the compositor. */
function layerBox(p: Project, l: LayerDesc): { w: number; h: number; cx: number; cy: number; rot: number } | null {
  if (l.kind === 'text') {
    const c = findClip(p, l.clipId)?.clip;
    if (!c?.text) return null;
    const m = measureText(c.text);
    return { w: m.w * l.scale, h: m.h * l.scale, cx: l.cx, cy: l.cy, rot: l.rotation };
  }
  const sw = l.srcW * l.crop.w;
  const sh = l.srcH * l.crop.h;
  if (!sw || !sh) return null;
  const fit = Math.min(p.canvas.width / sw, p.canvas.height / sh);
  return { w: sw * fit * l.scale, h: sh * fit * l.scale, cx: l.cx, cy: l.cy, rot: l.rotation };
}

const layersAt = (p: Project, tr_: number) => frameLayers(describeFrame(p, tr_));
const localTime = (clipId: string) => {
  const s = useStore.getState();
  const c = findClip(s.project!, clipId)?.clip;
  return c ? s.playheadMs - c.startMs : 0;
};

function hit(box: NonNullable<ReturnType<typeof layerBox>>, x: number, y: number) {
  const a = (-box.rot * Math.PI) / 180;
  const dx = x - box.cx;
  const dy = y - box.cy;
  const lx = dx * Math.cos(a) - dy * Math.sin(a);
  const ly = dx * Math.sin(a) + dy * Math.cos(a);
  return Math.abs(lx) <= box.w / 2 && Math.abs(ly) <= box.h / 2;
}

const WHERE = { top: tk('top'), bottom: tk('bottom'), left: tk('left'), right: tk('right') };

export function Preview() {
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [zone, setZone] = useState<SafeZone | null>(null);
  const [scopeKind, setScopeKind] = useState<ScopeKind | ''>('');
  const engineRef = useRef<Engine>();
  const sizeRef = useRef({ w: 2, h: 2 });
  const [size, setSize] = useState({ w: 0, h: 0, left: 0, top: 0 });
  const canvas = useStore((s) => s.project!.canvas);
  const quality = useStore((s) => s.previewQuality);
  const playing = useStore((s) => s.playing);
  const picking = useStore((s) => !!s.picking);
  const trackPick = useStore((s) => s.trackPick);
  const [trackBox, setTrackBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [guides, setGuides] = useState<{ v: boolean; h: boolean }>({ v: false, h: false });

  // fit canvas into the stage
  useLayoutEffect(() => {
    const stage = stageRef.current!;
    const fit = () => {
      const W = stage.clientWidth - 32;
      const H = stage.clientHeight - 32;
      const k = Math.min(W / canvas.width, H / canvas.height);
      const w = Math.max(1, Math.floor(canvas.width * k));
      const h = Math.max(1, Math.floor(canvas.height * k));
      setSize({ w, h, left: (stage.clientWidth - w) / 2, top: (stage.clientHeight - h) / 2 });
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      // lower preview resolution keeps long or 4K timelines smooth on modest machines; export is unaffected
      const factor = quality === 'quarter' ? 0.25 : quality === 'half' ? 0.5 : 1;
      const pw = Math.max(16, Math.min(canvas.width, Math.round(w * dpr * factor)));
      sizeRef.current = { w: pw, h: Math.round((pw * canvas.height) / canvas.width) };
      engineRef.current?.setSize(sizeRef.current.w, sizeRef.current.h, canvas.width);
    };
    const ro = new ResizeObserver(fit);
    ro.observe(stage);
    fit();
    return () => ro.disconnect();
  }, [canvas.width, canvas.height, quality]);

  // render loop + playback clock
  useEffect(() => {
    let engine: Engine;
    try {
      engine = new Engine(canvasRef.current!);
    } catch (e) {
      useStore.getState().toast((e as Error).message, 'error');
      return;
    }
    engineRef.current = engine;
    Object.assign(window, {
      __previewPixel: (fx: number, fy: number) => engine.gl.pixelAt(fx, fy),
      __previewReady: () => engine.complete,
    });
    engine.setSize(sizeRef.current.w, sizeRef.current.h, useStore.getState().project!.canvas.width);
    let raf = 0;
    let clock: { t0: number; wall0: number; last: number } | null = null;
    const loop = () => {
      const s = useStore.getState();
      const p = s.project;
      if (p) {
        let tr_ = s.playheadMs;
        if (s.playing) {
          const now = performance.now();
          if (!clock || Math.abs(clock.last - tr_) > 1) clock = { t0: tr_, wall0: now, last: tr_ }; // started or user seeked
          tr_ = clock.t0 + (now - clock.wall0);
          const dur = projectDuration(p);
          if (tr_ >= dur) {
            tr_ = dur;
            s.setPlaying(false);
          }
          s.setPlayhead(tr_);
          clock.last = useStore.getState().playheadMs;
        } else clock = null;
        engine.frame(p, tr_, s.playing);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      engine.dispose();
    };
  }, []);

  useEffect(() => {
    if (!playing) engineRef.current?.pauseAll();
  }, [playing]);

  const ds = size.w / canvas.width; // css px per canvas px
  const toCanvas = (e: { clientX: number; clientY: number }) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / ds, y: (e.clientY - r.top) / ds };
  };

  const onStageDown = (e: React.PointerEvent) => {
    const s = useStore.getState();
    if (s.picking && engineRef.current) {
      // eyedropper: sample the rendered preview
      const r = canvasRef.current!.getBoundingClientRect();
      const [pr, pg, pb] = engineRef.current.gl.pixelAt((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
      const hex = `#${[pr, pg, pb].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
      const cb = s.picking;
      s.setPicking(null);
      cb(hex);
      return;
    }
    if (s.trackPick) {
      // object tracking: drag a box around the object
      e.preventDefault();
      const id = s.trackPick;
      const a0 = toCanvas(e);
      setTrackBox({ x0: a0.x, y0: a0.y, x1: a0.x, y1: a0.y });
      const move = (ev: PointerEvent) => { const b = toCanvas(ev); setTrackBox({ x0: a0.x, y0: a0.y, x1: b.x, y1: b.y }); };
      const up = (ev: PointerEvent) => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        setTrackBox(null);
        const b = toCanvas(ev);
        const st = useStore.getState();
        st.setTrackPick(null);
        const p = st.project!;
        const c = findClip(p, id)?.clip;
        if (!c) return;
        const W = p.canvas.width;
        const H = p.canvas.height;
        const q0 = sourcePoint(p, c, st.playheadMs, Math.min(a0.x, b.x) - W / 2, Math.min(a0.y, b.y) - H / 2);
        const q1 = sourcePoint(p, c, st.playheadMs, Math.max(a0.x, b.x) - W / 2, Math.max(a0.y, b.y) - H / 2);
        if (!q0 || !q1) return;
        const w = Math.abs(q1.u - q0.u);
        const h = Math.abs(q1.v - q0.v);
        if (w < 0.01 || h < 0.01) return st.toast(t('Drag a box around the object to track'));
        void A.trackClip(id, { u: (q0.u + q1.u) / 2, v: (q0.v + q1.v) / 2 }, { w: Math.min(0.5, w), h: Math.min(0.5, h) });
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      return;
    }
    if (e.target !== canvasRef.current && e.target !== stageRef.current) return;
    const p = s.project!;
    const pt = toCanvas(e);
    const locked = new Set(p.tracks.filter((tr_) => tr_.locked).flatMap((tr_) => tr_.clips.map((c) => c.id)));
    const under = layersAt(p, s.playheadMs).reverse().find((l) => {
      if (locked.has(l.clipId)) return false;
      const b = layerBox(p, l);
      return b && hit(b, pt.x, pt.y);
    });
    s.select(under ? [under.clipId] : []);
    if (under) startMove(e, under.clipId);
  };

  const startMove = (e: React.PointerEvent, clipId: string) => {
    e.stopPropagation();
    const s = useStore.getState();
    const c0 = findClip(s.project!, clipId)!.clip;
    const local = localTime(clipId);
    const start = { x: propAt(c0, 'x', local), y: propAt(c0, 'y', local) };
    const x0 = e.clientX;
    const y0 = e.clientY;
    s.begin();
    const snapPx = 8 / ds;
    const move = (ev: PointerEvent) => {
      let x = start.x + (ev.clientX - x0) / ds;
      let y = start.y + (ev.clientY - y0) / ds;
      const v = Math.abs(x) < snapPx;
      const h = Math.abs(y) < snapPx;
      if (v) x = 0;
      if (h) y = 0;
      setGuides({ v, h });
      useStore.getState().live((p) => updateClip(p, clipId, (c) => {
        applyProp(c, 'x', Math.round(x), local);
        applyProp(c, 'y', Math.round(y), local);
      }));
    };
    const up = () => {
      setGuides({ v: false, h: false });
      useStore.getState().end();
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const startScale = (e: React.PointerEvent, clipId: string, cx: number, cy: number) => {
    e.stopPropagation();
    const s = useStore.getState();
    const local = localTime(clipId);
    const start = propAt(findClip(s.project!, clipId)!.clip, 'scale', local);
    const p0 = toCanvas(e);
    const d0 = Math.hypot(p0.x - cx, p0.y - cy) || 1;
    s.begin();
    const move = (ev: PointerEvent) => {
      const pt = toCanvas(ev);
      const k = Math.hypot(pt.x - cx, pt.y - cy) / d0;
      useStore.getState().live((p) => updateClip(p, clipId, (c) => {
        applyProp(c, 'scale', Math.max(0.02, Math.min(20, Math.round(start * k * 1000) / 1000)), local);
      }));
    };
    const up = () => {
      useStore.getState().end();
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const startRotate = (e: React.PointerEvent, clipId: string, cx: number, cy: number) => {
    e.stopPropagation();
    const local = localTime(clipId);
    useStore.getState().begin();
    const move = (ev: PointerEvent) => {
      const pt = toCanvas(ev);
      let deg = (Math.atan2(pt.y - cy, pt.x - cx) * 180) / Math.PI + 90;
      deg = ((deg % 360) + 360) % 360;
      if (deg > 180) deg -= 360;
      const nearest = Math.round(deg / 90) * 90;
      if (Math.abs(deg - nearest) < 4) deg = nearest;
      useStore.getState().live((p) => updateClip(p, clipId, (c) => {
        applyProp(c, 'rotation', Math.round(deg * 10) / 10, local);
      }));
    };
    const up = () => {
      useStore.getState().end();
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <section className="preview">
      <div className={`stage ${picking || trackPick ? 'picking' : ''}`} ref={stageRef} onPointerDown={onStageDown}>
        <canvas ref={canvasRef} style={{ width: size.w, height: size.h, position: 'absolute', left: size.left, top: size.top }} data-testid="preview-canvas" />
        {zone && <SafeZoneOverlay zone={zone} box={size} />}
        {scopeKind && <ScopeOverlay kind={scopeKind} engine={engineRef} />}
        {trackPick && <div className="track-hint">{t('Drag a box around the object to track')}</div>}
        {trackBox && <div className="track-box" style={{ left: size.left + Math.min(trackBox.x0, trackBox.x1) * ds, top: size.top + Math.min(trackBox.y0, trackBox.y1) * ds, width: Math.abs(trackBox.x1 - trackBox.x0) * ds, height: Math.abs(trackBox.y1 - trackBox.y0) * ds }} />}
        {!trackPick && <Handles ds={ds} left={size.left} top={size.top} onMove={startMove} onScale={startScale} onRotate={startRotate} />}
        {!trackPick && <EraseOutlines ds={ds} left={size.left} top={size.top} />}
        {guides.v && <div className="guide" style={{ left: size.left + size.w / 2, top: size.top, width: 1, height: size.h }} />}
        {guides.h && <div className="guide" style={{ top: size.top + size.h / 2, left: size.left, height: 1, width: size.w }} />}
      </div>
      <Transport zone={zone} setZone={setZone} scopeKind={scopeKind} setScopeKind={setScopeKind} />
    </section>
  );
}

/** Dashed ovals over the selected clip's magic-eraser areas. */
function EraseOutlines(props: { ds: number; left: number; top: number }) {
  const sel = useStore((s) => (s.selection.length === 1 ? s.selection[0] : null));
  const project = useStore((s) => s.project!);
  const playhead = useStore((s) => s.playheadMs);
  const playing = useStore((s) => s.playing);
  if (!sel || playing) return null;
  const hit = findClip(project, sel);
  const areas = hit?.clip.erase ?? [];
  if (!hit || !areas.length) return null;
  const layer = layersAt(project, playhead).find((l) => l.clipId === sel);
  const b = layer && layerBox(project, layer);
  if (!b) return null;
  const w = b.w * props.ds;
  const h = b.h * props.ds;
  const { l: cl, t: ct, r: cr, b: cb } = hit.clip.crop;
  const cw = Math.max(0.01, 1 - cl - cr);
  const chh = Math.max(0.01, 1 - ct - cb);
  return (
    <div className="erase-outlines" style={{ left: props.left + b.cx * props.ds - w / 2, top: props.top + b.cy * props.ds - h / 2, width: w, height: h, transform: `rotate(${b.rot}deg)` }}>
      {areas.map((a, i) => (
        <div
          key={a.id}
          className="erase-oval"
          data-testid="erase-oval"
          style={{ left: `${((a.x - a.w / 2 - cl) / cw) * 100}%`, top: `${((a.y - a.h / 2 - ct) / chh) * 100}%`, width: `${(a.w / cw) * 100}%`, height: `${(a.h / chh) * 100}%` }}
        >
          <span>{i + 1}</span>
        </div>
      ))}
    </div>
  );
}

function Handles(props: {
  ds: number;
  left: number;
  top: number;
  onMove: (e: React.PointerEvent, id: string) => void;
  onScale: (e: React.PointerEvent, id: string, cx: number, cy: number) => void;
  onRotate: (e: React.PointerEvent, id: string, cx: number, cy: number) => void;
}) {
  const sel = useStore((s) => (s.selection.length === 1 ? s.selection[0] : null));
  const project = useStore((s) => s.project!);
  const playhead = useStore((s) => s.playheadMs);
  const playing = useStore((s) => s.playing);
  if (!sel || playing) return null;
  const hitC = findClip(project, sel);
  if (!hitC || hitC.track.kind === 'audio' || hitC.track.kind === 'effect' || hitC.track.locked || hitC.track.hidden) return null;
  const { clip } = hitC;
  const layer = layersAt(project, playhead).find((l) => l.clipId === clip.id);
  const b = layer && layerBox(project, layer);
  if (!b) return null;
  const { ds } = props;
  const w = b.w * ds;
  const h = b.h * ds;
  const corners = [[0, 0], [1, 0], [0, 1], [1, 1]];
  return (
    <div className="handles" style={{ left: props.left + b.cx * ds - w / 2, top: props.top + b.cy * ds - h / 2, width: w, height: h, transform: `rotate(${b.rot}deg)` }}>
      <div className="box" style={{ inset: 0 }} onPointerDown={(e) => props.onMove(e, clip.id)} data-testid="transform-box" />
      {corners.map(([x, y]) => (
        <div
          key={`${x}${y}`}
          className="h"
          style={{ left: x * w - 6, top: y * h - 6, cursor: x === y ? 'nwse-resize' : 'nesw-resize' }}
          onPointerDown={(e) => props.onScale(e, clip.id, b.cx, b.cy)}
        />
      ))}
      <div className="rot" title={t("Rotate")} onPointerDown={(e) => props.onRotate(e, clip.id, b.cx, b.cy)} />
    </div>
  );
}

/** Shaded bands where the app draws its own buttons and text over the video. */
function SafeZoneOverlay({ zone, box }: { zone: SafeZone; box: { w: number; h: number; left: number; top: number } }) {
  const band = (style: React.CSSProperties) => <div className="sz-band" style={style} />;
  return (
    <div className="sz" style={{ left: box.left, top: box.top, width: box.w, height: box.h }} data-testid="safe-zone">
      {band({ left: 0, right: 0, top: 0, height: `${zone.top * 100}%` })}
      {band({ left: 0, right: 0, bottom: 0, height: `${zone.bottom * 100}%` })}
      {band({ right: 0, top: `${zone.top * 100}%`, bottom: `${zone.bottom * 100}%`, width: `${zone.right * 100}%` })}
      {band({ left: 0, top: `${zone.top * 100}%`, bottom: `${zone.bottom * 100}%`, width: `${zone.left * 100}%` })}
      <span className="sz-label">{zone.name}  {t("covers the shaded areas (approximate)")}</span>
    </div>
  );
}

function Transport({ zone, setZone, scopeKind, setScopeKind }: { zone: SafeZone | null; setZone: (z: SafeZone | null) => void; scopeKind: ScopeKind | ''; setScopeKind: (k: ScopeKind | '') => void }) {
  const project = useStore((s) => s.project!);
  const covered = zone ? coveredText(project, zone) : [];
  const quality = useStore((s) => s.previewQuality);
  const tr_ = useStore((s) => s.playheadMs);
  const playing = useStore((s) => s.playing);
  const fps = useStore((s) => s.project!.canvas.fps);
  const dur = useStore((s) => projectDuration(s.project!));
  return (
    <div className="transport">
      <span className="timecode" data-testid="timecode"><b>{timecode(tr_, fps)}</b> / {timecode(dur, fps)}</span>
      <button className="play" onClick={A.togglePlay} title={t("Play/Pause (Space)")} data-testid="play">{playing ? <IconPause /> : <IconPlay />}</button>
      <div className="right">
        {zone && covered.length > 0 && (
          <span className="sz-warn" data-testid="safe-zone-warning" title={covered.map((c) => t("“{text}” is under the {where} of {name}", { text: c.text, where: t(WHERE[c.where]), name: zone.name })).join('\n')}>
            {tn(covered.length, "{n} text is under {app}'s buttons", "{n} texts are under {app}'s buttons", { app: zone.name })}
          </span>
        )}
        <select value={scopeKind} aria-label={t("Scopes")} title={t("Video scopes: brightness and colour of the picture")} onChange={(e) => setScopeKind(e.target.value as ScopeKind | '')} data-testid="scopes">
          <option value="">{t("Scopes: off")}</option>
          <option value="waveform">{t("Waveform")}</option>
          <option value="parade">{t("RGB parade")}</option>
          <option value="vectorscope">{t("Vectorscope")}</option>
          <option value="histogram">{t("Histogram")}</option>
        </select>
        <select
          value={zone?.id ?? ''}
          title={t("Show where TikTok, Reels or Shorts put their buttons and text over your video")}
          aria-label={t("Safe zones")}
          data-testid="safe-zones"
          onChange={(e) => setZone(SAFE_ZONES.find((z) => z.id === e.target.value) ?? null)}
        >
          <option value="">{t("Safe zones: off")}</option>
          {SAFE_ZONES.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
        </select>
        <select
          value={quality}
          title={t("Preview quality: lower it if playback stutters. Exports are always full quality.")}
          aria-label={t("Preview quality")}
          data-testid="preview-quality"
          onChange={async (e) => {
            const q = e.target.value as 'full' | 'half' | 'quarter';
            useStore.getState().setPreviewQuality(q);
            const s = await api.getSettings();
            await api.setSettings({ ...s, previewQuality: q });
          }}
        >
          <option value="full">{t("Full")}</option>
          <option value="half">{t("Half")}</option>
          <option value="quarter">{t("Quarter")}</option>
        </select>
      </div>
    </div>
  );
}

/** A scope of the preview picture, updated a few times a second. */
function ScopeOverlay({ kind, engine }: { kind: ScopeKind; engine: React.MutableRefObject<Engine | undefined> }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let last = '';
    const tick = () => {
      const snap = engine.current?.gl.snapshot(240);
      const cv = ref.current;
      if (!snap || !cv) return;
      // skip work when the picture hasn't changed
      const sig = `${snap.data[0]},${snap.data[snap.data.length >> 1]},${snap.data[snap.data.length - 4]},${snap.data[(snap.data.length >> 2) & ~3]}`;
      if (sig === last && cv.dataset.kind === kind) return;
      last = sig;
      const img = scope(kind, snap.data, snap.w, snap.h);
      cv.width = img.w;
      cv.height = img.h;
      cv.dataset.kind = kind;
      cv.getContext('2d')!.putImageData(new ImageData(img.data, img.w, img.h), 0, 0);
    };
    tick();
    const id = window.setInterval(tick, 250);
    return () => window.clearInterval(id);
  }, [kind, engine]);
  return <canvas ref={ref} className={`scope-overlay ${kind}`} data-testid="scope-canvas" />;
}

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { placeMedia } from '../../shared/layout';
import { assetOf, findClip, projectDuration, updateClip, visibleAt } from '../../shared/timeline';
import type { Clip, Project } from '../../shared/types';
import * as A from '../lib/actions';
import { Engine } from '../lib/engine';
import { timecode } from '../lib/format';
import { useStore } from '../lib/store';
import { measureText } from '../lib/text';
import { IconPause, IconPlay } from './icons';

/** Size of a visual clip on the canvas before rotation, in canvas px. */
function clipBox(p: Project, c: Clip): { w: number; h: number; cx: number; cy: number; rot: number } | null {
  if (c.kind === 'text' && c.text) {
    const m = measureText(c.text);
    return { w: m.w * c.transform.scale, h: m.h * c.transform.scale, cx: p.canvas.width / 2 + c.transform.x, cy: p.canvas.height / 2 + c.transform.y, rot: c.transform.rotation };
  }
  const a = assetOf(p, c);
  if (!a || !a.hasVideo) return null;
  const pl = placeMedia(p.canvas, a.width, a.height, c);
  return { w: pl.w, h: pl.h, cx: pl.cx, cy: pl.cy, rot: pl.rotation };
}

function hit(box: NonNullable<ReturnType<typeof clipBox>>, x: number, y: number) {
  const a = (-box.rot * Math.PI) / 180;
  const dx = x - box.cx;
  const dy = y - box.cy;
  const lx = dx * Math.cos(a) - dy * Math.sin(a);
  const ly = dx * Math.sin(a) + dy * Math.cos(a);
  return Math.abs(lx) <= box.w / 2 && Math.abs(ly) <= box.h / 2;
}

export function Preview() {
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<Engine>();
  const [size, setSize] = useState({ w: 0, h: 0, left: 0, top: 0 });
  const canvas = useStore((s) => s.project!.canvas);
  const playing = useStore((s) => s.playing);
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
      const c = canvasRef.current!;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      c.width = Math.min(canvas.width, Math.round(w * dpr));
      c.height = Math.round((c.width * canvas.height) / canvas.width);
      engineRef.current?.invalidate();
    };
    const ro = new ResizeObserver(fit);
    ro.observe(stage);
    fit();
    return () => ro.disconnect();
  }, [canvas.width, canvas.height]);

  // render loop + playback clock
  useEffect(() => {
    const engine = new Engine(canvasRef.current!);
    engineRef.current = engine;
    let raf = 0;
    let clock: { t0: number; wall0: number; last: number } | null = null;
    const loop = () => {
      const s = useStore.getState();
      const p = s.project;
      if (p) {
        let t = s.playheadMs;
        if (s.playing) {
          const now = performance.now();
          if (!clock || Math.abs(clock.last - t) > 1) clock = { t0: t, wall0: now, last: t }; // started or user seeked
          t = clock.t0 + (now - clock.wall0);
          const dur = projectDuration(p);
          if (t >= dur) {
            t = dur;
            s.setPlaying(false);
          }
          s.setPlayhead(t);
          clock.last = useStore.getState().playheadMs;
        } else clock = null;
        engine.frame(p, t, s.playing);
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
    if (e.target !== canvasRef.current && e.target !== stageRef.current) return;
    const s = useStore.getState();
    const p = s.project!;
    const pt = toCanvas(e);
    const under = visibleAt(p, s.playheadMs).reverse().find(({ track, clip }) => {
      if (track.locked) return false;
      const b = clipBox(p, clip);
      return b && hit(b, pt.x, pt.y);
    });
    s.select(under ? [under.clip.id] : []);
    if (under) startMove(e, under.clip.id);
  };

  const startMove = (e: React.PointerEvent, clipId: string) => {
    e.stopPropagation();
    const s = useStore.getState();
    const start = findClip(s.project!, clipId)!.clip.transform;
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
        c.transform.x = Math.round(x);
        c.transform.y = Math.round(y);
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
    const start = findClip(s.project!, clipId)!.clip.transform.scale;
    const p0 = toCanvas(e);
    const d0 = Math.hypot(p0.x - cx, p0.y - cy) || 1;
    s.begin();
    const move = (ev: PointerEvent) => {
      const pt = toCanvas(ev);
      const k = Math.hypot(pt.x - cx, pt.y - cy) / d0;
      useStore.getState().live((p) => updateClip(p, clipId, (c) => {
        c.transform.scale = Math.max(0.02, Math.min(20, Math.round(start * k * 1000) / 1000));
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
    useStore.getState().begin();
    const move = (ev: PointerEvent) => {
      const pt = toCanvas(ev);
      let deg = (Math.atan2(pt.y - cy, pt.x - cx) * 180) / Math.PI + 90;
      deg = ((deg % 360) + 360) % 360;
      if (deg > 180) deg -= 360;
      const nearest = Math.round(deg / 90) * 90;
      if (Math.abs(deg - nearest) < 4) deg = nearest;
      useStore.getState().live((p) => updateClip(p, clipId, (c) => {
        c.transform.rotation = Math.round(deg * 10) / 10;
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
      <div className="stage" ref={stageRef} onPointerDown={onStageDown}>
        <canvas ref={canvasRef} style={{ width: size.w, height: size.h, position: 'absolute', left: size.left, top: size.top }} data-testid="preview-canvas" />
        <Handles ds={ds} left={size.left} top={size.top} onMove={startMove} onScale={startScale} onRotate={startRotate} />
        {guides.v && <div className="guide" style={{ left: size.left + size.w / 2, top: size.top, width: 1, height: size.h }} />}
        {guides.h && <div className="guide" style={{ top: size.top + size.h / 2, left: size.left, height: 1, width: size.w }} />}
      </div>
      <Transport />
    </section>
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
  if (!hitC || hitC.track.kind === 'audio' || hitC.track.locked || hitC.track.hidden) return null;
  const { clip } = hitC;
  if (playhead < clip.startMs || playhead >= clip.startMs + clip.durationMs) return null;
  const b = clipBox(project, clip);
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
      <div className="rot" title="Rotate" onPointerDown={(e) => props.onRotate(e, clip.id, b.cx, b.cy)} />
    </div>
  );
}

function Transport() {
  const t = useStore((s) => s.playheadMs);
  const playing = useStore((s) => s.playing);
  const fps = useStore((s) => s.project!.canvas.fps);
  const dur = useStore((s) => projectDuration(s.project!));
  return (
    <div className="transport">
      <span className="timecode" data-testid="timecode"><b>{timecode(t, fps)}</b> / {timecode(dur, fps)}</span>
      <button className="play" onClick={A.togglePlay} title="Play/Pause (Space)" data-testid="play">{playing ? <IconPause /> : <IconPlay />}</button>
    </div>
  );
}

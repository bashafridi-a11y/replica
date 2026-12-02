import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { currentId, currentName, deleteTimeline, duplicateTimeline, listTimelines, newTimeline, renameTimeline, switchTimeline } from '../../shared/timelines';
import { rollEdit, slideEdit, slipEdit } from '../../shared/trim';
import {
  accepts,
  assetOf,
  clipFromAsset,
  baseClip,
  beatTimes,
  findClip,
  leaderFor,
  mainInsertIndex,
  moveClip,
  placeClips,
  projectDuration,
  snap,
  snapPoints,
  trimClip,
} from '../../shared/timeline';
import { Clip, FILMSTRIP_TILE_W, MediaAsset, Project, Track } from '../../shared/types';
import * as A from '../lib/actions';
import { shortDuration } from '../lib/format';
import { drawPeaks, loadPeaks, loadSprite, tileHeight } from '../lib/peaks';
import { useStore } from '../lib/store';
import {
  IconCopy, IconDetach, IconDuplicate, IconEye, IconEyeOff, IconFit, IconLink, IconLock, IconMagnet, IconMute, IconSplit,
  IconTrash, IconUnlink, IconUnlock, IconVolume, IconZoomIn, IconZoomOut, IconSnow, IconMarker, IconTransition,
} from './icons';
import { DRAG_ASSET, DRAG_EFFECT, DRAG_TEXT, TEXT_PRESETS } from './LeftPanel';
import { EFFECTS } from '../../shared/looks';
import type { EffectType, Marker } from '../../shared/types';
import { ask } from './Ask';
import { t, useLanguage } from '../lib/i18n';

const PAD = 12; // left padding in px before time 0
const RULER_H = 26;
const TRACKS_PAD_TOP = 8;
const GAP = 6;
const rowH = (tr_: Track) => (tr_.kind === 'main' ? 68 : tr_.kind === 'text' ? 40 : tr_.kind === 'effect' ? 36 : 56);
const SNAP_PX = 8;

/** Display order: visual tracks top-down, then main, then audio. tracks[] index 0 is the bottom of the stack. */
const displayTracks = (p: Project) => [...p.tracks].reverse();

interface Row { track: Track; top: number; h: number }
function layoutRows(p: Project): Row[] {
  let y = TRACKS_PAD_TOP;
  return displayTracks(p).map((track) => {
    const r = { track, top: y, h: rowH(track) };
    y += r.h + GAP;
    return r;
  });
}

type DragState =
  | { kind: 'move'; clipId: string; offsetMs: number; startMs: number; trackId: string | 'new'; insertAt?: number; snapAt?: number | null }
  | null;

export function Timeline() {
  const tool = useStore((st) => st.tool);
  const project = useStore((s) => s.project!);
  const pxPerSec = useStore((s) => s.pxPerSec);
  const snapping = useStore((s) => s.snapping);
  const selection = useStore((s) => s.selection);
  const scrollRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<DragState>(null);
  const [dropHint, setDropHint] = useState<{ trackId: string | null; ms: number } | null>(null);
  const [snapLine, setSnapLine] = useState<number | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; clipId: string } | null>(null);
  const [viewW, setViewW] = useState(800);

  const pxPerMs = pxPerSec / 1000;
  const rows = layoutRows(project);
  const dur = projectDuration(project);
  const contentW = Math.max(viewW, PAD + (dur + 30000) * pxPerMs);
  const contentH = rows.length ? rows[rows.length - 1].top + rows[rows.length - 1].h + 24 : 100;
  const msAt = (clientX: number) => {
    const r = scrollRef.current!.getBoundingClientRect();
    return Math.max(0, (clientX - r.left + scrollRef.current!.scrollLeft - PAD) / pxPerMs);
  };
  const rowAt = (clientY: number): Row | 'above' | 'below' => {
    const r = scrollRef.current!.getBoundingClientRect();
    const y = clientY - r.top + scrollRef.current!.scrollTop - RULER_H;
    if (y < TRACKS_PAD_TOP) return 'above';
    for (const row of rows) if (y >= row.top - GAP / 2 && y < row.top + row.h + GAP / 2) return row;
    return y < (rows[0]?.top ?? 0) ? 'above' : 'below';
  };

  useLayoutEffect(() => {
    const el = scrollRef.current!;
    const ro = new ResizeObserver(() => setViewW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // keep the playhead in view while playing
  useEffect(
    () =>
      useStore.subscribe((s) => {
        if (!s.playing || !scrollRef.current) return;
        const el = scrollRef.current;
        const x = PAD + s.playheadMs * (s.pxPerSec / 1000);
        if (x > el.scrollLeft + el.clientWidth - 40) el.scrollLeft = x - 80;
        else if (x < el.scrollLeft) el.scrollLeft = Math.max(0, x - 80);
      }),
    [],
  );

  // ctrl/cmd + wheel zooms around the cursor
  useEffect(() => {
    const el = scrollRef.current!;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const s = useStore.getState();
      const r = el.getBoundingClientRect();
      const ms = (e.clientX - r.left + el.scrollLeft - PAD) / (s.pxPerSec / 1000);
      const next = Math.max(4, Math.min(800, s.pxPerSec * Math.exp(-e.deltaY * 0.002)));
      s.setZoom(next);
      el.scrollLeft = Math.max(0, PAD + ms * (next / 1000) - (e.clientX - r.left));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const fit = () => {
    const d = projectDuration(useStore.getState().project!);
    if (d > 0) useStore.getState().setZoom(((viewW - PAD - 40) / d) * 1000);
    scrollRef.current!.scrollLeft = 0;
  };
  const fitTick = useStore((st) => st.fitTick);
  useEffect(() => {
    if (fitTick) fit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitTick]);

  const snapMs = useCallback(
    (ms: number, exclude: Set<string>, alsoEdge?: number) => {
      const s = useStore.getState();
      if (!s.snapping) return { ms, hit: null as number | null };
      const pts = snapPoints(s.project!, s.playheadMs, exclude);
      const thr = SNAP_PX / (s.pxPerSec / 1000);
      const a = snap(ms, pts, thr);
      if (alsoEdge === undefined) return a;
      const b = snap(ms + alsoEdge, pts, thr); // snap the clip's end edge too
      if (b.hit !== null && (a.hit === null || Math.abs(b.ms - (ms + alsoEdge)) < Math.abs(a.ms - ms))) return { ms: b.ms - alsoEdge, hit: b.hit };
      return a;
    },
    [],
  );

  // scrubbing on the ruler or empty space
  const onBackgroundDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const s = useStore.getState();
    if (!(e.target as HTMLElement).closest('.clip')) s.select([]);
    s.setPlaying(false);
    s.setPlayhead(msAt(e.clientX));
    const move = (ev: PointerEvent) => useStore.getState().setPlayhead(msAt(ev.clientX));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const onClipDown = (e: React.PointerEvent, clip: Clip, track: Track) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const s = useStore.getState();
    if (track.locked) return;
    const tool = s.tool;
    if (tool === 'slip' || tool === 'slide') {
      // drag the body: slip shows other source in place; slide moves the clip between its neighbours
      const id = leaderFor(s.project!, clip.id);
      s.select([clip.id]);
      s.begin();
      const base = s.project!;
      const x0 = e.clientX;
      const move = (ev: PointerEvent) => {
        const d = (ev.clientX - x0) / pxPerMs;
        useStore.getState().live(() => (tool === 'slip' ? slipEdit(base, id, -d) : slideEdit(base, id, d)));
      };
      const up = () => {
        useStore.getState().end();
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      return;
    }
    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    if (additive) s.select([clip.id], true);
    else if (!s.selection.includes(clip.id)) s.select([clip.id]);
    const x0 = e.clientX;
    const y0 = e.clientY;
    const offsetMs = msAt(e.clientX) - clip.startMs;
    const exclude = new Set([clip.id]);
    if (clip.linkId) for (const tr_ of s.project!.tracks) for (const c of tr_.clips) if (c.linkId === clip.linkId) exclude.add(c.id);
    let started = false;
    let state: DragState = null;
    const move = (ev: PointerEvent) => {
      if (!started && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
      started = true;
      const p = useStore.getState().project!;
      const sn = snapMs(Math.max(0, msAt(ev.clientX) - offsetMs), exclude, clip.durationMs);
      const row = rowAt(ev.clientY);
      let trackId: string | 'new' = track.id;
      if (row === 'above') trackId = track.kind === 'audio' ? track.id : 'new';
      else if (row === 'below') trackId = track.kind === 'audio' ? 'new' : track.id;
      else if (accepts(row.track, p, clip) && !row.track.locked) trackId = row.track.id;
      const dest = p.tracks.find((tr_) => tr_.id === trackId);
      const insertAt = dest?.kind === 'main' ? mainInsertIndex(dest, msAt(ev.clientX), clip.id) : undefined;
      state = { kind: 'move', clipId: clip.id, offsetMs, startMs: sn.ms, trackId, insertAt, snapAt: sn.hit };
      setDrag(state);
      setSnapLine(dest?.kind === 'main' ? null : sn.hit);
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setDrag(null);
      setSnapLine(null);
      if (!started || !state) {
        if (!additive) useStore.getState().select([clip.id]);
        return;
      }
      const st = state;
      const s2 = useStore.getState();
      const p = s2.project!;
      // linked audio follows its video: move the leader by the same amount instead
      const leader = leaderFor(p, clip.id);
      if (leader !== clip.id && st.trackId === track.id) {
        const l = findClip(p, leader)!;
        const delta = st.startMs - clip.startMs;
        s2.commit((pp) => moveClip(pp, leader, l.track.id, l.clip.startMs + delta));
        return;
      }
      const dest = p.tracks.find((tr_) => tr_.id === st.trackId);
      const at = dest?.kind === 'main' ? msAt(ev.clientX) : st.startMs;
      s2.commit((pp) => moveClip(pp, clip.id, st.trackId, at));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const onTrimDown = (e: React.PointerEvent, clip: Clip, edge: 'start' | 'end') => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const s = useStore.getState();
    const id = leaderFor(s.project!, clip.id);
    s.select([clip.id]);
    s.begin();
    const base = findClip(s.project!, id)!.clip;
    const x0 = e.clientX;
    const exclude = new Set([clip.id, id]);
    if (s.tool === 'roll') {
      // roll the cut at this edge: with the clip after it (end) or before it (start)
      const hit = findClip(s.project!, id)!;
      const left = edge === 'end' ? hit.clip : hit.track.clips[hit.index - 1];
      const before = s.project!;
      const rollMove = (ev: PointerEvent) => {
        const d = (ev.clientX - x0) / pxPerMs;
        if (left) useStore.getState().live(() => rollEdit(before, left.id, d));
      };
      const rollUp = () => {
        useStore.getState().end();
        window.removeEventListener('pointermove', rollMove);
        window.removeEventListener('pointerup', rollUp);
      };
      window.addEventListener('pointermove', rollMove);
      window.addEventListener('pointerup', rollUp);
      return;
    }
    const move = (ev: PointerEvent) => {
      const d = (ev.clientX - x0) / pxPerMs;
      const raw = edge === 'start' ? base.startMs + d : base.startMs + base.durationMs + d;
      const sn = snapMs(raw, exclude);
      setSnapLine(sn.hit);
      useStore.getState().live((p) => trimClip(p, id, edge, sn.ms));
    };
    const up = () => {
      setSnapLine(null);
      useStore.getState().end();
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // drops from the media panel and the OS
  const dropTarget = (e: React.DragEvent) => {
    const row = rowAt(e.clientY);
    return { trackId: typeof row === 'object' ? row.track.id : null, ms: msAt(e.clientX) };
  };
  const onDragOver = (e: React.DragEvent) => {
    const tr_ = e.dataTransfer.types;
    if (!tr_.includes(DRAG_ASSET) && !tr_.includes(DRAG_TEXT) && !tr_.includes(DRAG_EFFECT) && !tr_.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    setDropHint(dropTarget(e));
  };
  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDropHint(null);
    const { trackId, ms } = dropTarget(e);
    const s = useStore.getState();
    const assetData = e.dataTransfer.getData(DRAG_ASSET);
    const textData = e.dataTransfer.getData(DRAG_TEXT);
    const effectData = e.dataTransfer.getData(DRAG_EFFECT);
    if (effectData) {
      A.addEffect(effectData as EffectType, ms, trackId ?? undefined);
      return;
    }
    if (assetData) {
      const [id, as] = assetData.split(':');
      const a = s.project!.assets.find((x) => x.id === id);
      if (!a) return;
      const clip = as === 'audio' ? baseClip({ kind: 'media', assetId: a.id, durationMs: a.durationMs, audioOnly: true }) : clipFromAsset(a);
      s.commit((p) => placeClips(p, [clip], ms, trackId ?? undefined), [clip.id]);
    } else if (textData) {
      A.addText(TEXT_PRESETS[Number(textData)]?.style ?? {}, ms, trackId ?? undefined);
    } else if (e.dataTransfer.files.length) {
      const paths = [...e.dataTransfer.files].map((f) => window.api.pathForFile(f)).filter(Boolean);
      const assets = await A.importPaths(paths);
      if (assets.length) {
        const clips = assets.map(clipFromAsset);
        useStore.getState().commit((p) => placeClips(p, clips, ms, trackId ?? undefined), clips.map((c) => c.id));
      }
    }
  };

  const selClip = selection.length === 1 ? findClip(project, selection[0]) : null;
  const canExtract = !!selClip && selClip.track.kind !== 'audio' && !selClip.clip.linkId && assetOf(project, selClip.clip)?.kind === 'video' && !!assetOf(project, selClip.clip)?.hasAudio;

  return (
    <section className="timeline" data-testid="timeline">
      <div className="tl-toolbar">
        <TimelinePicker />
        <button className="icon-btn" title={t("Split (S / Ctrl+B)")} onClick={A.split} data-testid="split"><IconSplit /></button>
        <button className="icon-btn" title={t("Delete (Del)")} onClick={A.remove} disabled={!selection.length} data-testid="delete"><IconTrash /></button>
        <button className="icon-btn" title={t("Duplicate (Ctrl+D)")} onClick={A.duplicate} disabled={!selection.length}><IconDuplicate /></button>
        <button className="icon-btn" title={t("Copy (Ctrl+C)")} onClick={A.copy} disabled={!selection.length}><IconCopy /></button>
        <button className="icon-btn" title={t("Extract audio")} onClick={A.detachAudio} disabled={!canExtract}><IconDetach /></button>
        <button className="icon-btn" title={t("Unlink")} onClick={A.unlinkSel} disabled={!selClip?.clip.linkId}><IconUnlink /></button>
        <button className="icon-btn" title={t("Freeze frame at playhead")} onClick={() => void A.freezeFrame()}><IconSnow /></button>
        <button className="icon-btn" title={t("Add/remove marker (M)")} onClick={A.toggleMarker} data-testid="marker"><IconMarker /></button>
        <div className="tool-seg" role="radiogroup" aria-label={t("Timeline tool")}>
          {([['select', t('Select and move (A)')], ['roll', t('Roll: move a cut between two clips (R)')], ['slip', t('Slip: show another part of the clip in the same place (Y)')], ['slide', t('Slide: move a clip between its neighbours (U)')]] as const).map(([id, label]) => (
            <button key={id} role="radio" aria-checked={tool === id} className={tool === id ? 'on' : ''} title={label} onClick={() => useStore.getState().setTool(id)} data-testid={`tool-${id}`}>
              {id === 'select' ? '↖' : id === 'roll' ? '⇹' : id === 'slip' ? '⇆' : '↔'}
            </button>
          ))}
        </div>
        <span className="sep" />
        <button className={`icon-btn ${snapping ? 'on' : ''}`} title={t("Snapping (N)")} onClick={() => useStore.getState().toggleSnapping()} data-testid="snap"><IconMagnet /></button>
        <div className="zoom">
          <button className="icon-btn" title={t("Zoom out (Ctrl -)")} onClick={() => useStore.getState().setZoom(pxPerSec / 1.25)}><IconZoomOut /></button>
          <input type="range" min={0} max={100} value={(Math.log(pxPerSec / 4) / Math.log(200)) * 100} onChange={(e) => useStore.getState().setZoom(4 * Math.pow(200, Number(e.target.value) / 100))} aria-label={t("Zoom")} />
          <button className="icon-btn" title={t("Zoom in (Ctrl +)")} onClick={() => useStore.getState().setZoom(pxPerSec * 1.25)}><IconZoomIn /></button>
          <button className="icon-btn" title={t("Fit timeline")} onClick={fit}><IconFit /></button>
        </div>
      </div>
      <div className="tl-body">
        <div className="tl-headers" ref={headRef}>
          <div className="ruler-pad" />
          <div style={{ height: contentH, position: 'relative' }}>
            {rows.map((r) => <TrackHeader key={r.track.id} row={r} />)}
          </div>
        </div>
        <div
          className="tl-scroll"
          ref={scrollRef}
          tabIndex={0}
          role="region"
          aria-label={t("Timeline")}
          onScroll={(e) => {
            if (headRef.current) headRef.current.scrollTop = e.currentTarget.scrollTop;
          }}
          onDragOver={onDragOver}
          onDragLeave={() => setDropHint(null)}
          onDrop={onDrop}
        >
          <div className="tl-content" style={{ width: contentW }} onPointerDown={onBackgroundDown}>
            <Ruler width={contentW} pxPerSec={pxPerSec} markers={project.markers ?? []} />
            <div style={{ position: 'relative', height: contentH }}>
              {rows.map((r) => (
                <div
                  key={r.track.id}
                  className={`track ${r.track.locked ? 'locked' : ''} ${dropHint?.trackId === r.track.id || (drag && drag.trackId === r.track.id) ? 'drop' : ''}`}
                  style={{ position: 'absolute', left: 0, right: 0, top: r.top, height: r.h, margin: 0 }}
                  data-testid={`track-${r.track.kind}`}
                >
                  {r.track.clips.map((c) => (
                    <ClipView
                      key={c.id}
                      clip={c}
                      track={r.track}
                      asset={assetOf(project, c)}
                      beats={beatTimes(project, c)}
                      pxPerMs={pxPerMs}
                      selected={selection.includes(c.id)}
                      dragging={drag?.clipId === c.id}
                      onDown={onClipDown}
                      onTrim={onTrimDown}
                      compoundName={c.compound ? project.timelines?.find((tl) => tl.id === c.compound!.timelineId)?.name : undefined}
                      onMenu={(e) => {
                        e.preventDefault();
                        if (!selection.includes(c.id)) useStore.getState().select([c.id]);
                        setMenu({ x: e.clientX, y: e.clientY, clipId: c.id });
                      }}
                    />
                  ))}
                  {r.track.kind === 'main' &&
                    r.track.clips.slice(0, -1).map((c, i) => {
                      const next = r.track.clips[i + 1];
                      const at = c.transition ? next.startMs + c.transition.durationMs / 2 : next.startMs;
                      return (
                        <div
                          key={`tr${c.id}`}
                          className={`tr-chip ${c.transition ? 'on' : ''}`}
                          style={{ left: PAD + at * pxPerMs }}
                          title={c.transition ? t("Transition: {type}", { type: c.transition.type }) : t("Add a transition")}
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            useStore.getState().select([c.id]);
                            if (!c.transition) A.applyTransition('dissolve');
                          }}
                          data-testid="transition-chip"
                        >
                          <IconTransition />
                        </div>
                      );
                    })}
                  {r.track.kind === 'main' && r.track.clips.length === 0 && (
                    <div className="tl-empty" style={{ top: 0, bottom: 0 }}>{t("Drop a clip here to begin")}</div>
                  )}
                </div>
              ))}
              {drag && <Ghost drag={drag} project={project} rows={rows} pxPerMs={pxPerMs} />}
            </div>
            <Playhead pxPerMs={pxPerMs} />
            {snapLine !== null && <div className="snapline" style={{ left: PAD + snapLine * pxPerMs }} />}
            {dropHint && <div className="snapline" style={{ left: PAD + dropHint.ms * pxPerMs, background: 'var(--accent)' }} />}
          </div>
        </div>
      </div>
      {menu && <ClipMenu at={menu} onClose={() => setMenu(null)} />}
    </section>
  );
}

function Ghost({ drag, project, rows, pxPerMs }: { drag: NonNullable<DragState>; project: Project; rows: Row[]; pxPerMs: number }) {
  const hit = findClip(project, drag.clipId);
  if (!hit) return null;
  const row = rows.find((r) => r.track.id === drag.trackId);
  if (row?.track.kind === 'main' && drag.insertAt !== undefined) {
    const others = row.track.clips.filter((c) => c.id !== drag.clipId);
    const x = drag.insertAt < others.length ? others[drag.insertAt].startMs : others.reduce((m, c) => m + c.durationMs, 0);
    return <div className="insert-line" style={{ left: PAD + x * pxPerMs, top: row.top - 4, height: row.h + 8 }} />;
  }
  const top = row ? row.top : drag.trackId === 'new' ? (hit.track.kind === 'audio' ? rows[rows.length - 1].top + rows[rows.length - 1].h + 2 : 0) : 0;
  const kind = hit.clip.kind === 'text' ? 'text' : hit.track.kind === 'audio' ? 'audio' : 'video';
  return <div className={`clip ghost ${kind}`} style={{ left: PAD + drag.startMs * pxPerMs, width: hit.clip.durationMs * pxPerMs, top, height: row?.h ?? 40, bottom: 'auto' }} />;
}

function TrackHeader({ row }: { row: Row }) {
  const tr_ = row.track;
  const toggle = (k: 'locked' | 'muted' | 'hidden') => useStore.getState().commit((p) => ({ ...p, tracks: p.tracks.map((x) => (x.id === tr_.id ? { ...x, [k]: !x[k] } : x)) }));
  const label = tr_.kind === 'main' ? t("Main") : tr_.kind === 'video' ? t("Overlay") : tr_.captions ? t("Captions") : tr_.kind === 'text' ? t("Text") : tr_.kind === 'effect' ? t("Effects") : t("Audio");
  return (
    <div className="track-head" style={{ position: 'absolute', top: row.top, height: row.h, left: 0, right: 0, margin: 0 }}>
      <span className="label">{label}</span>
      <button className={`icon-btn ${tr_.locked ? 'on' : ''}`} title={tr_.locked ? t("Unlock track") : t("Lock track")} onClick={() => toggle('locked')}>{tr_.locked ? <IconLock /> : <IconUnlock />}</button>
      {tr_.kind !== 'text' && tr_.kind !== 'effect' && (
        <button className={`icon-btn ${tr_.muted ? 'on' : ''}`} title={tr_.muted ? t("Unmute") : t("Mute")} onClick={() => toggle('muted')} data-testid="mute">{tr_.muted ? <IconMute /> : <IconVolume />}</button>
      )}
      {tr_.kind !== 'audio' && (
        <button className={`icon-btn ${tr_.hidden ? 'on' : ''}`} title={tr_.hidden ? t("Show") : t("Hide")} onClick={() => toggle('hidden')}>{tr_.hidden ? <IconEyeOff /> : <IconEye />}</button>
      )}
    </div>
  );
}

function Ruler({ width, pxPerSec, markers }: { width: number; pxPerSec: number; markers: Marker[] }) {
  const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
  const step = steps.find((s) => s * pxPerSec >= 90) ?? 600;
  const minor = step / 5;
  const ticks: JSX.Element[] = [];
  const end = (width - PAD) / pxPerSec;
  for (let i = 0, tr_ = 0; tr_ <= end; i++, tr_ = i * minor) {
    const major = i % 5 === 0;
    const x = PAD + tr_ * pxPerSec;
    ticks.push(<div key={i} className="tick" style={{ left: x, height: major ? 10 : 5 }} />);
    if (major) {
      const label = step < 1 ? `${tr_.toFixed(1)}s` : `${String(Math.floor(tr_ / 60)).padStart(2, '0')}:${String(Math.floor(tr_ % 60)).padStart(2, '0')}`;
      ticks.push(<span key={`l${i}`} className="tick-label" style={{ left: x }}>{label}</span>);
    }
  }
  return (
    <div className="ruler" data-testid="ruler">
      {ticks}
      {markers.map((m) => (
        <span key={`m${m.t}`} className={`marker${m.name ? ' named' : ''}`} style={{ left: PAD + (m.t / 1000) * pxPerSec, ...(m.color ? { background: m.color } : {}) }} title={m.name || t("Marker")}>
          {m.name && <span className="marker-name">{m.name}</span>}
        </span>
      ))}
    </div>
  );
}

function Playhead({ pxPerMs }: { pxPerMs: number }) {
  const tr_ = useStore((s) => s.playheadMs);
  return <div className="playhead" style={{ left: PAD + tr_ * pxPerMs }} data-testid="playhead" />;
}

const ClipView = memo(function ClipView(props: {
  clip: Clip;
  track: Track;
  asset?: MediaAsset;
  beats: number[];
  pxPerMs: number;
  selected: boolean;
  dragging: boolean;
  onDown: (e: React.PointerEvent, c: Clip, tr_: Track) => void;
  onTrim: (e: React.PointerEvent, c: Clip, edge: 'start' | 'end') => void;
  onMenu: (e: React.MouseEvent) => void;
  compoundName?: string;
}) {
  useLanguage(); // re-render tooltips when the interface language changes
  const { clip, track, asset, pxPerMs } = props;
  const isAudio = track.kind === 'audio' || clip.audioOnly || asset?.kind === 'audio';
  const kind = clip.kind === 'text' ? 'text' : clip.kind === 'effect' ? 'effect' : clip.kind === 'compound' ? 'compound' : isAudio ? 'audio' : 'video';
  const w = Math.max(2, clip.durationMs * pxPerMs);
  const offline = asset?.status === 'offline';
  const label =
    clip.kind === 'text' ? clip.text?.content.split('\n')[0] || t("Text")
      : clip.kind === 'effect' ? EFFECTS.find((e) => e.type === clip.effect?.type)?.name ?? t("Effect")
        : clip.kind === 'compound' ? `⧉ ${props.compoundName ?? t('Compound clip')}`
          : asset?.name ?? t("Missing media");
  const kfTimes = props.selected ? [...new Set(Object.values(clip.keyframes ?? {}).flatMap((k) => k?.map((x) => x.t) ?? []))] : [];
  const badges = [
    clip.speed?.curve ? 'curve' : clip.speed && clip.speed.rate !== 1 ? `${clip.speed.rate}x` : null,
    clip.reversed ? 'rev' : null,
    clip.stabilize ? 'stab' : null,
    clip.denoise ? 'dn' : null,
    clip.filter || clip.color || clip.lut ? 'color' : null,
    clip.mask ? 'mask' : null,
    clip.chroma ? 'key' : null,
    clip.anim ? 'anim' : null,
  ].filter(Boolean);
  return (
    <div
      className={`clip ${kind} ${props.selected ? 'selected' : ''} ${offline ? 'offline' : ''}`}
      style={{ left: PAD + clip.startMs * pxPerMs, width: w, opacity: props.dragging ? 0.35 : undefined }}
      onPointerDown={(e) => props.onDown(e, clip, track)}
      onContextMenu={props.onMenu}
      onDoubleClick={clip.kind === 'compound' ? () => A.openCompound(clip.id) : undefined}
      data-testid="clip"
      data-clip-id={clip.id}
    >
      {kind === 'video' && asset?.filmstripPath && <Filmstrip asset={asset} clip={clip} width={w} height={rowH(track)} />}
      {(kind === 'audio' || (kind === 'video' && clip.volume > 0)) && asset?.waveformPath && (
        <Waveform asset={asset} clip={clip} width={w} height={kind === 'audio' ? rowH(track) : 18} bottom={kind === 'video'} />
      )}
      <span className="clip-label">
        {clip.linkId && <span className="link"><IconLink /></span>}
        {offline ? '⚠ ' : ''}{label} · {shortDuration(clip.durationMs)}
      </span>
      {badges.length > 0 && w > 240 && <span className="badges">{badges.map((b) => <span key={b}>{b}</span>)}</span>}
      {props.beats.map((b) => <i key={b} className="beat" style={{ left: (b - clip.startMs) * pxPerMs }} />)}
      {kfTimes.length > 0 && <span className="kfs">{kfTimes.map((tr_) => <i key={tr_} style={{ left: tr_ * pxPerMs }} />)}</span>}
      {clip.fadeInMs > 0 && <div className="fade" style={{ left: 0, width: clip.fadeInMs * pxPerMs, clipPath: 'polygon(0 0, 100% 0, 0 100%)' }} />}
      {clip.fadeOutMs > 0 && <div className="fade" style={{ right: 0, width: clip.fadeOutMs * pxPerMs, clipPath: 'polygon(0 0, 100% 0, 100% 100%)' }} />}
      {!track.locked && (
        <>
          <div className="trim l" onPointerDown={(e) => props.onTrim(e, clip, 'start')} data-testid="trim-start" />
          <div className="trim r" onPointerDown={(e) => props.onTrim(e, clip, 'end')} data-testid="trim-end" />
        </>
      )}
    </div>
  );
});

const MAX_CANVAS = 4096;

function Filmstrip({ asset, clip, width, height }: { asset: MediaAsset; clip: Clip; width: number; height: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || !asset.filmstripPath) return;
    let alive = true;
    void loadSprite(asset.filmstripPath).then((img) => {
      if (!alive) return;
      const cw = Math.min(MAX_CANVAS, Math.ceil(width));
      c.width = cw;
      c.height = height;
      const ctx = c.getContext('2d')!;
      const th = tileHeight(asset);
      const tiles = asset.filmstripTiles ?? 1;
      const tw = (height * FILMSTRIP_TILE_W) / th; // displayed tile width (css px)
      const k = cw / width;
      for (let x = 0; x < width; x += tw) {
        let idx = 0;
        if (asset.kind !== 'image' && asset.durationMs > 0) {
          const tr_ = clip.inMs + (x + tw / 2) / (width / clip.durationMs);
          idx = Math.min(tiles - 1, Math.max(0, Math.floor((tr_ / asset.durationMs) * tiles)));
        }
        ctx.drawImage(img, idx * FILMSTRIP_TILE_W, 0, FILMSTRIP_TILE_W, th, x * k, 0, tw * k, height);
      }
    });
    return () => {
      alive = false;
    };
  }, [asset.filmstripPath, asset.filmstripTiles, clip.inMs, clip.durationMs, width, height]);
  return <canvas ref={ref} style={{ opacity: 0.85 }} />;
}

function Waveform({ asset, clip, width, height, bottom }: { asset: MediaAsset; clip: Clip; width: number; height: number; bottom: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || !asset.waveformPath) return;
    let alive = true;
    void loadPeaks(asset.waveformPath).then((d) => {
      if (!alive) return;
      c.width = Math.min(MAX_CANVAS, Math.ceil(width));
      c.height = height;
      drawPeaks(c, d, clip.inMs, clip.durationMs, bottom ? 'rgba(255,255,255,0.55)' : 'rgba(160,255,210,0.75)');
    });
    return () => {
      alive = false;
    };
  }, [asset.waveformPath, clip.inMs, clip.durationMs, width, height, bottom]);
  return <canvas ref={ref} style={bottom ? { top: 'auto', bottom: 0, height } : undefined} />;
}

function ClipMenu({ at, onClose }: { at: { x: number; y: number; clipId: string }; onClose: () => void }) {
  const project = useStore((s) => s.project!);
  useEffect(() => {
    const h = () => onClose();
    window.addEventListener('pointerdown', h);
    window.addEventListener('blur', h);
    return () => {
      window.removeEventListener('pointerdown', h);
      window.removeEventListener('blur', h);
    };
  }, [onClose]);
  const hit = findClip(project, at.clipId);
  if (!hit) return null;
  const a = assetOf(project, hit.clip);
  const item = (label: string, kbd: string, fn: () => void, disabled = false) => (
    <button disabled={disabled} onPointerDown={(e) => e.stopPropagation()} onClick={() => { onClose(); fn(); }}>
      {label}<span className="kbd">{kbd}</span>
    </button>
  );
  const mod = window.platform === 'darwin' ? '⌘' : 'Ctrl+';
  return (
    <div className="ctx" style={{ left: at.x, top: Math.min(at.y, window.innerHeight - 240) }} role="menu">
      {item(t("Split at playhead"), 'S', A.split)}
      {item(t("Duplicate"), `${mod}D`, A.duplicate)}
      {item(t("Copy"), `${mod}C`, A.copy)}
      {item(t("Cut"), `${mod}X`, A.cut)}
      {item(t("Extract audio"), '', A.detachAudio, !(hit.track.kind !== 'audio' && a?.kind === 'video' && a.hasAudio && !hit.clip.linkId))}
      {item(t("Unlink"), '', A.unlinkSel, !hit.clip.linkId)}
      {item(t("Make compound clip"), 'Alt+G', A.makeCompoundSel, hit.clip.kind === 'effect')}
      {hit.clip.kind === 'compound' && item(t("Open compound clip"), '', () => A.openCompound(hit.clip.id))}
      {item(t("Delete"), t("Del"), A.remove)}
    </div>
  );
}

/** Which timeline is open, and making, copying, renaming and removing timelines. */
function TimelinePicker() {
  const project = useStore((s) => s.project!);
  const list = listTimelines(project);
  const open = currentId(project);
  const go = (fn: (p: Project) => Project) => useStore.getState().commit(fn, []);
  return (
    <div className="tl-picker">
      <select value={open} onChange={(e) => go((p) => switchTimeline(p, e.target.value))} aria-label={t("Timeline")} data-testid="tl-select">
        {list.map((x) => <option key={x.id} value={x.id}>{x.name === 'Timeline 1' ? t('Timeline 1') : x.name}</option>)}
      </select>
      <button className="icon-btn" title={t("New timeline")} onClick={() => go((p) => newTimeline(p, t('Timeline {n}', { n: list.length + 1 })))} data-testid="tl-new">＋</button>
      <button className="icon-btn" title={t("Duplicate this timeline")} onClick={() => go((p) => duplicateTimeline(p, t('{name} copy', { name: currentName(p) })))} data-testid="tl-duplicate">⧉</button>
      <button className="icon-btn" title={t("Rename this timeline")} onClick={() => void ask(t('Timeline name'), currentName(project)).then((n) => { if (n?.trim()) go((p) => renameTimeline(p, currentId(p), n.trim())); })} data-testid="tl-rename">✎</button>
      <button
        className="icon-btn"
        title={t("Delete this timeline")}
        disabled={list.length < 2}
        onClick={() => {
          if (!window.confirm(t('Delete the timeline “{name}”? Undo brings it back.', { name: currentName(project) }))) return;
          go((p) => { const id = currentId(p); const other = listTimelines(p).find((x) => x.id !== id)!; return deleteTimeline(switchTimeline(p, other.id), id); });
        }}
        data-testid="tl-delete"
      >
        ✕
      </button>
    </div>
  );
}

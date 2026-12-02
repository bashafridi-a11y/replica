import { useEffect, useRef, useState } from 'react';
import { baseClip, placeClips } from '../../shared/timeline';
import { FILMSTRIP_TILE_W, MediaAsset, TextStyle, type Bin } from '../../shared/types';
import * as A from '../lib/actions';
import { api, mediaUrl, previewSrc } from '../lib/api';
import { VoiceRecorder } from './VoiceRecorder';
import { shortDuration } from '../lib/format';
import { drawPeaks, loadPeaks, tileHeight } from '../lib/peaks';
import { useStore } from '../lib/store';
import { EFFECTS, FILTERS, TRANSITIONS } from '../../shared/looks';
import { IconAudio, IconCaptions, IconFilter, IconImage, IconMedia, IconPlus, IconSparkle, IconSticker, IconText, IconTransition, IconWarn } from './icons';
import { AutoPanel } from './AutoPanel';
import { CaptionsPanel } from './CaptionsPanel';
import { StickersTab } from './Stickers';
import { t, tk, tn } from '../lib/i18n';
import { addKeywords, allKeywords, deleteBin, moveToBin, newBin, parseKeywords, removeKeyword, renameBin, searchLibrary, setRating } from '../../shared/library';
import { ask } from './Ask';

export const DRAG_ASSET = 'application/x-rw-asset';
export const DRAG_TEXT = 'application/x-rw-text';
export const DRAG_EFFECT = 'application/x-rw-effect';

export const TEXT_PRESETS: { label: string; style: Partial<TextStyle> }[] = [
  { label: tk('Default'), style: {} },
  { label: tk('Title'), style: { content: tk('Big title'), fontFamily: 'Montserrat', fontSize: 140, bold: true } },
  { label: tk('Subtitle'), style: { content: tk('A line of subtitle'), fontSize: 64, bold: false, shadow: true } },
  { label: tk('Outline'), style: { content: tk('OUTLINE'), fontFamily: 'Bebas Neue', fontSize: 160, bold: false, color: '#ffffff', strokeColor: '#000000', strokeWidth: 8, shadow: false } },
  { label: tk('Label'), style: { content: tk('Label'), fontSize: 72, color: '#111111', background: '#ffd24d', shadow: false } },
  { label: tk('Elegant'), style: { content: tk('Elegant'), fontFamily: 'Playfair Display', fontSize: 120, italic: true, bold: false } },
  { label: tk('Marker'), style: { content: tk('hand drawn'), fontFamily: 'Permanent Marker', fontSize: 110, bold: false, color: '#ff6fb1' } },
  { label: tk('Mono'), style: { content: 'code_mode', fontFamily: 'JetBrains Mono', fontSize: 80, bold: true, color: '#3ccf91', background: '#0e0f12' } },
];

type Tab = 'media' | 'ai' | 'audio' | 'text' | 'captions' | 'stickers' | 'transitions' | 'effects' | 'filters';

export function LeftPanel() {
  const [tab, setTab] = useState<Tab>('media');
  return (
    <aside className="left">
      <div className="tabs" role="tablist">
        <button className={`tab ${tab === 'media' ? 'on' : ''}`} onClick={() => setTab('media')} role="tab" data-testid="tab-media"><IconMedia />{t("Media")}</button>
        <button className={`tab ${tab === 'ai' ? 'on' : ''}`} onClick={() => setTab('ai')} role="tab" data-testid="tab-ai"><IconSparkle />{t("AI")}</button>
        <button className={`tab ${tab === 'audio' ? 'on' : ''}`} onClick={() => setTab('audio')} role="tab" data-testid="tab-audio"><IconAudio />{t("Audio")}</button>
        <button className={`tab ${tab === 'text' ? 'on' : ''}`} onClick={() => setTab('text')} role="tab" data-testid="tab-text"><IconText />{t("Text")}</button>
        <button className={`tab ${tab === 'captions' ? 'on' : ''}`} onClick={() => setTab('captions')} role="tab" data-testid="tab-captions"><IconCaptions />{t("Captions")}</button>
        <button className={`tab ${tab === 'stickers' ? 'on' : ''}`} onClick={() => setTab('stickers')} role="tab" data-testid="tab-stickers"><IconSticker />{t("Stickers")}</button>
        <button className={`tab ${tab === 'transitions' ? 'on' : ''}`} onClick={() => setTab('transitions')} role="tab" data-testid="tab-transitions"><IconTransition />{t("Transitions")}</button>
        <button className={`tab ${tab === 'effects' ? 'on' : ''}`} onClick={() => setTab('effects')} role="tab" data-testid="tab-effects"><IconSparkle />{t("Effects")}</button>
        <button className={`tab ${tab === 'filters' ? 'on' : ''}`} onClick={() => setTab('filters')} role="tab" data-testid="tab-filters"><IconFilter />{t("Filters")}</button>
      </div>
      <div className="panel-body">
        {tab === 'media' && <MediaTab />}
        {tab === 'ai' && <AutoPanel />}
        {tab === 'audio' && <AudioTab />}
        {tab === 'text' && <TextTab />}
        {tab === 'captions' && <CaptionsPanel />}
        {tab === 'stickers' && <StickersTab />}
        {tab === 'transitions' && <TransitionsTab />}
        {tab === 'effects' && <EffectsTab />}
        {tab === 'filters' && <FiltersTab />}
      </div>
    </aside>
  );
}

function useFileDrop(onPaths: (paths: string[]) => void) {
  const [over, setOver] = useState(false);
  return {
    over,
    props: {
      onDragOver: (e: React.DragEvent) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setOver(true);
        }
      },
      onDragLeave: () => setOver(false),
      onDrop: (e: React.DragEvent) => {
        e.preventDefault();
        setOver(false);
        const paths = [...e.dataTransfer.files].map((f) => api.pathForFile(f)).filter(Boolean);
        if (paths.length) onPaths(paths);
      },
    },
  };
}

const NO_BINS: Bin[] = [];

function MediaTab() {
  const all = useStore((s) => s.project!.assets);
  const bins = useStore((s) => s.project!.bins ?? NO_BINS);
  const [query, setQuery] = useState('');
  const [bin, setBin] = useState<string | null>(null);
  const [minRating, setMinRating] = useState(0);
  const [keyword, setKeyword] = useState('');
  const [indexing, setIndexing] = useState<string | null>(null);
  const visual = all.filter((a) => a.kind !== 'audio');
  const hits = searchLibrary(visual, { query, bin, minRating, keyword });
  const keywords = allKeywords(visual);
  const drop = useFileDrop((p) => void A.importPaths(p));
  const curBin = bins.find((b) => b.id === bin);
  const unindexed = all.filter((a) => a.hasAudio && a.status === 'ok' && !a.speech && a.kind !== 'image').length;
  const runIndex = async () => {
    try {
      const n = await A.indexSpeech((d, total) => setIndexing(t('Listening… {done} of {total}', { done: d, total })));
      useStore.getState().toast(tn(n, 'Indexed what is said in {n} clip', 'Indexed what is said in {n} clips', { n }), 'success');
    } catch (e) {
      useStore.getState().toast((e as Error).message, 'error');
    } finally {
      setIndexing(null);
    }
  };
  const filtering = !!(query || bin !== null || minRating || keyword);
  return (
    <div {...drop.props}>
      <div className={`dropzone ${drop.over ? 'over' : ''}`}>
        <button className="btn primary" onClick={() => void A.pickAndImport()} data-testid="import"><IconPlus />  {t("Import")}</button>
        <div className="note">{t("or drop videos, photos and sound here")}</div>
      </div>
      <SourceViewer />
      <MulticamDialog />
      {visual.length > 0 && (
        <div className="lib-bar">
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("Search names, keywords and what's said")} aria-label={t("Search media")} data-testid="media-search" />
          <div className="lib-row">
            <select value={bin ?? '*'} onChange={(e) => setBin(e.target.value === '*' ? null : e.target.value)} aria-label={t("Bin")} data-testid="bin-filter">
              <option value="*">{t("All media")}</option>
              <option value="">{t("Not in a bin")}</option>
              {bins.map((b) => <option key={b.id} value={b.id}>📁 {b.name}</option>)}
            </select>
            <button className="btn ghost" title={t("New bin")} onClick={() => void ask(t("Bin name"), t("New bin")).then((n) => { if (!n?.trim()) return; let id = ''; A.updateProject((p) => { const r = newBin(p, n); id = r.binId; return r.project; }); setBin(id); })} data-testid="bin-new">+📁</button>
            {curBin && <button className="btn ghost" title={t("Rename bin")} onClick={() => void ask(t("Bin name"), curBin.name).then((n) => n?.trim() && A.updateProject((p) => renameBin(p, curBin.id, n)))}>✎</button>}
            {curBin && <button className="btn ghost" title={t("Delete bin (its media stay in the project)")} onClick={() => { A.updateProject((p) => deleteBin(p, curBin.id)); setBin(null); }} data-testid="bin-delete">🗑</button>}
            <select value={minRating} onChange={(e) => setMinRating(Number(e.target.value))} aria-label={t("Rating")} data-testid="rating-filter">
              <option value={0}>{t("Any rating")}</option>
              {[1, 2, 3, 4, 5].map((r) => <option key={r} value={r}>{'★'.repeat(r)}+</option>)}
            </select>
          </div>
          {keywords.length > 0 && (
            <div className="lib-row chips">
              {keywords.map((k) => <button key={k} className={`chip ${keyword === k ? 'on' : ''}`} onClick={() => setKeyword(keyword === k ? '' : k)} data-testid="kw-chip">#{k}</button>)}
            </div>
          )}
          {unindexed > 0 && (
            <button className="btn ghost" style={{ width: '100%' }} disabled={!!indexing} onClick={() => void runIndex()} title={t("Listens to each clip offline so search can find words that are said")} data-testid="index-speech">
              {indexing ? <><span className="spinner" /> {indexing}</> : tn(unindexed, 'Make what is said searchable ({n} clip)', 'Make what is said searchable ({n} clips)', { n: unindexed })}
            </button>
          )}
        </div>
      )}
      {hits.length > 0 && (
        <div className="media-grid">
          {hits.map((h) => <AssetTile key={h.asset.id} a={h.asset} />)}
        </div>
      )}
      {filtering && visual.length > 0 && !hits.length && <div className="note" style={{ padding: 8 }} data-testid="search-empty">{t("Nothing matches.")}</div>}
      {hits.some((h) => h.speech.length) && (
        <div className="speech-hits" data-testid="speech-hits">
          <div className="note">{t("Said in")}</div>
          {hits.filter((h) => h.speech.length).map((h) => h.speech.map((s, i) => (
            <button key={h.asset.id + i} className="speech-hit" onClick={() => A.openSourceAt(h.asset, s.ms)} data-testid="speech-hit">
              <b>{h.asset.name}</b> <span className="dur">{mmss(s.ms)}</span>
              <span className="said">“{s.text}”</span>
            </button>
          )))}
        </div>
      )}
    </div>
  );
}

/** Pick the angles (videos filmed at the same time) for a multicam clip; they're lined up by their sound. */
function MulticamDialog() {
  const pick = useStore((s) => s.multicamPick);
  const all = useStore((s) => s.project!.assets);
  const [busy, setBusy] = useState(false);
  if (!pick) return null;
  const vids = all.filter((a) => a.kind === 'video' && a.status !== 'offline');
  const close = () => useStore.getState().setMulticamPick(null);
  const toggle = (id: string) => useStore.getState().setMulticamPick(pick.includes(id) ? pick.filter((x) => x !== id) : [...pick, id]);
  return (
    <div className="scrim" onMouseDown={close}>
      <div className="modal" style={{ width: 400 }} onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label={t("Create multicam")}>
        <h2>{t("Create multicam")}</h2>
        <div className="note">{t("Tick the videos filmed at the same moment. They're lined up by their sound, so each needs to have recorded it.")}</div>
        <div className="mc-list">
          {vids.map((a) => (
            <label key={a.id} className="check" title={a.hasAudio ? '' : t('No sound: can’t be lined up')}>
              <input type="checkbox" checked={pick.includes(a.id)} disabled={!a.hasAudio} onChange={() => toggle(a.id)} data-testid="mc-angle" />  {a.name}{!a.hasAudio && ` · ${t('no sound')}`}
            </label>
          ))}
        </div>
        <div className="note">{t("The first video you tick is angle 1 and gives the sound; you can change that later.")}</div>
        <div className="actions" style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button className="btn ghost" onClick={close}>{t("Cancel")}</button>
          <button className="btn primary" disabled={pick.length < 2 || busy} onClick={async () => { setBusy(true); try { await A.createMulticam(pick.filter((id) => vids.some((v) => v.id === id))); close(); } finally { setBusy(false); } }} data-testid="mc-create">
            {busy ? <span className="spinner" /> : t("Line up and create")}
          </button>
        </div>
      </div>
    </div>
  );
}

const mmss = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}.${Math.floor((ms % 1000) / 100)}`;

/** The source viewer: play a media file, mark in and out, then insert, overwrite or append it at the playhead. */
function SourceViewer() {
  const src = useStore((s) => s.source);
  const a = useStore((s) => (s.source ? s.project!.assets.find((x) => x.id === s.source!.assetId) : undefined));
  const ref = useRef<HTMLVideoElement>(null);
  if (!src || !a) return null;
  const dur = a.kind === 'image' ? 0 : a.durationMs;
  const set = (patch: Partial<NonNullable<typeof src>>) => useStore.getState().setSource({ ...useStore.getState().source!, ...patch });
  const seek = (ms: number) => {
    set({ atMs: ms });
    if (ref.current) ref.current.currentTime = ms / 1000;
  };
  const inMs = src.inMs ?? 0;
  const outMs = src.outMs ?? dur;
  return (
    <div className="source-viewer" data-testid="source-viewer">
      <div className="source-head">
        <b title={a.name}>{a.name}</b>
        <button className="btn ghost" style={{ height: 22 }} onClick={() => A.openSource(null)} aria-label={t("Close the source viewer")}>×</button>
      </div>
      {a.kind === 'video' || a.kind === 'audio' ? (
        <video ref={ref} src={previewSrc(a)} className="source-video" onLoadedMetadata={(e) => { e.currentTarget.currentTime = (useStore.getState().source?.atMs ?? 0) / 1000; }} onTimeUpdate={(e) => set({ atMs: Math.round(e.currentTarget.currentTime * 1000) })} controls={false} muted={false} />
      ) : (
        <img src={previewSrc(a)} className="source-video" alt="" />
      )}
      {dur > 0 && (
        <>
          <div className="source-bar">
            <div className="source-range" style={{ left: `${(inMs / dur) * 100}%`, width: `${((outMs - inMs) / dur) * 100}%` }} />
            <input type="range" min={0} max={dur} value={src.atMs} onChange={(e) => seek(Number(e.target.value))} aria-label={t("Position in the source")} data-testid="source-scrub" />
          </div>
          <div className="source-row">
            <button className="btn ghost" onClick={() => { const v = ref.current; if (v) void (v.paused ? v.play() : v.pause()); }}>{t("Play / pause")}</button>
            <button className="btn" onClick={() => A.markSource('in')} title={t("Mark in (source)")} data-testid="source-in">{t("In")} {mmss(inMs)}</button>
            <button className="btn" onClick={() => A.markSource('out')} title={t("Mark out (source)")} data-testid="source-out">{t("Out")} {mmss(outMs)}</button>
          </div>
        </>
      )}
      <div className="source-row">
        <button className="btn primary" onClick={() => A.sourceEdit('insert')} title={t("Insert source at playhead")} data-testid="source-insert">{t("Insert")}</button>
        <button className="btn" onClick={() => A.sourceEdit('overwrite')} title={t("Overwrite with source at playhead")} data-testid="source-overwrite">{t("Overwrite")}</button>
        <button className="btn" onClick={() => A.sourceEdit('append')} title={t("Append source to the end")} data-testid="source-append">{t("Append")}</button>
      </div>
    </div>
  );
}

function AssetTile({ a }: { a: MediaAsset }) {
  const [tile, setTile] = useState(0);
  const thumbRef = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const th = tileHeight(a);
  const h = thumbRef.current?.clientHeight ?? 90;
  const tileW = (h * FILMSTRIP_TILE_W) / th;
  const bg = a.filmstripPath
    ? { backgroundImage: `url("${mediaUrl(a.filmstripPath)}")`, backgroundPosition: `${-tile * tileW + (thumbRef.current ? (thumbRef.current.clientWidth - tileW) / 2 : 0)}px 0` }
    : undefined;
  return (
    <div
      className={`asset ${a.status === 'offline' ? 'offline' : ''}`}
      draggable={a.status !== 'offline'}
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_ASSET, a.id);
        e.dataTransfer.effectAllowed = 'copy';
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY });
      }}
      onDoubleClick={() => a.status === 'offline' ? void A.relink(a) : A.addAsset(a)}
      title={a.name}
      data-testid="asset"
    >
      <div
        ref={thumbRef}
        className="thumb"
        style={bg}
        onMouseMove={(e) => {
          if (!a.filmstripTiles || a.filmstripTiles < 2) return;
          const r = e.currentTarget.getBoundingClientRect();
          setTile(Math.min(a.filmstripTiles - 1, Math.floor(((e.clientX - r.left) / r.width) * a.filmstripTiles)));
        }}
        onMouseLeave={() => setTile(0)}
      >
        {!a.filmstripPath && (a.kind === 'image' ? <IconImage /> : <IconMedia />)}
      </div>
      {a.status === 'processing' && <span className="state"><span className="spinner" /></span>}
      {a.status === 'offline' && <span className="state badge" style={{ color: 'var(--danger)' }}><IconWarn />  {t("Missing")}</span>}
      {a.kind !== 'image' && <span className="badge dur">{shortDuration(a.durationMs)}</span>}
      {a.status !== 'offline' && <button className="add" title={t("Add at playhead")} onClick={() => A.addAsset(a)} data-testid="asset-add">+</button>}
      {a.status !== 'offline' && <button className="add source" title={t("Open in the source viewer (mark in and out)")} onClick={() => A.openSource(a)} data-testid="asset-source">◧</button>}
      {(a.rating ?? 0) > 0 && <span className="badge stars" data-testid="asset-stars">{'★'.repeat(a.rating!)}</span>}
      <div className="meta">
        <span className="name">{a.name}</span>
        {a.status === 'offline' && <button className="btn" style={{ height: 22, padding: '0 6px' }} onClick={() => void A.relink(a)}>{t("Relink")}</button>}
      </div>
      {menu && <AssetMenu a={a} at={menu} onClose={() => setMenu(null)} />}
    </div>
  );
}

function AssetMenu({ a, at, onClose }: { a: MediaAsset; at: { x: number; y: number }; onClose: () => void }) {
  const bins = useStore((s) => s.project!.bins ?? NO_BINS);
  useEffect(() => {
    const h = () => onClose();
    window.addEventListener('pointerdown', h);
    return () => window.removeEventListener('pointerdown', h);
  }, [onClose]);
  const item = (label: string, fn: () => void, disabled = false) => (
    <button key={label} disabled={disabled} onPointerDown={(e) => e.stopPropagation()} onClick={() => { onClose(); fn(); }}>{label}</button>
  );
  return (
    <div className="ctx" style={{ left: at.x, top: at.y }}>
      {item(t("Add at playhead"), () => A.addAsset(a), a.status === 'offline')}
      {item('Relink…', () => void A.relink(a))}
      {item(t("Show in folder"), () => void api.reveal(a.path), a.status === 'offline')}
      <div className="ctx-sep" />
      <div className="ctx-row" onPointerDown={(e) => e.stopPropagation()}>
        {[0, 1, 2, 3, 4, 5].map((r) => (
          <button key={r} className={(a.rating ?? 0) === r ? 'on' : ''} title={r ? tn(r, '{n} star', '{n} stars', { n: r }) : t('No rating')} onClick={() => { onClose(); A.updateProject((p) => setRating(p, [a.id], r)); }} data-testid={`rate-${r}`}>{r ? '★'.repeat(r) : '☆'}</button>
        ))}
      </div>
      {a.kind === 'video' && item(t("Create multicam…"), () => useStore.getState().setMulticamPick([a.id]))}
      {item(t("Add keywords…"), () => void ask(t("Keywords, separated by commas"), '').then((v) => v && A.updateProject((p) => addKeywords(p, [a.id], parseKeywords(v)))))}
      {(a.keywords ?? []).map((k) => item(t("Remove keyword #{k}", { k }), () => A.updateProject((p) => removeKeyword(p, [a.id], k))))}
      {(bins.length > 0 || a.bin) && <div className="ctx-sep" />}
      {bins.filter((b) => b.id !== a.bin).map((b) => item(t("Move to bin “{name}”", { name: b.name }), () => A.updateProject((p) => moveToBin(p, [a.id], b.id))))}
      {a.bin && item(t("Take out of the bin"), () => A.updateProject((p) => moveToBin(p, [a.id], null)))}
      <div className="ctx-sep" />
      {item(t("Remove from project"), () => A.removeMedia(a))}
    </div>
  );
}

function AudioTab() {
  const all = useStore((s) => s.project!.assets);
  const assets = all.filter((a) => a.kind === 'audio' || (a.kind === 'video' && a.hasAudio));
  const drop = useFileDrop((p) => void A.importPaths(p));
  return (
    <div {...drop.props}>
      <div className={`dropzone ${drop.over ? 'over' : ''}`}>
        <button className="btn primary" onClick={() => void A.pickAndImport()}><IconPlus />  {t("Import music")}</button>
        <div className="note">{t("Use music you own or have a license for. MP3, WAV, M4A, FLAC, OGG.")}</div>
      </div>
      <VoiceRecorder />
      <div style={{ marginTop: 10 }}>
        {assets.map((a) => <AudioRow key={a.id} a={a} />)}
      </div>
    </div>
  );
}

function AudioRow({ a }: { a: MediaAsset }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!a.waveformPath || !ref.current) return;
    const c = ref.current;
    c.width = c.clientWidth;
    c.height = c.clientHeight;
    void loadPeaks(a.waveformPath).then((d) => drawPeaks(c, d, 0, a.durationMs, '#3ccf91'));
  }, [a.waveformPath, a.durationMs]);
  const addAudio = () => {
    // video sources added from the Audio tab land as audio-only clips
    if (a.kind === 'video') {
      const s = useStore.getState();
      const clip = baseClip({ kind: 'media', assetId: a.id, durationMs: a.durationMs, audioOnly: true });
      s.commit((p) => placeClips(p, [clip], s.playheadMs), [clip.id]);
    } else A.addAsset(a);
  };
  return (
    <div className="audio-row" draggable onDragStart={(e) => e.dataTransfer.setData(DRAG_ASSET, `${a.id}${a.kind === 'video' ? ':audio' : ''}`)} title={a.name} onDoubleClick={addAudio}>
      <IconAudio />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="name" style={{ fontSize: 'var(--text-xs)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.name}</div>
        <canvas ref={ref} style={{ width: '100%', height: 22, display: 'block' }} />
      </div>
      <span className="badge">{shortDuration(a.durationMs)}</span>
      <button className="icon-btn" title={t("Add at playhead")} onClick={addAudio}><IconPlus /></button>
    </div>
  );
}

function TextTab() {
  return (
    <div className="text-presets">
      {TEXT_PRESETS.map((tr_, i) => (
        <div
          key={tr_.label}
          className="text-preset"
          draggable
          onDragStart={(e) => e.dataTransfer.setData(DRAG_TEXT, String(i))}
          onClick={() => A.addText(tr_.style)}
          title={t("Add \"{label}\" at playhead", { label: t(tr_.label) })}
          data-testid={`text-preset-${tr_.label}`}
          style={{
            fontFamily: `"${tr_.style.fontFamily ?? 'Inter'}"`,
            fontWeight: tr_.style.bold === false ? 400 : 700,
            fontStyle: tr_.style.italic ? 'italic' : 'normal',
            color: tr_.style.color ?? '#fff',
            background: tr_.style.background ?? undefined,
            WebkitTextStroke: tr_.style.strokeWidth ? `1px ${tr_.style.strokeColor}` : undefined,
          }}
        >
          {t(tr_.label)}
        </div>
      ))}
    </div>
  );
}

/** A tiny animated-looking swatch for each transition (two frames meeting). */
function TransitionsTab() {
  return (
    <>
      <div className="note" style={{ marginBottom: 8 }}>{t("Select a clip on the main track, then pick a transition to the next clip.")}</div>
      <div className="tile-grid">
        <button className="tile" onClick={() => A.applyTransition(null)}><span className="swatch none" />{t("None")}</button>
        {TRANSITIONS.map((tr_) => (
          <button key={tr_.type} className="tile" onClick={() => A.applyTransition(tr_.type)} data-testid={`transition-${tr_.type}`}>
            <span className={`swatch tr-${tr_.type}`} />
            {t(tr_.name)}
          </button>
        ))}
      </div>
    </>
  );
}

function EffectsTab() {
  return (
    <>
      <div className="note" style={{ marginBottom: 8 }}>{t("Adds a 3s effect at the playhead. It applies to everything below it.")}</div>
      <div className="tile-grid">
        {EFFECTS.map((e) => (
          <button
            key={e.type}
            className="tile"
            draggable
            onDragStart={(ev) => ev.dataTransfer.setData(DRAG_EFFECT, e.type)}
            onClick={() => A.addEffect(e.type)}
            data-testid={`effect-${e.type}`}
          >
            <span className={`swatch fx-${e.type}`} />
            {t(e.name)}
          </button>
        ))}
      </div>
    </>
  );
}

/** CSS approximations of each look, for the thumbnails only (the real look is rendered by WebGL). */
const LOOK_CSS: Record<string, string> = {
  vivid: 'saturate(1.5) contrast(1.15)', warm: 'sepia(0.35) saturate(1.2)', cool: 'hue-rotate(-15deg) saturate(0.9) brightness(1.02)',
  film: 'contrast(0.9) saturate(0.85) sepia(0.15)', noir: 'grayscale(1) contrast(1.4)', silver: 'grayscale(1) contrast(0.9) brightness(1.1)',
  teal: 'saturate(1.2) hue-rotate(-8deg) contrast(1.1)', faded: 'saturate(0.7) contrast(0.8) brightness(1.08)', punch: 'contrast(1.3) saturate(1.3)',
  dream: 'brightness(1.1) contrast(0.85) saturate(0.95)', night: 'brightness(0.8) hue-rotate(20deg) saturate(0.8)', retro: 'sepia(0.4) contrast(1.05)',
};

function FiltersTab() {
  const sel = useStore((s) => s.selection);
  return (
    <>
      <div className="note" style={{ marginBottom: 8 }}>{sel.length ? t("Click a look to apply it to the selected clip.") : t("Select a clip on the timeline, then pick a look.")}</div>
      <div className="tile-grid">
        <button className="tile" onClick={() => A.applyFilter(null)}><span className="swatch look" />{t("None")}</button>
        {FILTERS.map((f) => (
          <button key={f.id} className="tile" onClick={() => A.applyFilter(f.id)} data-testid={`filter-${f.id}`}>
            <span className="swatch look" style={{ filter: LOOK_CSS[f.id] }} />
            {t(f.name)}
          </button>
        ))}
      </div>
    </>
  );
}

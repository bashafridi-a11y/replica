import { useEffect, useRef, useState } from 'react';
import { baseClip, placeClips } from '../../shared/timeline';
import { FILMSTRIP_TILE_W, MediaAsset, TextStyle } from '../../shared/types';
import * as A from '../lib/actions';
import { api, mediaUrl } from '../lib/api';
import { shortDuration } from '../lib/format';
import { drawPeaks, loadPeaks, tileHeight } from '../lib/peaks';
import { useStore } from '../lib/store';
import { IconAudio, IconImage, IconMedia, IconPlus, IconText, IconWarn } from './icons';

export const DRAG_ASSET = 'application/x-rw-asset';
export const DRAG_TEXT = 'application/x-rw-text';

export const TEXT_PRESETS: { label: string; style: Partial<TextStyle> }[] = [
  { label: 'Default', style: {} },
  { label: 'Title', style: { content: 'Big title', fontFamily: 'Montserrat', fontSize: 140, bold: true } },
  { label: 'Subtitle', style: { content: 'A line of subtitle', fontSize: 64, bold: false, shadow: true } },
  { label: 'Outline', style: { content: 'OUTLINE', fontFamily: 'Bebas Neue', fontSize: 160, bold: false, color: '#ffffff', strokeColor: '#000000', strokeWidth: 8, shadow: false } },
  { label: 'Label', style: { content: 'Label', fontSize: 72, color: '#111111', background: '#ffd24d', shadow: false } },
  { label: 'Elegant', style: { content: 'Elegant', fontFamily: 'Playfair Display', fontSize: 120, italic: true, bold: false } },
  { label: 'Marker', style: { content: 'hand drawn', fontFamily: 'Permanent Marker', fontSize: 110, bold: false, color: '#ff6fb1' } },
  { label: 'Mono', style: { content: 'code_mode', fontFamily: 'JetBrains Mono', fontSize: 80, bold: true, color: '#3ccf91', background: '#0e0f12' } },
];

type Tab = 'media' | 'audio' | 'text';

export function LeftPanel() {
  const [tab, setTab] = useState<Tab>('media');
  return (
    <aside className="left">
      <div className="tabs" role="tablist">
        <button className={`tab ${tab === 'media' ? 'on' : ''}`} onClick={() => setTab('media')} role="tab"><IconMedia />Media</button>
        <button className={`tab ${tab === 'audio' ? 'on' : ''}`} onClick={() => setTab('audio')} role="tab"><IconAudio />Audio</button>
        <button className={`tab ${tab === 'text' ? 'on' : ''}`} onClick={() => setTab('text')} role="tab" data-testid="tab-text"><IconText />Text</button>
      </div>
      <div className="panel-body">
        {tab === 'media' && <MediaTab />}
        {tab === 'audio' && <AudioTab />}
        {tab === 'text' && <TextTab />}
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

function MediaTab() {
  const all = useStore((s) => s.project!.assets);
  const assets = all.filter((a) => a.kind !== 'audio');
  const drop = useFileDrop((p) => void A.importPaths(p));
  return (
    <div {...drop.props}>
      <div className={`dropzone ${drop.over ? 'over' : ''}`}>
        <button className="btn primary" onClick={() => void A.pickAndImport()} data-testid="import"><IconPlus /> Import</button>
        <div className="note">or drop videos, photos and audio here</div>
      </div>
      {assets.length > 0 && (
        <div className="media-grid">
          {assets.map((a) => <AssetTile key={a.id} a={a} />)}
        </div>
      )}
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
      {a.status === 'offline' && <span className="state badge" style={{ color: 'var(--danger)' }}><IconWarn /> Missing</span>}
      {a.kind !== 'image' && <span className="badge dur">{shortDuration(a.durationMs)}</span>}
      {a.status !== 'offline' && <button className="add" title="Add at playhead" onClick={() => A.addAsset(a)} data-testid="asset-add">+</button>}
      <div className="meta">
        <span className="name">{a.name}</span>
        {a.status === 'offline' && <button className="btn" style={{ height: 22, padding: '0 6px' }} onClick={() => void A.relink(a)}>Relink</button>}
      </div>
      {menu && <AssetMenu a={a} at={menu} onClose={() => setMenu(null)} />}
    </div>
  );
}

function AssetMenu({ a, at, onClose }: { a: MediaAsset; at: { x: number; y: number }; onClose: () => void }) {
  useEffect(() => {
    const h = () => onClose();
    window.addEventListener('pointerdown', h);
    return () => window.removeEventListener('pointerdown', h);
  }, [onClose]);
  const item = (label: string, fn: () => void, disabled = false) => (
    <button disabled={disabled} onPointerDown={(e) => e.stopPropagation()} onClick={() => { onClose(); fn(); }}>{label}</button>
  );
  return (
    <div className="ctx" style={{ left: at.x, top: at.y }}>
      {item('Add at playhead', () => A.addAsset(a), a.status === 'offline')}
      {item('Relink…', () => void A.relink(a))}
      {item('Show in folder', () => void api.reveal(a.path), a.status === 'offline')}
      {item('Remove from project', () => A.removeMedia(a))}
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
        <button className="btn primary" onClick={() => void A.pickAndImport()}><IconPlus /> Import music</button>
        <div className="note">Use music you own or have a license for. MP3, WAV, M4A, FLAC, OGG.</div>
      </div>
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
      <button className="icon-btn" title="Add at playhead" onClick={addAudio}><IconPlus /></button>
    </div>
  );
}

function TextTab() {
  return (
    <div className="text-presets">
      {TEXT_PRESETS.map((t, i) => (
        <div
          key={t.label}
          className="text-preset"
          draggable
          onDragStart={(e) => e.dataTransfer.setData(DRAG_TEXT, String(i))}
          onClick={() => A.addText(t.style)}
          title={`Add "${t.label}" at playhead`}
          data-testid={`text-preset-${t.label}`}
          style={{
            fontFamily: `"${t.style.fontFamily ?? 'Inter'}"`,
            fontWeight: t.style.bold === false ? 400 : 700,
            fontStyle: t.style.italic ? 'italic' : 'normal',
            color: t.style.color ?? '#fff',
            background: t.style.background ?? undefined,
            WebkitTextStroke: t.style.strokeWidth ? `1px ${t.style.strokeColor}` : undefined,
          }}
        >
          {t.label}
        </div>
      ))}
    </div>
  );
}

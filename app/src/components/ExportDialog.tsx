import { useEffect, useRef, useState } from 'react';
import { exportSize } from '../../shared/layout';
import { projectDuration } from '../../shared/timeline';
import type { EncoderInfo, ExportSettings } from '../../shared/types';
import { api } from '../lib/api';
import { runExport } from '../lib/exportRunner';
import { useStore } from '../lib/store';

// rough bitrates (Mbps) at 30fps per short side, for the size estimate only
const MBPS: Record<number, number> = { 480: 2, 720: 4.5, 1080: 9, 1440: 16, 2160: 35 };
const Q = { low: 0.6, recommended: 1, high: 1.7 };
const isSoftware = (e: string) => e === 'libx264' || e === 'libx265';

type State = { kind: 'idle' } | { kind: 'running'; progress: number; encoder: string; fps: number } | { kind: 'done'; outPath: string; encoder: string } | { kind: 'error'; msg: string };

export function ExportDialog({ onClose }: { onClose: () => void }) {
  const project = useStore((s) => s.project!);
  const [encoders, setEncoders] = useState<EncoderInfo | null>(null);
  const [settings, setSettings] = useState<ExportSettings>({
    height: 1080,
    fps: ([24, 25, 30, 50, 60].includes(project.canvas.fps) ? project.canvas.fps : 30) as ExportSettings['fps'],
    quality: 'recommended',
    codec: 'h264',
    hardware: true,
  });
  const [state, setState] = useState<State>({ kind: 'idle' });
  const handle = useRef({ cancelled: false });

  useEffect(() => {
    void api.encoders().then(setEncoders);
    void api.getSettings().then((s) => setSettings((cur) => ({ ...cur, hardware: s.hardwareEncoding })));
  }, []);

  const dur = projectDuration(project);
  const out = exportSize(project.canvas, settings.height);
  const estMB = ((MBPS[settings.height] * Q[settings.quality] * (settings.codec === 'hevc' ? 0.65 : 1) * (settings.fps / 30) ** 0.6 + 0.19) * dur) / 8000;
  const used = (id: string) => project.tracks.some((t) => t.clips.some((c) => c.assetId === id));
  const offline = project.assets.filter((a) => a.status === 'offline' && used(a.id));
  const pendingVariants = project.assets.filter((a) => used(a.id) && (a.pendingVariants?.length ?? 0) > 0);
  const hw = encoders?.[settings.codec].filter((e) => !isSoftware(e)) ?? [];
  const hevcOk = (encoders?.hevc.length ?? 1) > 0;

  const start = async () => {
    const outPath = await api.pickExport(project.name);
    if (!outPath) return;
    handle.current = { cancelled: false };
    const go = async (s: ExportSettings): Promise<void> => {
      setState({ kind: 'running', progress: 0, encoder: '', fps: 0 });
      try {
        const r = await runExport(project, outPath, s, (progress, info) => setState({ kind: 'running', progress, ...info }), handle.current);
        setState({ kind: 'done', ...r });
      } catch (e) {
        const msg = (e as Error).message;
        if (msg === 'cancelled') return setState({ kind: 'idle' });
        if (s.hardware && hw.length) {
          useStore.getState().toast('Hardware encoder failed, retrying with software encoding', 'error');
          return go({ ...s, hardware: false });
        }
        setState({ kind: 'error', msg });
      }
    };
    await go(settings);
  };

  const running = state.kind === 'running';
  const set = <K extends keyof ExportSettings>(k: K, v: ExportSettings[K]) => setSettings({ ...settings, [k]: v });
  const seg = <T extends string | number>(k: keyof ExportSettings, opts: readonly T[], label: (v: T) => string, disabled?: (v: T) => boolean) => (
    <div className="seg">
      {opts.map((o) => (
        <button key={String(o)} className={settings[k] === o ? 'on' : ''} disabled={running || disabled?.(o)} onClick={() => set(k, o as never)}>{label(o)}</button>
      ))}
    </div>
  );

  return (
    <div className="scrim" onMouseDown={() => !running && onClose()}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label="Export">
        <h2>Export video</h2>
        {state.kind === 'done' ? (
          <>
            <div className="row">
              <div style={{ color: 'var(--success)', fontWeight: 600 }} data-testid="export-done">Export complete</div>
              <div className="note" style={{ wordBreak: 'break-all' }}>{state.outPath}</div>
              <div className="note">Encoder: {state.encoder}</div>
            </div>
            <div className="actions">
              <button className="btn" onClick={() => api.reveal(state.outPath)}>Show in folder</button>
              <button className="btn primary" onClick={onClose}>Done</button>
            </div>
          </>
        ) : (
          <>
            <div className="row"><label>Resolution</label>{seg('height', [480, 720, 1080, 1440, 2160] as const, (h) => (h === 2160 ? '4K' : h === 1440 ? '2K' : `${h}p`))}</div>
            <div className="row"><label>Frame rate</label>{seg('fps', [24, 25, 30, 50, 60] as const, String)}</div>
            <div className="row"><label>Quality</label>{seg('quality', ['low', 'recommended', 'high'] as const, (q) => q[0].toUpperCase() + q.slice(1))}</div>
            <div className="row"><label>Codec</label>{seg('codec', ['h264', 'hevc'] as const, (c) => (c === 'h264' ? 'H.264' : 'HEVC (H.265)'), (c) => c === 'hevc' && !hevcOk)}</div>
            <div className="row">
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input type="checkbox" checked={settings.hardware} disabled={running} onChange={(e) => set('hardware', e.target.checked)} />
                Hardware encoding {encoders ? (hw.length ? `(${hw[0]})` : '(none found, will use software)') : ''}
              </label>
            </div>
            <div className="note">MP4 · {out.w}×{out.h} · about {estMB < 1 ? '<1' : Math.round(estMB)} MB · no watermark</div>
            {offline.length > 0 && <div className="error-box" style={{ marginTop: 12 }}>Missing media: {offline.map((a) => a.name).join(', ')}. Relink it from the Media panel to export.</div>}
            {pendingVariants.length > 0 && <div className="note" style={{ marginTop: 8 }}>Still processing reverse/stabilise/denoise for {pendingVariants.map((a) => a.name).join(', ')}…</div>}
            {dur === 0 && <div className="note" style={{ marginTop: 8 }}>Add something to the timeline first.</div>}
            {running && (
              <div className="row" style={{ marginTop: 14 }}>
                <div className="progress"><div style={{ width: `${Math.round(state.progress * 100)}%` }} /></div>
                <div className="note" data-testid="export-progress">
                  Exporting… {Math.round(state.progress * 100)}%{state.encoder ? ` · ${state.encoder} · ${state.fps.toFixed(0)} fps` : ''}
                </div>
              </div>
            )}
            {state.kind === 'error' && <div className="error-box" style={{ marginTop: 12 }}>{state.msg}</div>}
            <div className="actions">
              {running ? (
                <button className="btn danger" onClick={() => (handle.current.cancelled = true)}>Cancel export</button>
              ) : (
                <>
                  <button className="btn" onClick={onClose}>Close</button>
                  <button className="btn primary" disabled={dur === 0 || offline.length > 0 || pendingVariants.length > 0} onClick={start} data-testid="export-start">Export</button>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

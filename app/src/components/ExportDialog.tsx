import { useEffect, useState } from 'react';
import { exportSize } from '../../shared/layout';
import { projectDuration } from '../../shared/timeline';
import type { ExportProgress, ExportSettings } from '../../shared/types';
import { api } from '../lib/api';
import { useStore } from '../lib/store';
import { renderTextPng } from '../lib/text';

// rough H.264 bitrates (Mbps) at 30fps per short side, used for the size estimate only
const MBPS: Record<number, number> = { 480: 2, 720: 4.5, 1080: 9 };
const Q = { low: 0.6, recommended: 1, high: 1.7 };

export function ExportDialog({ onClose }: { onClose: () => void }) {
  const project = useStore((s) => s.project!);
  const [settings, setSettings] = useState<ExportSettings>({ height: 1080, fps: ([24, 25, 30, 50, 60].includes(project.canvas.fps) ? project.canvas.fps : 30) as ExportSettings['fps'], quality: 'recommended' });
  const [job, setJob] = useState<ExportProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const dur = projectDuration(project);
  const out = exportSize(project.canvas, settings.height);
  const estMB = ((MBPS[settings.height] * Q[settings.quality] * (settings.fps / 30) ** 0.6 + 0.19) * dur) / 8000;
  const offline = project.assets.filter((a) => a.status === 'offline' && project.tracks.some((t) => t.clips.some((c) => c.assetId === a.id)));
  const processing = project.assets.some((a) => a.status === 'processing');

  useEffect(
    () =>
      api.onExportProgress((p) => {
        setJob((cur) => (cur && cur.jobId !== p.jobId ? cur : p));
        if (p.status === 'error') setError(p.error ?? 'Export failed');
      }),
    [],
  );

  const start = async () => {
    setError(null);
    const outPath = await api.pickExport(project.name);
    if (!outPath) return;
    const textLayers = project.tracks
      .filter((t) => t.kind === 'text' && !t.hidden)
      .flatMap((t) => t.clips)
      .map((c) => ({ clipId: c.id, png: renderTextPng(c, project.canvas) }));
    try {
      const jobId = await api.startExport({ project, outPath, settings, textLayers });
      setJob({ jobId, status: 'running', progress: 0 });
    } catch (e) {
      setError((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
    }
  };

  const running = job?.status === 'running';
  const set = <K extends keyof ExportSettings>(k: K, v: ExportSettings[K]) => setSettings({ ...settings, [k]: v });

  return (
    <div className="scrim" onMouseDown={() => !running && onClose()}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label="Export">
        <h2>Export video</h2>
        {job?.status === 'done' ? (
          <>
            <div className="row">
              <div style={{ color: 'var(--success)', fontWeight: 600 }} data-testid="export-done">Export complete</div>
              <div className="note" style={{ wordBreak: 'break-all' }}>{job.outPath}</div>
            </div>
            <div className="actions">
              <button className="btn" onClick={() => job.outPath && api.reveal(job.outPath)}>Show in folder</button>
              <button className="btn primary" onClick={onClose}>Done</button>
            </div>
          </>
        ) : (
          <>
            <div className="row">
              <label>Resolution</label>
              <div className="seg">
                {([480, 720, 1080] as const).map((h) => (
                  <button key={h} className={settings.height === h ? 'on' : ''} disabled={running} onClick={() => set('height', h)}>{h}p</button>
                ))}
              </div>
            </div>
            <div className="row">
              <label>Frame rate</label>
              <div className="seg">
                {([24, 25, 30, 50, 60] as const).map((f) => (
                  <button key={f} className={settings.fps === f ? 'on' : ''} disabled={running} onClick={() => set('fps', f)}>{f}</button>
                ))}
              </div>
            </div>
            <div className="row">
              <label>Quality</label>
              <div className="seg">
                {(['low', 'recommended', 'high'] as const).map((q) => (
                  <button key={q} className={settings.quality === q ? 'on' : ''} disabled={running} onClick={() => set('quality', q)}>{q[0].toUpperCase() + q.slice(1)}</button>
                ))}
              </div>
            </div>
            <div className="note">MP4 (H.264 + AAC) · {out.w}×{out.h} · about {estMB < 1 ? '<1' : Math.round(estMB)} MB · no watermark</div>
            {offline.length > 0 && <div className="error-box" style={{ marginTop: 12 }}>Missing media: {offline.map((a) => a.name).join(', ')}. Relink it from the Media panel to export.</div>}
            {processing && !running && <div className="note" style={{ marginTop: 8 }}>Some media is still processing. Export uses the original files, so you can go ahead.</div>}
            {dur === 0 && <div className="note" style={{ marginTop: 8 }}>Add something to the timeline first.</div>}
            {running && (
              <div className="row" style={{ marginTop: 14 }}>
                <div className="progress"><div style={{ width: `${Math.round(job!.progress * 100)}%` }} /></div>
                <div className="note" data-testid="export-progress">Exporting… {Math.round(job!.progress * 100)}%</div>
              </div>
            )}
            {job?.status === 'cancelled' && <div className="note" style={{ marginTop: 8 }}>Export cancelled.</div>}
            {error && <div className="error-box" style={{ marginTop: 12 }}>{error}</div>}
            <div className="actions">
              {running ? (
                <button className="btn danger" onClick={() => api.cancelExport(job!.jobId)}>Cancel export</button>
              ) : (
                <>
                  <button className="btn" onClick={onClose}>Close</button>
                  <button className="btn primary" disabled={dur === 0 || offline.length > 0} onClick={start} data-testid="export-start">Export</button>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

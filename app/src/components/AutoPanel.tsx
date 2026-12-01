// AI tab: one-click edits that run on this computer.
import { useState } from 'react';
import { autoEdit, DEFAULT_AUTO_EDIT, type AutoEditOptions, type AutoEditReport } from '../../shared/autoedit';
import { transcriptWords } from '../../shared/transcript';
import * as A from '../lib/actions';
import { api } from '../lib/api';
import { useStore } from '../lib/store';

const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const clean = (e: unknown) => String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

export function AutoPanel() {
  const project = useStore((s) => s.project!);
  const [opts, setOpts] = useState<AutoEditOptions>(DEFAULT_AUTO_EDIT);
  const [busy, setBusy] = useState<string | null>(null);
  const [report, setReport] = useState<AutoEditReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const hasVideo = project.tracks.some((t) => t.kind === 'main' && t.clips.length);
  const toggle = (k: keyof AutoEditOptions) => setOpts((o) => ({ ...o, [k]: !o[k] }));

  const run = async () => {
    if (busy) return;
    setError(null);
    setReport(null);
    try {
      // captions first: auto-edit works from what is said
      if (!transcriptWords(useStore.getState().project!).length) {
        setBusy('Listening to the video…');
        const engines = await api.captionEngines();
        const engine = engines.find((e) => e.ready && e.languages === 'many') ?? engines.find((e) => e.ready);
        if (!engine) throw new Error('No caption engine is ready. Open the Captions tab to download one.');
        const lines = await api.transcribe({ project: useStore.getState().project!, engine: engine.id, language: 'auto', includeMusic: false });
        if (!lines.length) throw new Error('No speech was found in this video.');
        A.setCaptionTrack(lines, 'pop');
      }
      setBusy('Editing…');
      const { project: next, report: r } = autoEdit(useStore.getState().project!, opts);
      useStore.getState().commit(() => next, []);
      setReport(r);
      useStore.getState().toast(r.removedMs > 0 ? `Auto-edit: ${secs(r.removedMs)} shorter. Undo puts it all back.` : 'Nothing to cut: it was already tight.', 'success');
    } catch (e) {
      setError(clean(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="auto">
      <h3 className="panel-title">Auto-edit a talking video</h3>
      <p className="note">Cuts the umms, stumbles and silences, keeps your best take, and adds punch-in zooms. Runs on this computer. Undo restores everything.</p>
      <div className="row-block">
        <label className="check"><input type="checkbox" checked={opts.fillers} onChange={() => toggle('fillers')} data-testid="ae-fillers" /> Filler sounds (um, uh, erm)</label>
        <label className="check"><input type="checkbox" checked={opts.retakes} onChange={() => toggle('retakes')} data-testid="ae-retakes" /> Repeats and false starts (keep the last take)</label>
        <label className="check"><input type="checkbox" checked={opts.pauses} onChange={() => toggle('pauses')} data-testid="ae-pauses" /> Long silences</label>
        <label className="check"><input type="checkbox" checked={opts.zooms} onChange={() => toggle('zooms')} data-testid="ae-zooms" /> Punch-in zooms between sentences</label>
      </div>
      {busy ? (
        <div className="note" data-testid="ae-busy">{busy}</div>
      ) : (
        <button className="btn primary" disabled={!hasVideo} onClick={() => void run()} data-testid="auto-edit">Auto-edit</button>
      )}
      {!hasVideo && <div className="note">Add a video to the timeline first.</div>}
      {error && <div className="error-box" style={{ marginTop: 8 }}>{error}</div>}
      {report && (
        <ul className="ae-report" data-testid="ae-report">
          <li>{secs(report.beforeMs)} → <b>{secs(report.afterMs)}</b></li>
          <li>{report.fillers} filler {report.fillers === 1 ? 'sound' : 'sounds'} removed</li>
          <li>{report.retakes} repeated or abandoned {report.retakes === 1 ? 'word' : 'words'} removed</li>
          <li>{report.pauses} {report.pauses === 1 ? 'silence' : 'silences'} shortened</li>
          <li>{report.zooms} punch-in {report.zooms === 1 ? 'zoom' : 'zooms'}</li>
        </ul>
      )}
    </div>
  );
}

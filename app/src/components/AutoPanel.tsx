// AI tab: one-click edits that run on this computer. Auto-edit first plans its cuts and shows them for review
// (play each one, untick any to keep it), then applies the ticked ones as a single undo step.
import { useMemo, useRef, useState } from 'react';
import { applyAutoEdit, DEFAULT_AUTO_EDIT, PACING, planAutoEdit, type AutoEditOptions, type AutoEditPlan, type AutoEditReport, type Pacing, type PlanItem } from '../../shared/autoedit';
import { transcriptWords } from '../../shared/transcript';
import * as A from '../lib/actions';
import { api } from '../lib/api';
import { useStore } from '../lib/store';

const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const clean = (e: unknown) => String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
const KIND: Record<PlanItem['kind'], string> = { filler: 'Filler', retake: 'Retake', pause: 'Silence', beat: 'Beat kept' };

export function AutoPanel() {
  const project = useStore((s) => s.project!);
  const [opts, setOpts] = useState<AutoEditOptions>(DEFAULT_AUTO_EDIT);
  const [busy, setBusy] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [keep, setKeep] = useState<Set<string>>(new Set());
  const [report, setReport] = useState<AutoEditReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stopPlay = useRef<(() => void) | null>(null);
  const hasVideo = project.tracks.some((t) => t.kind === 'main' && t.clips.length);
  const toggle = (k: 'fillers' | 'retakes' | 'pauses' | 'zooms') => setOpts((o) => ({ ...o, [k]: !o[k] }));

  // the plan follows the project, the options and what the user unticked, so the list is always what Apply does
  const plan = useMemo<AutoEditPlan | null>(() => {
    if (!reviewing) return null;
    try {
      return planAutoEdit(project, opts, keep);
    } catch {
      return null;
    }
  }, [reviewing, project, opts, keep]);
  const cuts = plan?.items.filter((it) => it.cut && it.range) ?? [];
  const saves = cuts.reduce((n, it) => n + (it.range![1] - it.range![0]), 0);

  const find = async () => {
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
        const { lines, events } = await api.transcribe({ project: useStore.getState().project!, engine: engine.id, language: 'auto', includeMusic: false });
        if (!lines.length) throw new Error('No speech was found in this video.');
        A.setCaptionTrack(lines, 'pop', undefined, events);
      }
      planAutoEdit(useStore.getState().project!, opts); // throws with a clear message if it can't
      setKeep(new Set());
      setReviewing(true);
    } catch (e) {
      setError(clean(e));
    } finally {
      setBusy(null);
    }
  };

  const apply = () => {
    if (!plan) return;
    stopPlay.current?.();
    const { project: next, report: r } = applyAutoEdit(useStore.getState().project!, plan, opts);
    useStore.getState().commit(() => next, []);
    setReviewing(false);
    setReport(r);
    useStore.getState().toast(r.removedMs > 0 ? `Auto-edit: ${secs(r.removedMs)} shorter. Undo puts it all back.` : 'Nothing to cut: it was already tight.', 'success');
  };

  /** Play a moment with a little lead-in and tail, then stop. */
  const play = (it: PlanItem) => {
    stopPlay.current?.();
    const st = useStore.getState();
    const stopAt = it.end + 500;
    st.setPlayhead(Math.max(0, it.start - 700));
    st.setPlaying(true);
    const unsub = useStore.subscribe((s) => {
      if (s.playheadMs >= stopAt || !s.playing) stop();
    });
    const stop = () => {
      unsub();
      stopPlay.current = null;
      if (useStore.getState().playing) useStore.getState().setPlaying(false);
    };
    stopPlay.current = stop;
  };

  const flip = (id: string) =>
    setKeep((k) => {
      const n = new Set(k);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <div className="auto">
      <h3 className="panel-title">Auto-edit a talking video</h3>
      <p className="note">Finds the umms, stumbles and silences, keeps your best take, and adds punch-in zooms. You review every cut before anything changes. Runs on this computer.</p>
      <div className="row-block">
        <label className="check"><input type="checkbox" checked={opts.fillers} onChange={() => toggle('fillers')} data-testid="ae-fillers" /> Filler sounds (um, uh, erm)</label>
        <label className="check"><input type="checkbox" checked={opts.retakes} onChange={() => toggle('retakes')} data-testid="ae-retakes" /> Repeats and false starts (keep the last take)</label>
        <label className="check"><input type="checkbox" checked={opts.pauses} onChange={() => toggle('pauses')} data-testid="ae-pauses" /> Long silences</label>
        <label className="check"><input type="checkbox" checked={opts.zooms} onChange={() => toggle('zooms')} data-testid="ae-zooms" /> Punch-in zooms between sentences</label>
      </div>
      <label className="field wide" style={{ marginTop: 10 }}>
        <span>Pacing</span>
        <select value={opts.pacing} onChange={(e) => setOpts((o) => ({ ...o, pacing: e.target.value as Pacing }))} data-testid="ae-pacing">
          {(Object.keys(PACING) as Pacing[]).map((k) => <option key={k} value={k}>{PACING[k].label}</option>)}
        </select>
      </label>
      <div className="note">
        {opts.pacing === 'tight' && 'Fast, for short clips. Still keeps a short beat after questions, punchlines and laughter.'}
        {opts.pacing === 'natural' && 'Trims dead air, keeps up to a second after questions, punchlines and laughter.'}
        {opts.pacing === 'beats' && 'For comedy and storytelling: only long silences go, and pauses for effect stay.'}
      </div>

      {busy ? (
        <div className="note" data-testid="ae-busy">{busy}</div>
      ) : (
        !reviewing && <button className="btn primary" disabled={!hasVideo} onClick={() => void find()} data-testid="auto-edit">Find cuts</button>
      )}
      {!hasVideo && <div className="note">Add a video to the timeline first.</div>}
      {error && <div className="error-box" style={{ marginTop: 8 }}>{error}</div>}

      {plan && (
        <div className="ae-plan" data-testid="ae-plan">
          <div className="ae-plan-head">
            <b data-testid="ae-summary">{cuts.length} {cuts.length === 1 ? 'cut' : 'cuts'} · {secs(saves)} shorter</b>
            <span className="note">Untick anything to keep it.</span>
          </div>
          {plan.items.length === 0 && <div className="note">Nothing to cut: it is already tight.</div>}
          <ul>
            {plan.items.map((it) => (
              <li key={it.id} className={`ae-item ${it.kind}${it.cut ? '' : ' kept'}`} data-testid="ae-item" data-kind={it.kind}>
                {it.kind === 'beat' ? (
                  <span className="ae-kept" title="A pause for effect: auto-edit leaves it">✓</span>
                ) : (
                  <input type="checkbox" checked={it.cut} onChange={() => flip(it.id)} aria-label={`Cut ${it.text}`} data-testid="ae-item-check" />
                )}
                <div className="ae-item-body">
                  <div><span className="ae-kind">{KIND[it.kind]}</span> {it.text}</div>
                  <div className="note">{it.reason} · at {secs(it.start)}</div>
                </div>
                <button className="btn ghost ae-play" onClick={() => play(it)} aria-label={`Play ${it.text}`} data-testid="ae-item-play">▶</button>
              </li>
            ))}
          </ul>
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button className="btn primary" onClick={apply} disabled={!cuts.length && !opts.zooms} data-testid="ae-apply">Apply {cuts.length} {cuts.length === 1 ? 'cut' : 'cuts'}</button>
            <button className="btn ghost" onClick={() => { stopPlay.current?.(); setReviewing(false); }} data-testid="ae-cancel">Cancel</button>
          </div>
        </div>
      )}

      {report && (
        <ul className="ae-report" data-testid="ae-report">
          <li>{secs(report.beforeMs)} → <b>{secs(report.afterMs)}</b></li>
          <li>{report.fillers} filler {report.fillers === 1 ? 'sound' : 'sounds'} removed</li>
          <li>{report.retakes} repeated or abandoned {report.retakes === 1 ? 'word' : 'words'} removed</li>
          <li>{report.pauses} {report.pauses === 1 ? 'silence' : 'silences'} shortened</li>
          {report.beats > 0 && <li>{report.beats} {report.beats === 1 ? 'pause' : 'pauses'} for effect kept</li>}
          <li>{report.zooms} punch-in {report.zooms === 1 ? 'zoom' : 'zooms'}</li>
        </ul>
      )}
    </div>
  );
}

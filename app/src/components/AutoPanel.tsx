// AI tab: tick the tasks you want and run them together, in order. Everything runs on this computer.
// Auto-edit can stop for review (play each cut, untick any to keep it); long video → shorts can stop so you
// pick the moments. Each task that changes this project is its own undo step.
import { useMemo, useRef, useState } from 'react';
import { applyAutoEdit, autoEdit, DEFAULT_AUTO_EDIT, PACING, planAutoEdit, type AutoEditOptions, type AutoEditPlan, type AutoEditReport, type Pacing, type PlanItem } from '../../shared/autoedit';
import { SHORT_ASPECTS, SHORT_LENGTHS, type Moment, type ShortAspect, type ShortLength } from '../../shared/shorts';
import type { Project } from '../../shared/types';
import { ensureCaptions, makeShorts, openOther, reframeAll, shortMoments } from '../lib/aiTasks';
import { useStore } from '../lib/store';

const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const clean = (e: unknown) => String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
const KIND: Record<PlanItem['kind'], string> = { filler: 'Filler', retake: 'Retake', pause: 'Silence', beat: 'Beat kept' };

type TaskId = 'captions' | 'autoedit' | 'reframe' | 'shorts';
const TASKS: { id: TaskId; name: string; detail: string }[] = [
  { id: 'captions', name: 'Make captions', detail: 'Transcribe the speech (skipped if there are captions already)' },
  { id: 'autoedit', name: 'Auto-edit talking', detail: 'Cut umms, stumbles and silences; keep your best take; punch-in zooms' },
  { id: 'reframe', name: 'Auto reframe', detail: 'Fill this canvas and follow the person in every video clip' },
  { id: 'shorts', name: 'Long video → shorts', detail: 'Find the best moments and make each one its own vertical project' },
];
type Status = { state: 'idle' | 'running' | 'waiting' | 'done' | 'skipped' | 'error'; note?: string };
const ICON: Record<Status['state'], string> = { idle: '', running: '…', waiting: '⏸', done: '✓', skipped: '–', error: '!' };

export function AutoPanel() {
  const project = useStore((s) => s.project!);
  const hasVideo = project.tracks.some((t) => t.kind === 'main' && t.clips.length);
  const [selected, setSelected] = useState<Record<TaskId, boolean>>({ captions: true, autoedit: true, reframe: false, shorts: false });
  const [status, setStatus] = useState<Partial<Record<TaskId, Status>>>({});
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // auto-edit
  const [opts, setOpts] = useState<AutoEditOptions>(DEFAULT_AUTO_EDIT);
  const [reviewCuts, setReviewCuts] = useState(true);
  const [reviewing, setReviewing] = useState(false);
  const [keep, setKeep] = useState<Set<string>>(new Set());
  const [report, setReport] = useState<AutoEditReport | null>(null);
  // shorts
  const [count, setCount] = useState(3);
  const [length, setLength] = useState<ShortLength>('medium');
  const [aspect, setAspect] = useState<ShortAspect>('9:16');
  const [tighten, setTighten] = useState(true);
  const [pickMoments, setPickMoments] = useState(false);
  const [moments, setMoments] = useState<Moment[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [made, setMade] = useState<{ id: string; name: string; durationMs: number }[]>([]);

  // the runner reads these after awaiting the user, so keep the latest values in refs
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const keepRef = useRef(keep);
  keepRef.current = keep;
  const chosenRef = useRef(chosen);
  chosenRef.current = chosen;

  const resume = useRef<((go: boolean) => void) | null>(null);
  const stopPlay = useRef<(() => void) | null>(null);
  const set = (id: TaskId, s: Status) => setStatus((st) => ({ ...st, [id]: s }));
  const ticked = TASKS.filter((t) => selected[t.id]);

  // the review list follows the project, the options and what the user unticked, so it is always what Apply does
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

  /** Wait for the user to press Apply/Make (true) or Skip (false). */
  const waitForUser = () => new Promise<boolean>((resolve) => (resume.current = resolve));
  const answer = (go: boolean) => {
    stopPlay.current?.();
    const r = resume.current;
    resume.current = null;
    r?.(go);
  };

  const commitAutoEdit = (p: AutoEditPlan) => {
    const { project: next, report: r } = applyAutoEdit(useStore.getState().project!, p, optsRef.current);
    useStore.getState().commit(() => next, []);
    setReport(r);
    return r;
  };

  const run = async () => {
    if (running || !ticked.length) return;
    setRunning(true);
    setError(null);
    setReport(null);
    setMade([]);
    setStatus(Object.fromEntries(ticked.map((t) => [t.id, { state: 'idle' }])));
    let current: TaskId | null = null;
    try {
      for (const t of ticked) {
        current = t.id;
        set(t.id, { state: 'running' });
        if (t.id === 'captions') {
          const madeNow = await ensureCaptions();
          set(t.id, madeNow ? { state: 'done', note: 'Captions made' } : { state: 'skipped', note: 'Already had captions' });
        } else if (t.id === 'autoedit') {
          await ensureCaptions();
          planAutoEdit(useStore.getState().project!, opts); // throws with a clear message if it can't
          let r: AutoEditReport | null = null;
          if (reviewCuts) {
            setKeep(new Set());
            setReviewing(true);
            set(t.id, { state: 'waiting', note: 'Review the cuts below' });
            const go = await waitForUser();
            setReviewing(false);
            if (go) r = commitAutoEdit(planAutoEdit(useStore.getState().project!, optsRef.current, keepRef.current));
          } else {
            r = commitAutoEdit(planAutoEdit(useStore.getState().project!, opts));
          }
          set(t.id, r ? { state: 'done', note: r.removedMs > 0 ? `${secs(r.removedMs)} shorter` : 'Already tight' } : { state: 'skipped', note: 'Skipped' });
        } else if (t.id === 'reframe') {
          const { project: next, clips } = await reframeAll(useStore.getState().project!);
          if (clips) useStore.getState().commit(() => next, []);
          set(t.id, clips ? { state: 'done', note: `${clips} ${clips === 1 ? 'clip follows' : 'clips follow'} the person` } : { state: 'skipped', note: 'Nothing to reframe' });
        } else if (t.id === 'shorts') {
          await ensureCaptions();
          const found = await shortMoments(useStore.getState().project!, count, length);
          if (!found.length) {
            set(t.id, { state: 'skipped', note: 'No complete moments of that length' });
            continue;
          }
          let pick = found;
          if (pickMoments) {
            setMoments(found);
            setChosen(new Set(found.map((m) => m.id)));
            set(t.id, { state: 'waiting', note: 'Pick the moments below' });
            const go = await waitForUser();
            pick = found.filter((m) => chosenRef.current.has(m.id));
            setMoments(null);
            if (!go || !pick.length) {
              set(t.id, { state: 'skipped', note: 'Skipped' });
              continue;
            }
          }
          set(t.id, { state: 'running', note: `Making 0 of ${pick.length}` });
          const tight = (p: Project) => {
            if (!tighten) return p;
            try {
              return autoEdit(p, { ...DEFAULT_AUTO_EDIT, pacing: opts.pacing ?? 'natural' }).project;
            } catch {
              return p;
            }
          };
          const out = await makeShorts(useStore.getState().project!, pick, aspect, tight, (n) => set(t.id, { state: 'running', note: `Making ${n} of ${pick.length}` }));
          setMade(out);
          set(t.id, { state: 'done', note: `${out.length} ${out.length === 1 ? 'short' : 'shorts'} made` });
        }
      }
      useStore.getState().toast('AI tasks finished. Undo reverses them one at a time.', 'success');
    } catch (e) {
      const msg = clean(e);
      if (current) set(current, { state: 'error', note: msg });
      setError(msg);
    } finally {
      setReviewing(false);
      setMoments(null);
      resume.current = null;
      setRunning(false);
    }
  };

  /** Play a moment with a little lead-in and tail, then stop. */
  const play = (start: number, end: number) => {
    stopPlay.current?.();
    const st = useStore.getState();
    const stopAt = end + 500;
    st.setPlayhead(Math.max(0, start - 700));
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
  const flip = (setter: (f: (s: Set<string>) => Set<string>) => void, id: string) =>
    setter((k) => {
      const n = new Set(k);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const toggleOpt = (k: 'fillers' | 'retakes' | 'pauses' | 'zooms') => setOpts((o) => ({ ...o, [k]: !o[k] }));

  return (
    <div className="auto">
      <h3 className="panel-title">AI tasks</h3>
      <p className="note">Tick what you want, then run them together, in this order. Runs on this computer.</p>

      <ul className="ai-tasks">
        {TASKS.map((t) => {
          const st = status[t.id];
          return (
            <li key={t.id} className={`ai-task${selected[t.id] ? ' on' : ''}`}>
              <label className="ai-task-head">
                <input type="checkbox" checked={selected[t.id]} disabled={running} onChange={() => setSelected((s) => ({ ...s, [t.id]: !s[t.id] }))} data-testid={`ai-task-${t.id}`} />
                <span className="ai-task-name">{t.name}</span>
                {st && st.state !== 'idle' && <span className={`ai-status ${st.state}`} data-testid={`ai-status-${t.id}`} title={st.note}>{ICON[st.state]} {st.note}</span>}
              </label>
              <div className="note ai-task-detail">{t.detail}</div>
              {selected[t.id] && t.id === 'autoedit' && (
                <div className="ai-task-opts">
                  <label className="check"><input type="checkbox" checked={opts.fillers} onChange={() => toggleOpt('fillers')} data-testid="ae-fillers" /> Filler sounds (um, uh, erm)</label>
                  <label className="check"><input type="checkbox" checked={opts.retakes} onChange={() => toggleOpt('retakes')} data-testid="ae-retakes" /> Repeats and false starts (keep the last take)</label>
                  <label className="check"><input type="checkbox" checked={opts.pauses} onChange={() => toggleOpt('pauses')} data-testid="ae-pauses" /> Long silences</label>
                  <label className="check"><input type="checkbox" checked={opts.zooms} onChange={() => toggleOpt('zooms')} data-testid="ae-zooms" /> Punch-in zooms between sentences</label>
                  <label className="field wide">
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
                  <label className="check"><input type="checkbox" checked={reviewCuts} onChange={() => setReviewCuts((v) => !v)} data-testid="ae-review" /> Review the cuts before they're made</label>
                </div>
              )}
              {selected[t.id] && t.id === 'shorts' && (
                <div className="ai-task-opts">
                  <label className="field wide">
                    <span>How many</span>
                    <select value={count} onChange={(e) => setCount(Number(e.target.value))} data-testid="sh-count">
                      {[1, 2, 3, 5, 8, 10].map((n) => <option key={n} value={n}>{n}</option>)}
                    </select>
                  </label>
                  <label className="field wide">
                    <span>Length</span>
                    <select value={length} onChange={(e) => setLength(e.target.value as ShortLength)} data-testid="sh-length">
                      {(Object.keys(SHORT_LENGTHS) as ShortLength[]).map((k) => <option key={k} value={k}>{SHORT_LENGTHS[k].label}</option>)}
                    </select>
                  </label>
                  <label className="field wide">
                    <span>Shape</span>
                    <select value={aspect} onChange={(e) => setAspect(e.target.value as ShortAspect)} data-testid="sh-aspect">
                      {(Object.keys(SHORT_ASPECTS) as ShortAspect[]).map((k) => <option key={k} value={k}>{k}</option>)}
                    </select>
                  </label>
                  <label className="check"><input type="checkbox" checked={tighten} onChange={() => setTighten((v) => !v)} data-testid="sh-tighten" /> Tighten each short (auto-edit with the pacing above)</label>
                  <label className="check"><input type="checkbox" checked={pickMoments} onChange={() => setPickMoments((v) => !v)} data-testid="sh-pick" /> Let me pick the moments first</label>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {!running && (
        <button className="btn primary" disabled={!hasVideo || !ticked.length} onClick={() => void run()} data-testid="ai-run">
          Run {ticked.length} {ticked.length === 1 ? 'task' : 'tasks'}
        </button>
      )}
      {!hasVideo && <div className="note">Add a video to the timeline first.</div>}
      {error && <div className="error-box" style={{ marginTop: 8 }} data-testid="ai-error">{error}</div>}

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
                  <input type="checkbox" checked={it.cut} onChange={() => flip(setKeep, it.id)} aria-label={`Cut ${it.text}`} data-testid="ae-item-check" />
                )}
                <div className="ae-item-body">
                  <div><span className="ae-kind">{KIND[it.kind]}</span> {it.text}</div>
                  <div className="note">{it.reason} · at {secs(it.start)}</div>
                </div>
                <button className="btn ghost ae-play" onClick={() => play(it.start, it.end)} aria-label={`Play ${it.text}`} data-testid="ae-item-play">▶</button>
              </li>
            ))}
          </ul>
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button className="btn primary" onClick={() => answer(true)} data-testid="ae-apply">Apply {cuts.length} {cuts.length === 1 ? 'cut' : 'cuts'}</button>
            <button className="btn ghost" onClick={() => answer(false)} data-testid="ae-cancel">Skip</button>
          </div>
        </div>
      )}

      {moments && (
        <div className="ae-plan" data-testid="sh-moments">
          <div className="ae-plan-head">
            <b>{chosen.size} of {moments.length} moments</b>
            <span className="note">Best first. Play one to check it.</span>
          </div>
          <ul>
            {moments.map((m) => (
              <li key={m.id} className={`ae-item${chosen.has(m.id) ? '' : ' kept'}`} data-testid="sh-moment">
                <input type="checkbox" checked={chosen.has(m.id)} onChange={() => flip(setChosen, m.id)} aria-label={`Use ${m.title}`} data-testid="sh-moment-check" />
                <div className="ae-item-body">
                  <div><span className="ae-kind">{m.score}</span> {m.title}</div>
                  <div className="note">{secs(m.end - m.start)} at {secs(m.start)}{m.reasons.length ? ` · ${m.reasons.join(', ')}` : ''}</div>
                </div>
                <button className="btn ghost ae-play" onClick={() => play(m.start, Math.min(m.end, m.start + 8000))} aria-label={`Play ${m.title}`} data-testid="sh-moment-play">▶</button>
              </li>
            ))}
          </ul>
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button className="btn primary" disabled={!chosen.size} onClick={() => answer(true)} data-testid="sh-make">Make {chosen.size} {chosen.size === 1 ? 'short' : 'shorts'}</button>
            <button className="btn ghost" onClick={() => answer(false)} data-testid="sh-cancel">Skip</button>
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

      {made.length > 0 && (
        <div className="ae-plan" data-testid="sh-results">
          <div className="ae-plan-head"><b>Shorts made</b><span className="note">Each is its own project; this one is unchanged.</span></div>
          <ul>
            {made.map((s) => (
              <li key={s.id} className="ae-item" data-testid="sh-result">
                <div className="ae-item-body">{s.name}<div className="note">{secs(s.durationMs)}</div></div>
                <button className="btn ghost" style={{ height: 22, fontSize: 11 }} onClick={() => void openOther(s.id)} data-testid="sh-open">Open</button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

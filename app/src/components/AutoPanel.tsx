// AI tab: tick the tasks you want and run them together, in order. Everything runs on this computer.
// Auto-edit can stop for review (play each cut, untick any to keep it); long video → shorts can stop so you
// pick the moments. Each task that changes this project is its own undo step.
import { useMemo, useRef, useState } from 'react';
import { applyAutoEdit, autoEdit, DEFAULT_AUTO_EDIT, PACING, planAutoEdit, type AutoEditOptions, type AutoEditPlan, type AutoEditReport, type Pacing, type PlanItem } from '../../shared/autoedit';
import { SHORT_ASPECTS, SHORT_LENGTHS, type Moment, type ShortAspect, type ShortLength } from '../../shared/shorts';
import type { Project } from '../../shared/types';
import { ensureCaptions, makeShorts, musicBeats, openOther, reframeAll, shortMoments } from '../lib/aiTasks';
import { buildMontage, MONTAGE_PACE, type MontagePace } from '../../shared/montage';
import { useStore } from '../lib/store';
import { t, tk, tn } from '../lib/i18n';

const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const clean = (e: unknown) => String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
const KIND: Record<PlanItem['kind'], string> = { filler: tk('Filler'), retake: tk('Retake'), pause: tk('Silence'), beat: tk('Beat kept') };

type TaskId = 'captions' | 'autoedit' | 'montage' | 'reframe' | 'shorts';
const TASKS: { id: TaskId; name: string; detail: string }[] = [
  { id: 'captions', name: tk('Make captions'), detail: tk('Transcribe the speech (skipped if there are captions already)') },
  { id: 'autoedit', name: tk('Auto-edit talking'), detail: tk('Cut umms, stumbles and silences; keep your best take; punch-in zooms') },
  { id: 'montage', name: tk('Montage to music'), detail: tk('Cut your videos and photos together on the beat of a song (replaces the main track; undo restores it)') },
  { id: 'reframe', name: tk('Auto reframe'), detail: tk('Fill this canvas and follow the person in every video clip') },
  { id: 'shorts', name: tk('Long video → shorts'), detail: tk('Find the best moments and make each one its own vertical project') },
];
type Status = { state: 'idle' | 'running' | 'waiting' | 'done' | 'skipped' | 'error'; note?: string };
const ICON: Record<Status['state'], string> = { idle: '', running: '…', waiting: '⏸', done: '✓', skipped: '–', error: '!' };

export function AutoPanel() {
  const project = useStore((s) => s.project!);
  const onTimeline = project.tracks.some((tr_) => tr_.kind === 'main' && tr_.clips.length);
  const hasMedia = project.assets.some((a) => a.kind === 'video' || a.kind === 'image');
  const [selected, setSelected] = useState<Record<TaskId, boolean>>({ captions: true, autoedit: true, montage: false, reframe: false, shorts: false });
  const [status, setStatus] = useState<Partial<Record<TaskId, Status>>>({});
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // auto-edit
  const [opts, setOpts] = useState<AutoEditOptions>(DEFAULT_AUTO_EDIT);
  const [reviewCuts, setReviewCuts] = useState(true);
  const [reviewing, setReviewing] = useState(false);
  const [keep, setKeep] = useState<Set<string>>(new Set());
  const [report, setReport] = useState<AutoEditReport | null>(null);
  // montage
  const musics = project.assets.filter((x) => x.kind === 'audio');
  const [musicId, setMusicId] = useState<string>('');
  const [pace, setPace] = useState<MontagePace>('medium');
  const [montageLen, setMontageLen] = useState(0); // 0: the whole song
  const [bump, setBump] = useState(true);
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
  const ticked = TASKS.filter((tr_) => selected[tr_.id]);
  // a montage builds the timeline from the media, so it only needs media; the rest work on what is on the timeline
  const hasVideo = onTimeline || (selected.montage && hasMedia);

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
    setStatus(Object.fromEntries(ticked.map((tr_) => [tr_.id, { state: 'idle' }])));
    let current: TaskId | null = null;
    try {
      for (const tr_ of ticked) {
        current = tr_.id;
        set(tr_.id, { state: 'running' });
        if (tr_.id === 'captions') {
          const madeNow = await ensureCaptions();
          set(tr_.id, madeNow ? { state: 'done', note: t("Captions made") } : { state: 'skipped', note: t("Already had captions") });
        } else if (tr_.id === 'autoedit') {
          await ensureCaptions();
          planAutoEdit(useStore.getState().project!, opts); // throws with a clear message if it can't
          let r: AutoEditReport | null = null;
          if (reviewCuts) {
            setKeep(new Set());
            setReviewing(true);
            set(tr_.id, { state: 'waiting', note: t("Review the cuts below") });
            const go = await waitForUser();
            setReviewing(false);
            if (go) r = commitAutoEdit(planAutoEdit(useStore.getState().project!, optsRef.current, keepRef.current));
          } else {
            r = commitAutoEdit(planAutoEdit(useStore.getState().project!, opts));
          }
          set(tr_.id, r ? { state: 'done', note: r.removedMs > 0 ? t("{v0} shorter", { v0: secs(r.removedMs) }) : t("Already tight") } : { state: 'skipped', note: t("Skipped") });
        } else if (tr_.id === 'montage') {
          const p = useStore.getState().project!;
          const song = p.assets.find((x) => x.id === musicId) ?? p.assets.find((x) => x.kind === 'audio');
          if (!song) throw new Error(t('Import a song first (Media tab): the montage follows its beat.'));
          const { beats, bpm } = await musicBeats(song);
          const media = p.assets.filter((x) => x.kind === 'video' || x.kind === 'image');
          const { project: next, report } = buildMontage(p, { music: song, media, beats, pace, maxMs: montageLen || undefined, bump });
          useStore.getState().commit(() => next, []);
          set(tr_.id, { state: 'done', note: bpm ? t('{n} shots on the beat ({bpm} BPM)', { n: report.shots, bpm }) : tn(report.shots, '{n} shot', '{n} shots') });
        } else if (tr_.id === 'reframe') {
          const { project: next, clips } = await reframeAll(useStore.getState().project!);
          if (clips) useStore.getState().commit(() => next, []);
          set(tr_.id, clips ? { state: 'done', note: tn(clips, "{n} clip follows the person", "{n} clips follow the person") } : { state: 'skipped', note: t("Nothing to reframe") });
        } else if (tr_.id === 'shorts') {
          await ensureCaptions();
          const found = await shortMoments(useStore.getState().project!, count, length);
          if (!found.length) {
            set(tr_.id, { state: 'skipped', note: t("No complete moments of that length") });
            continue;
          }
          let pick = found;
          if (pickMoments) {
            setMoments(found);
            setChosen(new Set(found.map((m) => m.id)));
            set(tr_.id, { state: 'waiting', note: t("Pick the moments below") });
            const go = await waitForUser();
            pick = found.filter((m) => chosenRef.current.has(m.id));
            setMoments(null);
            if (!go || !pick.length) {
              set(tr_.id, { state: 'skipped', note: t("Skipped") });
              continue;
            }
          }
          set(tr_.id, { state: 'running', note: t("Making 0 of {length}", { length: pick.length }) });
          const tight = (p: Project) => {
            if (!tighten) return p;
            try {
              return autoEdit(p, { ...DEFAULT_AUTO_EDIT, pacing: opts.pacing ?? 'natural' }).project;
            } catch {
              return p;
            }
          };
          const out = await makeShorts(useStore.getState().project!, pick, aspect, tight, (n) => set(tr_.id, { state: 'running', note: t("Making {n} of {length}", { n: n, length: pick.length }) }));
          setMade(out);
          set(tr_.id, { state: 'done', note: tn(out.length, "{n} short made", "{n} shorts made") });
        }
      }
      useStore.getState().toast(t("AI tasks finished. Undo reverses them one at a time."), 'success');
    } catch (e) {
      const msg = t(clean(e));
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
      <h3 className="panel-title">{t("AI tasks")}</h3>
      <p className="note">{t("Tick what you want, then run them together, in this order. Runs on this computer.")}</p>

      <ul className="ai-tasks">
        {TASKS.map((tr_) => {
          const st = status[tr_.id];
          return (
            <li key={tr_.id} className={`ai-task${selected[tr_.id] ? ' on' : ''}`}>
              <label className="ai-task-head">
                <input type="checkbox" checked={selected[tr_.id]} disabled={running} onChange={() => setSelected((s) => ({ ...s, [tr_.id]: !s[tr_.id] }))} data-testid={`ai-task-${tr_.id}`} />
                <span className="ai-task-name">{t(tr_.name)}</span>
                {st && st.state !== 'idle' && <span className={`ai-status ${st.state}`} data-testid={`ai-status-${tr_.id}`} title={st.note}>{ICON[st.state]} {st.note}</span>}
              </label>
              <div className="note ai-task-detail">{t(tr_.detail)}</div>
              {selected[tr_.id] && tr_.id === 'autoedit' && (
                <div className="ai-task-opts">
                  <label className="check"><input type="checkbox" checked={opts.fillers} onChange={() => toggleOpt('fillers')} data-testid="ae-fillers" />  {t("Filler sounds (um, uh, erm)")}</label>
                  <label className="check"><input type="checkbox" checked={opts.retakes} onChange={() => toggleOpt('retakes')} data-testid="ae-retakes" />  {t("Repeats and false starts (keep the last take)")}</label>
                  <label className="check"><input type="checkbox" checked={opts.pauses} onChange={() => toggleOpt('pauses')} data-testid="ae-pauses" />  {t("Long silences")}</label>
                  <label className="check"><input type="checkbox" checked={opts.zooms} onChange={() => toggleOpt('zooms')} data-testid="ae-zooms" />  {t("Punch-in zooms between sentences")}</label>
                  <label className="field wide">
                    <span>{t("Pacing")}</span>
                    <select value={opts.pacing} onChange={(e) => setOpts((o) => ({ ...o, pacing: e.target.value as Pacing }))} data-testid="ae-pacing">
                      {(Object.keys(PACING) as Pacing[]).map((k) => <option key={k} value={k}>{t(PACING[k].label)}</option>)}
                    </select>
                  </label>
                  <div className="note">
                    {opts.pacing === 'tight' && t("Fast, for short clips. Still keeps a short beat after questions, punchlines and laughter.")}
                    {opts.pacing === 'natural' && t("Trims dead air, keeps up to a second after questions, punchlines and laughter.")}
                    {opts.pacing === 'beats' && t("For comedy and storytelling: only long silences go, and pauses for effect stay.")}
                  </div>
                  <label className="check"><input type="checkbox" checked={reviewCuts} onChange={() => setReviewCuts((v) => !v)} data-testid="ae-review" />  {t("Review the cuts before they're made")}</label>
                </div>
              )}
              {selected[tr_.id] && tr_.id === 'montage' && (
                <div className="ai-task-opts">
                  {musics.length === 0 && <div className="note">{t('Import a song first (Media tab): the montage follows its beat.')}</div>}
                  {musics.length > 0 && (
                    <label className="field wide">
                      <span>{t('Music')}</span>
                      <select value={musicId || musics[0].id} onChange={(e) => setMusicId(e.target.value)} data-testid="mt-music">
                        {musics.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                      </select>
                    </label>
                  )}
                  <label className="field wide">
                    <span>{t('Pace')}</span>
                    <select value={pace} onChange={(e) => setPace(e.target.value as MontagePace)} data-testid="mt-pace">
                      {(Object.keys(MONTAGE_PACE) as MontagePace[]).map((k) => <option key={k} value={k}>{t(MONTAGE_PACE[k].label)}</option>)}
                    </select>
                  </label>
                  <label className="field wide">
                    <span>{t('Length')}</span>
                    <select value={montageLen} onChange={(e) => setMontageLen(Number(e.target.value))} data-testid="mt-length">
                      <option value={0}>{t('Whole song')}</option>
                      {[15000, 30000, 60000].map((ms) => <option key={ms} value={ms}>{t('Up to {s} s', { s: ms / 1000 })}</option>)}
                    </select>
                  </label>
                  <label className="check"><input type="checkbox" checked={bump} onChange={() => setBump((v) => !v)} data-testid="mt-bump" /> {t('Small zoom on every cut')}</label>
                </div>
              )}
              {selected[tr_.id] && tr_.id === 'shorts' && (
                <div className="ai-task-opts">
                  <label className="field wide">
                    <span>{t("How many")}</span>
                    <select value={count} onChange={(e) => setCount(Number(e.target.value))} data-testid="sh-count">
                      {[1, 2, 3, 5, 8, 10].map((n) => <option key={n} value={n}>{n}</option>)}
                    </select>
                  </label>
                  <label className="field wide">
                    <span>{t("Length")}</span>
                    <select value={length} onChange={(e) => setLength(e.target.value as ShortLength)} data-testid="sh-length">
                      {(Object.keys(SHORT_LENGTHS) as ShortLength[]).map((k) => <option key={k} value={k}>{t(SHORT_LENGTHS[k].label)}</option>)}
                    </select>
                  </label>
                  <label className="field wide">
                    <span>{t("Shape")}</span>
                    <select value={aspect} onChange={(e) => setAspect(e.target.value as ShortAspect)} data-testid="sh-aspect">
                      {(Object.keys(SHORT_ASPECTS) as ShortAspect[]).map((k) => <option key={k} value={k}>{k}</option>)}
                    </select>
                  </label>
                  <label className="check"><input type="checkbox" checked={tighten} onChange={() => setTighten((v) => !v)} data-testid="sh-tighten" />  {t("Tighten each short (auto-edit with the pacing above)")}</label>
                  <label className="check"><input type="checkbox" checked={pickMoments} onChange={() => setPickMoments((v) => !v)} data-testid="sh-pick" />  {t("Let me pick the moments first")}</label>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {!running && (
        <button className="btn primary" disabled={!hasVideo || !ticked.length} onClick={() => void run()} data-testid="ai-run">
          
          {tn(ticked.length, "Run {n} task", "Run {n} tasks")}
        </button>
      )}
      {!hasVideo && <div className="note">{t("Add a video to the timeline first.")}</div>}
      {error && <div className="error-box" style={{ marginTop: 8 }} data-testid="ai-error">{error}</div>}

      {plan && (
        <div className="ae-plan" data-testid="ae-plan">
          <div className="ae-plan-head">
            <b data-testid="ae-summary">{tn(cuts.length, "{n} cut · {time} shorter", "{n} cuts · {time} shorter", { time: secs(saves) })}</b>
            <span className="note">{t("Untick anything to keep it.")}</span>
          </div>
          {plan.items.length === 0 && <div className="note">{t("Nothing to cut: it is already tight.")}</div>}
          <ul>
            {plan.items.map((it) => (
              <li key={it.id} className={`ae-item ${it.kind}${it.cut ? '' : ' kept'}`} data-testid="ae-item" data-kind={it.kind}>
                {it.kind === 'beat' ? (
                  <span className="ae-kept" title={t("A pause for effect: auto-edit leaves it")}>✓</span>
                ) : (
                  <input type="checkbox" checked={it.cut} onChange={() => flip(setKeep, it.id)} aria-label={t("Cut {text}", { text: it.text })} data-testid="ae-item-check" />
                )}
                <div className="ae-item-body">
                  <div><span className="ae-kind">{t(KIND[it.kind])}</span> {it.text}</div>
                  <div className="note">{t(it.note.key, it.note.vars && { ...it.note.vars, ...(it.note.vars.why ? { why: t(it.note.vars.why) } : {}) })} · {t("at {time}", { time: secs(it.start) })}</div>
                </div>
                <button className="btn ghost ae-play" onClick={() => play(it.start, it.end)} aria-label={t("Play {text}", { text: it.text })} data-testid="ae-item-play">▶</button>
              </li>
            ))}
          </ul>
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button className="btn primary" onClick={() => answer(true)} data-testid="ae-apply">{tn(cuts.length, "Apply {n} cut", "Apply {n} cuts")}</button>
            <button className="btn ghost" onClick={() => answer(false)} data-testid="ae-cancel">{t("Skip")}</button>
          </div>
        </div>
      )}

      {moments && (
        <div className="ae-plan" data-testid="sh-moments">
          <div className="ae-plan-head">
            <b>{t("{n} of {total} moments", { n: chosen.size, total: moments.length })}</b>
            <span className="note">{t("Best first. Play one to check it.")}</span>
          </div>
          <ul>
            {moments.map((m) => (
              <li key={m.id} className={`ae-item${chosen.has(m.id) ? '' : ' kept'}`} data-testid="sh-moment">
                <input type="checkbox" checked={chosen.has(m.id)} onChange={() => flip(setChosen, m.id)} aria-label={t("Use {title}", { title: m.title })} data-testid="sh-moment-check" />
                <div className="ae-item-body">
                  <div><span className="ae-kind">{m.score}</span> {m.title}</div>
                  <div className="note">{t("{length} at {time}", { length: secs(m.end - m.start), time: secs(m.start) })}{m.reasons.length ? ` · ${m.reasons.map((r) => t(r)).join(', ')}` : ''}</div>
                </div>
                <button className="btn ghost ae-play" onClick={() => play(m.start, Math.min(m.end, m.start + 8000))} aria-label={t("Play {title}", { title: m.title })} data-testid="sh-moment-play">▶</button>
              </li>
            ))}
          </ul>
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button className="btn primary" disabled={!chosen.size} onClick={() => answer(true)} data-testid="sh-make">{tn(chosen.size, "Make {n} short", "Make {n} shorts")}</button>
            <button className="btn ghost" onClick={() => answer(false)} data-testid="sh-cancel">{t("Skip")}</button>
          </div>
        </div>
      )}

      {report && (
        <ul className="ae-report" data-testid="ae-report">
          <li>{secs(report.beforeMs)} → <b>{secs(report.afterMs)}</b></li>
          <li>{tn(report.fillers, "{n} filler sound removed", "{n} filler sounds removed")}</li>
          <li>{tn(report.retakes, "{n} repeated or abandoned word removed", "{n} repeated or abandoned words removed")}</li>
          <li>{tn(report.pauses, "{n} silence shortened", "{n} silences shortened")}</li>
          {report.beats > 0 && <li>{tn(report.beats, "{n} pause for effect kept", "{n} pauses for effect kept")}</li>}
          <li>{tn(report.zooms, "{n} punch-in zoom", "{n} punch-in zooms")}</li>
        </ul>
      )}

      {made.length > 0 && (
        <div className="ae-plan" data-testid="sh-results">
          <div className="ae-plan-head"><b>{t("Shorts made")}</b><span className="note">{t("Each is its own project; this one is unchanged.")}</span></div>
          <ul>
            {made.map((s) => (
              <li key={s.id} className="ae-item" data-testid="sh-result">
                <div className="ae-item-body">{s.name}<div className="note">{secs(s.durationMs)}</div></div>
                <button className="btn ghost" style={{ height: 22, fontSize: 11 }} onClick={() => void openOther(s.id)} data-testid="sh-open">{t("Open")}</button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

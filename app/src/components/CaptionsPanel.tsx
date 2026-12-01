import { useEffect, useRef, useState } from 'react';
import { CAPTION_STYLES } from '../../shared/captions';
import { updateClip } from '../../shared/timeline';
import { cutRanges, isFiller, pauseRanges, rangesForWords, transcriptWords } from '../../shared/transcript';
import type { CaptionEngineInfo } from '../../shared/types';
import * as A from '../lib/actions';
import { api } from '../lib/api';
import { useStore } from '../lib/store';
import { translateCaptions } from '../lib/translate';
import { TRANSLATE_TARGETS } from '../../shared/translate';
import { language, t, tn } from '../lib/i18n';

const LANG_CODES = ['auto', 'en', 'es', 'fr', 'de', 'pt', 'it', 'nl', 'pl', 'tr', 'ru', 'uk', 'ar', 'hi', 'ur', 'bn', 'id', 'vi', 'th', 'ja', 'ko', 'zh'];
/** A spoken language's name in the interface language. */
const langName = (code: string) => (code === 'auto' ? t('Detect automatically') : new Intl.DisplayNames([language()], { type: 'language' }).of(code) ?? code);

const fmt = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}.${Math.floor((ms % 1000) / 100)}`;
const clean = (e: unknown) => String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

export function CaptionsPanel() {
  const project = useStore((s) => s.project!);
  const selection = useStore((s) => s.selection);
  const [engines, setEngines] = useState<CaptionEngineInfo[] | null>(null);
  const [engine, setEngine] = useState('');
  const [lang, setLang] = useState('auto');
  const [music, setMusic] = useState(false);
  const [toEnglish, setToEnglish] = useState(false);
  const [translateTo, setTranslateTo] = useState('es');
  const [translating, setTranslating] = useState<{ step: string; p: number } | null>(null);
  const cancelTranslate = useRef(false);
  const [style, setStyle] = useState('classic');
  const [busy, setBusy] = useState<{ kind: 'download' | 'transcribe'; p: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<'lines' | 'transcript'>('lines');

  const refresh = () =>
    api.captionEngines().then((list) => {
      setEngines(list);
      setEngine((cur) => cur || (list.find((e) => e.ready) ?? list[0])?.id || '');
    });
  useEffect(() => {
    void refresh();
    return api.onProgress((ch, p) => {
      if (ch === 'model') setBusy({ kind: 'download', p });
      if (ch === 'captions') setBusy((b) => (b ? { ...b, p } : b));
      if (ch === 'translate' || ch === 'captions') setTranslating((x) => (x ? { ...x, p } : x));
    });
  }, []);

  const track = project.tracks.find((tr_) => tr_.captions);
  const current = engines?.find((e) => e.id === engine);

  const download = async () => {
    setError(null);
    setBusy({ kind: 'download', p: 0 });
    try {
      await api.downloadModel(engine);
      await refresh();
    } catch (e) {
      setError(clean(e));
    } finally {
      setBusy(null);
    }
  };

  const translate = async () => {
    setError(null);
    cancelTranslate.current = false;
    const to = translateTo === (track?.captionLang ?? 'en') ? 'en' : translateTo;
    setTranslating({ step: t('Translating…'), p: 0 });
    try {
      await translateCaptions(to, (step, p) => setTranslating({ step, p }), () => cancelTranslate.current);
      useStore.getState().toast(t('Captions translated. Undo puts the original back.'), 'success');
    } catch (e) {
      if (!/cancel/i.test(clean(e))) setError(clean(e));
    } finally {
      setTranslating(null);
    }
  };

  const generate = async () => {
    setError(null);
    if (track?.clips.length && !window.confirm(t("Replace the existing captions?"))) return;
    setBusy({ kind: 'transcribe', p: 0 });
    try {
      const { lines, events, language } = await api.transcribe({ project, engine, language: current?.languages === 'en' ? 'en' : lang, includeMusic: music, translate: toEnglish && current?.languages !== 'en' });
      if (!lines.length) setError(t("No speech was found."));
      else {
        A.setCaptionTrack(lines, style, undefined, events, language);
        useStore.getState().toast(t("Added {length} captions", { length: lines.length }), 'success');
      }
    } catch (e) {
      if (!/cancel|SIGKILL|killed/i.test(clean(e))) setError(clean(e));
    } finally {
      setBusy(null);
    }
  };

  const first = track?.clips[0];
  const yFrac = first ? first.transform.y / project.canvas.height : 0.36;
  const hl = first?.text?.highlight;

  return (
    <div className="captions">
      <div className="row-block">
        <label className="lbl">{t("Engine")}</label>
        <select aria-label={t("Caption engine")} value={engine} onChange={(e) => setEngine(e.target.value)} disabled={!!busy} data-testid="caption-engine">
          {engines?.map((e) => <option key={e.id} value={e.id}>{e.name}{e.ready ? '' : t(" (not ready)")}</option>)}
        </select>
        {current && <div className="note">{current.detail}{current.needs ? ` · ${current.needs}` : ''}</div>}
      </div>
      {current?.languages === 'many' && (
        <div className="row-block">
          <label className="lbl">{t("Language")}</label>
          <select aria-label={t("Caption language")} value={lang} onChange={(e) => setLang(e.target.value)} disabled={!!busy}>
            {LANG_CODES.map((k) => <option key={k} value={k}>{langName(k)}</option>)}
          </select>
        </div>
      )}
      <label className="check"><input type="checkbox" checked={music} onChange={(e) => setMusic(e.target.checked)} />  {t("Include music tracks")}</label>
      {current?.languages !== 'en' && (
        <label className="check" title={t("Whisper listens in the spoken language and writes the captions in English, on this computer.")}>
          <input type="checkbox" checked={toEnglish} onChange={(e) => setToEnglish(e.target.checked)} data-testid="caption-to-english" /> {t("Write the captions in English (translate)")}
        </label>
      )}
      <div className="row-block">
        <label className="lbl">{t("Style")}</label>
        <div className="chips" style={{ gap: 6 }}>
          {CAPTION_STYLES.map((s) => (
            <button key={s.id} className={`chip small ${style === s.id ? 'on' : ''}`} onClick={() => { setStyle(s.id); if (track) A.applyCaptionStyle(s.id); }} data-testid={`caption-style-${s.id}`}>{t(s.name)}</button>
          ))}
        </div>
      </div>
      {busy ? (
        <div className="row-block">
          <div className="progress"><div style={{ width: `${Math.round(busy.p * 100)}%` }} /></div>
          <div className="note">{busy.kind === 'download' ? t("Downloading model… {pct}%", { pct: Math.round(busy.p * 100) }) : t("Listening… {pct}%", { pct: Math.round(busy.p * 100) })}</div>
          {busy.kind === 'transcribe' && <button className="btn" onClick={() => void api.cancelTranscribe()}>{t("Cancel")}</button>}
        </div>
      ) : current && !current.ready && current.downloadMB && !current.needs?.includes('not installed') ? (
        <button className="btn primary" onClick={download} data-testid="caption-download">{t("Download model ({mb} MB)", { mb: current.downloadMB })}</button>
      ) : (
        <button className="btn primary" disabled={!current?.ready} onClick={generate} data-testid="caption-generate">{t("Generate captions")}</button>
      )}
      {error && <div className="error-box" style={{ marginTop: 8 }}>{error}</div>}
      <div className="toggle-row" style={{ marginTop: 10 }}>
        <button className="btn" onClick={() => void A.importSrt(style)} data-testid="srt-import">{t("Import .srt")}</button>
        <button className="btn" onClick={() => void A.exportSrt()} disabled={!track?.clips.length} data-testid="srt-export">{t("Export .srt")}</button>
      </div>

      {track && track.clips.length > 0 && (
        <div className="row-block" style={{ marginTop: 14 }}>
          <label className="lbl" htmlFor="caption-translate-to">{t("Translate captions")}</label>
          <div className="note">{t("Now in {language}. Runs on this computer; each language downloads its model once (about 100 MB).", { language: langName(track.captionLang ?? 'en') })}</div>
          <div className="toggle-row">
            <select id="caption-translate-to" value={translateTo} onChange={(e) => setTranslateTo(e.target.value)} disabled={!!translating} data-testid="caption-translate-to">
              {['en', ...TRANSLATE_TARGETS.map((x) => x.code)].filter((c) => c !== (track.captionLang ?? 'en')).map((c) => <option key={c} value={c}>{langName(c)}</option>)}
            </select>
            {translating ? (
              <button className="btn" onClick={() => { cancelTranslate.current = true; void api.translateCancel(); }}>{t("Cancel")}</button>
            ) : (
              <button className="btn primary" onClick={() => void translate()} data-testid="caption-translate">{t("Translate")}</button>
            )}
          </div>
          {translating && (
            <>
              <div className="progress"><div style={{ width: `${Math.round(translating.p * 100)}%` }} /></div>
              <div className="note" data-testid="caption-translate-busy">{translating.step}</div>
            </>
          )}
        </div>
      )}

      {track && track.clips.length > 0 && (
        <>
          <div className="row-block" style={{ marginTop: 14 }}>
            <label className="lbl">{t("Position")}</label>
            <input type="range" min={-45} max={45} value={Math.round(yFrac * 100)} onChange={(e) => A.setCaptionY(Number(e.target.value) / 100)} aria-label={t("Caption position")} />
          </div>
          <div className="row-block">
            <label className="lbl">{t("Size")}</label>
            <input type="range" min={24} max={200} value={first?.text?.fontSize ?? 64} onChange={(e) => A.setCaptionPatch({ fontSize: Number(e.target.value) })} aria-label={t("Caption size")} />
          </div>
          <div className="row-block" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <label className="check" style={{ margin: 0 }}>
              <input type="checkbox" checked={!!hl} onChange={(e) => A.setCaptionPatch({ highlight: e.target.checked ? '#ffd24d' : null })} />  {t("Highlight spoken word")}
            </label>
            {hl && <input type="color" aria-label={t("Highlight colour")} value={hl} onChange={(e) => A.setCaptionPatch({ highlight: e.target.value })} />}
          </div>
          <div className="seg" style={{ margin: '12px 0 4px' }}>
            <button className={view === 'lines' ? 'on' : ''} onClick={() => setView('lines')}>{t("Lines")}</button>
            <button className={view === 'transcript' ? 'on' : ''} onClick={() => setView('transcript')} data-testid="view-transcript">{t("Edit by transcript")}</button>
          </div>
          {view === 'transcript' ? <TranscriptEditor /> : (
          <div className="cap-list" data-testid="caption-list">
            {track.clips.map((c, i) => (
              <div key={c.id} className={`cap-row ${selection.includes(c.id) ? 'on' : ''}`}>
                <button className="cap-time" onClick={() => { useStore.getState().setPlayhead(c.startMs); useStore.getState().select([c.id]); }}>
                  {fmt(c.startMs)}
                </button>
                <input
                  type="text"
                  value={c.text?.content ?? ''}
                  onChange={(e) => useStore.getState().commit((p) => updateClip(p, c.id, (cc) => { cc.text!.content = e.target.value; }), undefined, `cap:${c.id}`)}
                  onFocus={() => { useStore.getState().setPlayhead(c.startMs); useStore.getState().select([c.id]); }}
                  data-testid="caption-text"
                />
                <span className="cap-actions">
                  <button className="icon-btn" title={t("Split this line")} onClick={() => A.splitCaption(c.id)}>⟂</button>
                  {i < track.clips.length - 1 && <button className="icon-btn" title={t("Merge with the next line")} onClick={() => A.mergeCaptionWithNext(c.id)}>⤓</button>}
                  <button className="icon-btn" title={t("Delete")} onClick={() => useStore.getState().commit((p) => ({ ...p, tracks: p.tracks.map((tr_) => (tr_.id === track.id ? { ...tr_, clips: tr_.clips.filter((x) => x.id !== c.id) } : tr_)) }))}>×</button>
                </span>
              </div>
            ))}
          </div>
          )}
        </>
      )}
    </div>
  );
}

/** Words of the captions as text: select words and delete them to cut the video. */
function TranscriptEditor() {
  const project = useStore((s) => s.project!);
  const playhead = useStore((s) => s.playheadMs);
  const words = transcriptWords(project);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<number | null>(null);
  const toggle = (i: number, range: boolean) => {
    const next = new Set(range ? sel : sel);
    if (range && anchor !== null) {
      const [lo, hi] = anchor < i ? [anchor, i] : [i, anchor];
      for (let k = lo; k <= hi; k++) next.add(words[k].id);
    } else if (next.has(words[i].id)) next.delete(words[i].id);
    else next.add(words[i].id);
    setAnchor(i);
    setSel(next);
    useStore.getState().setPlayhead(words[i].start);
  };
  const cut = (ranges: [number, number][], what: string) => {
    if (!ranges.length) return useStore.getState().toast(t("No {what} found", { what: what }));
    const total = ranges.reduce((n, [a, b]) => n + (b - a), 0);
    useStore.getState().commit((p) => cutRanges(p, ranges), []);
    setSel(new Set());
    useStore.getState().toast(t("Removed {what}: {v1}s shorter", { what: what, v1: (total / 1000).toFixed(1) }), 'success');
  };
  return (
    <div className="transcript">
      <div className="note">{t("Click words to select them (shift-click for a range), then delete them to cut the video. Captions, music and overlays stay in sync.")}</div>
      <div className="toggle-row" style={{ margin: '8px 0' }}>
        <button className="btn primary" disabled={!sel.size} onClick={() => cut(rangesForWords(words, sel), tn(sel.size, "{n} word", "{n} words"))} data-testid="transcript-delete">
          
          {t("Delete {n} selected", { n: sel.size || '' })}
        </button>
        <button className="btn" onClick={() => setSel(new Set(words.filter(isFiller).map((w) => w.id)))} data-testid="select-fillers">{t("Select filler words")}</button>
        <button className="btn" onClick={() => cut(pauseRanges(words), t('pauses'))} data-testid="remove-pauses">{t("Remove pauses")}</button>
      </div>
      <p className="words" data-testid="transcript">
        {words.map((w, i) => (
          <span
            key={w.id}
            className={`word ${sel.has(w.id) ? 'sel' : ''} ${playhead >= w.start && playhead < w.end ? 'now' : ''} ${isFiller(w) ? 'filler' : ''}`}
            onClick={(e) => toggle(i, e.shiftKey)}
            data-testid="t-word"
          >
            {w.text}{' '}
          </span>
        ))}
      </p>
    </div>
  );
}

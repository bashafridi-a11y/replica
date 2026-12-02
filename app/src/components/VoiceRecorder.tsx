// Record a voice-over: pick a microphone, watch the level, count in, then speak while the video plays (silently, so
// it doesn't leak into the mic). The recording lands on an audio track where it started, as one undo step.
import { useEffect, useRef, useState } from 'react';
import { clipFromAsset, placeClips } from '../../shared/timeline';
import { api } from '../lib/api';
import { t } from '../lib/i18n';
import { useStore } from '../lib/store';

type State = { kind: 'idle' } | { kind: 'count'; n: number } | { kind: 'rec'; since: number } | { kind: 'saving' };

export function VoiceRecorder() {
  const [open, setOpen] = useState(false);
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [mic, setMic] = useState('');
  const [state, setState] = useState<State>({ kind: 'idle' });
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const startAt = useRef(0);

  // the microphone, with a level meter, while the panel is open
  useEffect(() => {
    if (!open) return;
    let stop = false;
    let raf = 0;
    let ctx: AudioContext | null = null;
    (async () => {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: mic ? { deviceId: { exact: mic } } : true });
        if (stop) return s.getTracks().forEach((tr) => tr.stop());
        stream.current = s;
        const list = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
        setMics(list);
        ctx = new AudioContext();
        const an = ctx.createAnalyser();
        an.fftSize = 1024;
        ctx.createMediaStreamSource(s).connect(an);
        const buf = new Float32Array(an.fftSize);
        const tick = () => {
          an.getFloatTimeDomainData(buf);
          let peak = 0;
          for (const v of buf) peak = Math.max(peak, Math.abs(v));
          setLevel(peak);
          raf = requestAnimationFrame(tick);
        };
        tick();
        setError(null);
      } catch (e) {
        setError(t('No microphone available. Check that one is connected and that Keepframe may use it (system privacy settings).'));
        console.warn(e);
      }
    })();
    return () => {
      stop = true;
      cancelAnimationFrame(raf);
      void ctx?.close();
      stream.current?.getTracks().forEach((tr) => tr.stop());
      stream.current = null;
    };
  }, [open, mic]);

  const start = async () => {
    if (!stream.current) return;
    for (let n = 3; n > 0; n--) {
      setState({ kind: 'count', n });
      await new Promise((r) => setTimeout(r, 700));
    }
    const s = useStore.getState();
    startAt.current = s.playheadMs;
    chunks.current = [];
    const r = new MediaRecorder(stream.current, { mimeType: 'audio/webm;codecs=opus' });
    r.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
    r.start(250);
    rec.current = r;
    s.setRecording(true);
    if (!s.playing) s.setPlaying(true);
    setState({ kind: 'rec', since: Date.now() });
  };

  const finish = async () => {
    const r = rec.current;
    if (!r) return;
    const s = useStore.getState();
    s.setPlaying(false);
    s.setRecording(false);
    setState({ kind: 'saving' });
    await new Promise<void>((res) => {
      r.onstop = () => res();
      r.stop();
    });
    rec.current = null;
    try {
      const bytes = new Uint8Array(await new Blob(chunks.current, { type: 'audio/webm' }).arrayBuffer());
      const p = useStore.getState().project!;
      const n = p.assets.filter((a) => a.generated === 'voice' && a.name.startsWith(t('Voice-over'))).length + 1;
      const asset = await api.saveRecording(p.id, bytes, `${t('Voice-over')} ${n}`);
      const clip = { ...clipFromAsset(asset), volume: 1 };
      useStore.getState().commit((pp) => placeClips({ ...pp, assets: [...pp.assets, asset] }, [clip], startAt.current), [clip.id]);
      useStore.getState().toast(t('Voice-over added on an audio track'), 'success');
    } catch (e) {
      setError(String((e as Error).message).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
    } finally {
      setState({ kind: 'idle' });
    }
  };

  if (!open) {
    return <button className="btn" style={{ width: '100%', marginTop: 8 }} onClick={() => setOpen(true)} data-testid="vo-open">🎙 {t('Record a voice-over')}</button>;
  }
  const secs = state.kind === 'rec' ? Math.floor((Date.now() - state.since) / 1000) : 0;
  return (
    <div className="vo-panel" data-testid="vo-panel">
      <div className="source-head">
        <b>{t('Record a voice-over')}</b>
        <button className="btn ghost" style={{ height: 22 }} disabled={state.kind !== 'idle'} onClick={() => setOpen(false)} aria-label={t('Close')}>×</button>
      </div>
      {mics.length > 1 && (
        <select value={mic} onChange={(e) => setMic(e.target.value)} disabled={state.kind !== 'idle'} aria-label={t('Microphone')}>
          <option value="">{t('Default microphone')}</option>
          {mics.map((m) => <option key={m.deviceId} value={m.deviceId}>{m.label || m.deviceId.slice(0, 8)}</option>)}
        </select>
      )}
      <div className="vo-meter" aria-label={t('Microphone level')}><div style={{ width: `${Math.min(100, level * 140)}%`, background: level > 0.9 ? 'var(--danger, #e66)' : 'var(--success, #5c9)' }} /></div>
      <div className="note">{t('Starts at the playhead and plays the video silently while you speak. Headphones help.')}</div>
      {error && <div className="error-box">{error}</div>}
      {state.kind === 'idle' && <button className="btn primary" disabled={!!error || !stream.current} onClick={() => void start()} data-testid="vo-record">● {t('Record')}</button>}
      {state.kind === 'count' && <div className="vo-count" data-testid="vo-count">{state.n}</div>}
      {state.kind === 'rec' && <button className="btn danger" onClick={() => void finish()} data-testid="vo-stop">■ {t('Stop')} · {secs}s</button>}
      {state.kind === 'saving' && <div className="note"><span className="spinner" /> {t('Saving…')}</div>}
    </div>
  );
}

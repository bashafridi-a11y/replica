// A small text prompt inside the app (Electron has no window.prompt). `ask(title, initial)` resolves to the text,
// or null when cancelled.
import { useEffect, useRef, useState } from 'react';
import { t } from '../lib/i18n';

type Req = { title: string; initial: string; done: (v: string | null) => void };
let show: ((r: Req) => void) | null = null;

export function ask(title: string, initial = ''): Promise<string | null> {
  return new Promise((done) => (show ? show({ title, initial, done }) : done(null)));
}

export function AskHost() {
  const [req, setReq] = useState<Req | null>(null);
  const [v, setV] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    show = (r) => {
      setReq(r);
      setV(r.initial);
    };
    return () => { show = null; };
  }, []);
  useEffect(() => {
    if (req) setTimeout(() => input.current?.select(), 0);
  }, [req]);
  if (!req) return null;
  const close = (val: string | null) => {
    req.done(val);
    setReq(null);
  };
  return (
    <div className="scrim" onMouseDown={() => close(null)}>
      <form className="modal" style={{ width: 360 }} onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label={req.title} onSubmit={(e) => { e.preventDefault(); close(v); }}>
        <h2 style={{ fontSize: 15 }}>{req.title}</h2>
        <input ref={input} value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && close(null)} style={{ width: '100%' }} data-testid="ask-input" autoFocus />
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
          <button type="button" className="btn ghost" onClick={() => close(null)}>{t('Cancel')}</button>
          <button type="submit" className="btn primary" data-testid="ask-ok">{t('OK')}</button>
        </div>
      </form>
    </div>
  );
}

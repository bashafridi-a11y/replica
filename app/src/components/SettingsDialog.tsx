import { useEffect, useState } from 'react';
import type { EncoderInfo, Settings } from '../../shared/types';
import { api } from '../lib/api';
import { useStore } from '../lib/store';
import { COMMANDS, KEYMAPS, keysFor, prettyCombo, type Command, type KeymapId } from '../../shared/keymap';
import { LANGUAGES, setLanguage, t } from '../lib/i18n';
import { Credits } from './Credits';

const mb = (b: number) => (b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.round(b / 1e6)} MB`);

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const [s, setS] = useState<Settings | null>(null);
  const [enc, setEnc] = useState<EncoderInfo | null>(null);
  const [credits, setCredits] = useState(false);
  const [cache, setCache] = useState<{ bytes: number; dir: string } | null>(null);
  useEffect(() => {
    void api.getSettings().then(setS);
    void api.encoders().then(setEnc);
    void api.cacheInfo().then(setCache);
  }, []);
  if (!s) return null;
  const save = (patch: Partial<Settings>) => {
    const next = { ...s, ...patch };
    setS(next);
    void api.setSettings(next);
  };
  const mac = navigator.platform.toLowerCase().includes('mac');
  const keys = keysFor(s.keymap ?? 'keepframe');
  const hw = enc?.h264.filter((e) => e !== 'libx264' && e !== 'libopenh264') ?? [];
  return (
    <div className="scrim" onMouseDown={onClose}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label={t("Settings")}>
        <h2>{t("Settings")}</h2>
        <div className="row">
          <label htmlFor="ui-language">{t("Language")}</label>
          <select id="ui-language" value={s.language ?? 'auto'} onChange={(e) => { save({ language: e.target.value }); setLanguage(e.target.value); }} data-testid="ui-language">
            <option value="auto">{t("Same as this computer")}</option>
            {LANGUAGES.map((l) => <option key={l.code} value={l.code} lang={l.code}>{l.name}</option>)}
          </select>
        </div>
        <div className="row">
          <label htmlFor="ui-keymap">{t("Keyboard shortcuts")}</label>
          <select id="ui-keymap" value={s.keymap ?? 'keepframe'} onChange={(e) => { const k = e.target.value as KeymapId; save({ keymap: k }); useStore.getState().setKeymap(k); }} data-testid="ui-keymap">
            {(Object.keys(KEYMAPS) as KeymapId[]).map((k) => <option key={k} value={k}>{t(KEYMAPS[k].label)}</option>)}
          </select>
          <details className="shortcut-list">
            <summary>{t("Show all shortcuts")}</summary>
            <table data-testid="shortcut-table">
              <tbody>
                {(Object.keys(COMMANDS) as Command[]).filter((c) => keys[c]).map((c) => (
                  <tr key={c}><td>{t(COMMANDS[c])}</td><td>{keys[c]!.map((k) => <kbd key={k}>{prettyCombo(k, mac)}</kbd>)}</td></tr>
                ))}
              </tbody>
            </table>
          </details>
        </div>
        <div className="row">
          <label className="check"><input type="checkbox" checked={s.hardwareEncoding} onChange={(e) => save({ hardwareEncoding: e.target.checked })} />  {t("Use hardware encoding when exporting")}</label>
          <div className="note">{enc ? (hw.length ? t("Found: {hw}", { hw: hw.join(', ') }) : 'No hardware encoder found on this computer; exports use software encoding.') : t("Checking encoders…")}</div>
        </div>
        <div className="row">
          <label className="check"><input type="checkbox" checked={s.proxies === 'auto'} onChange={(e) => save({ proxies: e.target.checked ? 'auto' : 'off' })} />  {t("Make preview copies of heavy footage (HEVC, ProRes, 4K)")}</label>
          <div className="note">{t("Smoother editing. Exports always use your original files.")}</div>
        </div>
        <div className="row">
          <label>{t("Default frame rate for new projects")}</label>
          <div className="seg">
            {[24, 25, 30, 60].map((f) => <button key={f} className={s.defaultFps === f ? 'on' : ''} onClick={() => save({ defaultFps: f })}>{f}</button>)}
          </div>
        </div>
        <div className="row">
          <label>{t("Cache")}</label>
          <div className="note" style={{ wordBreak: 'break-all' }}>{cache ? `${mb(cache.bytes)} in ${cache.dir}` : '…'}</div>
          <div>
            <button className="btn" onClick={async () => { await api.clearCache(); setCache(await api.cacheInfo()); }}>{t("Clear preview copies and processed media")}</button>
          </div>
          <div className="note">{t("They're rebuilt automatically when you open a project.")}</div>
        </div>
        <div className="actions" style={{ justifyContent: 'space-between' }}>
          <button className="btn ghost" onClick={() => setCredits(true)} data-testid="open-credits">{t("Licences and credits")}</button>
          <button className="btn primary" onClick={onClose}>{t("Done")}</button>
        </div>
        {credits && <Credits onClose={() => setCredits(false)} />}
      </div>
    </div>
  );
}

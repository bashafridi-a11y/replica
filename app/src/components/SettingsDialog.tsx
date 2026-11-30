import { useEffect, useState } from 'react';
import type { EncoderInfo, Settings } from '../../shared/types';
import { api } from '../lib/api';

const mb = (b: number) => (b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.round(b / 1e6)} MB`);

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const [s, setS] = useState<Settings | null>(null);
  const [enc, setEnc] = useState<EncoderInfo | null>(null);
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
  const hw = enc?.h264.filter((e) => e !== 'libx264' && e !== 'libopenh264') ?? [];
  return (
    <div className="scrim" onMouseDown={onClose}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label="Settings">
        <h2>Settings</h2>
        <div className="row">
          <label className="check"><input type="checkbox" checked={s.hardwareEncoding} onChange={(e) => save({ hardwareEncoding: e.target.checked })} /> Use hardware encoding when exporting</label>
          <div className="note">{enc ? (hw.length ? `Found: ${hw.join(', ')}` : 'No hardware encoder found on this computer; exports use software encoding.') : 'Checking encoders…'}</div>
        </div>
        <div className="row">
          <label className="check"><input type="checkbox" checked={s.proxies === 'auto'} onChange={(e) => save({ proxies: e.target.checked ? 'auto' : 'off' })} /> Make preview copies of heavy footage (HEVC, ProRes, 4K)</label>
          <div className="note">Smoother editing. Exports always use your original files.</div>
        </div>
        <div className="row">
          <label>Default frame rate for new projects</label>
          <div className="seg">
            {[24, 25, 30, 60].map((f) => <button key={f} className={s.defaultFps === f ? 'on' : ''} onClick={() => save({ defaultFps: f })}>{f}</button>)}
          </div>
        </div>
        <div className="row">
          <label>Cache</label>
          <div className="note" style={{ wordBreak: 'break-all' }}>{cache ? `${mb(cache.bytes)} in ${cache.dir}` : '…'}</div>
          <div>
            <button className="btn" onClick={async () => { await api.clearCache(); setCache(await api.cacheInfo()); }}>Clear preview copies and processed media</button>
          </div>
          <div className="note">They're rebuilt automatically when you open a project.</div>
        </div>
        <div className="actions"><button className="btn primary" onClick={onClose}>Done</button></div>
      </div>
    </div>
  );
}

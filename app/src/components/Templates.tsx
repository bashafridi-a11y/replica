import { useEffect, useState } from 'react';
import { applyTemplate } from '../../shared/templates';
import type { TemplateInfo } from '../../shared/types';
import { api } from '../lib/api';
import { ratioLabel } from '../lib/format';
import { useStore } from '../lib/store';
import { t, tn } from '../lib/i18n';

/** Template gallery (S16): pick one, choose your clips, get a finished edit to tweak. */
export function TemplatesView({ onOpen }: { onOpen: (id: string) => void }) {
  const [list, setList] = useState<TemplateInfo[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const refresh = () => api.listTemplates().then(setList);
  useEffect(() => {
    void refresh();
  }, []);

  const use = async (tr_: TemplateInfo) => {
    const paths = await api.pickMedia();
    if (!paths.length) return;
    setBusy(tr_.id);
    try {
      const base = await api.createProject({ name: tr_.name, width: tr_.width, height: tr_.height, fps: tr_.project.canvas.fps });
      const media = await api.importMedia(base.id, paths);
      const p = applyTemplate(tr_, base, media);
      await api.saveProject(p);
      onOpen(p.id);
    } catch (e) {
      useStore.getState().toast(String((e as Error).message).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'error');
    } finally {
      setBusy(null);
    }
  };

  if (!list) return null;
  return (
    <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))' }}>
      {list.map((tr_) => {
        const k = 120 / Math.max(tr_.width, tr_.height);
        return (
          <div key={tr_.id} className="tpl-card" data-testid="template-card">
            <div className="tpl-frame" style={{ width: tr_.width * k, height: tr_.height * k }}>
              {tr_.slots.map((s, i) => <span key={i} className="tpl-slot">{s.kind === 'image' ? '▣' : '▶'} {i + 1}</span>)}
            </div>
            <div className="proj-name">{tr_.builtIn ? t(tr_.name) : tr_.name}</div>
            <div className="proj-meta">{ratioLabel(tr_.width, tr_.height)} · {tn(tr_.slots.length, "{n} clip", "{n} clips")}{tr_.builtIn ? '' : t(" · yours")}</div>
            <div className="note">{tr_.builtIn ? t(tr_.description) : tr_.description}</div>
            <div className="toggle-row">
              <button className="btn primary" disabled={!!busy} onClick={() => void use(tr_)} data-testid="template-use">{busy === tr_.id ? 'Building…' : t("Use template")}</button>
              {!tr_.builtIn && <button className="btn danger" onClick={async () => { await api.deleteTemplate(tr_.id); void refresh(); }}>{t("Delete")}</button>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

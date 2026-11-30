import { useEffect, useState } from 'react';
import { applyTemplate } from '../../shared/templates';
import type { TemplateInfo } from '../../shared/types';
import { api } from '../lib/api';
import { ratioLabel } from '../lib/format';
import { useStore } from '../lib/store';

/** Template gallery (S16): pick one, choose your clips, get a finished edit to tweak. */
export function TemplatesView({ onOpen }: { onOpen: (id: string) => void }) {
  const [list, setList] = useState<TemplateInfo[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const refresh = () => api.listTemplates().then(setList);
  useEffect(() => {
    void refresh();
  }, []);

  const use = async (t: TemplateInfo) => {
    const paths = await api.pickMedia();
    if (!paths.length) return;
    setBusy(t.id);
    try {
      const base = await api.createProject({ name: t.name, width: t.width, height: t.height, fps: t.project.canvas.fps });
      const media = await api.importMedia(base.id, paths);
      const p = applyTemplate(t, base, media);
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
      {list.map((t) => {
        const k = 120 / Math.max(t.width, t.height);
        return (
          <div key={t.id} className="tpl-card" data-testid="template-card">
            <div className="tpl-frame" style={{ width: t.width * k, height: t.height * k }}>
              {t.slots.map((s, i) => <span key={i} className="tpl-slot">{s.kind === 'image' ? '▣' : '▶'} {i + 1}</span>)}
            </div>
            <div className="proj-name">{t.name}</div>
            <div className="proj-meta">{ratioLabel(t.width, t.height)} · {t.slots.length} {t.slots.length === 1 ? 'clip' : 'clips'}{t.builtIn ? '' : ' · yours'}</div>
            <div className="note">{t.description}</div>
            <div className="toggle-row">
              <button className="btn primary" disabled={!!busy} onClick={() => void use(t)} data-testid="template-use">{busy === t.id ? 'Building…' : 'Use template'}</button>
              {!t.builtIn && <button className="btn danger" onClick={async () => { await api.deleteTemplate(t.id); void refresh(); }}>Delete</button>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

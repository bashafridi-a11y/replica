import { useEffect, useState } from 'react';
import { ASPECTS, FILMSTRIP_TILE_W, ProjectSummary } from '../../shared/types';
import { api, mediaUrl } from '../lib/api';
import { ratioLabel, relDate, shortDuration } from '../lib/format';
import { useStore } from '../lib/store';
import { IconEdit, IconFolder, IconPlus, IconTrash } from './icons';

export function Home({ onOpen }: { onOpen: (id: string) => void }) {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [creating, setCreating] = useState(false);
  const toast = useStore((s) => s.toast);

  const refresh = () => api.listProjects().then(setProjects).catch((e) => toast(String(e), 'error'));
  useEffect(() => {
    void refresh();
  }, []);

  const [renaming, setRenaming] = useState<string | null>(null);
  const rename = async (p: ProjectSummary, name: string) => {
    setRenaming(null);
    if (name.trim() && name.trim() !== p.name) {
      await api.renameProject(p.id, name.trim());
      void refresh();
    }
  };
  const remove = async (p: ProjectSummary) => {
    if (!window.confirm(`Delete "${p.name}"? Your original media files are not touched.`)) return;
    await api.deleteProject(p.id);
    void refresh();
  };

  return (
    <div className="home">
      <aside className="home-side">
        <div className="brand"><span className="brand-mark" />Reelwright</div>
        <div className="side-item active"><IconFolder /> Projects</div>
      </aside>
      <main className="home-main">
        <div className="hero">
          <h1>Projects</h1>
          <button className="btn primary lg" onClick={() => setCreating(true)} data-testid="new-project">
            <IconPlus /> New project
          </button>
        </div>
        <div className="create-card" onClick={() => setCreating(true)} role="button" tabIndex={0}>
          <div className="plus">+</div>
          <div>Start a new video</div>
          <div className="note">Free exports, no watermark</div>
        </div>
        <h3 className="section-title">Recent</h3>
        {projects === null ? null : projects.length === 0 ? (
          <div className="empty">No projects yet. Create one to start editing.</div>
        ) : (
          <div className="grid">
            {projects.map((p) => (
              <div key={p.id} className="proj" onClick={() => onOpen(p.id)} data-testid="project-card">
                <div
                  className="proj-cover"
                  style={p.coverPath ? { backgroundImage: `url("${mediaUrl(p.coverPath)}")`, backgroundSize: `auto 100%`, backgroundPosition: `0 0`, backgroundRepeat: 'no-repeat' } : undefined}
                  data-tile={FILMSTRIP_TILE_W}
                >
                  <span className="badge">{shortDuration(p.durationMs)}</span>
                </div>
                <div className="proj-menu" onClick={(e) => e.stopPropagation()}>
                  <button className="icon-btn" title="Rename" onClick={() => setRenaming(p.id)}><IconEdit /></button>
                  <button className="icon-btn" title="Delete" onClick={() => remove(p)}><IconTrash /></button>
                </div>
                {renaming === p.id ? (
                  <input
                    className="proj-name"
                    type="text"
                    defaultValue={p.name}
                    autoFocus
                    onClick={(e) => e.stopPropagation()}
                    onBlur={(e) => rename(p, e.currentTarget.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.currentTarget.blur();
                      if (e.key === 'Escape') setRenaming(null);
                    }}
                  />
                ) : (
                  <div className="proj-name">{p.name}</div>
                )}
                <div className="proj-meta">{ratioLabel(p.width, p.height)} · {relDate(p.updatedAt)}</div>
              </div>
            ))}
          </div>
        )}
      </main>
      {creating && <NewProjectDialog onClose={() => setCreating(false)} onCreated={(id) => onOpen(id)} />}
    </div>
  );
}

export function NewProjectDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState(`Untitled ${new Date().toLocaleDateString()}`);
  const [aspect, setAspect] = useState(1); // 9:16 by default: most people make short-form
  const [fps, setFps] = useState(30);
  const create = async () => {
    const a = ASPECTS[aspect];
    const p = await api.createProject({ name: name.trim() || 'Untitled', width: a.w, height: a.h, fps });
    onClose();
    onCreated(p.id);
  };
  return (
    <div className="scrim" onMouseDown={onClose}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label="New project">
        <h2>New project</h2>
        <div className="row">
          <label htmlFor="np-name">Name</label>
          <input id="np-name" type="text" value={name} autoFocus onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && create()} />
        </div>
        <div className="row">
          <label>Aspect ratio</label>
          <div className="chips">
            {ASPECTS.map((a, i) => {
              const k = 28 / Math.max(a.w, a.h);
              return (
                <button key={a.label} className={`chip ${i === aspect ? 'on' : ''}`} onClick={() => setAspect(i)} data-testid={`aspect-${a.label}`}>
                  <span className="shape" style={{ width: a.w * k, height: a.h * k }} />
                  {a.label}
                </button>
              );
            })}
          </div>
        </div>
        <div className="row">
          <label>Frame rate</label>
          <div className="seg">
            {[24, 25, 30, 60].map((f) => (
              <button key={f} className={f === fps ? 'on' : ''} onClick={() => setFps(f)}>{f}</button>
            ))}
          </div>
        </div>
        <div className="actions">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={create} data-testid="create-project">Create</button>
        </div>
      </div>
    </div>
  );
}

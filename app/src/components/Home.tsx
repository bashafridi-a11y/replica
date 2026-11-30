import { useEffect, useRef, useState } from 'react';
import { ASPECTS, FILMSTRIP_TILE_W, ProjectSummary } from '../../shared/types';
import { api, mediaUrl } from '../lib/api';
import { ratioLabel, relDate, shortDuration } from '../lib/format';
import { useStore } from '../lib/store';
import { IconEdit, IconExport, IconFolder, IconPlus, IconRotate, IconTrash } from './icons';
import { SettingsDialog } from './SettingsDialog';
import { TemplatesView } from './Templates';

export function Home({ onOpen }: { onOpen: (id: string) => void }) {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [settings, setSettings] = useState(false);
  const [versions, setVersions] = useState<ProjectSummary | null>(null);
  const [view, setView] = useState<'projects' | 'templates'>('projects');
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
        <div className="brand"><img className="brand-mark" src="./icon.png" alt="" />Keepframe</div>
        <button className={`side-item ${view === 'projects' ? 'active' : ''}`} style={{ border: 'none', cursor: 'pointer', textAlign: 'left', background: view === 'projects' ? undefined : 'none' }} onClick={() => setView('projects')}><IconFolder /> Projects</button>
        <button className={`side-item ${view === 'templates' ? 'active' : ''}`} style={{ border: 'none', cursor: 'pointer', textAlign: 'left', background: view === 'templates' ? undefined : 'none' }} onClick={() => setView('templates')} data-testid="nav-templates">▦ Templates</button>
        <button className="side-item" style={{ background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left', marginTop: 'auto' }} onClick={() => setSettings(true)} data-testid="settings">⚙ Settings</button>
      </aside>
      <main className="home-main">
        {view === 'templates' ? (
          <>
            <div className="hero"><h1>Templates</h1></div>
            <TemplatesView onOpen={onOpen} />
          </>
        ) : (
        <>
        <div className="hero">
          <h1>Projects</h1>
          <div className="toggle-row">
          <button
            className="btn lg"
            data-testid="open-package"
            title="Open a project package made on another computer"
            onClick={async () => {
              try {
                const id = await api.openPackage();
                if (id) onOpen(id);
              } catch (e) {
                toast(String((e as Error).message).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'error');
              }
            }}
          >
            Open package
          </button>
          <button className="btn primary lg" onClick={() => setCreating(true)} data-testid="new-project">
            <IconPlus /> New project
          </button>
          </div>
        </div>
        <div className="create-card" onClick={() => setCreating(true)} role="button" tabIndex={0}>
          <div className="plus">+</div>
          <div>Make something new</div>
          <div className="note">Every export is yours. No watermark, no account.</div>
        </div>
        <h3 className="section-title">Recent</h3>
        {projects === null ? null : projects.length === 0 ? (
          <div className="empty">Nothing here yet. Your first video starts with “New project”.</div>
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
                  <button className="icon-btn" title="Restore an earlier version" onClick={() => setVersions(p)}><IconRotate /></button>
                  <button
                    className="icon-btn"
                    title="Package with its media, to open on another computer"
                    data-testid="package-project"
                    onClick={async () => {
                      try {
                        const f = await api.packageProject(p.id);
                        if (f) toast(`Packaged to ${f}`, 'success');
                      } catch (e) {
                        toast(String((e as Error).message).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'error');
                      }
                    }}
                  >
                    <IconExport />
                  </button>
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
        </>
        )}
      </main>
      {creating && <NewProjectDialog onClose={() => setCreating(false)} onCreated={(id) => onOpen(id)} />}
      {settings && <SettingsDialog onClose={() => setSettings(false)} />}
      {versions && <VersionsDialog p={versions} onClose={() => setVersions(null)} onRestored={() => { setVersions(null); void refresh(); }} />}
    </div>
  );
}

export function NewProjectDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState(`Untitled ${new Date().toLocaleDateString()}`);
  const [aspect, setAspect] = useState(1); // 9:16 by default: most people make short-form
  const [fps, setFps] = useState(30);
  useEffect(() => {
    void api.getSettings().then((s) => setFps(s.defaultFps));
  }, []);
  const busy = useRef(false);
  const create = async () => {
    if (busy.current) return; // a double click must make one project, not two
    busy.current = true;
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

function VersionsDialog({ p, onClose, onRestored }: { p: ProjectSummary; onClose: () => void; onRestored: () => void }) {
  const [list, setList] = useState<{ file: string; savedAt: string }[] | null>(null);
  useEffect(() => {
    void api.listVersions(p.id).then(setList);
  }, [p.id]);
  return (
    <div className="scrim" onMouseDown={onClose}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label="Versions">
        <h2>Restore “{p.name}”</h2>
        <div className="note" style={{ marginBottom: 10 }}>A version is kept every couple of minutes while you edit. Restoring keeps the current one as a version too.</div>
        {list === null ? null : list.length === 0 ? (
          <div className="empty">No earlier versions yet.</div>
        ) : (
          <div style={{ maxHeight: 300, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
            {list.map((v) => (
              <div key={v.file} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 8px', background: 'var(--panel-2)', borderRadius: 6 }}>
                <span>{new Date(v.savedAt).toLocaleString()}</span>
                <button className="btn" onClick={async () => { await api.restoreVersion(p.id, v.file); onRestored(); }}>Restore</button>
              </div>
            ))}
          </div>
        )}
        <div className="actions"><button className="btn" onClick={onClose}>Close</button></div>
      </div>
    </div>
  );
}

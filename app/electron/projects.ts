import fs from 'fs';
import path from 'path';
import { newProject, projectDuration, validateProject } from '../shared/timeline';
import { Project, ProjectSummary } from '../shared/types';

export class ProjectStore {
  constructor(readonly root: string) {
    fs.mkdirSync(root, { recursive: true });
  }

  dir(id: string) {
    if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('bad project id');
    return path.join(this.root, id);
  }
  cache(id: string) {
    return path.join(this.dir(id), 'cache');
  }
  private file(id: string) {
    return path.join(this.dir(id), 'project.json');
  }

  list(): ProjectSummary[] {
    const out: ProjectSummary[] = [];
    for (const id of fs.readdirSync(this.root)) {
      try {
        const p = this.load(id);
        const first = p.tracks.find((t) => t.kind === 'main')?.clips[0];
        const asset = first && p.assets.find((a) => a.id === first.assetId);
        out.push({
          id: p.id,
          name: p.name,
          updatedAt: p.updatedAt,
          durationMs: projectDuration(p),
          width: p.canvas.width,
          height: p.canvas.height,
          coverPath: asset?.filmstripPath,
        });
      } catch {
        /* skip unreadable folders */
      }
    }
    return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  create(opts: { name: string; width: number; height: number; fps: number }): Project {
    const p = newProject(opts);
    fs.mkdirSync(this.cache(p.id), { recursive: true });
    this.save(p);
    return p;
  }

  /** Loads project.json; if it is corrupt (crash mid-write on an old build), falls back to the .bak. */
  load(id: string): Project {
    const f = this.file(id);
    try {
      return validateProject(JSON.parse(fs.readFileSync(f, 'utf8')));
    } catch (e) {
      const bak = `${f}.bak`;
      if (fs.existsSync(bak)) return validateProject(JSON.parse(fs.readFileSync(bak, 'utf8')));
      throw e;
    }
  }

  /** Atomic: write tmp, keep the previous good file as .bak, rename into place. */
  save(p: Project) {
    validateProject(p);
    const f = this.file(p.id);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const tmp = `${f}.tmp`;
    const data = JSON.stringify({ ...p, updatedAt: new Date().toISOString() }, null, 1);
    const fd = fs.openSync(tmp, 'w');
    fs.writeSync(fd, data);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    if (fs.existsSync(f)) fs.copyFileSync(f, `${f}.bak`);
    fs.renameSync(tmp, f);
  }

  rename(id: string, name: string) {
    const p = this.load(id);
    p.name = name.trim().slice(0, 120) || p.name;
    this.save(p);
  }

  delete(id: string) {
    fs.rmSync(this.dir(id), { recursive: true, force: true });
  }
}

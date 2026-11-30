// Projects as JSON files in the app's documents folder; imported media copied next to them so
// it never disappears from a picker cache. On the web test target, localStorage stands in.
import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import { projectDuration, validateProject } from '@core/timeline';
import type { Project, ProjectSummary } from '@core/types';

const web = Platform.OS === 'web';
const KEY = 'keepframe.projects';

function projectsDir() {
  const d = new Directory(Paths.document, 'projects');
  if (!d.exists) d.create({ intermediates: true, idempotent: true });
  return d;
}
export function mediaDir() {
  const d = new Directory(Paths.document, 'media');
  if (!d.exists) d.create({ intermediates: true, idempotent: true });
  return d;
}

function webAll(): Record<string, Project> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}');
  } catch {
    return {};
  }
}

export async function listProjects(): Promise<ProjectSummary[]> {
  const all: Project[] = [];
  if (web) all.push(...Object.values(webAll()));
  else
    for (const f of projectsDir().list())
      if (f instanceof File && f.name.endsWith('.json'))
        try {
          all.push(validateProject(JSON.parse(await f.text())));
        } catch {
          /* skip unreadable */
        }
  return all
    .map((p) => ({ id: p.id, name: p.name, updatedAt: p.updatedAt, durationMs: projectDuration(p), width: p.canvas.width, height: p.canvas.height }))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function loadProject(id: string): Promise<Project> {
  if (web) {
    const p = webAll()[id];
    if (!p) throw new Error('Project not found');
    return validateProject(p);
  }
  return validateProject(JSON.parse(await new File(projectsDir(), `${id}.json`).text()));
}

export async function saveProject(p: Project): Promise<void> {
  const next = { ...p, updatedAt: new Date().toISOString() };
  if (web) {
    localStorage.setItem(KEY, JSON.stringify({ ...webAll(), [p.id]: next }));
    return;
  }
  // write then swap, so a crash mid-write never leaves a half file
  const tmp = new File(projectsDir(), `${p.id}.json.tmp`);
  await tmp.write(JSON.stringify(next));
  const dest = new File(projectsDir(), `${p.id}.json`);
  if (dest.exists) dest.delete();
  tmp.moveSync(dest);
}

export async function deleteProject(id: string): Promise<void> {
  if (web) {
    const all = webAll();
    delete all[id];
    localStorage.setItem(KEY, JSON.stringify(all));
    return;
  }
  const f = new File(projectsDir(), `${id}.json`);
  if (f.exists) f.delete();
}

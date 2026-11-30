import { useEffect, useState } from 'react';
import type { Project } from '../shared/types';
import { Editor } from './components/Editor';
import { Home } from './components/Home';
import { Toasts } from './components/Toasts';
import { api } from './lib/api';
import { ensureFonts } from './lib/fonts';
import { useStore } from './lib/store';

export function App() {
  const project = useStore((s) => s.project);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void ensureFonts().finally(() => setReady(true));
  }, []);

  const openProject = async (id: string) => {
    try {
      const p: Project = await api.loadProject(id);
      useStore.getState().open(p);
      const offline = await api.checkMedia(p);
      useStore.getState().setAssetsOffline(offline);
      if (offline.length) useStore.getState().toast(`Can't find ${offline.length} file${offline.length === 1 ? '' : 's'}. Use Relink in the Media panel to point to ${offline.length === 1 ? 'it' : 'them'}.`, 'error');
    } catch (e) {
      useStore.getState().toast(`Couldn't open project: ${(e as Error).message}`, 'error');
    }
  };

  if (!ready) return null;
  return (
    <>
      {project ? <Editor key={project.id} /> : <Home onOpen={openProject} />}
      <Toasts />
    </>
  );
}

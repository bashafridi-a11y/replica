import { useEffect, useState } from 'react';
import type { Project } from '../shared/types';
import { Editor } from './components/Editor';
import { Home } from './components/Home';
import { Toasts } from './components/Toasts';
import { AskHost } from './components/Ask';
import { api } from './lib/api';
import { ensureFonts } from './lib/fonts';
import { useStore } from './lib/store';
import { setLanguage, tn, useLanguage } from './lib/i18n';

export function App() {
  const project = useStore((s) => s.project);
  const [ready, setReady] = useState(false);
  const lang = useLanguage();
  useEffect(() => {
    // the interface language first, so nothing shows in the wrong language
    void api.getSettings().then((st) => setLanguage(st.language), () => setLanguage('auto')).finally(() => void ensureFonts().finally(() => setReady(true)));
  }, []);

  const openProject = async (id: string) => {
    try {
      const p: Project = await api.loadProject(id);
      useStore.getState().open(p);
      const offline = await api.checkMedia(p);
      useStore.getState().setAssetsOffline(offline);
      if (offline.length) useStore.getState().toast(tn(offline.length, "Can't find {n} file. Use Relink in the Media panel to point to it.", "Can't find {n} files. Use Relink in the Media panel to point to them."), 'error');
    } catch (e) {
      useStore.getState().toast(`Couldn't open project: ${(e as Error).message}`, 'error');
    }
  };

  if (!ready) return null;
  return (
    <>
      {/* `lang` re-renders everything below in the new language, without remounting (open dialogs stay open) */}
      <div data-lang={lang} style={{ display: 'contents' }}>
        {project ? <Editor key={project.id} /> : <Home onOpen={openProject} />}
        <Toasts />
        <AskHost />
      </div>
    </>
  );
}

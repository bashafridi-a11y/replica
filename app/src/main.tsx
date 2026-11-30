import { createRoot } from 'react-dom/client';
import './lib/fonts';
import './styles/app.css';
import { App } from './App';
import { useStore } from './lib/store';

import { defaultTextStyle } from '../shared/timeline';
import { glyphsReady, loadGlyphs, rasterText } from './lib/text';

// test hooks: let end-to-end tests seek, read state, and check text rendering precisely
(window as unknown as { __rw: unknown }).__rw = {
  store: useStore,
  /** Ink (non-transparent pixels) of a text rendered like a caption, and which fonts it pulled in. */
  async textInk(content: string) {
    const style = { ...defaultTextStyle(), content, shadow: false, fontSize: 64 };
    await loadGlyphs([style]);
    const c = rasterText(style, 1, 1);
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let ink = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 64) ink++;
    const loaded = [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/"/g, ''));
    return { ink, ready: glyphsReady(style), fonts: [...new Set(loaded)] };
  },
};

createRoot(document.getElementById('root')!).render(<App />);

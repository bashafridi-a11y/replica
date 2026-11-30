import { createRoot } from 'react-dom/client';
import './lib/fonts';
import './styles/app.css';
import { App } from './App';
import { useStore } from './lib/store';

// test hook: lets end-to-end tests seek and read state precisely
(window as unknown as { __rw: unknown }).__rw = { store: useStore };

createRoot(document.getElementById('root')!).render(<App />);

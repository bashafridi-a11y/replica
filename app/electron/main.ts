import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, shell } from 'electron';
import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { ExportSettings, MediaAsset, Project, TextLayer } from '../shared/types';
import { Exporter } from './exporter';
import { audioCodecOf, importOne, makeFilmstrip, makeProxy, makeWaveform, needsProxy, probe, Queue } from './media';
import { ProjectStore } from './projects';

protocol.registerSchemesAsPrivileged([
  { scheme: 'media', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } },
]);

const DATA = process.env.REELWRIGHT_DATA || path.join(app.getPath('userData'), 'projects');
const store = new ProjectStore(DATA);
const queue = new Queue(2);
let win: BrowserWindow | null = null;
const exporter = new Exporter((p) => win?.webContents.send('export:progress', p));

// Only files that belong to a project's assets (or live in our data dir) are served to the renderer.
const allowed = new Set<string>();
const allowAsset = (a: MediaAsset) => {
  allowed.add(path.resolve(a.path));
  if (a.proxyPath) allowed.add(path.resolve(a.proxyPath));
};
const isAllowed = (file: string) => {
  const abs = path.resolve(file);
  return allowed.has(abs) || abs.startsWith(path.resolve(DATA) + path.sep);
};

const MIME: Record<string, string> = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/mp4', '.webm': 'video/webm',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg', '.flac': 'audio/flac', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp', '.json': 'application/json',
};

function serveMedia(req: Request): Response {
  const url = new URL(req.url);
  const file = decodeURIComponent(url.pathname.slice(1));
  if (!isAllowed(file) || !fs.existsSync(file)) return new Response('not found', { status: 404 });
  const size = fs.statSync(file).size;
  const type = MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
  const range = req.headers.get('range');
  const base = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-cache' };
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    let start = m && m[1] ? Number(m[1]) : 0;
    let end = m && m[2] ? Number(m[2]) : size - 1;
    if (m && !m[1] && m[2]) {
      start = Math.max(0, size - Number(m[2]));
      end = size - 1;
    }
    end = Math.min(end, size - 1);
    if (start > end || start >= size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    const stream = Readable.toWeb(fs.createReadStream(file, { start, end })) as ReadableStream;
    return new Response(stream, { status: 206, headers: { ...base, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) } });
  }
  return new Response(Readable.toWeb(fs.createReadStream(file)) as ReadableStream, { status: 200, headers: { ...base, 'Content-Length': String(size) } });
}

/** Background jobs for one asset. Sends `media:updated` after each, and `status: ok` when all are done. */
function processAsset(projectId: string, asset: MediaAsset) {
  const cache = store.cache(projectId);
  let current = { ...asset };
  const send = () => win?.webContents.send('media:updated', projectId, current);
  const jobs: (() => Promise<void>)[] = [];
  if (asset.hasVideo) jobs.push(async () => {
    const s = await makeFilmstrip(current, cache);
    current = { ...current, filmstripPath: s.file, filmstripTiles: s.tiles };
  });
  if (asset.hasAudio) jobs.push(async () => {
    const waveformPath = await makeWaveform(current, cache); // await first: don't spread a stale `current`
    current = { ...current, waveformPath };
  });
  jobs.push(async () => {
    const ac = asset.kind === 'audio' ? await audioCodecOf(asset.path) : undefined;
    if (needsProxy(asset, ac)) {
      const proxyPath = await makeProxy(current, cache);
      current = { ...current, proxyPath };
      allowAsset(current);
    }
  });
  let left = jobs.length;
  for (const job of jobs)
    queue.push(async () => {
      try {
        await job();
      } catch (e) {
        console.error('[media]', asset.name, e);
      } finally {
        if (--left === 0) current = { ...current, status: 'ok' };
        send();
      }
    });
}

function handle<T extends unknown[], R>(channel: string, fn: (...args: T) => R | Promise<R>) {
  ipcMain.handle(channel, (_e, ...args) => fn(...(args as T)));
}

function registerIpc() {
  handle('projects:list', () => store.list());
  handle('projects:create', (o: { name: string; width: number; height: number; fps: number }) => store.create(o));
  handle('projects:load', (id: string) => {
    const p = store.load(id);
    p.assets.forEach(allowAsset);
    return p;
  });
  handle('projects:save', (p: Project) => store.save(p));
  handle('projects:delete', (id: string) => store.delete(id));
  handle('projects:rename', (id: string, name: string) => store.rename(id, name));

  handle('media:pick', async () => {
    const r = await dialog.showOpenDialog(win!, {
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Media', extensions: ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi', 'mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'heic'] }],
    });
    return r.canceled ? [] : r.filePaths;
  });
  handle('media:import', async (projectId: string, paths: string[]) => {
    const out: MediaAsset[] = [];
    const errors: string[] = [];
    for (const f of paths) {
      try {
        const a = await importOne(f);
        allowAsset(a);
        out.push(a);
        processAsset(projectId, a);
      } catch (e) {
        errors.push((e as Error).message);
      }
    }
    if (errors.length && !out.length) throw new Error(errors.join('\n'));
    return out;
  });
  handle('media:check', (p: Project) => p.assets.filter((a) => !fs.existsSync(a.path)).map((a) => a.id));
  handle('media:pickRelink', async () => {
    const r = await dialog.showOpenDialog(win!, { properties: ['openFile'] });
    return r.canceled ? null : r.filePaths[0];
  });
  handle('media:relink', async (projectId: string, asset: MediaAsset, file: string) => {
    const meta = await probe(file);
    if (meta.kind !== asset.kind) throw new Error(`That's a ${meta.kind} file; this clip needs a ${asset.kind}.`);
    const a: MediaAsset = { ...asset, ...meta, id: asset.id, status: 'processing', proxyPath: undefined };
    allowAsset(a);
    processAsset(projectId, a);
    return a;
  });

  handle('export:pick', async (name: string) => {
    const r = await dialog.showSaveDialog(win!, {
      defaultPath: path.join(app.getPath('videos'), `${name.replace(/[\\/:*?"<>|]/g, '_') || 'video'}.mp4`),
      filters: [{ name: 'MP4 video', extensions: ['mp4'] }],
    });
    return r.canceled ? null : r.filePath;
  });
  handle('export:start', (a: { project: Project; outPath: string; settings: ExportSettings; textLayers: TextLayer[] }) =>
    exporter.start({ ...a, workDir: path.join(store.cache(a.project.id), 'export') }),
  );
  handle('export:cancel', (id: string) => exporter.cancel(id));
  handle('shell:reveal', (f: string) => shell.showItemInFolder(f));
}

function macMenu() {
  const send = (cmd: string) => () => win?.webContents.send('menu', cmd);
  return Menu.buildFromTemplate([
    { role: 'appMenu' },
    {
      label: 'Edit',
      submenu: [
        { label: 'Undo', accelerator: 'Cmd+Z', click: send('undo') },
        { label: 'Redo', accelerator: 'Shift+Cmd+Z', click: send('redo') },
        { type: 'separator' },
        { label: 'Cut', accelerator: 'Cmd+X', click: send('cut') },
        { label: 'Copy', accelerator: 'Cmd+C', click: send('copy') },
        { label: 'Paste', accelerator: 'Cmd+V', click: send('paste') },
        { label: 'Duplicate', accelerator: 'Cmd+D', click: send('duplicate') },
        { label: 'Select All', accelerator: 'Cmd+A', click: send('selectAll') },
      ],
    },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
  ]);
}

app.whenReady().then(() => {
  protocol.handle('media', serveMedia);
  registerIpc();
  Menu.setApplicationMenu(process.platform === 'darwin' ? macMenu() : null);
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 680,
    backgroundColor: '#0e0f12',
    title: 'Reelwright',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.once('ready-to-show', () => win?.show());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('http://localhost:5173') && !url.startsWith('file://')) e.preventDefault();
  });
  if (process.env.VITE_DEV) win.loadURL('http://localhost:5173');
  else win.loadFile(path.join(__dirname, '..', '..', 'dist', 'index.html'));
});

app.on('window-all-closed', () => app.quit());

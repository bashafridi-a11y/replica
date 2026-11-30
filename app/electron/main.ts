import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, shell } from 'electron';
import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { parseCube } from '../shared/looks';
import { uid } from '../shared/timeline';
import { ExportSettings, Lut, MediaAsset, Project, Settings, VariantKind } from '../shared/types';
import { detectEncoders, Exporter } from './exporter';
import { audioCodecOf, grabFrame, importOne, makeFilmstrip, makeProxy, makeVariant, makeWaveform, needsProxy, probe, Queue } from './media';
import { ProjectStore } from './projects';

protocol.registerSchemesAsPrivileged([
  { scheme: 'media', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } },
]);

const DATA = process.env.REELWRIGHT_DATA || path.join(app.getPath('userData'), 'projects');
const SETTINGS_FILE = path.join(path.dirname(DATA), 'settings.json');
const store = new ProjectStore(DATA);
const queue = new Queue(2); // light jobs: filmstrips, waveforms, proxies
const heavy = new Queue(1); // variants: reverse, stabilise, denoise
let win: BrowserWindow | null = null;
const exporter = new Exporter();

const DEFAULT_SETTINGS: Settings = { hardwareEncoding: true, proxies: 'auto', defaultFps: 30 };
function getSettings(): Settings {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

// Only files that belong to a project's assets (or live in our data dir) are served to the renderer.
const allowed = new Set<string>();
const allowAsset = (a: MediaAsset) => {
  for (const f of [a.path, a.proxyPath, ...Object.values(a.variants ?? {})]) if (f) allowed.add(path.resolve(f));
};
const isAllowed = (file: string) => {
  const abs = path.resolve(file);
  return allowed.has(abs) || abs.startsWith(path.resolve(DATA) + path.sep);
};

const MIME: Record<string, string> = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/mp4', '.webm': 'video/webm',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg', '.flac': 'audio/flac', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp', '.json': 'application/json', '.cube': 'text/plain',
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

// Main's view of each asset's derived files. Jobs merge into it and send the whole asset,
// so concurrent jobs never overwrite each other.
const assets = new Map<string, { projectId: string; asset: MediaAsset }>();
function mergeAsset(projectId: string, id: string, patch: (a: MediaAsset) => MediaAsset) {
  const cur = assets.get(id);
  if (!cur) return;
  const next = patch(cur.asset);
  assets.set(id, { projectId, asset: next });
  allowAsset(next);
  win?.webContents.send('media:updated', projectId, next);
}

/** Background jobs for one asset (filmstrip, waveform, proxy). Marks it ok when all are done. */
function processAsset(projectId: string, asset: MediaAsset, only?: { filmstrip?: boolean; waveform?: boolean; proxy?: boolean }) {
  assets.set(asset.id, { projectId, asset });
  const cache = store.cache(projectId);
  const want = only ?? { filmstrip: true, waveform: true, proxy: true };
  const jobs: (() => Promise<void>)[] = [];
  if (want.filmstrip && asset.hasVideo)
    jobs.push(async () => {
      const s = await makeFilmstrip(asset, cache);
      mergeAsset(projectId, asset.id, (a) => ({ ...a, filmstripPath: s.file, filmstripTiles: s.tiles }));
    });
  if (want.waveform && asset.hasAudio)
    jobs.push(async () => {
      const waveformPath = await makeWaveform(asset, cache);
      mergeAsset(projectId, asset.id, (a) => ({ ...a, waveformPath }));
    });
  if (want.proxy && getSettings().proxies !== 'off')
    jobs.push(async () => {
      const ac = asset.kind === 'audio' ? await audioCodecOf(asset.path) : undefined;
      if (needsProxy(asset, ac)) {
        const proxyPath = await makeProxy(asset, cache);
        mergeAsset(projectId, asset.id, (a) => ({ ...a, proxyPath }));
      }
    });
  let left = jobs.length;
  if (!left) return mergeAsset(projectId, asset.id, (a) => ({ ...a, status: a.status === 'offline' ? a.status : 'ok' }));
  for (const job of jobs)
    queue.push(async () => {
      try {
        await job();
      } catch (e) {
        console.error('[media]', asset.name, e);
      } finally {
        if (--left === 0) mergeAsset(projectId, asset.id, (a) => ({ ...a, status: a.status === 'offline' ? a.status : 'ok' }));
      }
    });
}

function requestVariant(projectId: string, asset: MediaAsset, kind: VariantKind) {
  if (!assets.has(asset.id)) assets.set(asset.id, { projectId, asset });
  const cur = assets.get(asset.id)!.asset;
  if (cur.variants?.[kind] && fs.existsSync(cur.variants[kind]!)) return;
  if (cur.pendingVariants?.includes(kind)) return;
  mergeAsset(projectId, asset.id, (a) => ({ ...a, pendingVariants: [...(a.pendingVariants ?? []), kind] }));
  heavy.push(async () => {
    try {
      const file = await makeVariant(cur, kind, path.join(store.cache(projectId), 'variants'));
      mergeAsset(projectId, asset.id, (a) => ({ ...a, variants: { ...(a.variants ?? {}), [kind]: file }, pendingVariants: (a.pendingVariants ?? []).filter((k) => k !== kind) }));
    } catch (e) {
      console.error('[variant]', kind, asset.name, e);
      mergeAsset(projectId, asset.id, (a) => ({ ...a, pendingVariants: (a.pendingVariants ?? []).filter((k) => k !== kind) }));
      win?.webContents.send('toast', `Couldn't ${kind === 'reversed' ? 'reverse' : kind === 'stabilized' ? 'stabilise' : 'denoise'} ${asset.name}`);
    }
  });
}

/** On load: drop derived files that vanished (cache cleared) and remake what the timeline needs. */
function revalidate(p: Project) {
  for (const a of p.assets) {
    const missing = (f?: string) => !!f && !fs.existsSync(f);
    const lost = { filmstrip: missing(a.filmstripPath), waveform: missing(a.waveformPath), proxy: missing(a.proxyPath) };
    if (lost.filmstrip) delete a.filmstripPath;
    if (lost.waveform) delete a.waveformPath;
    if (lost.proxy) delete a.proxyPath;
    for (const k of Object.keys(a.variants ?? {}) as VariantKind[]) if (missing(a.variants![k])) delete a.variants![k];
    a.pendingVariants = [];
    assets.set(a.id, { projectId: p.id, asset: a });
    allowAsset(a);
    if (a.status !== 'offline' && fs.existsSync(a.path) && (lost.filmstrip || lost.waveform || lost.proxy)) processAsset(p.id, a, lost);
  }
  for (const t of p.tracks)
    for (const c of t.clips) {
      const a = p.assets.find((x) => x.id === c.assetId);
      if (!a || !fs.existsSync(a.path)) continue;
      if (c.reversed && !a.variants?.reversed) requestVariant(p.id, a, 'reversed');
      if (c.stabilize && !a.variants?.stabilized) requestVariant(p.id, a, 'stabilized');
      if (c.denoise && !a.variants?.denoised) requestVariant(p.id, a, 'denoised');
    }
}

function dirSize(dir: string): number {
  if (!fs.existsSync(dir)) return 0;
  let n = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    n += e.isDirectory() ? dirSize(f) : fs.statSync(f).size;
  }
  return n;
}

function handle<T extends unknown[], R>(channel: string, fn: (...args: T) => R | Promise<R>) {
  ipcMain.handle(channel, (_e, ...args) => fn(...(args as T)));
}

function registerIpc() {
  handle('projects:list', () => store.list());
  handle('projects:create', (o: { name: string; width: number; height: number; fps: number }) => store.create(o));
  handle('projects:load', (id: string) => {
    const p = store.load(id);
    revalidate(p);
    return p;
  });
  handle('projects:save', (p: Project) => store.save(p));
  handle('projects:delete', (id: string) => store.delete(id));
  handle('projects:rename', (id: string, name: string) => store.rename(id, name));
  handle('projects:versions', (id: string) => store.versions(id));
  handle('projects:restore', (id: string, file: string) => {
    const p = store.restore(id, file);
    revalidate(p);
    return p;
  });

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
    const a: MediaAsset = { ...asset, ...meta, id: asset.id, status: 'processing', proxyPath: undefined, variants: {}, pendingVariants: [] };
    allowAsset(a);
    processAsset(projectId, a);
    return a;
  });
  handle('media:variant', (projectId: string, asset: MediaAsset, kind: VariantKind) => requestVariant(projectId, asset, kind));
  handle('media:freeze', async (projectId: string, asset: MediaAsset, sourceMs: number, reversed: boolean) => {
    const live = assets.get(asset.id)?.asset ?? asset;
    const rev = reversed && live.variants?.reversed;
    const file = rev ? live.variants!.reversed! : live.path;
    const ms = rev ? Math.max(0, live.durationMs - sourceMs) : sourceMs;
    const out = path.join(store.cache(projectId), 'freeze', `${uid('frz')}.png`);
    await grabFrame(file, Math.min(ms, Math.max(0, live.durationMs - 40)), out);
    const meta = await probe(out);
    const a: MediaAsset = { ...meta, name: `Freeze · ${asset.name}`, id: uid('ast'), status: 'processing' };
    allowAsset(a);
    processAsset(projectId, a);
    return a;
  });
  handle('lut:pick', async (projectId: string): Promise<Lut | null> => {
    const r = await dialog.showOpenDialog(win!, { properties: ['openFile'], filters: [{ name: '3D LUT', extensions: ['cube'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    const src = r.filePaths[0];
    parseCube(fs.readFileSync(src, 'utf8')); // throws a readable error on a bad file
    const id = uid('lut');
    const dest = path.join(store.cache(projectId), 'luts', `${id}.cube`);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
    return { id, name: path.basename(src, path.extname(src)), path: dest };
  });

  handle('export:pick', async (name: string) => {
    const r = await dialog.showSaveDialog(win!, {
      defaultPath: path.join(app.getPath('videos'), `${name.replace(/[\\/:*?"<>|]/g, '_') || 'video'}.mp4`),
      filters: [{ name: 'MP4 video', extensions: ['mp4'] }],
    });
    return r.canceled ? null : r.filePath;
  });
  handle('export:begin', (a: { project: Project; outPath: string; settings: ExportSettings }) =>
    exporter.begin({ ...a, workDir: path.join(store.cache(a.project.id), 'export') }),
  );
  handle('export:frame', (id: string, n: number) => exporter.frame(id, n));
  handle('export:write', (id: string, rgba: Uint8Array) => exporter.write(id, rgba));
  handle('export:finish', (id: string) => exporter.finish(id));
  handle('export:cancel', (id: string) => exporter.cancel(id));
  handle('export:encoders', () => detectEncoders());

  handle('settings:get', () => getSettings());
  handle('settings:set', (s: Settings) => fs.writeFileSync(SETTINGS_FILE, JSON.stringify({ ...getSettings(), ...s }, null, 1)));
  handle('cache:info', () => ({ bytes: fs.readdirSync(DATA).reduce((n, id) => n + dirSize(path.join(DATA, id, 'cache')), 0), dir: DATA }));
  handle('cache:clear', () => {
    // proxies, variants and export leftovers are rebuilt on demand; filmstrips/waveforms/LUTs/freeze stills are kept
    for (const id of fs.readdirSync(DATA)) {
      const c = path.join(DATA, id, 'cache');
      if (!fs.existsSync(c)) continue;
      for (const e of fs.readdirSync(c)) if (/\.proxy\./.test(e)) fs.rmSync(path.join(c, e), { force: true });
      fs.rmSync(path.join(c, 'variants'), { recursive: true, force: true });
      fs.rmSync(path.join(c, 'export'), { recursive: true, force: true });
    }
  });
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

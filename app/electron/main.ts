import { AAC, detectAac } from './encoders';
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, protocol, shell } from 'electron';
import { trackObject } from './tracking';
import { detectScenes } from './scenes';
import * as tr from './translate';
import { MODEL_FILES, type TranslateTarget } from '../shared/translate';
import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { parseCube } from '../shared/looks';
import { uid } from '../shared/timeline';
import { ExportSettings, Lut, MediaAsset, Project, Settings, VariantKind } from '../shared/types';
import { detectEncoders, Exporter } from './exporter';
import { audioCodecOf, grabFrame, importOne, makeFilmstrip, makeProxy, makeVariant, makeWaveform, needsProxy, probe, Queue } from './media';
import { ProjectStore } from './projects';
import * as asr from './asr';
import * as tts from './tts';
import * as piper from './piper';
import * as yt from './youtube';
import { MatteJobs } from './matte';
import { TrackJobs } from './tracks';
import { makePlate } from './plate';
import { downloadInpaintModel, hasNativeInpaint, InpaintJobs, inpaintStatus, researchModelsAllowed } from './inpaint';
import type { EraseArea } from '../shared/erase';
import { PACKAGE_EXT, packProject, unpackProject } from './pack';
import { decodeMatrix } from './media';
import { FFMPEG, run } from './ffmpeg';
import { BUILT_IN_TEMPLATES, projectToTemplate } from '../shared/templates';
import type { TemplateInfo } from '../shared/types';

protocol.registerSchemesAsPrivileged([
  { scheme: 'media', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } },
  // the app itself is served from app://bundle (not file://), so fetch and WebAssembly work in production
  { scheme: 'app', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } },
]);

const DATA = process.env.KEEPFRAME_DATA || path.join(app.getPath('userData'), 'projects');
const SETTINGS_FILE = path.join(path.dirname(DATA), 'settings.json');
const store = new ProjectStore(DATA);
const queue = new Queue(2); // light jobs: filmstrips, waveforms, proxies
const heavy = new Queue(1); // variants: reverse, stabilise, denoise
let win: BrowserWindow | null = null;
const exporter = new Exporter();
const mattes = new MatteJobs();
const tracks = new TrackJobs();
const inpaints = new InpaintJobs();
const TEMPLATES_DIR = path.join(path.dirname(DATA), 'templates');
const DIST = path.join(__dirname, '..', '..', 'dist');
const RESOURCES = [path.join((process as NodeJS.Process & { resourcesPath?: string }).resourcesPath ?? '', 'models'), path.join(__dirname, '..', '..', 'resources', 'models')];
const progress = (channel: string, p: number, info?: string) => win?.webContents.send('progress', channel, p, info);

function serveApp(req: Request): Response {
  const url = new URL(req.url);
  const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
  const file = path.resolve(DIST, rel);
  if (!file.startsWith(path.resolve(DIST) + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return new Response('not found', { status: 404 });
  const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.woff': 'font/woff', '.woff2': 'font/woff2', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
  return new Response(Readable.toWeb(fs.createReadStream(file)) as ReadableStream, { headers: { 'Content-Type': types[path.extname(file)] ?? 'application/octet-stream' } });
}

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
// downloaded AI models (eraser, translation): the renderer's WebAssembly runners read them from here
const MODELS = process.env.KEEPFRAME_MODELS || path.join(app.getPath('userData'), 'models');
const isAllowed = (file: string) => {
  const abs = path.resolve(file);
  return allowed.has(abs) || abs.startsWith(path.resolve(DATA) + path.sep) || abs.startsWith(path.resolve(MODELS) + path.sep);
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
    const lost = {
      filmstrip: missing(a.filmstripPath) || (a.hasVideo && !a.filmstripPath),
      waveform: missing(a.waveformPath) || (a.hasAudio && !a.waveformPath),
      proxy: missing(a.proxyPath),
    };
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
  handle('projects:package', async (id: string) => {
    const p = store.load(id);
    const r = await dialog.showSaveDialog(win!, {
      defaultPath: path.join(app.getPath('documents'), `${p.name.replace(/[\\/:*?"<>|]/g, '_')}.${PACKAGE_EXT}`),
      filters: [{ name: 'Project package', extensions: [PACKAGE_EXT] }],
    });
    if (r.canceled || !r.filePath) return null;
    await packProject(p, r.filePath, (x) => progress('package', x));
    return r.filePath;
  });
  handle('projects:unpack', async () => {
    const r = await dialog.showOpenDialog(win!, { properties: ['openFile'], filters: [{ name: 'Project package', extensions: [PACKAGE_EXT] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    const p = await unpackProject(r.filePaths[0], DATA, (x) => progress('package', x));
    store.save(p);
    return p.id;
  });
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
    const a: MediaAsset = { ...meta, generated: 'freeze', name: `Freeze · ${asset.name}`, id: uid('ast'), status: 'processing' };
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

  handle('export:pick', async (name: string, ext: string = 'mp4') => {
    const label = ext === 'gif' ? 'GIF animation' : ext === 'm4a' ? 'Audio (AAC)' : ext === 'mov' ? 'Master file (QuickTime)' : 'MP4 video';
    const r = await dialog.showSaveDialog(win!, {
      defaultPath: path.join(app.getPath(ext === 'm4a' ? 'music' : 'videos'), `${name.replace(/[\\/:*?"<>|]/g, '_') || 'video'}.${ext}`),
      filters: [{ name: label, extensions: [ext] }],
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

  // ---------- phase 3 ----------
  handle('captions:engines', () => asr.engines());
  handle('captions:download', (id: string) => asr.downloadModel(id, (p) => progress('model', p, id)));
  handle('captions:transcribe', (a: { project: Project; engine: string; language: string; includeMusic: boolean; translate?: boolean }) => asr.transcribe(a, (p) => progress('captions', p)));
  handle('captions:cancel', () => asr.cancel());
  handle('captions:pickSrt', async () => {
    const r = await dialog.showOpenDialog(win!, { properties: ['openFile'], filters: [{ name: 'Subtitles', extensions: ['srt'] }] });
    return r.canceled || !r.filePaths[0] ? null : fs.readFileSync(r.filePaths[0], 'utf8');
  });
  handle('file:saveText', async (name: string, ext: string, text: string) => {
    const r = await dialog.showSaveDialog(win!, { defaultPath: path.join(app.getPath('documents'), `${name.replace(/[\\/:*?"<>|]/g, '_')}.${ext}`), filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, text);
    return r.filePath;
  });

  // the computer's voices, then the natural (Piper) voices that are downloaded
  handle('tts:voices', async () => {
    const sys = await tts.voices().catch(() => []);
    const nat = piper.piperStatus().voices.filter((v) => v.ready).map((v) => ({ id: `piper:${v.id}`, name: `✦ ${v.name}`, lang: v.lang }));
    return [...nat, ...sys];
  });
  handle('piper:status', () => piper.piperStatus());
  handle('piper:download', (id: string) => piper.downloadPiperVoice(id, (p) => progress('piper', p, id)));
  handle('piper:cancel', () => piper.cancelPiper());
  handle('piper:remove', (id: string) => piper.removePiperVoice(id));
  // a voice-over recorded in the app: kept with the project (not the cache), as AAC
  handle('rec:save', async (projectId: string, bytes: Uint8Array, name: string) => {
    const dir = path.join(DATA, projectId, 'recordings');
    fs.mkdirSync(dir, { recursive: true });
    const id = uid('rec');
    const raw = path.join(dir, `${id}.webm`);
    const out = path.join(dir, `${id}.m4a`);
    fs.writeFileSync(raw, Buffer.from(bytes));
    const r = await run(FFMPEG(), ['-hide_banner', '-loglevel', 'error', '-y', '-i', raw, '-vn', '-c:a', AAC(), '-b:a', '192k', '-ar', '48000', out]);
    fs.rmSync(raw, { force: true });
    if (r.code !== 0) throw new Error(`Couldn't save the recording: ${r.stderr.trim().split('\n').pop()}`);
    const meta = await probe(out);
    const asset: MediaAsset = { ...meta, generated: 'voice', name, id: uid('ast'), status: 'processing' };
    allowAsset(asset);
    processAsset(projectId, asset);
    return asset;
  });
  handle('tts:speak', async (a: { projectId: string; text: string; voice: string; rate: number }) => {
    const out = path.join(store.cache(a.projectId), 'tts', `${uid('tts')}.wav`);
    if (a.voice.startsWith('piper:')) await piper.piperSpeak(a.voice.slice(6), a.text, a.rate, out);
    else await tts.speak(a.text, a.voice, a.rate, out);
    const meta = await probe(out);
    const words = a.text.trim().split(/\s+/).slice(0, 4).join(' ');
    const asset: MediaAsset = { ...meta, generated: 'voice', synthetic: true, name: `Voice · ${words}${a.text.trim().split(/\s+/).length > 4 ? '…' : ''}`, id: uid('ast'), status: 'processing' };
    allowAsset(asset);
    processAsset(a.projectId, asset);
    return asset;
  });

  // open-source licences and credits, shown in Settings → Licences and credits
  handle('app:openNotices', async () => {
    const rp = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath ?? '';
    for (const f of [path.join(rp, 'LICENSES', 'THIRD_PARTY_NOTICES.md'), path.join(__dirname, '..', '..', 'resources', 'LICENSES', 'THIRD_PARTY_NOTICES.md')]) if (fs.existsSync(f)) return shell.openPath(f);
    return 'not found';
  });
  handle('app:licences', () => {
    const rp = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath ?? '';
    for (const f of [path.join(rp, 'LICENSES', 'THIRD-PARTY.md'), path.join(__dirname, '..', '..', 'resources', 'LICENSES', 'THIRD-PARTY.md')]) if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8');
    return '';
  });
  handle('seg:model', () => {
    for (const dir of RESOURCES) {
      const f = path.join(dir, 'selfie_segmenter.tflite');
      if (fs.existsSync(f)) return new Uint8Array(fs.readFileSync(f));
    }
    throw new Error('The background removal model is missing from this build');
  });
  handle('matte:begin', async (projectId: string, asset: MediaAsset) => {
    const live = assets.get(asset.id)?.asset ?? asset;
    const r = await mattes.begin(live, path.join(store.cache(projectId), 'variants'));
    mergeAsset(projectId, asset.id, (a) => ({ ...a, pendingVariants: [...new Set([...(a.pendingVariants ?? []), 'matte' as VariantKind])] }));
    return r;
  });
  handle('matte:frame', (id: string, n: number) => mattes.frame(id, n));
  handle('matte:write', (id: string, gray: Uint8Array) => mattes.write(id, gray));
  handle('matte:finish', async (id: string, projectId: string, assetId: string) => {
    try {
      const file = await mattes.finish(id);
      mergeAsset(projectId, assetId, (a) => ({ ...a, variants: { ...(a.variants ?? {}), matte: file }, pendingVariants: (a.pendingVariants ?? []).filter((k) => k !== 'matte') }));
    } catch (e) {
      mergeAsset(projectId, assetId, (a) => ({ ...a, pendingVariants: (a.pendingVariants ?? []).filter((k) => k !== 'matte') }));
      throw e;
    }
    return assets.get(assetId)!.asset;
  });
  handle('matte:cancel', (id: string, projectId: string, assetId: string) => {
    mattes.cancel(id);
    mergeAsset(projectId, assetId, (a) => ({ ...a, pendingVariants: (a.pendingVariants ?? []).filter((k) => k !== 'matte') }));
  });
  // face retouch / body shape: landmark tracks
  handle('vision:model', (name: 'face' | 'pose') => {
    const file = name === 'face' ? 'face_landmarker.task' : 'pose_landmarker_lite.task';
    for (const dir of RESOURCES) {
      const f = path.join(dir, file);
      if (fs.existsSync(f)) return new Uint8Array(fs.readFileSync(f));
    }
    throw new Error(`The ${name === 'face' ? 'face' : 'body'} tracking model is missing from this build`);
  });
  handle('track:begin', (asset: MediaAsset) => tracks.begin(assets.get(asset.id)?.asset ?? asset));
  handle('track:frame', (id: string, n: number) => tracks.frame(id, n));
  handle('track:save', (id: string, projectId: string, assetId: string, kind: 'face' | 'pose', json: string) => {
    const file = tracks.save(id, path.join(store.cache(projectId), 'variants'), assetId, kind, json);
    mergeAsset(projectId, assetId, (a) => ({ ...a, variants: { ...(a.variants ?? {}), [kind]: file } }));
    return assets.get(assetId)!.asset;
  });
  handle('track:cancel', (id: string) => tracks.cancel(id));
  // AI eraser: model file and processing jobs
  handle('inpaint:status', () => inpaintStatus());
  // share helper: what the exported file is (length, size, shape), and copying text for pasting
  handle('export:info', async (file: string) => {
    const m = await probe(file);
    return { durationMs: m.durationMs, width: m.width, height: m.height, sizeBytes: m.sizeBytes };
  });
  handle('yt:status', () => yt.youtubeStatus());
  handle('yt:connect', () => yt.youtubeConnect());
  handle('yt:disconnect', () => yt.youtubeDisconnect());
  handle('yt:cancel', () => yt.youtubeCancel());
  handle('yt:upload', (u: yt.YoutubeUpload) => yt.youtubeUpload(u, (p) => progress('youtube', p)));
  handle('clip:write', (text: string) => clipboard.writeText(String(text).slice(0, 100_000)));
  handle('app:policy', () => ({ aiEraser: researchModelsAllowed() }));
  handle('inpaint:download', () => downloadInpaintModel((p) => progress('inpaint-model', p)));
  handle('inpaint:begin', (projectId: string, asset: MediaAsset, key: string) => inpaints.begin(assets.get(asset.id)?.asset ?? asset, path.join(store.cache(projectId), 'variants'), key));
  handle('inpaint:frame', (id: string, n: number) => inpaints.frame(id, n));
  handle('inpaint:write', (id: string, rgba: Uint8Array) => inpaints.write(id, rgba));
  handle('inpaint:finish', (id: string) => inpaints.finish(id));
  handle('inpaint:cancel', (id: string) => inpaints.cancel(id));
  let nativeCancel = false;
  handle('inpaint:native', () => hasNativeInpaint());
  handle('inpaint:runNative', (projectId: string, asset: MediaAsset, areas: EraseArea[]) => {
    nativeCancel = false;
    return inpaints.runNative(assets.get(asset.id)?.asset ?? asset, path.join(store.cache(projectId), 'variants'), areas, (p) => progress('inpaint', p), () => nativeCancel);
  });
  handle('inpaint:cancelNative', () => { nativeCancel = true; });
  handle('media:scenes', (a: MediaAsset) => detectScenes(a));
  handle('media:track', (a: MediaAsset, fromMs: number, toMs: number, start: { x: number; y: number }, box: { w: number; h: number }) => trackObject(a, fromMs, toMs, start, box));
  handle('translate:status', () => tr.translateStatus().map(({ code, ready }) => ({ code, ready })));
  handle('translate:download', (code: TranslateTarget) => tr.downloadTranslateModel(code, (p) => progress('translate', p, code)));
  handle('translate:native', (code: TranslateTarget, texts: string[]) => tr.translateNative(code, texts, (p) => progress('translate', p, code)));
  handle('translate:cancel', () => tr.cancelTranslate());
  handle('translate:files', (code: TranslateTarget) => ({ dir: tr.translateStatus().find((x) => x.code === code)!.dir, files: [...MODEL_FILES] }));
  // magic eraser: the clip's empty-scene picture
  handle('plate:make', async (projectId: string, asset: MediaAsset) => {
    const live = assets.get(asset.id)?.asset ?? asset;
    const file = await makePlate(live, path.join(store.cache(projectId), 'variants'), (p) => progress('plate', p));
    mergeAsset(projectId, asset.id, (a) => ({ ...a, variants: { ...(a.variants ?? {}), plate: file } }));
    return assets.get(asset.id)!.asset;
  });
  handle('frames:sample', async (asset: MediaAsset, times: number[], width: number) => {
    const w = Math.max(2, Math.round(width / 2) * 2);
    const h = Math.max(2, Math.round((w * asset.height) / asset.width / 2) * 2);
    const out = [];
    for (const t of times) {
      const r = await run(FFMPEG(), ['-hide_banner', '-loglevel', 'error', '-ss', (t / 1000).toFixed(3), '-i', asset.path, '-frames:v', '1', '-vf', `scale=${w}:${h}:in_color_matrix=${decodeMatrix(asset)},format=rgba`, '-f', 'rawvideo', 'pipe:1']);
      if (r.code === 0 && r.stdout.length >= w * h * 4) out.push({ w, h, data: new Uint8Array(r.stdout.subarray(0, w * h * 4)) });
    }
    return out;
  });

  handle('templates:list', (): TemplateInfo[] => {
    const user: TemplateInfo[] = [];
    if (fs.existsSync(TEMPLATES_DIR))
      for (const f of fs.readdirSync(TEMPLATES_DIR).filter((x) => x.endsWith('.json')))
        try {
          user.push(JSON.parse(fs.readFileSync(path.join(TEMPLATES_DIR, f), 'utf8')));
        } catch {
          /* skip broken files */
        }
    for (const t of user) for (const a of t.project.assets) allowAsset(a);
    return [...user, ...BUILT_IN_TEMPLATES];
  });
  handle('templates:save', (p: Project, name: string) => {
    const t = projectToTemplate(p, name.trim() || p.name);
    fs.mkdirSync(TEMPLATES_DIR, { recursive: true });
    // the template keeps its own copy of every file it still uses (stickers, music, voice-overs)
    const own = path.join(TEMPLATES_DIR, t.id);
    fs.mkdirSync(own, { recursive: true });
    t.project.assets = t.project.assets.map((a) => {
      if (!fs.existsSync(a.path)) return a;
      const dest = path.join(own, `${a.id}${path.extname(a.path)}`);
      fs.copyFileSync(a.path, dest);
      return { ...a, path: dest, proxyPath: undefined, filmstripPath: undefined, waveformPath: undefined, variants: {}, pendingVariants: [] };
    });
    fs.writeFileSync(path.join(TEMPLATES_DIR, `${t.id}.json`), JSON.stringify(t));
    for (const a of t.project.assets) allowAsset(a);
  });
  handle('templates:delete', (id: string) => {
    if (/^[\w-]+$/.test(id)) {
      fs.rmSync(path.join(TEMPLATES_DIR, `${id}.json`), { force: true });
      fs.rmSync(path.join(TEMPLATES_DIR, id), { recursive: true, force: true });
    }
  });
  handle('image:save', async (projectId: string, name: string, png: Uint8Array) => {
    const out = path.join(store.cache(projectId), 'images', `${uid('img')}.png`);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, png);
    const meta = await probe(out);
    const asset: MediaAsset = { ...meta, generated: 'sticker', name, id: uid('ast'), status: 'processing' };
    allowAsset(asset);
    processAsset(projectId, asset);
    return asset;
  });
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
  void detectAac(); // the system's AAC encoder where it works (its patent licence is the OS vendor's)
  protocol.handle('media', serveMedia);
  protocol.handle('app', serveApp);
  registerIpc();
  Menu.setApplicationMenu(process.platform === 'darwin' ? macMenu() : null);
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 680,
    backgroundColor: '#0e0f12',
    title: 'Keepframe',
    icon: path.join(__dirname, '..', '..', 'resources', 'brand', 'icon-512.png'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.once('ready-to-show', () => win?.show());
  // links (licences, sources) open in the user's browser; only https, never inside the app
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\/[^\s]+$/.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('http://localhost:5173') && !url.startsWith('app://bundle/')) e.preventDefault();
  });
  if (process.env.VITE_DEV) win.loadURL('http://localhost:5173');
  else win.loadURL('app://bundle/index.html');
});

app.on('window-all-closed', () => app.quit());

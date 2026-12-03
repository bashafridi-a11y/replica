import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { Api, MediaAsset } from '../shared/types';

const inv = (ch: string, ...a: unknown[]) => ipcRenderer.invoke(ch, ...a);

const api: Api = {
  listProjects: () => inv('projects:list'),
  createProject: (o) => inv('projects:create', o),
  loadProject: (id) => inv('projects:load', id),
  saveProject: (p) => inv('projects:save', p),
  deleteProject: (id) => inv('projects:delete', id),
  renameProject: (id, name) => inv('projects:rename', id, name),
  listVersions: (id) => inv('projects:versions', id),
  restoreVersion: (id, file) => inv('projects:restore', id, file),
  packageProject: (id) => inv('projects:package', id),
  openPackage: () => inv('projects:unpack'),
  pickMedia: () => inv('media:pick'),
  importMedia: (projectId, paths) => inv('media:import', projectId, paths),
  relinkMedia: (projectId, asset, path) => inv('media:relink', projectId, asset, path),
  checkMedia: (p) => inv('media:check', p),
  pickRelink: () => inv('media:pickRelink'),
  requestVariant: (projectId, asset, kind) => inv('media:variant', projectId, asset, kind),
  freezeFrame: (projectId, asset, ms, reversed) => inv('media:freeze', projectId, asset, ms, reversed),
  pickLut: (projectId) => inv('lut:pick', projectId),
  pickExport: (name, ext) => inv('export:pick', name, ext),
  exportBegin: (a) => inv('export:begin', a),
  exportFrame: (id, n) => inv('export:frame', id, n),
  exportWrite: (id, rgba) => inv('export:write', id, rgba),
  exportFinish: (id) => inv('export:finish', id),
  exportCancel: (id) => inv('export:cancel', id),
  encoders: () => inv('export:encoders'),
  getSettings: () => inv('settings:get'),
  setSettings: (s) => inv('settings:set', s),
  cacheInfo: () => inv('cache:info'),
  clearCache: () => inv('cache:clear'),
  captionEngines: () => inv('captions:engines'),
  downloadModel: (id) => inv('captions:download', id),
  transcribe: (a) => inv('captions:transcribe', a),
  cancelTranscribe: () => inv('captions:cancel'),
  pickSrt: () => inv('captions:pickSrt'),
  saveText: (name, ext, text) => inv('file:saveText', name, ext, text),
  ttsVoices: () => inv('tts:voices'),
  ttsSpeak: (a) => inv('tts:speak', a),
  piperStatus: () => inv('piper:status'),
  licences: () => inv('app:licences'),
  openNotices: () => inv('app:openNotices'),
  policy: () => inv('app:policy'),
  exportInfo: (file) => inv('export:info', file),
  copyText: (text) => inv('clip:write', text),
  youtubeStatus: () => inv('yt:status'),
  youtubeConnect: () => inv('yt:connect'),
  youtubeDisconnect: () => inv('yt:disconnect'),
  youtubeCancel: () => inv('yt:cancel'),
  youtubeUpload: (u) => inv('yt:upload', u),
  piperDownload: (id) => inv('piper:download', id),
  piperCancel: () => inv('piper:cancel'),
  piperRemove: (id) => inv('piper:remove', id),
  segmenterModel: () => inv('seg:model'),
  visionModel: (name) => inv('vision:model', name),
  trackBegin: (asset) => inv('track:begin', asset),
  trackFrame: (id, n) => inv('track:frame', id, n),
  trackSave: (id, projectId, assetId, kind, json) => inv('track:save', id, projectId, assetId, kind, json),
  trackCancel: (id) => inv('track:cancel', id),
  makePlate: (projectId, asset) => inv('plate:make', projectId, asset),
  inpaintStatus: () => inv('inpaint:status'),
  inpaintDownload: () => inv('inpaint:download'),
  inpaintBegin: (projectId, asset, key) => inv('inpaint:begin', projectId, asset, key),
  inpaintFrame: (id, n) => inv('inpaint:frame', id, n),
  inpaintWrite: (id, rgba) => inv('inpaint:write', id, rgba),
  inpaintFinish: (id) => inv('inpaint:finish', id),
  inpaintCancel: (id) => inv('inpaint:cancel', id),
  inpaintNative: () => inv('inpaint:native'),
  inpaintRunNative: (projectId, asset, areas) => inv('inpaint:runNative', projectId, asset, areas),
  inpaintCancelNative: () => inv('inpaint:cancelNative'),
  translateStatus: () => inv('translate:status'),
  translateDownload: (code) => inv('translate:download', code),
  translateNative: (code, texts) => inv('translate:native', code, texts),
  translateCancel: () => inv('translate:cancel'),
  translateModelFiles: (code) => inv('translate:files', code),
  detectScenes: (asset) => inv('media:scenes', asset),
  trackObject: (asset, fromMs, toMs, start, box) => inv('media:track', asset, fromMs, toMs, start, box),
  saveRecording: (projectId, bytes, name) => inv('rec:save', projectId, bytes, name),
  matteBegin: (projectId, asset) => inv('matte:begin', projectId, asset),
  matteFrame: (id, n) => inv('matte:frame', id, n),
  matteWrite: (id, gray) => inv('matte:write', id, gray),
  matteFinish: (id, projectId, assetId) => inv('matte:finish', id, projectId, assetId),
  matteCancel: (id, projectId, assetId) => inv('matte:cancel', id, projectId, assetId),
  sampleFrames: (asset, times, width) => inv('frames:sample', asset, times, width),
  listTemplates: () => inv('templates:list'),
  saveTemplate: (p, name) => inv('templates:save', p, name),
  deleteTemplate: (id) => inv('templates:delete', id),
  saveImage: (projectId, name, png) => inv('image:save', projectId, name, png),
  onProgress: (cb) => {
    const h = (_e: unknown, ch: string, p: number, info?: string) => cb(ch, p, info);
    ipcRenderer.on('progress', h);
    return () => ipcRenderer.removeListener('progress', h);
  },
  reveal: (p) => inv('shell:reveal', p),
  pathForFile: (f) => webUtils.getPathForFile(f),
  onMediaUpdated: (cb) => {
    const h = (_e: unknown, projectId: string, a: MediaAsset) => cb(projectId, a);
    ipcRenderer.on('media:updated', h);
    return () => ipcRenderer.removeListener('media:updated', h);
  },
};

contextBridge.exposeInMainWorld('api', api);
contextBridge.exposeInMainWorld('platform', process.platform);
contextBridge.exposeInMainWorld('onMenu', (cb: (cmd: string) => void) => {
  const h = (_e: unknown, cmd: string) => cb(cmd);
  ipcRenderer.on('menu', h);
  return () => ipcRenderer.removeListener('menu', h);
});
contextBridge.exposeInMainWorld('onToast', (cb: (msg: string) => void) => {
  const h = (_e: unknown, msg: string) => cb(msg);
  ipcRenderer.on('toast', h);
  return () => ipcRenderer.removeListener('toast', h);
});

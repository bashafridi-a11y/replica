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
  pickMedia: () => inv('media:pick'),
  importMedia: (projectId, paths) => inv('media:import', projectId, paths),
  relinkMedia: (projectId, asset, path) => inv('media:relink', projectId, asset, path),
  checkMedia: (p) => inv('media:check', p),
  pickRelink: () => inv('media:pickRelink'),
  requestVariant: (projectId, asset, kind) => inv('media:variant', projectId, asset, kind),
  freezeFrame: (projectId, asset, ms, reversed) => inv('media:freeze', projectId, asset, ms, reversed),
  pickLut: (projectId) => inv('lut:pick', projectId),
  pickExport: (name) => inv('export:pick', name),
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

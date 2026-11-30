import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { Api, ExportProgress, MediaAsset } from '../shared/types';

const api: Api = {
  listProjects: () => ipcRenderer.invoke('projects:list'),
  createProject: (o) => ipcRenderer.invoke('projects:create', o),
  loadProject: (id) => ipcRenderer.invoke('projects:load', id),
  saveProject: (p) => ipcRenderer.invoke('projects:save', p),
  deleteProject: (id) => ipcRenderer.invoke('projects:delete', id),
  renameProject: (id, name) => ipcRenderer.invoke('projects:rename', id, name),
  pickMedia: () => ipcRenderer.invoke('media:pick'),
  importMedia: (projectId, paths) => ipcRenderer.invoke('media:import', projectId, paths),
  relinkMedia: (projectId, asset, path) => ipcRenderer.invoke('media:relink', projectId, asset, path),
  checkMedia: (p) => ipcRenderer.invoke('media:check', p),
  pickRelink: () => ipcRenderer.invoke('media:pickRelink'),
  pickExport: (name) => ipcRenderer.invoke('export:pick', name),
  startExport: (a) => ipcRenderer.invoke('export:start', a),
  cancelExport: (id) => ipcRenderer.invoke('export:cancel', id),
  reveal: (p) => ipcRenderer.invoke('shell:reveal', p),
  pathForFile: (f) => webUtils.getPathForFile(f),
  onMediaUpdated: (cb) => {
    const h = (_e: unknown, projectId: string, a: MediaAsset) => cb(projectId, a);
    ipcRenderer.on('media:updated', h);
    return () => ipcRenderer.removeListener('media:updated', h);
  },
  onExportProgress: (cb) => {
    const h = (_e: unknown, p: ExportProgress) => cb(p);
    ipcRenderer.on('export:progress', h);
    return () => ipcRenderer.removeListener('export:progress', h);
  },
};

contextBridge.exposeInMainWorld('api', api);
contextBridge.exposeInMainWorld('platform', process.platform);
contextBridge.exposeInMainWorld('onMenu', (cb: (cmd: string) => void) => {
  const h = (_e: unknown, cmd: string) => cb(cmd);
  ipcRenderer.on('menu', h);
  return () => ipcRenderer.removeListener('menu', h);
});

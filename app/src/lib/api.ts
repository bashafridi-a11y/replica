import type { Api, MediaAsset } from '../../shared/types';

declare global {
  interface Window {
    api: Api;
    platform: string;
    onMenu?: (cb: (cmd: string) => void) => () => void;
    onToast?: (cb: (msg: string) => void) => () => void;
  }
}

export const api = window.api;
export const isMac = window.platform === 'darwin';

export const mediaUrl = (file: string) => `media://local/${encodeURIComponent(file)}`;
/** What the preview plays: the proxy when there is one. */
export const previewSrc = (a: MediaAsset) => mediaUrl(a.proxyPath ?? a.path);

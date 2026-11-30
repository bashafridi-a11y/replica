// Importing from the photo library (videos and photos) and from Files (music).
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { createVideoPlayer } from 'expo-video';
import { Platform } from 'react-native';
import { uid } from '@core/timeline';
import type { MediaAsset } from '@core/types';
import { mediaDir } from './storage';

/** Keep a private copy so the clip survives the picker clearing its cache. */
function keep(uri: string, id: string, name: string): string {
  if (Platform.OS === 'web') return uri;
  const ext = (/\.[a-z0-9]{2,5}$/i.exec(name)?.[0] ?? '').toLowerCase();
  const dest = new File(mediaDir(), `${id}${ext}`);
  new File(uri).copySync(dest);
  return dest.uri;
}

/** Duration of an audio file, read by loading it into a player (no extra native module). */
function probeDuration(uri: string): Promise<number> {
  return new Promise((resolve) => {
    const player = createVideoPlayer(uri);
    const done = (ms: number) => {
      sub.remove();
      player.release();
      resolve(ms);
    };
    const sub = player.addListener('statusChange', ({ status }) => {
      if (status === 'readyToPlay') done(Math.round(player.duration * 1000));
      if (status === 'error') done(0);
    });
    setTimeout(() => done(Math.round((player.duration || 0) * 1000)), 8000);
  });
}

/** Web only: some files (WebM from many tools) report an infinite duration until the end is read. */
function webDuration(uri: string): Promise<number> {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    v.preload = 'metadata';
    const finish = () => resolve(Number.isFinite(v.duration) ? Math.round(v.duration * 1000) : 0);
    v.onloadedmetadata = () => {
      if (Number.isFinite(v.duration) && v.duration > 0) return finish();
      v.ondurationchange = () => Number.isFinite(v.duration) && finish();
      v.currentTime = 1e9;
    };
    v.onerror = () => resolve(0);
    setTimeout(finish, 8000);
    v.src = uri;
  });
}

export async function pickVisual(): Promise<MediaAsset[]> {
  const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['videos', 'images'], allowsMultipleSelection: true, quality: 1 });
  if (r.canceled) return [];
  const out = r.assets.map((a) => {
    const id = uid('ast');
    const name = a.fileName ?? (a.type === 'video' ? 'Video.mp4' : 'Photo.jpg');
    const video = a.type === 'video';
    return {
      id,
      kind: video ? 'video' : 'image',
      path: keep(a.uri, id, name),
      name,
      // the picker reports ms on phones and seconds on the web
      durationMs: video ? Math.round((a.duration ?? 0) * (Platform.OS === 'web' ? 1000 : 1)) : 0,
      width: a.width,
      height: a.height,
      fps: 30,
      hasAudio: video,
      hasVideo: true,
      codec: 'device',
      sizeBytes: a.fileSize ?? 0,
      status: 'ok',
    } satisfies MediaAsset;
  });
  for (const a of out) {
    if (a.kind !== 'video' || (Number.isFinite(a.durationMs) && a.durationMs > 0)) continue;
    a.durationMs = Platform.OS === 'web' ? await webDuration(a.path) : await probeDuration(a.path);
  }
  const bad = out.filter((a) => a.kind === 'video' && !(a.durationMs > 0));
  if (bad.length) throw new Error(`Can't read ${bad.map((a) => a.name).join(', ')}. Try another file.`);
  return out;
}

export async function pickMusic(): Promise<MediaAsset[]> {
  const r = await DocumentPicker.getDocumentAsync({ type: 'audio/*', multiple: true, copyToCacheDirectory: true });
  if (r.canceled) return [];
  const out: MediaAsset[] = [];
  for (const a of r.assets) {
    const id = uid('ast');
    const path = keep(a.uri, id, a.name);
    const durationMs = await probeDuration(path);
    if (!durationMs) continue;
    out.push({ id, kind: 'audio', path, name: a.name, durationMs, width: 0, height: 0, fps: 0, hasAudio: true, hasVideo: false, codec: 'device', sizeBytes: a.size ?? 0, status: 'ok' });
  }
  return out;
}

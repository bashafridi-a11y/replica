// Export on the phone: build the plan, rasterise text to PNGs (done by the caller, which owns the
// views), hand both to the native module, then save to Photos or share.
import { File, Paths } from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library/legacy';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import type { Project } from '@core/types';
import { KeepframeExport } from '../modules/keepframe-export';
import { buildPlan, type RenderPlan } from './plan';

export const canExport = () => Platform.OS !== 'web' && !!KeepframeExport;

export function planFor(p: Project, shortSide: number): RenderPlan {
  return buildPlan(p, shortSide);
}

export async function runExport(plan: RenderPlan, overlays: Record<string, string>, onProgress: (p: number) => void): Promise<string> {
  if (!KeepframeExport) throw new Error('Export needs the Keepframe app (not Expo Go or the web)');
  const out = new File(Paths.cache, `keepframe-${Date.now()}.mp4`);
  const sub = KeepframeExport.addListener('onProgress', (e) => onProgress(Math.max(0, Math.min(1, e.progress))));
  try {
    const uri = await KeepframeExport.exportVideo(JSON.stringify(plan), overlays, out.uri);
    const f = new File(uri);
    if (!f.exists || (f.size ?? 0) < 1000) throw new Error('The export came out empty. Try again, or a lower resolution.');
    return uri;
  } finally {
    sub.remove();
  }
}

export const cancelExport = () => KeepframeExport?.cancel();

export async function saveToPhotos(uri: string): Promise<void> {
  const perm = await MediaLibrary.requestPermissionsAsync(true);
  if (!perm.granted) throw new Error('Keepframe needs permission to add videos to Photos. You can turn it on in Settings, or use Share.');
  await MediaLibrary.saveToLibraryAsync(uri);
}

export async function share(uri: string): Promise<void> {
  await Sharing.shareAsync(uri, { mimeType: 'video/mp4', UTI: 'public.mpeg-4', dialogTitle: 'Share your video' });
}

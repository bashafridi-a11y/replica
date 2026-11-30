// JS side of the native exporter. Absent on the web and in Expo Go (needs a development or store build).
import { requireOptionalNativeModule } from 'expo-modules-core';

interface Native {
  exportVideo(planJson: string, overlays: Record<string, string>, outputPath: string): Promise<string>;
  cancel(): void;
  addListener(event: 'onProgress', cb: (e: { progress: number }) => void): { remove(): void };
}

export const KeepframeExport = requireOptionalNativeModule<Native>('KeepframeExport');

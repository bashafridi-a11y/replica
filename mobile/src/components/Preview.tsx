import { useState } from 'react';
import { Image, View } from 'react-native';
import { VideoView, type VideoPlayer } from 'expo-video';
import { placeMedia } from '@core/layout';
import { assetOf, clipEnd, mainTrack } from '@core/timeline';
import type { Project } from '@core/types';
import { useStore } from '../store';
import { TextOverlay } from './TextOverlay';

/** The canvas, fitted into the space it has: the main clip under the playhead, then text on top. */
export function Preview({ project, player }: { project: Project; player: VideoPlayer }) {
  const playhead = useStore((s) => s.playheadMs);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const cv = project.canvas;
  const k = box.w && box.h ? Math.min(box.w / cv.width, box.h / cv.height) : 0;
  const clip = mainTrack(project).clips.find((c) => playhead >= c.startMs && playhead < clipEnd(c));
  const asset = clip && assetOf(project, clip);
  const texts = project.tracks.filter((t) => t.kind === 'text' && !t.hidden).flatMap((t) => t.clips.filter((c) => playhead >= c.startMs && playhead < clipEnd(c)));

  let media = null;
  if (clip && asset && k) {
    const sw = asset.width || cv.width;
    const sh = asset.height || cv.height;
    const pl = placeMedia(cv, sw, sh, clip);
    const style = {
      position: 'absolute' as const,
      left: (pl.cx - pl.w / 2) * k,
      top: (pl.cy - pl.h / 2) * k,
      width: pl.w * k,
      height: pl.h * k,
      opacity: clip.opacity,
      transform: [{ rotate: `${pl.rotation}deg` }, { scaleX: pl.flipH ? -1 : 1 }, { scaleY: pl.flipV ? -1 : 1 }],
    };
    media =
      asset.kind === 'image' ? (
        <Image testID="preview-image" source={{ uri: asset.path }} style={style} resizeMode="contain" />
      ) : (
        <View style={style} pointerEvents="none">
          <VideoView testID="preview-video" player={player} style={{ flex: 1 }} contentFit="contain" nativeControls={false} />
        </View>
      );
  }

  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }} onLayout={(e) => setBox({ w: e.nativeEvent.layout.width - 24, h: e.nativeEvent.layout.height - 16 })}>
      {k > 0 && (
        <View testID="canvas" style={{ width: cv.width * k, height: cv.height * k, backgroundColor: cv.background, overflow: 'hidden' }}>
          {media}
          {texts.map((c) => <TextOverlay key={c.id} clip={c} canvas={cv} k={k} />)}
        </View>
      )}
    </View>
  );
}

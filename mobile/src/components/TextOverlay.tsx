// One text clip, drawn in canvas coordinates scaled by k. Used by the preview and, at output
// size, to rasterise text for the native exporters, so both show the same thing.
import { Text, View } from 'react-native';
import type { Canvas, Clip } from '@core/types';

export function TextOverlay({ clip, canvas, k }: { clip: Clip; canvas: Canvas; k: number }) {
  const t = clip.text;
  if (!t) return null;
  const tr = clip.transform;
  const fs = t.fontSize * tr.scale * k;
  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        width: canvas.width * k,
        height: canvas.height * k,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: clip.opacity,
        transform: [{ translateX: tr.x * k }, { translateY: tr.y * k }, { rotate: `${tr.rotation}deg` }],
      }}
    >
      <Text
        testID="text-overlay"
        style={{
          color: t.color,
          fontSize: fs,
          lineHeight: fs * 1.2,
          fontWeight: t.bold ? '800' : '400',
          fontStyle: t.italic ? 'italic' : 'normal',
          textAlign: t.align,
          maxWidth: canvas.width * k * 0.9,
          backgroundColor: t.background ?? 'transparent',
          paddingHorizontal: t.background ? fs * 0.25 : 0,
          borderRadius: t.background ? fs * 0.15 : 0,
          textShadowColor: t.shadow ? 'rgba(0,0,0,0.65)' : 'transparent',
          textShadowRadius: t.shadow ? fs * 0.08 : 0,
          textShadowOffset: { width: 0, height: t.shadow ? fs * 0.04 : 0 },
        }}
      >
        {t.content}
      </Text>
    </View>
  );
}

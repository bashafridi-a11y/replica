// Touch timeline: the playhead stays in the centre and the tracks scroll under it.
// Tap a clip to select it; drag the white handles of a selected clip to trim.
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { PanResponder, Pressable, ScrollView, Text, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { assetOf, projectDuration, trimClip } from '@core/timeline';
import type { Clip, Project, Track } from '@core/types';
import { useStore } from '../store';
import { C, R } from '../theme';

const ROW = 52;
const HANDLE = 18;

function Handle({ clip, edge, pps }: { clip: Clip; edge: 'start' | 'end'; pps: number }) {
  const startEdge = useRef(0);
  const responder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponderCapture: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        const s = useStore.getState();
        const c = s.project?.tracks.flatMap((t) => t.clips).find((x) => x.id === clip.id);
        startEdge.current = c ? (edge === 'start' ? c.startMs : c.startMs + c.durationMs) : 0;
        s.begin();
      },
      onPanResponderMove: (_, g) => {
        const ms = startEdge.current + (g.dx * 1000) / useStore.getState().pxPerSec;
        useStore.getState().live((p) => trimClip(p, clip.id, edge, ms));
      },
      onPanResponderRelease: () => useStore.getState().end(),
      onPanResponderTerminate: () => useStore.getState().end(),
    }),
  ).current;
  void pps;
  return (
    <View
      {...responder.panHandlers}
      testID={`trim-${edge}`}
      style={{ position: 'absolute', top: -2, bottom: -2, width: HANDLE, [edge === 'start' ? 'left' : 'right']: -HANDLE / 2, backgroundColor: '#fff', borderRadius: 4, alignItems: 'center', justifyContent: 'center', zIndex: 2 }}
    >
      <View style={{ width: 2, height: 16, backgroundColor: C.bg, borderRadius: 1 }} />
    </View>
  );
}

function ClipBlock({ p, track, clip, pps }: { p: Project; track: Track; clip: Clip; pps: number }) {
  const selected = useStore((s) => s.selection === clip.id);
  const a = assetOf(p, clip);
  const color = track.kind === 'text' ? C.clipText : track.kind === 'audio' ? C.clipAudio : C.clipVideo;
  const label = clip.kind === 'text' ? clip.text?.content || 'Text' : a?.name ?? '';
  const speed = clip.speed && clip.speed.rate !== 1 ? ` · ${clip.speed.rate}×` : '';
  return (
    <Pressable
      testID="clip"
      accessibilityRole="button"
      accessibilityLabel={`${track.kind === 'main' ? 'Clip' : track.kind === 'text' ? 'Text' : 'Music'}: ${label}`}
      onPress={() => useStore.getState().select(selected ? null : clip.id)}
      style={{
        position: 'absolute',
        left: (clip.startMs * pps) / 1000,
        width: Math.max(4, (clip.durationMs * pps) / 1000 - 2),
        top: 4,
        bottom: 4,
        backgroundColor: color,
        borderRadius: R.sm,
        borderWidth: 2,
        borderColor: selected ? '#fff' : 'transparent',
        paddingLeft: selected ? HANDLE / 2 + 6 : 8,
        paddingRight: 8,
        justifyContent: 'center',
      }}
    >
      <Text numberOfLines={1} style={{ color: C.text, fontSize: 12 }}>
        {label}
        {speed}
      </Text>
      {selected && !track.locked && (
        <>
          <Handle clip={clip} edge="start" pps={pps} />
          <Handle clip={clip} edge="end" pps={pps} />
        </>
      )}
    </Pressable>
  );
}

export function Timeline({ project }: { project: Project }) {
  const pps = useStore((s) => s.pxPerSec);
  const playhead = useStore((s) => s.playheadMs);
  const [w, setW] = useState(0);
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const dragging = useRef(false);
  const lastX = useRef(-1);
  const total = projectDuration(project);
  const contentW = (total * pps) / 1000;
  const rows = [
    ...project.tracks.filter((t) => t.kind === 'text'),
    ...project.tracks.filter((t) => t.kind === 'main'),
    ...project.tracks.filter((t) => t.kind === 'audio'),
  ];

  // follow the playhead unless the finger is on the timeline
  useEffect(() => {
    if (dragging.current) return;
    const x = Math.round((playhead * pps) / 1000);
    if (x === lastX.current) return;
    lastX.current = x;
    scroller.current?.scrollTo({ x, animated: false });
  }, [playhead, pps, w]);

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const x = e.nativeEvent.contentOffset.x;
    if (Math.abs(x - lastX.current) < 1) return; // our own scrollTo
    lastX.current = x;
    const s = useStore.getState();
    if (s.playing) s.setPlaying(false);
    s.setPlayhead((x * 1000) / pps);
  };

  const ticks: number[] = [];
  const step = pps >= 120 ? 1 : pps >= 40 ? 2 : pps >= 15 ? 5 : 10;
  for (let s = 0; s <= total / 1000 + step; s += step) ticks.push(s);

  return (
    <View style={{ height: 22 + rows.length * ROW + 16, backgroundColor: C.panel }} onLayout={(e) => setW(e.nativeEvent.layout.width)} testID="timeline">
      {w > 0 && (
        <ScrollView
          ref={scroller}
          horizontal
          showsHorizontalScrollIndicator={false}
          scrollEventThrottle={16}
          onScroll={onScroll}
          onScrollBeginDrag={() => (dragging.current = true)}
          onScrollEndDrag={() => (dragging.current = false)}
          onMomentumScrollEnd={() => (dragging.current = false)}
          testID="timeline-scroll"
        >
          <Pressable onPress={() => useStore.getState().select(null)} style={{ width: contentW + w, paddingHorizontal: w / 2 }}>
            <View style={{ height: 22, width: contentW }}>
              {ticks.map((s) => (
                <Text key={s} style={{ position: 'absolute', left: s * pps, color: C.faint, fontSize: 10, top: 4 }}>
                  {Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}
                </Text>
              ))}
            </View>
            {rows.map((t) => (
              <View key={t.id} testID={`track-${t.kind}`} style={{ height: ROW, width: Math.max(contentW, 1) }}>
                {t.clips.map((c) => <ClipBlock key={c.id} p={project} track={t} clip={c} pps={pps} />)}
              </View>
            ))}
          </Pressable>
        </ScrollView>
      )}
      <View pointerEvents="none" style={{ position: 'absolute', left: w / 2 - 1, top: 0, bottom: 0, width: 2, backgroundColor: C.playhead }} />
      {total === 0 && (
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 22, bottom: 0, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: C.dim }}>Tap “Add media” to begin</Text>
        </View>
      )}
    </View>
  );
}

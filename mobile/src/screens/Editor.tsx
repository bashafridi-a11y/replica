import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { addAssets, assetOf, baseClip, clipFromAsset, DEFAULT_TEXT_MS, defaultTextStyle, deleteClips, duplicateClips, findClip, mainTrack, placeClips, projectDuration, splitAt, trackDuration } from '@core/timeline';
import type { MediaAsset } from '@core/types';
import { CanvasSheet, ExportSheet, SpeedSheet, TextSheet, VolumeSheet } from '../components/Sheets';
import { Preview } from '../components/Preview';
import { Timeline } from '../components/Timeline';
import { Tool } from '../components/ui';
import { pickMusic, pickVisual } from '../media';
import { unsupportedOnMobile } from '../plan';
import { usePlayback } from '../playback';
import { saveProject } from '../storage';
import { useStore } from '../store';
import { C } from '../theme';

type SheetId = 'speed' | 'volume' | 'text' | 'canvas' | 'export' | null;
const fmt = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;

export function Editor() {
  const project = useStore((s) => s.project!);
  const selection = useStore((s) => s.selection);
  const playhead = useStore((s) => s.playheadMs);
  const playing = useStore((s) => s.playing);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const dirty = useStore((s) => s.dirty);
  const toast = useStore((s) => s.toast);
  const [sheet, setSheet] = useState<SheetId>(null);
  const player = usePlayback();
  const insets = useSafeAreaInsets();
  const saved = useRef(0);

  // autosave shortly after each change
  useEffect(() => {
    if (!dirty) return;
    const t = setTimeout(() => {
      const p = useStore.getState().project;
      if (p) void saveProject(p).then(() => (saved.current = dirty));
    }, 500);
    return () => clearTimeout(t);
  }, [dirty]);

  useEffect(() => {
    const missing = unsupportedOnMobile(project);
    if (missing.length) useStore.getState().say(`Made on desktop with ${missing.join(', ')}. Those show on the computer only.`);
  }, [project.id]);

  const s = useStore.getState;
  const sel = selection ? findClip(project, selection) : null;
  const selAsset = sel ? assetOf(project, sel.clip) : undefined;
  const isText = sel?.clip.kind === 'text';
  const hasSound = !!sel && !isText && (selAsset?.hasAudio ?? false);
  const isVideo = !!sel && selAsset?.kind === 'video';

  const back = async () => {
    s().setPlaying(false);
    await saveProject(project);
    s().close();
  };
  const addMedia = async () => {
    const assets: MediaAsset[] = await pickVisual();
    if (!assets.length) return;
    s().commit((p) => placeClips(addAssets(p, assets), assets.map(clipFromAsset), trackDuration(mainTrack(p)), mainTrack(p).id));
    s().say(`Added ${assets.length} ${assets.length === 1 ? 'clip' : 'clips'}`);
  };
  const addMusic = async () => {
    const assets = await pickMusic();
    if (!assets.length) return;
    s().commit((p) => placeClips(addAssets(p, assets), assets.map(clipFromAsset), s().playheadMs));
  };
  const addText = () => {
    const c = baseClip({ kind: 'text', durationMs: DEFAULT_TEXT_MS, text: defaultTextStyle() });
    s().commit((p) => placeClips(p, [c], s().playheadMs), c.id);
    setSheet('text');
  };
  const split = () => {
    const r = splitAt(project, playhead, selection ? [selection] : []);
    if (!r.created.length) return s().say('Put the playhead over a clip, then split');
    s().commit(() => r.project);
  };
  const del = () => {
    if (!selection) return;
    s().commit((p) => deleteClips(p, [selection]), null);
    setSheet(null);
  };
  const dup = () => {
    if (!selection) return;
    const r = duplicateClips(project, [selection]);
    s().commit(() => r.project, r.created[0] ?? null);
  };

  const total = projectDuration(project);

  return (
    <View style={{ flex: 1, backgroundColor: C.bg, paddingTop: insets.top }}>
      {/* top bar */}
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, height: 48 }}>
        <Pressable testID="back" accessibilityRole="button" accessibilityLabel="Back to projects" onPress={() => void back()} hitSlop={10}>
          <Text style={{ color: C.text, fontSize: 22 }}>‹</Text>
        </Pressable>
        <Text numberOfLines={1} style={{ color: C.text, fontWeight: '600', flex: 1, marginLeft: 12 }}>{project.name}</Text>
        <Pressable testID="undo" accessibilityRole="button" accessibilityLabel="Undo" disabled={!canUndo} onPress={() => s().undo()} hitSlop={8} style={{ opacity: canUndo ? 1 : 0.3, marginRight: 16 }}>
          <Text style={{ color: C.text, fontSize: 18 }}>↶</Text>
        </Pressable>
        <Pressable testID="redo" accessibilityRole="button" accessibilityLabel="Redo" disabled={!canRedo} onPress={() => s().redo()} hitSlop={8} style={{ opacity: canRedo ? 1 : 0.3, marginRight: 16 }}>
          <Text style={{ color: C.text, fontSize: 18 }}>↷</Text>
        </Pressable>
        <Pressable testID="export" accessibilityRole="button" accessibilityLabel="Export" onPress={() => setSheet('export')} style={{ backgroundColor: C.accent, paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999 }}>
          <Text style={{ color: '#fff', fontWeight: '700' }}>Export</Text>
        </Pressable>
      </View>

      <Preview project={project} player={player} />

      {/* transport */}
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, height: 44 }}>
        <Text testID="time" style={{ color: C.text, fontVariant: ['tabular-nums'], fontSize: 13 }}>{fmt(playhead)}</Text>
        <Text style={{ color: C.faint, fontSize: 13 }}> / {fmt(total)}</Text>
        <View style={{ flex: 1, alignItems: 'center' }}>
          <Pressable testID="play" accessibilityRole="button" accessibilityLabel={playing ? 'Pause' : 'Play'} disabled={!total} onPress={() => {
            if (!playing && playhead >= total) s().setPlayhead(0);
            s().setPlaying(!playing);
          }} hitSlop={10}>
            <Text style={{ color: C.text, fontSize: 22 }}>{playing ? '❚❚' : '▶'}</Text>
          </Pressable>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Zoom out" onPress={() => s().zoom(1 / 1.5)} hitSlop={8} style={{ marginRight: 16 }}>
          <Text style={{ color: C.dim, fontSize: 18 }}>−</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Zoom in" onPress={() => s().zoom(1.5)} hitSlop={8}>
          <Text style={{ color: C.dim, fontSize: 18 }}>+</Text>
        </Pressable>
      </View>

      <Timeline project={project} />

      {/* tools, or the open sheet */}
      <View style={{ paddingBottom: insets.bottom, backgroundColor: C.panel }}>
        {sheet === 'speed' && selection ? <SpeedSheet id={selection} onClose={() => setSheet(null)} />
          : sheet === 'volume' && selection ? <VolumeSheet id={selection} onClose={() => setSheet(null)} />
          : sheet === 'text' && selection ? <TextSheet id={selection} onClose={() => setSheet(null)} />
          : sheet === 'canvas' ? <CanvasSheet onClose={() => setSheet(null)} />
          : sheet === 'export' ? <ExportSheet onClose={() => setSheet(null)} />
          : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 6 }}>
            {sel ? (
              <>
                <Tool glyph="✂" label="Split" testID="tool-split" onPress={split} />
                {isText && <Tool glyph="T" label="Edit" testID="tool-edit-text" onPress={() => setSheet('text')} />}
                {isVideo && <Tool glyph="»" label="Speed" testID="tool-speed" onPress={() => setSheet('speed')} />}
                {hasSound && <Tool glyph="∿" label="Sound" testID="tool-volume" onPress={() => setSheet('volume')} />}
                <Tool glyph="⧉" label="Duplicate" testID="tool-duplicate" onPress={dup} />
                <Tool glyph="✕" label="Delete" testID="tool-delete" onPress={del} />
                <Tool glyph="✓" label="Done" testID="tool-deselect" onPress={() => s().select(null)} />
              </>
            ) : (
              <>
                <Tool glyph="＋" label="Add media" testID="tool-add-media" onPress={() => void addMedia().catch((e) => s().say((e as Error).message))} />
                <Tool glyph="♪" label="Music" testID="tool-music" onPress={() => void addMusic().catch((e) => s().say((e as Error).message))} />
                <Tool glyph="T" label="Text" testID="tool-text" onPress={addText} />
                <Tool glyph="✂" label="Split" testID="tool-split" onPress={split} disabled={!total} />
                <Tool glyph="▭" label="Canvas" testID="tool-canvas" onPress={() => setSheet('canvas')} />
              </>
            )}
          </ScrollView>
        )}
      </View>

      {toast && (
        <View pointerEvents="none" style={{ position: 'absolute', left: 16, right: 16, top: insets.top + 56, alignItems: 'center' }}>
          <Text testID="toast" style={{ color: C.text, backgroundColor: C.panel3, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, overflow: 'hidden' }}>{toast}</Text>
        </View>
      )}
    </View>
  );
}

import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, FlatList, Platform, Pressable, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { newProject } from '@core/timeline';
import type { ProjectSummary } from '@core/types';
import { Btn, Chip, Label, Row } from '../components/ui';
import { deleteProject, listProjects, loadProject, saveProject } from '../storage';
import { useStore } from '../store';
import { C, R } from '../theme';

const SHAPES: [string, number, number][] = [
  ['9:16 · Stories, Shorts', 1080, 1920],
  ['16:9 · YouTube', 1920, 1080],
  ['1:1 · Square', 1080, 1080],
];
const fmt = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;

function confirm(title: string, msg: string): Promise<boolean> {
  if (Platform.OS === 'web') return Promise.resolve(window.confirm(`${title}\n${msg}`));
  return new Promise((r) => Alert.alert(title, msg, [{ text: 'Cancel', style: 'cancel', onPress: () => r(false) }, { text: 'Delete', style: 'destructive', onPress: () => r(true) }]));
}

export function Projects() {
  const insets = useSafeAreaInsets();
  const [list, setList] = useState<ProjectSummary[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [shape, setShape] = useState(0);
  const busy = useRef(false);

  const refresh = useCallback(() => void listProjects().then(setList), []);
  useEffect(refresh, [refresh]);

  const create = async () => {
    if (busy.current) return; // a double tap makes one project
    busy.current = true;
    try {
      const [, w, h] = SHAPES[shape];
      const p = newProject({ name: name.trim() || 'Untitled video', width: w, height: h, fps: 30 });
      await saveProject(p);
      useStore.getState().open(p);
    } finally {
      busy.current = false;
    }
  };
  const open = async (id: string) => useStore.getState().open(await loadProject(id));
  const remove = async (p: ProjectSummary) => {
    if (!(await confirm('Delete this project?', `“${p.name}” will be gone. Videos you exported stay in Photos.`))) return;
    await deleteProject(p.id);
    refresh();
  };

  return (
    <View style={{ flex: 1, backgroundColor: C.bg, paddingTop: insets.top + 8, paddingHorizontal: 16 }}>
      <Text accessibilityRole="header" style={{ color: C.text, fontSize: 26, fontWeight: '800', marginVertical: 12 }}>Keepframe</Text>
      {creating ? (
        <View testID="new-sheet" style={{ backgroundColor: C.panel, borderRadius: R.lg, padding: 16, marginBottom: 16 }}>
          <Label>Name</Label>
          <TextInput testID="np-name" accessibilityLabel="Project name" value={name} onChangeText={setName} placeholder="Untitled video" placeholderTextColor={C.faint} style={{ color: C.text, backgroundColor: C.panel3, borderRadius: R.md, padding: 12, marginBottom: 8 }} />
          <Label>Shape</Label>
          <Row>
            {SHAPES.map(([n], i) => <Chip key={n} label={n} on={shape === i} onPress={() => setShape(i)} />)}
          </Row>
          <Row>
            <Btn label="Create" primary testID="create-project" onPress={() => void create()} style={{ marginRight: 8 }} />
            <Btn label="Cancel" onPress={() => setCreating(false)} />
          </Row>
        </View>
      ) : (
        <Pressable testID="new-project" accessibilityRole="button" accessibilityLabel="New project" onPress={() => setCreating(true)} style={{ backgroundColor: C.accent, borderRadius: R.lg, padding: 20, marginBottom: 16 }}>
          <Text style={{ color: '#fff', fontSize: 18, fontWeight: '800' }}>＋ New project</Text>
          <Text style={{ color: '#ece8ff', marginTop: 4 }}>Every export is yours. No watermark, no account.</Text>
        </Pressable>
      )}
      <FlatList
        data={list ?? []}
        keyExtractor={(p) => p.id}
        ListEmptyComponent={list ? <Text style={{ color: C.dim, textAlign: 'center', marginTop: 32 }}>Nothing here yet. Your first video starts with “New project”.</Text> : undefined}
        renderItem={({ item }) => (
          <Pressable
            testID="project-card"
            accessibilityRole="button"
            accessibilityLabel={`Open ${item.name}`}
            onPress={() => void open(item.id)}
            onLongPress={() => void remove(item)}
            style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: C.panel, borderRadius: R.md, padding: 14, marginBottom: 10 }}
          >
            <View style={{ width: item.width > item.height ? 48 : 27, height: item.width > item.height ? 27 : 48, backgroundColor: C.panel3, borderRadius: 4, marginRight: 14 }} />
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={{ color: C.text, fontWeight: '600' }}>{item.name}</Text>
              <Text style={{ color: C.faint, fontSize: 12, marginTop: 2 }}>{fmt(item.durationMs)} · {new Date(item.updatedAt).toLocaleDateString()}</Text>
            </View>
            <Pressable testID="project-delete" accessibilityRole="button" accessibilityLabel={`Delete ${item.name}`} onPress={() => void remove(item)} hitSlop={10}>
              <Text style={{ color: C.faint, fontSize: 18 }}>⋯</Text>
            </Pressable>
          </Pressable>
        )}
      />
    </View>
  );
}

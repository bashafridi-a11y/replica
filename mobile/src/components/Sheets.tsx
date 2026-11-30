import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { PixelRatio, Text, TextInput, View } from 'react-native';
import { captureRef } from 'react-native-view-shot';
import { findClip, setSpeed, updateClip } from '@core/timeline';
import type { Clip, Project } from '@core/types';
import { canExport, cancelExport, planFor, runExport, saveToPhotos, share } from '../exporter';
import type { RenderPlan } from '../plan';
import { useStore } from '../store';
import { C, R } from '../theme';
import { Btn, Chip, Label, Row, Sheet } from './ui';
import { TextOverlay } from './TextOverlay';

const useClip = (id: string | null): Clip | undefined => useStore((s) => (s.project && id ? findClip(s.project, id)?.clip : undefined));

export function SpeedSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const clip = useClip(id);
  const rate = clip?.speed?.rate ?? 1;
  return (
    <Sheet title="Speed" onClose={onClose}>
      <Row>
        {[0.25, 0.5, 1, 1.5, 2, 3, 5].map((r) => (
          <Chip key={r} label={`${r}×`} on={rate === r} testID={`speed-${r}`} onPress={() => useStore.getState().commit((p) => setSpeed(p, id, { rate: r, keepPitch: true }))} />
        ))}
      </Row>
      <Text style={{ color: C.faint, fontSize: 12 }}>Voices keep their pitch. The clip gets shorter or longer and the rest moves with it.</Text>
    </Sheet>
  );
}

export function VolumeSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const clip = useClip(id);
  if (!clip) return null;
  const set = (fn: (c: Clip) => void) => useStore.getState().commit((p) => updateClip(p, id, fn));
  return (
    <Sheet title="Sound" onClose={onClose}>
      <Label>Volume</Label>
      <Row>
        {[0, 0.25, 0.5, 1, 1.5, 2].map((v) => (
          <Chip key={v} label={v === 0 ? 'Mute' : `${Math.round(v * 100)}%`} on={clip.volume === v} testID={`volume-${v}`} onPress={() => set((c) => void (c.volume = v))} />
        ))}
      </Row>
      <Label>Fade in</Label>
      <Row>
        {[0, 500, 1000, 2000].map((v) => (
          <Chip key={v} label={v ? `${v / 1000}s` : 'None'} on={clip.fadeInMs === v} onPress={() => set((c) => void (c.fadeInMs = Math.min(v, c.durationMs)))} />
        ))}
      </Row>
      <Label>Fade out</Label>
      <Row>
        {[0, 500, 1000, 2000].map((v) => (
          <Chip key={v} label={v ? `${v / 1000}s` : 'None'} on={clip.fadeOutMs === v} onPress={() => set((c) => void (c.fadeOutMs = Math.min(v, c.durationMs)))} />
        ))}
      </Row>
    </Sheet>
  );
}

const SWATCHES = ['#ffffff', '#000000', '#ffd24d', '#ff5a5f', '#3ccf91', '#4da3ff', '#6d4cff'];

export function TextSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const clip = useClip(id);
  const editing = useRef(false);
  if (!clip?.text) return null;
  const t = clip.text;
  const set = (fn: (c: Clip) => void) => useStore.getState().commit((p) => updateClip(p, id, fn));
  return (
    <Sheet title="Text" onClose={onClose}>
      <TextInput
        testID="text-input"
        accessibilityLabel="Text"
        value={t.content}
        multiline
        autoFocus
        placeholder="Type something"
        placeholderTextColor={C.faint}
        onFocus={() => {
          editing.current = true;
          useStore.getState().begin();
        }}
        onChangeText={(v) => {
          if (!editing.current) {
            editing.current = true;
            useStore.getState().begin();
          }
          useStore.getState().live((p) => updateClip(p, id, (c) => void (c.text!.content = v)));
        }}
        onBlur={() => {
          editing.current = false;
          useStore.getState().end();
        }}
        style={{ color: C.text, backgroundColor: C.panel3, borderRadius: R.md, padding: 12, fontSize: 16, minHeight: 48, marginBottom: 8 }}
      />
      <Label>Colour</Label>
      <Row>
        {SWATCHES.map((s) => (
          <View key={s} style={{ marginRight: 10, marginBottom: 8, borderRadius: 999, borderWidth: 2, borderColor: t.color === s ? '#fff' : 'transparent' }}>
            <Text accessibilityRole="button" accessibilityLabel={`Colour ${s}`} onPress={() => set((c) => void (c.text!.color = s))} style={{ width: 28, height: 28, borderRadius: 999, backgroundColor: s, overflow: 'hidden' }} />
          </View>
        ))}
      </Row>
      <Label>Style</Label>
      <Row>
        <Chip label="Smaller" testID="text-smaller" onPress={() => set((c) => void (c.text!.fontSize = Math.max(24, Math.round(c.text!.fontSize / 1.15))))} />
        <Chip label="Bigger" testID="text-bigger" onPress={() => set((c) => void (c.text!.fontSize = Math.min(400, Math.round(c.text!.fontSize * 1.15))))} />
        <Chip label="Bold" on={t.bold} onPress={() => set((c) => void (c.text!.bold = !c.text!.bold))} />
        <Chip label="Box" on={!!t.background} onPress={() => set((c) => void (c.text!.background = c.text!.background ? null : 'rgba(0,0,0,0.6)'))} />
        <Chip label="Shadow" on={t.shadow} onPress={() => set((c) => void (c.text!.shadow = !c.text!.shadow))} />
      </Row>
      <Label>Position</Label>
      <Row>
        {([['Top', -0.33], ['Middle', 0], ['Bottom', 0.33]] as const).map(([n, f]) => (
          <Chip key={n} label={n} onPress={() => useStore.getState().commit((p) => updateClip(p, id, (c) => void (c.transform.y = Math.round(p.canvas.height * f))))} />
        ))}
      </Row>
    </Sheet>
  );
}

const SIZES: [string, number, number][] = [
  ['9:16', 1080, 1920],
  ['16:9', 1920, 1080],
  ['1:1', 1080, 1080],
  ['4:5', 1080, 1350],
];

export function CanvasSheet({ onClose }: { onClose: () => void }) {
  const cv = useStore((s) => s.project!.canvas);
  const set = (fn: (p: Project) => void) =>
    useStore.getState().commit((p) => {
      const n = structuredClone(p);
      fn(n);
      return n;
    });
  return (
    <Sheet title="Canvas" onClose={onClose}>
      <Label>Shape</Label>
      <Row>
        {SIZES.map(([n, w, h]) => (
          <Chip key={n} label={n} testID={`ratio-${n}`} on={cv.width === w && cv.height === h} onPress={() => set((p) => void Object.assign(p.canvas, { width: w, height: h }))} />
        ))}
      </Row>
      <Label>Background</Label>
      <Row>
        {['#000000', '#ffffff', '#16181d', '#6d4cff'].map((b) => (
          <Chip key={b} label={b === '#000000' ? 'Black' : b === '#ffffff' ? 'White' : b === '#16181d' ? 'Charcoal' : 'Violet'} on={cv.background === b} onPress={() => set((p) => void (p.canvas.background = b))} />
        ))}
      </Row>
    </Sheet>
  );
}

/** Text clips drawn at output size, off screen, so they can be captured as PNGs. */
function OverlayStage({ project, plan, onDone }: { project: Project; plan: RenderPlan; onDone: (r: Record<string, string> | Error) => void }) {
  const refs = useRef<Record<string, ComponentRef<typeof View> | null>>({});
  const pr = PixelRatio.get();
  const k = plan.width / project.canvas.width / pr;
  const clips = plan.overlays.map((o) => findClip(project, o.clipId)?.clip).filter((c): c is Clip => !!c);
  useEffect(() => {
    let alive = true;
    const go = async () => {
      await new Promise((r) => setTimeout(r, 120)); // let the views lay out
      const out: Record<string, string> = {};
      try {
        for (const c of clips) {
          const v = refs.current[c.id];
          if (v) out[c.id] = await captureRef(v as never, { format: 'png', result: 'tmpfile', width: plan.width, height: plan.height });
        }
        if (alive) onDone(out);
      } catch (e) {
        if (alive) onDone(e as Error);
      }
    };
    void go();
    return () => {
      alive = false;
    };
  }, []);
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: -10000, top: 0 }}>
      {clips.map((c) => (
        <View key={c.id} collapsable={false} ref={(v) => void (refs.current[c.id] = v)} style={{ width: plan.width / pr, height: plan.height / pr, backgroundColor: 'transparent' }}>
          <TextOverlay clip={c} canvas={project.canvas} k={k} />
        </View>
      ))}
    </View>
  );
}

type Phase = { s: 'pick' } | { s: 'text'; plan: RenderPlan } | { s: 'encode'; p: number } | { s: 'done'; uri: string } | { s: 'error'; msg: string };

export function ExportSheet({ onClose }: { onClose: () => void }) {
  const project = useStore((s) => s.project!);
  const [res, setRes] = useState(1080);
  const [phase, setPhase] = useState<Phase>({ s: 'pick' });
  const [note, setNote] = useState<string | null>(null);
  const busy = phase.s === 'text' || phase.s === 'encode';
  const empty = !project.tracks.some((t) => t.clips.length);

  const start = () => {
    if (busy) return; // one export at a time, even on a double tap
    setNote(null);
    useStore.getState().setPlaying(false);
    setPhase({ s: 'text', plan: planFor(project, res) });
  };
  const encode = async (plan: RenderPlan, overlays: Record<string, string> | Error) => {
    if (overlays instanceof Error) return setPhase({ s: 'error', msg: `Couldn't draw the text: ${overlays.message}` });
    setPhase({ s: 'encode', p: 0 });
    try {
      const uri = await runExport(plan, overlays, (p) => setPhase((cur) => (cur.s === 'encode' ? { s: 'encode', p } : cur)));
      setPhase({ s: 'done', uri });
    } catch (e) {
      const msg = (e as Error).message ?? String(e);
      setPhase(/cancel/i.test(msg) ? { s: 'pick' } : { s: 'error', msg });
    }
  };

  if (!canExport())
    return (
      <Sheet title="Export" onClose={onClose}>
        <Text testID="export-unavailable" style={{ color: C.dim, lineHeight: 20 }}>
          Export is available in the Keepframe app for iPhone and Android. Your project is saved and ready there.
        </Text>
      </Sheet>
    );

  return (
    <Sheet title="Export" onClose={busy ? () => {} : onClose}>
      {phase.s === 'text' && <OverlayStage project={project} plan={phase.plan} onDone={(r) => void encode(phase.plan, r)} />}
      {phase.s === 'done' ? (
        <View>
          <Text testID="export-done" style={{ color: C.success, fontSize: 16, fontWeight: '700', marginBottom: 12 }}>Saved. It's yours.</Text>
          <Row>
            <Btn label="Save to Photos" primary onPress={() => saveToPhotos(phase.uri).then(() => setNote('In your Photos.'), (e) => setNote((e as Error).message))} style={{ marginRight: 8 }} />
            <Btn label="Share" onPress={() => void share(phase.uri)} />
          </Row>
          {note && <Text style={{ color: C.dim, marginTop: 8 }}>{note}</Text>}
        </View>
      ) : busy ? (
        <View>
          <View style={{ height: 8, backgroundColor: C.panel3, borderRadius: 4, overflow: 'hidden', marginBottom: 8 }}>
            <View style={{ height: 8, width: `${Math.round((phase.s === 'encode' ? phase.p : 0) * 100)}%`, backgroundColor: C.accent }} />
          </View>
          <Text style={{ color: C.dim, marginBottom: 12 }}>{phase.s === 'text' ? 'Getting ready…' : `Exporting… ${Math.round(phase.p * 100)}%`}</Text>
          <Btn label="Cancel export" onPress={() => cancelExport()} />
        </View>
      ) : (
        <View>
          <Label>Resolution</Label>
          <Row>
            {[[720, '720p'], [1080, '1080p'], [2160, '4K']].map(([v, n]) => (
              <Chip key={v} label={n as string} on={res === v} onPress={() => setRes(v as number)} />
            ))}
          </Row>
          <Text style={{ color: C.faint, fontSize: 12, marginBottom: 12 }}>MP4, {project.canvas.fps} fps. No watermark, every resolution free.</Text>
          {phase.s === 'error' && <Text style={{ color: C.danger, marginBottom: 8 }}>{phase.msg}</Text>}
          <Btn label="Export" primary disabled={empty} onPress={start} testID="export-start" />
        </View>
      )}
    </Sheet>
  );
}

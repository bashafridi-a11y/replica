import { ReactNode, useEffect, useRef, useState } from 'react';
import { animLabel, applyProp, COMBO_ANIMS, IN_ANIMS, keyframeNear, propAt, SPEED_CURVES, toggleKeyframe } from '../../shared/anim';
import { BLEND_MODES, EFFECTS, FILTERS, NEUTRAL, TRANSITIONS } from '../../shared/looks';
import { assetOf, findClip, maxTransition, nextOnMain, setSpeed, projectDuration, updateClip } from '../../shared/timeline';
import { INPUTS, type InputSetting } from '../../shared/hdr';
import { angleNames, setMulticamAudio } from '../../shared/multicam';
import { AnimType, ASPECTS, BlendMode, Clip, ColorAdjust, KeyProp, Marker, Mask, Project, Speed, TextStyle } from '../../shared/types';
import * as A from '../lib/actions';
import { api } from '../lib/api';
import { makeMatte } from '../lib/segment';
import { trackClip } from '../lib/landmarks';
import { hasFigure, hasRetouch, NO_FIGURE, NO_RETOUCH } from '../../shared/retouch';
import { MAX_ERASE, newEraseArea, type EraseArea } from '../../shared/erase';
import { aiAreas, eraseKey } from '../../shared/inpaint';
import { processClip } from '../lib/inpaint';
import { FONTS } from '../lib/fonts';
import { ratioLabel, shortDuration } from '../lib/format';
import { useStore } from '../lib/store';
import { CurvesEditor, WheelsEditor } from './Grading';
import { chapters, youtubeChapters } from '../../shared/chapters';
import { IconDetach, IconFlipH, IconFlipV, IconRotate, IconTrash, IconUnlink } from './icons';
import { SpeedCurve } from './SpeedCurve';
import { t } from '../lib/i18n';

type SetFn = (v: number, mode: 'live' | 'commit', key: string) => void;

/** Slider + number. Dragging the slider is one undo step; typing coalesces. */
function Field(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  set: SetFn;
  testId?: string;
  display?: (v: number) => number;
  parse?: (v: number) => number;
  kf?: { on: boolean; has: boolean; toggle: () => void };
}) {
  const { display = (v) => v, parse = (v) => v } = props;
  const s = useStore.getState;
  return (
    <div className="field">
      <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
        {props.kf && (
          <button
            className={`kf ${props.kf.on ? 'on' : props.kf.has ? 'has' : ''}`}
            title={props.kf.on ? t("Remove keyframe here") : t("Add keyframe at the playhead")}
            onClick={props.kf.toggle}
            data-testid={`kf-${props.label}`}
          />
        )}
        {props.label}
      </label>
      <input
        type="range"
        aria-label={props.label}
        min={props.min}
        max={props.max}
        step={props.step ?? 1}
        value={display(props.value)}
        onPointerDown={() => s().begin()}
        onPointerUp={() => s().end()}
        onChange={(e) => props.set(parse(Number(e.target.value)), s().gestureBase ? 'live' : 'commit', props.label)}
        data-testid={props.testId}
      />
      <input
        type="number"
        step={props.step ?? 1}
        value={Math.round(display(props.value) * 100) / 100}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v)) props.set(parse(Math.min(props.max * 10, Math.max(props.min, v))), 'commit', props.label);
        }}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        aria-label={props.label}
      />
    </div>
  );
}

function Section({ title, children, onReset, right }: { title: string; children: ReactNode; onReset?: () => void; right?: ReactNode }) {
  return (
    <div className="insp-section">
      <h4>
        {title}
        <span style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
          {right}
          {onReset && <button className="btn ghost" style={{ height: 22, padding: '0 6px', fontSize: 11 }} onClick={onReset}>{t("Reset")}</button>}
        </span>
      </h4>
      {children}
    </div>
  );
}

function Chips<T extends string>({ value, options, label, onPick, testPrefix }: { value: T | null; options: (T | null)[]; label: (v: T | null) => string; onPick: (v: T | null) => void; testPrefix?: string }) {
  return (
    <div className="chips" style={{ gap: 6 }}>
      {options.map((o) => (
        <button key={String(o)} className={`chip small ${value === o ? 'on' : ''}`} onClick={() => onPick(o)} data-testid={testPrefix ? `${testPrefix}-${o ?? 'none'}` : undefined}>
          {label(o)}
        </button>
      ))}
    </div>
  );
}

export function Inspector() {
  const project = useStore((s) => s.project!);
  const selection = useStore((s) => s.selection);
  if (selection.length > 1) {
    return (
      <aside className="inspector">
        <div className="insp-head">{t("{n} clips selected", { n: selection.length })}</div>
        <div className="insp-section">
          <button className="btn danger" onClick={A.remove}><IconTrash />  {t("Delete all")}</button>
        </div>
      </aside>
    );
  }
  const hit = selection[0] ? findClip(project, selection[0]) : null;
  if (!hit) return <aside className="inspector"><ProjectSettings p={project} /></aside>;
  return (
    <aside className="inspector">
      <ClipInspector key={hit.clip.id} p={project} clip={hit.clip} trackKind={hit.track.kind} />
    </aside>
  );
}

function ProjectSettings({ p }: { p: Project }) {
  const setCanvas = (w: number, h: number) => A.updateProject((pp) => ({ ...pp, canvas: { ...pp.canvas, width: w, height: h } }));
  return (
    <>
      <div className="insp-head">{t("Project")}</div>
      <Section title={t("Canvas")}>
        <div className="chips" style={{ marginBottom: 12 }}>
          {ASPECTS.map((a) => (
            <button key={a.label} className={`chip small ${a.w === p.canvas.width && a.h === p.canvas.height ? 'on' : ''}`} onClick={() => setCanvas(a.w, a.h)}>{a.label}</button>
          ))}
        </div>
        <div className="field wide"><label>{t("Size")}</label><span className="note">{p.canvas.width} × {p.canvas.height} ({ratioLabel(p.canvas.width, p.canvas.height)})</span></div>
        <div className="field wide">
          <label>{t("Frame rate")}</label>
          <select aria-label={t("Frame rate")} value={p.canvas.fps} onChange={(e) => A.updateProject((pp) => ({ ...pp, canvas: { ...pp.canvas, fps: Number(e.target.value) } }))}>
            {[24, 25, 30, 50, 60].map((f) => <option key={f} value={f}>{f} fps</option>)}
          </select>
        </div>
        <div className="field wide">
          <label>{t("Background")}</label>
          <input type="color" aria-label={t("Background colour")} value={p.canvas.background} onChange={(e) => A.updateProject((pp) => ({ ...pp, canvas: { ...pp.canvas, background: e.target.value } }))} />
        </div>
      </Section>
      {(p.markers?.length ?? 0) > 0 && (
        <Section title={t("Markers ({length})", { length: p.markers!.length })} right={<button className="btn ghost" style={{ height: 22, fontSize: 11 }} onClick={() => A.updateProject((pp) => ({ ...pp, markers: [] }))}>{t("Clear")}</button>}>
          <div className="note">{t("Press M to add or remove a marker at the playhead. Clips snap to markers. Named markers become chapters in the exported video.")}</div>
          <MarkerList />
        </Section>
      )}
      <div className="insp-empty">{t("Select a clip on the timeline to edit it.")}</div>
    </>
  );
}

type Tab = 'video' | 'color' | 'look' | 'speed' | 'anim' | 'audio' | 'text';
type Commit = (fn: (c: Clip) => void, coalesce?: string) => void;
type Edit = (fn: (c: Clip, v: number) => void) => SetFn;

function ClipInspector({ p, clip, trackKind }: { p: Project; clip: Clip; trackKind: string }) {
  const s = useStore.getState;
  const playhead = useStore((st) => st.playheadMs);
  const local = Math.min(Math.max(0, playhead - clip.startMs), clip.durationMs);
  const asset = assetOf(p, clip);
  const live = (fn: (c: Clip) => void) => s().live((base) => updateClip(base, clip.id, fn));
  const commit: Commit = (fn, coalesce) => s().commit((base) => updateClip(base, clip.id, fn), undefined, coalesce && `${clip.id}:${coalesce}`);
  const edit: Edit = (fn) => (v, mode, key) => (mode === 'live' ? live((c) => fn(c, v)) : commit((c) => fn(c, v), key));
  /** keyframe-aware edit of an animatable property */
  const editProp = (prop: KeyProp): SetFn => edit((c, v) => applyProp(c, prop, v, local));
  const kf = (prop: KeyProp) => ({
    on: !!keyframeNear(clip.keyframes?.[prop], local),
    has: !!clip.keyframes?.[prop]?.length,
    toggle: () => commit((c) => toggleKeyframe(c, prop, local)),
  });

  const isAudio = trackKind === 'audio' || !!clip.audioOnly || asset?.kind === 'audio';
  const isText = clip.kind === 'text';
  const isVideo = !isAudio && asset?.kind === 'video';
  const hasVisual = isText || (!isAudio && !!asset?.hasVideo);
  const hasSound = clip.kind === 'media' && !!asset?.hasAudio;
  const tabs: [Tab, string][] = isText
    ? [['text', t("Text")], ['video', t("Transform")], ['anim', t("Animation")]]
    : isAudio
      ? [['audio', t("Audio")], ['speed', t("Speed")]]
      : [['video', t("Video")], ['color', t("Color")], ['look', t("Age & figure")], ...(isVideo ? ([['speed', t("Speed")]] as [Tab, string][]) : []), ['anim', t("Animation")], ...(hasSound ? ([['audio', t("Audio")]] as [Tab, string][]) : [])];
  const [tab, setTab] = useState<Tab>(tabs[0][0]);

  if (clip.kind === 'effect' && clip.effect) return <EffectInspector clip={clip} commit={commit} edit={edit} />;

  const active = tabs.some(([tr_]) => tr_ === tab) ? tab : tabs[0][0];
  const title = isText ? t("Text") : isAudio ? t("Audio") : asset?.kind === 'image' ? t("Photo") : t("Video");
  const allKf = [...new Set(Object.values(clip.keyframes ?? {}).flatMap((k) => k?.map((x) => x.t) ?? []))].sort((a, b) => a - b);
  const jump = (dir: 1 | -1) => {
    const tr_ = dir > 0 ? allKf.find((k) => k > local + 1) : [...allKf].reverse().find((k) => k < local - 1);
    if (tr_ !== undefined) useStore.getState().setPlayhead(clip.startMs + tr_);
  };
  const tr_ = clip.transform;

  return (
    <>
      <div className="insp-head">
        <span>{title}</span>
        <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {allKf.length > 0 && (
            <>
              <button className="icon-btn" title={t("Previous keyframe")} onClick={() => jump(-1)} style={{ width: 22, height: 22 }}>‹</button>
              <span className="note">◆ {allKf.length}</span>
              <button className="icon-btn" title={t("Next keyframe")} onClick={() => jump(1)} style={{ width: 22, height: 22 }}>›</button>
            </>
          )}
          <span className="note">{shortDuration(clip.durationMs)}</span>
        </span>
      </div>
      <div className="insp-tabs" role="tablist">
        {tabs.map(([id, label]) => (
          <button key={id} className={active === id ? 'on' : ''} onClick={() => setTab(id)} role="tab" data-testid={`insp-tab-${id}`}>{label}</button>
        ))}
      </div>

      {active === 'text' && clip.text && p.tracks.find((tr) => tr.clips.some((c) => c.id === clip.id))?.captions && (
        <div className="insp-section note">{t("This line is part of the captions. Change the style of every line from the Captions panel on the left.")}</div>
      )}
      {active === 'text' && clip.text && <TextSection text={clip.text} commit={commit} edit={edit} />}
      {active === 'text' && clip.text && <VoiceOverSection clipId={clip.id} />}

      {active === 'look' && asset && <LookSection p={p} clip={clip} edit={edit} commit={commit} />}

      {active === 'video' && clip.multicam && <MulticamSection p={p} clip={clip} />}
      {active === 'video' && hasVisual && (
        <>
          <Section title={t("Transform")} onReset={() => commit((c) => { c.transform = { x: 0, y: 0, scale: 1, rotation: 0, flipH: false, flipV: false }; if (c.keyframes) { delete c.keyframes.x; delete c.keyframes.y; delete c.keyframes.scale; delete c.keyframes.rotation; } })}>
            <Field label={t("Scale")} value={propAt(clip, 'scale', local)} min={1} max={500} display={(v) => v * 100} parse={(v) => v / 100} set={editProp('scale')} testId="scale" kf={kf('scale')} />
            <Field label="X" value={propAt(clip, 'x', local)} min={-p.canvas.width} max={p.canvas.width} set={editProp('x')} kf={kf('x')} />
            <Field label="Y" value={propAt(clip, 'y', local)} min={-p.canvas.height} max={p.canvas.height} set={editProp('y')} kf={kf('y')} />
            <Field label={t("Rotate")} value={propAt(clip, 'rotation', local)} min={-180} max={180} set={editProp('rotation')} kf={kf('rotation')} />
            <div className="toggle-row">
              <button className={`icon-btn ${tr_.flipH ? 'on' : ''}`} title={t("Flip horizontally")} onClick={() => commit((c) => { c.transform.flipH = !c.transform.flipH; })}><IconFlipH /></button>
              <button className={`icon-btn ${tr_.flipV ? 'on' : ''}`} title={t("Flip vertically")} onClick={() => commit((c) => { c.transform.flipV = !c.transform.flipV; })}><IconFlipV /></button>
              <button className="icon-btn" title={t("Rotate 90°")} onClick={() => commit((c) => applyProp(c, 'rotation', ((propAt(c, 'rotation', local) + 90 + 180) % 360) - 180, local))}><IconRotate /></button>
            </div>
          </Section>
          <Section title={t("Blend")}>
            <Field label={t("Opacity")} value={propAt(clip, 'opacity', local)} min={0} max={100} display={(v) => v * 100} parse={(v) => Math.min(1, v / 100)} set={editProp('opacity')} kf={kf('opacity')} />
            <div className="field wide">
              <label>{t("Mode")}</label>
              <select aria-label={t("Blend mode")} value={clip.blend ?? 'normal'} onChange={(e) => commit((c) => { c.blend = e.target.value === 'normal' ? undefined : (e.target.value as BlendMode); })} data-testid="blend">
                {BLEND_MODES.map((m) => <option key={m} value={m}>{m === 'softLight' ? t("Soft light") : m[0].toUpperCase() + m.slice(1)}</option>)}
              </select>
            </div>
          </Section>
          {!isText && (
            <Section title={t("Crop")} onReset={() => commit((c) => { c.crop = { l: 0, t: 0, r: 0, b: 0 }; })}>
              {(['l', 't', 'r', 'b'] as const).map((k) => (
                <Field key={k} label={{ l: t("Left"), t: t("Top"), r: t("Right"), b: t("Bottom") }[k]} value={clip.crop[k]} min={0} max={45} display={(v) => v * 100} parse={(v) => Math.min(0.45, v / 100)} set={edit((c, v) => { c.crop[k] = v; })} />
              ))}
            </Section>
          )}
          <MaskSection clip={clip} commit={commit} edit={edit} />
          {!isText && <ChromaSection clip={clip} commit={commit} edit={edit} />}
          {isVideo && asset && <RemoveBgSection p={p} clip={clip} />}
          {asset && <EraserSection p={p} clip={clip} commit={commit} edit={edit} />}
          {isVideo && (
            <Section title={t("Stabilize")}>
              <label className="check"><input type="checkbox" checked={!!clip.stabilize} onChange={(e) => A.setVariantFlag('stabilized', e.target.checked)} data-testid="stabilize" />  {t("Smooth out shaky footage")}</label>
              {clip.stabilize && asset?.pendingVariants?.includes('stabilized') && <div className="note"><span className="spinner" />  {t("Analysing…")}</div>}
            </Section>
          )}
          {isVideo && <TrackingSection clip={clip} commit={commit} />}
          {trackKind === 'main' && <TransitionSection p={p} clip={clip} edit={edit} />}
        </>
      )}

      {active === 'color' && <ColorSection p={p} clip={clip} commit={commit} edit={edit} />}

      {active === 'speed' && <SpeedSection clip={clip} isVideo={!!isVideo} pending={asset?.pendingVariants?.includes('reversed') ?? false} />}

      {active === 'anim' && <AnimSection clip={clip} commit={commit} edit={edit} isText={isText} />}

      {active === 'audio' && hasSound && (
        <>
          <Section title={t("Volume")}>
            <Field label={t("Volume")} value={propAt(clip, 'volume', local)} min={0} max={200} display={(v) => v * 100} parse={(v) => Math.min(2, v / 100)} set={editProp('volume')} testId="volume" kf={kf('volume')} />
            <Field label={t("Fade in")} value={clip.fadeInMs} min={0} max={Math.min(10000, clip.durationMs)} step={100} display={(v) => v / 1000} parse={(v) => v * 1000} set={edit((c, v) => { c.fadeInMs = Math.min(v, c.durationMs); })} />
            <Field label={t("Fade out")} value={clip.fadeOutMs} min={0} max={Math.min(10000, clip.durationMs)} step={100} display={(v) => v / 1000} parse={(v) => v * 1000} set={edit((c, v) => { c.fadeOutMs = Math.min(v, c.durationMs); })} />
            {clip.speed?.curve && <div className="note">{t("Curve speed plays this clip silent.")}</div>}
          </Section>
          <Section title={t("Clean up")}>
            <label className="check"><input type="checkbox" checked={!!clip.denoise} onChange={(e) => A.setVariantFlag('denoised', e.target.checked)} data-testid="denoise" />  {t("Reduce noise")}</label>
            {clip.denoise && asset?.pendingVariants?.includes('denoised') && <div className="note"><span className="spinner" />  {t("Processing…")}</div>}
            {clip.denoise && clip.reversed && <div className="note">{t("Noise reduction is off while the clip is reversed.")}</div>}
          </Section>
          <Section title={t("Tools")}>
            <div className="toggle-row">
              {!isAudio && isVideo && !clip.linkId && <button className="btn" onClick={A.detachAudio}><IconDetach />  {t("Extract audio")}</button>}
              {clip.linkId && <button className="btn" onClick={A.unlinkSel}><IconUnlink />  {t("Unlink")}</button>}
              {isAudio && <button className="btn" onClick={() => void A.autoDuck(clip.id)} title={t("Lower this clip where there's voice on the video tracks")} data-testid="auto-duck">{t("Duck under voice")}</button>}
              {asset && <button className="btn" onClick={() => void A.detectBeats(asset)} data-testid="detect-beats">{asset.beats?.length ? t("Beats: {length}", { length: asset.beats.length }) : t("Detect beats")}</button>}
            </div>
          </Section>
        </>
      )}

      {asset && (
        <Section title={t("Source")}>
          <div className="note" style={{ wordBreak: 'break-all' }}>{asset.name}</div>
          <div className="note">{asset.kind !== 'audio' && `${asset.width}×${asset.height} · `}{asset.codec}{asset.proxyPath ? t(" · using proxy") : ''}</div>
        </Section>
      )}
    </>
  );
}

function MaskSection({ clip, commit, edit }: { clip: Clip; commit: Commit; edit: Edit }) {
  const m = clip.mask;
  const setShape = (shape: Mask['shape'] | null) =>
    commit((c) => {
      if (!shape) delete c.mask;
      else c.mask = { ...(c.mask ?? { x: 0, y: 0, w: 0.6, h: 0.6, rotation: 0, feather: 0.1, roundness: 0.2, invert: false }), shape };
    });
  const mk = (k: 'x' | 'y' | 'w' | 'h' | 'rotation' | 'feather' | 'roundness') => edit((c, v) => { if (c.mask) c.mask[k] = v; });
  return (
    <Section title={t("Mask")}>
      <Chips value={m?.shape ?? null} options={[null, 'linear', 'mirror', 'circle', 'rect']} label={(v) => (v ? v[0].toUpperCase() + v.slice(1) : t("None"))} onPick={setShape} testPrefix="mask" />
      {m && (
        <div style={{ marginTop: 10 }}>
          <Field label={t("Position X")} value={m.x} min={-50} max={50} display={(v) => v * 100} parse={(v) => v / 100} set={mk('x')} />
          <Field label={t("Position Y")} value={m.y} min={-50} max={50} display={(v) => v * 100} parse={(v) => v / 100} set={mk('y')} />
          {m.shape !== 'linear' && <Field label={t("Width")} value={m.w} min={1} max={150} display={(v) => v * 100} parse={(v) => v / 100} set={mk('w')} />}
          {m.shape !== 'linear' && <Field label={t("Height")} value={m.h} min={1} max={150} display={(v) => v * 100} parse={(v) => v / 100} set={mk('h')} />}
          <Field label={t("Rotate")} value={m.rotation} min={-180} max={180} set={mk('rotation')} />
          <Field label={t("Feather")} value={m.feather} min={0} max={100} display={(v) => v * 100} parse={(v) => v / 100} set={mk('feather')} />
          {m.shape === 'rect' && <Field label={t("Round")} value={m.roundness} min={0} max={100} display={(v) => v * 100} parse={(v) => v / 100} set={mk('roundness')} />}
          <label className="check"><input type="checkbox" checked={m.invert} onChange={(e) => commit((c) => { c.mask!.invert = e.target.checked; })} />  {t("Invert")}</label>
        </div>
      )}
    </Section>
  );
}

function ChromaSection({ clip, commit, edit }: { clip: Clip; commit: Commit; edit: Edit }) {
  const k = clip.chroma;
  const picking = useStore((s) => !!s.picking);
  const pick = () => useStore.getState().setPicking((hex) => commit((c) => { c.chroma = { ...(c.chroma ?? { similarity: 0.4, smoothness: 0.1, spill: 0.3, color: hex }), color: hex }; }));
  return (
    <Section title={t("Chroma key")}>
      <label className="check">
        <input type="checkbox" checked={!!k} onChange={(e) => commit((c) => { if (e.target.checked) c.chroma = { color: '#00ff00', similarity: 0.4, smoothness: 0.1, spill: 0.3 }; else delete c.chroma; })} data-testid="chroma" />
        
        {t("Remove a colour (green screen)")}
      </label>
      {k && (
        <div style={{ marginTop: 10 }}>
          <div className="field wide">
            <label>{t("Colour")}</label>
            <div className="toggle-row" style={{ alignItems: 'center' }}>
              <input type="color" aria-label={t("Key colour")} value={k.color} onChange={(e) => commit((c) => { c.chroma!.color = e.target.value; }, 'chroma-color')} />
              <button className={`btn ${picking ? 'primary' : ''}`} style={{ height: 26 }} onClick={pick} title={t("Click the preview to pick the background colour")}>{picking ? t("Click the preview…") : t("Pick")}</button>
            </div>
          </div>
          <Field label={t("Strength")} value={k.similarity} min={0} max={100} display={(v) => v * 100} parse={(v) => v / 100} set={edit((c, v) => { c.chroma!.similarity = v; })} />
          <Field label={t("Smooth")} value={k.smoothness} min={0} max={100} display={(v) => v * 100} parse={(v) => v / 100} set={edit((c, v) => { c.chroma!.smoothness = v; })} />
          <Field label={t("Spill")} value={k.spill} min={0} max={100} display={(v) => v * 100} parse={(v) => v / 100} set={edit((c, v) => { c.chroma!.spill = v; })} />
        </div>
      )}
    </Section>
  );
}

function TransitionSection({ p, clip, edit }: { p: Project; clip: Clip; edit: Edit }) {
  const next = nextOnMain(p, clip.id);
  if (!next) return null;
  const tr = clip.transition;
  return (
    <Section title={t("Transition to next clip")}>
      <div className="field wide">
        <label>{t("Type")}</label>
        <select aria-label={t("Transition type")} value={tr?.type ?? ''} onChange={(e) => A.applyTransition((e.target.value || null) as never)} data-testid="transition-select">
          <option value="">{t("None")}</option>
          {TRANSITIONS.map((x) => <option key={x.type} value={x.type}>{t(x.name)}</option>)}
        </select>
      </div>
      {tr && (
        <Field label={t("Duration")} value={tr.durationMs} min={100} max={Math.max(100, maxTransition(clip, next))} step={100} display={(v) => v / 1000} parse={(v) => v * 1000} set={edit((c, v) => { if (c.transition) c.transition.durationMs = Math.round(v); })} />
      )}
      {!tr && <div className="note">{t("Or pick one from the Transitions tab on the left.")}</div>}
    </Section>
  );
}

/** Live grading while dragging (one undo step when the drag ends). */
function grade(clipId: string, patch: Partial<ColorAdjust>) {
  const s = useStore.getState();
  if (!s.gestureBase) s.begin();
  s.live((base) => updateClip(base, clipId, (cc) => { cc.color = { ...(cc.color ?? NEUTRAL), ...(findClip(useStore.getState().project!, clipId)?.clip.color ?? {}), ...patch }; }));
}

function ColorSection({ p, clip, commit, edit }: { p: Project; clip: Clip; commit: Commit; edit: Edit }) {
  const c = clip.color ?? NEUTRAL;
  const adj = (k: keyof ColorAdjust) => edit((cc, v) => { cc.color = { ...(cc.color ?? NEUTRAL), [k]: v }; });
  const pct = { display: (v: number) => Math.round(v * 100), parse: (v: number) => v / 100 };
  const asset = clip.kind === 'media' ? assetOf(p, clip) : undefined;
  return (
    <>
      {asset?.hasVideo && asset.kind === 'video' && (
        <Section title={t("Camera / HDR")}>
          <div className="field wide">
            <label>{t("Footage")}</label>
            <select aria-label={t("Footage")} value={clip.colorInput ?? 'auto'} onChange={(e) => commit((cc) => { if (e.target.value === 'auto') delete cc.colorInput; else cc.colorInput = e.target.value as InputSetting; })} data-testid="color-input">
              {INPUTS.map((o) => <option key={o.id} value={o.id}>{o.id === 'auto' ? `${t(o.label)} · ${t(INPUTS.find((x) => x.id === (asset.hdr ?? 'none'))!.label)}` : t(o.label)}</option>)}
            </select>
          </div>
          <div className="note">{asset.hdr ? t("HDR video: converted to normal colour so it looks right everywhere.") : t("Shot in a log profile? Pick the camera's log here to get normal colour back.")}</div>
        </Section>
      )}
      <Section title={t("Filter")}>
        <div className="field wide">
          <label>{t("Look")}</label>
          <select aria-label={t("Filter")} value={clip.filter?.id ?? ''} onChange={(e) => A.applyFilter(e.target.value || null)} data-testid="filter-select">
            <option value="">{t("None")}</option>
            {FILTERS.map((f) => <option key={f.id} value={f.id}>{t(f.name)}</option>)}
          </select>
        </div>
        {clip.filter && <Field label={t("Strength")} value={clip.filter.intensity} min={0} max={100} {...pct} set={edit((cc, v) => { cc.filter!.intensity = v; })} />}
      </Section>
      <Section title={t("Adjust")} onReset={() => commit((cc) => { delete cc.color; })}>
        <Field label={t("Exposure")} value={c.exposure} min={-100} max={100} {...pct} set={adj('exposure')} testId="exposure" />
        <Field label={t("Contrast")} value={c.contrast} min={-100} max={100} {...pct} set={adj('contrast')} />
        <Field label={t("Saturation")} value={c.saturation} min={-100} max={100} {...pct} set={adj('saturation')} testId="saturation" />
        <Field label={t("Temp")} value={c.temperature} min={-100} max={100} {...pct} set={adj('temperature')} />
        <Field label={t("Tint")} value={c.tint} min={-100} max={100} {...pct} set={adj('tint')} />
        <Field label={t("Highlights")} value={c.highlights} min={-100} max={100} {...pct} set={adj('highlights')} />
        <Field label={t("Shadows")} value={c.shadows} min={-100} max={100} {...pct} set={adj('shadows')} />
        <Field label={t("Vignette")} value={c.vignette} min={0} max={100} {...pct} set={adj('vignette')} />
        <Field label={t("Sharpen")} value={c.sharpen} min={0} max={100} {...pct} set={adj('sharpen')} />
      </Section>
      <Section title={t("Curves")} onReset={() => commit((cc) => { if (cc.color) delete cc.color.curves; })} right={<button className="btn ghost" style={{ height: 22, fontSize: 11 }} onClick={() => void A.autoColour(clip.id)} data-testid="auto-colour">{t("Auto colour")}</button>}>
        <CurvesEditor value={c.curves} onChange={(cv) => grade(clip.id, { curves: cv })} onDone={() => useStore.getState().end()} />
        <MatchColour p={p} clip={clip} />
      </Section>
      <Section title={t("Colour wheels")} onReset={() => commit((cc) => { if (cc.color) delete cc.color.wheels; })}>
        <WheelsEditor value={c.wheels} onChange={(w) => grade(clip.id, { wheels: w })} onDone={() => useStore.getState().end()} />
      </Section>
      <Section title={t("LUT")} right={<button className="btn ghost" style={{ height: 22, fontSize: 11 }} onClick={() => void A.importLut()}>{t("Import .cube")}</button>}>
        <div className="field wide">
          <label>{t("LUT")}</label>
          <select aria-label={t("LUT")} value={clip.lut?.id ?? ''} onChange={(e) => commit((cc) => { if (e.target.value) cc.lut = { id: e.target.value, intensity: cc.lut?.intensity ?? 1 }; else delete cc.lut; })}>
            <option value="">{t("None")}</option>
            {(p.luts ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </div>
        {clip.lut && <Field label={t("Strength")} value={clip.lut.intensity} min={0} max={100} {...pct} set={edit((cc, v) => { cc.lut!.intensity = v; })} />}
      </Section>
    </>
  );
}

function SpeedSection({ clip, isVideo, pending }: { clip: Clip; isVideo: boolean; pending: boolean }) {
  const s = useStore.getState;
  const sp: Speed = clip.speed ?? { rate: 1, keepPitch: true };
  const mode = sp.curve ? 'curve' : 'normal';
  const setSp = (next: Speed | undefined, coalesce?: string) => s().commit((pp) => setSpeed(pp, clip.id, next), undefined, coalesce && `${clip.id}:${coalesce}`);
  // log slider: 0.1x .. 10x
  const toPos = (r: number) => Math.round((Math.log10(r) + 1) * 50);
  const fromPos = (v: number) => Math.round(10 ** (v / 50 - 1) * 100) / 100;
  return (
    <>
      <Section title={t("Speed")}>
        <div className="seg" style={{ marginBottom: 10 }}>
          <button className={mode === 'normal' ? 'on' : ''} onClick={() => setSp({ rate: sp.rate, keepPitch: sp.keepPitch })}>{t("Normal")}</button>
          <button className={mode === 'curve' ? 'on' : ''} onClick={() => setSp({ ...sp, rate: 1, curve: sp.curve ?? SPEED_CURVES[0] })} data-testid="speed-curve">{t("Curve")}</button>
        </div>
        {mode === 'normal' ? (
          <>
            <div className="field">
              <label>{t("Speed")}</label>
              <input type="range" min={0} max={100} value={toPos(sp.rate)} onChange={(e) => setSp({ ...sp, rate: fromPos(Number(e.target.value)) }, 'rate')} data-testid="speed" />
              <input type="number" step={0.1} min={0.1} max={100} value={sp.rate} aria-label={t("Speed")} onChange={(e) => { const v = Number(e.target.value); if (v >= 0.1 && v <= 100) setSp({ ...sp, rate: v }, 'rate'); }} />
            </div>
            <label className="check"><input type="checkbox" checked={sp.keepPitch} onChange={(e) => setSp({ ...sp, keepPitch: e.target.checked })} />  {t("Keep voice pitch")}</label>
            <div className="note">{t("{time} on the timeline", { time: shortDuration(clip.durationMs) })}</div>
          </>
        ) : (
          <>
            <Chips
              value={sp.curve!.name}
              options={SPEED_CURVES.map((c) => c.name).concat(sp.curve!.name === 'Custom' ? [t("Custom")] : [])}
              label={(v) => v ?? ''}
              onPick={(name) => {
                const c = SPEED_CURVES.find((x) => x.name === name);
                if (c) setSp({ ...sp, curve: c });
              }}
            />
            <SpeedCurve
              points={sp.curve!.points}
              onChange={(pts, done) => {
                if (done) return s().end();
                if (!s().gestureBase) s().begin();
                s().live((pp) => setSpeed(pp, clip.id, { ...sp, curve: { name: t("Custom"), points: pts } }));
              }}
            />
            <div className="note">{t("Curve speed plays the clip silent.")}</div>
          </>
        )}
      </Section>
      {isVideo && (
        <Section title={t("Time")}>
          <label className="check"><input type="checkbox" checked={!!clip.reversed} onChange={(e) => A.setVariantFlag('reversed', e.target.checked)} data-testid="reverse" />  {t("Reverse")}</label>
          {clip.reversed && pending && <div className="note"><span className="spinner" />  {t("Reversing…")}</div>}
          <label className="check" title={t("Slowed-down video gets new in-between frames instead of repeating frames")}><input type="checkbox" checked={!!clip.smoothSlow} onChange={(e) => A.setVariantFlag('smooth', e.target.checked)} data-testid="smooth-slow" />  {t("Smooth slow motion")}</label>
          {clip.smoothSlow && !assetOf(useStore.getState().project!, clip)?.variants?.smooth && <div className="note"><span className="spinner" />  {t("Making in-between frames… this can take a while")}</div>}
          {clip.smoothSlow && (clip.speed?.rate ?? 1) >= 1 && !clip.speed?.curve && <div className="note">{t("Slow the clip down in Speed to see the difference.")}</div>}
          <button className="btn" style={{ marginTop: 8 }} onClick={() => void A.freezeFrame()} data-testid="freeze">{t("Freeze frame at playhead")}</button>
          <button className="btn" style={{ marginTop: 8 }} onClick={() => void A.splitAtScenes(clip.id)} data-testid="split-scenes">{t("Split at shot changes")}</button>
        </Section>
      )}
    </>
  );
}

/** Multicam: which angle this piece shows (keys 1–9 switch at the playhead), and whose sound plays. */
function MulticamSection({ p, clip }: { p: Project; clip: Clip }) {
  const names = angleNames(p, clip);
  const m = clip.multicam!;
  return (
    <Section title={t("Multicam")}>
      <div className="angle-grid" data-testid="angles">
        {names.map((n, k) => (
          <button key={k} className={`btn ${m.angle === k ? 'primary' : ''}`} onClick={() => useStore.getState().commit((pp) => updateClip(pp, clip.id, (c) => { c.multicam = { ...c.multicam!, angle: k }; }))} title={n} data-testid={`angle-${k + 1}`}>
            <b>{k + 1}</b> {n}
          </button>
        ))}
      </div>
      <div className="note">{t("Play, then press 1–{n} to cut to an angle at the playhead. Each cut can be trimmed like any other.", { n: Math.min(9, names.length) })}</div>
      <div className="field wide">
        <label>{t("Sound from")}</label>
        <select aria-label={t("Sound from")} value={m.audio} onChange={(e) => useStore.getState().commit((pp) => setMulticamAudio(pp, clip.compound!.timelineId, Number(e.target.value)))} data-testid="multicam-audio">
          {names.map((n, k) => <option key={k} value={k}>{k + 1}. {n}</option>)}
        </select>
      </div>
    </Section>
  );
}

/** Object tracking: box an object on the preview; then blur or pixelate it, or pin another clip to it. */
function TrackingSection({ clip, commit }: { clip: Clip; commit: Commit }) {
  const picking = useStore((s) => s.trackPick === clip.id);
  const p = useStore((s) => s.project!);
  const tr = clip.tracking;
  // clips above it in time that could follow the object: text, stickers, pictures, videos on other tracks
  const end = clip.startMs + clip.durationMs;
  const pins = p.tracks.filter((x) => x.kind !== 'main' && x.kind !== 'audio' && x.kind !== 'effect').flatMap((x) => x.clips).filter((c) => c.id !== clip.id && c.startMs < end && c.startMs + c.durationMs > clip.startMs);
  const label = (c: Clip) => (c.kind === 'text' ? `T  ${(c.text?.content ?? '').slice(0, 24)}` : (assetOf(p, c)?.name ?? c.kind));
  return (
    <Section title={t("Tracking")} onReset={tr ? () => commit((c) => { delete c.tracking; delete c.censor; }) : undefined}>
      <button className={`btn ${picking ? 'primary' : ''}`} onClick={() => useStore.getState().setTrackPick(picking ? null : clip.id)} data-testid="track-start">
        {picking ? t("Drag a box around the object…") : tr ? t("Track again from the playhead") : t("Track an object from the playhead")}
      </button>
      {tr && (
        <>
          <div className="note" data-testid="track-info">{t("Tracked for {s} s", { s: ((tr.points[tr.points.length - 1].ms - tr.points[0].ms) / 1000).toFixed(1) })}</div>
          <div className="field wide">
            <label>{t("Hide it")}</label>
            <select aria-label={t("Hide it")} value={clip.censor?.kind ?? ''} onChange={(e) => commit((c) => { if (e.target.value) c.censor = { ...(c.censor ?? {}), kind: e.target.value as 'blur' | 'pixelate' }; else delete c.censor; })} data-testid="censor">
              <option value="">{t("No")}</option>
              <option value="blur">{t("Blur")}</option>
              <option value="pixelate">{t("Pixelate")}</option>
            </select>
          </div>
          {clip.censor && (
            <div className="field wide">
              <label>{t("Strength")}</label>
              <input type="range" min={0} max={100} value={Math.round((clip.censor.amount ?? 0.6) * 100)} onChange={(e) => commit((c) => { c.censor = { ...c.censor!, amount: Number(e.target.value) / 100 }; }, 'censor')} aria-label={t("Strength")} />
            </div>
          )}
          <div className="field wide">
            <label>{t("Pin a clip")}</label>
            <select aria-label={t("Pin a clip")} value="" onChange={(e) => e.target.value && A.pinToTrack(clip.id, e.target.value)} disabled={!pins.length} data-testid="pin-target">
              <option value="">{pins.length ? t("Choose text or sticker…") : t("Add text or a sticker above this clip first")}</option>
              {pins.map((c) => <option key={c.id} value={c.id}>{label(c)}</option>)}
            </select>
          </div>
        </>
      )}
    </Section>
  );
}

function AnimSection({ clip, commit, edit, isText }: { clip: Clip; commit: Commit; edit: Edit; isText: boolean }) {
  const a = clip.anim ?? {};
  const set = (slot: 'in' | 'out' | 'combo', type: AnimType | null, dur: number) =>
    commit((c) => {
      const next = { ...(c.anim ?? {}) };
      if (type) next[slot] = { type, durationMs: next[slot]?.durationMs ?? dur };
      else delete next[slot];
      if (slot === 'combo' && type) {
        delete next.in;
        delete next.out;
      }
      if (slot !== 'combo' && type) delete next.combo;
      c.anim = next;
    });
  const opts: (AnimType | null)[] = [null, ...IN_ANIMS, ...(isText ? (['typewriter'] as AnimType[]) : [])];
  const maxD = Math.max(100, Math.min(5000, clip.durationMs));
  return (
    <>
      <Section title={t("In")}>
        <Chips value={a.in?.type ?? null} options={opts} label={(v) => (v ? animLabel(v) : t("None"))} onPick={(v) => set('in', v, 500)} testPrefix="anim-in" />
        {a.in && <Field label={t("Duration")} value={a.in.durationMs} min={100} max={maxD} step={100} display={(v) => v / 1000} parse={(v) => v * 1000} set={edit((c, v) => { c.anim!.in!.durationMs = v; })} />}
      </Section>
      <Section title={t("Out")}>
        <Chips value={a.out?.type ?? null} options={opts.filter((o) => o !== 'typewriter')} label={(v) => (v ? animLabel(v) : t("None"))} onPick={(v) => set('out', v, 500)} />
        {a.out && <Field label={t("Duration")} value={a.out.durationMs} min={100} max={maxD} step={100} display={(v) => v / 1000} parse={(v) => v * 1000} set={edit((c, v) => { c.anim!.out!.durationMs = v; })} />}
      </Section>
      <Section title={t("Loop")}>
        <Chips value={a.combo?.type ?? null} options={[null, ...COMBO_ANIMS]} label={(v) => (v ? animLabel(v) : t("None"))} onPick={(v) => set('combo', v, 1000)} />
        {a.combo && <Field label={t("Period")} value={a.combo.durationMs} min={200} max={4000} step={100} display={(v) => v / 1000} parse={(v) => v * 1000} set={edit((c, v) => { c.anim!.combo!.durationMs = v; })} />}
      </Section>
    </>
  );
}

function EffectInspector({ clip, commit, edit }: { clip: Clip; commit: Commit; edit: Edit }) {
  return (
    <>
      <div className="insp-head"><span>{t("Effect")}</span><span className="note">{shortDuration(clip.durationMs)}</span></div>
      <Section title={t("Effect")}>
        <div className="field wide">
          <label>{t("Type")}</label>
          <select aria-label={t("Effect type")} value={clip.effect!.type} onChange={(e) => commit((c) => { c.effect!.type = e.target.value as never; })}>
            {EFFECTS.map((x) => <option key={x.type} value={x.type}>{t(x.name)}</option>)}
          </select>
        </div>
        <Field label={t("Strength")} value={clip.effect!.intensity} min={0} max={100} display={(v) => Math.round(v * 100)} parse={(v) => v / 100} set={edit((c, v) => { c.effect!.intensity = v; })} />
        <div className="note">{t("Applies to everything on the tracks below it.")}</div>
      </Section>
    </>
  );
}

function TextSection({ text, commit, edit }: { text: TextStyle; commit: Commit; edit: Edit }) {
  const set = (patch: Partial<TextStyle>) => commit((c) => { Object.assign(c.text!, patch); }, Object.keys(patch).join());
  return (
    <Section title={t("Text")}>
      <textarea value={text.content} onChange={(e) => commit((c) => { c.text!.content = e.target.value; }, 'content')} data-testid="text-content" style={{ marginBottom: 10 }} />
      <div className="field wide">
        <label>{t("Font")}</label>
        <select aria-label={t("Font")} value={text.fontFamily} onChange={(e) => set({ fontFamily: e.target.value })} style={{ fontFamily: `"${text.fontFamily}"` }}>
          {FONTS.map((f) => <option key={f} value={f} style={{ fontFamily: `"${f}"` }}>{f}</option>)}
        </select>
      </div>
      <Field label={t("Size")} value={text.fontSize} min={12} max={400} set={edit((c, v) => { c.text!.fontSize = Math.round(v); })} />
      <div className="field wide">
        <label>{t("Style")}</label>
        <div className="toggle-row">
          <button className={`icon-btn ${text.bold ? 'on' : ''}`} onClick={() => set({ bold: !text.bold })} title={t("Bold")}><b>B</b></button>
          <button className={`icon-btn ${text.italic ? 'on' : ''}`} onClick={() => set({ italic: !text.italic })} title={t("Italic")}><i>I</i></button>
          {(['left', 'center', 'right'] as const).map((a) => (
            <button key={a} className={`icon-btn ${text.align === a ? 'on' : ''}`} onClick={() => set({ align: a })} title={t("Align {a}", { a: a })} style={{ fontSize: 10 }}>{a[0].toUpperCase()}</button>
          ))}
        </div>
      </div>
      <div className="field wide"><label>{t("Color")}</label><input type="color" aria-label={t("Text colour")} value={text.color} onChange={(e) => set({ color: e.target.value })} /></div>
      <div className="field wide"><label>{t("Outline")}</label><input type="color" aria-label={t("Outline colour")} value={text.strokeColor} onChange={(e) => set({ strokeColor: e.target.value })} /></div>
      <Field label={t("Width")} value={text.strokeWidth} min={0} max={30} set={edit((c, v) => { c.text!.strokeWidth = Math.round(v); })} />
      <div className="field wide">
        <label>{t("Background")}</label>
        <div className="toggle-row" style={{ alignItems: 'center' }}>
          <input type="checkbox" checked={!!text.background} onChange={(e) => set({ background: e.target.checked ? '#000000' : null })} aria-label={t("Background")} />
          {text.background && <input type="color" aria-label={t("Background colour")} value={text.background} onChange={(e) => set({ background: e.target.value })} />}
        </div>
      </div>
      <div className="field wide">
        <label>{t("Shadow")}</label>
        <input type="checkbox" checked={text.shadow} onChange={(e) => set({ shadow: e.target.checked })} aria-label={t("Shadow")} />
      </div>
    </Section>
  );
}

let voiceCache: Promise<{ id: string; name: string; lang: string }[]> | null = null;

function VoiceOverSection({ clipId }: { clipId: string }) {
  const [voices, setVoices] = useState<{ id: string; name: string; lang: string }[] | null>(null);
  const [voice, setVoice] = useState('');
  const [rate, setRate] = useState(1);
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(false);
  const load = () => {
    voiceCache ??= api.ttsVoices().catch(() => []);
    void voiceCache.then((v) => {
      setVoices(v);
      setVoice((cur) => cur || (v.find((x) => /^en/i.test(x.lang)) ?? v[0])?.id || '');
    });
  };
  useEffect(load, []);
  return (
    <Section title={t("Voice-over")}>
      {voices && voices.length === 0 ? (
        <div className="note">{t("No voices found on this computer.")}</div>
      ) : (
        <>
          <div className="field wide">
            <label>{t("Voice")}</label>
            <select aria-label={t("Voice")} value={voice} onChange={(e) => setVoice(e.target.value)} data-testid="tts-voice">
              {voices?.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
          </div>
          <div className="field">
            <label>{t("Speed")}</label>
            <input type="range" min={50} max={200} value={rate * 100} onChange={(e) => setRate(Number(e.target.value) / 100)} />
            <span className="note">{rate.toFixed(2)}x</span>
          </div>
          <button className="btn" disabled={busy || !voices} onClick={async () => { setBusy(true); await A.makeVoiceOver(clipId, voice, rate); setBusy(false); }} data-testid="tts-make">
            {busy ? t("Speaking…") : t("Read this text aloud")}
          </button>
          <div className="note">{t("✦ natural voices run offline on this computer; the others are your computer's built-in voices.")}</div>
        </>
      )}
      <button className="btn ghost" style={{ marginTop: 6 }} onClick={() => setMore(!more)} data-testid="natural-voices">{more ? '▾' : '▸'} {t("Natural voices (offline)")}</button>
      {more && <NaturalVoices onChange={(id) => { voiceCache = null; load(); if (id) setVoice(`piper:${id}`); }} />}
    </Section>
  );
}

/** Download natural offline voices (Piper). The voice program is downloaded once, with the first voice. */
function NaturalVoices({ onChange }: { onChange: (readyId?: string) => void }) {
  type St = Awaited<ReturnType<typeof api.piperStatus>>;
  const [st, setSt] = useState<St | null>(null);
  const [job, setJob] = useState<{ id: string; p: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const refresh = () => void api.piperStatus().then(setSt);
  useEffect(refresh, []);
  useEffect(() => api.onProgress((ch, p, info) => { if (ch === 'piper' && info) setJob({ id: info, p }); }), []);
  if (!st) return <div className="note"><span className="spinner" /></div>;
  if (!st.supported) return <div className="note">{t("Natural voices aren't available for this kind of computer yet.")}</div>;
  const get = async (id: string) => {
    setErr(null);
    setJob({ id, p: 0 });
    try {
      await api.piperDownload(id);
      onChange(id);
    } catch (e) {
      const m = String((e as Error).message).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
      if (m !== 'cancelled') setErr(m);
    } finally {
      setJob(null);
      refresh();
    }
  };
  return (
    <div className="natural-voices" data-testid="natural-list">
      {!st.program && <div className="note">{t("The first voice also downloads the voice program (about 25 MB). It runs as a separate program and includes espeak-ng (GPL-3.0) for pronunciation.")}</div>}
      {st.voices.map((v) => (
        <div key={v.id} className="nv-row">
          <span className="nv-name">{v.name} <span className="note">{new Intl.DisplayNames([document.documentElement.lang || 'en'], { type: 'language' }).of(v.lang) ?? v.lang}</span></span>
          {job?.id === v.id ? (
            <>
              <div className="progress" style={{ flex: 1 }}><div style={{ width: `${Math.round(job.p * 100)}%` }} /></div>
              <button className="btn ghost" onClick={() => void api.piperCancel()} aria-label={t("Cancel")}>×</button>
            </>
          ) : v.ready ? (
            <button className="btn ghost" title={t("Remove this voice")} onClick={async () => { await api.piperRemove(v.id); refresh(); onChange(); }} data-testid={`nv-remove-${v.id}`}>✓ 🗑</button>
          ) : (
            <button className="btn" disabled={!!job} onClick={() => void get(v.id)} data-testid={`nv-get-${v.id}`}>{t("Download")} · {v.mb} MB</button>
          )}
        </div>
      ))}
      {err && <div className="error-box">{err}</div>}
    </div>
  );
}

/** Age & figure: face retouch and body shape, from landmarks tracked once per clip. */
function LookSection({ p, clip, edit, commit }: { p: Project; clip: Clip; edit: Edit; commit: Commit }) {
  const asset = assetOf(p, clip)!;
  const [job, setJob] = useState<{ kind: 'face' | 'pose'; p: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const cancelRef = useRef(false);
  const track = async (kind: 'face' | 'pose') => {
    setErr(null);
    cancelRef.current = false;
    setJob({ kind, p: 0 });
    try {
      useStore.getState().patchAsset(await trackClip(p.id, asset, kind, (x) => setJob({ kind, p: x }), () => cancelRef.current));
    } catch (e) {
      if ((e as Error).message !== 'cancelled') setErr(String((e as Error).message).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
    } finally {
      setJob(null);
    }
  };
  const r = clip.retouch ?? NO_RETOUCH;
  const f = clip.figure ?? NO_FIGURE;
  const setR = (k: keyof typeof NO_RETOUCH) => edit((c, v) => { c.retouch = { ...(c.retouch ?? NO_RETOUCH), [k]: v }; });
  const setF = (k: keyof typeof NO_FIGURE) => edit((c, v) => { c.figure = { ...(c.figure ?? NO_FIGURE), [k]: v }; });
  const pct = { display: (v: number) => v * 100, parse: (v: number) => v / 100 };
  const busy = (kind: 'face' | 'pose') =>
    job?.kind === kind ? (
      <>
        <div className="progress"><div style={{ width: `${Math.round(job.p * 100)}%` }} /></div>
        <div className="note">{kind === 'face' ? t("Finding the face in every frame… {pct}%", { pct: Math.round(job.p * 100) }) : t("Finding the body in every frame… {pct}%", { pct: Math.round(job.p * 100) })}</div>
        <button className="btn" onClick={() => (cancelRef.current = true)}>{t("Cancel")}</button>
      </>
    ) : null;
  return (
    <>
      <Section title={t("Face")} onReset={asset.variants?.face ? () => commit((c) => { delete c.retouch; }) : undefined}>
        {!asset.variants?.face ? (
          busy('face') ?? <button className="btn primary" disabled={!!job} onClick={() => void track('face')} data-testid="track-face">{t("Find the face (once per clip)")}</button>
        ) : (
          <>
            <Field label={t("Smooth skin")} value={r.smooth} min={0} max={100} {...pct} set={setR('smooth')} testId="rt-smooth" />
            <Field label={t("Slim face")} value={r.slimFace} min={0} max={100} {...pct} set={setR('slimFace')} testId="rt-slim" />
            <Field label={t("Bigger eyes")} value={r.eyes} min={0} max={100} {...pct} set={setR('eyes')} testId="rt-eyes" />
            <Field label={t("Whiten teeth")} value={r.whiten} min={0} max={100} {...pct} set={setR('whiten')} testId="rt-whiten" />
          </>
        )}
      </Section>
      <Section title={t("Body shape")} onReset={asset.variants?.pose ? () => commit((c) => { delete c.figure; }) : undefined}>
        {!asset.variants?.pose ? (
          busy('pose') ?? <button className="btn primary" disabled={!!job} onClick={() => void track('pose')} data-testid="track-pose">{t("Find the body (once per clip)")}</button>
        ) : (
          <>
            <Field label={t("Slim waist")} value={f.waist} min={0} max={100} {...pct} set={setF('waist')} testId="fg-waist" />
            <Field label={t("Longer legs")} value={f.legs} min={0} max={100} {...pct} set={setF('legs')} testId="fg-legs" />
          </>
        )}
      </Section>
      {clip.stabilize && (hasRetouch(clip.retouch) || hasFigure(clip.figure)) && <div className="insp-section note">{t("Retouch and body shape are paused while Stabilize is on.")}</div>}
      {err && <div className="insp-section"><div className="error-box">{err}</div></div>}
      <div className="insp-section note">{t("Runs on this computer. Gentle settings look natural; strong ones can bend the background near the person.")}</div>
    </>
  );
}

/** Magic eraser: oval areas filled from the clip's empty-scene picture or from their surroundings. */
function EraserSection({ p, clip, commit, edit }: { p: Project; clip: Clip; commit: Commit; edit: Edit }) {
  const asset = assetOf(p, clip)!;
  const [busy, setBusy] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const areas = clip.erase ?? [];
  const isVideo = asset.kind === 'video';
  const [model, setModel] = useState<{ ready: boolean; mb: number } | null>(null);
  // the AI method is off until its model's training-data licence is cleared (see electron/inpaint.ts)
  const [aiEraser, setAiEraser] = useState(false);
  useEffect(() => void api.policy().then((x) => setAiEraser(x.aiEraser)).catch(() => {}), []);
  const [dl, setDl] = useState<number | null>(null);
  const [ai, setAi] = useState<number | null>(null);
  const cancelAi = useRef(false);
  useEffect(() => api.onProgress((ch, x) => { if (ch === 'plate') setBusy(x); if (ch === 'inpaint-model') setDl(x); }), []);
  useEffect(() => { void api.inpaintStatus().then(setModel); }, []);
  const aiList = aiAreas(clip);
  const aiDone = aiList.length > 0 && clip.eraseBaked?.key === eraseKey(aiList);
  const download = async () => {
    setErr(null);
    setDl(0);
    try {
      await api.inpaintDownload();
      setModel(await api.inpaintStatus());
    } catch (e) {
      setErr(String((e as Error).message).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
    } finally {
      setDl(null);
    }
  };
  const processAi = async () => {
    setErr(null);
    cancelAi.current = false;
    setAi(0);
    try {
      const baked = await processClip(p.id, asset, aiList, setAi, () => cancelAi.current);
      commit((c) => { c.eraseBaked = baked; });
    } catch (e) {
      if ((e as Error).message !== 'cancelled') setErr(String((e as Error).message).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
    } finally {
      setAi(null);
    }
  };
  const ensurePlate = async () => {
    if (asset.variants?.plate || !isVideo) return true;
    setErr(null);
    setBusy(0);
    try {
      useStore.getState().patchAsset(await api.makePlate(p.id, asset));
      return true;
    } catch (e) {
      setErr(String((e as Error).message).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
      return false;
    } finally {
      setBusy(null);
    }
  };
  const add = async () => {
    const method = isVideo ? 'plate' : 'fill';
    const area = newEraseArea(method);
    commit((c) => { c.erase = [...(c.erase ?? []), area]; });
    if (method === 'plate') await ensurePlate();
  };
  const setArea = (id: string, k: 'x' | 'y' | 'w' | 'h' | 'feather') => edit((c, v) => { c.erase = (c.erase ?? []).map((a) => (a.id === id ? { ...a, [k]: v } : a)); });
  const setMethod = async (id: string, m: EraseArea['method']) => {
    commit((c) => { c.erase = (c.erase ?? []).map((a) => (a.id === id ? { ...a, method: m } : a)); });
    if (m === 'plate') await ensurePlate();
  };
  const pct = { display: (v: number) => v * 100, parse: (v: number) => v / 100 };
  return (
    <Section title={t("Magic eraser")} onReset={areas.length ? () => commit((c) => { delete c.erase; }) : undefined}>
      <div className="note" style={{ marginBottom: 8 }}>
        
        {t("Cover what you want gone with an oval.")} <b>{t("Clean plate")}</b>  {t("fills it from the empty scene (for people or things passing through a shot on a still camera).")} <b>{t("Fill")}</b>  {t("blends it from the surroundings (for still objects and small marks).")}
      </div>
      {areas.map((a, i) => (
        <div key={a.id} className="erase-area" data-testid="erase-area">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
            <b style={{ flex: 1 }}>{t("Area")} {i + 1}</b>
            <select aria-label={t("Area {v0} method", { v0: i + 1 })} value={a.method} onChange={(e) => void setMethod(a.id, e.target.value as EraseArea['method'])} data-testid="erase-method">
              {isVideo && <option value="plate">{t("Clean plate")}</option>}
              <option value="fill">{t("Fill")}</option>
              {(aiEraser || a.method === 'ai') && <option value="ai">{t("AI")}</option>}
            </select>
            <button className="icon-btn" title={t("Remove this area")} aria-label={t("Remove area {v0}", { v0: i + 1 })} onClick={() => commit((c) => { c.erase = (c.erase ?? []).filter((x) => x.id !== a.id); })}><IconTrash /></button>
          </div>
          <Field label="X" value={a.x} min={0} max={100} {...pct} set={setArea(a.id, 'x')} testId="erase-x" />
          <Field label="Y" value={a.y} min={0} max={100} {...pct} set={setArea(a.id, 'y')} testId="erase-y" />
          <Field label={t("Width")} value={a.w} min={1} max={100} {...pct} set={setArea(a.id, 'w')} testId="erase-w" />
          <Field label={t("Height")} value={a.h} min={1} max={100} {...pct} set={setArea(a.id, 'h')} testId="erase-h" />
          <Field label={t("Soft edge")} value={a.feather} min={1} max={100} {...pct} set={setArea(a.id, 'feather')} />
        </div>
      ))}
      {areas.length < MAX_ERASE && <button className="btn" disabled={busy !== null} onClick={() => void add()} data-testid="erase-add">{t("+ Add area")}</button>}
      {busy !== null && (
        <>
          <div className="progress"><div style={{ width: `${Math.round(busy * 100)}%` }} /></div>
          <div className="note">{t("Making the empty scene from the whole clip…")} {Math.round(busy * 100)}%</div>
        </>
      )}
      {aiList.length > 0 && (
        <div className="erase-ai" data-testid="erase-ai">
          {!model?.ready ? (
            dl !== null ? (
              <>
                <div className="progress"><div style={{ width: `${Math.round(dl * 100)}%` }} /></div>
                <div className="note">{t("Downloading the AI eraser…")} {Math.round(dl * 100)}%</div>
              </>
            ) : (
              <button className="btn primary" onClick={() => void download()} data-testid="inpaint-download">{t("Download AI eraser ({mb} MB, once)", { mb: model?.mb ?? 208 })}</button>
            )
          ) : ai !== null ? (
            <>
              <div className="progress"><div style={{ width: `${Math.round(ai * 100)}%` }} /></div>
              <div className="note">{t("Repainting")} {isVideo ? 'every frame' : 'the photo'}… {Math.round(ai * 100)}%</div>
              <button className="btn" onClick={() => (cancelAi.current = true)}>{t("Cancel")}</button>
            </>
          ) : aiDone ? (
            <div className="note" data-testid="inpaint-done">{t("AI areas are processed. Move an area and you'll need to process again.")}</div>
          ) : (
            <>
              <div className="note">{clip.eraseBaked ? t("An AI area changed since it was processed. ") : ''}{t("Until processed, AI areas preview as Fill.")}</div>
              <button className="btn primary" onClick={() => void processAi()} data-testid="inpaint-process">{t("Process with AI")}</button>
            </>
          )}
        </div>
      )}
      {clip.stabilize && areas.length > 0 && <div className="note">{t("The eraser is paused while Stabilize is on.")}</div>}
      {err && <div className="error-box">{err}</div>}
      {areas.length > 0 && <div className="note" style={{ marginTop: 6 }}>{t("Only remove watermarks or logos you have the right to remove.")}</div>}
    </Section>
  );
}

function RemoveBgSection({ p, clip }: { p: Project; clip: Clip }) {
  const asset = assetOf(p, clip)!;
  const [job, setJob] = useState<{ p: number } | null>(null);
  const cancelRef = useRef(false);
  const [err, setErr] = useState<string | null>(null);
  const has = !!asset.variants?.matte;
  const coverNeeded = Math.abs(asset.width / asset.height - p.canvas.width / p.canvas.height) > 0.05;
  const toggle = async (on: boolean) => {
    setErr(null);
    if (!on) return useStore.getState().commit((pp) => updateClip(pp, clip.id, (c) => { delete c.removeBg; }));
    if (!has) {
      cancelRef.current = false;
      setJob({ p: 0 });
      try {
        const next = await makeMatte(p.id, asset, (x) => setJob({ p: x }), () => cancelRef.current);
        useStore.getState().patchAsset(next);
      } catch (e) {
        setJob(null);
        if ((e as Error).message !== 'cancelled') setErr(String((e as Error).message).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
        return;
      }
      setJob(null);
    }
    useStore.getState().commit((pp) => updateClip(pp, clip.id, (c) => { c.removeBg = true; }));
  };
  return (
    <Section title={t("Remove background")}>
      <label className="check">
        <input type="checkbox" checked={!!clip.removeBg} disabled={!!job} onChange={(e) => void toggle(e.target.checked)} data-testid="remove-bg" />
        
        {t("Cut out the person")}
      </label>
      {job && (
        <>
          <div className="progress"><div style={{ width: `${Math.round(job.p * 100)}%` }} /></div>
          <div className="note">{t("Finding the person in every frame…")} {Math.round(job.p * 100)}%</div>
          <button className="btn" onClick={() => (cancelRef.current = true)}>{t("Cancel")}</button>
        </>
      )}
      {clip.removeBg && clip.stabilize && <div className="note">{t("Background removal is paused while Stabilize is on.")}</div>}
      {err && <div className="error-box">{err}</div>}
      {coverNeeded && (
        <button className="btn" style={{ marginTop: 8 }} onClick={() => void A.autoReframe(clip.id)} data-testid="auto-reframe" title={t("Fill the frame and follow the person")}>
          
          {p.canvas.width > p.canvas.height ? t('Auto reframe for landscape') : p.canvas.width === p.canvas.height ? t('Auto reframe for square') : t('Auto reframe for vertical')}
        </button>
      )}
    </Section>
  );
}

const MARKER_COLOURS = ['#f5c542', '#ff6b6b', '#4dabf7', '#51cf66', '#cc5de8'];

/** Markers: name them (chapters), colour them, jump to or remove them; copy the chapters for YouTube. */
function MarkerList() {
  const p = useStore((s) => s.project!);
  const markers = p.markers ?? [];
  const list = chapters(p, projectDuration(p), t('Intro'));
  const yt = youtubeChapters(list);
  const edit = (i: number, patch: Partial<Marker>, coalesce?: string) =>
    useStore.getState().commit((pp) => ({ ...pp, markers: (pp.markers ?? []).map((m, k) => (k === i ? { ...m, ...patch } : m)) }), undefined, coalesce);
  const secs = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;
  return (
    <div className="marker-list" data-testid="marker-list">
      {markers.map((m, i) => (
        <div key={`${m.t}`} className="marker-row" data-testid="marker-row">
          <button className="btn ghost" style={{ height: 24, minWidth: 44, fontFamily: 'var(--font-mono)' }} onClick={() => useStore.getState().setPlayhead(m.t)} title={t("Go to this marker")}>{secs(m.t)}</button>
          <input type="text" value={m.name ?? ''} placeholder={t("Chapter name")} onChange={(e) => edit(i, { name: e.target.value }, `marker-name:${m.t}`)} aria-label={t("Marker name")} data-testid="marker-name" />
          <div className="marker-colours">
            {MARKER_COLOURS.map((c) => <button key={c} className={m.color === c ? 'on' : ''} style={{ background: c }} onClick={() => edit(i, { color: m.color === c ? undefined : c })} aria-label={t("Colour")} />)}
          </div>
          <button className="btn ghost" style={{ height: 24 }} onClick={() => useStore.getState().commit((pp) => ({ ...pp, markers: (pp.markers ?? []).filter((_, k) => k !== i) }))} aria-label={t("Remove marker")}>×</button>
        </div>
      ))}
      {list.length > 0 && (
        <div style={{ marginTop: 8 }}>
          <button className="btn" onClick={() => { void navigator.clipboard.writeText(yt.text); useStore.getState().toast(t("Chapters copied: paste them into the YouTube description."), 'success'); }} data-testid="copy-chapters">{t("Copy YouTube chapters")}</button>
          {yt.problem && <div className="note" style={{ color: 'var(--warning)' }} data-testid="chapters-problem">{t(yt.problem)}</div>}
        </div>
      )}
    </div>
  );
}

/** Pick another shot to match this clip's colour to. */
function MatchColour({ p, clip }: { p: Project; clip: Clip }) {
  const others = p.tracks.flatMap((tr_) => tr_.clips).filter((c) => c.id !== clip.id && c.kind === 'media' && ['video', 'image'].includes(assetOf(p, c)?.kind ?? ''));
  if (!others.length) return null;
  const secs = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;
  return (
    <div className="field wide" style={{ marginTop: 8 }}>
      <label>{t("Match")}</label>
      <select value="" onChange={(e) => e.target.value && void A.matchColour(clip.id, e.target.value)} aria-label={t("Match colour to another shot")} data-testid="match-colour">
        <option value="">{t("Match colour to…")}</option>
        {others.map((c) => <option key={c.id} value={c.id}>{assetOf(p, c)?.name} · {secs(c.startMs)}</option>)}
      </select>
    </div>
  );
}

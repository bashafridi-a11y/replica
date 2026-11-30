import type { ReactNode } from 'react';
import { assetOf, findClip, updateClip } from '../../shared/timeline';
import { ASPECTS, Clip, Project, TextStyle } from '../../shared/types';
import * as A from '../lib/actions';
import { FONTS } from '../lib/fonts';
import { ratioLabel, shortDuration } from '../lib/format';
import { useStore } from '../lib/store';
import { IconDetach, IconFlipH, IconFlipV, IconRotate, IconTrash, IconUnlink } from './icons';

/** Slider + number. Dragging the slider is one undo step. */
function Field(props: { label: string; value: number; min: number; max: number; step?: number; unit?: string; set: (v: number, mode: 'live' | 'commit', key: string) => void; testId?: string; display?: (v: number) => number; parse?: (v: number) => number }) {
  const { display = (v) => v, parse = (v) => v } = props;
  const s = useStore.getState;
  return (
    <div className="field">
      <label>{props.label}</label>
      <input
        type="range"
        min={props.min}
        max={props.max}
        step={props.step ?? 1}
        value={display(props.value)}
        onPointerDown={() => s().begin()}
        onPointerUp={() => s().end()}
        onChange={(e) => {
          const v = parse(Number(e.target.value));
          props.set(v, s().gestureBase ? 'live' : 'commit', props.label);
        }}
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

function Section({ title, children, onReset }: { title: string; children: ReactNode; onReset?: () => void }) {
  return (
    <div className="insp-section">
      <h4>
        {title}
        {onReset && <button className="btn ghost" style={{ height: 22, padding: '0 6px', fontSize: 11 }} onClick={onReset}>Reset</button>}
      </h4>
      {children}
    </div>
  );
}

export function Inspector() {
  const project = useStore((s) => s.project!);
  const selection = useStore((s) => s.selection);
  if (selection.length > 1) {
    return (
      <aside className="inspector">
        <div className="insp-head">{selection.length} clips selected</div>
        <div className="insp-section">
          <button className="btn danger" onClick={A.remove}><IconTrash /> Delete all</button>
        </div>
      </aside>
    );
  }
  const hit = selection[0] ? findClip(project, selection[0]) : null;
  if (!hit) return <aside className="inspector"><ProjectSettings p={project} /></aside>;
  return <aside className="inspector"><ClipInspector p={project} clip={hit.clip} trackKind={hit.track.kind} /></aside>;
}

function ProjectSettings({ p }: { p: Project }) {
  const setCanvas = (w: number, h: number) => A.updateProject((pp) => ({ ...pp, canvas: { ...pp.canvas, width: w, height: h } }));
  return (
    <>
      <div className="insp-head">Project</div>
      <Section title="Canvas">
        <div className="chips" style={{ marginBottom: 12 }}>
          {ASPECTS.map((a) => (
            <button key={a.label} className={`chip ${a.w === p.canvas.width && a.h === p.canvas.height ? 'on' : ''}`} onClick={() => setCanvas(a.w, a.h)} style={{ minWidth: 48, padding: '6px 8px' }}>
              {a.label}
            </button>
          ))}
        </div>
        <div className="field wide"><label>Size</label><span className="note">{p.canvas.width} × {p.canvas.height} ({ratioLabel(p.canvas.width, p.canvas.height)})</span></div>
        <div className="field wide">
          <label>Frame rate</label>
          <select value={p.canvas.fps} onChange={(e) => A.updateProject((pp) => ({ ...pp, canvas: { ...pp.canvas, fps: Number(e.target.value) } }))}>
            {[24, 25, 30, 50, 60].map((f) => <option key={f} value={f}>{f} fps</option>)}
          </select>
        </div>
        <div className="field wide">
          <label>Background</label>
          <input type="color" value={p.canvas.background} onChange={(e) => A.updateProject((pp) => ({ ...pp, canvas: { ...pp.canvas, background: e.target.value } }))} />
        </div>
      </Section>
      <div className="insp-empty">Select a clip on the timeline to edit it.</div>
    </>
  );
}

function ClipInspector({ p, clip, trackKind }: { p: Project; clip: Clip; trackKind: string }) {
  const s = useStore.getState;
  const asset = assetOf(p, clip);
  const live = (fn: (c: Clip) => void) => s().live((base) => updateClip(base, clip.id, fn));
  const commit = (fn: (c: Clip) => void, coalesce?: string) => s().commit((base) => updateClip(base, clip.id, fn), undefined, coalesce && `${clip.id}:${coalesce}`);
  const edit = (fn: (c: Clip, v: number) => void) => (v: number, mode: 'live' | 'commit', key: string) =>
    mode === 'live' ? live((c) => fn(c, v)) : commit((c) => fn(c, v), key);
  const isAudio = trackKind === 'audio' || clip.audioOnly || asset?.kind === 'audio';
  const hasVisual = clip.kind === 'text' || (!isAudio && !!asset?.hasVideo);
  const hasSound = clip.kind === 'media' && !!asset?.hasAudio;
  const title = clip.kind === 'text' ? 'Text' : isAudio ? 'Audio' : asset?.kind === 'image' ? 'Photo' : 'Video';
  const t = clip.transform;
  return (
    <>
      <div className="insp-head">
        <span>{title}</span>
        <span className="note">{shortDuration(clip.durationMs)}</span>
      </div>
      {clip.kind === 'text' && clip.text && <TextSection text={clip.text} commit={commit} edit={edit} />}
      {hasVisual && (
        <Section title="Transform" onReset={() => commit((c) => { c.transform = { x: 0, y: 0, scale: 1, rotation: 0, flipH: false, flipV: false }; })}>
          <Field label="Scale" value={t.scale} min={1} max={500} unit="%" display={(v) => v * 100} parse={(v) => v / 100} set={edit((c, v) => { c.transform.scale = v; })} testId="scale" />
          <Field label="X" value={t.x} min={-p.canvas.width} max={p.canvas.width} set={edit((c, v) => { c.transform.x = Math.round(v); })} />
          <Field label="Y" value={t.y} min={-p.canvas.height} max={p.canvas.height} set={edit((c, v) => { c.transform.y = Math.round(v); })} />
          <Field label="Rotate" value={t.rotation} min={-180} max={180} set={edit((c, v) => { c.transform.rotation = v; })} />
          <div className="toggle-row">
            <button className={`icon-btn ${t.flipH ? 'on' : ''}`} title="Flip horizontally" onClick={() => commit((c) => { c.transform.flipH = !c.transform.flipH; })}><IconFlipH /></button>
            <button className={`icon-btn ${t.flipV ? 'on' : ''}`} title="Flip vertically" onClick={() => commit((c) => { c.transform.flipV = !c.transform.flipV; })}><IconFlipV /></button>
            <button className="icon-btn" title="Rotate 90°" onClick={() => commit((c) => { c.transform.rotation = ((c.transform.rotation + 90 + 180) % 360) - 180; })}><IconRotate /></button>
          </div>
        </Section>
      )}
      {hasVisual && (
        <Section title="Opacity">
          <Field label="Opacity" value={clip.opacity} min={0} max={100} display={(v) => v * 100} parse={(v) => Math.min(1, v / 100)} set={edit((c, v) => { c.opacity = v; })} />
        </Section>
      )}
      {hasVisual && clip.kind === 'media' && (
        <Section title="Crop" onReset={() => commit((c) => { c.crop = { l: 0, t: 0, r: 0, b: 0 }; })}>
          {(['l', 't', 'r', 'b'] as const).map((k) => (
            <Field
              key={k}
              label={{ l: 'Left', t: 'Top', r: 'Right', b: 'Bottom' }[k]}
              value={clip.crop[k]}
              min={0}
              max={45}
              display={(v) => v * 100}
              parse={(v) => Math.min(0.45, v / 100)}
              set={edit((c, v) => { c.crop[k] = v; })}
            />
          ))}
        </Section>
      )}
      {hasSound && (
        <Section title="Audio">
          <Field label="Volume" value={clip.volume} min={0} max={200} display={(v) => v * 100} parse={(v) => Math.min(2, v / 100)} set={edit((c, v) => { c.volume = v; })} testId="volume" />
          <Field label="Fade in" value={clip.fadeInMs} min={0} max={Math.min(10000, clip.durationMs)} step={100} display={(v) => v / 1000} parse={(v) => v * 1000} set={edit((c, v) => { c.fadeInMs = Math.min(v, c.durationMs); })} />
          <Field label="Fade out" value={clip.fadeOutMs} min={0} max={Math.min(10000, clip.durationMs)} step={100} display={(v) => v / 1000} parse={(v) => v * 1000} set={edit((c, v) => { c.fadeOutMs = Math.min(v, c.durationMs); })} />
          <div className="toggle-row">
            {!isAudio && asset?.kind === 'video' && !clip.linkId && <button className="btn" onClick={A.detachAudio}><IconDetach /> Extract audio</button>}
            {clip.linkId && <button className="btn" onClick={A.unlinkSel}><IconUnlink /> Unlink</button>}
          </div>
        </Section>
      )}
      {asset && (
        <Section title="Source">
          <div className="note" style={{ wordBreak: 'break-all' }}>{asset.name}</div>
          <div className="note">{asset.kind !== 'audio' && `${asset.width}×${asset.height} · `}{asset.codec}{asset.proxyPath ? ' · using proxy' : ''}</div>
        </Section>
      )}
    </>
  );
}

function TextSection({ text, commit, edit }: {
  text: TextStyle;
  commit: (fn: (c: Clip) => void, coalesce?: string) => void;
  edit: (fn: (c: Clip, v: number) => void) => (v: number, mode: 'live' | 'commit', key: string) => void;
}) {
  const set = (patch: Partial<TextStyle>) => commit((c) => { Object.assign(c.text!, patch); }, Object.keys(patch).join());
  return (
    <Section title="Text">
      <textarea
        value={text.content}
        onChange={(e) => commit((c) => { c.text!.content = e.target.value; }, 'content')}
        data-testid="text-content"
        style={{ marginBottom: 10 }}
      />
      <div className="field wide">
        <label>Font</label>
        <select value={text.fontFamily} onChange={(e) => set({ fontFamily: e.target.value })} style={{ fontFamily: `"${text.fontFamily}"` }}>
          {FONTS.map((f) => <option key={f} value={f} style={{ fontFamily: `"${f}"` }}>{f}</option>)}
        </select>
      </div>
      <Field label="Size" value={text.fontSize} min={12} max={400} set={edit((c, v) => { c.text!.fontSize = Math.round(v); })} />
      <div className="field wide">
        <label>Style</label>
        <div className="toggle-row">
          <button className={`icon-btn ${text.bold ? 'on' : ''}`} onClick={() => set({ bold: !text.bold })} title="Bold"><b>B</b></button>
          <button className={`icon-btn ${text.italic ? 'on' : ''}`} onClick={() => set({ italic: !text.italic })} title="Italic"><i>I</i></button>
          {(['left', 'center', 'right'] as const).map((a) => (
            <button key={a} className={`icon-btn ${text.align === a ? 'on' : ''}`} onClick={() => set({ align: a })} title={`Align ${a}`} style={{ fontSize: 10 }}>{a[0].toUpperCase()}</button>
          ))}
        </div>
      </div>
      <div className="field wide"><label>Color</label><input type="color" value={text.color} onChange={(e) => set({ color: e.target.value })} /></div>
      <div className="field wide">
        <label>Outline</label>
        <div className="toggle-row" style={{ alignItems: 'center' }}>
          <input type="color" value={text.strokeColor} onChange={(e) => set({ strokeColor: e.target.value })} />
        </div>
      </div>
      <Field label="Width" value={text.strokeWidth} min={0} max={30} set={edit((c, v) => { c.text!.strokeWidth = Math.round(v); })} />
      <div className="field wide">
        <label>Background</label>
        <div className="toggle-row" style={{ alignItems: 'center' }}>
          <input type="checkbox" checked={!!text.background} onChange={(e) => set({ background: e.target.checked ? '#000000' : null })} aria-label="Background" />
          {text.background && <input type="color" value={text.background} onChange={(e) => set({ background: e.target.value })} />}
        </div>
      </div>
      <div className="field wide">
        <label>Shadow</label>
        <input type="checkbox" checked={text.shadow} onChange={(e) => set({ shadow: e.target.checked })} aria-label="Shadow" />
      </div>
    </Section>
  );
}

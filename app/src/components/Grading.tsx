// Curves and colour wheels for the Colour tab. Each drag is live and becomes one undo step.
import { useRef, useState } from 'react';
import { LINEAR, NO_CURVES, NO_WHEELS, puckFromWheel, sampleCurve, wheelFromPuck, type Curves, type Pt, type RGB, type Wheels } from '../../shared/grade';
import { t } from '../lib/i18n';

const CH: { id: keyof Curves; label: string; color: string }[] = [
  { id: 'master', label: 'RGB', color: '#e6e6e6' },
  { id: 'r', label: 'R', color: '#ff5c5c' },
  { id: 'g', label: 'G', color: '#4fd16b' },
  { id: 'b', label: 'B', color: '#5c9dff' },
];
const S = 180; // editor size, px

/** Drag points; click the line to add one; double-click a point to remove it. */
export function CurvesEditor({ value, onChange, onDone }: { value?: Curves; onChange: (c: Curves) => void; onDone: () => void }) {
  const curves = value ?? NO_CURVES;
  const [ch, setCh] = useState<keyof Curves>('master');
  const ref = useRef<SVGSVGElement>(null);
  const pts = curves[ch];
  const samples = sampleCurve(pts, 64);
  const at = (e: { clientX: number; clientY: number }): Pt => {
    const r = ref.current!.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, 1 - (e.clientY - r.top) / r.height))];
  };
  const setPts = (next: Pt[]) => onChange({ ...curves, [ch]: next });
  const drag = (i: number, e: React.PointerEvent) => {
    e.stopPropagation();
    (e.target as Element).setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const [x, y] = at(ev);
      const next = pts.map((p) => [...p] as Pt);
      // the ends move only up and down; the others stay between their neighbours
      const lo = i === 0 ? 0 : next[i - 1][0] + 0.01;
      const hi = i === next.length - 1 ? 1 : next[i + 1][0] - 0.01;
      next[i] = [i === 0 || i === next.length - 1 ? next[i][0] : Math.min(hi, Math.max(lo, x)), y];
      setPts(next);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      onDone();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const add = (e: React.PointerEvent) => {
    const [x] = at(e);
    if (pts.some((p) => Math.abs(p[0] - x) < 0.03)) return;
    const y = samples[Math.round(x * 63)];
    const next = [...pts, [x, y] as Pt].sort((a, b) => a[0] - b[0]);
    setPts(next);
    drag(next.findIndex((p) => p[0] === x), e);
  };
  const color = CH.find((c) => c.id === ch)!.color;
  return (
    <div className="curves" data-testid="curves">
      <div className="seg" style={{ marginBottom: 6 }}>
        {CH.map((c) => <button key={c.id} className={ch === c.id ? 'on' : ''} onClick={() => setCh(c.id)} style={{ color: c.color }} data-testid={`curve-ch-${c.id}`}>{c.label}</button>)}
        <button onClick={() => { onChange({ ...curves, [ch]: LINEAR }); onDone(); }} title={t('Reset this curve')}>↺</button>
      </div>
      <svg ref={ref} width={S} height={S} viewBox="0 0 1 1" preserveAspectRatio="none" className="curve-box" onPointerDown={add} data-testid="curve-box">
        {[0.25, 0.5, 0.75].map((g) => <path key={g} d={`M${g} 0V1M0 ${g}H1`} className="grid" />)}
        <path d="M0 1L1 0" className="diag" />
        <polyline points={[...samples].map((y, i) => `${i / 63},${1 - y}`).join(' ')} fill="none" stroke={color} strokeWidth={0.012} />
        {pts.map((p, i) => (
          <circle key={i} cx={p[0]} cy={1 - p[1]} r={0.035} fill={color} onPointerDown={(e) => drag(i, e)} onDoubleClick={() => { if (i > 0 && i < pts.length - 1) { setPts(pts.filter((_, k) => k !== i)); onDone(); } }} data-testid="curve-point" />
        ))}
      </svg>
    </div>
  );
}

/** Three wheels: drag the dot for the colour push, the slider for brightness. */
export function WheelsEditor({ value, onChange, onDone }: { value?: Wheels; onChange: (w: Wheels) => void; onDone: () => void }) {
  const w = value ?? NO_WHEELS;
  return (
    <div className="wheels" data-testid="wheels">
      {([['lift', t('Shadows')], ['gamma', t('Midtones')], ['gain', t('Highlights')]] as const).map(([k, label]) => (
        <Wheel key={k} label={label} value={w[k]} onChange={(v) => onChange({ ...w, [k]: v })} onDone={onDone} testId={`wheel-${k}`} />
      ))}
    </div>
  );
}

function Wheel({ label, value, onChange, onDone, testId }: { label: string; value: RGB; onChange: (v: RGB) => void; onDone: () => void; testId: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const puck = puckFromWheel(value);
  const R = 34;
  const start = (e: React.PointerEvent) => {
    const move = (ev: { clientX: number; clientY: number }) => {
      const r = ref.current!.getBoundingClientRect();
      const x = (ev.clientX - (r.left + r.width / 2)) / R;
      const y = -(ev.clientY - (r.top + r.height / 2)) / R;
      onChange(wheelFromPuck(Math.atan2(y, x), Math.min(1, Math.hypot(x, y)), puck.brightness));
    };
    move(e);
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      onDone();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  return (
    <div className="wheel">
      <div ref={ref} className="wheel-disc" style={{ width: R * 2, height: R * 2 }} onPointerDown={start} onDoubleClick={() => { onChange([0, 0, 0]); onDone(); }} title={t('Drag to push a colour; double-click to reset')} data-testid={testId}>
        <span className="wheel-dot" style={{ left: R + Math.cos(puck.angle) * puck.dist * R - 5, top: R - Math.sin(puck.angle) * puck.dist * R - 5 }} />
      </div>
      <input type="range" min={-100} max={100} value={Math.round(puck.brightness * 100)} onChange={(e) => onChange(wheelFromPuck(puck.angle, puck.dist, Number(e.target.value) / 100))} onPointerUp={onDone} aria-label={t('{name} brightness', { name: label })} />
      <span className="note">{label}</span>
    </div>
  );
}

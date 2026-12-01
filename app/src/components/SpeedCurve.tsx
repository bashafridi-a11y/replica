import { useRef } from 'react';
import { t } from '../lib/i18n';

const W = 264;
const H = 120;
const PAD = 8;
// speed axis is logarithmic, 0.1x at the bottom to 10x at the top
const yOf = (v: number) => PAD + (1 - (Math.log10(Math.min(10, Math.max(0.1, v))) + 1) / 2) * (H - PAD * 2);
const vOf = (y: number) => 10 ** ((1 - (y - PAD) / (H - PAD * 2)) * 2 - 1);
const xOf = (x: number) => PAD + x * (W - PAD * 2);

type Pt = { x: number; y: number };

/** Drag points up/down (speed) and interior points sideways. Double-click adds, right-click removes. */
export function SpeedCurve({ points, onChange }: { points: Pt[]; onChange: (pts: Pt[], done: boolean) => void }) {
  const svg = useRef<SVGSVGElement>(null);
  const toLocal = (e: { clientX: number; clientY: number }) => {
    const r = svg.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  };
  const drag = (i: number) => (e: React.PointerEvent) => {
    e.preventDefault();
    const move = (ev: PointerEvent) => {
      const p = toLocal(ev);
      const next = points.map((pt) => ({ ...pt }));
      const lo = i === 0 ? 0 : next[i - 1].x + 0.02;
      const hi = i === next.length - 1 ? 1 : next[i + 1].x - 0.02;
      if (i !== 0 && i !== next.length - 1) next[i].x = Math.min(hi, Math.max(lo, (p.x - PAD) / (W - PAD * 2)));
      next[i].y = Math.round(vOf(Math.min(H - PAD, Math.max(PAD, p.y))) * 100) / 100;
      points = next;
      onChange(next, false);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      onChange(points, true);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const add = (e: React.MouseEvent) => {
    const p = toLocal(e);
    const x = Math.min(0.98, Math.max(0.02, (p.x - PAD) / (W - PAD * 2)));
    const next = [...points, { x, y: Math.round(vOf(p.y) * 100) / 100 }].sort((a, b) => a.x - b.x);
    onChange(next, false);
    onChange(next, true);
  };
  const remove = (i: number) => (e: React.MouseEvent) => {
    e.preventDefault();
    if (i === 0 || i === points.length - 1) return;
    const next = points.filter((_, j) => j !== i);
    onChange(next, false);
    onChange(next, true);
  };
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${xOf(p.x).toFixed(1)},${yOf(p.y).toFixed(1)}`).join(' ');
  return (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} className="curve" onDoubleClick={add} role="img" aria-label={t("Speed curve")}>
      {[10, 1, 0.1].map((v) => (
        <g key={v}>
          <line x1={PAD} x2={W - PAD} y1={yOf(v)} y2={yOf(v)} className={v === 1 ? 'axis one' : 'axis'} />
          <text x={W - PAD - 2} y={yOf(v) - 3} className="axis-label" textAnchor="end">{v}x</text>
        </g>
      ))}
      <path d={path} className="line" />
      {points.map((p, i) => (
        <circle key={i} cx={xOf(p.x)} cy={yOf(p.y)} r={6} className="pt" onPointerDown={drag(i)} onContextMenu={remove(i)} />
      ))}
    </svg>
  );
}

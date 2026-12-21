import { useId, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { haptic } from './motion';

export type Point = [number, number];

const W = 360;
const H = 180;
const PAD_T = 14;
const PAD_B = 10;

function smoothPath(xy: Array<[number, number]>): string {
  if (xy.length < 2) return '';
  const n = xy.length;
  const d: number[] = [];
  const m: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((xy[i + 1][1] - xy[i][1]) / (xy[i + 1][0] - xy[i][0] || 1));
  m.push(d[0]);
  for (let i = 1; i < n - 1; i++) m.push(d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2);
  m.push(d[n - 2]);
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * a * d[i];
      m[i + 1] = t * b * d[i];
    }
  }
  let out = `M${xy[0][0].toFixed(2)},${xy[0][1].toFixed(2)}`;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = xy[i];
    const [x1, y1] = xy[i + 1];
    const dx = (x1 - x0) / 3;
    out += ` C${(x0 + dx).toFixed(2)},${(y0 + m[i] * dx).toFixed(2)} ${(x1 - dx).toFixed(2)},${(y1 - m[i + 1] * dx).toFixed(2)} ${x1.toFixed(2)},${y1.toFixed(2)}`;
  }
  return out;
}

export function PriceChart({ points, onScrub, version }: { points: Point[]; onScrub: (p: Point | null) => void; version: string }) {
  const id = useId().replace(/:/g, '');
  const ref = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const last = useRef<number | null>(null);
  const geo = useMemo(() => {
    if (points.length < 2) return null;
    const t0 = points[0][0];
    const t1 = points[points.length - 1][0];
    let lo = Infinity;
    let hi = -Infinity;
    for (const [, p] of points) {
      lo = Math.min(lo, p);
      hi = Math.max(hi, p);
    }
    if (hi - lo < hi * 1e-6) {
      hi += hi * 0.001 || 1;
      lo -= lo * 0.001 || 1;
    }
    const xy = points.map(([t, p]) => [((t - t0) / (t1 - t0 || 1)) * W, PAD_T + (1 - (p - lo) / (hi - lo)) * (H - PAD_T - PAD_B)] as [number, number]);
    return { xy, line: smoothPath(xy), base: xy[0][1], up: points[points.length - 1][1] >= points[0][1] };
  }, [points]);

  if (!geo) return <div className="h-[180px]" />;
  const color = geo.up ? 'var(--up)' : 'var(--down)';
  const area = `${geo.line} L${W},${H} L0,${H} Z`;
  const pick = (clientX: number) => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const x = ((clientX - r.left) / r.width) * W;
    let best = 0;
    let dist = Infinity;
    for (let i = 0; i < geo.xy.length; i++) {
      const dd = Math.abs(geo.xy[i][0] - x);
      if (dd < dist) {
        dist = dd;
        best = i;
      }
    }
    if (best !== last.current) {
      last.current = best;
      haptic('tick');
    }
    setHover(best);
    onScrub(points[best]);
  };
  const stop = () => {
    last.current = null;
    setHover(null);
    onScrub(null);
  };
  const hx = hover !== null ? geo.xy[hover][0] : null;
  const hy = hover !== null ? geo.xy[hover][1] : null;
  return (
    <svg
      ref={ref}
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      className="block h-[180px] w-full touch-pan-y select-none"
      role="img"
      aria-label="Price chart"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        pick(e.clientX);
      }}
      onPointerMove={(e) => {
        if (e.pointerType === 'mouse' || e.buttons) pick(e.clientX);
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onPointerLeave={(e) => e.pointerType === 'mouse' && stop()}
    >
      <defs>
        <linearGradient id={`fill-${id}`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" style={{ stopColor: color, stopOpacity: 0.16 }} />
          <stop offset="100%" style={{ stopColor: color, stopOpacity: 0 }} />
        </linearGradient>
      </defs>
      <line x1="0" x2={W} y1={geo.base} y2={geo.base} stroke="var(--line-strong)" strokeWidth="1" strokeDasharray="2 4" vectorEffect="non-scaling-stroke" />
      <motion.path key={`a${version}`} d={area} fill={`url(#fill-${id})`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.6, delay: 0.25 }} />
      <motion.path
        key={`l${version}`}
        d={geo.line}
        fill="none"
        stroke={color}
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
        initial={{ pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
      />
      {hx !== null && hy !== null && (
        <g>
          <line x1={hx} x2={hx} y1="0" y2={H} stroke="var(--ink-3)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
          <circle cx={hx} cy={hy} r="5" fill={color} stroke="var(--sheet)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        </g>
      )}
    </svg>
  );
}

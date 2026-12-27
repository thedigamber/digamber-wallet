import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type ReactNode } from 'react';
import { AnimatePresence, animate, motion, useReducedMotion, type Variants } from 'motion/react';
import { cx } from './kit';
import { haptic } from './motion';

export type SealState = 'idle' | 'checking' | 'ok' | 'bad';

type Point = [number, number];
interface Row {
  id: string;
  el: HTMLElement;
  value: string;
  length: number;
}
interface SealGroup {
  state: SealState;
  join: (id: string, el: HTMLElement) => () => void;
  report: (id: string, value: string, length: number) => void;
}

const MID = 60;
const SIDES = [3, 4, 5, 0, 1, 2];
const STEEL: Array<[string, string]> = [
  ['#e9bf66', '#d0a044'],
  ['#d3a348', '#b98932'],
  ['#b88730', '#99701f'],
  ['#c5953a', '#a67a26'],
  ['#e0b356', '#c6973c'],
  ['#f8dd9d', '#e6bc62'],
];
const STEP = 0.05;
const D_PATH = 'M47 40 H60 C73 40 80 48 80 60 C80 72 73 80 60 80 H47 Z';

const corner = (r: number, i: number): Point => {
  const a = (i * Math.PI) / 3;
  return [MID + r * Math.sin(a), MID - r * Math.cos(a)];
};
const between = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const shape = (points: Point[]) => `M${points.map((p) => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`).join('L')}Z`;
const hexagon = (r: number) => shape([0, 1, 2, 3, 4, 5].map((i) => corner(r, i)));
const percent = (v: number) => `${((v / 120) * 100).toFixed(2)}%`;
const heart = (side: number): Point => {
  const [a, b] = [corner(45, side), corner(45, side + 1)];
  return [(a[0] + b[0] + MID) / 3, (a[1] + b[1] + MID) / 3];
};
const facet = (side: number) => {
  const g = heart(side);
  return shape([corner(45, side), corner(45, side + 1), [MID, MID] as Point].map((p) => between(p, g, 0.024)));
};
const latch = (side: number) => {
  const outer = [corner(55, side), corner(55, side + 1)];
  const inner = [corner(50.4, side), corner(50.4, side + 1)];
  return shape([between(outer[0], outer[1], 0.065), between(outer[0], outer[1], 0.935), between(inner[0], inner[1], 0.945), between(inner[0], inner[1], 0.055)]);
};
const inward = (side: number): Point => {
  const g = heart(side);
  const d = Math.hypot(MID - g[0], MID - g[1]) || 1;
  return [(MID - g[0]) / d, (MID - g[1]) / d];
};

const HEX = hexagon(45);
const TRACK = hexagon(52.7);
const CORE = hexagon(41);
const CLIP = `polygon(${[0, 1, 2, 3, 4, 5].map((i) => corner(45.2, i).map(percent).join(' ')).join(',')})`;

const Group = createContext<SealGroup | null>(null);

function reveal(group: HTMLElement, row: HTMLElement) {
  let port: HTMLElement | null = row.parentElement;
  while (port && !(/(auto|scroll)/.test(getComputedStyle(port).overflowY) && port.scrollHeight > port.clientHeight + 1)) port = port.parentElement;
  const page = document.scrollingElement as HTMLElement | null;
  const box = port ?? page;
  if (!box) return;
  const seen = window.visualViewport?.height ?? window.innerHeight;
  const inner = port ? port.getBoundingClientRect() : null;
  const top = inner ? inner.top : 68;
  const foot = port?.querySelector<HTMLElement>('[data-foot]');
  const cover = foot && getComputedStyle(foot).position === 'sticky' ? foot.getBoundingClientRect().top : Infinity;
  const bottom = inner ? Math.min(inner.bottom, cover, seen) : seen - (window.innerWidth < 1024 && seen > window.innerHeight * 0.75 ? 92 : 12);
  const g = group.getBoundingClientRect();
  const r = row.getBoundingClientRect();
  const low = r.bottom + (group === row ? 12 : 34) - bottom;
  const high = g.top - (group === row ? 14 : 6) - top;
  const by = low > 0 ? low : high < 0 ? Math.max(high, low) : 0;
  if (Math.abs(by) < 2) return;
  const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  box.scrollBy({ top: by, behavior: calm ? 'auto' : 'smooth' });
}

type Flight = { x: number; y: number };

function Piece({
  index,
  on,
  delay,
  fall,
  calm,
  open,
  d,
  fill,
  from,
  onLand,
}: {
  index: number;
  on: boolean;
  delay: number;
  fall: boolean;
  calm: boolean;
  open: boolean;
  d: string;
  fill: ReactNode;
  from: (index: number) => Flight;
  onLand: (index: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const shine = useRef<SVGPathElement>(null);
  const was = useRef(on);
  const opened = useRef(false);
  const side = SIDES[index];
  const [gx, gy] = heart(side);
  const now = useRef({ from, onLand, delay, fall });
  now.current = { from, onLand, delay, fall };

  useLayoutEffect(() => {
    const el = box.current;
    if (!el || was.current === on) return undefined;
    was.current = on;
    const { delay: wait, fall: falling } = now.current;
    el.style.transformOrigin = `${percent(gx)} ${percent(gy)}`;
    if (calm) {
      const quiet = animate(el, { opacity: on ? 1 : 0, x: 0, y: 0, scale: 1, rotate: 0 }, { duration: 0.16 });
      if (on) now.current.onLand(index);
      return () => quiet.stop();
    }
    if (on) {
      const start = now.current.from(index);
      const run = animate(
        el,
        { x: [start.x, 0], y: [start.y, 0], scale: [0.3, 1], rotate: [(index - 2.5) * -26, 0], opacity: [0, 1] },
        {
          x: { duration: 0.34, delay: wait, ease: [0.3, 0, 0.2, 1] },
          y: { type: 'spring', stiffness: 330, damping: 23, mass: 0.85, delay: wait },
          scale: { duration: 0.32, delay: wait, ease: [0.2, 0.7, 0.2, 1] },
          rotate: { duration: 0.36, delay: wait, ease: [0.2, 0.7, 0.2, 1] },
          opacity: { duration: 0.1, delay: wait },
        },
      );
      const landed = window.setTimeout(() => {
        now.current.onLand(index);
        if (shine.current) animate(shine.current, { opacity: [0.7, 0] }, { duration: 0.42, ease: 'easeOut' });
      }, (wait + 0.2) * 1000);
      return () => {
        window.clearTimeout(landed);
        run.stop();
      };
    }
    if (falling) {
      const lean = index - 2.5;
      const run = animate(
        el,
        { x: lean * 13, y: 74 + (index % 3) * 16, rotate: lean * 24 + (index % 2 ? 18 : -18), scale: 0.86, opacity: 0 },
        { duration: 0.52, delay: 0.2 + ((index * 5) % 6) * 0.03, ease: [0.55, 0, 0.9, 0.5] },
      );
      return () => run.stop();
    }
    const back = now.current.from(index);
    const run = animate(el, { x: back.x * 0.7, y: back.y * 0.7, scale: 0.34, rotate: 0, opacity: 0 }, { duration: 0.2, ease: [0.5, 0, 0.8, 0.4] });
    return () => run.stop();
  }, [on, calm, gx, gy, index]);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    if (!open) {
      if (opened.current) animate(el, { rotate: 0, scale: 1, x: 0, y: 0, opacity: was.current ? 1 : 0 }, { duration: 0 });
      opened.current = false;
      return undefined;
    }
    opened.current = true;
    const [px, py] = corner(45, side);
    el.style.transformOrigin = `${percent(px)} ${percent(py)}`;
    if (calm) {
      const quiet = animate(el, { opacity: 0 }, { duration: 0.16 });
      return () => quiet.stop();
    }
    const run = animate(el, { rotate: -61, x: 0, y: 0, scale: 1, opacity: 1 }, { duration: 0.62, delay: 0.2 + index * 0.012, ease: [0.66, 0, 0.16, 1] });
    return () => run.stop();
  }, [open, calm, index, side]);

  return (
    <div ref={box} className="absolute inset-0" style={{ opacity: on ? 1 : 0, willChange: 'transform, opacity' }}>
      <svg viewBox="0 0 120 120" className="h-full w-full overflow-visible" aria-hidden="true">
        <g>{fill}</g>
        <path ref={shine} d={d} fill="#fff" opacity="0" />
      </svg>
    </div>
  );
}

export function Seal({
  size = 124,
  facets,
  latches,
  sealed,
  state,
  from,
  className,
}: {
  size?: number;
  facets: number;
  latches: number | null;
  sealed: boolean;
  state: SealState;
  from?: (part: 'facet' | 'latch', index: number) => Flight;
  className?: string;
}) {
  const id = `cs${useId().replace(/:/g, '')}`;
  const calm = useReducedMotion() ?? false;
  const body = useRef<HTMLDivElement>(null);
  const sweep = useRef<HTMLDivElement>(null);
  const ripple = useRef<SVGPathElement>(null);
  const before = useRef({ facets, latches: latches ?? 0 });
  const [lit, setLit] = useState<number[]>(() => (latches === null ? SIDES.slice(0, facets).map((_, i) => i) : []));
  const open = state === 'ok';
  const bad = state === 'bad';
  const checking = state === 'checking';
  const own = latches !== null;

  const facetStart = before.current.facets;
  const latchStart = before.current.latches;
  useEffect(() => {
    before.current = { facets, latches: latches ?? 0 };
  }, [facets, latches]);

  const start = useCallback((part: 'facet' | 'latch') => (i: number): Flight => from?.(part, i) ?? { x: (i - 2.5) * 34, y: size * 0.8 }, [from, size]);
  const land = useCallback(
    (i: number) => {
      setLit((l) => (l.includes(i) ? l : [...l, i]));
      if (calm || !body.current) return;
      const [x, y] = inward(SIDES[i]);
      animate(body.current, { x: [0, x * 2.6, 0], y: [0, y * 2.6, 0] }, { duration: 0.26, ease: 'easeOut' });
    },
    [calm],
  );

  useEffect(() => {
    if (!own) setLit((l) => (l.some((i) => i >= facets) ? l.filter((i) => i < facets) : l));
  }, [facets, own]);

  useEffect(() => {
    if (!sealed || open || calm || !sweep.current) return undefined;
    const run = animate(sweep.current, { x: ['-130%', '130%'] }, { duration: 0.75, delay: 0.55, ease: [0.4, 0, 0.3, 1] });
    return () => run.stop();
  }, [sealed, open, calm]);

  useEffect(() => {
    if (!bad || calm || !body.current) return undefined;
    const run = animate(body.current, { x: [0, -8, 7, -5, 3, 0] }, { duration: 0.38, ease: 'easeInOut' });
    return () => run.stop();
  }, [bad, calm]);

  useEffect(() => {
    if (!open || calm || !body.current) return undefined;
    const press = animate(body.current, { scale: [1, 0.95, 1.035, 1] }, { duration: 0.8, times: [0, 0.2, 0.68, 1], ease: 'easeInOut' });
    const wave = ripple.current ? animate(ripple.current, { opacity: [0.75, 0], scale: [1, 1.42] }, { duration: 0.8, delay: 0.42, ease: [0.2, 0.7, 0.3, 1] }) : null;
    return () => {
      press.stop();
      wave?.stop();
    };
  }, [open, calm]);

  const marked = sealed && !open && !bad;
  const drawn = calm ? { duration: 0.01 } : undefined;

  return (
    <div className={cx('relative shrink-0', className)} style={{ width: size, height: size }} aria-hidden="true" data-seal={open ? 'ok' : checking ? 'checking' : bad ? 'bad' : sealed ? 'sealed' : 'idle'} data-facets={facets} data-latches={latches ?? ''}>
      <div ref={body} className="absolute inset-0">
        <svg viewBox="0 0 120 120" className="absolute inset-0 h-full w-full overflow-visible">
          <defs>
            {STEEL.map(([a, b], side) => {
              const [x, y] = heart(side);
              return (
                <linearGradient key={side} id={`${id}f${side}`} gradientUnits="userSpaceOnUse" x1={MID} y1={MID} x2={MID + (x - MID) * 1.8} y2={MID + (y - MID) * 1.8}>
                  <stop offset="0" stopColor={b} />
                  <stop offset="1" stopColor={a} />
                </linearGradient>
              );
            })}
            <linearGradient id={`${id}g`} x1="24" y1="18" x2="96" y2="102" gradientUnits="userSpaceOnUse">
              <stop offset="0" stopColor="#dcae52" />
              <stop offset="1" stopColor="#dcae52" />
            </linearGradient>
            <linearGradient id={`${id}b`} x1="20" y1="8" x2="100" y2="112" gradientUnits="userSpaceOnUse">
              <stop offset="0" stopColor="#fb5c7c" />
              <stop offset="0.5" stopColor="#e11d48" />
              <stop offset="1" stopColor="#be123c" />
            </linearGradient>
            <linearGradient id={`${id}k`} x1="30" y1="20" x2="90" y2="100" gradientUnits="userSpaceOnUse">
              <stop offset="0" stopColor="#1fc48d" />
              <stop offset="1" stopColor="#047857" />
            </linearGradient>
          </defs>
          <path ref={ripple} d={TRACK} fill="none" stroke="var(--up)" strokeWidth="2.4" opacity="0" style={{ transformOrigin: '60px 60px' }} />
          <path d={HEX} fill="var(--raised)" stroke="var(--line-strong)" strokeWidth="1.2" strokeLinejoin="round" />
          {[0, 1, 2].map((i) => {
            const [a, b] = [corner(45, i), corner(45, i + 3)];
            return <path key={i} d={`M${a[0]} ${a[1]}L${b[0]} ${b[1]}`} stroke="var(--line)" strokeWidth="1" />;
          })}
          <circle cx="60" cy="60" r="9" fill="var(--sheet)" stroke="var(--line-strong)" strokeWidth="1.2" />
          <circle cx="60" cy="60" r="3.4" fill="var(--gold)" className={facets === 0 && !bad ? 'seal-wait' : undefined} opacity="0.9" />
          <motion.g initial={false} animate={{ opacity: open ? 1 : 0, scale: open ? 1 : 0.72 }} transition={calm ? drawn : open ? { duration: 0.46, delay: 0.26, ease: [0.2, 0.8, 0.2, 1] } : { duration: 0 }} style={{ transformOrigin: '60px 60px' }}>
            <path d={CORE} fill={`url(#${id}k)`} strokeLinejoin="round" />
            <motion.path
              d="M44.5 61 55.5 72 76.5 49.5"
              fill="none"
              stroke="#fff"
              strokeWidth="6.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              initial={false}
              animate={{ pathLength: open ? 1 : 0.02, pathSpacing: 4, opacity: open ? 1 : 0 }}
              transition={calm ? drawn : open ? { pathLength: { duration: 0.36, delay: 0.52, ease: [0.3, 0, 0.2, 1] }, opacity: { duration: 0.01, delay: 0.52 } } : { duration: 0 }}
            />
          </motion.g>
        </svg>

        <div className={cx('absolute inset-0 transition-[filter] duration-200', bad && 'grayscale-[0.92] brightness-[0.8]')} style={{ clipPath: open ? CLIP : undefined }}>
          {SIDES.map((side, i) => (
            <Piece
              key={side}
              index={i}
              on={i < facets}
              delay={i < facets ? Math.max(0, i - facetStart) * STEP : 0}
              fall={bad}
              calm={calm}
              open={open}
              d={facet(side)}
              from={start('facet')}
              onLand={land}
              fill={
                <>
                  <path d={facet(side)} fill={`url(#${id}f${side})`} strokeLinejoin="round" />
                  <path d={`M${between(corner(45, side), heart(side), 0.05).join(' ')}L${between(corner(45, side + 1), heart(side), 0.05).join(' ')}`} stroke="#fff" strokeOpacity="0.34" strokeWidth="1.1" strokeLinecap="round" />
                </>
              }
            />
          ))}
        </div>

        <svg viewBox="0 0 120 120" className="absolute inset-0 h-full w-full overflow-visible">
          <motion.path d={HEX} fill={`url(#${id}g)`} initial={false} animate={{ opacity: marked ? 1 : 0 }} transition={calm ? drawn : marked ? { duration: 0.24, delay: 0.36 } : { duration: 0.14 }} />
          <motion.path
            d={D_PATH}
            fill="none"
            stroke="#17130a"
            strokeWidth="7"
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={false}
            animate={{ pathLength: marked ? 1 : 0.02, pathSpacing: 4, opacity: marked ? 1 : 0 }}
            transition={calm ? drawn : marked ? { pathLength: { duration: 0.5, delay: 0.4, ease: [0.5, 0, 0.2, 1] }, opacity: { duration: 0.01, delay: 0.4 } } : { duration: 0.16 }}
          />
          <motion.circle
            cx="61"
            cy="60"
            r="4.5"
            fill="#17130a"
            initial={false}
            animate={{ scale: marked ? 1 : 0 }}
            transition={calm ? drawn : marked ? { type: 'spring', stiffness: 480, damping: 15, delay: 0.72 } : { duration: 0.12 }}
            className={checking ? 'seal-beat' : undefined}
            style={{ transformOrigin: '61px 60px' }}
          />
        </svg>

        <div className="pointer-events-none absolute inset-0 overflow-hidden" style={{ clipPath: CLIP }}>
          <div ref={sweep} className="absolute inset-y-0 left-0 w-full" style={{ transform: 'translateX(-130%)', background: 'linear-gradient(105deg, transparent 38%, rgb(255 255 255 / 0.5) 50%, transparent 62%)' }} />
        </div>

        <svg viewBox="0 0 120 120" className="absolute inset-0 h-full w-full overflow-visible">
          {SIDES.map((side) => (
            <path key={side} d={latch(side)} fill="var(--line-strong)" />
          ))}
          {!own &&
            SIDES.map((side, i) => (
              <path key={side} d={latch(side)} fill={bad ? 'var(--down)' : `url(#${id}b)`} style={{ opacity: bad ? 0.9 : lit.includes(i) && i < facets ? 1 : 0, transition: `opacity ${lit.includes(i) ? 120 : 220}ms ease-out` }} />
            ))}
          {bad && own && SIDES.map((side) => <path key={side} d={latch(side)} fill="var(--down)" opacity="0.9" />)}
          {checking && !calm && (
            <>
              <path d={TRACK} fill="none" stroke="var(--seal-light)" strokeOpacity="0.35" strokeWidth="4.4" strokeLinecap="round" pathLength={100} strokeDasharray="26 74" className="seal-orbit" />
              <path d={TRACK} fill="none" stroke="var(--seal-light)" strokeWidth="4.4" strokeLinecap="round" pathLength={100} strokeDasharray="9 91" strokeDashoffset="-17" className="seal-orbit seal-orbit-lead" />
            </>
          )}
        </svg>
        {own && !bad && (
          <div className="absolute inset-0">
            {SIDES.map((side, i) => (
              <Piece
                key={side}
                index={i}
                on={i < (latches ?? 0)}
                delay={i < (latches ?? 0) ? Math.max(0, i - latchStart) * STEP : 0}
                fall={false}
                calm={calm}
                open={false}
                d={latch(side)}
                from={start('latch')}
                onLand={land}
                fill={<path d={latch(side)} fill={`url(#${id}b)`} />}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function CodeGroup({ state = 'idle', size = 124, className, children }: { state?: SealState; size?: number; className?: string; children: ReactNode }) {
  const [rows, setRows] = useState<Row[]>([]);
  const stage = useRef<HTMLDivElement>(null);
  const known = useRef(new Map<string, { value: string; length: number }>());

  const join = useCallback((id: string, el: HTMLElement) => {
    setRows((list) => {
      const v = known.current.get(id) ?? { value: '', length: 6 };
      const next = [...list.filter((r) => r.id !== id), { id, el, ...v }];
      return next.sort((a, b) => (a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    });
    return () => setRows((list) => list.filter((r) => r.id !== id));
  }, []);
  const report = useCallback((id: string, value: string, length: number) => {
    known.current.set(id, { value, length });
    setRows((list) => (list.some((r) => r.id === id && r.value !== value) ? list.map((r) => (r.id === id ? { ...r, value, length } : r)) : list));
  }, []);
  const [eased, setEased] = useState(false);
  const told = useRef(new Map<string, string>());
  useLayoutEffect(() => {
    setEased(false);
  }, [state]);
  useEffect(() => {
    let touched = false;
    rows.forEach((r) => {
      const old = told.current.get(r.id);
      if (old !== undefined && old !== r.value && r.value !== '') touched = true;
      told.current.set(r.id, r.value);
    });
    if (touched && state === 'bad') setEased(true);
  }, [rows, state]);
  const mood: SealState = state === 'bad' && eased ? 'idle' : state;
  const group = useMemo<SealGroup>(() => ({ state: mood, join, report }), [mood, join, report]);

  const main = rows[rows.length - 1];
  const extra = rows.length > 1 ? rows[0] : null;
  const count = (r: Row | null | undefined) => (r ? Math.min(6, Math.floor((r.value.length / r.length) * 6)) : 0);
  const full = rows.length > 0 && rows.every((r) => r.value.length === r.length);
  const last = useRef({ facets: 0, latches: null as number | null });
  const keep = state === 'ok';
  if (!keep) last.current = { facets: count(main), latches: extra ? count(extra) : null };
  const shown = keep ? { facets: 6, latches: last.current.latches === null ? null : 6 } : last.current;

  const from = useCallback(
    (part: 'facet' | 'latch', i: number): Flight => {
      const row = part === 'latch' ? extra : main;
      const cell = row?.el.querySelectorAll<HTMLElement>('[data-cell]')[i];
      const home = stage.current?.getBoundingClientRect();
      if (!cell || !home || !home.width) return { x: (i - 2.5) * 34, y: size * 0.8 };
      const c = cell.getBoundingClientRect();
      const [gx, gy] = heart(SIDES[i]);
      const k = home.width / 120;
      return { x: c.left + c.width / 2 - (home.left + gx * k), y: c.top + c.height / 2 - (home.top + gy * k) };
    },
    [extra, main, size],
  );

  const wasFull = useRef(false);
  useEffect(() => {
    if (full && !wasFull.current) haptic('soft');
    wasFull.current = full;
  }, [full]);
  useEffect(() => {
    if (state === 'bad') haptic('error');
    if (state === 'ok') haptic('success');
  }, [state]);

  const filled = useRef(new Map<string, boolean>());
  useEffect(() => {
    rows.forEach((r, i) => {
      const done = r.value.length === r.length;
      const next = rows[i + 1];
      if (done && !filled.current.get(r.id) && next && next.value.length < next.length) {
        window.setTimeout(() => next.el.querySelector('input')?.focus({ preventScroll: true }), 160);
      }
      filled.current.set(r.id, done);
    });
  }, [rows]);

  const root = useRef<HTMLDivElement>(null);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const looks = useRef<number[]>([]);
  useEffect(() => () => looks.current.forEach((t) => window.clearTimeout(t)), []);
  const look = (row: Row | undefined) => {
    if (!row) return;
    looks.current.forEach((t) => window.clearTimeout(t));
    looks.current = [90, 420].map((ms) => window.setTimeout(() => root.current && row.el.isConnected && reveal(root.current, row.el), ms));
  };
  const onFocus = (e: FocusEvent<HTMLElement>) => look(rows.find((r) => r.el.contains(e.target as Node)));
  const lookRef = useRef(look);
  lookRef.current = look;
  useEffect(() => {
    if (mood !== 'checking' && mood !== 'ok') return;
    const el = stage.current;
    if (el) reveal(el, el);
  }, [mood]);
  const ids = rows.map((r) => r.id).join();
  useEffect(() => {
    lookRef.current(rowsRef.current.find((r) => r.el.contains(document.activeElement)));
  }, [ids]);

  return (
    <Group.Provider value={group}>
      <div ref={root} onFocusCapture={onFocus} className={cx('mx-auto w-full max-w-[400px] space-y-5', className)}>
        {rows.length > 0 && (
          <div className="flex justify-center pb-1 pt-2">
            <div ref={stage}>
              <Seal size={size} facets={shown.facets} latches={shown.latches} sealed={full || keep} state={mood} from={from} />
            </div>
          </div>
        )}
        {children}
      </div>
    </Group.Provider>
  );
}

export function sealPause(): Promise<void> {
  const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  return new Promise((done) => window.setTimeout(done, calm ? 350 : 1080));
}

export const aboutCode = (text: unknown) => typeof text === 'string' && /\bcodes?\b/i.test(text);

const ROLL: Variants = {
  in: { y: '78%', rotateX: -72, opacity: 0 },
  on: { y: '0%', rotateX: 0, opacity: 1 },
  out: (wrong: boolean) =>
    wrong
      ? { y: '86%', rotate: 14, opacity: 0, transition: { duration: 0.34, delay: 0.14, ease: [0.55, 0, 0.9, 0.5] } }
      : { y: '-70%', rotateX: 64, opacity: 0, transition: { duration: 0.15, ease: 'easeIn' } },
};
const STILL: Variants = { in: { opacity: 0 }, on: { opacity: 1 }, out: { opacity: 0 } };

export function CodeField({ label, value, onChange, action, note }: { label: string; value: string; onChange: (v: string) => void; action?: ReactNode; note?: ReactNode }) {
  const id = useId();
  const group = useContext(Group);
  const row = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState(false);
  const calm = useReducedMotion() ?? false;
  const mood = group?.state ?? 'idle';
  const wrong = mood === 'bad';
  const join = group?.join;
  const report = group?.report;
  const grown = useRef(value.length);
  const from = grown.current;

  useLayoutEffect(() => {
    report?.(id, value, 6);
  }, [report, id, value]);
  useLayoutEffect(() => (join && row.current ? join(id, row.current) : undefined), [join, id]);
  useEffect(() => {
    grown.current = value.length;
  }, [value.length]);
  useEffect(() => {
    if (!wrong || calm || !row.current) return undefined;
    const run = animate(row.current, { x: [0, -7, 6, -4, 2, 0] }, { duration: 0.36, ease: 'easeInOut' });
    return () => run.stop();
  }, [wrong, calm]);

  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-3 px-1">
        <label htmlFor={id} className="text-[14px] font-medium text-ink-2">
          {label}
        </label>
        {action}
      </div>
      <div ref={row} className="relative">
        <div className="flex justify-center gap-2" aria-hidden="true">
          {[0, 1, 2, 3, 4, 5].map((i) => {
            const char = value[i] ?? '';
            const active = focused && mood !== 'ok' && (i === value.length || (value.length === 6 && i === 5));
            return (
              <span
                key={i}
                data-cell
                style={{ transitionDelay: mood === 'ok' ? `${i * 38}ms` : undefined, animationDelay: mood === 'checking' ? `${i * 85}ms` : undefined }}
                className={cx(
                  'otp-cell tnum relative flex h-14 min-w-0 max-w-[60px] flex-1 items-center justify-center overflow-hidden rounded-2xl text-[23px] font-semibold ring-1 transition-[box-shadow,color] duration-200',
                  mood === 'ok' ? 'text-up ring-up/60' : wrong ? 'ring-down/70' : active ? 'ring-2 ring-focus' : char ? 'ring-line-strong' : 'ring-line',
                  mood === 'checking' && !calm && 'otp-scan',
                )}
              >
                <AnimatePresence initial={false} custom={wrong}>
                  {char && (
                    <motion.span
                      key={char}
                      className="absolute inset-0 flex items-center justify-center"
                      style={{ transformPerspective: 260 }}
                      custom={wrong}
                      variants={calm ? STILL : ROLL}
                      initial="in"
                      animate="on"
                      exit="out"
                      transition={calm ? { duration: 0.12 } : { type: 'spring', stiffness: 520, damping: 30, mass: 0.8, delay: Math.max(0, i - from) * 0.05 }}
                    >
                      {char}
                    </motion.span>
                  )}
                </AnimatePresence>
                {!char && active && <span className="h-6 w-[2px] animate-pulse rounded-full bg-focus" />}
              </span>
            );
          })}
        </div>
        <input
          id={id}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="one-time-code"
          autoCorrect="off"
          spellCheck={false}
          maxLength={6}
          value={value}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
          className="absolute inset-0 h-full w-full cursor-text bg-transparent text-[16px] text-transparent caret-transparent opacity-0 outline-none"
        />
      </div>
      {note && <div className="mt-2 px-1 text-[13.5px] text-ink-3">{note}</div>}
    </div>
  );
}

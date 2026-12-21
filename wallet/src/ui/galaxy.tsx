import { useEffect, useRef } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { countUpTo, createGalaxy, primesUpTo, type View } from './primes';
import type { Score } from './score';

const LENGTH = 6.4;

function ease(x: number): number {
  const t = Math.max(0, Math.min(1, x));
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function soft(x: number): number {
  const t = Math.max(0, Math.min(1, x));
  return 0.5 - 0.5 * Math.cos(Math.PI * t);
}

const STOPS: Array<[number, number]> = [
  [0, 9],
  [1.2, 150],
  [2.8, 8000],
  [3.4, 12000],
  [5.2, 1.0e6],
  [6.4, 1.06e6],
];

function radiusAt(t: number): number {
  if (t >= LENGTH) return 1.06e6 * (1 + 0.008 * (t - LENGTH));
  for (let i = 1; i < STOPS.length; i += 1) {
    const [t1, r1] = STOPS[i];
    const [t0, r0] = STOPS[i - 1];
    if (t <= t1) {
      const k = (t - t0) / (t1 - t0);
      const e = i === 1 ? soft(k) : i === STOPS.length - 1 ? k : ease(k);
      return Math.exp(Math.log(r0) + (Math.log(r1) - Math.log(r0)) * e);
    }
  }
  return STOPS[STOPS.length - 1][1];
}

function glowFor(radius: number): number {
  const l = Math.log10(radius);
  return Math.max(0, Math.min(1, (l - 3.8) / 2.2)) * 0.55;
}

export function GalaxyBirth({ imported, score, onDone }: { imported: boolean; score: Score | null; onDone: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const glow = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  }, [onDone]);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const primes = primesUpTo();
    const g = createGalaxy(el, primes);
    let raf = 0;
    let finished = false;
    let shown = 0;
    const start = performance.now();
    score?.start();
    const finish = () => {
      if (finished) return;
      finished = true;
      done.current();
    };
    const frame = (now: number) => {
      const t = reduce ? LENGTH : (now - start) / 1000;
      const radius = radiusAt(t);
      const prev = radiusAt(Math.max(0, t - 0.3));
      const count = countUpTo(primes, radius);
      if (score && !reduce && count < 46) {
        for (let i = shown; i < count; i += 1) score.ping(i);
      }
      shown = Math.max(shown, count);
      const early = count < 400;
      const view: View = { radius, spin: t * 0.05, count, freshFrom: early ? prev : 0, freshTo: early ? radius : 0, alpha: Math.max(0.7, Math.min(1, 1.1 - Math.log10(radius) / 14)) };
      g?.draw(view);
      if (glow.current) glow.current.style.opacity = String(glowFor(radius));
      if (t >= LENGTH) finish();
      if (!reduce) raf = requestAnimationFrame(frame);
    };
    if (reduce) {
      raf = requestAnimationFrame(frame);
      const timer = window.setTimeout(finish, 1500);
      return () => {
        window.clearTimeout(timer);
        cancelAnimationFrame(raf);
        g?.destroy();
      };
    }
    raf = requestAnimationFrame(frame);
    const onResize = () => g?.resize();
    window.addEventListener('resize', onResize);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
      g?.destroy();
    };
  }, [reduce, score]);

  useEffect(() => () => score?.stop(2.2), [score]);

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.5 }} className="absolute inset-0 z-50 overflow-hidden bg-[#04060c]">
      <div ref={glow} className="galaxy-core pointer-events-none absolute inset-0 opacity-0" />
      <canvas ref={canvas} className="absolute inset-0 h-full w-full" aria-hidden="true" />
      <div className="absolute inset-x-0 bottom-0 px-8 pb-[calc(env(safe-area-inset-bottom)+44px)] text-center">
        <motion.h2 initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.5, duration: 0.7 }} className="text-[23px] font-semibold tracking-[-0.02em] text-white">
          {imported ? 'Restoring your wallet' : 'Making your wallet'}
        </motion.h2>
        <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.9, duration: 0.8 }} className="mx-auto mt-2 max-w-[300px] text-[15px] leading-[1.5] text-white/60">
          Every dot is a prime number. Your keys are made from the same kind of math.
        </motion.p>
      </div>
    </motion.div>
  );
}

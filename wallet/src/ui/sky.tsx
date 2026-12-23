import { useEffect, useMemo, useRef, useState } from 'react';
import { hourOf, skyAt, skyGradient, type SkyState } from './skymodel';

export function useLiveHour(): number {
  const [h, setH] = useState(() => hourOf());
  useEffect(() => {
    const id = window.setInterval(() => setH(hourOf()), 60_000);
    const onVis = () => {
      if (document.visibilityState === 'visible') setH(hourOf());
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);
  return h;
}

function withAlpha(rgb: string, a: number): string {
  return rgb.replace(')', ` / ${Math.max(0, Math.min(1, a)).toFixed(3)})`);
}

export function skyEdges(state: SkyState): { 'data-edge-top': string; 'data-edge-bottom': string } {
  return { 'data-edge-top': state.stops[0], 'data-edge-bottom': state.stops[3] };
}

export function setThemeColor(color: string): void {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta && meta.content !== color) meta.content = color;
}

interface Star {
  x: number;
  y: number;
  r: number;
  a: number;
  s: number;
  p: number;
}

function makeStars(seed: number, count: number): Star[] {
  let x = seed >>> 0;
  const rnd = () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return ((x >>> 0) % 100000) / 100000;
  };
  return Array.from({ length: count }, () => ({
    x: rnd(),
    y: Math.pow(rnd(), 1.35) * 0.82,
    r: 0.45 + rnd() * 1.05,
    a: 0.35 + rnd() * 0.6,
    s: 0.6 + rnd() * 1.8,
    p: rnd() * Math.PI * 2,
  }));
}

function Stars({ opacity }: { opacity: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const stars = useMemo(() => makeStars(20261220, 90), []);
  const level = useRef(opacity);
  level.current = opacity;
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    let w = 0;
    let h = 0;
    let raf = 0;
    let last = 0;
    const size = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const rect = canvas.getBoundingClientRect();
      w = rect.width;
      h = rect.height;
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const draw = (t: number) => {
      ctx.clearRect(0, 0, w, h);
      const o = level.current;
      for (const st of stars) {
        const tw = still ? 1 : 0.72 + 0.28 * Math.sin(t * 0.001 * st.s + st.p);
        ctx.globalAlpha = Math.max(0, st.a * tw * o);
        ctx.beginPath();
        ctx.arc(st.x * w, st.y * h, st.r, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };
    const loop = (t: number) => {
      if (t - last > 42) {
        last = t;
        draw(t);
      }
      raf = requestAnimationFrame(loop);
    };
    size();
    draw(performance.now());
    const ro = new ResizeObserver(() => {
      size();
      draw(performance.now());
    });
    ro.observe(canvas);
    const onVis = () => {
      cancelAnimationFrame(raf);
      if (document.visibilityState === 'visible' && !still) raf = requestAnimationFrame(loop);
    };
    if (!still) raf = requestAnimationFrame(loop);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [stars]);
  return <canvas ref={ref} className="absolute inset-0 h-full w-full" />;
}

export function SkyLayers({ state, className = '', glow = true, stars = true }: { state: SkyState; className?: string; glow?: boolean; stars?: boolean }) {
  return (
    <div aria-hidden="true" className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`}>
      <div className="absolute inset-0" style={{ background: skyGradient(state) }} />
      {glow && state.glowA > 0.01 && (
        <div className="absolute inset-0 [mask-image:linear-gradient(180deg,transparent,#000_72px)]">
          <div
            className="absolute h-[560px] w-[560px] rounded-full"
            style={{
              left: `${state.glowX * 100}%`,
              top: `${state.glowY * 100}%`,
              transform: 'translate(-50%, -50%)',
              background: `radial-gradient(closest-side, ${withAlpha(state.glow, state.glowA * 0.55)}, ${withAlpha(state.glow, state.glowA * 0.18)} 45%, transparent)`,
            }}
          />
          <div
            className="absolute h-[120px] w-[120px] rounded-full"
            style={{
              left: `${state.glowX * 100}%`,
              top: `${state.glowY * 100}%`,
              transform: 'translate(-50%, -50%)',
              background: `radial-gradient(closest-side, ${withAlpha(state.glow, Math.min(1, state.glowA * 1.5))}, ${withAlpha(state.glow, state.glowA * 0.35)} 40%, transparent)`,
            }}
          />
        </div>
      )}
      {stars && state.stars > 0.01 && <Stars opacity={state.stars} />}
      <div className="grain" />
    </div>
  );
}

export function Sky({ hour, className = '', glow = true, stars = true }: { hour?: number; className?: string; glow?: boolean; stars?: boolean }) {
  const live = useLiveHour();
  const state = useMemo(() => skyAt(hour ?? live), [hour, live]);
  return <SkyLayers state={state} className={className} glow={glow} stars={stars} />;
}

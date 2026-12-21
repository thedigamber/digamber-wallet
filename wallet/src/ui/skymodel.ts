type Rgb = [number, number, number];
type Lab = [number, number, number];

interface Key {
  h: number;
  stops: [string, string, string, string];
  stars: number;
  glow: string;
  glowA: number;
}

const NIGHT: Key['stops'] = ['#02040b', '#060c22', '#0c1636', '#19264b'];

const KEYS: Key[] = [
  { h: 0, stops: NIGHT, stars: 1, glow: '#c9d4ff', glowA: 0.16 },
  { h: 4.7, stops: NIGHT, stars: 1, glow: '#c9d4ff', glowA: 0.12 },
  { h: 5.7, stops: ['#060a20', '#1a1e49', '#4a386c', '#a8627a'], stars: 0.55, glow: '#ff9d7a', glowA: 0.22 },
  { h: 6.5, stops: ['#1d3676', '#556aa9', '#d39388', '#f5c08c'], stars: 0.08, glow: '#ffb070', glowA: 0.55 },
  { h: 8.0, stops: ['#1b54c4', '#3d80e3', '#82b3f1', '#cde2fa'], stars: 0, glow: '#fff4dc', glowA: 0.5 },
  { h: 16.3, stops: ['#1b54c4', '#3d80e3', '#82b3f1', '#cde2fa'], stars: 0, glow: '#fff4dc', glowA: 0.5 },
  { h: 17.5, stops: ['#2958b2', '#6a8dce', '#dfb089', '#f6cc8d'], stars: 0, glow: '#ffc27a', glowA: 0.6 },
  { h: 18.3, stops: ['#1a2d69', '#594889', '#cd6679', '#f2975b'], stars: 0.05, glow: '#ff8c55', glowA: 0.55 },
  { h: 19.2, stops: ['#0a1234', '#1c2961', '#423f7b', '#785884'], stars: 0.5, glow: '#c7b7ff', glowA: 0.2 },
  { h: 20.3, stops: NIGHT, stars: 1, glow: '#c9d4ff', glowA: 0.16 },
  { h: 24, stops: NIGHT, stars: 1, glow: '#c9d4ff', glowA: 0.16 },
];

function hexToRgb(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function fromLinear(v: number): number {
  const c = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(c * 255)));
}

function rgbToLab([r, g, b]: Rgb): Lab {
  const lr = toLinear(r);
  const lg = toLinear(g);
  const lb = toLinear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function labToRgb([L, a, b]: Lab): Rgb {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    fromLinear(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    fromLinear(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    fromLinear(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

function mix(a: string, b: string, t: number): string {
  const x = rgbToLab(hexToRgb(a));
  const y = rgbToLab(hexToRgb(b));
  const [r, g, bl] = labToRgb([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t]);
  return `rgb(${r} ${g} ${bl})`;
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

export interface SkyState {
  stops: [string, string, string, string];
  stars: number;
  glow: string;
  glowA: number;
  glowX: number;
  glowY: number;
  night: boolean;
  top: string;
}

export function hourOf(d: Date = new Date()): number {
  return d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
}

function arc(h: number, rise: number, set: number): { x: number; y: number; up: number } {
  const len = set - rise;
  let p = (h - rise) / len;
  if (h < rise) p = (h + 24 - rise) / len;
  const up = p >= -0.08 && p <= 1.08 ? 1 : 0;
  const q = Math.max(-0.1, Math.min(1.1, p));
  return { x: 0.12 + 0.76 * q, y: 0.9 - 0.74 * Math.sin(Math.PI * Math.max(0, Math.min(1, q))), up };
}

export function skyAt(hour: number): SkyState {
  const h = ((hour % 24) + 24) % 24;
  let i = 0;
  while (i < KEYS.length - 2 && KEYS[i + 1].h <= h) i++;
  const a = KEYS[i];
  const b = KEYS[i + 1];
  const t = b.h === a.h ? 0 : smooth((h - a.h) / (b.h - a.h));
  const stops = a.stops.map((c, k) => mix(c, b.stops[k], t)) as SkyState['stops'];
  const sunUp = h >= 5.6 && h <= 18.7;
  const pos = sunUp ? arc(h, 5.9, 18.5) : arc(h, 18.9, 5.5);
  return {
    stops,
    stars: a.stars + (b.stars - a.stars) * t,
    glow: mix(a.glow, b.glow, t),
    glowA: (a.glowA + (b.glowA - a.glowA) * t) * pos.up,
    glowX: pos.x,
    glowY: pos.y,
    night: !(h >= 6.2 && h <= 18.6),
    top: stops[0],
  };
}

export function skyGradient(s: SkyState): string {
  return `linear-gradient(180deg, ${s.stops[0]} 0%, ${s.stops[1]} 40%, ${s.stops[2]} 76%, ${s.stops[3]} 100%)`;
}

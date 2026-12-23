type Rgba = [number, number, number, number];
type Side = 'top' | 'bottom';

const known = new Map<string, Rgba>();
let pen: CanvasRenderingContext2D | null = null;

function rgba(color: string): Rgba {
  const hit = known.get(color);
  if (hit) return hit;
  if (!pen) {
    const c = document.createElement('canvas');
    c.width = 1;
    c.height = 1;
    pen = c.getContext('2d', { willReadFrequently: true });
  }
  if (!pen) return [0, 0, 0, 0];
  pen.clearRect(0, 0, 1, 1);
  pen.fillStyle = '#000000';
  pen.fillStyle = color;
  pen.fillRect(0, 0, 1, 1);
  const d = pen.getImageData(0, 0, 1, 1).data;
  const out: Rgba = [d[0], d[1], d[2], d[3] / 255];
  if (known.size > 240) known.clear();
  known.set(color, out);
  return out;
}

function hex(v: number): string {
  return Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
}

function colorAt(x: number, y: number, side: Side): string | null {
  const layers: Rgba[] = [];
  for (const el of document.elementsFromPoint(x, y)) {
    const own = el instanceof HTMLElement ? (side === 'top' ? el.dataset.edgeTop : el.dataset.edgeBottom) : undefined;
    const style = getComputedStyle(el);
    const c = rgba(own || style.backgroundColor);
    const a = c[3] * (Number(style.opacity) || 0);
    if (a > 0.004) layers.push([c[0], c[1], c[2], a]);
    if (a > 0.985) break;
  }
  if (!layers.length) return null;
  const mix = [0, 0, 0];
  for (const l of layers.reverse()) for (let i = 0; i < 3; i++) mix[i] = l[i] * l[3] + mix[i] * (1 - l[3]);
  return `#${hex(mix[0])}${hex(mix[1])}${hex(mix[2])}`;
}

const SPOTS = [
  [0.02, 2],
  [0.98, 2],
  [0.5, 1],
  [0.26, 1],
  [0.74, 1],
];

function edge(y: number, side: Side): string | null {
  const votes = new Map<string, number>();
  let best: string | null = null;
  for (const [at, weight] of SPOTS) {
    const c = colorAt(Math.floor(window.innerWidth * at), y, side);
    if (!c) continue;
    const n = (votes.get(c) || 0) + weight;
    votes.set(c, n);
    if (!best || n > (votes.get(best) || 0)) best = c;
  }
  return best;
}

export function watchEdges(tell: (top: string, bottom: string) => void): () => void {
  let last = '';
  let until = 0;
  let timer = 0;
  const look = () => {
    timer = 0;
    const drawn = Boolean(document.getElementById('root')?.firstElementChild);
    if (!drawn) until = performance.now() + 900;
    if (drawn && document.visibilityState === 'visible') {
      const top = edge(0, 'top');
      const bottom = edge(window.innerHeight - 1, 'bottom');
      if (top && bottom && top + bottom !== last) {
        last = top + bottom;
        tell(top, bottom);
      }
    }
    if (performance.now() < until) timer = window.setTimeout(look, 90);
  };
  const soon = () => {
    until = performance.now() + 900;
    if (!timer) timer = window.setTimeout(look, 24);
  };
  const events = ['pointerup', 'keyup', 'resize', 'popstate', 'transitionend', 'animationend'];
  for (const name of events) window.addEventListener(name, soon, { passive: true });
  window.addEventListener('scroll', soon, { passive: true, capture: true });
  document.addEventListener('visibilitychange', soon);
  const scheme = window.matchMedia('(prefers-color-scheme: dark)');
  scheme.addEventListener('change', soon);
  const watch = new MutationObserver(soon);
  watch.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-theme', 'data-edge-top', 'data-edge-bottom'] });
  soon();
  return () => {
    for (const name of events) window.removeEventListener(name, soon);
    window.removeEventListener('scroll', soon, { capture: true });
    document.removeEventListener('visibilitychange', soon);
    scheme.removeEventListener('change', soon);
    watch.disconnect();
    if (timer) window.clearTimeout(timer);
  };
}

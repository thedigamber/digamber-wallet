const NS = 'http://www.w3.org/2000/svg';
const HEX = 'M50 8 86.4 29v42L50 92 13.6 71V29Z';
const POINTERS = ['tip', 'tip-press', 'link', 'link-press', 'beam', 'stop'];
const TYPING =
  "input:not([type='button'], [type='submit'], [type='reset'], [type='checkbox'], [type='radio'], [type='range'], [type='color'], [type='file']), textarea, [contenteditable='true'], [contenteditable='']";
const AT_ONCE = 5;
const SPREAD_MS = 460;

function shape(name: string): SVGPathElement {
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', HEX);
  path.setAttribute('class', name);
  return path;
}

export function startTaps(): void {
  if (typeof Element.prototype.animate !== 'function') return;
  const root = document.documentElement;
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  const layer = document.createElement('div');
  layer.className = 'dv-taps';
  layer.setAttribute('aria-hidden', 'true');

  const tap = (e: MouseEvent) => {
    if (e.button !== 0 || calm.matches || root.classList.contains('dv-cursor-off')) return;
    if (e.target instanceof Element && e.target.closest(TYPING)) return;
    if (!layer.isConnected) document.body.appendChild(layer);
    while (layer.childElementCount >= AT_ONCE) layer.firstElementChild?.remove();
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 100 100');
    svg.setAttribute('class', 'dv-tap');
    svg.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
    const core = shape('core');
    const ring = shape('ring');
    svg.append(core, ring);
    layer.appendChild(svg);
    core.animate({ transform: ['scale(0.12)', 'scale(0.66)'], opacity: [0.5, 0] }, { duration: 300, easing: 'ease-out', fill: 'forwards' });
    ring.animate({ transform: ['scale(0.2) rotate(-30deg)', 'scale(1) rotate(0deg)'] }, { duration: SPREAD_MS, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'forwards' });
    const fade = ring.animate({ opacity: [1, 0.85, 0] }, { duration: SPREAD_MS, easing: 'ease-in', fill: 'forwards' });
    fade.onfinish = () => svg.remove();
  };

  window.addEventListener('pointerdown', (e) => e.pointerType !== 'touch' && tap(e), { capture: true, passive: true });
  window.addEventListener('click', (e) => (e as PointerEvent).pointerType === 'touch' && tap(e), { capture: true, passive: true });

  const size = window.devicePixelRatio > 1 ? '@2x' : '';
  window.setTimeout(() => POINTERS.forEach((name) => (new Image().src = `/cursors/${name}${size}.png`)), 1200);
}

import type { Transition } from 'motion/react';

export const spring = {
  tap: { type: 'spring', stiffness: 700, damping: 40, mass: 0.7 },
  ui: { type: 'spring', stiffness: 520, damping: 42, mass: 1 },
  page: { type: 'spring', stiffness: 360, damping: 38, mass: 1 },
  sheet: { type: 'spring', stiffness: 430, damping: 42, mass: 1 },
  soft: { type: 'spring', stiffness: 210, damping: 27, mass: 1 },
  bouncy: { type: 'spring', stiffness: 460, damping: 24, mass: 0.9 },
  digit: { type: 'spring', stiffness: 260, damping: 30, mass: 1 },
} satisfies Record<string, Transition>;

export const ease = {
  out: [0.22, 1, 0.36, 1] as [number, number, number, number],
  inOut: [0.65, 0, 0.35, 1] as [number, number, number, number],
  in: [0.55, 0, 1, 0.45] as [number, number, number, number],
};

export function haptic(kind: 'tick' | 'soft' | 'success' | 'error' = 'tick'): void {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const pattern = kind === 'tick' ? 8 : kind === 'soft' ? 14 : kind === 'success' ? [12, 60, 18] : [24, 40, 24];
    navigator.vibrate(pattern);
  } catch {
    return;
  }
}

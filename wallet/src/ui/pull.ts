import { useEffect, useRef, useState, type RefObject } from 'react';
import { animate, useMotionValue, type MotionValue } from 'motion/react';
import { haptic, spring } from './motion';

export const PULL_AT = 76;

function rubber(dy: number): number {
  return PULL_AT * 1.7 * (1 - Math.exp(-dy / (PULL_AT * 2.3)));
}

export function usePull(ref: RefObject<HTMLElement | null>, onRefresh: () => Promise<void>): { pull: MotionValue<number>; busy: boolean } {
  const pull = useMotionValue(0);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const latest = useRef(onRefresh);
  latest.current = onRefresh;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let startY = 0;
    let startX = 0;
    let active = false;
    let armed = false;
    const onStart = (e: TouchEvent) => {
      if (busyRef.current || e.touches.length !== 1 || el.scrollTop > 0) return;
      startY = e.touches[0].clientY;
      startX = e.touches[0].clientX;
      active = true;
      armed = false;
    };
    const onMove = (e: TouchEvent) => {
      if (!active) return;
      const dy = e.touches[0].clientY - startY;
      const dx = Math.abs(e.touches[0].clientX - startX);
      if (dy <= 0 || el.scrollTop > 0 || dx > dy) {
        if (pull.get() !== 0) pull.set(0);
        if (dy < 0 || el.scrollTop > 0) active = false;
        return;
      }
      if (e.cancelable) e.preventDefault();
      const v = rubber(dy);
      pull.set(v);
      if (!armed && v >= PULL_AT) {
        armed = true;
        haptic('tick');
      } else if (armed && v < PULL_AT) armed = false;
    };
    const onEnd = () => {
      if (!active) return;
      active = false;
      if (pull.get() >= PULL_AT) {
        busyRef.current = true;
        setBusy(true);
        animate(pull, PULL_AT * 0.78, spring.ui);
        latest.current().finally(() => {
          busyRef.current = false;
          setBusy(false);
          animate(pull, 0, spring.soft);
        });
      } else {
        animate(pull, 0, spring.ui);
      }
    };
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
    };
  }, [ref, pull]);

  return { pull, busy };
}

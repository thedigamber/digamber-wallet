import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { spring } from './motion';

const DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

function Digit({ d, from, delay, instant }: { d: number; from: number | null; delay: number; instant?: boolean }) {
  return (
    <span className="relative inline-block h-[1.12em] overflow-hidden align-top leading-[1.12em]">
      <motion.span className="block" initial={from === null ? false : { y: `${-from * 10}%` }} animate={{ y: `${-d * 10}%` }} transition={instant ? { duration: 0 } : { ...spring.digit, delay }}>
        {DIGITS.map((n) => (
          <span key={n} className="block h-[1.12em]">
            {n}
          </span>
        ))}
      </motion.span>
    </span>
  );
}

export function Rolling({ text, className = '', countUp = false, dimFrom, instant }: { text: string; className?: string; countUp?: boolean; dimFrom?: number; instant?: boolean }) {
  const [fromZero, setFromZero] = useState(countUp);
  useEffect(() => {
    const t = window.setTimeout(() => setFromZero(false), 1200);
    return () => window.clearTimeout(t);
  }, []);
  const chars = [...text];
  const n = chars.length;
  return (
    <span className={`relative inline-flex tnum ${className}`}>
      <span className="sr-only">{text}</span>
      <span aria-hidden="true" className="inline-flex">
        {chars.map((c, i) => {
          const pos = n - i;
          const dim = dimFrom !== undefined && i >= dimFrom;
          if (c >= '0' && c <= '9') {
            return (
              <span key={`d${pos}`} className={dim ? 'opacity-45' : undefined}>
                <Digit d={Number(c)} from={fromZero ? 0 : null} delay={fromZero ? 0.05 + i * 0.035 : 0} instant={instant} />
              </span>
            );
          }
          return (
            <span key={`s${pos}${c}`} className={`inline-block h-[1.12em] leading-[1.12em] ${dim ? 'opacity-45' : ''}`}>
              {c === ' ' ? '\u00a0' : c}
            </span>
          );
        })}
      </span>
    </span>
  );
}

import { AnimatePresence, motion } from 'motion/react';
import { IconEye } from './icons';
import { cx } from './kit';
import { spring } from './motion';

export function strength(pw: string): { score: number; label: string } {
  let score = 0;
  if (pw.length >= 8) score += 1;
  if (pw.length >= 12) score += 1;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score += 1;
  if (/\d/.test(pw)) score += 1;
  if (/[^A-Za-z0-9]/.test(pw)) score += 1;
  const label = pw.length < 8 ? 'Too short' : score <= 2 ? 'Okay' : score <= 3 ? 'Good' : 'Strong';
  return { score: Math.min(score, 5), label };
}

export function StrengthBar({ password }: { password: string }) {
  const s = strength(password);
  const level = password.length < 8 ? 0 : Math.min(4, s.score);
  const color = level >= 4 ? 'bg-up' : level >= 3 ? 'bg-gold' : 'bg-warn';
  return (
    <AnimatePresence initial={false}>
      {password && (
        <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
          <div className="flex items-center gap-3 px-1 pt-2.5" aria-live="polite">
            <div className="flex flex-1 gap-1.5" aria-hidden="true">
              {[1, 2, 3, 4].map((i) => (
                <span key={i} className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-sunken">
                  <motion.span className={cx('absolute inset-0 origin-left rounded-full', color)} initial={false} animate={{ scaleX: level >= i ? 1 : 0 }} transition={{ ...spring.ui, delay: (i - 1) * 0.04 }} />
                </span>
              ))}
            </div>
            <span className="w-16 text-right text-[13px] font-medium text-ink-3">{s.label}</span>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function PhraseGrid({ phrase, veiled, onReveal }: { phrase: string; veiled: boolean; onReveal?: () => void }) {
  const words = phrase.split(' ');
  return (
    <div className="relative">
      <ol className={cx('grid grid-cols-2 gap-2 transition-[filter] duration-500', veiled && 'veil')} aria-hidden={veiled || undefined}>
        {words.map((w, i) => (
          <motion.li
            key={`${i}-${w}`}
            initial={false}
            animate={veiled ? { opacity: 1 } : { opacity: [0, 1], y: [6, 0] }}
            transition={{ duration: 0.32, delay: veiled ? 0 : i * 0.035 }}
            className="flex h-12 items-center gap-2.5 rounded-2xl bg-sheet px-3.5 ring-1 ring-line"
          >
            <span className="w-5 text-[13px] font-medium text-ink-3 tnum">{i + 1}</span>
            <span className="text-[16px] font-semibold tracking-[-0.005em]">{w}</span>
          </motion.li>
        ))}
      </ol>
      <AnimatePresence>
        {veiled && onReveal && (
          <motion.div initial={{ opacity: 1 }} exit={{ opacity: 0, scale: 0.96 }} className="absolute inset-0 flex items-center justify-center">
            <motion.button type="button" whileTap={{ scale: 0.95 }} onClick={onReveal} className="inline-flex h-12 items-center gap-2 rounded-full bg-cta px-5 text-[15px] font-semibold text-cta-ink shadow-[0_12px_30px_-10px_rgb(0_0_0/0.5)]">
              <IconEye size={19} />
              Show my {words.length} words
            </motion.button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

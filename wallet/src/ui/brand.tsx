import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { haptic, spring } from './motion';
import { IconCheck } from './icons';

const HEX = 'M50 5 L89 27.5 V72.5 L50 95 L11 72.5 V27.5 Z';
const D = 'M37 30 H50 C63 30 70 38 70 50 C70 62 63 70 50 70 H37 Z';

const TONES = {
  gold: { fill: '#dcae52', mark: '#17130a' },
  white: { fill: '#ffffff', mark: '#0a0e17' },
  ink: { fill: '#0a0e17', mark: '#dcae52' },
};

export const VAULT_FALLBACK = 'https://www.digamber.in/';

export function HexMark({ size = 36, tone = 'gold', className = '' }: { size?: number; tone?: keyof typeof TONES; className?: string }) {
  const t = TONES[tone];
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} className={`shrink-0 ${className}`} aria-hidden="true">
      <path d={HEX} fill={t.fill} />
      <path d={D} fill="none" stroke={t.mark} strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="51" cy="50" r="4.5" fill={t.mark} />
    </svg>
  );
}

function DotsGlyph({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true" focusable="false">
      <circle cx="6" cy="6" r="2.1" fill="currentColor" />
      <circle cx="14" cy="6" r="2.1" fill="currentColor" opacity="0.55" />
      <circle cx="6" cy="14" r="2.1" fill="currentColor" opacity="0.55" />
      <circle cx="14" cy="14" r="2.1" fill="currentColor" />
    </svg>
  );
}

function WalletGlyph() {
  return (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[linear-gradient(160deg,#3d8bfd,#1f5fd6)] text-white" aria-hidden="true">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3" />
        <rect x="4" y="8" width="16" height="11" rx="2.5" />
        <circle cx="15.5" cy="13.5" r="1.2" fill="currentColor" stroke="none" />
      </svg>
    </span>
  );
}

export function AppSwitch({ vaultUrl, onSky = true }: { vaultUrl: string; onSky?: boolean }) {
  const [open, setOpen] = useState(false);
  const [spot, setSpot] = useState<{ top: number; left: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const items = useRef<Array<HTMLElement | null>>([]);
  const menuId = useId();

  const place = () => {
    const r = btn.current?.getBoundingClientRect();
    if (r) setSpot({ top: r.bottom + 10, left: Math.max(12, r.left) });
  };

  useEffect(() => {
    if (!open) return;
    place();
    const t = window.setTimeout(() => items.current[0]?.focus(), 40);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        btn.current?.focus();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const list = items.current.filter(Boolean) as HTMLElement[];
        const at = list.indexOf(document.activeElement as HTMLElement);
        const next = e.key === 'ArrowDown' ? (at + 1) % list.length : (at - 1 + list.length) % list.length;
        list[next]?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', place);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', place);
    };
  }, [open]);

  return (
    <>
      <motion.button
        ref={btn}
        type="button"
        aria-label="Switch app"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        whileTap={{ scale: 0.88 }}
        transition={spring.tap}
        onClick={() => {
          haptic('tick');
          setOpen((v) => !v);
        }}
        className={`relative inline-flex h-10 w-10 items-center justify-center rounded-full ${onSky ? 'glass-sky text-white' : 'bg-raised text-ink hover:bg-sunken'}`}
      >
        <motion.span animate={{ rotate: open ? 45 : 0 }} transition={spring.ui} className="inline-flex">
          <DotsGlyph />
        </motion.span>
      </motion.button>
      {createPortal(
        <AnimatePresence>
          {open && spot && (
            <motion.div key="scrim" className="fixed inset-0 z-[60]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setOpen(false)}>
              <motion.div
                id={menuId}
                role="menu"
                aria-label="Apps"
                onClick={(e) => e.stopPropagation()}
                initial={{ opacity: 0, scale: 0.86, y: -6 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.92, y: -4, transition: { duration: 0.14 } }}
                transition={spring.bouncy}
                style={{ top: spot.top, left: spot.left, transformOrigin: 'top left' }}
                className="glass absolute w-[min(300px,calc(100vw-24px))] rounded-[22px] p-1.5 text-ink"
              >
                <a
                  ref={(el) => {
                    items.current[0] = el;
                  }}
                  role="menuitem"
                  href={vaultUrl}
                  onClick={() => haptic('tick')}
                  className="flex items-center gap-3 rounded-[16px] px-3 py-2.5 outline-none transition-colors hover:bg-ink/[0.05] focus-visible:bg-ink/[0.06]"
                >
                  <HexMark size={36} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15.5px] font-semibold tracking-[-0.01em]">Digamber Vault</span>
                    <span className="block text-[13px] leading-snug text-ink-3">P2P, Marketplace and your Vault balance</span>
                  </span>
                </a>
                <button
                  ref={(el) => {
                    items.current[1] = el;
                  }}
                  type="button"
                  role="menuitemradio"
                  aria-checked="true"
                  onClick={() => setOpen(false)}
                  className="flex w-full items-center gap-3 rounded-[16px] px-3 py-2.5 text-left outline-none transition-colors hover:bg-ink/[0.05] focus-visible:bg-ink/[0.06]"
                >
                  <WalletGlyph />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15.5px] font-semibold tracking-[-0.01em]">Digamber Wallet</span>
                    <span className="block text-[13px] leading-snug text-ink-3">Your keys, every coin</span>
                  </span>
                  <IconCheck size={19} strokeWidth={2.2} className="text-up" />
                </button>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}

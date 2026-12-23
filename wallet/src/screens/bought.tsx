import { useEffect, useState } from 'react';
import { MotionConfig, motion } from 'motion/react';
import type { Prefs } from '../app/store';
import { idbGet } from '../core/idb';
import { paidWell, tellBought } from '../ramp/bought';
import { HexMark } from '../ui/brand';
import { IconCheck, IconWarn } from '../ui/icons';
import { Button } from '../ui/kit';
import { spring } from '../ui/motion';

export function Bought() {
  const [well] = useState(() => paidWell(window.location.href));

  useEffect(() => {
    tellBought(well);
    window.history.replaceState(null, '', '/bought');
    idbGet<Prefs>('prefs').then(
      (p) => {
        if (p?.appearance === 'light' || p?.appearance === 'dark') document.documentElement.dataset.theme = p.appearance;
      },
      () => undefined,
    );
  }, [well]);

  const close = () => {
    window.close();
    window.setTimeout(() => window.location.replace('/'), 350);
  };

  return (
    <MotionConfig reducedMotion="user">
      <main className="page items-center justify-center bg-canvas px-7 text-center">
        <motion.span
          initial={{ opacity: 0, scale: 0.7 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={spring.bouncy}
          className={`flex h-20 w-20 items-center justify-center rounded-full ${well ? 'bg-up/12 text-up' : 'bg-warn/12 text-warn'}`}
        >
          {well ? <IconCheck size={36} strokeWidth={2.4} /> : <IconWarn size={34} strokeWidth={2} />}
        </motion.span>
        <h1 className="mt-7 text-[26px] font-semibold leading-tight tracking-[-0.025em]">{well ? 'Your order is placed' : 'The payment did not go through'}</h1>
        <p className="mt-2.5 max-w-[34ch] text-[16px] leading-[1.55] text-ink-2">
          {well ? 'The coins come to your wallet by themselves, usually within minutes.' : 'Go back to your wallet and try again, or pick another company there.'}
        </p>
        <Button className="mt-8 max-w-[280px]" onClick={close}>
          Back to my wallet
        </Button>
        <span className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-2 pb-[calc(env(safe-area-inset-bottom)+22px)] text-[14px] font-medium text-ink-3">
          <HexMark size={20} />
          Digamber Wallet
        </span>
      </main>
    </MotionConfig>
  );
}

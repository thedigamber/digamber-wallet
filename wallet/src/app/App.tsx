import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, MotionConfig, motion, useIsPresent } from 'motion/react';
import { HexMark } from '../ui/brand';
import { SheetDepthProvider, ToastProvider, useSheetDepth } from '../ui/kit';
import { spring } from '../ui/motion';
import { SkyLayers, skyEdges, useLiveHour } from '../ui/sky';
import { skyAt } from '../ui/skymodel';
import { ConnectProvider } from '../connect/provider';
import { DraftProvider } from '../screens/onboarding';
import { Unlock } from '../screens/unlock';
import { HoldingsProvider } from './holdings-provider';
import { NavProvider } from './nav';
import { Stack, mainScreen, onboardingScreen } from './routes';
import { WalletProvider, useWallet } from './store';

function Boot() {
  const hour = useLiveHour();
  const sky = useMemo(() => skyAt(hour), [hour]);
  return (
    <div className="page items-center justify-center" aria-busy="true" {...skyEdges(sky)}>
      <SkyLayers state={sky} />
      <motion.div initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} transition={{ ...spring.soft, delay: 0.15 }} className="relative">
        <HexMark size={56} />
      </motion.div>
    </div>
  );
}

function NoSecureContext() {
  return (
    <div className="page justify-center px-6">
      <HexMark size={44} />
      <h1 className="mt-5 text-[24px] font-semibold tracking-[-0.02em]">This browser cannot open the wallet</h1>
      <p className="mt-2 text-[15.5px] leading-[1.55] text-ink-2">The wallet needs a secure connection and local storage. Open wallet.digamber.in in Chrome, Safari or Firefox, and do not use a private window.</p>
    </div>
  );
}

function Depth({ children }: { children: ReactNode }) {
  const depth = useSheetDepth();
  return (
    <div className="absolute inset-0 bg-black">
      <motion.div className="absolute inset-0 overflow-hidden bg-canvas" animate={depth > 0 ? { scale: 0.94, borderRadius: 26, y: 6 } : { scale: 1, borderRadius: 0, y: 0 }} transition={spring.sheet}>
        {children}
      </motion.div>
    </div>
  );
}

function Leaving({ children }: { children: ReactNode }) {
  const present = useIsPresent();
  return (
    <div className={present ? 'absolute inset-0' : 'pointer-events-none absolute inset-0'} aria-hidden={present ? undefined : true} inert={!present}>
      {children}
    </div>
  );
}

function Phases() {
  const { phase } = useWallet();
  const [entry, setEntry] = useState({ phase, n: 0 });
  if (entry.phase !== phase) setEntry({ phase, n: entry.n + 1 });
  return (
    <AnimatePresence initial={false}>
      <motion.div key={`${phase}:${entry.n}`} className="absolute inset-0" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}>
        <Leaving>
          {phase === 'boot' ? (
            <Boot />
          ) : phase === 'new' ? (
            <NavProvider root={{ name: 'intro' }}>
              <DraftProvider>
                <Stack render={onboardingScreen} />
              </DraftProvider>
            </NavProvider>
          ) : phase === 'locked' ? (
            <Unlock />
          ) : (
            <HoldingsProvider>
              <NavProvider root={{ name: 'tabs' }}>
                <ConnectProvider>
                  <Stack render={mainScreen} />
                </ConnectProvider>
              </NavProvider>
            </HoldingsProvider>
          )}
        </Leaving>
      </motion.div>
    </AnimatePresence>
  );
}

function Appearance() {
  const { prefs } = useWallet();
  useEffect(() => {
    const el = document.documentElement;
    if (prefs.appearance === 'system') delete el.dataset.theme;
    else el.dataset.theme = prefs.appearance;
  }, [prefs.appearance]);
  return null;
}

export function App() {
  const secure = typeof window !== 'undefined' && window.isSecureContext && Boolean(window.crypto?.subtle) && typeof indexedDB !== 'undefined';
  if (!secure) return <NoSecureContext />;
  return (
    <MotionConfig reducedMotion="user">
      <SheetDepthProvider>
        <ToastProvider>
          <WalletProvider>
            <Appearance />
            <Depth>
              <Phases />
            </Depth>
          </WalletProvider>
        </ToastProvider>
      </SheetDepthProvider>
    </MotionConfig>
  );
}

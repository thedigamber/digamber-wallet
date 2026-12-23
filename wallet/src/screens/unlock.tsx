import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { WrongPasswordError } from '../core/seal';
import { useWallet } from '../app/store';
import { onLink, peekLink } from '../connect/link';
import { HexMark, AppSwitch, VAULT_FALLBACK } from '../ui/brand';
import { IconFingerprint } from '../ui/icons';
import { Button, Notice, Sheet, Spinner, cx } from '../ui/kit';
import { haptic, spring } from '../ui/motion';
import { SkyLayers, setThemeColor, useLiveHour } from '../ui/sky';
import { skyAt } from '../ui/skymodel';

function greeting(h: number): string {
  if (h >= 4.5 && h < 12) return 'Good morning';
  if (h >= 12 && h < 17) return 'Good afternoon';
  if (h >= 17 && h < 21.5) return 'Good evening';
  return 'Welcome back';
}

export function Unlock() {
  const { unlock, unlockWithFingerprint, fingerprint, stored, config, removeWallet } = useWallet();
  const hour = useLiveHour();
  const sky = useMemo(() => skyAt(hour), [hour]);
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fails, setFails] = useState(0);
  const [shake, setShake] = useState(0);
  const [waitUntil, setWaitUntil] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [forgot, setForgot] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [fpBusy, setFpBusy] = useState(false);
  const waiting = useSyncExternalStore(onLink, peekLink) !== null;
  const tried = useRef(false);
  const pwId = useId();
  const canFingerprint = fingerprint.available && fingerprint.saved && Boolean(stored?.box.deviceKey);

  useEffect(() => {
    setThemeColor(sky.top);
  }, [sky.top]);

  useEffect(() => {
    if (!waitUntil) return;
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(t);
  }, [waitUntil]);

  const finger = async () => {
    if (fpBusy) return;
    setError(null);
    setFpBusy(true);
    const ok = await unlockWithFingerprint();
    setFpBusy(false);
    if (!ok) setError('Fingerprint did not unlock the wallet. Use your password.');
  };

  useEffect(() => {
    if (canFingerprint && !tried.current) {
      tried.current = true;
      finger();
    }
  });

  const left = Math.max(0, Math.ceil((waitUntil - now) / 1000));
  const submit = async () => {
    if (!pw || busy || left > 0) return;
    setBusy(true);
    setError(null);
    try {
      await unlock(pw);
      haptic('success');
    } catch (err) {
      const n = fails + 1;
      setFails(n);
      setPw('');
      setShake((s) => s + 1);
      haptic('error');
      if (err instanceof WrongPasswordError) {
        setError('That password is not right. Try again.');
        if (n >= 5) {
          const until = Date.now() + Math.min(300, 15 * 2 ** (n - 5)) * 1000;
          setWaitUntil(until);
          setNow(Date.now());
        }
      } else {
        setError('The wallet could not be opened on this device. Close other tabs and try again.');
      }
      setBusy(false);
    }
  };

  return (
    <div className="page overflow-hidden text-white">
      <SkyLayers state={sky} />
      <div className="relative z-10 flex h-full flex-col pt-safe">
        <header className="flex h-14 items-center px-4">
          <AppSwitch vaultUrl={config?.vaultUrl || VAULT_FALLBACK} />
        </header>
        <div className="flex flex-1 flex-col items-center justify-center px-7 text-center">
          <motion.div initial={{ opacity: 0, scale: 0.7 }} animate={{ opacity: 1, scale: 1 }} transition={spring.soft} className="relative">
            <span className="absolute inset-[-24px] rounded-full bg-[radial-gradient(closest-side,rgb(255_220_160/0.4),transparent)]" aria-hidden="true" />
            <HexMark size={56} className="relative drop-shadow-[0_8px_24px_rgb(0_0_0/0.25)]" />
          </motion.div>
          <motion.h1 initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring.soft, delay: 0.08 }} className="mt-6 text-[32px] font-semibold tracking-[-0.03em]">
            {greeting(hour)}
          </motion.h1>
          <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.18 }} className="mt-1.5 text-[15.5px] text-white/75">
            {waiting ? 'Open the wallet to go on with the app.' : 'Enter your password to open the wallet.'}
          </motion.p>
          <form
            className="mt-8 w-full max-w-[340px]"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <input type="text" name="username" autoComplete="username" value="Digamber Wallet" readOnly hidden />
            <motion.div key={shake} animate={shake ? { x: [0, -12, 10, -7, 4, 0] } : undefined} transition={{ duration: 0.42 }} className={cx('glass-sky flex h-[56px] items-center rounded-full px-5', error && 'ring-2 ring-[#ff8a8f]/70')}>
              <label htmlFor={pwId} className="sr-only">
                Password
              </label>
              <input
                id={pwId}
                type="password"
                value={pw}
                onChange={(e) => setPw(e.target.value)}
                autoComplete="current-password"
                autoFocus={!canFingerprint}
                placeholder="Password"
                className="h-full min-w-0 flex-1 bg-transparent text-center text-[17px] text-white outline-none placeholder:text-white/55"
              />
            </motion.div>
            <AnimatePresence>
              {error && (
                <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} role="alert" className="mt-3 text-[14px] font-medium text-white">
                  {error}
                </motion.p>
              )}
            </AnimatePresence>
            <motion.button
              type="submit"
              whileTap={{ scale: 0.97 }}
              disabled={!pw || busy || left > 0}
              className="mt-4 flex h-[56px] w-full items-center justify-center gap-2 rounded-full bg-white text-[16.5px] font-semibold text-[#0a0e17] shadow-[0_12px_32px_-12px_rgb(0_0_0/0.5)] transition-opacity disabled:opacity-60"
            >
              {busy ? <Spinner size={18} /> : null}
              {busy ? 'Unlocking' : left > 0 ? `Try again in ${left} s` : 'Unlock'}
            </motion.button>
          </form>
        </div>
        <div className="flex flex-col items-center gap-1 px-5 pb-[calc(env(safe-area-inset-bottom)+16px)]">
          {canFingerprint && (
            <motion.button type="button" whileTap={{ scale: 0.92 }} onClick={finger} aria-label="Use fingerprint" className="glass-sky relative mb-3 inline-flex h-16 w-16 items-center justify-center rounded-full text-white">
              {fpBusy && <span className="ring-pulse absolute inset-0 rounded-full bg-white/30" />}
              <IconFingerprint size={30} strokeWidth={1.7} />
            </motion.button>
          )}
          <button type="button" onClick={() => setForgot(true)} className="h-11 rounded-full px-4 text-[14.5px] font-semibold text-white/80 hover:text-white">
            Forgot your password?
          </button>
        </div>
      </div>
      <Sheet open={forgot} onClose={() => setForgot(false)} title="Forgot your password?" busy={removing}>
        <p className="text-[15px] leading-[1.55] text-ink-2">Remove this wallet from the device, then restore it with your recovery phrase and a new password. Your coins stay on the blockchain.</p>
        <Notice tone="warn" className="mt-4">
          Without the recovery phrase the wallet cannot be opened again.
        </Notice>
        <div className="mt-5 space-y-2">
          <Button
            kind="danger"
            loading={removing}
            onClick={async () => {
              setRemoving(true);
              await removeWallet();
            }}
          >
            I have my phrase, remove and restore
          </Button>
          <Button kind="ghost" onClick={() => setForgot(false)} disabled={removing}>
            Keep trying my password
          </Button>
        </div>
      </Sheet>
    </div>
  );
}

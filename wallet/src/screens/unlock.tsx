import { useEffect, useRef, useState } from 'react';
import { WrongPasswordError } from '../core/seal';
import { useWallet } from '../app/store';
import { HexMark, ModeSwitch } from '../ui/brand';
import { IconFingerprint } from '../ui/icons';
import { Btn, Field, Notice, Screen, Sheet } from '../ui/kit';
import { VAULT_FALLBACK } from './onboarding';

export function Unlock() {
  const { unlock, unlockWithFingerprint, fingerprint, stored, config, removeWallet } = useWallet();
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fails, setFails] = useState(0);
  const [waitUntil, setWaitUntil] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [forgot, setForgot] = useState(false);
  const [removing, setRemoving] = useState(false);
  const tried = useRef(false);
  const canFingerprint = fingerprint.available && fingerprint.saved && Boolean(stored?.box.deviceKey);

  useEffect(() => {
    if (!waitUntil) return;
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(t);
  }, [waitUntil]);

  const finger = async () => {
    setError(null);
    const ok = await unlockWithFingerprint();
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
    } catch (err) {
      const n = fails + 1;
      setFails(n);
      setPw('');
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
    <Screen
      footer={
        <div className="space-y-2">
          <Btn loading={busy} disabled={!pw || left > 0} onClick={submit}>
            {busy ? 'Unlocking' : left > 0 ? `Try again in ${left} s` : 'Unlock'}
          </Btn>
          {canFingerprint && (
            <Btn kind="line" onClick={finger}>
              <IconFingerprint size={20} strokeWidth={2} />
              Use fingerprint
            </Btn>
          )}
          <Btn kind="ghost" onClick={() => setForgot(true)}>
            Forgot your password?
          </Btn>
        </div>
      }
    >
      <header className="flex h-14 items-center justify-center pt-safe">
        <ModeSwitch vaultUrl={config?.vaultUrl || VAULT_FALLBACK} />
      </header>
      <div className="px-5 pt-12">
        <HexMark size={44} />
        <h1 className="mt-5 text-[26px] font-semibold leading-tight tracking-[-0.01em]">Unlock wallet</h1>
        <p className="mt-1.5 text-[15px] text-muted">Enter the password for this device.</p>
      </div>
      <form
        className="mt-6 space-y-3 px-5 pb-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <input type="text" name="username" autoComplete="username" value="Digamber Wallet" readOnly hidden />
        <Field label="Password" type="password" value={pw} onChange={setPw} autoComplete="current-password" onEnter={submit} autoFocus={!canFingerprint} />
        {error && <Notice tone="bad">{error}</Notice>}
      </form>
      <Sheet open={forgot} onClose={() => setForgot(false)} title="Forgot your password?" busy={removing}>
        <p className="text-[15px] leading-[1.55] text-muted">Remove this wallet from the device, then restore it with your recovery phrase and a new password. Your coins stay on the blockchain.</p>
        <Notice tone="warn" className="mt-4">
          Without the recovery phrase the wallet cannot be opened again.
        </Notice>
        <div className="mt-5 space-y-2">
          <Btn
            kind="danger"
            loading={removing}
            onClick={async () => {
              setRemoving(true);
              await removeWallet();
            }}
          >
            I have my 12 words, remove and restore
          </Btn>
          <Btn kind="ghost" onClick={() => setForgot(false)} disabled={removing}>
            Keep trying my password
          </Btn>
        </div>
      </Sheet>
    </Screen>
  );
}

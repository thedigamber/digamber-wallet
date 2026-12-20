import { HDNodeWallet } from 'ethers';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { randomBytes, wipe } from '../core/bytes';
import { askToKeepStorage, idbClear, idbGet, idbSet } from '../core/idb';
import { evmAccount, normalizePhrase } from '../core/phrase';
import { KeyBox, addDeviceKey, changePassword as rewrapPassword, createKeyBox, removeDeviceKey, unlockWithDeviceKey, unlockWithPassword } from '../core/seal';
import { Token } from '../chain/chains';
import { Me, WalletConfig, api } from './api';
import { fingerprintForget, fingerprintLoad, fingerprintSave, fingerprintStatus } from './bridge';

export interface StoredWallet {
  box: KeyBox;
  address: string;
  createdAt: number;
  imported: boolean;
}

export interface Prefs {
  currency: string;
  autoLockMin: number;
  custom: Token[];
}

export interface Session {
  phrase: string;
  wallet: HDNodeWallet;
  address: string;
  dek: Uint8Array;
}

export type Phase = 'boot' | 'new' | 'locked' | 'open';

const DEFAULT_PREFS: Prefs = { currency: 'USD', autoLockMin: 5, custom: [] };
export const AUTO_LOCK_CHOICES = [1, 5, 15, 60];

interface Ctx {
  phase: Phase;
  stored: StoredWallet | null;
  session: Session | null;
  prefs: Prefs;
  config: WalletConfig | null;
  me: Me | null;
  fingerprint: { available: boolean; saved: boolean };
  createWallet: (phrase: string, password: string, imported: boolean) => Promise<void>;
  unlock: (password: string) => Promise<void>;
  unlockWithFingerprint: () => Promise<boolean>;
  checkPassword: (password: string) => Promise<boolean>;
  lock: () => void;
  removeWallet: () => Promise<void>;
  changePassword: (current: string, next: string) => Promise<void>;
  setFingerprint: (on: boolean) => Promise<boolean>;
  setPrefs: (patch: Partial<Prefs>) => Promise<void>;
  refreshMe: () => Promise<void>;
}

const WalletCtx = createContext<Ctx | null>(null);

export function useWallet(): Ctx {
  const c = useContext(WalletCtx);
  if (!c) throw new Error('Wallet context is missing');
  return c;
}

function openSession(phrase: string, dek: Uint8Array): Session {
  const wallet = evmAccount(phrase);
  return { phrase, wallet, address: wallet.address, dek };
}

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const [phase, setPhase] = useState<Phase>('boot');
  const [stored, setStored] = useState<StoredWallet | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [prefs, setPrefsState] = useState<Prefs>(DEFAULT_PREFS);
  const [config, setConfig] = useState<WalletConfig | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [fingerprint, setFp] = useState({ available: false, saved: false });
  const sessionRef = useRef<Session | null>(null);
  const prefsRef = useRef<Prefs>(DEFAULT_PREFS);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  useEffect(() => {
    let alive = true;
    (async () => {
      const [w, p] = await Promise.all([idbGet<StoredWallet>('wallet'), idbGet<Prefs>('prefs')]);
      if (!alive) return;
      if (p) {
        prefsRef.current = { ...DEFAULT_PREFS, ...p };
        setPrefsState(prefsRef.current);
      }
      setStored(w || null);
      setPhase(w ? 'locked' : 'new');
      const fp = await fingerprintStatus().catch(() => ({ available: false, saved: false }));
      if (alive) setFp({ available: fp.available, saved: Boolean(w && w.box.deviceKey && fp.saved) });
    })().catch(() => setPhase('new'));
    api
      .config()
      .then((c) => alive && setConfig(c))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const refreshMe = useCallback(async () => {
    try {
      setMe(await api.me());
    } catch {
      setMe({ signedIn: false, uid: null, name: null, links: [] });
    }
  }, []);

  useEffect(() => {
    refreshMe();
  }, [refreshMe]);

  const lock = useCallback(() => {
    const s = sessionRef.current;
    if (s) wipe(s.dek);
    sessionRef.current = null;
    setSession(null);
    setPhase((p) => (p === 'open' ? 'locked' : p));
  }, []);

  const createWallet = useCallback(async (phrase: string, password: string, imported: boolean) => {
    const clean = normalizePhrase(phrase);
    const { box, dek } = await createKeyBox(clean, password);
    const s = openSession(clean, dek);
    const record: StoredWallet = { box, address: s.address, createdAt: Date.now(), imported };
    await idbSet('wallet', record);
    askToKeepStorage().catch(() => false);
    setStored(record);
    setSession(s);
    setPhase('open');
  }, []);

  const unlock = useCallback(
    async (password: string) => {
      if (!stored) throw new Error('No wallet on this device.');
      const { secret, dek } = await unlockWithPassword(stored.box, password);
      setSession(openSession(secret, dek));
      setPhase('open');
    },
    [stored],
  );

  const unlockWithFingerprint = useCallback(async () => {
    if (!stored || !stored.box.deviceKey) return false;
    const key = await fingerprintLoad();
    if (!key) return false;
    try {
      const { secret, dek } = await unlockWithDeviceKey(stored.box, key);
      setSession(openSession(secret, dek));
      setPhase('open');
      return true;
    } catch {
      return false;
    } finally {
      wipe(key);
    }
  }, [stored]);

  const checkPassword = useCallback(
    async (password: string) => {
      if (!stored) return false;
      try {
        const { dek } = await unlockWithPassword(stored.box, password);
        wipe(dek);
        return true;
      } catch {
        return false;
      }
    },
    [stored],
  );

  const removeWallet = useCallback(async () => {
    lock();
    await fingerprintForget().catch(() => undefined);
    await idbClear();
    setStored(null);
    prefsRef.current = DEFAULT_PREFS;
    setPrefsState(DEFAULT_PREFS);
    setFp((f) => ({ ...f, saved: false }));
    setPhase('new');
  }, [lock]);

  const changePassword = useCallback(
    async (current: string, next: string) => {
      if (!stored) throw new Error('No wallet on this device.');
      const { dek } = await unlockWithPassword(stored.box, current);
      const box = await rewrapPassword(stored.box, dek, next);
      wipe(dek);
      const record = { ...stored, box };
      await idbSet('wallet', record);
      setStored(record);
    },
    [stored],
  );

  const setFingerprint = useCallback(
    async (on: boolean) => {
      const s = sessionRef.current;
      if (!stored) return false;
      if (!on) {
        await fingerprintForget().catch(() => undefined);
        const record = { ...stored, box: removeDeviceKey(stored.box) };
        await idbSet('wallet', record);
        setStored(record);
        setFp((f) => ({ ...f, saved: false }));
        return true;
      }
      if (!s) return false;
      const key = randomBytes(32);
      try {
        const ok = await fingerprintSave(key);
        if (!ok) return false;
        const record = { ...stored, box: await addDeviceKey(stored.box, s.dek, key) };
        await idbSet('wallet', record);
        setStored(record);
        setFp((f) => ({ ...f, saved: true }));
        return true;
      } finally {
        wipe(key);
      }
    },
    [stored],
  );

  const setPrefs = useCallback(async (patch: Partial<Prefs>) => {
    const next = { ...prefsRef.current, ...patch };
    prefsRef.current = next;
    setPrefsState(next);
    await idbSet('prefs', next);
  }, []);

  useEffect(() => {
    if (phase !== 'open') return;
    const limit = prefs.autoLockMin * 60_000;
    let last = Date.now();
    let hiddenAt: number | null = null;
    const touch = () => {
      last = Date.now();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') hiddenAt = Date.now();
      else {
        if (hiddenAt && Date.now() - hiddenAt >= limit) lock();
        hiddenAt = null;
        touch();
      }
    };
    const timer = window.setInterval(() => {
      if (Date.now() - last >= limit) lock();
    }, 10_000);
    window.addEventListener('pointerdown', touch, { passive: true });
    window.addEventListener('keydown', touch);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('pointerdown', touch);
      window.removeEventListener('keydown', touch);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [phase, prefs.autoLockMin, lock]);

  const value = useMemo<Ctx>(
    () => ({
      phase,
      stored,
      session,
      prefs,
      config,
      me,
      fingerprint,
      createWallet,
      unlock,
      unlockWithFingerprint,
      checkPassword,
      lock,
      removeWallet,
      changePassword,
      setFingerprint,
      setPrefs,
      refreshMe,
    }),
    [phase, stored, session, prefs, config, me, fingerprint, createWallet, unlock, unlockWithFingerprint, checkPassword, lock, removeWallet, changePassword, setFingerprint, setPrefs, refreshMe],
  );

  return <WalletCtx.Provider value={value}>{children}</WalletCtx.Provider>;
}

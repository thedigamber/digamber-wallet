import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Asset } from '../chain/assets';

export type Tab = 'home' | 'swap' | 'activity' | 'settings';

export type Paper = 'walletconnect' | 'libraries' | 'fonts-and-icons';

export type Route =
  | { name: 'tabs' }
  | { name: 'coin'; asset: Asset }
  | { name: 'receive'; asset?: Asset }
  | { name: 'send'; asset?: Asset; to?: string; amount?: string }
  | { name: 'transfer'; dir?: 'in' | 'out' }
  | { name: 'swap'; from?: Asset; to?: Asset; toVault?: boolean }
  | { name: 'ramp'; side: 'buy' | 'sell' }
  | { name: 'buy'; coin: Asset }
  | { name: 'sell'; coin: Asset }
  | { name: 'manage' }
  | { name: 'addToken'; net?: string; address?: string }
  | { name: 'networks' }
  | { name: 'addNetwork' }
  | { name: 'addresses' }
  | { name: 'apps' }
  | { name: 'licenses' }
  | { name: 'license'; paper: Paper }
  | { name: 'showPhrase' }
  | { name: 'password' }
  | { name: 'item'; id: string }
  | { name: 'intro' }
  | { name: 'newPhrase' }
  | { name: 'checkPhrase' }
  | { name: 'setPassword'; imported: boolean }
  | { name: 'import' };

export interface NavApi {
  top: Route;
  depth: number;
  dir: 1 | -1;
  tab: Tab;
  setTab: (t: Tab) => void;
  push: (r: Route) => void;
  back: () => void;
  reset: (r: Route) => void;
}

export const NavCtx = createContext<NavApi | null>(null);

export function useNav(): NavApi {
  const c = useContext(NavCtx);
  if (!c) throw new Error('Navigation context is missing');
  return c;
}

export function NavProvider({ root, children }: { root: Route; children: React.ReactNode }) {
  const [state, setState] = useState<{ stack: Route[]; dir: 1 | -1 }>({ stack: [root], dir: 1 });
  const [tab, setTabState] = useState<Tab>('home');
  const base = useRef(0);
  const len = useRef(1);

  useEffect(() => {
    base.current = typeof window.history.state?.dv === 'number' ? window.history.state.dv : 0;
    window.history.replaceState({ dv: base.current }, '');
    const onPop = (e: PopStateEvent) => {
      const at = typeof e.state?.dv === 'number' ? e.state.dv : base.current;
      const keep = Math.max(1, Math.min(len.current, at - base.current + 1));
      len.current = keep;
      setState((s) => (keep < s.stack.length ? { stack: s.stack.slice(0, keep), dir: -1 } : s));
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const push = useCallback((r: Route) => {
    window.history.pushState({ dv: base.current + len.current }, '');
    len.current += 1;
    setState((s) => ({ stack: [...s.stack, r], dir: 1 }));
  }, []);

  const back = useCallback(() => {
    if (len.current > 1) window.history.back();
  }, []);

  const reset = useCallback((r: Route) => {
    const extra = len.current - 1;
    len.current = 1;
    setState({ stack: [r], dir: -1 });
    if (extra > 0) window.history.go(-extra);
  }, []);

  const setTab = useCallback((t: Tab) => {
    setTabState(t);
  }, []);

  const value = useMemo<NavApi>(
    () => ({ top: state.stack[state.stack.length - 1], depth: state.stack.length - 1, dir: state.dir, tab, setTab, push, back, reset }),
    [state, tab, setTab, push, back, reset],
  );
  return <NavCtx.Provider value={value}>{children}</NavCtx.Provider>;
}

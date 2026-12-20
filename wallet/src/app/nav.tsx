import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

export type Tab = 'home' | 'activity' | 'settings';

export type Route =
  | { name: 'tabs' }
  | { name: 'coin'; key: string }
  | { name: 'receive'; key?: string }
  | { name: 'send'; key?: string; to?: string }
  | { name: 'transfer'; dir?: 'in' | 'out' }
  | { name: 'addToken' }
  | { name: 'showPhrase' }
  | { name: 'password' }
  | { name: 'item'; id: string }
  | { name: 'intro' }
  | { name: 'newPhrase' }
  | { name: 'checkPhrase' }
  | { name: 'setPassword'; imported: boolean }
  | { name: 'import' };

interface NavCtx {
  top: Route;
  depth: number;
  tab: Tab;
  setTab: (t: Tab) => void;
  push: (r: Route) => void;
  back: () => void;
  reset: (r: Route) => void;
}

const Ctx = createContext<NavCtx | null>(null);

export function useNav(): NavCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('Navigation context is missing');
  return c;
}

export function NavProvider({ root, children }: { root: Route; children: React.ReactNode }) {
  const [stack, setStack] = useState<Route[]>([root]);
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
      setStack((s) => (keep < s.length ? s.slice(0, keep) : s));
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const push = useCallback((r: Route) => {
    window.history.pushState({ dv: base.current + len.current }, '');
    len.current += 1;
    setStack((s) => [...s, r]);
    window.scrollTo(0, 0);
  }, []);

  const back = useCallback(() => {
    if (len.current > 1) window.history.back();
  }, []);

  const reset = useCallback((r: Route) => {
    const extra = len.current - 1;
    len.current = 1;
    setStack([r]);
    if (extra > 0) window.history.go(-extra);
    window.scrollTo(0, 0);
  }, []);

  const setTab = useCallback((t: Tab) => {
    setTabState(t);
    window.scrollTo(0, 0);
  }, []);

  const value = useMemo(() => ({ top: stack[stack.length - 1], depth: stack.length - 1, tab, setTab, push, back, reset }), [stack, tab, setTab, push, back, reset]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

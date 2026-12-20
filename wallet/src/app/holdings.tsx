import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { loadBalances } from '../chain/balances';
import { BSC, CHAINS, Token, USDT_BSC, allTokens, isStable, tokenKey } from '../chain/chains';
import { toNumber } from '../chain/format';
import { receiptStatus } from '../chain/send';
import { ActivityItem, findArrivals, itemFor, loadActivity, loadSnapshot, saveActivity, saveSnapshot } from './activity';
import { Prices, VaultMove, api } from './api';
import { useWallet } from './store';

export interface Holding {
  token: Token;
  raw: bigint;
  usd: number | null;
}

interface HoldingsCtx {
  ready: boolean;
  loading: boolean;
  holdings: Holding[];
  visible: Holding[];
  balanceOf: (t: Token) => bigint;
  usdOf: (t: Token, raw: bigint) => number | null;
  totalUsd: number;
  networksUsed: number;
  failedChains: number[];
  prices: Prices | null;
  fiat: (usd: number) => number;
  activity: ActivityItem[];
  refresh: () => Promise<void>;
  addActivity: (item: ActivityItem) => Promise<void>;
}

const Ctx = createContext<HoldingsCtx | null>(null);

export function useHoldings(): HoldingsCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('Holdings context is missing');
  return c;
}

const ALWAYS = new Set([tokenKey(USDT_BSC), tokenKey(CHAINS[0].native), tokenKey(CHAINS[1].native)]);

function priceOf(prices: Prices | null, t: Token): number | null {
  if (isStable(t.symbol) && !t.custom) return 1;
  if (!prices || t.custom) return null;
  const p = prices.usd[t.symbol];
  return typeof p === 'number' && Number.isFinite(p) ? p : null;
}

function vaultItem(m: VaultMove): ActivityItem {
  const raw = (() => {
    const [w, f = ''] = String(m.amount).split('.');
    return BigInt(w + f.padEnd(18, '0').slice(0, 18));
  })();
  return itemFor(m.direction === 'in' ? 'fromVault' : 'toVault', USDT_BSC, raw, {
    id: `vault:${m.id}`,
    hash: m.hash,
    status: m.status,
    at: Date.parse(m.at) || Date.now(),
    counterparty: null,
  });
}

export function HoldingsProvider({ children }: { children: React.ReactNode }) {
  const { session, prefs, me } = useWallet();
  const address = session?.address || null;
  const tokens = useMemo(() => allTokens(prefs.custom), [prefs.custom]);
  const byKey = useMemo(() => new Map(tokens.map((t) => [tokenKey(t), t])), [tokens]);
  const [balances, setBalances] = useState<Map<string, bigint> | null>(null);
  const [failedChains, setFailed] = useState<number[]>([]);
  const [prices, setPrices] = useState<Prices | null>(null);
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [loading, setLoading] = useState(false);
  const busy = useRef(false);
  const activityRef = useRef<ActivityItem[]>([]);

  const commitActivity = useCallback(
    async (items: ActivityItem[]) => {
      if (!address) return;
      const sorted = [...items].sort((a, b) => b.at - a.at);
      activityRef.current = sorted;
      setActivity(sorted);
      await saveActivity(address, sorted);
    },
    [address],
  );

  useEffect(() => {
    setBalances(null);
    setActivity([]);
    activityRef.current = [];
    if (!address) return;
    loadActivity(address).then((items) => {
      activityRef.current = items;
      setActivity(items);
    });
  }, [address]);

  const refresh = useCallback(async () => {
    if (!address || busy.current) return;
    busy.current = true;
    setLoading(true);
    try {
      const [result, priceList, moves] = await Promise.all([
        loadBalances(address, tokens),
        api.prices().catch(() => null),
        me?.signedIn && me.links.some((l) => l.toLowerCase() === address.toLowerCase()) ? api.vaultMoves(address).catch(() => null) : Promise.resolve(null),
      ]);
      if (priceList) setPrices(priceList);
      setFailed(result.chains.filter((c) => !c.ok).map((c) => c.chainId));

      let items = [...activityRef.current];
      if (moves) {
        const hashes = new Set(moves.moves.map((m) => (m.hash || '').toLowerCase()).filter(Boolean));
        const map = new Map(items.filter((i) => i.id.startsWith('vault:') || !i.hash || !hashes.has(i.hash.toLowerCase())).map((i) => [i.id, i]));
        for (const m of moves.moves) map.set(`vault:${m.id}`, vaultItem(m));
        items = [...map.values()];
      }
      const pending = items.filter((i) => i.status === 'pending' && i.hash && !i.id.startsWith('vault:'));
      for (const p of pending.slice(0, 10)) {
        try {
          const st = await receiptStatus(p.chainId, p.hash as string);
          if (st !== 'pending') items = items.map((i) => (i.id === p.id ? { ...i, status: st } : i));
          else if (Date.now() - p.at > 30 * 60_000) items = items.map((i) => (i.id === p.id ? { ...i, status: 'failed' } : i));
        } catch {
          continue;
        }
      }
      const okChains = new Set(result.chains.filter((c) => c.ok).map((c) => c.chainId));
      const snap = await loadSnapshot(address);
      const scoped = new Map([...result.balances].filter(([k]) => okChains.has(Number(k.split(':')[0]))));
      const arrivals = findArrivals(snap, scoped, byKey, items);
      if (arrivals.length) items = [...arrivals, ...items];
      const merged = new Map(snap ? Object.entries(snap).map(([k, v]) => [k, BigInt(v)]) : []);
      scoped.forEach((v, k) => merged.set(k, v));
      await saveSnapshot(address, merged);
      setBalances(merged);
      await commitActivity(items);
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }, [address, tokens, byKey, me, commitActivity]);

  useEffect(() => {
    if (!address) return;
    refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, 30_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [address, refresh]);

  const addActivity = useCallback(
    async (item: ActivityItem) => {
      const items = [item, ...activityRef.current.filter((i) => i.id !== item.id)];
      await commitActivity(items);
    },
    [commitActivity],
  );

  const value = useMemo<HoldingsCtx>(() => {
    const balanceOf = (t: Token) => (balances ? balances.get(tokenKey(t)) ?? 0n : 0n);
    const usdOf = (t: Token, raw: bigint) => {
      const p = priceOf(prices, t);
      return p === null ? null : toNumber(raw, t.decimals) * p;
    };
    const holdings = tokens.map((t) => {
      const raw = balanceOf(t);
      return { token: t, raw, usd: usdOf(t, raw) };
    });
    const visible = holdings
      .filter((h) => h.raw > 0n || ALWAYS.has(tokenKey(h.token)) || h.token.custom)
      .sort((a, b) => {
        const av = a.usd ?? 0;
        const bv = b.usd ?? 0;
        if (bv !== av) return bv - av;
        const aw = tokenKey(a.token) === tokenKey(USDT_BSC) ? 0 : a.token.chainId === BSC ? 1 : 2;
        const bw = tokenKey(b.token) === tokenKey(USDT_BSC) ? 0 : b.token.chainId === BSC ? 1 : 2;
        return aw - bw;
      });
    const totalUsd = holdings.reduce((s, h) => s + (h.usd ?? 0), 0);
    const networksUsed = new Set(holdings.filter((h) => h.raw > 0n).map((h) => h.token.chainId)).size;
    const rate = prefs.currency === 'USD' ? 1 : prices?.fiat?.[prefs.currency] ?? null;
    const fiat = (usd: number) => usd * (rate ?? 1);
    return {
      ready: balances !== null,
      loading,
      holdings,
      visible,
      balanceOf,
      usdOf,
      totalUsd,
      networksUsed,
      failedChains,
      prices,
      fiat,
      activity,
      refresh,
      addActivity,
    };
  }, [balances, prices, tokens, loading, failedChains, activity, refresh, addActivity, prefs.currency]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useMoney() {
  const { prefs } = useWallet();
  const { prices } = useHoldings();
  const currency = prefs.currency === 'USD' || prices?.fiat?.[prefs.currency] ? prefs.currency : 'USD';
  return { currency };
}

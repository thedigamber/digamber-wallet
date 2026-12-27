import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { STABLES, VAULT_COIN, assetKey, cleanAsset, defaultAssets, isPopular, knownAsset, loadCatalog, logoPath, nativeOf, priceId, type Asset } from '../chain/assets';
import { endingNets, isClosed } from '../chain/ending';
import { formatFiat, formatPrice, toNumber } from '../chain/format';
import { givenUp, loadBalances, mayRecover, ownerOf, remoteHistory, txSight, type Found, type RemoteTx } from '../chain/engine';
import { evmBalances } from '../chain/evm';
import { isAdded, network } from '../chain/networks';
import { solBalances } from '../chain/sol';
import { solAddressFor } from '../core/keys';
import { followSwap, type SwapNote } from '../swap/follow';
import { ActivityItem, findArrivals, itemFor, loadActivity, loadSnapshot, saveActivity, saveSnapshot } from './activity';
import { api, type Prices, type TokenPrice, type VaultMove } from './api';
import { HoldingsCtx, type Holding, type HoldingsApi } from './holdings';
import { useWallet } from './store';

const REMOTE_NETS = new Set(['btc', 'ltc', 'doge', 'sol', 'tron', 'bch', 'zec', 'dash', 'ton', 'xrp', 'xlm', 'ada', 'algo', 'apt', 'move', 'xtz', 'fil', 'egld', 'stx']);
const SWAP_LOOK_MS = 9000;
const SCAN_NETS = ['1', '56', '137', '8453', '42161', '10', '43114'];
const STABLE_KEYS = new Set(STABLES.map(assetKey));

function vaultItem(m: VaultMove): ActivityItem {
  const [w, f = ''] = String(m.amount).split('.');
  const raw = BigInt(w + f.padEnd(18, '0').slice(0, 18));
  return itemFor(m.direction === 'in' ? 'fromVault' : 'toVault', VAULT_COIN, raw, {
    id: `vault:${m.id}`,
    hash: m.hash,
    status: m.status,
    at: Date.parse(m.at) || Date.now(),
    counterparty: null,
  });
}

function remoteItem(net: string, tx: RemoteTx, icon: string | null): ActivityItem {
  return {
    id: `${net}:${tx.hash}:${tx.asset}`,
    kind: tx.out ? 'sent' : 'received',
    net,
    asset: tx.asset,
    symbol: tx.symbol,
    decimals: tx.decimals,
    icon,
    amount: tx.amount,
    counterparty: tx.counterparty,
    hash: tx.hash,
    status: tx.status,
    at: tx.at,
    gasless: false,
    fee: tx.fee ?? null,
    remote: true,
  };
}

export function HoldingsProvider({ children }: { children: React.ReactNode }) {
  const { session, prefs, setPrefs, setSolPath, me, config } = useWallet();
  const address = session?.address || null;
  const addresses = session?.addresses ?? null;
  const [balances, setBalances] = useState<Map<string, bigint> | null>(null);
  const [failed, setFailed] = useState<string[]>([]);
  const [prices, setPrices] = useState<Prices | null>(null);
  const [tokenPrices, setTokenPrices] = useState<Record<string, TokenPrice>>({});
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [remote, setRemote] = useState<ActivityItem[]>([]);
  const [loading, setLoading] = useState(false);
  const busy = useRef(false);
  const rechecked = useRef(new Set<string>());
  const activityRef = useRef<ActivityItem[]>([]);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const scanned = useRef(false);
  const searched = useRef(false);
  const refreshSoon = useRef<(() => void) | null>(null);

  const assets = useMemo<Asset[]>(() => {
    if (prefs.assets) return prefs.assets;
    return defaultAssets();
  }, [prefs.assets]);
  const byKey = useMemo(() => new Map(assets.map((a) => [assetKey(a), a])), [assets]);

  useEffect(() => {
    if (prefs.assets || !address) return;
    (async () => {
      const list = defaultAssets();
      const keys = new Set(list.map(assetKey));
      const add = (a: Asset | null) => {
        if (!a) return;
        const k = assetKey(a);
        if (keys.has(k)) return;
        keys.add(k);
        list.push(a);
      };
      for (const t of prefs.custom || []) add({ net: String(t.chainId), address: t.address, symbol: t.symbol, name: t.name, decimals: t.decimals, custom: true });
      const snap = await loadSnapshot(address);
      if (snap) {
        for (const [k, v] of Object.entries(snap)) {
          if (v !== '0') add(knownAsset(k));
        }
      }
      await setPrefs({ assets: list.map(cleanAsset), custom: [] });
    })().catch(() => undefined);
  }, [prefs.assets, prefs.custom, address, setPrefs]);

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
    setRemote([]);
    activityRef.current = [];
    scanned.current = false;
    searched.current = false;
    if (!address) return;
    loadActivity(address).then((items) => {
      activityRef.current = items;
      setActivity(items);
    });
  }, [address]);

  const enable = useCallback(
    async (list: Asset[]) => {
      const cur = prefsRef.current.assets ?? defaultAssets();
      const keys = new Set(cur.map(assetKey));
      const hidden = new Set(prefsRef.current.hidden ?? []);
      const add = list.filter((a) => !keys.has(assetKey(a)) && !hidden.has(assetKey(a)));
      if (!add.length) return;
      await setPrefs({ assets: [...cur, ...add.map(cleanAsset)] });
    },
    [setPrefs],
  );

  const discover = useCallback(
    async (found: Found[]) => {
      if (!found.length) return;
      const out: Asset[] = [];
      for (const f of found) {
        const cat = await loadCatalog(f.net);
        const hit = cat.find((a) => a.address === f.address);
        if (hit) out.push(hit);
      }
      await enable(out);
    },
    [enable],
  );

  const scanEvm = useCallback(async () => {
    if (!addresses || scanned.current) return;
    scanned.current = true;
    const hits: Asset[] = [];
    await Promise.all(
      SCAN_NETS.map(async (net) => {
        try {
          const cat = (await loadCatalog(net)).filter((a) => (a as Asset & { popular?: boolean }).popular).slice(0, 360);
          if (!cat.length) return;
          const got = await evmBalances(Number(net), addresses.evm, cat);
          for (const a of cat) if ((got.get(assetKey(a)) ?? 0n) > 0n) hits.push(a);
        } catch {
          return;
        }
      }),
    );
    await enable(hits);
  }, [addresses, enable]);

  const scanEnding = useCallback(async () => {
    if (!addresses || searched.current) return;
    searched.current = true;
    const hits: Asset[] = [];
    await Promise.all(
      endingNets(['closing', 'stopped', 'care']).map(async (net) => {
        if (!network(net)) return;
        const list = [nativeOf(net), ...(await loadCatalog(net)).filter(isPopular).slice(0, 200)];
        const got = await loadBalances(addresses, list).catch(() => null);
        if (got) for (const a of list) if ((got.balances.get(assetKey(a)) ?? 0n) > 0n) hits.push(a);
      }),
    );
    await enable(hits);
  }, [addresses, enable]);

  const loadPrices = useCallback(async (list: Asset[]) => {
    const ids = [...new Set(list.map(priceId).filter((x): x is string => Boolean(x)))];
    const [base, tokens] = await Promise.all([api.prices().catch(() => null), ids.length ? api.tokenPrices(ids).catch(() => null) : Promise.resolve(null)]);
    if (base) setPrices(base);
    if (tokens?.prices) setTokenPrices((p) => ({ ...p, ...tokens.prices }));
  }, []);

  const refresh = useCallback(async () => {
    if (!address || !addresses || busy.current) return;
    busy.current = true;
    setLoading(true);
    try {
      const linked = Boolean(me?.signedIn && me.links.some((l) => l.toLowerCase() === address.toLowerCase()));
      const [result, , moves] = await Promise.all([loadBalances(addresses, assets), loadPrices(assets), linked ? api.vaultMoves(address).catch(() => null) : Promise.resolve(null)]);
      setFailed(result.failed);

      const mergeMoves = (list: ActivityItem[]): ActivityItem[] => {
        if (!moves) return list;
        const hashes = new Set(moves.moves.map((m) => (m.hash || '').toLowerCase()).filter(Boolean));
        const map = new Map(list.filter((i) => i.id.startsWith('vault:') || !i.hash || !hashes.has(i.hash.toLowerCase())).map((i) => [i.id, i]));
        for (const m of moves.moves) map.set(`vault:${m.id}`, vaultItem(m));
        return [...map.values()];
      };
      const seen = mergeMoves([...activityRef.current]);
      const ours = seen.filter((i) => i.hash && !i.id.startsWith('vault:') && i.kind !== 'swap');
      const pending = ours.filter((i) => i.status === 'pending').slice(0, 12);
      const doubtful = ours.filter((i) => i.status === 'failed' && !rechecked.current.has(i.id) && mayRecover(i.net, Date.now() - i.at)).slice(0, 4);
      doubtful.forEach((i) => rechecked.current.add(i.id));
      const statuses = new Map<string, ActivityItem['status']>();
      await Promise.all(
        [...pending, ...doubtful].map(async (p) => {
          try {
            const st = await txSight(p.net, p.hash as string, ownerOf(addresses, p.net));
            if (st === 'done' || st === 'failed') statuses.set(p.id, st);
            else if (givenUp(p.net, st, Date.now() - p.at)) statuses.set(p.id, 'failed');
            else if (p.status === 'failed' && st === 'pending') statuses.set(p.id, 'pending');
          } catch {
            return;
          }
        }),
      );
      const okNets = new Set(assets.map((a) => a.net).filter((n) => !result.failed.includes(n)));
      const snap = await loadSnapshot(address);
      const scoped = new Map([...result.balances].filter(([k]) => okNets.has(k.slice(0, k.indexOf(':')))));
      const arrivals = findArrivals(snap, scoped, byKey, seen, REMOTE_NETS);
      const merged = new Map(snap ? Object.entries(snap).map(([k, v]) => [k, BigInt(v)]) : []);
      scoped.forEach((v, k) => merged.set(k, v));
      await saveSnapshot(address, merged);
      setBalances(merged);
      let items = mergeMoves([...activityRef.current]).map((i) => (statuses.has(i.id) && i.kind !== 'swap' ? { ...i, status: statuses.get(i.id) as ActivityItem['status'] } : i));
      const ids = new Set(items.map((i) => i.id));
      items = [...arrivals.filter((a) => !ids.has(a.id)), ...items];
      await commitActivity(items);
      discover(result.found).catch(() => undefined);
      if (!scanned.current) scanEvm().catch(() => undefined);
      if (!searched.current) scanEnding().catch(() => undefined);
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }, [address, addresses, assets, byKey, me, commitActivity, loadPrices, discover, scanEvm, scanEnding]);

  useEffect(() => {
    if (!address) return;
    refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, 45_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [address, refresh]);

  const remoteAt = useRef<{ at: number; key: string }>({ at: 0, key: '' });
  useEffect(() => {
    if (!addresses) return;
    const nets = [...new Set(assets.map((a) => a.net).filter((n) => REMOTE_NETS.has(n)))];
    const key = `${addresses.evm}|${nets.join(',')}|${addresses.sol}`;
    if (remoteAt.current.key === key && Date.now() - remoteAt.current.at < 120_000) return;
    remoteAt.current = { at: Date.now(), key };
    let alive = true;
    const shown = new Map(assets.map((a) => [assetKey(a), logoPath(a)]));
    Promise.all(
      nets.map(async (net) => {
        const txs = await remoteHistory(net, ownerOf(addresses, net)).catch(() => []);
        return txs.filter((t) => /^[1-9]\d*$/.test(String(t.amount)) && shown.has(t.asset)).map((t) => remoteItem(net, t, shown.get(t.asset) ?? null));
      }),
    ).then((lists) => alive && setRemote(lists.flat()));
    return () => {
      alive = false;
    };
  }, [addresses, assets, balances]);

  useEffect(() => {
    if (!session || prefs.solChecked) return;
    let alive = true;
    (async () => {
      const other = prefs.solPath === 'tw' ? 'phantom' : 'tw';
      const otherAddr = solAddressFor(session.phrase, other);
      const sol = nativeOf('sol');
      const [mine, theirs] = await Promise.all([solBalances(session.addresses.sol, [sol]), solBalances(otherAddr, [sol])]);
      if (!alive) return;
      const mineHas = (mine.balances.get('sol:native') ?? 0n) > 0n || mine.found.length > 0;
      const theirsHas = (theirs.balances.get('sol:native') ?? 0n) > 0n || theirs.found.length > 0;
      if (!mineHas && theirsHas) await setSolPath(other);
      else await setPrefs({ solChecked: true });
    })().catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [session, prefs.solChecked, prefs.solPath, setSolPath, setPrefs]);

  const addActivity = useCallback(
    async (item: ActivityItem) => {
      const items = [item, ...activityRef.current.filter((i) => i.id !== item.id)];
      await commitActivity(items);
    },
    [commitActivity],
  );

  const looking = useRef(false);
  const lookAtSwaps = useCallback(async () => {
    if (looking.current) return;
    const open = activityRef.current.filter((i) => i.kind === 'swap' && i.status === 'pending' && i.swap && i.hash).slice(0, 8);
    if (!open.length) return;
    looking.current = true;
    try {
      const steps = await Promise.all(open.map((i) => followSwap(i.swap as SwapNote, i.hash as string, i.at).then((s) => [i.id, s] as const).catch(() => null)));
      const next = new Map(steps.filter((s): s is NonNullable<typeof s> => s !== null));
      let changed = false;
      let ended = false;
      const items = activityRef.current.map((i) => {
        const s = next.get(i.id);
        if (!s || (s.status === i.status && JSON.stringify(s.note) === JSON.stringify(i.swap))) return i;
        changed = true;
        if (s.status !== i.status) ended = true;
        return { ...i, status: s.status, swap: s.note };
      });
      if (changed) await commitActivity(items);
      if (ended) refreshSoon.current?.();
    } finally {
      looking.current = false;
    }
  }, [commitActivity]);

  const openSwaps = activity.some((i) => i.kind === 'swap' && i.status === 'pending');
  useEffect(() => {
    if (!openSwaps) return;
    lookAtSwaps().catch(() => undefined);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') lookAtSwaps().catch(() => undefined);
    }, SWAP_LOOK_MS);
    return () => window.clearInterval(timer);
  }, [openSwaps, lookAtSwaps]);

  const setEnabled = useCallback(
    async (a: Asset, on: boolean) => {
      const cur = prefsRef.current.assets ?? defaultAssets();
      const k = assetKey(a);
      const hidden = new Set(prefsRef.current.hidden ?? []);
      if (on) {
        hidden.delete(k);
        const next = cur.some((x) => assetKey(x) === k) ? cur : [...cur, cleanAsset(a)];
        await setPrefs({ assets: next, hidden: [...hidden] });
      } else {
        hidden.add(k);
        await setPrefs({ assets: cur.filter((x) => assetKey(x) !== k), hidden: [...hidden] });
      }
      const n = network(a.net);
      if (on && n) refreshSoon.current?.();
    },
    [setPrefs],
  );
  refreshSoon.current = () => window.setTimeout(() => refresh(), 300);

  const value = useMemo<HoldingsApi>(() => {
    const rate = prefs.currency === 'USD' ? 1 : (prices?.fiat?.[prefs.currency] ?? null);
    const currency = rate === null ? 'USD' : prefs.currency;
    const toFiat = (usd: number) => usd * (rate ?? 1);
    const priceOf = (a: Asset): number | null => {
      if (isClosed(a.net)) return null;
      const id = priceId(a);
      const t = id ? tokenPrices[id] : undefined;
      if (t && Number.isFinite(t.usd) && t.usd > 0) return t.usd;
      if (!a.address && !isAdded(a.net)) {
        const p = prices?.usd?.[network(a.net)?.symbol ?? ''];
        if (typeof p === 'number' && Number.isFinite(p)) return p;
      }
      if (STABLE_KEYS.has(assetKey(a))) return 1;
      return null;
    };
    const change24Of = (a: Asset): number | null => {
      const id = priceId(a);
      const c = id ? tokenPrices[id]?.chg24 : null;
      return typeof c === 'number' && Number.isFinite(c) ? c : null;
    };
    const balanceOf = (a: Asset) => (balances ? (balances.get(assetKey(a)) ?? 0n) : 0n);
    const order = new Map(assets.map((a, i) => [assetKey(a), i]));
    const holdings: Holding[] = assets
      .filter((a) => !isClosed(a.net) || balanceOf(a) > 0n)
      .map((a) => {
        const raw = balanceOf(a);
        const price = priceOf(a);
        const amount = toNumber(raw, a.decimals);
        return { asset: a, key: assetKey(a), raw, amount, price, change24: change24Of(a), usd: price === null ? null : amount * price };
      })
      .sort((x, y) => {
        const xv = x.usd ?? 0;
        const yv = y.usd ?? 0;
        if (yv !== xv) return yv - xv;
        if ((y.raw > 0n ? 1 : 0) !== (x.raw > 0n ? 1 : 0)) return (y.raw > 0n ? 1 : 0) - (x.raw > 0n ? 1 : 0);
        return (order.get(x.key) ?? 0) - (order.get(y.key) ?? 0);
      });
    const totalUsd = holdings.reduce((s, h) => s + (h.usd ?? 0), 0);
    let change = 0;
    let known = false;
    for (const h of holdings) {
      if (h.usd && h.change24 !== null && h.change24 > -99) {
        change += h.usd - h.usd / (1 + h.change24 / 100);
        known = true;
      }
    }
    const byHash = new Set(activity.map((i) => (i.hash || '').toLowerCase()).filter(Boolean));
    const merged = [...activity, ...remote.filter((r) => !byHash.has((r.hash || '').toLowerCase()))].sort((a, b) => b.at - a.at);
    const currencies = ['USD', ...Object.keys(prices?.fiat || {}).filter((c) => c !== 'USD')];
    return {
      ready: balances !== null,
      loading,
      holdings,
      totalUsd,
      change24Usd: known ? change : null,
      failed,
      activity: merged,
      currency,
      currencies,
      money: (usd: number) => formatFiat(toFiat(usd), currency),
      priceText: (usd: number) => formatPrice(toFiat(usd), currency),
      toFiat,
      holdingOf: (a: Asset) => holdings.find((h) => h.key === assetKey(a)),
      balanceOf,
      priceOf,
      change24Of,
      isEnabled: (a: Asset) => order.has(assetKey(a)),
      setEnabled,
      refresh,
      addActivity,
    };
  }, [balances, prices, tokenPrices, assets, loading, failed, activity, remote, refresh, addActivity, setEnabled, prefs.currency, config]);

  return <HoldingsCtx.Provider value={value}>{children}</HoldingsCtx.Provider>;
}

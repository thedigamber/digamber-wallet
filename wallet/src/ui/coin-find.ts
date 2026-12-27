import { useEffect, useMemo, useState } from 'react';
import { CATALOG_NETS, STABLES, allNatives, assetKey, isPopular, loadCatalog, type Asset } from '../chain/assets';
import { isClosed } from '../chain/ending';
import { isCalled, netWords, network } from '../chain/networks';
import { useWallet } from '../app/store';

const DOLLARS = new Set(['USDT', 'USDC', 'USDT0', 'USDC.E', 'DAI', 'XDAI', 'WXDAI', 'USD', 'USDG']);

export function rankCoin(a: Asset, q: string): number {
  const s = a.symbol.toLowerCase();
  const n = a.name.toLowerCase();
  let r = s === q || (!a.address && isCalled(a.net, q)) ? 0 : s.startsWith(q) ? 1 : n.startsWith(q) ? 2 : s.includes(q) ? 3 : n.includes(q) ? 4 : 9;
  if (r === 9) {
    const words = q.split(/\s+/).filter(Boolean);
    const own = `${s} ${n}`;
    const around = netWords(a.net);
    if (!words.length || !words.every((w) => own.includes(w) || around.includes(` ${w}`))) return 9;
    r = words.some((w) => s === w) ? 1.5 : 5;
  }
  if (!a.address && !DOLLARS.has(a.symbol.toUpperCase())) r -= 0.5;
  if (isPopular(a)) r -= 0.25;
  return r;
}

export function useCatalogs(nets: string[], active: boolean): { assets: Asset[]; loading: boolean } {
  const [state, setState] = useState<{ key: string; assets: Asset[]; loading: boolean }>({ key: '', assets: [], loading: false });
  const key = nets.join(',');
  useEffect(() => {
    if (!active) return;
    let alive = true;
    setState((s) => ({ key, assets: s.key === key ? s.assets : [], loading: true }));
    Promise.all((key ? key.split(',') : []).map((n) => loadCatalog(n))).then((lists) => {
      if (alive) setState({ key, assets: lists.flat(), loading: false });
    });
    return () => {
      alive = false;
    };
  }, [key, active]);
  return state.key === key ? { assets: state.assets, loading: state.loading } : { assets: [], loading: active };
}

export const TOP_COINS: string[] = ['btc:native', '1:native', '56:native', 'sol:native', ...STABLES.slice(0, 4).map(assetKey), 'ton:native', 'xrp:native', 'tron:native', 'doge:native', 'ltc:native', 'ada:native', 'sui:native', '137:native', '43114:native', '8453:native', '42161:native', 'zec:native', 'bch:native', 'dot:native', 'near:native', 'xlm:native', 'atom:native', 'rune:native', 'apt:native'];

export function useCoinFind(o: { q: string; net: string | null; own: Asset[]; ok?: (a: Asset) => boolean; max?: number }): { list: Asset[]; loading: boolean } {
  const query = o.q.trim().toLowerCase();
  const { prefs, config } = useWallet();
  const nets = useMemo(() => (o.net ? (CATALOG_NETS.has(o.net) ? [o.net] : []) : query ? [...CATALOG_NETS].filter((n) => !isClosed(n)) : []), [o.net, query === '', config]);
  const { assets, loading } = useCatalogs(nets, nets.length > 0);
  const natives = useMemo(() => allNatives(), [prefs.ownNets, config]);
  const ownKey = o.own.map(assetKey).join('|');
  const list = useMemo(() => {
    const seen = new Set<string>();
    const out: Asset[] = [];
    const max = o.max ?? 120;
    const put = (a: Asset) => {
      const k = assetKey(a);
      if (seen.has(k) || out.length >= max || (o.ok && !o.ok(a))) return;
      seen.add(k);
      out.push(a);
    };
    const inNet = (a: Asset) => !o.net || a.net === o.net;
    const pool = [...o.own, ...natives, ...STABLES, ...assets].filter(inNet);
    if (!query) {
      if (o.net) pool.forEach(put);
      else {
        const by = new Map([...natives, ...STABLES].map((a) => [assetKey(a), a]));
        o.own.forEach(put);
        TOP_COINS.forEach((k) => by.has(k) && put(by.get(k) as Asset));
        natives.forEach(put);
      }
      return out;
    }
    pool
      .map((a) => ({ a, r: rankCoin(a, query) }))
      .filter((x) => x.r < 9)
      .sort((x, y) => x.r - y.r || (network(x.a.net)?.rank ?? 99) - (network(y.a.net)?.rank ?? 99))
      .forEach((x) => put(x.a));
    return out;
  }, [query, o.net, assets, natives, ownKey, o.ok, o.max]);
  return { list, loading };
}

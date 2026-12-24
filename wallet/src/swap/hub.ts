import { STABLES, assetKey, nativeOf, type Asset } from '../chain/assets';
import { fitting } from './quotes';

const HUBS: Asset[] = [
  ...['56:USDT', '8453:USDC', '1:USDC', '1:USDT', 'sol:USDC', '42161:USDC'].map((k) => {
    const [net, symbol] = k.split(':');
    return STABLES.find((s) => s.net === net && s.symbol === symbol) as Asset;
  }),
  nativeOf('1'),
  nativeOf('56'),
  nativeOf('btc'),
];

export function throughHub(from: Asset, to: Asset, on: readonly string[]): Asset | null {
  let best: { hub: Asset; score: number } | null = null;
  for (const hub of HUBS) {
    const k = assetKey(hub);
    if (k === assetKey(from) || k === assetKey(to)) continue;
    const a = fitting({ from, to: hub }, on).length;
    const b = a ? fitting({ from: hub, to }, on).length : 0;
    if (!a || !b) continue;
    const score = Math.min(a, b) * 10 + a + b;
    if (!best || score > best.score) best = { hub, score };
  }
  return best?.hub ?? null;
}

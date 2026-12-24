import type { Asset } from '../../chain/assets';
import type { Followed, SwapService, SwapState } from '../types';
import { NoOffer } from '../types';
import { code, FLIP } from '../nets';
import { lessSlip, whole } from '../units';
import { call, hashOf, make, messageOf, query, soon } from './shared';

const COINS: Record<string, Record<string, string>> = {
  btc: { native: 'BTC' },
  '1': { native: 'ETH', '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48': 'USDC', '0xdac17f958d2ee523a2206206994597c13d831ec7': 'USDT', '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599': 'WBTC', '0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf': 'CBBTC', '0x826180541412d574cf1336d22c0c0a287822678a': 'FLIP' },
  '42161': { native: 'ETH', '0xaf88d065e77c8cc2239327c5edb3a432268e5831': 'USDC', '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9': 'USDT' },
  '56': { native: 'BNB', '0x55d398326f99059ff775485246999027b3197955': 'USDT' },
  sol: { native: 'SOL', EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: 'USDC', Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: 'USDT' },
  tron: { native: 'TRX', TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t: 'USDT' },
  dot: { native: 'DOT', '1984': 'USDT', '1337': 'USDC' },
};

function coinOf(a: Asset): string | null {
  const m = COINS[a.net];
  if (!m) return null;
  if (!a.address) return m.native;
  return m[/^\d+$/.test(a.net) ? a.address.toLowerCase() : a.address] ?? null;
}

interface Quote {
  type: string;
  egressAmount: string;
  estimatedPrice: string;
  recommendedSlippageTolerancePercent?: number;
  recommendedRetryDurationMinutes?: number;
  estimatedDurationSeconds?: number;
  isVaultSwap?: boolean;
  isOnChain?: boolean;
}

function scaled(price: string, places: number): bigint {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(price);
  if (!m) throw new NoOffer('none');
  return BigInt(m[1] + (m[2] ?? '').slice(0, places).padEnd(places, '0'));
}

const PLACES = 30;

export function floorPrice(price: string, fromDecimals: number, toDecimals: number, bps: number): string {
  let x = lessSlip(scaled(price, PLACES), bps) << 128n;
  const move = toDecimals - fromDecimals - PLACES;
  x = move >= 0 ? x * 10n ** BigInt(move) : x / 10n ** BigInt(-move);
  return x.toString();
}

let commission: { at: number; bps: Promise<number> } | null = null;

function brokerBps(): Promise<number> {
  if (!commission || Date.now() - commission.at > 30 * 60_000) {
    const bps = call<{ cfBrokerCommissionBps?: number }>(null, 'flip', '/api/networkInfo').then((r) => Number(r.cfBrokerCommissionBps ?? 0));
    commission = { at: Date.now(), bps };
    bps.catch(() => (commission = null));
  }
  return commission.bps;
}

export const flip: SwapService = {
  id: 'flip',
  name: 'Chainflip',
  site: 'https://chainflip.io',
  fits: (a) => a.from.net !== a.to.net && coinOf(a.from) !== null && coinOf(a.to) !== null,
  async offers(ask) {
    if (ask.recipientMemo) return [];
    const src = { chain: String(code(FLIP, ask.from.net)), asset: String(coinOf(ask.from)) };
    const dst = { chain: String(code(FLIP, ask.to.net)), asset: String(coinOf(ask.to)) };
    const load = async (signal: AbortSignal | null) => {
      const bps = await brokerBps();
      const list = await call<Quote[]>(signal ? { signal } : null, 'flip', `/v2/quote${query({ amount: ask.amount.toString(), srcChain: src.chain, srcAsset: src.asset, destChain: dst.chain, destAsset: dst.asset, isVaultSwap: false, isOnChain: false, brokerCommissionBps: bps || null, dcaV2Enabled: false })}`).catch((e) => {
        const m = messageOf(e);
        if (/below minimum|too low|minimum/i.test(m)) throw new NoOffer('small');
        throw new NoOffer('none');
      });
      const q = list.find((x) => x.type === 'REGULAR');
      if (!q) throw new NoOffer('none');
      return q;
    };
    const q = await load(ask.signal);
    const slip = (x: Quote) => Math.min(1500, Math.max(ask.slippage, Math.round((x.recommendedSlippageTolerancePercent ?? 1) * 100)));
    return [
      make({
        service: 'flip',
        name: 'Chainflip',
        icon: 'chainflip',
        out: whole(q.egressAmount),
        min: lessSlip(whole(q.egressAmount), slip(q)),
        seconds: q.estimatedDurationSeconds ?? null,
        route: 'deposit',
        prepare: async () => {
          const x = await load(null);
          const r = await call<{ id?: string; depositAddress?: string; estimatedExpiryTime?: number }>(null, 'flip', '/api/openSwapDepositChannel', {
            timeout: 40_000,
            json: {
              srcAsset: src,
              destAsset: dst,
              srcAddress: ask.sender,
              destAddress: ask.recipient,
              fillOrKillParams: { refundAddress: ask.sender, retryDurationBlocks: Math.max(10, Math.ceil((x.recommendedRetryDurationMinutes ?? 15) * 10)), minPriceX128: floorPrice(x.estimatedPrice, ask.from.decimals, ask.to.decimals, slip(x)), maxOraclePriceSlippage: null, refundCcmMetadata: null },
              amount: ask.amount.toString(),
              quote: x,
            },
          });
          if (!r.id || !r.depositAddress) throw new NoOffer('none');
          return {
            out: whole(x.egressAmount),
            min: lessSlip(whole(x.egressAmount), slip(x)),
            action: { kind: 'pay' as const, to: r.depositAddress, amount: ask.amount, memo: null },
            track: { service: 'flip', id: r.id, deposit: r.depositAddress },
            until: Math.min(soon(180), r.estimatedExpiryTime ? r.estimatedExpiryTime - 15 * 60_000 : Infinity),
          };
        },
      }),
    ];
  },
  async state(f: Followed): Promise<SwapState> {
    const link = `https://scan.chainflip.io/channels/${encodeURIComponent(f.track.id ?? '')}`;
    const r = await call<{ state?: string; swapEgress?: { amount?: string; txRef?: string }; refundEgress?: { txRef?: string } }>(null, 'flip', `/v2/swaps/${encodeURIComponent(f.track.id ?? '')}`);
    if (r.state === 'COMPLETED' || r.state === 'SENT') {
      if (r.swapEgress) return { phase: 'done', outHash: hashOf(r.swapEgress.txRef), received: r.swapEgress.amount ?? null, link };
      return { phase: 'refunded', link };
    }
    if (r.state === 'FAILED') return { phase: r.refundEgress ? 'refunded' : 'failed', link };
    return { phase: r.state === 'WAITING' || !r.state ? 'waiting' : 'moving', link };
  },
};

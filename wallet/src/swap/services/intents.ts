import type { Asset } from '../../chain/assets';
import type { Followed, Offer, SwapAsk, SwapService, SwapState } from '../types';
import { NoOffer } from '../types';
import { code, INTENTS, isEvm } from '../nets';
import { human, whole } from '../units';
import { call, hashOf, make, messageOf, query } from './shared';

interface Coin {
  assetId: string;
  decimals: number;
  blockchain: string;
  symbol: string;
  contractAddress?: string | null;
  price?: number;
}

interface Quote {
  depositAddress?: string;
  depositMemo?: string;
  amountOut: string;
  minAmountOut: string;
  timeEstimate?: number;
  deadline?: string;
  timeWhenInactive?: string;
}

let list: { at: number; coins: Promise<Coin[]> } | null = null;

export function intentCoins(): Promise<Coin[]> {
  if (!list || Date.now() - list.at > 10 * 60_000) {
    const coins = call<Coin[]>(null, 'intents', '/tokens').then((r) => (Array.isArray(r) ? r.filter((c) => !/deprecated|omni/i.test(c.symbol)) : []));
    list = { at: Date.now(), coins };
    coins.catch(() => (list = null));
  }
  return list.coins;
}

const WRAP = 'wrap.near';

export function intentCoin(coins: Coin[], a: Asset): Coin | null {
  const chain = code(INTENTS, a.net);
  if (!chain) return null;
  const here = coins.filter((c) => c.blockchain === chain);
  if (!a.address) {
    if (a.net === 'near') return here.find((c) => c.contractAddress === WRAP) ?? null;
    return here.find((c) => !c.contractAddress) ?? null;
  }
  const want = a.net === 'xlm' ? a.address.split('-').pop() ?? '' : a.address;
  const low = isEvm(a.net) || a.net === 'apt' || a.net === 'move';
  return here.find((c) => (low ? c.contractAddress?.toLowerCase() === want.toLowerCase() : c.contractAddress === want) && (a.net !== 'xlm' || a.address?.startsWith(`${c.symbol}-`))) ?? null;
}

function bodyOf(ask: SwapAsk, a: Coin, b: Coin, dry: boolean) {
  const slow = ask.from.net === 'btc' || ask.from.net === 'bch' || ask.from.net === 'ltc' || ask.from.net === 'zec' || ask.from.net === 'dash' || ask.from.net === 'doge';
  return {
    dry,
    depositMode: ask.from.net === 'xlm' ? 'MEMO' : 'SIMPLE',
    swapType: 'EXACT_INPUT',
    slippageTolerance: ask.slippage,
    originAsset: a.assetId,
    depositType: 'ORIGIN_CHAIN',
    destinationAsset: b.assetId,
    amount: ask.amount.toString(),
    refundTo: ask.sender,
    refundType: 'ORIGIN_CHAIN',
    recipient: ask.recipient,
    recipientType: 'DESTINATION_CHAIN',
    deadline: new Date(Date.now() + (slow ? 6 * 3600_000 : 40 * 60_000)).toISOString(),
    referral: 'digamber',
    quoteWaitingTimeMs: dry ? 0 : 3000,
  };
}

function trouble(e: unknown): never {
  const m = messageOf(e);
  if (/too low|at least|minimum/i.test(m)) throw new NoOffer('small', /(\d[\d.]*)/.exec(m)?.[1] ?? null);
  throw e;
}

export const intents: SwapService = {
  id: 'intents',
  name: 'NEAR Intents',
  site: 'https://near-intents.org',
  fits: (a) => INTENTS.has(a.from.net) && INTENTS.has(a.to.net) && !(a.to.net === 'near' && !a.to.address),
  async offers(ask) {
    if (ask.recipientMemo) return [];
    const coins = await intentCoins();
    const a = intentCoin(coins, ask.from);
    const b = intentCoin(coins, ask.to);
    if (!a || !b || a.assetId === b.assetId || a.decimals !== ask.from.decimals || b.decimals !== ask.to.decimals) return [];
    const r = await call<{ quote?: Quote }>(ask, 'intents', '/quote', { json: bodyOf(ask, a, b, true) }).catch(trouble);
    const q = r.quote;
    if (!q) return [];
    const offers: Offer[] = [
      make({
        service: 'intents',
        name: 'NEAR Intents',
        icon: 'near-intents',
        out: whole(q.amountOut),
        min: whole(q.minAmountOut),
        seconds: q.timeEstimate ?? null,
        route: 'deposit',
        prepare: async () => {
          const real = await call<{ quote?: Quote; correlationId?: string }>(null, 'intents', '/quote', { json: bodyOf(ask, a, b, false), timeout: 30_000 }).catch(trouble);
          const x = real.quote;
          if (!x?.depositAddress) throw new NoOffer('none');
          const to = x.depositAddress;
          const memo = x.depositMemo ?? null;
          const until = Math.min(Date.now() + 90_000, x.deadline ? Date.parse(x.deadline) : Infinity);
          return {
            out: whole(x.amountOut),
            min: whole(x.minAmountOut),
            action:
              ask.from.net === 'near' && !ask.from.address
                ? {
                    kind: 'near' as const,
                    calls: [
                      { contract: WRAP, method: 'near_deposit', args: {}, gas: 15_000_000_000_000n, deposit: ask.amount },
                      { contract: WRAP, method: 'storage_deposit', args: { account_id: to, registration_only: true }, gas: 15_000_000_000_000n, deposit: 1_250_000_000_000_000_000_000n },
                      { contract: WRAP, method: 'ft_transfer', args: { receiver_id: to, amount: ask.amount.toString() }, gas: 30_000_000_000_000n, deposit: 1n },
                    ],
                  }
                : { kind: 'pay' as const, to, amount: ask.amount, memo },
            track: { service: 'intents', deposit: to, ...(memo ? { memo } : {}) },
            until,
            sent: async (hash: string) => {
              await call(null, 'intents', '/deposit/submit', { json: { txHash: hash.split('#')[0], depositAddress: to, ...(memo ? { memo } : {}), ...(ask.from.net === 'near' ? { nearSenderAccount: ask.sender } : {}) } }).catch(() => null);
            },
          };
        },
      }),
    ];
    return offers;
  },
  async state(f: Followed): Promise<SwapState> {
    const r = await call<{ status?: string; swapDetails?: { amountOut?: string; destinationChainTxHashes?: Array<{ hash?: string; explorerUrl?: string }>; refundedAmount?: string } }>(null, 'intents', `/status${query({ depositAddress: f.track.deposit, depositMemo: f.track.memo })}`);
    const out = r.swapDetails?.destinationChainTxHashes?.[0];
    const link = `https://explorer.near-intents.org/transactions/${encodeURIComponent(f.track.deposit ?? '')}`;
    switch (r.status) {
      case 'SUCCESS':
        return { phase: 'done', outHash: hashOf(out?.hash), received: r.swapDetails?.amountOut ?? null, link };
      case 'REFUNDED':
        return { phase: 'refunded', link };
      case 'FAILED':
        return { phase: 'failed', link };
      case 'PROCESSING':
        return { phase: 'moving', link };
      case 'INCOMPLETE_DEPOSIT':
        return { phase: 'action', link };
      default:
        return { phase: 'waiting', link };
    }
  },
};

export function leastText(a: Asset, raw: bigint): string {
  return `${human(a, raw)} ${a.symbol}`;
}

import { getAddress } from 'ethers';
import type { Asset } from '../../chain/assets';
import type { Followed, SwapAction, SwapAsk, SwapService, SwapState } from '../types';
import { NoOffer } from '../types';
import { code, isEvm, onBoth, SYMBIOSIS } from '../nets';
import { whole } from '../units';
import { call, hashOf, make, messageOf, soon, tooMany } from './shared';

interface Coin {
  address: string;
  chainId: number;
  decimals: number;
  symbol: string;
  attributes?: { solana?: string; ton?: string };
}

type Tx = {
  to?: string;
  data?: string;
  value?: string | number;
  feeLimit?: number;
  functionSelector?: string;
  from?: string;
  messages?: Array<{ address: string; amount: string; payload?: string }>;
  validUntil?: number;
  depositAddress?: string;
  depositExtraId?: string;
  instructions?: string;
};

interface Quote {
  tx: Tx;
  type?: string;
  approveTo?: string;
  tokenAmountOut: { amount: string };
  tokenAmountOutMin: { amount: string };
  estimatedTime?: number;
}

let list: { at: number; coins: Promise<Coin[]> } | null = null;

function coins(): Promise<Coin[]> {
  if (!list || Date.now() - list.at > 60 * 60_000) {
    const p = call<Coin[]>(null, 'symbiosis', '/v2/tokens').then((r) => (Array.isArray(r) ? r : []));
    list = { at: Date.now(), coins: p };
    p.catch(() => (list = null));
  }
  return list.coins;
}

async function coinOf(a: Asset): Promise<Record<string, unknown> | null> {
  const chainId = Number(code(SYMBIOSIS, a.net));
  const base = { chainId, decimals: a.decimals, symbol: a.symbol };
  if (!a.address) return { ...base, address: '' };
  if (isEvm(a.net)) return { ...base, address: getAddress(a.address) };
  const all = await coins();
  const hit = all.find((c) => c.chainId === chainId && (a.net === 'sol' ? c.attributes?.solana === a.address : a.net === 'ton' ? c.attributes?.ton === a.address : a.net === 'tron' ? tronSame(c.address, a.address) : false));
  if (hit) return { address: hit.address, chainId, decimals: hit.decimals, symbol: hit.symbol, ...(hit.attributes ? { attributes: hit.attributes } : {}) };
  if (a.net === 'sol') return { ...base, address: '', attributes: { solana: a.address } };
  return null;
}

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function tronSame(hex: string, base58: string | null): boolean {
  if (!base58) return false;
  let n = 0n;
  for (const ch of base58) n = n * 58n + BigInt(B58.indexOf(ch));
  const h = n.toString(16).padStart(50, '0');
  return hex.toLowerCase() === `0x${h.slice(2, 42)}`;
}

const REST_MS = 90_000;
let restUntil = 0;

const DEPOSITS = new Set(['btc', 'bch', 'ltc', 'doge', 'xrp', 'zec']);

function actionOf(ask: SwapAsk, q: Quote): SwapAction {
  const t = q.tx;
  const net = ask.from.net;
  if (t.depositAddress) return { kind: 'pay', to: t.depositAddress, amount: ask.amount, memo: t.depositExtraId ?? null };
  if (isEvm(net)) {
    if (!t.to || !t.data) throw new NoOffer('none');
    return { kind: 'evm', to: t.to, data: t.data, value: whole(t.value ?? 0), spender: ask.from.address ? q.approveTo ?? null : null, gas: null };
  }
  if (net === 'tron') return { kind: 'tronCall', to: String(t.to), data: String(t.data), selector: t.functionSelector ?? null, value: whole(t.value ?? 0), feeLimit: BigInt(t.feeLimit ?? 150_000_000), spender: ask.from.address ? q.approveTo ?? null : null };
  if (net === 'ton' && t.messages) return { kind: 'ton', until: t.validUntil ?? 0, messages: t.messages.map((m) => ({ address: m.address, value: whole(m.amount), cell: m.payload ?? null })) };
  if (net === 'sol' && t.instructions) return { kind: 'sol', tx: t.instructions };
  throw new NoOffer('none');
}

export const symbiosis: SwapService = {
  id: 'symbiosis',
  name: 'Symbiosis',
  site: 'https://symbiosis.finance',
  fits: (a) => onBoth(SYMBIOSIS, a.from, a.to),
  async offers(ask) {
    if (ask.recipientMemo || Date.now() < restUntil) return [];
    const [a, b] = await Promise.all([coinOf(ask.from), coinOf(ask.to)]);
    if (!a || !b) return [];
    const json = { tokenAmountIn: { ...a, amount: ask.amount.toString() }, tokenOut: b, from: ask.sender, to: ask.recipient, slippage: ask.slippage, refundAddress: ask.sender };
    const load = async (path: string, signal: AbortSignal | null) =>
      call<Quote>(signal ? { signal } : null, 'symbiosis', path, { json, timeout: 28_000 }).catch((e) => {
        if (tooMany(e)) restUntil = Date.now() + REST_MS;
        const m = messageOf(e);
        if (tooMany(e) || /slippage/i.test(m)) throw new NoOffer('none');
        if (/low|minimum|less than|small/i.test(m)) throw new NoOffer('small');
        if (/high|maximum|exceed/i.test(m)) throw new NoOffer('large');
        throw new NoOffer('none');
      });
    const q = await load('/v2/quote', ask.signal);
    return [
      make({
        service: 'symbiosis',
        name: 'Symbiosis',
        icon: 'symbiosis',
        out: whole(q.tokenAmountOut?.amount),
        min: whole(q.tokenAmountOutMin?.amount),
        seconds: q.estimatedTime ?? null,
        route: DEPOSITS.has(ask.from.net) ? 'deposit' : 'contract',
        prepare: async () => {
          const x = await load(DEPOSITS.has(ask.from.net) ? '/v2/swap' : '/v2/quote', null);
          const action = actionOf(ask, x);
          return { out: whole(x.tokenAmountOut?.amount), min: whole(x.tokenAmountOutMin?.amount), action, track: { service: 'symbiosis', ...(action.kind === 'pay' ? { deposit: action.to } : {}) }, until: soon(40) };
        },
      }),
    ];
  },
  async state(f: Followed): Promise<SwapState> {
    const chain = code(SYMBIOSIS, f.from.net);
    const link = `https://explorer.symbiosis.finance/transactions/${chain}/${f.hash}`;
    const r = await call<{ status?: { code?: number; text?: string }; tx?: { hash?: string; tokenAmount?: { amount?: string } } }>(null, 'symbiosis', `/v2/tx/${chain}/${encodeURIComponent(f.hash)}`);
    const state = Number(r.status?.code ?? -1);
    if (state === 0) return { phase: 'done', outHash: hashOf(r.tx?.hash), received: r.tx?.tokenAmount?.amount ?? null, link };
    if (state === 3) return { phase: 'refunded', link };
    if (state === 2) return { phase: 'action', link };
    return { phase: state === 1 ? 'moving' : 'waiting', link };
  },
};

import { AbiCoder, id } from 'ethers';
import type { Asset } from '../../chain/assets';
import type { Followed, Offer, SwapService, SwapState } from '../types';
import { NoOffer } from '../types';
import { code, EVM_ZERO, isEvm, MAYA, THOR } from '../nets';
import { lessSlip, rescale, whole } from '../units';
import { call, hashOf, make, messageOf, query, soon } from './shared';

interface Pool {
  asset: string;
  status?: string;
}

interface Quote {
  inbound_address?: string;
  router?: string;
  expiry?: number;
  memo?: string;
  expected_amount_out?: string;
  recommended_min_amount_in?: string;
  dust_threshold?: string;
  total_swap_seconds?: number;
  inbound_confirmation_seconds?: number;
  outbound_delay_seconds?: number;
}

interface House {
  id: 'thor' | 'maya';
  name: string;
  site: string;
  net: string;
  base: string;
  map: ReadonlyMap<string, string>;
  scan: string;
  toleranceName: string;
}

const HOUSES: Record<'thor' | 'maya', House> = {
  thor: { id: 'thor', name: 'THORChain', site: 'https://thorchain.org', net: 'rune', base: '/thorchain', map: THOR, scan: 'https://runescan.io/tx/', toleranceName: 'liquidity_tolerance_bps' },
  maya: { id: 'maya', name: 'Maya Protocol', site: 'https://www.mayaprotocol.com', net: 'cacao', base: '/mayachain', map: MAYA, scan: 'https://www.mayascan.org/tx/', toleranceName: 'liquidity_tolerance_bps' },
};

const DEPOSIT = id('depositWithExpiry(address,address,uint256,string,uint256)').slice(0, 10);
const pools = new Map<string, { at: number; list: Promise<string[]> }>();

function poolList(h: House): Promise<string[]> {
  const have = pools.get(h.id);
  if (have && Date.now() - have.at < 10 * 60_000) return have.list;
  const list = call<Pool[]>(null, h.net, `${h.base}/pools`).then((r) => (Array.isArray(r) ? r.filter((p) => !p.status || p.status === 'Available').map((p) => p.asset) : []));
  pools.set(h.id, { at: Date.now(), list });
  list.catch(() => pools.delete(h.id));
  return list;
}

function nameOf(h: House, a: Asset, list: string[]): string | null {
  const chain = code(h.map, a.net);
  if (!chain) return null;
  if (a.net === h.net) return a.address ? null : `${chain}.${a.symbol}`;
  if (!a.address) {
    const native = chain === 'GAIA' ? 'GAIA.ATOM' : chain === 'BSC' ? 'BSC.BNB' : chain === 'BASE' ? 'BASE.ETH' : chain === 'ARB' ? 'ARB.ETH' : chain === 'TRON' ? 'TRON.TRX' : `${chain}.${a.symbol}`;
    return list.includes(native) ? native : null;
  }
  const tail = `-${a.address.toUpperCase()}`;
  return list.find((x) => x.startsWith(`${chain}.`) && x.toUpperCase().endsWith(tail)) ?? null;
}

const UNIT = 8;

function hexDigits(hash: string): string {
  return hash.replace(/^0x/, '');
}

function house(h: House): SwapService {
  return {
    id: h.id,
    name: h.name,
    site: h.site,
    fits: (a) => h.map.has(a.from.net) && h.map.has(a.to.net),
    async offers(ask) {
      if (ask.recipientMemo) return [];
      const list = await poolList(h);
      const a = nameOf(h, ask.from, list);
      const b = nameOf(h, ask.to, list);
      if (!a || !b || a === b) return [];
      const amount = rescale(ask.amount, ask.from.decimals, UNIT);
      if (amount <= 0n) throw new NoOffer('small');
      const path = `${h.base}/quote/swap${query({ from_asset: a, to_asset: b, amount: amount.toString(), destination: ask.recipient.replace(/^bitcoincash:/, ''), [h.toleranceName]: ask.slippage, streaming_interval: 1, streaming_quantity: 0 })}`;
      const ready = async (signal: AbortSignal | null) => {
        const q = await call<Quote>(signal ? { signal } : null, h.net, path).catch((e) => {
          if (/amount less than|too small|not enough (asset|fee)|dust/i.test(messageOf(e))) throw new NoOffer('small');
          throw new NoOffer('none');
        });
        if (!q.memo || !q.expected_amount_out || (!q.inbound_address && ask.from.net !== h.net)) throw new NoOffer('none');
        return q;
      };
      const q = await ready(ask.signal);
      const out = rescale(whole(q.expected_amount_out), UNIT, ask.to.decimals);
      const limitOf = (x: Quote) => {
        const cut = whole(x.memo?.split(':')[3]?.split('/')[0]);
        return cut > 0n ? rescale(cut, UNIT, ask.to.decimals) : lessSlip(rescale(whole(x.expected_amount_out), UNIT, ask.to.decimals), ask.slippage);
      };
      const offers: Offer[] = [
        make({
          service: h.id,
          name: h.name,
          icon: h.id === 'thor' ? 'thorchain' : 'maya',
          out,
          min: limitOf(q),
          seconds: q.total_swap_seconds ?? (q.inbound_confirmation_seconds ?? 60) + (q.outbound_delay_seconds ?? 0) + 60,
          route: ask.from.net === h.net || !isEvm(ask.from.net) ? 'deposit' : 'contract',
          prepare: async () => {
            const x = await ready(null);
            const send = rescale(amount, UNIT, ask.from.decimals);
            const until = Math.min(soon(120), (x.expiry ?? 0) * 1000 || Infinity);
            const memo = String(x.memo);
            const done = { out: rescale(whole(x.expected_amount_out), UNIT, ask.to.decimals), min: limitOf(x), track: { service: h.id }, until };
            if (ask.from.net === h.net) return { ...done, action: { kind: 'memo' as const, to: null, amount: send, memo } };
            const vault = String(x.inbound_address);
            if (isEvm(ask.from.net)) {
              if (!x.router) throw new NoOffer('none');
              const data = DEPOSIT + AbiCoder.defaultAbiCoder().encode(['address', 'address', 'uint256', 'string', 'uint256'], [vault, ask.from.address ?? EVM_ZERO, send, memo, x.expiry ?? Math.floor(Date.now() / 1000) + 900]).slice(2);
              return { ...done, action: { kind: 'evm' as const, to: x.router, data, value: ask.from.address ? 0n : send, spender: ask.from.address ? x.router : null, gas: null } };
            }
            return { ...done, action: { kind: 'memo' as const, to: vault, amount: send, memo } };
          },
        }),
      ];
      return offers;
    },
    async state(f: Followed): Promise<SwapState> {
      const hash = f.from.net === 'sol' ? f.hash : hexDigits(f.hash).toUpperCase();
      const link = `${h.scan}${hash}`;
      const r = await call<{ stages?: { inbound_observed?: { completed?: boolean }; swap_finalised?: { completed?: boolean }; swap_status?: { pending?: boolean }; outbound_signed?: { completed?: boolean } }; out_txs?: Array<{ id?: string; to_address?: string; coins?: Array<{ asset?: string; amount?: string }>; memo?: string }>; planned_out_txs?: Array<{ refund?: boolean }> }>(null, h.net, `${h.base}/tx/status/${hash}`).catch(() => null);
      if (!r) return { phase: 'waiting', link };
      const own = (r.out_txs ?? []).find((t) => t.to_address && [f.recipient, f.recipient.replace(/^bitcoincash:/, '')].some((x) => x.toLowerCase() === t.to_address?.toLowerCase()) && !/^REFUND/i.test(t.memo ?? ''));
      if (own) return { phase: 'done', outHash: hashOf(own.id), received: own.coins?.[0]?.amount ? rescale(whole(own.coins[0].amount), UNIT, f.to.decimals).toString() : null, link };
      if ((r.out_txs ?? []).some((t) => /^REFUND/i.test(t.memo ?? '')) || (r.stages?.outbound_signed?.completed && r.planned_out_txs?.length && r.planned_out_txs.every((t) => t.refund))) return { phase: 'refunded', link };
      if (r.stages?.inbound_observed?.completed) return { phase: 'moving', link };
      return { phase: 'waiting', link };
    },
  };
}

export const thor = house(HOUSES.thor);
export const maya = house(HOUSES.maya);

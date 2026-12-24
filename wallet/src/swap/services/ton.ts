import { mustNetwork } from '../../chain/networks';
import type { Followed, Ready, SwapService } from '../types';
import { NoOffer } from '../types';
import { human, lessSlip, whole } from '../units';
import { call, make, ownRecipient, query, sameNet, soon } from './shared';

const NATIVE = 'EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c';

const token = (address: string | null) => ({ blockchain: 'ton', address: address ?? 'native' });

interface Route {
  output_amount?: number;
  paths?: unknown[];
  recommended_gas?: number;
}

export const coffee: SwapService = {
  id: 'coffee',
  name: 'swap.coffee',
  site: 'https://swap.coffee',
  fits: (a) => sameNet(a) && a.from.net === 'ton',
  async offers(ask) {
    if (!ownRecipient(ask)) return [];
    const load = async (signal: AbortSignal | null) => {
      const r = await call<Route>(signal ? { signal } : null, 'coffee', '/v1/route', { json: { input_token: token(ask.from.address), output_token: token(ask.to.address), input_amount: Number(human(ask.from, ask.amount)), max_splits: 4, max_length: 3 } });
      const out = BigInt(Math.floor((r.output_amount ?? 0) * 10 ** ask.to.decimals));
      if (out <= 0n || !r.paths?.length) throw new NoOffer('none');
      return { r, out };
    };
    const q = await load(ask.signal);
    return [
      make({
        service: 'coffee',
        name: 'swap.coffee',
        icon: 'swapcoffee',
        out: q.out,
        min: lessSlip(q.out, ask.slippage),
        seconds: 30,
        route: 'contract',
        prepare: async (): Promise<Ready> => {
          const x = await load(null);
          const t = await call<{ transactions?: Array<{ address: string; value: string | number; cell: string }> }>(null, 'coffee', '/v2/route/transactions', { json: { sender_address: ask.sender, slippage: ask.slippage / 10_000, paths: x.r.paths } });
          if (!t.transactions?.length || t.transactions.length > 4) throw new NoOffer('none');
          return { out: x.out, min: lessSlip(x.out, ask.slippage), action: { kind: 'ton', messages: t.transactions.map((m) => ({ address: m.address, value: whole(m.value), cell: m.cell || null })), until: 0 }, track: { service: 'coffee' }, until: soon(40) };
        },
      }),
    ];
  },
};

interface Sim {
  ask_units?: string;
  min_ask_units?: string;
  ask_jetton_wallet?: string;
  router_address?: string;
  router?: { major_version?: number; pton_wallet_address?: string; is_locked?: boolean };
  gas_params?: { forward_gas?: string; gas_budget?: string | null };
}

export const ston: SwapService = {
  id: 'ston',
  name: 'STON.fi',
  site: 'https://ston.fi',
  fits: (a) => sameNet(a) && a.from.net === 'ton',
  async offers(ask) {
    if (!ownRecipient(ask)) return [];
    const load = async (signal: AbortSignal | null) => {
      const r = await call<Sim>(signal ? { signal } : null, 'ston', `/v1/swap/simulate${query({ offer_address: ask.from.address ?? NATIVE, ask_address: ask.to.address ?? NATIVE, units: ask.amount.toString(), slippage_tolerance: ask.slippage / 10_000, dex_version: '2' })}`, { text: '' });
      if (r.router?.major_version !== 2 || r.router.is_locked || !r.router_address || !r.ask_jetton_wallet || whole(r.ask_units) <= 0n) throw new NoOffer('none');
      return r;
    };
    const q = await load(ask.signal);
    return [
      make({
        service: 'ston',
        name: 'STON.fi',
        icon: 'stonfi',
        out: whole(q.ask_units),
        min: whole(q.min_ask_units),
        seconds: 30,
        route: 'contract',
        prepare: async (): Promise<Ready> => {
          const x = await load(null);
          const { begin, mustTon, writeBoc } = await import('../../chain/more/cell');
          const { jettonBody } = await import('../../chain/more/ton-tx');
          const me = mustTon(ask.sender);
          const inner = begin().coins(whole(x.min_ask_units)).address(me).coins(0n).bit(0).coins(0n).bit(0).uint(0, 16).address(null).end();
          const swap = begin()
            .uint(0x6664de2a, 32)
            .address(mustTon(String(x.ask_jetton_wallet)))
            .address(me)
            .address(me)
            .uint(Math.floor(Date.now() / 1000) + 900, 64)
            .ref(inner)
            .end();
          const forward = whole(x.gas_params?.forward_gas ?? '240000000');
          const router = String(x.router_address);
          let message;
          if (ask.from.address) {
            const { tonJetton } = await import('../../chain/more/ton');
            const body = jettonBody({ amount: ask.amount, to: mustTon(router), back: me, forward, payload: swap });
            message = { address: await tonJetton(mustNetwork('ton'), ask.sender, ask.from.address), value: x.gas_params?.gas_budget ? whole(x.gas_params.gas_budget) : forward + 60_000_000n, cell: writeBoc(body) };
          } else {
            const body = begin().uint(32736093, 32).uint(0, 64).coins(ask.amount).address(me).bit(1).ref(swap).end();
            message = { address: String(x.router?.pton_wallet_address), value: ask.amount + forward + 10_000_000n, cell: writeBoc(body) };
          }
          return { out: whole(x.ask_units), min: whole(x.min_ask_units), action: { kind: 'ton', messages: [message], until: 0 }, track: { service: 'ston' }, until: soon(40) };
        },
      }),
    ];
  },
};

export type { Followed };

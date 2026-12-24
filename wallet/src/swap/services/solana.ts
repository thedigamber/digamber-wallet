import type { SwapService } from '../types';
import { NoOffer } from '../types';
import { WSOL } from '../nets';
import { lessSlip, whole } from '../units';
import { call, make, ownRecipient, query, sameNet, soon } from './shared';
import type { Asset } from '../../chain/assets';

const mint = (a: Asset) => a.address ?? WSOL;

const floorOf = (o: Order, usual: number) => (o.otherAmountThreshold ? whole(o.otherAmountThreshold) : lessSlip(whole(o.outAmount), Math.min(5000, Math.max(0, o.slippageBps ?? usual))));

interface Order {
  transaction?: string | null;
  requestId?: string;
  outAmount?: string;
  otherAmountThreshold?: string;
  slippageBps?: number;
  router?: string;
  errorMessage?: string;
}

export const jupiter: SwapService = {
  id: 'jup',
  name: 'Jupiter',
  site: 'https://jup.ag',
  fits: (a) => sameNet(a) && a.from.net === 'sol' && mint(a.from) !== mint(a.to),
  async offers(ask) {
    if (!ownRecipient(ask)) return [];
    const path = (full: boolean) => `/swap/v2/order${query({ inputMint: mint(ask.from), outputMint: mint(ask.to), amount: ask.amount.toString(), ...(full ? { taker: ask.sender } : {}) })}`;
    const q = await call<Order>(ask, 'jup', path(false));
    const out = whole(q.outAmount);
    if (out <= 0n) return [];
    return [
      make({
        service: 'jup',
        name: 'Jupiter',
        icon: 'jupiter',
        out,
        min: floorOf(q, ask.slippage),
        seconds: 5,
        route: 'contract',
        prepare: async () => {
          const x = await call<Order>(null, 'jup', path(true));
          if (!x.transaction || !x.requestId) throw new NoOffer('none');
          const requestId = x.requestId;
          return {
            out: whole(x.outAmount),
            min: floorOf(x, ask.slippage),
            action: {
              kind: 'sol' as const,
              tx: x.transaction,
              submit: async (signed: string) => {
                const r = await call<{ status?: string; signature?: string; error?: string }>(null, 'jup', '/swap/v2/execute', { json: { signedTransaction: signed, requestId }, timeout: 60_000 });
                if (!r.signature) throw new Error(r.error || 'Swap failed');
                return r.signature;
              },
            },
            track: { service: 'jup' },
            until: soon(40),
          };
        },
      }),
    ];
  },
};

interface Compute {
  success?: boolean;
  data?: { outputAmount?: string; otherAmountThreshold?: string };
}

export const raydium: SwapService = {
  id: 'raydium',
  name: 'Raydium',
  site: 'https://raydium.io',
  fits: (a) => sameNet(a) && a.from.net === 'sol' && mint(a.from) !== mint(a.to),
  async offers(ask) {
    if (!ownRecipient(ask)) return [];
    const path = `/compute/swap-base-in${query({ inputMint: mint(ask.from), outputMint: mint(ask.to), amount: ask.amount.toString(), slippageBps: ask.slippage, txVersion: 'V0' })}`;
    const q = await call<Compute>(ask, 'raydium', path);
    const out = whole(q.data?.outputAmount);
    if (!q.success || out <= 0n) return [];
    return [
      make({
        service: 'raydium',
        name: 'Raydium',
        icon: 'raydium',
        out,
        min: whole(q.data?.otherAmountThreshold),
        seconds: 5,
        route: 'contract',
        prepare: async () => {
          const x = await call<Compute>(null, 'raydium', path);
          const { ataOf, TOKEN } = await import('../../chain/sol');
          const { solProgramOf } = await import('../sol-extra');
          const account = async (a: Asset) => (a.address ? ataOf(ask.sender, a.address, (await solProgramOf(a.address)) ?? TOKEN) : undefined);
          const [inputAccount, outputAccount] = await Promise.all([account(ask.from), account(ask.to)]);
          const t = await call<{ success?: boolean; data?: Array<{ transaction?: string }> }>(null, 'raydium', '/transaction/swap-base-in', {
            json: { computeUnitPriceMicroLamports: '60000', swapResponse: x, txVersion: 'V0', wallet: ask.sender, wrapSol: ask.from.address === null, unwrapSol: ask.to.address === null, inputAccount, outputAccount },
          });
          if (!t.success || t.data?.length !== 1 || !t.data[0].transaction) throw new NoOffer('none');
          return { out: whole(x.data?.outputAmount), min: whole(x.data?.otherAmountThreshold), action: { kind: 'sol' as const, tx: t.data[0].transaction }, track: { service: 'raydium' }, until: soon(40) };
        },
      }),
    ];
  },
};

import type { Followed, SwapService, SwapState } from '../types';
import { NoOffer } from '../types';
import { code, COW } from '../nets';
import { lessSlip, whole } from '../units';
import { call, make, messageOf, sameEvm, soon } from './shared';

const SETTLEMENT = '0x9008D19f58AAbD9eD0D60971565AA8510560ab41';
const RELAYER = '0xC92E8bdf79f0507f65a392b0ab4667716BFE0110';
const NATIVE = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE';
const APP_DATA = '{"appCode":"Digamber Wallet","metadata":{},"version":"1.3.0"}';

const ORDER = [
  { name: 'sellToken', type: 'address' },
  { name: 'buyToken', type: 'address' },
  { name: 'receiver', type: 'address' },
  { name: 'sellAmount', type: 'uint256' },
  { name: 'buyAmount', type: 'uint256' },
  { name: 'validTo', type: 'uint32' },
  { name: 'appData', type: 'bytes32' },
  { name: 'feeAmount', type: 'uint256' },
  { name: 'kind', type: 'string' },
  { name: 'partiallyFillable', type: 'bool' },
  { name: 'sellTokenBalance', type: 'string' },
  { name: 'buyTokenBalance', type: 'string' },
];

interface CowQuote {
  id?: number;
  quote?: { sellAmount: string; buyAmount: string; feeAmount: string; validTo: number; appDataHash?: string; appData?: string };
}

export const cow: SwapService = {
  id: 'cow',
  name: 'CoW Swap',
  site: 'https://cow.fi',
  fits: (a) => sameEvm(a) && COW.has(a.from.net) && a.from.address !== null,
  async offers(ask) {
    const net = code(COW, ask.from.net);
    const { keccak256, toUtf8Bytes } = await import('ethers');
    const appHash = keccak256(toUtf8Bytes(APP_DATA));
    const body = { sellToken: ask.from.address, buyToken: ask.to.address ?? NATIVE, receiver: ask.recipient, from: ask.sender, appData: APP_DATA, appDataHash: appHash, kind: 'sell', sellAmountBeforeFee: ask.amount.toString(), signingScheme: 'eip712', priceQuality: 'optimal', validFor: 1200 };
    const load = async (signal: AbortSignal | null) => {
      const r = await call<CowQuote>(signal ? { signal } : null, 'cow', `/${net}/api/v1/quote`, { json: body }).catch((e) => {
        if (/fee exceeds|SellAmountDoesNotCoverFee|cover/i.test(messageOf(e))) throw new NoOffer('small');
        throw new NoOffer('none');
      });
      if (!r.quote) throw new NoOffer('none');
      return r;
    };
    const q = await load(ask.signal);
    const out = whole(q.quote?.buyAmount);
    return [
      make({
        service: 'cow',
        name: 'CoW Swap',
        icon: 'cow',
        out,
        min: lessSlip(out, ask.slippage),
        seconds: 45,
        gasUsd: 0,
        route: 'order',
        prepare: async () => {
          const x = await load(null);
          const quote = x.quote;
          if (!quote) throw new NoOffer('none');
          const amount = whole(quote.buyAmount);
          const min = lessSlip(amount, ask.slippage);
          const message = {
            sellToken: ask.from.address,
            buyToken: ask.to.address ?? NATIVE,
            receiver: ask.recipient,
            sellAmount: ask.amount.toString(),
            buyAmount: min.toString(),
            validTo: Math.floor(Date.now() / 1000) + 1200,
            appData: appHash,
            feeAmount: '0',
            kind: 'sell',
            partiallyFillable: false,
            sellTokenBalance: 'erc20',
            buyTokenBalance: 'erc20',
          };
          return {
            out: amount,
            min,
            action: {
              kind: 'order' as const,
              domain: { name: 'Gnosis Protocol', version: 'v2', chainId: Number(ask.from.net), verifyingContract: SETTLEMENT },
              types: { Order: ORDER },
              message,
              spender: RELAYER,
              value: 0n,
              submit: async (signature: string) => {
                const uid = await call<string>(null, 'cow', `/${net}/api/v1/orders`, { json: { ...message, appData: APP_DATA, appDataHash: appHash, from: ask.sender, signature, signingScheme: 'eip712', quoteId: x.id ?? null } });
                if (typeof uid !== 'string' || !/^0x[0-9a-f]{112}$/i.test(uid)) throw new NoOffer('none');
                return uid;
              },
            },
            track: { service: 'cow' },
            until: soon(40),
          };
        },
      }),
    ];
  },
  async state(f: Followed): Promise<SwapState> {
    const net = code(COW, f.from.net);
    const link = `https://explorer.cow.fi/orders/${f.hash}`;
    const o = await call<{ status?: string; executedBuyAmount?: string }>(null, 'cow', `/${net}/api/v1/orders/${f.hash}`);
    if (o.status === 'fulfilled') {
      const t = await call<Array<{ txHash?: string }>>(null, 'cow', `/${net}/api/v2/trades?orderUid=${f.hash}`).catch(() => []);
      return { phase: 'done', outHash: t[0]?.txHash ?? null, received: o.executedBuyAmount ?? null, link };
    }
    if (o.status === 'expired' || o.status === 'cancelled') return { phase: 'failed', link };
    return { phase: 'moving', link };
  },
};

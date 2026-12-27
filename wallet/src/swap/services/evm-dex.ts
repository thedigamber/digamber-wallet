import { nativeNetKnown } from '../../app/bridge';
import type { SwapService } from '../types';
import { NoOffer } from '../types';
import { code, KYBER, OPENOCEAN, VELORA, ZEROX } from '../nets';
import { lessSlip, plain, whole } from '../units';
import { call, evmToken, make, ownRecipient, query, sameEvm, soon } from './shared';

interface KyberRoute {
  data?: { routeSummary?: { amountOut?: string; gasUsd?: string; l1FeeUsd?: string } & Record<string, unknown>; routerAddress?: string };
}

export const kyber: SwapService = {
  id: 'kyber',
  name: 'KyberSwap',
  site: 'https://kyberswap.com',
  fits: (a) => sameEvm(a) && KYBER.has(a.from.net),
  async offers(ask) {
    const net = code(KYBER, ask.from.net);
    const path = `/${net}/api/v1/routes${query({ tokenIn: evmToken(ask.from), tokenOut: evmToken(ask.to), amountIn: ask.amount.toString(), gasInclude: true })}`;
    const load = async (signal: AbortSignal | null) => {
      const r = await call<KyberRoute>(signal ? { signal } : null, 'kyber', path);
      if (!r.data?.routeSummary?.amountOut || !r.data.routerAddress) throw new NoOffer('none');
      return r.data;
    };
    const d = await load(ask.signal);
    const out = whole(d.routeSummary?.amountOut);
    return [
      make({
        service: 'kyber',
        name: 'KyberSwap',
        icon: 'kyberswap',
        out,
        min: lessSlip(out, ask.slippage),
        seconds: 10,
        gasUsd: Number(d.routeSummary?.gasUsd ?? NaN) + Number(d.routeSummary?.l1FeeUsd ?? 0) || null,
        route: 'contract',
        prepare: async () => {
          const x = await load(null);
          const b = await call<{ data?: { data?: string; routerAddress?: string; amountOut?: string; gas?: string; transactionValue?: string } }>(null, 'kyber', `/${net}/api/v1/route/build`, {
            json: { routeSummary: x.routeSummary, sender: ask.sender, recipient: ask.recipient, slippageTolerance: ask.slippage, deadline: Math.floor(Date.now() / 1000) + 1200, source: 'digamber' },
          });
          const t = b.data;
          if (!t?.data || !t.routerAddress) throw new NoOffer('none');
          const amount = whole(t.amountOut ?? x.routeSummary?.amountOut);
          return { out: amount, min: lessSlip(amount, ask.slippage), action: { kind: 'evm' as const, to: t.routerAddress, data: t.data, value: ask.from.address ? 0n : ask.amount, spender: ask.from.address ? t.routerAddress : null, gas: null }, track: { service: 'kyber' }, until: soon(30) };
        },
      }),
    ];
  },
};

interface VeloraRoute {
  destAmount: string;
  destAmountAfterFee?: string;
  gasCostUSD?: string;
  tokenTransferProxy: string;
  contractAddress: string;
}

export const velora: SwapService = {
  id: 'velora',
  name: 'Velora',
  site: 'https://www.velora.xyz',
  fits: (a) => sameEvm(a) && VELORA.has(a.from.net),
  async offers(ask) {
    const net = code(VELORA, ask.from.net);
    const path = `/prices${query({ srcToken: evmToken(ask.from), srcDecimals: ask.from.decimals, destToken: evmToken(ask.to), destDecimals: ask.to.decimals, amount: ask.amount.toString(), side: 'SELL', network: net, version: '6.2', userAddress: ask.sender, partner: 'digamber' })}`;
    const load = async (signal: AbortSignal | null) => {
      const r = await call<{ priceRoute?: VeloraRoute }>(signal ? { signal } : null, 'velora', path);
      if (!r.priceRoute) throw new NoOffer('none');
      return r.priceRoute;
    };
    const p = await load(ask.signal);
    const out = whole(p.destAmountAfterFee ?? p.destAmount);
    return [
      make({
        service: 'velora',
        name: 'Velora',
        icon: 'velora',
        out,
        min: lessSlip(out, ask.slippage),
        seconds: 10,
        gasUsd: Number(p.gasCostUSD ?? NaN) || null,
        route: 'contract',
        prepare: async () => {
          const x = await load(null);
          const t = await call<{ to?: string; data?: string; value?: string }>(null, 'velora', `/transactions/${net}?ignoreChecks=true`, {
            json: {
              priceRoute: x,
              srcToken: evmToken(ask.from),
              srcDecimals: ask.from.decimals,
              destToken: evmToken(ask.to),
              destDecimals: ask.to.decimals,
              srcAmount: ask.amount.toString(),
              slippage: ask.slippage,
              userAddress: ask.sender,
              ...(ownRecipient(ask) ? {} : { receiver: ask.recipient }),
              partner: 'digamber',
              deadline: Math.floor(Date.now() / 1000) + 1200,
            },
          });
          if (!t.to || !t.data) throw new NoOffer('none');
          const amount = whole(x.destAmountAfterFee ?? x.destAmount);
          return { out: amount, min: lessSlip(amount, ask.slippage), action: { kind: 'evm' as const, to: t.to, data: t.data, value: whole(t.value ?? '0'), spender: ask.from.address ? x.tokenTransferProxy : null, gas: null }, track: { service: 'velora' }, until: soon(30) };
        },
      }),
    ];
  },
};

export const openocean: SwapService = {
  id: 'openocean',
  name: 'OpenOcean',
  site: 'https://openocean.finance',
  fits: (a) => nativeNetKnown() === true && sameEvm(a) && OPENOCEAN.has(a.from.net),
  async offers(ask) {
    const net = code(OPENOCEAN, ask.from.net);
    const q = { inTokenAddress: evmToken(ask.from), outTokenAddress: evmToken(ask.to), amountDecimals: ask.amount.toString(), slippage: plain(BigInt(ask.slippage), 2), gasPriceDecimals: '1000000000' };
    const r = await call<{ code?: number; data?: { outAmount?: string } }>(ask, 'openocean', `/v4/${net}/quote${query(q)}`);
    const out = whole(r.data?.outAmount);
    if (out <= 0n) return [];
    return [
      make({
        service: 'openocean',
        name: 'OpenOcean',
        icon: 'openocean',
        out,
        min: lessSlip(out, ask.slippage),
        seconds: 10,
        route: 'contract',
        prepare: async () => {
          const x = await call<{ data?: { to?: string; data?: string; value?: string; outAmount?: string; minOutAmount?: string } }>(null, 'openocean', `/v4/${net}/swap${query({ ...q, account: ask.recipient, sender: ask.sender })}`);
          const t = x.data;
          if (!t?.to || !t.data) throw new NoOffer('none');
          return { out: whole(t.outAmount), min: whole(t.minOutAmount), action: { kind: 'evm' as const, to: t.to, data: t.data, value: whole(t.value ?? '0'), spender: ask.from.address ? t.to : null, gas: null }, track: { service: 'openocean' }, until: soon(30) };
        },
      }),
    ];
  },
};

export const zerox: SwapService = {
  id: 'zerox',
  name: '0x',
  site: 'https://0x.org',
  fits: (a) => sameEvm(a) && ZEROX.has(a.from.net),
  async offers(ask) {
    if (!ownRecipient(ask)) return [];
    const q = { chainId: code(ZEROX, ask.from.net), sellToken: evmToken(ask.from), buyToken: evmToken(ask.to), sellAmount: ask.amount.toString(), taker: ask.sender, slippageBps: ask.slippage };
    interface Answer {
      liquidityAvailable?: boolean;
      buyAmount?: string;
      minBuyAmount?: string;
      allowanceTarget?: string;
      transaction?: { to?: string; data?: string; value?: string };
    }
    const r = await call<Answer>(ask, 'zerox', `/swap/allowance-holder/price${query(q)}`);
    if (!r.liquidityAvailable || !r.buyAmount) return [];
    return [
      make({
        service: 'zerox',
        name: '0x',
        icon: '0x',
        out: whole(r.buyAmount),
        min: whole(r.minBuyAmount),
        seconds: 10,
        route: 'contract',
        prepare: async () => {
          const x = await call<Answer>(null, 'zerox', `/swap/allowance-holder/quote${query(q)}`);
          const t = x.transaction;
          if (!t?.to || !t.data) throw new NoOffer('none');
          return { out: whole(x.buyAmount), min: whole(x.minBuyAmount), action: { kind: 'evm' as const, to: t.to, data: t.data, value: whole(t.value ?? '0'), spender: ask.from.address ? x.allowanceTarget ?? null : null, gas: null }, track: { service: 'zerox' }, until: soon(30) };
        },
      }),
    ];
  },
};

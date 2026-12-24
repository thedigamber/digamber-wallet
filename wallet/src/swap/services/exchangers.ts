import type { Asset } from '../../chain/assets';
import type { Followed, SwapPhase, SwapService, SwapState } from '../types';
import { NoOffer } from '../types';
import { isEvm } from '../nets';
import { fromHuman, human } from '../units';
import { call, hashOf, make, messageOf, query, soon } from './shared';

interface Named {
  ticker: string;
  network: string;
}

const CN: Record<string, string[]> = {
  '1': ['eth'], '56': ['bsc'], sol: ['sol'], '8453': ['base'], '42161': ['arbitrum'], '137': ['matic'], '10': ['op'], '4663': ['hood'], tron: ['trx'], sui: ['sui'], ton: ['ton'], apt: ['apt'], '324': ['zksync'], '43114': ['cchain', 'avaxc'], '143': ['mon'], '1329': ['seievm'], ada: ['ada'], vet: ['vet'], btc: ['btc'], '130': ['uni'], '5042': ['arc'], xrp: ['xrp'], zec: ['zec'], xlm: ['xlm'], bch: ['bch'], ltc: ['ltc'], near: ['near'], '196': ['okb'], algo: ['algo'], dot: ['assethub'], '61': ['etc'], '50': ['xdc'], atom: ['atom'], fil: ['fil'], '14': ['flr'], tia: ['tia'], fet: ['fet'], xtz: ['xtz'], '8217': ['kaia'], '9745': ['xpl'], '146': ['sonic'], egld: ['egld'], '4326': ['megaeth'], '42220': ['celo'], baby: ['baby'], '369': ['pulse'], doge: ['doge'], dash: ['dash'], '999': ['hyperevm'],
};

const SX: Record<string, string[]> = {
  '1': ['eth'], '56': ['bsc'], sol: ['sol'], '8453': ['base'], '42161': ['arbitrum', 'arb'], '137': ['matic', 'polygon'], '10': ['optimism', 'op'], tron: ['trx'], sui: ['sui'], ton: ['ton'], apt: ['apt'], '43114': ['avaxc', 'avax'], ada: ['ada'],
};

interface CnCoin {
  ticker: string;
  network: string;
  tokenContract?: string | null;
  buy?: boolean;
  sell?: boolean;
}

interface SxCoin {
  symbol: string;
  network: string;
  contract_address?: string | null;
}

function keep<T>(load: () => Promise<T>): () => Promise<T> {
  let have: { at: number; p: Promise<T> } | null = null;
  return () => {
    if (!have || Date.now() - have.at > 60 * 60_000) {
      const p = load();
      have = { at: Date.now(), p };
      p.catch(() => (have = null));
    }
    return have.p;
  };
}

const cnCoins = keep(async () => (await call<CnCoin[]>(null, 'changenow', '/exchange/currencies?active=true&flow=standard')).filter((c) => c.buy !== false && c.sell !== false));

const sxCoins = keep(async () => {
  const all: SxCoin[] = [];
  for (let page = 0; page < 10; page++) {
    const r = await call<SxCoin[]>(null, 'stealthex', `/currencies${query({ limit: 250, offset: page * 250 })}`);
    all.push(...r);
    if (r.length < 250) break;
  }
  return all;
});

function sameContract(a: Asset, contract: string | null | undefined): boolean {
  if (!a.address || !contract) return false;
  return isEvm(a.net) || a.net === 'apt' || a.net === 'sui' ? contract.toLowerCase() === a.address.toLowerCase() : contract === a.address;
}

const tickers = (a: Asset) => (a.net === 'ton' && !a.address ? ['ton', 'gram'] : [a.symbol.toLowerCase()]);

async function cnName(a: Asset): Promise<Named | null> {
  const nets = CN[a.net];
  if (!nets) return null;
  const list = (await cnCoins()).filter((c) => nets.includes(c.network));
  const hit = a.address ? list.find((c) => sameContract(a, c.tokenContract)) : list.find((c) => !c.tokenContract && tickers(a).includes(c.ticker));
  return hit ? { ticker: hit.ticker, network: hit.network } : null;
}

async function sxName(a: Asset): Promise<Named | null> {
  const list = await sxCoins();
  const hit = a.address ? list.find((c) => (SX[a.net] ?? []).includes(c.network) && sameContract(a, c.contract_address)) : list.find((c) => (c.network === 'mainnet' || (SX[a.net] ?? []).includes(c.network)) && !c.contract_address && tickers(a).includes(c.symbol) && (!isEvm(a.net) || a.net === '1' || a.symbol !== 'ETH' || c.network !== 'mainnet'));
  return hit ? { ticker: hit.symbol, network: hit.network } : null;
}

interface House {
  id: string;
  name: string;
  site: string;
  nameOf: (a: Asset) => Promise<Named | null>;
  known: (net: string) => boolean;
  rate: (a: Named, b: Named, amount: string, signal: AbortSignal) => Promise<number>;
  open: (a: Named, b: Named, amount: string, to: string, toMemo: string | null, refund: string) => Promise<{ id: string; address: string; memo: string | null; out: number | null }>;
  look: (id: string) => Promise<{ status: string; hash: string | null; out: number | null }>;
  page: (id: string) => string;
}

const PHASES: Record<string, SwapPhase> = { new: 'waiting', waiting: 'waiting', confirming: 'moving', exchanging: 'moving', sending: 'moving', finished: 'done', failed: 'failed', refunded: 'refunded', verifying: 'action', expired: 'failed' };

function house(h: House): SwapService {
  return {
    id: h.id,
    name: h.name,
    site: h.site,
    fits: (a) => h.known(a.from.net) && h.known(a.to.net),
    async offers(ask) {
      const [a, b] = await Promise.all([h.nameOf(ask.from), h.nameOf(ask.to)]);
      if (!a || !b || (a.ticker === b.ticker && a.network === b.network)) return [];
      const amount = human(ask.from, ask.amount);
      const got = await h.rate(a, b, amount, ask.signal).catch((e) => {
        const m = messageOf(e);
        if (/minimal|too small|out of min|min_amount|less than/i.test(m)) throw new NoOffer('small');
        if (/maximal|too (big|large)|greater than/i.test(m)) throw new NoOffer('large');
        throw new NoOffer('none');
      });
      const out = fromHuman(got, ask.to.decimals);
      if (out <= 0n) return [];
      return [
        make({
          service: h.id,
          name: h.name,
          icon: h.id,
          out,
          min: 0n,
          seconds: 900,
          floating: true,
          route: 'deposit',
          prepare: async () => {
            const o = await h.open(a, b, amount, ask.recipient, ask.recipientMemo, ask.sender);
            const real = o.out ? fromHuman(o.out, ask.to.decimals) : out;
            return { out: real, min: 0n, action: { kind: 'pay' as const, to: o.address, amount: ask.amount, memo: o.memo }, track: { service: h.id, id: o.id, deposit: o.address }, until: soon(240) };
          },
        }),
      ];
    },
    async state(f: Followed): Promise<SwapState> {
      const r = await h.look(f.track.id ?? '');
      return { phase: PHASES[r.status] ?? 'moving', outHash: hashOf(r.hash), received: r.out ? fromHuman(r.out, f.to.decimals).toString() : null, link: h.page(f.track.id ?? '') };
    },
  };
}

export const changenow = house({
  id: 'changenow',
  name: 'ChangeNOW',
  site: 'https://changenow.io',
  nameOf: cnName,
  known: (net) => net in CN,
  rate: async (a, b, amount, signal) => {
    const r = await call<{ toAmount?: number }>({ signal }, 'changenow', `/exchange/estimated-amount${query({ fromCurrency: a.ticker, fromNetwork: a.network, toCurrency: b.ticker, toNetwork: b.network, fromAmount: amount, flow: 'standard', type: 'direct' })}`);
    return Number(r.toAmount ?? 0);
  },
  open: async (a, b, amount, to, toMemo, refund) => {
    const r = await call<{ id?: string; payinAddress?: string; payinExtraId?: string; toAmount?: number }>(null, 'changenow', '/exchange', { json: { fromCurrency: a.ticker, fromNetwork: a.network, toCurrency: b.ticker, toNetwork: b.network, fromAmount: amount, toAmount: '', address: to, extraId: toMemo ?? '', refundAddress: refund, refundExtraId: '', userId: '', payload: '', contactEmail: '', source: '', flow: 'standard', type: 'direct', rateId: '' }, timeout: 40_000 });
    if (!r.id || !r.payinAddress) throw new NoOffer('none');
    return { id: r.id, address: r.payinAddress, memo: r.payinExtraId || null, out: r.toAmount ?? null };
  },
  look: async (id) => {
    const r = await call<{ status?: string; payoutHash?: string; amountTo?: number }>(null, 'changenow', `/exchange/by-id${query({ id })}`);
    return { status: r.status ?? '', hash: r.payoutHash ?? null, out: r.amountTo ?? null };
  },
  page: (id) => `https://changenow.io/exchange/txs/${encodeURIComponent(id)}`,
});

export const stealthex = house({
  id: 'stealthex',
  name: 'StealthEX',
  site: 'https://stealthex.io',
  nameOf: sxName,
  known: () => true,
  rate: async (a, b, amount, signal) => {
    const r = await call<{ estimated_amount?: number }>({ signal }, 'stealthex', '/rates/estimated-amount', { json: { route: { from: { symbol: a.ticker, network: a.network }, to: { symbol: b.ticker, network: b.network } }, amount: Number(amount), estimation: 'direct', rate: 'floating' } });
    return Number(r.estimated_amount ?? 0);
  },
  open: async (a, b, amount, to, toMemo, refund) => {
    const r = await call<{ id?: string; deposit?: { address?: string; extra_id?: string | null }; withdrawal?: { amount?: number; expected_amount?: number } }>(null, 'stealthex', '/exchanges', {
      json: { route: { from: { symbol: a.ticker, network: a.network }, to: { symbol: b.ticker, network: b.network } }, amount: Number(amount), estimation: 'direct', rate: 'floating', address: to, ...(toMemo ? { extra_id: toMemo } : {}), refund_address: refund },
      timeout: 40_000,
    });
    if (!r.id || !r.deposit?.address) throw new NoOffer('none');
    return { id: r.id, address: r.deposit.address, memo: r.deposit.extra_id || null, out: r.withdrawal?.expected_amount ?? r.withdrawal?.amount ?? null };
  },
  look: async (id) => {
    const r = await call<{ status?: string; withdrawal?: { tx_hash?: string; amount?: number } }>(null, 'stealthex', `/exchanges/${encodeURIComponent(id)}`);
    return { status: r.status ?? '', hash: r.withdrawal?.tx_hash ?? null, out: r.withdrawal?.amount ?? null };
  },
  page: (id) => `https://stealthex.io/exchange/?id=${encodeURIComponent(id)}`,
});

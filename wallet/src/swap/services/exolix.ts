import type { Asset } from '../../chain/assets';
import { SvcError } from '../../net/svc';
import type { Followed, SwapService, SwapState } from '../types';
import { NoOffer } from '../types';
import { isEvm } from '../nets';
import { fromHuman, human } from '../units';
import { call, hashOf, make, query, soon } from './shared';

export const EXOLIX_NETS: Record<string, string> = {
  '1': 'ETH', sol: 'SOL', '56': 'BSC', sui: 'SUI', '42161': 'ARBITRUM', btc: 'BTC', '10': 'OPTIMISM', ada: 'ADA', apt: 'APT', '8217': 'KAIA', baby: 'BABYLON', band: 'BAND', '80094': 'BERA', bch: 'BCH', '199': 'BTT', '42220': 'CELO', '1116': 'CORE', doge: 'DOGE', dot: 'DOT', dym: 'DYM', egld: 'EGLD', '61': 'ETC', '747': 'FLOW', ksm: 'KSM', '59144': 'LINEA', ltc: 'LTC', '169': 'MANTA', '4200': 'MERLIN', near: 'NEAR', osmo: 'OSMO', rune: 'RUNE', '146': 'SONIC', saga: 'SAGA', '534352': 'SCROLL', '167000': 'TAIKO', tia: 'TIA', tron: 'TRX', vet: 'VET', '50': 'XDC', xtz: 'XTZ', ton: 'TON', xrp: 'XRP', xlm: 'XLM', zec: 'ZEC', dash: 'DASH', atom: 'ATOM', algo: 'ALGO', fil: 'FIL', stx: 'STX', '43114': 'AVAXC|AVAX', '137': 'MATIC|POLYGON2|POLYGON|POL', '8453': 'BASE', '324': 'ZKSYNC', '1329': 'SEI', '25': 'CRO', '100': 'GNOSIS', '5000': 'MANTLE', '143': 'MONAD', '9745': 'PLASMA', '2020': 'RONIN', '130': 'UNICHAIN', inj: 'INJ', kavacosmos: 'KAVA', '250': 'FTM',
};

interface CoinNet {
  network: string;
  contract?: string | null;
}

const KEEP_MS = 60 * 60_000;
const KIND_MS = 15 * 60_000;
const SLOW: ReadonlySet<string> = new Set(['btc', 'bch']);
const kinds = new Map<string, { at: number; kind: 'float' | 'fixed' }>();
const books = new Map<string, { at: number; nets: Promise<CoinNet[]> }>();

function netsOf(coin: string): Promise<CoinNet[]> {
  const have = books.get(coin);
  if (have && Date.now() - have.at < KEEP_MS) return have.nets;
  const nets = call<CoinNet[] | { data?: CoinNet[] }>(null, 'exolix', `/currencies/${encodeURIComponent(coin)}/networks`)
    .then((r) => (Array.isArray(r) ? r : Array.isArray(r?.data) ? r.data : []))
    .catch((e: unknown) => {
      if (e instanceof SvcError && (e.status === 400 || e.status === 404 || e.status === 422)) return [];
      throw e;
    });
  books.set(coin, { at: Date.now(), nets });
  nets.catch(() => books.delete(coin));
  return nets;
}

function codesOf(a: Asset): string[] {
  const s = a.symbol.toUpperCase().replace('\u20AE', 'T');
  if (!a.address) return a.net === 'ton' ? ['TON', 'GRAM'] : a.net === '137' ? ['POL', 'MATIC'] : [s];
  return [...new Set([s, s.replace(/(\.E|0)$/, '')])].filter((x) => /^[A-Z0-9.]{1,24}$/.test(x));
}

const NO_CONTRACT = /^(0x)?0+$|^0xe{40}$|^native$/i;

async function find(a: Asset): Promise<{ code: string; network: string } | null> {
  const nets = EXOLIX_NETS[a.net]?.split('|');
  if (!nets) return null;
  for (const coin of codesOf(a)) {
    const list = (await netsOf(coin)).filter((n) => nets.includes(n.network));
    const hit = list.find((n) => {
      const c = n.contract ?? '';
      if (a.address) return isEvm(a.net) ? c.toLowerCase() === a.address.toLowerCase() : c === a.address;
      return !isEvm(a.net) || !c || NO_CONTRACT.test(c);
    });
    if (hit) return { code: coin, network: hit.network };
  }
  return null;
}

interface Rate {
  toAmount?: number | string;
  minAmount?: number;
  maxAmount?: number;
  message?: string | null;
  error?: string;
}

export const exolix: SwapService = {
  id: 'exolix',
  name: 'Exolix',
  site: 'https://exolix.com',
  fits: (a) => a.from.net in EXOLIX_NETS && a.to.net in EXOLIX_NETS,
  async offers(ask) {
    const [a, b] = await Promise.all([find(ask.from), find(ask.to)]);
    if (!a || !b || (a.code === b.code && a.network === b.network)) return [];
    const q = { coinFrom: a.code, networkFrom: a.network, coinTo: b.code, networkTo: b.network, amount: human(ask.from, ask.amount) };
    const pair = [q.coinFrom, q.networkFrom, q.coinTo, q.networkTo].join(' ');
    const known = kinds.get(pair);
    const load = async (rateType: 'float' | 'fixed'): Promise<bigint | null> => {
      const { svcText } = await import('../../net/svc');
      const r = await svcText('exolix', `/rate${query({ ...q, rateType })}`, { signal: ask.signal ?? undefined, timeout: 18_000 });
      const d = (() => {
        try {
          return JSON.parse(r.text) as Rate;
        } catch {
          return {} as Rate;
        }
      })();
      const amount = Number(q.amount);
      if (d.minAmount !== undefined && amount < Number(d.minAmount)) throw new NoOffer('small', String(d.minAmount));
      if (d.maxAmount !== undefined && d.maxAmount !== null && amount > Number(d.maxAmount)) throw new NoOffer('large');
      if (r.status === 422 && /pair is not available/i.test(r.text)) return null;
      if (r.status !== 200) throw new NoOffer('none');
      const got = fromHuman(d.toAmount, ask.to.decimals);
      if (got <= 0n) throw new NoOffer('none');
      return got;
    };
    const first = known && Date.now() - known.at < KIND_MS ? known.kind : 'float';
    let kind: 'float' | 'fixed' = first;
    let out = await load(kind);
    if (out === null && !SLOW.has(ask.from.net)) {
      kind = first === 'float' ? 'fixed' : 'float';
      out = await load(kind);
    }
    if (out === null) throw new NoOffer('none');
    kinds.set(pair, { at: Date.now(), kind });
    const shown = out;
    return [
      make({
        service: 'exolix',
        name: 'Exolix',
        icon: 'exolix',
        out: shown,
        min: 0n,
        seconds: 900,
        floating: kind === 'float',
        route: 'deposit',
        prepare: async () => {
          const r = await call<{ id?: string; depositAddress?: string; depositExtraId?: string | null; amount?: number; amountTo?: number }>(null, 'exolix', '/transactions', {
            json: { ...q, rateType: kind, amount: Number(q.amount), withdrawalAddress: ask.recipient, withdrawalExtraId: ask.recipientMemo ?? '', refundAddress: ask.sender, refundExtraId: '' },
            timeout: 40_000,
          });
          if (!r.id || !r.depositAddress) throw new NoOffer('none');
          const got = fromHuman(r.amountTo, ask.to.decimals);
          return { out: got > 0n ? got : shown, min: 0n, action: { kind: 'pay' as const, to: r.depositAddress, amount: ask.amount, memo: r.depositExtraId || null }, track: { service: 'exolix', id: r.id, deposit: r.depositAddress }, until: soon(240) };
        },
      }),
    ];
  },
  async state(f: Followed): Promise<SwapState> {
    const link = `https://exolix.com/transaction/${encodeURIComponent(f.track.id ?? '')}`;
    const r = await call<{ status?: string; amountTo?: number; hashOut?: { hash?: string | null } }>(null, 'exolix', `/transactions/${encodeURIComponent(f.track.id ?? '')}`);
    switch (r.status) {
      case 'success':
        return { phase: 'done', outHash: hashOf(r.hashOut?.hash), received: r.amountTo ? fromHuman(r.amountTo, f.to.decimals).toString() : null, link };
      case 'refunded':
        return { phase: 'refunded', link };
      case 'refund':
      case 'overdue':
        return { phase: 'action', link };
      case 'wait':
        return { phase: 'waiting', link };
      default:
        return { phase: 'moving', link };
    }
  },
};

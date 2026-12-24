import type { Asset } from '../../chain/assets';
import type { Followed, SwapService, SwapState } from '../types';
import { NoOffer } from '../types';
import { isEvm } from '../nets';
import { fromHuman, human } from '../units';
import { call, hashOf, make, query, soon } from './shared';

export const EXOLIX_NETS: Record<string, string> = {
  '1': 'ETH', sol: 'SOL', '56': 'BSC', sui: 'SUI', '42161': 'ARBITRUM', btc: 'BTC', '10': 'OPTIMISM', ada: 'ADA', apt: 'APT', '8217': 'KAIA', baby: 'BABYLON', band: 'BAND', '80094': 'BERA', bch: 'BCH', '199': 'BTT', '42220': 'CELO', '1116': 'CORE', doge: 'DOGE', dot: 'DOT', dym: 'DYM', egld: 'EGLD', '61': 'ETC', '747': 'FLOW', ksm: 'KSM', '59144': 'LINEA', ltc: 'LTC', '169': 'MANTA', '4200': 'MERLIN', near: 'NEAR', osmo: 'OSMO', rune: 'RUNE', '146': 'SONIC', saga: 'SAGA', '534352': 'SCROLL', '167000': 'TAIKO', tia: 'TIA', tron: 'TRX', vet: 'VET', '50': 'XDC', xtz: 'XTZ', ton: 'TON', xrp: 'XRP', xlm: 'XLM', zec: 'ZEC', dash: 'DASH', atom: 'ATOM', algo: 'ALGO', fil: 'FIL', stx: 'STX', '43114': 'AVAX', '137': 'POLYGON', '8453': 'BASE', '324': 'ZKSYNC', '1329': 'SEI', '25': 'CRO', '100': 'GNOSIS', '5000': 'MANTLE', '143': 'MONAD', '9745': 'PLASMA', '2020': 'RONIN', '130': 'UNICHAIN', inj: 'INJ', kavacosmos: 'KAVA', '250': 'FTM',
};

interface CoinNet {
  network: string;
  isNative?: boolean;
  contract?: string | null;
  precision?: number;
  memoNeeded?: boolean;
}

interface Coin {
  code: string;
  networks: CoinNet[];
}

let book: { at: number; coins: Promise<Coin[]> } | null = null;

function coins(): Promise<Coin[]> {
  if (!book || Date.now() - book.at > 60 * 60_000) {
    const all = (async () => {
      const page = (n: number) => call<{ data?: Coin[]; count?: number }>(null, 'exolix', `/currencies${query({ page: n, size: 100, withNetworks: true })}`);
      const first = await page(1);
      const pages = Math.min(12, Math.ceil((first.count ?? 0) / 100));
      const rest = await Promise.all(Array.from({ length: Math.max(0, pages - 1) }, (_, i) => page(i + 2)));
      return [first, ...rest].flatMap((r) => r.data ?? []);
    })();
    book = { at: Date.now(), coins: all };
    all.catch(() => (book = null));
  }
  return book.coins;
}

function find(list: Coin[], a: Asset): { code: string; net: CoinNet } | null {
  const code = EXOLIX_NETS[a.net];
  if (!code) return null;
  for (const c of list) {
    for (const n of c.networks) {
      if (n.network !== code) continue;
      if (a.address) {
        if (n.contract && (isEvm(a.net) ? n.contract.toLowerCase() === a.address.toLowerCase() : n.contract === a.address)) return { code: c.code, net: n };
      } else if (c.code === a.symbol || (a.net === 'ton' && (c.code === 'TON' || c.code === 'GRAM'))) {
        const empty = !n.contract || /^(0x)?0+$|^0xe{40}$|native/i.test(n.contract);
        if (n.isNative || empty || a.net === '61') return { code: c.code, net: n };
      }
    }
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
    const list = await coins();
    const a = find(list, ask.from);
    const b = find(list, ask.to);
    if (!a || !b || (a.code === b.code && a.net.network === b.net.network)) return [];
    const q = { coinFrom: a.code, networkFrom: a.net.network, coinTo: b.code, networkTo: b.net.network, amount: human(ask.from, ask.amount), rateType: 'float' };
    const load = async (signal: AbortSignal | null) => {
      const { svcText } = await import('../../net/svc');
      const r = await svcText('exolix', `/rate${query(q)}`, { signal: signal ?? undefined, timeout: 18_000 });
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
      if (r.status !== 200) throw new NoOffer('none');
      const out = fromHuman(d.toAmount, ask.to.decimals);
      if (out <= 0n) throw new NoOffer('none');
      return out;
    };
    const out = await load(ask.signal);
    return [
      make({
        service: 'exolix',
        name: 'Exolix',
        icon: 'exolix',
        out,
        min: 0n,
        seconds: 900,
        floating: true,
        route: 'deposit',
        prepare: async () => {
          const r = await call<{ id?: string; depositAddress?: string; depositExtraId?: string | null; amount?: number; amountTo?: number }>(null, 'exolix', '/transactions', {
            json: { ...q, amount: Number(q.amount), withdrawalAddress: ask.recipient, withdrawalExtraId: ask.recipientMemo ?? '', refundAddress: ask.sender, refundExtraId: '' },
            timeout: 40_000,
          });
          if (!r.id || !r.depositAddress) throw new NoOffer('none');
          const got = fromHuman(r.amountTo, ask.to.decimals);
          return { out: got > 0n ? got : out, min: 0n, action: { kind: 'pay' as const, to: r.depositAddress, amount: ask.amount, memo: r.depositExtraId || null }, track: { service: 'exolix', id: r.id, deposit: r.depositAddress }, until: soon(240) };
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

import type { Asset } from '../../chain/assets';
import { mustNetwork } from '../../chain/networks';
import type { SwapService } from '../types';
import { NoOffer } from '../types';
import { fromHuman, human, lessSlip } from '../units';
import { call, make, ownRecipient, query, sameNet, soon } from './shared';

interface Hop {
  asset_type: string;
  asset_code?: string;
  asset_issuer?: string;
}

const named = (a: Asset) => {
  const at = a.address?.lastIndexOf('-') ?? -1;
  return a.address ? { code: a.address.slice(0, at), issuer: a.address.slice(at + 1) } : null;
};

export const stellarDex: SwapService = {
  id: 'sdex',
  name: 'Stellar DEX',
  site: 'https://stellar.org',
  fits: (a) => sameNet(a) && a.from.net === 'xlm',
  async offers(ask) {
    if (!ownRecipient(ask)) return [];
    const from = named(ask.from);
    const to = named(ask.to);
    const load = async (signal: AbortSignal | null) => {
      const r = await call<{ _embedded?: { records?: Array<{ destination_amount: string; path: Hop[] }> } }>(
        signal ? { signal } : null,
        'xlm',
        `/paths/strict-send${query({ ...(from ? { source_asset_type: from.code.length > 4 ? 'credit_alphanum12' : 'credit_alphanum4', source_asset_code: from.code, source_asset_issuer: from.issuer } : { source_asset_type: 'native' }), source_amount: human(ask.from, ask.amount), destination_assets: to ? `${to.code}:${to.issuer}` : 'native' })}`,
      );
      const best = (r._embedded?.records ?? []).map((x) => ({ out: fromHuman(x.destination_amount, ask.to.decimals), path: x.path })).sort((a, b) => (a.out < b.out ? 1 : -1))[0];
      if (!best || best.out <= 0n) throw new NoOffer('none');
      return best;
    };
    const q = await load(ask.signal);
    return [
      make({
        service: 'sdex',
        name: 'Stellar DEX',
        icon: 'stellar',
        out: q.out,
        min: lessSlip(q.out, ask.slippage),
        seconds: 6,
        route: 'contract',
        prepare: async () => {
          const x = await load(null);
          const min = lessSlip(x.out, ask.slippage);
          return { out: x.out, min, action: { kind: 'path' as const, send: ask.amount, min, path: x.path.map((h) => (h.asset_type === 'native' ? 'native' : `${h.asset_code}-${h.asset_issuer}`)) }, track: { service: 'sdex' }, until: soon(40) };
        },
      }),
    ];
  },
};

export const xrplDex: SwapService = {
  id: 'xdex',
  name: 'XRPL DEX',
  site: 'https://xrpl.org',
  fits: (a) => sameNet(a) && a.from.net === 'xrp',
  async offers(ask) {
    if (!ownRecipient(ask)) return [];
    const { xrpCall, xrpText, xrpToken, xrpUnits } = await import('../../chain/more/xrp');
    const net = mustNetwork('xrp');
    const amountOf = (a: Asset, raw: bigint | null) => {
      const t = a.address ? xrpToken(a.address) : null;
      if (!t) return raw === null ? '-1' : raw.toString();
      return { currency: t.currency, issuer: t.issuer, value: raw === null ? '-1' : xrpText(raw) };
    };
    const load = async () => {
      const r = await xrpCall<{ alternatives?: Array<{ paths_computed?: unknown; destination_amount?: string | { value: string } }> }>(net, 'ripple_path_find', { source_account: ask.sender, destination_account: ask.sender, destination_amount: amountOf(ask.to, null), send_max: amountOf(ask.from, ask.amount), source_currencies: [ask.from.address ? { currency: xrpToken(ask.from.address)?.currency } : { currency: 'XRP' }] });
      const best = (r.alternatives ?? [])
        .map((x) => ({ out: typeof x.destination_amount === 'string' ? BigInt(x.destination_amount) : xrpUnits(String(x.destination_amount?.value ?? '0')), paths: x.paths_computed }))
        .sort((a, b) => (a.out < b.out ? 1 : -1))[0];
      if (!best || best.out <= 0n) throw new NoOffer('none');
      return best;
    };
    const q = await load();
    return [
      make({
        service: 'xdex',
        name: 'XRPL DEX',
        icon: 'xrpl',
        out: q.out,
        min: lessSlip(q.out, ask.slippage),
        seconds: 6,
        route: 'contract',
        prepare: async () => {
          const x = await load();
          const min = lessSlip(x.out, ask.slippage);
          return { out: x.out, min, action: { kind: 'path' as const, send: ask.amount, min, path: [], paths: x.paths }, track: { service: 'xdex' }, until: soon(30) };
        },
      }),
    ];
  },
};

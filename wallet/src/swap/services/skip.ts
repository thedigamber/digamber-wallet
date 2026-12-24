import type { Asset } from '../../chain/assets';
import { mustNetwork, network } from '../../chain/networks';
import type { Followed, Ready, SwapAction, SwapAsk, SwapService, SwapState } from '../types';
import { NoOffer } from '../types';
import { isEvm } from '../nets';
import { whole } from '../units';
import { call, hashOf, make, messageOf, query, soon } from './shared';

const EVMS = new Set(['1', '10', '56', '137', '250', '169', '1329', '1776', '8453', '42161', '42220', '43114', '59144']);

function chainOf(net: string): string | null {
  const n = network(net);
  if (!n) return null;
  if (n.family === 'cosmos') return net === 'rune' || net === 'cacao' ? null : n.chain;
  if (net === 'sol') return 'solana';
  return EVMS.has(net) ? net : null;
}

function denomOf(a: Asset): string {
  if (a.address) return a.address;
  const n = mustNetwork(a.net);
  if (n.family === 'cosmos') return n.denom;
  return a.net === 'sol' ? 'solana-native' : a.net === '1' ? 'ethereum-native' : `${NATIVES[a.net] ?? 'ethereum'}-native`;
}

const NATIVES: Record<string, string> = { '10': 'optimism', '56': 'binance', '137': 'polygon', '250': 'fantom', '1329': 'sei', '1776': 'injective', '8453': 'base', '42161': 'arbitrum', '42220': 'celo', '43114': 'avalanche', '59144': 'linea', '169': 'manta' };

interface Route {
  amount_out?: string;
  estimated_amount_out?: string;
  required_chain_addresses?: string[];
  txs_required?: number;
  estimated_route_duration_seconds?: number;
}

interface Msgs {
  route?: Route;
  txs?: Array<{ cosmos_tx?: { chain_id: string; msgs: Array<{ msg: string; msg_type_url: string }> }; evm_tx?: { chain_id: string; to: string; value: string; data: string; required_erc20_approvals?: Array<{ token_contract: string; spender: string; amount: string }> }; svm_tx?: { tx: string } }>;
}

export const skip: SwapService = {
  id: 'skip',
  name: 'Skip Go',
  site: 'https://skip.build',
  fits: (a) => chainOf(a.from.net) !== null && chainOf(a.to.net) !== null && (mustNetwork(a.from.net).family === 'cosmos' || mustNetwork(a.to.net).family === 'cosmos'),
  async offers(ask) {
    if (ask.recipientMemo) return [];
    const base = { amount_in: ask.amount.toString(), source_asset_chain_id: chainOf(ask.from.net), source_asset_denom: denomOf(ask.from), dest_asset_chain_id: chainOf(ask.to.net), dest_asset_denom: denomOf(ask.to), cumulative_affiliate_fee_bps: '0', allow_multi_tx: false, allow_unsafe: false, smart_relay: true, go_fast: true, bridges: ['IBC', 'CCTP', 'AXELAR', 'HYPERLANE', 'GO_FAST', 'EUREKA', 'LAYER_ZERO', 'STARGATE'] };
    const r = await call<Route>(ask, 'skip', '/v2/fungible/route', { json: base }).catch((e) => {
      if (/too low|minimum|less than/i.test(messageOf(e))) throw new NoOffer('small');
      throw new NoOffer('none');
    });
    if ((r.txs_required ?? 1) !== 1) return [];
    const out = whole(r.estimated_amount_out ?? r.amount_out);
    if (out <= 0n) return [];
    return [
      make({
        service: 'skip',
        name: 'Skip Go',
        icon: 'skip',
        out,
        min: (out * BigInt(10_000 - ask.slippage)) / 10_000n,
        seconds: r.estimated_route_duration_seconds ?? 60,
        route: 'contract',
        prepare: async (): Promise<Ready> => {
          const { hopAddresses } = await import('../hops');
          const chain_ids_to_addresses = await hopAddresses(ask, r.required_chain_addresses ?? []);
          const x = await call<Msgs>(null, 'skip', '/v2/fungible/msgs_direct', { json: { ...base, chain_ids_to_addresses, slippage_tolerance_percent: String(ask.slippage / 100), timeout_seconds: '600' }, timeout: 30_000 });
          if (x.txs?.length !== 1) throw new NoOffer('none');
          const amount = whole(x.route?.estimated_amount_out ?? x.route?.amount_out);
          return { out: amount, min: (amount * BigInt(10_000 - ask.slippage)) / 10_000n, action: actionOf(ask, x), track: { service: 'skip', extra: { chain: String(chainOf(ask.from.net)) } }, until: soon(50) };
        },
      }),
    ];
  },
  async state(f: Followed): Promise<SwapState> {
    const chain = f.track.extra?.chain ?? '';
    const link = `https://explorer.skip.build/?tx_hash=${f.hash}&chain_id=${encodeURIComponent(chain)}`;
    const load = () => call<{ state?: string; transfers?: Array<{ state?: string; transfer_asset_release?: { released?: boolean; chain_id?: string } }>; next_blocking_transfer?: unknown }>(null, 'skip', `/v2/tx/status${query({ tx_hash: f.hash, chain_id: chain })}`);
    let r = await load().catch(() => null);
    if (!r) {
      await call(null, 'skip', '/v2/tx/track', { json: { tx_hash: f.hash, chain_id: chain } }).catch(() => null);
      r = await load().catch(() => null);
    }
    const s = r?.state ?? '';
    if (s === 'STATE_COMPLETED_SUCCESS') return { phase: 'done', outHash: hashOf(null), link };
    if (s === 'STATE_COMPLETED_ERROR') return { phase: 'action', link };
    if (s === 'STATE_ABANDONED') return { phase: 'failed', link };
    return { phase: s ? 'moving' : 'waiting', link };
  },
};

function actionOf(ask: SwapAsk, x: Msgs): SwapAction {
  const t = x.txs?.[0];
  if (isEvm(ask.from.net) && t?.evm_tx) return { kind: 'evm', to: t.evm_tx.to, data: t.evm_tx.data.startsWith('0x') ? t.evm_tx.data : `0x${t.evm_tx.data}`, value: whole(t.evm_tx.value || '0'), spender: t.evm_tx.required_erc20_approvals?.[0]?.spender ?? null, gas: null };
  if (ask.from.net === 'sol' && t?.svm_tx) return { kind: 'sol', tx: t.svm_tx.tx };
  if (t?.cosmos_tx && t.cosmos_tx.chain_id === chainOf(ask.from.net)) return { kind: 'cosmos', chain: t.cosmos_tx.chain_id, messages: t.cosmos_tx.msgs.map((m) => ({ type: m.msg_type_url, json: m.msg })) };
  throw new NoOffer('none');
}

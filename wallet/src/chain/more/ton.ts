import { svc } from '../../net/svc';
import type { Asset } from '../assets';
import { mustNetwork, type Network } from '../networks';
import { SendError, type RemoteTx, type SendPlan, type TxSight } from '../types';
import { tonParse, tonText } from './addr';
import { b64 } from './bin';
import { commentCell, mustTon, toBoc, type Cell } from './cell';
import { big, keyFor, mustHave, nativeKey, paid, planOf, refused, tokensOf, wrongKey } from './common';
import { edPub } from './crypt';
import { bocText, jettonBody, tonAddressOf, tonExternal, type TonMessage } from './ton-tx';
import type { FamilyBalances, FamilyModule, PlanOpts } from './types';

export interface TonState {
  balance: bigint;
  seqno: number;
  active: boolean;
  wallet: boolean;
}

export interface TonData {
  messages: TonMessage[];
  seqno: number;
  deploy: boolean;
}

const JETTON_GAS = 60_000_000n;
const FEE = 6_000_000n;
const FEE_MAX = 15_000_000n;

export function tonFriendly(raw: string, bounce: boolean): string {
  const a = tonParse(raw);
  return a ? tonText(a, bounce) : raw;
}

export async function tonState(net: Network, address: string): Promise<TonState> {
  const r = await svc<{ wallets?: Array<{ balance?: string; seqno?: number | string; status?: string; is_wallet?: boolean }> }>(net.id, `/api/v3/walletStates?address=${encodeURIComponent(address)}`);
  const w = r.wallets?.[0];
  return { balance: big(w?.balance), seqno: Number(w?.seqno ?? 0) || 0, active: w?.status === 'active', wallet: Boolean(w?.is_wallet) };
}

interface JettonWallet {
  address: string;
  balance: string;
  jetton: string;
}

async function jettons(net: Network, owner: string, jetton?: string): Promise<JettonWallet[]> {
  const only = jetton ? `&jetton_address=${encodeURIComponent(jetton)}` : '';
  const r = await svc<{ jetton_wallets?: JettonWallet[] }>(net.id, `/api/v3/jetton/wallets?owner_address=${encodeURIComponent(owner)}&limit=200${only}`);
  return Array.isArray(r.jetton_wallets) ? r.jetton_wallets : [];
}

async function balances(net: Network, owner: string, assets: Asset[]): Promise<FamilyBalances> {
  const tokens = tokensOf(assets);
  const [state, list] = await Promise.all([tonState(net, owner), jettons(net, owner).catch(() => null)]);
  const out: FamilyBalances = { balances: new Map([[nativeKey(net), state.balance]]), found: [] };
  if (list) {
    const have = new Map(list.map((j) => [tonFriendly(j.jetton, true), big(j.balance)]));
    for (const t of tokens) out.balances.set(keyFor(net, t.address as string), have.get(tonFriendly(t.address as string, true)) ?? 0n);
    have.forEach((amount, address) => {
      if (amount > 0n) out.found.push({ address, amount });
    });
  } else if (tokens.length) throw new Error('Network did not answer');
  return out;
}

export async function tonJetton(net: Network, owner: string, jetton: string): Promise<string> {
  const mine = (await jettons(net, owner, jetton))[0];
  if (!mine) throw new SendError('TOO_MUCH', 'You have none of this token yet.');
  return mine.address;
}

export async function tonFee(net: Network, from: string, body: Cell, init: Cell | null): Promise<bigint | null> {
  try {
    const r = await svc<{ source_fees?: Record<string, number> }>(net.id, '/api/v3/estimateFee', {
      json: { address: from, body: b64(toBoc(body)), ignore_chksig: true, ...(init ? { init_code: b64(toBoc(init.refs[0])), init_data: b64(toBoc(init.refs[1])) } : {}) },
    });
    const f = r.source_fees;
    if (!f) return null;
    const sum = ['in_fwd_fee', 'storage_fee', 'gas_fee', 'fwd_fee'].reduce((s, k) => s + Math.max(0, Number(f[k]) || 0), 0);
    return sum > 0 ? BigInt(Math.ceil(sum)) : null;
  } catch {
    return null;
  }
}

async function plan(o: PlanOpts): Promise<SendPlan> {
  const to = mustTon(o.to);
  const state = await tonState(o.net, o.from);
  if (state.active && !state.wallet) throw new SendError('FAILED', 'This TON address cannot send from here.');
  const base = { seqno: state.seqno, deploy: !state.active };
  if (!o.asset.address) {
    const target = to.bounce ? await tonState(o.net, o.to) : null;
    const bounce = Boolean(target?.active && !target.wallet);
    const amount = mustHave(o, state.balance, FEE_MAX);
    const msg: TonMessage = { to, amount, bounce, body: o.memo ? commentCell(o.memo) : null };
    return planOf(o, paid(FEE, FEE_MAX), state.balance, { ...base, messages: [msg] } satisfies TonData, null, amount);
  }
  const mine = (await jettons(o.net, o.from, o.asset.address))[0];
  if (!mine) throw new SendError('TOO_MUCH', `You have no ${o.asset.symbol} to send yet.`);
  const body = jettonBody({ amount: o.amount, to, back: mustTon(o.from), forward: 1n, note: o.memo });
  const msg: TonMessage = { to: mustTon(mine.address), amount: JETTON_GAS, bounce: true, body };
  return planOf(o, paid(40_000_000n, JETTON_GAS + FEE_MAX), state.balance, { ...base, messages: [msg] } satisfies TonData, 'Part of this fee comes back to you after the transfer.');
}

export async function tonDeliver(net: Network, secret: Uint8Array, from: string, d: TonData): Promise<string> {
  return (await tonPush(net, secret, from, d)).hash;
}

export async function tonPush(net: Network, secret: Uint8Array, from: string, d: TonData, until = Math.floor(Date.now() / 1000) + 300): Promise<{ hash: string; boc: string }> {
  if (tonAddressOf(edPub(secret)) !== tonFriendly(from, false)) throw wrongKey();
  const now = await tonState(net, from);
  if (now.seqno !== d.seqno) throw new SendError('FAILED', 'Another payment from this wallet went out first. Check your activity and try again.');
  const signed = tonExternal({ secret, seqno: d.seqno, until, deploy: d.deploy, messages: d.messages });
  try {
    await svc(net.id, '/api/v3/message', { json: { boc: bocText(signed.boc) } });
  } catch (err) {
    throw refused(err);
  }
  return { hash: signed.hash, boc: bocText(signed.boc) };
}

async function send(secret: Uint8Array, p: SendPlan): Promise<string> {
  return tonDeliver(mustNetwork(p.asset.net), secret, p.from, p.data as TonData);
}

async function status(net: Network, hash: string): Promise<TxSight> {
  const q = `msg_hash=${encodeURIComponent(hash)}&direction=in&limit=1`;
  const r = await svc<{ transactions?: Array<{ description?: { aborted?: boolean; action?: { success?: boolean } | null; compute_ph?: { success?: boolean } | null } }> }>(net.id, `/api/v3/transactionsByMessage?${q}`);
  const t = r.transactions?.[0];
  if (!t) return 'missing';
  const d = t.description;
  return d && (d.aborted || d.action?.success === false || d.compute_ph?.success === false) ? 'failed' : 'done';
}

interface Action {
  trace_external_hash_norm?: string;
  trace_id?: string;
  end_utime?: number;
  success?: boolean;
  type?: string;
  details?: { source?: string; destination?: string; sender?: string; receiver?: string; asset?: string; value?: string; amount?: string };
}

function hexOf(text: string): string {
  return [...atob(text)].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
}

async function history(net: Network, owner: string): Promise<RemoteTx[]> {
  const r = await svc<{ actions?: Action[] }>(net.id, `/api/v3/actions?account=${encodeURIComponent(owner)}&limit=30&sort=desc`);
  const me = tonFriendly(owner, true);
  const out: RemoteTx[] = [];
  for (const a of r.actions ?? []) {
    const d = a.details;
    if (!d || (a.type !== 'ton_transfer' && a.type !== 'jetton_transfer')) continue;
    const from = tonFriendly(String(d.source ?? d.sender ?? ''), true);
    const to = tonFriendly(String(d.destination ?? d.receiver ?? ''), true);
    if (from !== me && to !== me) continue;
    const token = a.type === 'jetton_transfer' ? tonFriendly(String(d.asset ?? ''), true) : null;
    const id = a.trace_external_hash_norm || a.trace_id;
    if (!id) continue;
    const sent = from === me;
    out.push({
      hash: hexOf(id),
      at: (a.end_utime ?? 0) * 1000,
      asset: token ? keyFor(net, token) : nativeKey(net),
      symbol: token ? '' : net.symbol,
      decimals: token ? 0 : net.decimals,
      amount: String(d.value ?? d.amount ?? '0'),
      out: sent,
      counterparty: tonFriendly(sent ? to : from, false),
      status: a.success === false ? 'failed' : 'done',
    });
  }
  return out;
}

async function readToken(net: Network, address: string): Promise<Asset> {
  const at = tonFriendly(address, true);
  const r = await svc<{ jetton_masters?: Array<{ jetton_content?: { name?: string; symbol?: string; decimals?: string } }>; metadata?: Record<string, { token_info?: Array<{ name?: string; symbol?: string; extra?: { decimals?: string } }> }> }>(net.id, `/api/v3/jetton/masters?address=${encodeURIComponent(at)}&limit=1`);
  const m = r.jetton_masters?.[0];
  if (!m) throw new Error('No token was found at this address on TON.');
  const info = Object.values(r.metadata ?? {}).flatMap((x) => x.token_info ?? [])[0];
  const decimals = Number(m.jetton_content?.decimals ?? info?.extra?.decimals ?? 9);
  const symbol = m.jetton_content?.symbol || info?.symbol || '';
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) throw new Error('This contract does not look like a token.');
  return { net: net.id, address: at, symbol: symbol || at.slice(-4), name: m.jetton_content?.name || info?.name || symbol, decimals, custom: true };
}

export const family: FamilyModule = { balances, plan, send, status, history, readToken };

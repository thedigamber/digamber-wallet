import { SvcError, svc } from '../../net/svc';
import type { Asset } from '../assets';
import { mustNetwork, type Network } from '../networks';
import { SendError, type RemoteTx, type SendPlan, type TxSight } from '../types';
import { algoDecode, algoEncode } from './addr';
import { concat, unb64, utf8, type Bytes } from './bin';
import { pack, type Packed } from './msgpack';
import { base32nopad } from '@scure/base';
import { big, keyFor, missing, mustHave, nativeKey, paid, planOf, refused, tokensOf, wrongKey } from './common';
import { edPub, edSign, sha512_256 } from './crypt';
import type { FamilyBalances, FamilyModule, PlanOpts } from './types';

export interface AlgoTx {
  from: string;
  to: string;
  amount: bigint;
  fee: bigint;
  first: number;
  last: number;
  genesisHash: Uint8Array;
  genesisId: string;
  note?: string | null;
  asset?: number | null;
}

function body(t: AlgoTx): { [k: string]: Packed } {
  const from = algoDecode(t.from);
  const to = algoDecode(t.to);
  if (!from || !to) throw new Error('This is not an Algorand address.');
  const o: { [k: string]: Packed } = { fee: t.fee, fv: t.first, gen: t.genesisId, gh: t.genesisHash, lv: t.last, snd: from };
  if (t.note) o.note = utf8(t.note);
  if (t.asset) {
    o.type = 'axfer';
    o.xaid = t.asset;
    o.arcv = to;
    if (t.amount > 0n) o.aamt = t.amount;
  } else {
    o.type = 'pay';
    o.rcv = to;
    if (t.amount > 0n) o.amt = t.amount;
  }
  return o;
}

export function algoSign(t: AlgoTx, secret: Uint8Array): { raw: Bytes; hash: string } {
  const txn = body(t);
  const bytes = concat([0x54, 0x58], pack(txn));
  return { raw: pack({ sig: edSign(bytes, secret), txn }), hash: base32nopad.encode(sha512_256(bytes)) };
}

export function algoAddressOf(pub: Uint8Array): string {
  return algoEncode(pub);
}

interface Acc {
  amount?: number;
  'min-balance'?: number;
  assets?: Array<{ 'asset-id': number; amount: number }>;
}

export async function algoAccount(net: Network, owner: string): Promise<Acc> {
  return account(net, owner);
}

async function account(net: Network, owner: string): Promise<Acc> {
  return svc<Acc>(net.id, `/v2/accounts/${owner}`);
}

async function balances(net: Network, owner: string, assets: Asset[]): Promise<FamilyBalances> {
  const a = await account(net, owner);
  const out: FamilyBalances = { balances: new Map([[nativeKey(net), big(a.amount)]]), found: [] };
  const have = new Map((a.assets ?? []).map((x) => [String(x['asset-id']), big(x.amount)]));
  for (const t of tokensOf(assets)) out.balances.set(keyFor(net, t.address as string), have.get(t.address as string) ?? 0n);
  have.forEach((amount, address) => {
    if (amount > 0n) out.found.push({ address, amount });
  });
  return out;
}

interface Params {
  fee?: number;
  'min-fee'?: number;
  'last-round'?: number;
  'genesis-hash'?: string;
  'genesis-id'?: string;
}

export interface AlgoData {
  to: string;
  amount: bigint;
  fee: bigint;
  note: string | null;
  asset: number | null;
}

async function plan(o: PlanOpts): Promise<SendPlan> {
  const [me, them, p] = await Promise.all([account(o.net, o.from), account(o.net, o.to), svc<Params>(o.net.id, '/v2/transactions/params')]);
  const mine = big(me.amount);
  const keep = big(me['min-balance'] ?? 100_000);
  const fee = BigInt(Math.max(1000, Number(p['min-fee'] ?? 1000)));
  if (!o.asset.address) {
    const amount = mustHave(o, mine, fee, keep);
    if (amount + fee + keep > mine) throw new SendError('TOO_MUCH', `Algorand keeps ${Number(keep) / 1e6} ALGO in this wallet, so you can send up to ${Math.max(0, Number(mine - keep - fee) / 1e6)} ALGO.`);
    if (big(them.amount) + amount < 100_000n) throw new SendError('TOO_SMALL', 'This address is new. The first payment to it must be at least 0.1 ALGO.');
    return planOf(o, paid(fee), mine, { to: o.to, amount, fee, note: o.memo ?? null, asset: null } satisfies AlgoData, null, amount);
  }
  if (!them.assets?.some((x) => String(x['asset-id']) === o.asset.address)) throw new SendError('FAILED', `This address has not turned on ${o.asset.symbol}. It cannot receive it.`);
  return planOf(o, paid(fee), mine, { to: o.to, amount: o.amount, fee, note: o.memo ?? null, asset: Number(o.asset.address) } satisfies AlgoData);
}

async function send(secret: Uint8Array, p: SendPlan): Promise<string> {
  return algoDeliver(mustNetwork(p.asset.net), secret, p.from, p.data as AlgoData);
}

export async function algoDeliver(net: Network, secret: Uint8Array, from: string, d: AlgoData): Promise<string> {
  if (algoAddressOf(edPub(secret)) !== from) throw wrongKey();
  const now = await svc<Params>(net.id, '/v2/transactions/params');
  if (!now['last-round'] || !now['genesis-hash'] || !now['genesis-id']) throw new SendError('FAILED', 'The network did not answer. Try again in a moment.');
  const s = algoSign({ from, to: d.to, amount: d.amount, fee: d.fee, first: now['last-round'], last: now['last-round'] + 1000, genesisHash: unb64(now['genesis-hash']), genesisId: now['genesis-id'], note: d.note, asset: d.asset }, secret);
  try {
    await svc(net.id, '/v2/transactions', { bytes: s.raw, type: 'application/x-binary' });
  } catch (err) {
    if (err instanceof SvcError && err.status === 0) return s.hash;
    throw refused(err);
  }
  return s.hash;
}

async function status(net: Network, hash: string): Promise<TxSight> {
  try {
    const r = await svc<{ 'confirmed-round'?: number; 'pool-error'?: string }>(net.id, `/v2/transactions/pending/${hash}`);
    if (r['pool-error']) return 'failed';
    if (r['confirmed-round']) return 'done';
    return 'pending';
  } catch (err) {
    if (!missing(err)) throw err;
  }
  try {
    const r = await svc<{ transaction?: { 'confirmed-round'?: number } }>('algo-index', `/v2/transactions/${hash}`);
    return r.transaction?.['confirmed-round'] ? 'done' : 'pending';
  } catch (err) {
    if (missing(err)) return 'missing';
    throw err;
  }
}

async function history(net: Network, owner: string): Promise<RemoteTx[]> {
  const r = await svc<{ transactions?: Array<{ id: string; sender: string; fee?: number; 'round-time'?: number; 'payment-transaction'?: { amount: number; receiver: string }; 'asset-transfer-transaction'?: { amount: number; receiver: string; 'asset-id': number } }> }>('algo-index', `/v2/accounts/${owner}/transactions?limit=30`).catch(() => null);
  const out: RemoteTx[] = [];
  for (const t of r?.transactions ?? []) {
    const p = t['payment-transaction'];
    const a = t['asset-transfer-transaction'];
    const x = p ?? a;
    if (!x) continue;
    const sent = t.sender === owner;
    out.push({
      hash: t.id,
      at: (t['round-time'] ?? 0) * 1000,
      asset: a ? keyFor(net, String(a['asset-id'])) : nativeKey(net),
      symbol: a ? '' : net.symbol,
      decimals: a ? 0 : net.decimals,
      amount: big(x.amount).toString(),
      out: sent,
      counterparty: sent ? x.receiver : t.sender,
      status: 'done',
      fee: sent ? big(t.fee).toString() : null,
    });
  }
  return out;
}

async function readToken(net: Network, address: string): Promise<Asset> {
  if (!/^\d{1,20}$/.test(address)) throw new Error('Enter the asset ID, for example 31566704 for USDC.');
  const r = await svc<{ params?: { name?: string; 'unit-name'?: string; decimals?: number } }>(net.id, `/v2/assets/${address}`);
  const p = r.params;
  if (!p || typeof p.decimals !== 'number') throw new Error('No asset has this ID on Algorand.');
  return { net: net.id, address, symbol: p['unit-name'] || p.name || address, name: p.name || p['unit-name'] || address, decimals: p.decimals, custom: true };
}

export const family: FamilyModule = { balances, plan, send, status, history, readToken };

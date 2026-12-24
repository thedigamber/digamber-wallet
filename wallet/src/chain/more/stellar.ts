import { SvcError, svc } from '../../net/svc';
import type { Asset } from '../assets';
import { mustNetwork, type Network } from '../networks';
import { SendError, type RemoteTx, type SendPlan, type TxSight } from '../types';
import { stellarDecode, stellarEncode } from './addr';
import { b64, be, concat, hex, utf8, type Bytes } from './bin';
import { keyFor, missing, mustHave, nativeKey, paid, planOf, refused, tokensOf, wrongKey } from './common';
import { edPub, edSign, sha256 } from './crypt';
import type { FamilyBalances, FamilyModule, PlanOpts } from './types';

export type StellarAsset = null | { code: string; issuer: string };

export type StellarOp =
  | { create: { to: string; amount: bigint } }
  | { pay: { to: string; asset: StellarAsset; amount: bigint } }
  | { trust: { asset: { code: string; issuer: string }; limit: bigint } }
  | { path: { send: StellarAsset; amount: bigint; to: string; dest: StellarAsset; min: bigint; path: StellarAsset[] } };

export interface StellarTx {
  source: string;
  sequence: bigint;
  fee: number;
  until: number;
  memo?: string | null;
  ops: StellarOp[];
}

export const PASS = 'Public Global Stellar Network ; September 2015';
const UNIT = 10_000_000n;

function key(address: string): Bytes {
  const b = stellarDecode(address);
  if (!b) throw new Error('This is not a Stellar address.');
  return b;
}

function str(b: Uint8Array): Bytes {
  return concat(be(b.length, 4), b, new Uint8Array((4 - (b.length % 4)) % 4));
}

function asset(a: StellarAsset): Bytes {
  if (!a) return be(0, 4);
  if (!/^[A-Za-z0-9]{1,12}$/.test(a.code)) throw new Error('Bad asset code');
  const size = a.code.length <= 4 ? 4 : 12;
  const code = new Uint8Array(size);
  code.set(utf8(a.code));
  return concat(be(size === 4 ? 1 : 2, 4), code, be(0, 4), key(a.issuer));
}

function memo(m: string | null | undefined): Bytes {
  if (!m) return be(0, 4);
  if (/^\d{1,20}$/.test(m) && BigInt(m) < 1n << 64n) return concat(be(2, 4), be(BigInt(m), 8));
  const t = utf8(m);
  if (t.length <= 28) return concat(be(1, 4), str(t));
  if (/^[0-9a-fA-F]{64}$/.test(m)) return concat(be(3, 4), Uint8Array.from(m.match(/../g) as string[], (x) => parseInt(x, 16)));
  throw new SendError('FAILED', 'A Stellar memo can be a number or up to 28 letters.');
}

function op(o: StellarOp): Bytes {
  if ('create' in o) return concat(be(0, 4), be(0, 4), be(0, 4), key(o.create.to), be(o.create.amount, 8));
  if ('pay' in o) return concat(be(0, 4), be(1, 4), be(0, 4), key(o.pay.to), asset(o.pay.asset), be(o.pay.amount, 8));
  if ('trust' in o) return concat(be(0, 4), be(6, 4), asset(o.trust.asset), be(o.trust.limit, 8));
  const p = o.path;
  return concat(be(0, 4), be(13, 4), asset(p.send), be(p.amount, 8), be(0, 4), key(p.to), asset(p.dest), be(p.min, 8), be(p.path.length, 4), ...p.path.map(asset));
}

export function stellarSign(t: StellarTx, secret: Uint8Array): { xdr: string; hash: string } {
  const pub = edPub(secret);
  const tx = concat(be(0, 4), key(t.source), be(t.fee * t.ops.length, 4), be(t.sequence, 8), be(1, 4), be(0, 8), be(t.until, 8), memo(t.memo), be(t.ops.length, 4), ...t.ops.map(op), be(0, 4));
  const digest = sha256(concat(sha256(utf8(PASS)), be(2, 4), tx));
  const env = concat(be(2, 4), tx, be(1, 4), pub.slice(28), str(edSign(digest, secret)));
  return { xdr: b64(env), hash: hex(digest) };
}

export function stellarAddressOf(pub: Uint8Array): string {
  return stellarEncode(0x30, pub);
}

export function stroops(v: unknown): bigint {
  const m = /^(\d+)(?:\.(\d{1,7}))?$/.exec(String(v ?? '0'));
  return m ? BigInt(m[1]) * UNIT + BigInt((m[2] ?? '').padEnd(7, '0')) : 0n;
}

interface Account {
  sequence: string;
  subentry_count: number;
  num_sponsoring?: number;
  num_sponsored?: number;
  balances: Array<{ balance: string; asset_type: string; asset_code?: string; asset_issuer?: string; selling_liabilities?: string }>;
}

export async function stellarAccount(net: Network, id: string): Promise<Account | null> {
  try {
    return await svc<Account>(net.id, `/accounts/${id}`);
  } catch (err) {
    if (missing(err)) return null;
    throw err;
  }
}

function native(a: Account): bigint {
  return stroops(a.balances.find((b) => b.asset_type === 'native')?.balance);
}

export function stellarKeeps(a: Account): bigint {
  return reserve(a);
}

export function stellarHas(a: Account): bigint {
  return native(a);
}

function reserve(a: Account): bigint {
  return (BigInt(2 + a.subentry_count + (a.num_sponsoring ?? 0) - (a.num_sponsored ?? 0)) * UNIT) / 2n + stroops(a.balances.find((b) => b.asset_type === 'native')?.selling_liabilities);
}

export function stellarToken(address: string): { code: string; issuer: string } | null {
  const m = /^([A-Za-z0-9]{1,12})-(G[A-Z2-7]{55})$/.exec(address);
  return m && stellarDecode(m[2]) ? { code: m[1], issuer: m[2] } : null;
}

async function balances(net: Network, owner: string, assets: Asset[]): Promise<FamilyBalances> {
  const a = await stellarAccount(net, owner);
  const out: FamilyBalances = { balances: new Map([[nativeKey(net), a ? native(a) : 0n]]), found: [] };
  const have = new Map((a?.balances ?? []).filter((b) => b.asset_code).map((b) => [`${b.asset_code}-${b.asset_issuer}`, stroops(b.balance)]));
  for (const t of tokensOf(assets)) out.balances.set(keyFor(net, t.address as string), have.get(t.address as string) ?? 0n);
  have.forEach((amount, address) => {
    if (amount > 0n) out.found.push({ address, amount, decimals: 7 });
  });
  return out;
}

export async function stellarFee(net: Network): Promise<number> {
  const r = await svc<{ last_ledger_base_fee?: string; fee_charged?: { p80?: string } }>(net.id, '/fee_stats').catch(() => null);
  const f = Math.max(100, Number(r?.fee_charged?.p80 ?? 100) || 100);
  return Math.min(f * 2, 100_000);
}

export interface StellarData {
  ops: StellarOp[];
  fee: number;
  memo: string | null;
}

async function plan(o: PlanOpts): Promise<SendPlan> {
  const [me, them, fee] = await Promise.all([stellarAccount(o.net, o.from), stellarAccount(o.net, o.to), stellarFee(o.net)]);
  if (!me) throw new SendError('TOO_MUCH', `You have no ${o.net.symbol} to send yet.`);
  const mine = native(me);
  const keep = reserve(me);
  const cost = BigInt(fee);
  const data = (ops: StellarOp[]): StellarData => ({ ops, fee, memo: o.memo ?? null });
  if (!o.asset.address) {
    const amount = mustHave(o, mine, cost, keep);
    if (amount + cost + keep > mine) throw new SendError('TOO_MUCH', `Stellar keeps ${Number(keep) / 1e7} XLM in this wallet, so you can send up to ${Math.max(0, Number(mine - keep - cost) / 1e7)} XLM.`);
    if (!them && amount < UNIT) throw new SendError('TOO_SMALL', 'This address is new. The first payment to it must be at least 1 XLM.');
    return planOf(o, paid(cost), mine, data([them ? { pay: { to: o.to, asset: null, amount } } : { create: { to: o.to, amount } }]), null, amount);
  }
  const id = stellarToken(o.asset.address);
  if (!id) throw new SendError('FAILED', 'This token cannot be sent.');
  if (!them || (o.to !== id.issuer && !them.balances.some((b) => b.asset_code === id.code && b.asset_issuer === id.issuer))) throw new SendError('FAILED', `This address has not turned on ${id.code}. It cannot receive it.`);
  return planOf(o, paid(cost), mine, data([{ pay: { to: o.to, asset: id, amount: o.amount } }]));
}

export async function stellarDeliver(net: Network, secret: Uint8Array, from: string, d: StellarData): Promise<string> {
  if (stellarAddressOf(edPub(secret)) !== from) throw wrongKey();
  const me = await stellarAccount(net, from);
  if (!me) throw new SendError('TOO_MUCH', `You have no ${net.symbol} to send yet.`);
  const s = stellarSign({ source: from, sequence: BigInt(me.sequence) + 1n, fee: d.fee, until: Math.floor(Date.now() / 1000) + 180, memo: d.memo, ops: d.ops }, secret);
  try {
    await svc(net.id, '/transactions', { text: `tx=${encodeURIComponent(s.xdr)}`, type: 'application/x-www-form-urlencoded', timeout: 45_000 });
  } catch (err) {
    if (err instanceof SvcError && (err.status === 0 || err.status === 504)) return s.hash;
    throw refused(err);
  }
  return s.hash;
}

async function send(secret: Uint8Array, p: SendPlan): Promise<string> {
  return stellarDeliver(mustNetwork(p.asset.net), secret, p.from, p.data as StellarData);
}

async function status(net: Network, hash: string): Promise<TxSight> {
  try {
    const r = await svc<{ successful?: boolean }>(net.id, `/transactions/${hash}`);
    return r.successful === false ? 'failed' : 'done';
  } catch (err) {
    if (missing(err)) return 'missing';
    throw err;
  }
}

async function history(net: Network, owner: string): Promise<RemoteTx[]> {
  const r = await svc<{ _embedded?: { records?: Array<Record<string, unknown>> } }>(net.id, `/accounts/${owner}/payments?order=desc&limit=30`).catch(() => null);
  const out: RemoteTx[] = [];
  for (const x of r?._embedded?.records ?? []) {
    const create = x.type === 'create_account';
    if (!create && x.type !== 'payment' && !String(x.type).startsWith('path_payment')) continue;
    const from = String(create ? x.funder : x.from);
    const to = String(create ? x.account : x.to);
    const token = !create && x.asset_type !== 'native' ? `${x.asset_code}-${x.asset_issuer}` : null;
    out.push({
      hash: String(x.transaction_hash),
      at: Date.parse(String(x.created_at)) || 0,
      asset: token ? keyFor(net, token) : nativeKey(net),
      symbol: token ? String(x.asset_code) : net.symbol,
      decimals: 7,
      amount: stroops(create ? x.starting_balance : x.amount).toString(),
      out: from === owner && to !== owner,
      counterparty: from === owner ? to : from,
      status: x.transaction_successful === false ? 'failed' : 'done',
    });
  }
  return out;
}

async function readToken(net: Network, address: string): Promise<Asset> {
  const id = stellarToken(address);
  if (!id) throw new Error('Write the token as CODE-issuer, for example USDC and its issuer address.');
  if (!(await stellarAccount(net, id.issuer))) throw new Error('No issuer was found at this address.');
  return { net: net.id, address, symbol: id.code, name: id.code, decimals: 7, custom: true };
}

export const family: FamilyModule = { balances, plan, send, status, history, readToken };

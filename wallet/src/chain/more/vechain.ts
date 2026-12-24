import { encodeRlp, getAddress, toBeHex } from 'ethers';
import { SvcError, svc } from '../../net/svc';
import type { Asset } from '../assets';
import { mustNetwork, type Network } from '../networks';
import { SendError, type SendPlan, type TxSight } from '../types';
import { concat, hex, unhex, type Bytes } from './bin';
import { keyFor, mustHave, nativeKey, paid, planOf, refused, tokensOf, wrongKey } from './common';
import { blake, ecPub, ecSignRecoverable, evmHash } from './crypt';
import type { FamilyBalances, FamilyModule, PlanOpts } from './types';

export interface VetClause {
  to: string | null;
  value: bigint;
  data: string;
}

export interface VetTx {
  chainTag: number;
  blockRef: string;
  expiration: number;
  clauses: VetClause[];
  coef: number;
  gas: number;
  nonce: string;
  after?: string | null;
}

const VTHO = '0x0000000000000000000000000000456E65726779';

function num(v: bigint | number): string {
  const n = BigInt(v);
  return n === 0n ? '0x' : toBeHex(n);
}

function fields(t: VetTx): Array<string | string[][] | string[]> {
  const ref = t.blockRef.replace(/^0x0*/i, '');
  return [num(t.chainTag), `0x${ref.length % 2 ? '0' : ''}${ref}`, num(t.expiration), t.clauses.map((c) => [c.to?.toLowerCase() ?? '0x', num(c.value), c.data]), num(t.coef), num(t.gas), t.after ?? '0x', t.nonce, []];
}

export function vetSign(t: VetTx, secret: Uint8Array): { raw: string; hash: string } {
  const f = fields(t);
  const digest = blake(unhex(encodeRlp(f)), 32);
  const { rs, v } = ecSignRecoverable(digest, secret);
  const from = evmHash(ecPub(secret, false));
  return { raw: encodeRlp([...f, `0x${hex(concat(rs, [v]))}`]), hash: `0x${hex(blake(concat(digest, from), 32))}` };
}

export function vetAddressOf(pubFull: Uint8Array): string {
  return getAddress(`0x${hex(evmHash(pubFull))}`);
}

export async function vetAccount(net: Network, owner: string): Promise<{ vet: bigint; vtho: bigint }> {
  const r = await svc<{ balance?: string; energy?: string }>(net.id, `/accounts/${owner}`);
  return { vet: BigInt(r.balance || '0x0'), vtho: BigInt(r.energy || '0x0') };
}

function word(v: bigint): string {
  return v.toString(16).padStart(64, '0');
}

function tokenData(to: string, amount: bigint): string {
  return `0xa9059cbb${to.replace(/^0x/, '').toLowerCase().padStart(64, '0')}${word(amount)}`;
}

async function call(net: Network, to: string, data: string, caller?: string): Promise<{ data: string; gasUsed: number; reverted: boolean }> {
  const r = await svc<Array<{ data?: string; gasUsed?: number; reverted?: boolean }>>(net.id, '/accounts/*', { json: { clauses: [{ to, value: '0x0', data }], ...(caller ? { caller } : {}) } });
  const x = r[0] ?? {};
  return { data: x.data ?? '0x', gasUsed: Number(x.gasUsed ?? 0), reverted: Boolean(x.reverted) };
}

async function balances(net: Network, owner: string, assets: Asset[]): Promise<FamilyBalances> {
  const a = await vetAccount(net, owner);
  const out: FamilyBalances = { balances: new Map([[nativeKey(net), a.vet]]), found: [] };
  await Promise.all(
    tokensOf(assets).map(async (t) => {
      const at = t.address as string;
      if (at.toLowerCase() === VTHO.toLowerCase()) out.balances.set(keyFor(net, at), a.vtho);
      else {
        const r = await call(net, at, `0x70a08231${owner.replace(/^0x/, '').toLowerCase().padStart(64, '0')}`).catch(() => null);
        if (r && !r.reverted && r.data.length >= 66) out.balances.set(keyFor(net, at), BigInt(r.data.slice(0, 66)));
      }
    }),
  );
  if (a.vtho > 0n) out.found.push({ address: VTHO, amount: a.vtho, decimals: 18, symbol: 'VTHO', name: 'VeThor' });
  return out;
}

export interface VetData {
  clause: VetClause;
  gas: number;
}

export async function vetPrice(net: Network): Promise<bigint> {
  const r = await svc<{ baseFeePerGas?: string }>(net.id, '/blocks/best').catch(() => null);
  const base = r?.baseFeePerGas ? BigInt(r.baseFeePerGas) : 0n;
  const floor = 10_000_000_000_000n;
  return base > floor ? base * 2n : floor;
}

async function plan(o: PlanOpts): Promise<SendPlan> {
  const [a, price] = await Promise.all([vetAccount(o.net, o.from), vetPrice(o.net)]);
  const token = o.asset.address;
  const amount = token ? o.amount : mustHave(o, a.vet, 0n);
  const clause: VetClause = token ? { to: token, value: 0n, data: tokenData(o.to, amount) } : { to: o.to, value: amount, data: '0x' };
  let gas = 21_000;
  if (token) {
    const r = await call(o.net, token, clause.data, o.from);
    if (r.reverted) throw new SendError('TOO_MUCH', `You have less ${o.asset.symbol} than this amount.`);
    const bytes = unhex(clause.data);
    gas = Math.ceil((21_000 + bytes.reduce((s, b) => s + (b ? 68 : 4), 0) + r.gasUsed) * 1.2 + 15_000);
  }
  const cost = BigInt(gas) * price;
  if (a.vtho < cost) throw new SendError('NO_GAS', `VeChain takes its network fee in VTHO. You need about ${(Number(cost) / 1e18).toFixed(2)} VTHO, and this wallet makes it over time while it holds VET.`);
  return { ...planOf(o, paid(cost), a.vet, { clause, gas } satisfies VetData, 'The fee is paid in VTHO, not VET.', amount), feeAsset: { symbol: 'VTHO', decimals: 18, balance: a.vtho } };
}

async function send(secret: Uint8Array, p: SendPlan): Promise<string> {
  if (vetAddressOf(ecPub(secret, false)) !== getAddress(p.from)) throw wrongKey();
  const net = mustNetwork(p.asset.net);
  const d = p.data as VetData;
  return vetDeliver(net, secret, [d.clause], d.gas);
}

export async function vetDeliver(net: Network, secret: Uint8Array, clauses: VetClause[], gas: number, after: string | null = null): Promise<string> {
  const best = await svc<{ id?: string }>(net.id, '/blocks/best');
  if (!best.id) throw new SendError('FAILED', 'The network did not answer. Try again in a moment.');
  const nonce = `0x${hex(crypto.getRandomValues(new Uint8Array(8)))}`.replace(/^0x00/, '0x01');
  const s = vetSign({ chainTag: 0x4a, blockRef: best.id.slice(0, 18), expiration: 64, clauses, coef: 0, gas, nonce, after }, secret);
  try {
    const r = await svc<{ id?: string }>(net.id, '/transactions', { json: { raw: s.raw } });
    return r.id || s.hash;
  } catch (err) {
    if (err instanceof SvcError && err.status === 0) return s.hash;
    throw refused(err);
  }
}

async function status(net: Network, hash: string): Promise<TxSight> {
  const r = await svc<{ reverted?: boolean } | null>(net.id, `/transactions/${hash}/receipt`);
  if (!r) return 'missing';
  return r.reverted ? 'failed' : 'done';
}

async function readToken(net: Network, address: string): Promise<Asset> {
  const at = getAddress(address);
  const [d, s, n] = await Promise.all(['0x313ce567', '0x95d89b41', '0x06fdde03'].map((x) => call(net, at, x)));
  const str = (h: string): string => {
    const b = unhex(h);
    if (b.length < 64) return '';
    const len = Number(BigInt(`0x${hex(b.slice(32, 64)) || '0'}`));
    return new TextDecoder().decode(b.slice(64, 64 + Math.min(len, 64)));
  };
  const decimals = d.data.length >= 66 ? Number(BigInt(d.data)) : NaN;
  const symbol = str(s.data);
  if (!Number.isInteger(decimals) || decimals > 36 || !symbol) throw new Error('This contract does not look like a token.');
  return { net: net.id, address: at, symbol, name: str(n.data) || symbol, decimals, custom: true };
}

export type { Bytes };
export const family: FamilyModule = { balances, plan, send, status, readToken };

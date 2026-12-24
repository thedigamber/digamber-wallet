import { SvcError, svc } from '../../net/svc';
import type { Asset } from '../assets';
import { mustNetwork, type Network } from '../networks';
import { SendError, type RemoteTx, type SendPlan, type TxSight } from '../types';
import { c32Decode, c32Encode } from './addr';
import { be, concat, hex, utf8, type Bytes } from './bin';
import { big, mustHave, nativeKey, paid, planOf, refused, wrongKey } from './common';
import { ecPub, ecSignRecoverable, hash160, sha512_256 } from './crypt';
import type { FamilyBalances, FamilyModule, PlanOpts } from './types';

export interface StxTx {
  to: string;
  amount: bigint;
  memo: string;
  nonce: bigint;
  fee: bigint;
}

function principal(text: string): Bytes {
  const [addr, name] = text.split('.');
  const d = c32Decode(addr);
  if (!d) throw new Error('This is not a Stacks address.');
  if (!name) return concat([5, d.version], d.hash);
  const n = utf8(name);
  return concat([6, d.version], d.hash, [n.length], n);
}

function build(t: StxTx, signer: Uint8Array, nonce: bigint, fee: bigint, sig: Uint8Array): Bytes {
  const memo = utf8(t.memo);
  if (memo.length > 34) throw new SendError('FAILED', 'A Stacks memo can be up to 34 letters.');
  const m = new Uint8Array(34);
  m.set(memo);
  return concat([0], be(1, 4), [4], [0], signer, be(nonce, 8), be(fee, 8), [0], sig, [3], [2], be(0, 4), [0], principal(t.to), be(t.amount, 8), m);
}

export function stxSign(t: StxTx, secret: Uint8Array): { raw: Bytes; hash: string } {
  const signer = hash160(ecPub(secret));
  const empty = new Uint8Array(65);
  const first = sha512_256(build(t, signer, 0n, 0n, empty));
  const pre = sha512_256(concat(first, [4], be(t.fee, 8), be(t.nonce, 8)));
  const { rs, v } = ecSignRecoverable(pre, secret);
  const raw = build(t, signer, t.nonce, t.fee, concat([v], rs));
  return { raw, hash: `0x${hex(sha512_256(raw))}` };
}

export function stxAddressOf(pub: Uint8Array): string {
  return c32Encode(22, hash160(pub));
}

async function balances(net: Network, owner: string, _assets: Asset[]): Promise<FamilyBalances> {
  const r = await svc<{ stx?: { balance?: string } }>(net.id, `/extended/v1/address/${owner}/balances`);
  return { balances: new Map([[nativeKey(net), big(r.stx?.balance)]]), found: [] };
}

export interface StxData {
  to: string;
  amount: bigint;
  memo: string;
  fee: bigint;
}

async function plan(o: PlanOpts): Promise<SendPlan> {
  const [b, rate] = await Promise.all([svc<{ stx?: { balance?: string; locked?: string } }>(o.net.id, `/extended/v1/address/${o.from}/balances`), svc<number>(o.net.id, '/v2/fees/transfer').catch(() => 1)]);
  const mine = big(b.stx?.balance) - big(b.stx?.locked);
  const fee = BigInt(Math.min(200_000, Math.max(400, Math.ceil(Number(rate) * 180 * 3))));
  const amount = mustHave(o, mine, fee);
  return planOf(o, paid(fee), big(b.stx?.balance), { to: o.to, amount, memo: o.memo ?? '', fee } satisfies StxData, null, amount);
}

async function send(secret: Uint8Array, p: SendPlan): Promise<string> {
  if (stxAddressOf(ecPub(secret)) !== p.from) throw wrongKey();
  const net = mustNetwork(p.asset.net);
  const d = p.data as StxData;
  const r = await svc<{ possible_next_nonce?: number }>(net.id, `/extended/v1/address/${p.from}/nonces`);
  if (typeof r.possible_next_nonce !== 'number') throw new SendError('FAILED', 'The network did not answer. Try again in a moment.');
  const s = stxSign({ to: d.to, amount: d.amount, memo: d.memo, fee: d.fee, nonce: BigInt(r.possible_next_nonce) }, secret);
  try {
    await svc(net.id, '/v2/transactions', { bytes: s.raw, type: 'application/octet-stream' });
  } catch (err) {
    if (err instanceof SvcError && err.status === 0) return s.hash;
    throw refused(err);
  }
  return s.hash;
}

async function status(net: Network, hash: string): Promise<TxSight> {
  try {
    const r = await svc<{ tx_status?: string }>(net.id, `/extended/v1/tx/${hash}`);
    const t = String(r.tx_status ?? 'pending');
    return t === 'success' ? 'done' : t === 'pending' ? 'pending' : 'failed';
  } catch (err) {
    if (err instanceof SvcError && err.status === 404) return 'missing';
    throw err;
  }
}

async function history(net: Network, owner: string): Promise<RemoteTx[]> {
  const r = await svc<{ results?: Array<{ tx?: { tx_id: string; tx_type?: string; sender_address?: string; tx_status?: string; block_time?: number; fee_rate?: string; token_transfer?: { recipient_address?: string; amount?: string } } }> }>(net.id, `/extended/v2/addresses/${owner}/transactions?limit=25`).catch(() => null);
  const out: RemoteTx[] = [];
  for (const x of r?.results ?? []) {
    const t = x.tx;
    if (!t || t.tx_type !== 'token_transfer' || !t.token_transfer) continue;
    const sent = t.sender_address === owner;
    out.push({ hash: t.tx_id, at: (t.block_time ?? 0) * 1000, asset: nativeKey(net), symbol: net.symbol, decimals: net.decimals, amount: String(t.token_transfer.amount ?? '0'), out: sent, counterparty: (sent ? t.token_transfer.recipient_address : t.sender_address) ?? null, status: t.tx_status === 'success' ? 'done' : t.tx_status === 'pending' ? 'pending' : 'failed', fee: sent ? String(t.fee_rate ?? '0') : null });
  }
  return out;
}

export const family: FamilyModule = { balances, plan, send, status, history };

import { base58 } from '@scure/base';
import { SvcError, rpc, svc } from '../../net/svc';
import type { Asset } from '../assets';
import { mustNetwork, type Network } from '../networks';
import { SendError, type SendPlan, type TxSight } from '../types';
import { Pack, b64, concat, hex, text, unb64, utf8, type Bytes } from './bin';
import { big, keyFor, mustHave, nativeKey, paid, planOf, refused, tokensOf, wrongKey } from './common';
import { edPub, edSign, sha256 } from './crypt';
import type { FamilyBalances, FamilyModule, PlanOpts } from './types';

export type NearAction = { transfer: bigint } | { call: { method: string; args: Uint8Array; gas: bigint; deposit: bigint } };

export interface NearTx {
  signer: string;
  receiver: string;
  nonce: bigint;
  block: Uint8Array;
  actions: NearAction[];
}

const TGAS = 1_000_000_000_000n;
const STORAGE = 1_250_000_000_000_000_000_000n;
const FEE = 90_000_000_000_000_000_000n;
const TOKEN_FEE = 900_000_000_000_000_000_000n;
const BYTE = 10_000_000_000_000_000_000n;

export function nearRaw(t: NearTx, pub: Uint8Array): Bytes {
  const p = new Pack().u32(utf8(t.signer).length).raw(utf8(t.signer)).u8(0).raw(pub).u64(t.nonce).u32(utf8(t.receiver).length).raw(utf8(t.receiver)).raw(t.block).u32(t.actions.length);
  for (const a of t.actions) {
    if ('transfer' in a) p.u8(3).u128(a.transfer);
    else {
      const m = utf8(a.call.method);
      p.u8(2).u32(m.length).raw(m).u32(a.call.args.length).raw(a.call.args).u64(a.call.gas).u128(a.call.deposit);
    }
  }
  return p.done();
}

export function nearSign(t: NearTx, secret: Uint8Array): { raw: string; hash: string } {
  const body = nearRaw(t, edPub(secret));
  const digest = sha256(body);
  return { raw: b64(concat(body, [0], edSign(digest, secret))), hash: base58.encode(digest) };
}

export function nearAddressOf(pub: Uint8Array): string {
  return hex(pub);
}

interface Full {
  state?: { balance?: string; locked?: string; storage_bytes?: number } | null;
  tokens?: Array<{ contract_id: string; balance?: string }> | null;
}

interface View {
  amount?: string;
  locked?: string;
  storage_usage?: number;
}

function noAccount(err: unknown): boolean {
  return err instanceof SvcError && /UNKNOWN_ACCOUNT|does not exist|UNKNOWN_ACCESS_KEY/i.test(`${err.message} ${JSON.stringify(err.body)}`);
}

async function account(net: Network, owner: string): Promise<{ balance: bigint; locked: bigint } | null> {
  try {
    const r = await rpc<View>(net.id, 'query', { request_type: 'view_account', finality: 'optimistic', account_id: owner });
    const used = BigInt(r.storage_usage ?? 182) * BYTE;
    return { balance: big(r.amount), locked: used > big(r.locked) ? used - big(r.locked) : 0n };
  } catch (err) {
    if (noAccount(err)) return null;
    throw err;
  }
}

export async function nearView<T>(net: Network, contract: string, method: string, args: unknown): Promise<T> {
  const r = await rpc<{ result?: number[]; error?: string }>(net.id, 'query', { request_type: 'call_function', finality: 'optimistic', account_id: contract, method_name: method, args_base64: b64(utf8(JSON.stringify(args))) });
  if (!r.result) throw new SvcError(String(r.error ?? 'The network did not answer.'), 200, r);
  return JSON.parse(text(new Uint8Array(r.result))) as T;
}

async function balances(net: Network, owner: string, assets: Asset[]): Promise<FamilyBalances> {
  const [acc, full] = await Promise.all([account(net, owner), svc<Full>('near-api', `/v1/account/${owner}/full`).catch(() => null)]);
  const out: FamilyBalances = { balances: new Map([[nativeKey(net), acc?.balance ?? 0n]]), found: [] };
  const have = new Map((full?.tokens ?? []).map((t) => [t.contract_id, big(t.balance)]));
  await Promise.all(
    tokensOf(assets).map(async (t) => {
      const id = t.address as string;
      const v = have.get(id) ?? (acc ? await nearView<string>(net, id, 'ft_balance_of', { account_id: owner }).then(big).catch(() => null) : 0n);
      if (v !== null) out.balances.set(keyFor(net, id), v);
    }),
  );
  have.forEach((amount, address) => {
    if (amount > 0n) out.found.push({ address, amount });
  });
  return out;
}

export interface NearData {
  receiver: string;
  actions: NearAction[];
}

function callArgs(v: unknown): Bytes {
  return utf8(JSON.stringify(v));
}

async function plan(o: PlanOpts): Promise<SendPlan> {
  const acc = await account(o.net, o.from);
  if (!acc) throw new SendError('TOO_MUCH', `You have no ${o.net.symbol} to send yet.`);
  if (!o.asset.address) {
    const amount = mustHave(o, acc.balance - acc.locked, FEE);
    if (!/^[0-9a-f]{64}$/.test(o.to) && !/^0x[0-9a-f]{40}$/.test(o.to) && !(await account(o.net, o.to))) throw new SendError('BAD_ADDRESS', 'No NEAR account has this name.');
    return planOf(o, paid(FEE), acc.balance, { receiver: o.to, actions: [{ transfer: amount }] } satisfies NearData, null, amount);
  }
  const id = o.asset.address;
  const known = await nearView<{ total?: string } | null>(o.net, id, 'storage_balance_of', { account_id: o.to }).catch(() => ({ total: '1' }));
  const actions: NearAction[] = [];
  if (!known) actions.push({ call: { method: 'storage_deposit', args: callArgs({ account_id: o.to, registration_only: true }), gas: 30n * TGAS, deposit: STORAGE } });
  actions.push({ call: { method: 'ft_transfer', args: callArgs({ receiver_id: o.to, amount: o.amount.toString(), ...(o.memo ? { memo: o.memo } : {}) }), gas: 30n * TGAS, deposit: 1n } });
  const extra = known ? 0n : STORAGE;
  if (TOKEN_FEE + extra > acc.balance - acc.locked) throw new SendError('NO_GAS', `You need a little ${o.net.symbol} on ${o.net.name} to pay the network fee.`);
  return planOf(o, paid(TOKEN_FEE + extra), acc.balance, { receiver: id, actions } satisfies NearData);
}

export async function nearDeliver(net: Network, secret: Uint8Array, from: string, d: NearData): Promise<string> {
  const pub = edPub(secret);
  if (nearAddressOf(pub) !== from) throw wrongKey();
  let key: { nonce?: number; block_hash?: string };
  try {
    key = await rpc(net.id, 'query', { request_type: 'view_access_key', finality: 'final', account_id: from, public_key: `ed25519:${base58.encode(pub)}` });
  } catch (err) {
    if (noAccount(err)) throw new SendError('TOO_MUCH', `You have no ${net.symbol} to send yet.`);
    throw err;
  }
  if (typeof key.nonce !== 'number' || !key.block_hash) throw new SendError('FAILED', 'The network did not answer. Try again in a moment.');
  const s = nearSign({ signer: from, receiver: d.receiver, nonce: BigInt(key.nonce) + 1n, block: base58.decode(key.block_hash), actions: d.actions }, secret);
  try {
    await rpc(net.id, 'send_tx', { signed_tx_base64: s.raw, wait_until: 'NONE' });
  } catch (err) {
    if (err instanceof SvcError && err.status === 0) return s.hash;
    throw refused(err);
  }
  return s.hash;
}

async function send(secret: Uint8Array, p: SendPlan): Promise<string> {
  return nearDeliver(mustNetwork(p.asset.net), secret, p.from, p.data as NearData);
}

async function status(net: Network, hash: string, owner: string): Promise<TxSight> {
  try {
    const r = await rpc<{ status?: { SuccessValue?: unknown; Failure?: unknown } | string; final_execution_status?: string; receipts_outcome?: Array<{ outcome?: { status?: { Failure?: unknown } } }> }>(net.id, 'tx', { tx_hash: hash, sender_account_id: owner, wait_until: 'EXECUTED_OPTIMISTIC' });
    if (r.status && typeof r.status === 'object') {
      if (r.status.Failure || r.receipts_outcome?.some((x) => x.outcome?.status && typeof x.outcome.status === 'object' && 'Failure' in x.outcome.status)) return 'failed';
      return 'done';
    }
    return 'pending';
  } catch (err) {
    if (err instanceof SvcError && err.status === 200) return 'missing';
    throw err;
  }
}

async function readToken(net: Network, address: string): Promise<Asset> {
  const m = await nearView<{ symbol?: string; name?: string; decimals?: number }>(net, address, 'ft_metadata', {});
  if (typeof m.decimals !== 'number' || !m.symbol) throw new Error('This contract does not look like a token.');
  return { net: net.id, address, symbol: m.symbol, name: m.name || m.symbol, decimals: m.decimals, custom: true };
}

export function nearValid(textIn: string): string | null {
  const t = textIn.trim();
  if (/^[0-9a-f]{64}$/.test(t) || /^0x[0-9a-f]{40}$/.test(t)) return t;
  return t.length >= 2 && t.length <= 64 && /^(([a-z\d]+[-_])*[a-z\d]+\.)*([a-z\d]+[-_])*[a-z\d]+$/.test(t) && /\.(near|tg|sweat|kaiching|aurora|user\.hot\.tg)$/.test(t) ? t : null;
}

export { unb64 };
export const family: FamilyModule = { balances, plan, send, status, readToken };

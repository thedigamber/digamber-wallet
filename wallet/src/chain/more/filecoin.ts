import { base32nopad } from '@scure/base';
import { SvcError, rpc, svc } from '../../net/svc';
import { mustNetwork, type Network } from '../networks';
import { SendError, type RemoteTx, type SendPlan, type TxSight } from '../types';
import { filDecode, filEncode } from './addr';
import { b64, concat, minimalBe, type Bytes } from './bin';
import { CborRaw, cbor } from './cbor';
import { big, mustHave, nativeKey, paid, planOf, refused, wrongKey } from './common';
import { blake, ecPub, ecSignRecoverable } from './crypt';
import type { FamilyBalances, FamilyModule, PlanOpts } from './types';

export interface FilTx {
  from: string;
  to: string;
  nonce: number;
  value: bigint;
  gasLimit: number;
  feeCap: bigint;
  premium: bigint;
}

function amount(v: bigint): Bytes {
  return v === 0n ? new Uint8Array(0) : concat([0], minimalBe(v));
}

function address(text: string): Bytes {
  const b = filDecode(text);
  if (!b) throw new Error('This is not a Filecoin address.');
  return b;
}

const CID = [0x01, 0x71, 0xa0, 0xe4, 0x02, 0x20];

function cid(bytes: Uint8Array): Bytes {
  return concat(CID, blake(bytes, 32));
}

export function filRaw(t: FilTx): Bytes {
  return cbor([0, address(t.to), address(t.from), t.nonce, amount(t.value), t.gasLimit, amount(t.feeCap), amount(t.premium), filMethod(t.to), new Uint8Array(0)]);
}

export function filMethod(to: string): number {
  const b = address(to);
  return b[0] === 4 ? 3844450837 : 0;
}

export function filSign(t: FilTx, secret: Uint8Array): { json: Record<string, unknown>; hash: string } {
  const { rs, v } = ecSignRecoverable(blake(cid(filRaw(t)), 32), secret);
  const sig = concat(rs, [v]);
  const signed = cbor([new CborRaw(filRaw(t)), concat([1], sig)]);
  return {
    json: {
      Message: { Version: 0, To: t.to, From: t.from, Nonce: t.nonce, Value: t.value.toString(), GasLimit: t.gasLimit, GasFeeCap: t.feeCap.toString(), GasPremium: t.premium.toString(), Method: filMethod(t.to), Params: '' },
      Signature: { Type: 1, Data: b64(sig) },
    },
    hash: `b${base32nopad.encode(cid(signed)).toLowerCase()}`,
  };
}

export function filAddressOf(pubFull: Uint8Array): string {
  return filEncode(1, blake(pubFull, 20));
}

const PATH = '/rpc/v1';

function call<T>(net: Network, method: string, params: unknown[]): Promise<T> {
  return rpc<T>(net.id, `Filecoin.${method}`, params, PATH);
}

async function balanceOf(net: Network, owner: string): Promise<bigint> {
  return big(await call<string>(net, 'WalletBalance', [owner]));
}

async function balances(net: Network, owner: string): Promise<FamilyBalances> {
  return { balances: new Map([[nativeKey(net), await balanceOf(net, owner)]]), found: [] };
}

export interface FilData {
  to: string;
  value: bigint;
  gasLimit: number;
  feeCap: bigint;
  premium: bigint;
}

export function filTarget(to: string): string {
  if (!/^0x/i.test(to)) return to;
  const b = address(to);
  const payload = b.slice(2);
  const check = blake(b, 4);
  return `f410f${base32nopad.encode(concat(payload, check)).toLowerCase()}`;
}

async function plan(o: PlanOpts): Promise<SendPlan> {
  const mine = await balanceOf(o.net, o.from);
  const to = filTarget(o.to);
  const probe = { Version: 0, To: to, From: o.from, Nonce: 0, Value: (o.max || o.amount > mine ? 1n : o.amount).toString(), GasLimit: 0, GasFeeCap: '0', GasPremium: '0', Method: filMethod(to), Params: '' };
  let gasLimit = 2_200_000;
  let feeCap = 2_000_000_000n;
  let premium = 150_000n;
  try {
    const g = await call<{ GasLimit?: number; GasFeeCap?: string; GasPremium?: string }>(o.net, 'GasEstimateMessageGas', [probe, { MaxFee: '0' }, null]);
    if (g.GasLimit && g.GasFeeCap) {
      gasLimit = Math.ceil(g.GasLimit * 1.1);
      feeCap = big(g.GasFeeCap);
      premium = big(g.GasPremium);
    }
  } catch (err) {
    if (mine === 0n) throw new SendError('TOO_MUCH', `You have no ${o.net.symbol} to send yet.`);
    if (err instanceof SvcError && err.status === 0) throw err;
  }
  const max = BigInt(gasLimit) * feeCap;
  const value = mustHave(o, mine, max);
  return planOf(o, paid(max / 2n, max), mine, { to, value, gasLimit, feeCap, premium } satisfies FilData, null, value);
}

async function send(secret: Uint8Array, p: SendPlan): Promise<string> {
  if (filAddressOf(ecPub(secret, false)) !== p.from) throw wrongKey();
  const net = mustNetwork(p.asset.net);
  const nonce = Number(await call<number>(net, 'MpoolGetNonce', [p.from]));
  const d = p.data as FilData;
  const s = filSign({ from: p.from, to: d.to, nonce, value: d.value, gasLimit: d.gasLimit, feeCap: d.feeCap, premium: d.premium }, secret);
  try {
    const r = await call<{ '/'?: string }>(net, 'MpoolPush', [s.json]);
    return r?.['/'] || s.hash;
  } catch (err) {
    if (err instanceof SvcError && err.status === 0) return s.hash;
    throw refused(err);
  }
}

async function status(net: Network, hash: string): Promise<TxSight> {
  const r = await call<{ Receipt?: { ExitCode?: number } } | null>(net, 'StateSearchMsg', [null, { '/': hash }, 2000, true]).catch(() => null);
  if (!r?.Receipt) return 'missing';
  return r.Receipt.ExitCode === 0 ? 'done' : 'failed';
}

async function history(net: Network, owner: string): Promise<RemoteTx[]> {
  const r = await svc<{ messages?: Array<{ cid: string; from: string; to: string; value?: string; timestamp?: number; method?: string; receipt?: { exitCode?: number } }> }>('filfox', `/api/v1/address/${owner}/messages?pageSize=25&page=0`).catch(() => null);
  return (r?.messages ?? [])
    .filter((m) => big(m.value) > 0n)
    .map((m) => ({ hash: m.cid, at: (m.timestamp ?? 0) * 1000, asset: nativeKey(net), symbol: net.symbol, decimals: net.decimals, amount: String(m.value), out: m.from === owner, counterparty: m.from === owner ? m.to : m.from, status: m.receipt ? (m.receipt.exitCode === 0 ? 'done' : 'failed') : 'pending' }) satisfies RemoteTx);
}

export const family: FamilyModule = { balances, plan, send, status, history };

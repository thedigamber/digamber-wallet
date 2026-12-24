import { SvcError, svc } from '../../net/svc';
import type { Asset } from '../assets';
import { mustNetwork, type Network } from '../networks';
import { SendError, type RemoteTx, type SendPlan, type TxSight } from '../types';
import { bech, unbech } from './addr';
import { b64, hex, minimalBe, utf8, type Bytes } from './bin';
import { big, keyFor, missing, mustHave, nativeKey, paid, planOf, refused, tokensOf, wrongKey } from './common';
import { blake, edPub, edSign } from './crypt';
import { Proto } from './bin';
import type { FamilyBalances, FamilyModule, PlanOpts } from './types';

export interface MvxTx {
  nonce: number;
  value: bigint;
  receiver: string;
  sender: string;
  gasLimit: number;
  gasPrice: number;
  data: string;
}

const PRICE = 1_000_000_000;
const BASE = 50_000;
const PER_BYTE = 1_500;
const TOKEN_GAS = 300_000;
const GUARD_GAS = 50_000;

function plainJson(t: MvxTx): Record<string, unknown> {
  return {
    nonce: t.nonce,
    value: t.value.toString(),
    receiver: t.receiver,
    sender: t.sender,
    gasPrice: t.gasPrice,
    gasLimit: t.gasLimit,
    ...(t.data ? { data: b64(utf8(t.data)) } : {}),
    chainID: '1',
    version: 2,
  };
}

export function mvxSign(t: MvxTx, secret: Uint8Array): { json: Record<string, unknown>; hash: string } {
  const body = plainJson(t);
  const sig = edSign(utf8(JSON.stringify(body)), secret);
  const p = new Proto()
    .int(1, t.nonce)
    .bytes(2, valueBytes(t.value))
    .bytes(3, mvxKey(t.receiver))
    .bytes(5, mvxKey(t.sender))
    .int(7, t.gasPrice)
    .int(8, t.gasLimit)
    .bytes(9, utf8(t.data))
    .str(10, '1')
    .int(11, 2)
    .bytes(12, sig)
    .done();
  return { json: { ...body, signature: hex(sig) }, hash: hex(blake(p, 32)) };
}

function valueBytes(v: bigint): Bytes {
  if (v === 0n) return new Uint8Array([0, 0]);
  const m = minimalBe(v);
  const out = new Uint8Array(m.length + 1);
  out.set(m, 1);
  return out;
}

export function mvxKey(address: string): Bytes {
  const b = unbech('erd', address, [32]);
  if (!b) throw new Error('This is not a MultiversX address.');
  return b;
}

export function mvxAddressOf(pub: Uint8Array): string {
  return bech('erd', pub);
}

interface Acc {
  balance?: string;
  nonce?: number;
  isGuarded?: boolean;
}

async function account(net: Network, owner: string): Promise<Acc> {
  try {
    return await svc<Acc>(net.id, `/accounts/${owner}`);
  } catch (err) {
    if (missing(err)) return {};
    throw err;
  }
}

async function balances(net: Network, owner: string, assets: Asset[]): Promise<FamilyBalances> {
  const [a, tokens] = await Promise.all([account(net, owner), svc<Array<{ identifier: string; balance?: string; decimals?: number; ticker?: string; name?: string }>>(net.id, `/accounts/${owner}/tokens?size=200`).catch(() => null)]);
  const out: FamilyBalances = { balances: new Map([[nativeKey(net), big(a.balance)]]), found: [] };
  const have = new Map((tokens ?? []).map((t) => [t.identifier, t]));
  for (const t of tokensOf(assets)) if (tokens) out.balances.set(keyFor(net, t.address as string), big(have.get(t.address as string)?.balance));
  have.forEach((t, address) => {
    if (big(t.balance) > 0n) out.found.push({ address, amount: big(t.balance), decimals: t.decimals, symbol: t.ticker, name: t.name });
  });
  return out;
}

function costOf(gasLimit: number, dataLength: number): bigint {
  const move = BASE + PER_BYTE * dataLength;
  return BigInt(move) * BigInt(PRICE) + (BigInt(Math.max(0, gasLimit - move)) * BigInt(PRICE)) / 100n;
}

export interface MvxData {
  value: bigint;
  receiver: string;
  data: string;
  gasLimit: number;
}

async function plan(o: PlanOpts): Promise<SendPlan> {
  const a = await account(o.net, o.from);
  if (a.isGuarded) throw new SendError('FAILED', 'This account is guarded, so it cannot send from here.');
  const mine = big(a.balance);
  if (!o.asset.address) {
    const data = o.memo ?? '';
    const gasLimit = BASE + PER_BYTE * utf8(data).length;
    const fee = costOf(gasLimit, utf8(data).length);
    const amount = mustHave(o, mine, fee);
    return planOf(o, paid(fee), mine, { value: amount, receiver: o.to, data, gasLimit } satisfies MvxData, null, amount);
  }
  const even = (h: string) => (h.length % 2 ? `0${h}` : h);
  const data = `ESDTTransfer@${hex(utf8(o.asset.address))}@${even(o.amount.toString(16))}`;
  const gasLimit = BASE + PER_BYTE * data.length + TOKEN_GAS + GUARD_GAS;
  return planOf(o, paid(costOf(gasLimit, data.length)), mine, { value: 0n, receiver: o.to, data, gasLimit } satisfies MvxData);
}

async function send(secret: Uint8Array, p: SendPlan): Promise<string> {
  if (mvxAddressOf(edPub(secret)) !== p.from) throw wrongKey();
  const net = mustNetwork(p.asset.net);
  const a = await account(net, p.from);
  const d = p.data as MvxData;
  const s = mvxSign({ nonce: Number(a.nonce ?? 0), value: d.value, receiver: d.receiver, sender: p.from, gasLimit: d.gasLimit, gasPrice: PRICE, data: d.data }, secret);
  try {
    const r = await svc<{ txHash?: string }>(net.id, '/transactions', { json: s.json });
    return r.txHash || s.hash;
  } catch (err) {
    if (err instanceof SvcError && err.status === 0) return s.hash;
    throw refused(err);
  }
}

async function status(net: Network, hash: string): Promise<TxSight> {
  try {
    const r = await svc<{ status?: string }>(net.id, `/transactions/${hash}?fields=status`);
    return r.status === 'success' ? 'done' : r.status === 'fail' || r.status === 'invalid' ? 'failed' : 'pending';
  } catch (err) {
    if (missing(err)) return 'missing';
    throw err;
  }
}

async function history(net: Network, owner: string): Promise<RemoteTx[]> {
  const r = await svc<Array<{ txHash: string; sender: string; receiver: string; value?: string; status?: string; timestamp?: number; function?: string; action?: { arguments?: { transfers?: Array<{ token?: string; value?: string; ticker?: string; decimals?: number }> } } }>>(net.id, `/accounts/${owner}/transfers?size=25`).catch(() => []);
  return r.map((t) => {
    const x = t.action?.arguments?.transfers?.[0];
    const token = x?.token ?? null;
    return {
      hash: t.txHash,
      at: (t.timestamp ?? 0) * 1000,
      asset: token ? keyFor(net, token) : nativeKey(net),
      symbol: token ? String(x?.ticker ?? '') : net.symbol,
      decimals: token ? Number(x?.decimals ?? 18) : net.decimals,
      amount: token ? String(x?.value ?? '0') : String(t.value ?? '0'),
      out: t.sender === owner,
      counterparty: t.sender === owner ? t.receiver : t.sender,
      status: t.status === 'success' ? 'done' : t.status === 'pending' ? 'pending' : 'failed',
    } satisfies RemoteTx;
  });
}

async function readToken(net: Network, address: string): Promise<Asset> {
  const r = await svc<{ ticker?: string; name?: string; decimals?: number }>(net.id, `/tokens/${encodeURIComponent(address)}`);
  if (typeof r.decimals !== 'number') throw new Error('No token has this identifier on MultiversX.');
  return { net: net.id, address, symbol: r.ticker || address.split('-')[0], name: r.name || address, decimals: r.decimals, custom: true };
}

export const family: FamilyModule = { balances, plan, send, status, history, readToken };

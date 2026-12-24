import { SvcError, svc } from '../../net/svc';
import type { Asset } from '../assets';
import { mustNetwork, type Network } from '../networks';
import { SendError, type RemoteTx, type SendPlan, type TxSight } from '../types';
import { Pack, concat, hex, unhex, utf8, type Bytes } from './bin';
import { big, keyFor, missing, mustHave, nativeKey, paid, planOf, refused, tokensOf, wrongKey } from './common';
import { edPub, edSign, sha3_256 } from './crypt';
import { typeTag } from './sui-tx';
import type { FamilyBalances, FamilyModule, PlanOpts } from './types';

export interface AptosCall {
  fn: string;
  types: string[];
  args: Array<{ address: string } | { u64: bigint }>;
}

export interface AptosTx {
  sender: string;
  sequence: bigint;
  call: AptosCall;
  maxGas: bigint;
  gasPrice: bigint;
  expires: number;
  chain: number;
}

const COIN = '0x1::aptos_coin::AptosCoin';

export function aptosAddr(text: string): Bytes {
  const t = text.replace(/^0x/i, '');
  if (!/^[0-9a-fA-F]{1,64}$/.test(t)) throw new Error('Bad address');
  return unhex(t.padStart(64, '0'));
}

export function aptosNorm(text: string): string {
  return `0x${hex(aptosAddr(text))}`;
}

export function aptosAddressOf(pub: Uint8Array): string {
  return `0x${hex(sha3_256(concat(pub, [0])))}`;
}

export function aptosRaw(t: AptosTx): Bytes {
  const [mod, name, fn] = t.call.fn.split('::');
  const p = new Pack().raw(aptosAddr(t.sender)).u64(t.sequence).u8(2).raw(aptosAddr(mod)).str(name).str(fn).uleb(t.call.types.length);
  for (const x of t.call.types) p.raw(typeTag(x));
  p.uleb(t.call.args.length);
  for (const a of t.call.args) p.blob('address' in a ? aptosAddr(a.address) : new Pack().u64(a.u64).done());
  return p.u64(t.maxGas).u64(t.gasPrice).u64(t.expires).u8(t.chain).done();
}

export function aptosSign(t: AptosTx, secret: Uint8Array): { json: Record<string, unknown>; hash: string; signature: Bytes } {
  const raw = aptosRaw(t);
  const pub = edPub(secret);
  const signature = edSign(concat(sha3_256(utf8('APTOS::RawTransaction')), raw), secret);
  const signed = concat(raw, [0], [32], pub, [64], signature);
  const hash = `0x${hex(sha3_256(concat(sha3_256(utf8('APTOS::Transaction')), [0], signed)))}`;
  return { signature, hash, json: { ...unsigned(t), signature: { type: 'ed25519_signature', public_key: `0x${hex(pub)}`, signature: `0x${hex(signature)}` } } };
}

function unsigned(t: AptosTx): Record<string, unknown> {
  return {
    sender: t.sender,
    sequence_number: t.sequence.toString(),
    max_gas_amount: t.maxGas.toString(),
    gas_unit_price: t.gasPrice.toString(),
    expiration_timestamp_secs: String(t.expires),
    payload: { type: 'entry_function_payload', function: t.call.fn, type_arguments: t.call.types, arguments: t.call.args.map((a) => ('address' in a ? a.address : a.u64.toString())) },
  };
}

function chainOf(net: Network): number {
  return net.id === 'move' ? 126 : 1;
}

async function balanceOf(net: Network, owner: string, asset: string): Promise<bigint> {
  try {
    return big(await svc<number | string>(net.id, `/v1/accounts/${owner}/balance/${asset}`));
  } catch (err) {
    if (missing(err)) return 0n;
    throw err;
  }
}

async function sequence(net: Network, owner: string): Promise<bigint> {
  try {
    const r = await svc<{ sequence_number?: string }>(net.id, `/v1/accounts/${owner}`);
    return big(r.sequence_number);
  } catch (err) {
    if (missing(err)) return 0n;
    throw err;
  }
}

async function balances(net: Network, owner: string, assets: Asset[]): Promise<FamilyBalances> {
  const out: FamilyBalances = { balances: new Map(), found: [] };
  const list: Array<[string, string]> = [[nativeKey(net), COIN], ...tokensOf(assets).map((t): [string, string] => [keyFor(net, t.address as string), t.address as string])];
  await Promise.all(list.map(async ([key, id]) => out.balances.set(key, await balanceOf(net, owner, id))));
  return out;
}

export interface AptosData {
  call: AptosCall;
  maxGas: bigint;
  gasPrice: bigint;
}

async function price(net: Network): Promise<bigint> {
  const r = await svc<{ gas_estimate?: number }>(net.id, '/v1/estimate_gas_price');
  const p = big(r.gas_estimate);
  return p < 100n ? 100n : p > 10_000n ? 10_000n : p;
}

async function gasUsed(net: Network, from: string, call: AptosCall, gasPrice: bigint): Promise<bigint | null> {
  try {
    const seq = await sequence(net, from);
    const body = { ...unsigned({ sender: from, sequence: seq, call, maxGas: 20_000n, gasPrice, expires: Math.floor(Date.now() / 1000) + 60, chain: chainOf(net) }), signature: { type: 'no_account_signature' } };
    const r = await svc<Array<{ gas_used?: string; success?: boolean }>>(net.id, '/v1/transactions/simulate?estimate_max_gas_amount=true', { json: body });
    return r[0]?.success ? big(r[0].gas_used) : null;
  } catch {
    return null;
  }
}

async function plan(o: PlanOpts): Promise<SendPlan> {
  const [mine, gasPrice] = await Promise.all([balanceOf(o.net, o.from, COIN), price(o.net)]);
  const token = o.asset.address;
  const make = (amount: bigint): AptosCall =>
    !token
      ? { fn: '0x1::aptos_account::transfer', types: [], args: [{ address: o.to }, { u64: amount }] }
      : token.includes('::')
        ? { fn: '0x1::aptos_account::transfer_coins', types: [token], args: [{ address: o.to }, { u64: amount }] }
        : { fn: '0x1::primary_fungible_store::transfer', types: ['0x1::fungible_asset::Metadata'], args: [{ address: token }, { address: o.to }, { u64: amount }] };
  const probe = o.max || o.amount <= 0n ? 1n : o.amount;
  const used = (await gasUsed(o.net, o.from, make(probe), gasPrice)) ?? 1200n;
  const maxGas = (used * 15n) / 10n + 20n;
  const fee = paid(used * gasPrice, maxGas * gasPrice);
  let amount = o.amount;
  if (!token) amount = mustHave(o, mine, fee.max);
  else if ((await balanceOf(o.net, o.from, token)) < amount) throw new SendError('TOO_MUCH', `You have less ${o.asset.symbol} than this amount.`);
  return planOf(o, fee, mine, { call: make(amount), maxGas, gasPrice } satisfies AptosData, null, amount);
}

export async function aptosDeliver(net: Network, secret: Uint8Array, from: string, d: AptosData): Promise<string> {
  if (aptosAddressOf(edPub(secret)) !== aptosNorm(from)) throw wrongKey();
  const seq = await sequence(net, from);
  const s = aptosSign({ sender: aptosNorm(from), sequence: seq, call: d.call, maxGas: d.maxGas, gasPrice: d.gasPrice, expires: Math.floor(Date.now() / 1000) + 120, chain: chainOf(net) }, secret);
  try {
    await svc(net.id, '/v1/transactions', { json: s.json });
  } catch (err) {
    if (err instanceof SvcError && err.status === 0) return s.hash;
    throw refused(err);
  }
  return s.hash;
}

async function send(secret: Uint8Array, p: SendPlan): Promise<string> {
  return aptosDeliver(mustNetwork(p.asset.net), secret, p.from, p.data as AptosData);
}

async function status(net: Network, hash: string): Promise<TxSight> {
  try {
    const r = await svc<{ type?: string; success?: boolean }>(net.id, `/v1/transactions/by_hash/${hash}`);
    if (r.type === 'pending_transaction') return 'pending';
    return r.success ? 'done' : 'failed';
  } catch (err) {
    if (missing(err)) return 'missing';
    throw err;
  }
}

async function history(net: Network, owner: string): Promise<RemoteTx[]> {
  const list = await svc<Array<{ hash: string; timestamp?: string; success?: boolean; gas_used?: string; gas_unit_price?: string; payload?: { function?: string; type_arguments?: string[]; arguments?: unknown[] } }>>(net.id, `/v1/accounts/${owner}/transactions?limit=25`).catch(() => []);
  const out: RemoteTx[] = [];
  for (const t of list) {
    const p = t.payload;
    const a = p?.arguments ?? [];
    if (!p?.function || !/^0x1::(aptos_account::transfer|coin::transfer|aptos_account::transfer_coins)$/.test(p.function)) continue;
    const type = p.type_arguments?.[0];
    if (type && type !== COIN) continue;
    out.push({ hash: t.hash, at: Number(big(t.timestamp) / 1000n), asset: nativeKey(net), symbol: net.symbol, decimals: net.decimals, amount: String(a[1] ?? '0'), out: true, counterparty: String(a[0] ?? ''), status: t.success ? 'done' : 'failed', fee: (big(t.gas_used) * big(t.gas_unit_price)).toString() });
  }
  return out;
}

async function readToken(net: Network, address: string): Promise<Asset> {
  if (address.includes('::')) {
    const [at] = address.split('::');
    const r = await svc<{ data?: { name?: string; symbol?: string; decimals?: number } }>(net.id, `/v1/accounts/${at}/resource/${encodeURIComponent(`0x1::coin::CoinInfo<${address}>`)}`);
    const d = r.data;
    if (!d || typeof d.decimals !== 'number') throw new Error(`No coin was found with this type on ${net.name}.`);
    return { net: net.id, address, symbol: d.symbol || 'COIN', name: d.name || d.symbol || 'Coin', decimals: d.decimals, custom: true };
  }
  const at = aptosNorm(address);
  const r = await svc<{ data?: { name?: string; symbol?: string; decimals?: number } }>(net.id, `/v1/accounts/${at}/resource/${encodeURIComponent('0x1::fungible_asset::Metadata')}`);
  const d = r.data;
  if (!d || typeof d.decimals !== 'number') throw new Error(`No coin was found at this address on ${net.name}.`);
  return { net: net.id, address: at, symbol: d.symbol || 'COIN', name: d.name || d.symbol || 'Coin', decimals: d.decimals, custom: true };
}

export const family: FamilyModule = { balances, plan, send, status, history, readToken };

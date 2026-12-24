import { SvcError, svc } from '../../net/svc';
import type { Asset } from '../assets';
import { mustNetwork, type CosmosNetwork, type Network } from '../networks';
import { SendError, type SendPlan, type TxSight } from '../types';
import { unbech } from './addr';
import { big, keyFor, missing, nativeKey, paid, planOf, refused, tokensOf, wrongKey } from './common';
import { bechBytes, cosmosAddress, cosmosSign, cosmosUnsigned, msgSend, thorSend, type Coin, type CosmosAny } from './cosmos-tx';
import { ecPub } from './crypt';
import type { FamilyBalances, FamilyModule, PlanOpts } from './types';

export interface CosmosAccount {
  exists: boolean;
  number: bigint;
  sequence: bigint;
  pub: Uint8Array | null;
}

export interface CosmosData {
  messages: CosmosAny[];
  memo: string;
  fee: Coin[];
  gas: bigint;
}

const PUBS = { plain: '/cosmos.crypto.secp256k1.PubKey', inj: '/injective.crypto.v1beta1.ethsecp256k1.PubKey', evm: '/cosmos.evm.crypto.v1.ethsecp256k1.PubKey', ethermint: '/ethermint.crypto.v1.ethsecp256k1.PubKey', init: '/initia.crypto.v1beta1.ethsecp256k1.PubKey' } as const;

export function cosmosNet(net: Network): CosmosNetwork {
  if (net.family !== 'cosmos') throw new Error('Not a Cosmos network');
  return net;
}

function pubType(n: CosmosNetwork): string {
  return PUBS[n.keyKind ?? 'plain'];
}

function isEvmKey(n: CosmosNetwork): boolean {
  return Boolean(n.keyKind);
}

function dig(v: unknown, depth = 0): Record<string, unknown> | null {
  if (!v || typeof v !== 'object' || depth > 5) return null;
  const o = v as Record<string, unknown>;
  if ('account_number' in o) return o;
  for (const k of ['base_account', 'base_vesting_account', 'BaseAccount', 'account', 'value']) {
    const r = dig(o[k], depth + 1);
    if (r) return r;
  }
  return null;
}

export async function cosmosAccount(n: CosmosNetwork, address: string): Promise<CosmosAccount> {
  try {
    const r = await svc<unknown>(n.id, `/cosmos/auth/v1beta1/accounts/${address}`);
    const a = dig(r);
    if (!a) throw new SvcError('The network did not answer.', 0);
    return { exists: true, number: big(a.account_number), sequence: big(a.sequence), pub: null };
  } catch (err) {
    if (missing(err) || (err instanceof SvcError && err.status >= 400 && err.status < 500 && /not found/i.test(JSON.stringify(err.body)))) return { exists: false, number: 0n, sequence: 0n, pub: null };
    throw err;
  }
}

export async function cosmosCoins(n: CosmosNetwork, owner: string): Promise<Map<string, bigint>> {
  const r = await svc<{ balances?: Coin[] }>(n.id, `/cosmos/bank/v1beta1/balances/${owner}?pagination.limit=300`);
  if (!Array.isArray(r.balances)) throw new SvcError('The network did not answer.', 0);
  return new Map(r.balances.map((c) => [c.denom, big(c.amount)]));
}

async function balances(net: Network, owner: string, assets: Asset[]): Promise<FamilyBalances> {
  const n = cosmosNet(net);
  const coins = await cosmosCoins(n, owner);
  const out: FamilyBalances = { balances: new Map([[nativeKey(net), coins.get(n.denom) ?? 0n]]), found: [] };
  for (const t of tokensOf(assets)) out.balances.set(keyFor(net, t.address as string), coins.get(t.address as string) ?? 0n);
  coins.forEach((amount, denom) => {
    if (denom !== n.denom && amount > 0n) out.found.push({ address: denom, amount });
  });
  return out;
}

export function gasCoins(n: CosmosNetwork, gas: bigint): Coin[] {
  if (n.flatFee) return [];
  const amount = BigInt(Math.ceil(Number(gas) * n.gasPrice));
  return [{ denom: n.denom, amount: (amount < 1n ? 1n : amount).toString() }];
}

export function feeUnits(n: CosmosNetwork, fee: Coin[]): bigint {
  return n.flatFee ? BigInt(n.flatFee) : fee.filter((c) => c.denom === n.denom).reduce((s, c) => s + BigInt(c.amount), 0n);
}

function build(n: CosmosNetwork, acc: CosmosAccount, d: CosmosData) {
  return { chainId: n.chain, account: acc.number, sequence: acc.sequence, messages: d.messages, memo: d.memo, fee: d.fee, gas: d.gas, pubType: pubType(n), evmKey: isEvmKey(n) };
}

export async function cosmosGas(n: CosmosNetwork, owner: string, messages: CosmosAny[], memo: string, fallback: bigint): Promise<bigint> {
  try {
    const acc = await cosmosAccount(n, owner);
    const tx = cosmosUnsigned(build(n, acc, { messages, memo, fee: [], gas: 0n }), new Uint8Array(33).fill(2, 0, 1));
    const r = await svc<{ gas_info?: { gas_used?: string } }>(n.id, '/cosmos/tx/v1beta1/simulate', { json: { tx_bytes: tx } });
    const used = big(r.gas_info?.gas_used);
    return used > 0n ? (used * 145n) / 100n + 10_000n : fallback;
  } catch {
    return fallback;
  }
}

async function plan(o: PlanOpts): Promise<SendPlan> {
  const n = cosmosNet(o.net);
  const coins = await cosmosCoins(n, o.from);
  const mine = coins.get(n.denom) ?? 0n;
  const memo = o.note ?? o.memo ?? '';
  if (new TextEncoder().encode(memo).length > 256) throw new SendError('FAILED', 'This memo is too long.');
  const denom = o.asset.address ?? n.denom;
  const make = (amount: bigint): CosmosAny =>
    n.flatFee
      ? thorSend(bechBytes(n.prefix, o.from), bechBytes(n.prefix, o.to), [{ denom, amount: amount.toString() }])
      : msgSend(o.from, o.to, [{ denom, amount: amount.toString() }]);
  const probe = o.max || o.amount <= 0n ? 1n : o.amount;
  const gas = n.flatFee ? 50_000_000n : await cosmosGas(n, o.from, [make(probe)], memo, 200_000n);
  const fee = gasCoins(n, gas);
  const cost = feeUnits(n, fee);
  let amount = o.amount;
  if (!o.asset.address) {
    if (o.max) {
      amount = mine - cost;
      if (amount <= 0n) throw new SendError('TOO_MUCH', `Your ${n.symbol} is not enough to cover the network fee.`);
    } else if (amount > mine) throw new SendError('TOO_MUCH', `You have less ${n.symbol} than this amount.`);
    else if (amount + cost > mine) throw new SendError('TOO_MUCH', `This amount and the network fee add up to more ${n.symbol} than you have.`);
  }
  return planOf(o, paid(cost), mine, { messages: [make(amount)], memo, fee, gas } satisfies CosmosData, null, amount);
}

export async function cosmosDeliver(n: CosmosNetwork, secret: Uint8Array, from: string, d: CosmosData): Promise<string> {
  if (cosmosAddress(n.prefix, ecPub(secret), ecPub(secret, false), isEvmKey(n)) !== from) throw wrongKey();
  const acc = await cosmosAccount(n, from);
  if (!acc.exists) throw new SendError('TOO_MUCH', `You have no ${n.symbol} to pay the network fee.`);
  const signed = cosmosSign(build(n, acc, d), secret);
  let r: { tx_response?: { code?: number; raw_log?: string; txhash?: string } };
  try {
    r = await svc(n.id, '/cosmos/tx/v1beta1/txs', { json: { tx_bytes: signed.raw, mode: 'BROADCAST_MODE_SYNC' } });
  } catch (err) {
    if (err instanceof SvcError && err.status === 0) return signed.hash;
    throw refused(err);
  }
  const t = r.tx_response;
  if (t?.code && t.code !== 19) {
    if (/insufficient fee|fee.*required/i.test(String(t.raw_log))) throw new SendError('FAILED', 'The network asks for a higher fee right now. Try again in a moment.');
    throw refused(new SvcError(String(t.raw_log ?? ''), 200, t));
  }
  return (t?.txhash || signed.hash).toUpperCase();
}

async function send(secret: Uint8Array, p: SendPlan): Promise<string> {
  return cosmosDeliver(cosmosNet(mustNetwork(p.asset.net)), secret, p.from, p.data as CosmosData);
}

async function status(net: Network, hash: string): Promise<TxSight> {
  try {
    const r = await svc<{ tx_response?: { code?: number; height?: string } }>(net.id, `/cosmos/tx/v1beta1/txs/${hash}`);
    if (!r.tx_response || !big(r.tx_response.height)) return 'pending';
    return r.tx_response.code ? 'failed' : 'done';
  } catch (err) {
    if (err instanceof SvcError && (err.status === 404 || err.status === 400 || /not found/i.test(err.message))) return 'missing';
    throw err;
  }
}

async function readToken(net: Network, address: string): Promise<Asset> {
  const n = cosmosNet(net);
  const supply = await svc<{ metadata?: { display?: string; symbol?: string; name?: string; denom_units?: Array<{ denom: string; exponent: number }> } }>(n.id, `/cosmos/bank/v1beta1/denoms_metadata_by_query_string?denom=${encodeURIComponent(address)}`).catch(() => null);
  const m = supply?.metadata;
  if (!m) throw new Error(`${n.name} has no details for this token.`);
  const unit = m.denom_units?.find((u) => u.denom === m.display);
  const symbol = String(m.symbol || m.display || address).slice(0, 16);
  return { net: net.id, address, symbol, name: m.name || symbol, decimals: Number(unit?.exponent ?? 6), custom: true };
}

export function cosmosValid(n: CosmosNetwork, text: string): string | null {
  return unbech(n.prefix, text, [20, 32]) ? text : null;
}

export const family: FamilyModule = { balances, plan, send, status, readToken };

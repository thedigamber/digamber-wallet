import { SvcError, rpc } from '../../net/svc';
import type { Asset } from '../assets';
import { mustNetwork, type Network, type PolkadotNetwork } from '../networks';
import { SendError, type SendPlan, type TxSight } from '../types';
import { ss58Decode, ss58Encode } from './addr';
import { concat, hex, le, unhex, utf8, type Bytes } from './bin';
import { keyFor, mustHave, nativeKey, paid, planOf, refused, tokensOf, wrongKey } from './common';
import { blake, edPub, edSign } from './crypt';
import { Scale, compact, isEmpty, readMetadata, readValue, type Metadata } from './scale';
import type { FamilyBalances, FamilyModule, PlanOpts } from './types';

const MASK = (1n << 64n) - 1n;
const P1 = 0x9e3779b185ebca87n;
const P2 = 0xc2b2ae3d27d4eb4fn;
const P3 = 0x165667b19e3779f9n;
const P4 = 0x85ebca77c2b2ae63n;
const P5 = 0x27d4eb2f165667c5n;
const rot = (v: bigint, n: bigint) => ((v << n) | (v >> (64n - n))) & MASK;

export function xx64(data: Uint8Array, seed: bigint): bigint {
  const at = (i: number, n: number) => {
    let v = 0n;
    for (let k = n - 1; k >= 0; k--) v = (v << 8n) | BigInt(data[i + k]);
    return v;
  };
  const round = (acc: bigint, input: bigint) => (rot((acc + input * P2) & MASK, 31n) * P1) & MASK;
  let i = 0;
  let h: bigint;
  if (data.length >= 32) {
    let a = (seed + P1 + P2) & MASK;
    let b = (seed + P2) & MASK;
    let c = seed;
    let d = (seed - P1) & MASK;
    for (; i <= data.length - 32; i += 32) {
      a = round(a, at(i, 8));
      b = round(b, at(i + 8, 8));
      c = round(c, at(i + 16, 8));
      d = round(d, at(i + 24, 8));
    }
    h = (rot(a, 1n) + rot(b, 7n) + rot(c, 12n) + rot(d, 18n)) & MASK;
    for (const v of [a, b, c, d]) h = ((h ^ round(0n, v)) * P1 + P4) & MASK;
  } else h = (seed + P5) & MASK;
  h = (h + BigInt(data.length)) & MASK;
  for (; i + 8 <= data.length; i += 8) h = (rot(h ^ round(0n, at(i, 8)), 27n) * P1 + P4) & MASK;
  if (i + 4 <= data.length) {
    h = (rot(h ^ ((at(i, 4) * P1) & MASK), 23n) * P2 + P3) & MASK;
    i += 4;
  }
  for (; i < data.length; i++) h = (rot(h ^ ((BigInt(data[i]) * P5) & MASK), 11n) * P1) & MASK;
  h = ((h ^ (h >> 33n)) * P2) & MASK;
  h = ((h ^ (h >> 29n)) * P3) & MASK;
  return h ^ (h >> 32n);
}

export function twox128(textIn: string): Bytes {
  const b = utf8(textIn);
  return concat(le(xx64(b, 0n), 8), le(xx64(b, 1n), 8));
}

function blakeConcat(b: Uint8Array): Bytes {
  return concat(blake(b, 16), b);
}

export function dotNet(net: Network): PolkadotNetwork {
  if (net.family !== 'polkadot') throw new Error('Not a Polkadot network');
  return net;
}

export function dotAddressOf(net: PolkadotNetwork, pub: Uint8Array): string {
  return ss58Encode(net.ss58, pub);
}

export function dotKey(textIn: string): Bytes | null {
  return ss58Decode(textIn)?.pub ?? null;
}

interface Account {
  nonce: number;
  free: bigint;
  frozen: bigint;
}

async function account(net: Network, owner: string): Promise<Account> {
  const pub = dotKey(owner);
  if (!pub) throw new Error('This is not a Polkadot address.');
  const k = `0x${hex(concat(twox128('System'), twox128('Account'), blakeConcat(pub)))}`;
  const r = await rpc<string | null>(net.id, 'state_getStorage', [k]);
  if (!r) return { nonce: 0, free: 0n, frozen: 0n };
  const s = new Scale(unhex(r));
  const nonce = Number(s.int(4));
  s.take(12);
  const free = s.int(16);
  s.int(16);
  return { nonce, free, frozen: s.int(16) };
}

async function assetBalance(net: Network, owner: string, id: number): Promise<bigint> {
  const pub = dotKey(owner) as Bytes;
  const k = `0x${hex(concat(twox128('Assets'), twox128('Account'), blakeConcat(le(id, 4)), blakeConcat(pub)))}`;
  const r = await rpc<string | null>(net.id, 'state_getStorage', [k]);
  return r ? new Scale(unhex(r)).int(16) : 0n;
}

async function balances(net: Network, owner: string, assets: Asset[]): Promise<FamilyBalances> {
  const a = await account(net, owner);
  const out: FamilyBalances = { balances: new Map([[nativeKey(net), a.free]]), found: [] };
  await Promise.all(tokensOf(assets).map(async (t) => out.balances.set(keyFor(net, t.address as string), await assetBalance(net, owner, Number(t.address)))));
  return out;
}

const metas = new Map<string, Promise<Metadata>>();

export async function dotMeta(id: string, spec: number): Promise<Metadata> {
  const k = `${id}:${spec}`;
  let p = metas.get(k);
  if (!p) {
    p = rpc<string>(id, 'state_getMetadata', [], '/', 40_000).then((h) => readMetadata(unhex(h)));
    metas.set(k, p);
    p.catch(() => metas.delete(k));
  }
  return p;
}

export interface DotChain {
  spec: number;
  tx: number;
  genesis: Uint8Array;
}

export async function dotNow(id: string, genesis: string): Promise<DotChain> {
  const v = await rpc<{ specVersion?: number; transactionVersion?: number }>(id, 'state_getRuntimeVersion', []);
  if (typeof v.specVersion !== 'number' || typeof v.transactionVersion !== 'number') throw new SvcError('The network did not answer.', 0);
  return { spec: v.specVersion, tx: v.transactionVersion, genesis: unhex(genesis) };
}

export function dotCall(m: Metadata, to: Uint8Array, amount: bigint, asset: number | null, all = false): Bytes {
  const name = asset !== null ? 'Assets.transfer_keep_alive' : all ? 'Balances.transfer_allow_death' : 'Balances.transfer_keep_alive';
  const c = m.calls.get(name);
  if (!c) throw new SendError('FAILED', 'This network does not take payments from here right now.');
  const head = [c.pallet, c.call];
  if (asset !== null) return concat(head, compact(asset), [0], to, compact(amount));
  return concat(head, [0], to, compact(amount));
}

function feeCoin(m: Metadata, type: number, asset: Uint8Array): Uint8Array {
  const def = m.types.get(type)?.def;
  const field = def?.kind === 'composite' ? def.fields[def.fields.length - 1]?.type : undefined;
  const fits = (b: Uint8Array): boolean => {
    if (field === undefined) return false;
    try {
      const s = new Scale(b);
      readValue(m, field, s);
      return s.at === b.length;
    } catch {
      return false;
    }
  };
  for (const b of [asset, concat([1], asset)]) if (fits(b)) return b;
  throw new SendError('FAILED', 'The app wants the fee in a coin that could not be read.');
}

export interface DotAsked {
  era: Uint8Array;
  block: Uint8Array;
  tip: bigint;
  asset: Uint8Array | null;
  hash: Uint8Array | null;
}

export function dotExtras(m: Metadata, c: DotChain, nonce: number, asked: DotAsked | null = null): { extra: Bytes; more: Bytes } {
  const extra: Uint8Array[] = [];
  const more: Uint8Array[] = [];
  for (const e of m.extensions) {
    switch (e.id) {
      case 'CheckSpecVersion':
        more.push(le(c.spec, 4));
        break;
      case 'CheckTxVersion':
        more.push(le(c.tx, 4));
        break;
      case 'CheckGenesis':
        more.push(c.genesis);
        break;
      case 'CheckMortality':
      case 'CheckEra':
        extra.push(asked?.era ?? new Uint8Array([0]));
        more.push(asked?.block ?? c.genesis);
        break;
      case 'CheckNonce':
        extra.push(compact(nonce));
        break;
      case 'ChargeTransactionPayment':
        extra.push(compact(asked?.tip ?? 0));
        break;
      case 'ChargeAssetTxPayment':
        extra.push(concat(compact(asked?.tip ?? 0), asked?.asset ? feeCoin(m, e.type, asked.asset) : [0]));
        break;
      case 'CheckMetadataHash':
        extra.push(new Uint8Array([asked?.hash ? 1 : 0]));
        more.push(asked?.hash ? concat([1], asked.hash) : new Uint8Array([0]));
        break;
      default: {
        const empty = isEmpty(m, e.type);
        const def = m.types.get(e.type)?.def;
        if (!isEmpty(m, e.extra)) throw new SendError('FAILED', 'This network was updated. Payments will work here again after an app update.');
        if (empty) break;
        const optional = def?.kind === 'variant' && def.variants.some((v) => v.index === 0 && !v.fields.length && /^(None|Disabled)$/.test(v.name));
        if (!optional) throw new SendError('FAILED', 'This network was updated. Payments will work here again after an app update.');
        extra.push(new Uint8Array([0]));
      }
    }
  }
  return { extra: concat(...extra), more: concat(...more) };
}

export function dotExtrinsic(call: Uint8Array, x: { extra: Uint8Array; more: Uint8Array }, secret: Uint8Array): { raw: string; hash: string } {
  const pub = edPub(secret);
  let payload = concat(call, x.extra, x.more);
  if (payload.length > 256) payload = blake(payload, 32);
  const body = concat([0x84, 0], pub, [0], edSign(payload, secret), x.extra, call);
  const raw = concat(compact(body.length), body);
  return { raw: `0x${hex(raw)}`, hash: `0x${hex(blake(raw, 32))}` };
}

export interface DotData {
  to: string;
  amount: bigint;
  asset: number | null;
  all: boolean;
}

export async function dotCost(id: string, owner: Uint8Array, call: Uint8Array, x: { extra: Uint8Array }): Promise<bigint | null> {
  const body = concat([0x84, 0], owner, [0], new Uint8Array(64).fill(1), x.extra, call);
  const r = await rpc<{ partialFee?: string }>(id, 'payment_queryInfo', [`0x${hex(concat(compact(body.length), body))}`]).catch(() => null);
  const f = BigInt(r?.partialFee ?? 0);
  return f > 0n ? f : null;
}

async function plan(o: PlanOpts): Promise<SendPlan> {
  const n = dotNet(o.net);
  const [a, c, them] = await Promise.all([account(n, o.from), dotNow(n.id, n.genesis), account(n, o.to)]);
  const m = await dotMeta(n.id, c.spec);
  const to = dotKey(o.to);
  if (!to) throw new SendError('BAD_ADDRESS', 'The receiving address is not valid.');
  const asset = o.asset.address ? Number(o.asset.address) : null;
  const usable = a.free - a.frozen;
  const cost = (await dotCost(n.id, dotKey(o.from) as Bytes, dotCall(m, to, o.max || o.amount <= 0n ? n.least : o.amount, asset), dotExtras(m, c, a.nonce))) ?? 10n ** BigInt(n.decimals) / 100n;
  const max = (cost * 12n) / 10n;
  const keep = asset === null && !o.max ? n.least : 0n;
  const amount = asset === null ? mustHave(o, usable, max) : o.amount;
  if (asset === null && !o.max && amount + max + keep > usable) throw new SendError('TOO_MUCH', `${n.name} keeps ${Number(n.least) / 10 ** n.decimals} ${n.symbol} in every wallet. Send less, or use Max to send everything.`);
  if (asset === null && them.free === 0n && amount < n.least) throw new SendError('TOO_SMALL', `This address is new. The first payment to it must be at least ${Number(n.least) / 10 ** n.decimals} ${n.symbol}.`);
  if (asset !== null && (await assetBalance(n, o.from, asset)) < amount) throw new SendError('TOO_MUCH', `You have less ${o.asset.symbol} than this amount.`);
  return planOf(o, paid(cost, max), a.free, { to: o.to, amount, asset, all: Boolean(o.max) } satisfies DotData, null, amount);
}

async function send(secret: Uint8Array, p: SendPlan): Promise<string> {
  const n = dotNet(mustNetwork(p.asset.net));
  if (dotAddressOf(n, edPub(secret)) !== p.from) throw wrongKey();
  const [a, c] = await Promise.all([account(n, p.from), dotNow(n.id, n.genesis)]);
  const m = await dotMeta(n.id, c.spec);
  const d = p.data as DotData;
  const pending = await rpc<number>(n.id, 'system_accountNextIndex', [p.from]).catch(() => a.nonce);
  const nonce = Math.max(a.nonce, Number(pending) || 0);
  const s = dotExtrinsic(dotCall(m, dotKey(d.to) as Bytes, d.amount, d.asset, d.all), dotExtras(m, c, nonce), secret);
  try {
    await rpc(n.id, 'author_submitExtrinsic', [s.raw]);
  } catch (err) {
    if (err instanceof SvcError && err.status === 0) return `${s.hash}#${nonce}`;
    throw refused(err);
  }
  return `${s.hash}#${nonce}`;
}

async function status(net: Network, hash: string, owner: string): Promise<TxSight> {
  const nonce = Number(hash.split('#')[1] ?? NaN);
  if (!Number.isInteger(nonce)) return 'done';
  const head = await rpc<string>(net.id, 'chain_getFinalizedHead', []);
  const pub = dotKey(owner);
  if (!pub) return 'pending';
  const k = `0x${hex(concat(twox128('System'), twox128('Account'), blakeConcat(pub)))}`;
  const r = await rpc<string | null>(net.id, 'state_getStorage', [k, head]);
  if (!r) return 'done';
  return Number(new Scale(unhex(r)).int(4)) > nonce ? 'done' : 'missing';
}

export const family: FamilyModule = { balances, plan, send, status };

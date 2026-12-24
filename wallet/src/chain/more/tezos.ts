import { base58 } from '@scure/base';
import { b58check } from '../../core/keys';
import { SvcError, svc } from '../../net/svc';
import type { Asset } from '../assets';
import { mustNetwork, type Network } from '../networks';
import { SendError, type RemoteTx, type SendPlan, type TxSight } from '../types';
import { tezosDecode, tezosEncode } from './addr';
import { concat, hex, type Bytes } from './bin';
import { big, mustHave, nativeKey, paid, planOf, refused, wrongKey } from './common';
import { blake, edPub, edSign } from './crypt';
import type { FamilyBalances, FamilyModule, PlanOpts } from './types';

export interface TezosOp {
  source: string;
  fee: bigint;
  counter: bigint;
  gas: bigint;
  storage: bigint;
}

export type TezosItem = (TezosOp & { reveal: Uint8Array }) | (TezosOp & { pay: { to: string; amount: bigint; call?: Uint8Array } }) | (TezosOp & { delegate: string | null });

function zarith(v: bigint): number[] {
  const out: number[] = [];
  let n = v;
  do {
    let b = Number(n & 0x7fn);
    n >>= 7n;
    if (n > 0n) b |= 0x80;
    out.push(b);
  } while (n > 0n);
  return out;
}

export function tezosForge(branch: string, items: TezosItem[], proof: boolean): Bytes {
  const b = b58check.decode(branch);
  if (b.length !== 34 || b[0] !== 1 || b[1] !== 52) throw new Error('Bad block');
  const parts: Array<Uint8Array | number[]> = [b.slice(2)];
  for (const i of items) {
    const src = tezosDecode(i.source);
    if (!src || src.contract[0] !== 0) throw new Error('This is not a Tezos address.');
    parts.push(['reveal' in i ? 0x6b : 'pay' in i ? 0x6c : 0x6e], src.contract.slice(1), zarith(i.fee), zarith(i.counter), zarith(i.gas), zarith(i.storage));
    if ('reveal' in i) {
      parts.push([0], i.reveal);
      if (proof) parts.push([0]);
    } else if ('pay' in i) {
      const to = tezosDecode(i.pay.to);
      if (!to) throw new Error('This is not a Tezos address.');
      parts.push(zarith(i.pay.amount), to.contract, i.pay.call ?? [0]);
    } else {
      const to = i.delegate === null ? null : tezosDecode(i.delegate);
      if (i.delegate !== null && to?.contract[0] !== 0) throw new Error('This is not a Tezos address.');
      parts.push(to ? [0xff] : [0], to ? to.contract.slice(1) : []);
    }
  }
  return concat(...parts);
}

export function tezosSign(forged: Uint8Array, secret: Uint8Array): { raw: string; hash: string; signature: string } {
  const sig = edSign(blake(concat([3], forged), 32), secret);
  const raw = concat(forged, sig);
  return { raw: hex(raw), hash: b58check.encode(concat([5, 116], blake(raw, 32))), signature: b58check.encode(concat([9, 245, 205, 134, 18], sig)) };
}

export function tezosAddressOf(pub: Uint8Array): string {
  return tezosEncode(pub);
}

export interface TezosAccount {
  balance?: string;
  counter?: string;
  revealed?: boolean;
}

export const HEAD = '/chains/main/blocks/head';

export async function tezosAccount(net: Network, owner: string): Promise<TezosAccount> {
  return svc<TezosAccount>(net.id, `${HEAD}/context/contracts/${owner}`);
}

async function balances(net: Network, owner: string, _assets: Asset[]): Promise<FamilyBalances> {
  const c = await tezosAccount(net, owner);
  return { balances: new Map([[nativeKey(net), big(c.balance)]]), found: [] };
}

export const REVEAL_FEE = 700n;
const PAY_GAS = 2_500n;
const PAY_FEE = 700n;
const NEW_STORAGE = 277n;
const BURN = 250n;

export interface TezosData {
  to: string;
  amount: bigint;
  storage: bigint;
  gas: bigint;
  fee: bigint;
}

async function plan(o: PlanOpts): Promise<SendPlan> {
  const [me, them] = await Promise.all([tezosAccount(o.net, o.from), o.to.startsWith('KT1') ? Promise.resolve(null) : tezosAccount(o.net, o.to)]);
  const mine = big(me.balance);
  const fresh = them !== null && big(them.balance) === 0n;
  const storage = fresh ? NEW_STORAGE : 0n;
  const burn = storage * BURN;
  const gas = them === null ? 12_000n : PAY_GAS;
  const fee = them === null ? 1_800n : PAY_FEE;
  const cost = fee + burn + (me.revealed ? 0n : REVEAL_FEE);
  const amount = mustHave(o, mine, cost, o.max ? 1n : 0n);
  return planOf(o, paid(cost), mine, { to: o.to, amount, storage, gas, fee } satisfies TezosData, fresh ? 'This address is new, so the network adds a one-time storage fee.' : null, amount);
}

async function send(secret: Uint8Array, p: SendPlan): Promise<string> {
  const net = mustNetwork(p.asset.net);
  const d = p.data as TezosData;
  return tezosDeliver(net, secret, p.from, [{ fee: d.fee, gas: d.gas, storage: d.storage, pay: { to: d.to, amount: d.amount } }]);
}

export type TezosStep = { fee: bigint; gas: bigint; storage: bigint } & ({ pay: { to: string; amount: bigint; call?: Uint8Array } } | { delegate: string | null });

export async function tezosDeliver(net: Network, secret: Uint8Array, from: string, steps: TezosStep[]): Promise<string> {
  const pub = edPub(secret);
  if (tezosAddressOf(pub) !== from) throw wrongKey();
  const [head, me] = await Promise.all([svc<{ hash?: string; protocol?: string }>(net.id, `${HEAD}/header`), tezosAccount(net, from)]);
  if (!head.hash) throw new SendError('FAILED', 'The network did not answer. Try again in a moment.');
  let counter = big(me.counter);
  const items: TezosItem[] = [];
  if (!me.revealed) items.push({ source: from, fee: REVEAL_FEE, counter: (counter += 1n), gas: 1_000n, storage: 0n, reveal: pub });
  for (const s of steps) items.push({ source: from, counter: (counter += 1n), ...s });
  const forged = tezosForge(head.hash, items, true);
  const s = tezosSign(forged, secret);
  try {
    const h = await svc<string>(net.id, '/injection/operation?chain=main', { json: s.raw });
    return typeof h === 'string' && h.startsWith('o') ? h : s.hash;
  } catch (err) {
    if (err instanceof SvcError && err.status === 0) return s.hash;
    throw refused(err);
  }
}

async function status(_net: Network, hash: string): Promise<TxSight> {
  const r = await svc<Array<{ status?: string }>>('tzkt', `/v1/operations/${hash}`);
  if (!Array.isArray(r) || !r.length) return 'missing';
  return r.some((x) => x.status && x.status !== 'applied') ? 'failed' : 'done';
}

async function history(net: Network, owner: string): Promise<RemoteTx[]> {
  const r = await svc<Array<{ hash: string; timestamp?: string; sender?: { address?: string }; target?: { address?: string }; amount?: number; status?: string; bakerFee?: number }>>('tzkt', `/v1/accounts/${owner}/operations?type=transaction&limit=30`).catch(() => []);
  return r
    .filter((t) => Number(t.amount) > 0)
    .map((t) => {
      const sent = t.sender?.address === owner;
      return { hash: t.hash, at: Date.parse(String(t.timestamp)) || 0, asset: nativeKey(net), symbol: net.symbol, decimals: net.decimals, amount: String(t.amount ?? 0), out: sent, counterparty: (sent ? t.target?.address : t.sender?.address) ?? null, status: t.status === 'applied' ? 'done' : 'failed', fee: sent ? String(t.bakerFee ?? 0) : null } satisfies RemoteTx;
    });
}

export { base58 };
export const family: FamilyModule = { balances, plan, send, status, history };

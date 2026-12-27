import { SvcError, svc, svcText } from '../../net/svc';
import { mustNetwork, type CoinNetwork, type Network } from '../networks';
import { SendError, type RemoteTx, type SendPlan, type TxSight } from '../types';
import { big, missing, nativeKey, paid, planOf, refused, wrongKey } from './common';
import { coinAddressOf, coinNormal, coinScript, coinSign, coinSize, opReturn, type CoinIn, type CoinOut } from './coin-tx';
import { ecPub } from './crypt';
import type { FamilyBalances, FamilyModule, PlanOpts } from './types';

export function coinNet(net: Network): CoinNetwork {
  if (net.family !== 'coin') throw new Error('Not a coin network');
  return net;
}

function at(n: CoinNetwork): 'book' | 'insight' {
  return n.kind === 'dash' ? 'insight' : 'book';
}

async function book<T>(n: CoinNetwork, path: string): Promise<T> {
  return svc<T>(n.id, path);
}

async function balanceOf(n: CoinNetwork, owner: string): Promise<bigint> {
  if (at(n) === 'insight') {
    const r = await book<{ balanceSat?: number; unconfirmedBalanceSat?: number }>(n, `/insight-api/addr/${owner}?noTxList=1`);
    return BigInt(Math.max(0, Math.round(Number(r.balanceSat ?? 0) + Number(r.unconfirmedBalanceSat ?? 0))));
  }
  const r = await book<{ balance?: string; unconfirmedBalance?: string }>(n, `/api/v2/address/${owner}?details=basic`);
  const v = big(r.balance) + BigInt(r.unconfirmedBalance || '0');
  return v > 0n ? v : 0n;
}

async function unspent(n: CoinNetwork, owner: string): Promise<CoinIn[]> {
  if (at(n) === 'insight') {
    const r = await book<Array<{ txid: string; vout: number; satoshis: number }>>(n, `/insight-api/addr/${owner}/utxo`);
    return r.map((u) => ({ txid: u.txid, vout: u.vout, value: BigInt(u.satoshis) }));
  }
  const r = await book<Array<{ txid: string; vout: number; value: string; coinbase?: boolean; confirmations?: number }>>(n, `/api/v2/utxo/${owner}`);
  return r.filter((u) => !u.coinbase || Number(u.confirmations) >= 100).map((u) => ({ txid: u.txid, vout: u.vout, value: big(u.value) }));
}

async function balances(net: Network, owner: string): Promise<FamilyBalances> {
  return { balances: new Map([[nativeKey(net), await balanceOf(coinNet(net), owner)]]), found: [] };
}

const ACTION_FEE = 5000;

async function rateOf(n: CoinNetwork): Promise<number> {
  if (n.kind === 'dash') return 1.5;
  const r = await book<{ result?: string }>(n, '/api/v2/estimatefee/3').catch(() => null);
  if (n.kind === 'zec') {
    const own = Math.round(Number(r?.result ?? 0) * 1e8);
    return own >= 1000 && own <= 10 * ACTION_FEE ? own : ACTION_FEE;
  }
  const perKb = Number(r?.result ?? 0);
  const v = perKb > 0 ? (perKb * 1e8) / 1000 : 0;
  return Math.min(50, Math.max(1.05, v));
}

async function branchOf(n: CoinNetwork): Promise<number> {
  const r = await book<{ backend?: { consensus?: { chaintip?: string; nextblock?: string } } }>(n, '/api/v2');
  const c = r.backend?.consensus?.nextblock || r.backend?.consensus?.chaintip;
  if (!c || !/^[0-9a-f]{8}$/i.test(c)) throw new SendError('FAILED', 'The network did not answer. Try again in a moment.');
  return parseInt(c, 16);
}

export interface CoinData {
  ins: CoinIn[];
  outs: Array<{ script: string; value: bigint }>;
  change: bigint;
}

function hexScript(b: Uint8Array): string {
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

function feeFor(n: CoinNetwork, rate: number, ins: number, outBytes: number[]): bigint {
  if (n.kind === 'zec') {
    const actions = Math.max(2, ins, Math.ceil(outBytes.reduce((s, x) => s + x, 0) / 34));
    return BigInt(Math.ceil(rate) * actions);
  }
  return BigInt(Math.ceil(coinSize(ins, outBytes.reduce((s, x) => s + x, 0)) * rate));
}

async function plan(o: PlanOpts): Promise<SendPlan> {
  const n = coinNet(o.net);
  const to = coinScript(n.kind, o.to);
  const back = coinScript(n.kind, o.from);
  if (!to || !back) throw new SendError('BAD_ADDRESS', 'The receiving address is not valid.');
  const [list, rate] = await Promise.all([unspent(n, o.from), rateOf(n)]);
  if (!list.length) throw new SendError('TOO_MUCH', `You have no ${n.symbol} to send yet.`);
  const coins = [...list].sort((a, b) => (b.value > a.value ? 1 : -1));
  const total = coins.reduce((s, u) => s + u.value, 0n);
  const note = o.note ? opReturn(o.note) : null;
  const sizes = [to.length + 9, ...(note ? [note.length + 9] : [])];
  const outs = (amount: bigint): CoinData['outs'] => [{ script: hexScript(to), value: amount }, ...(note ? [{ script: hexScript(note), value: 0n }] : [])];
  if (o.max) {
    const use = coins.slice(0, 200);
    const sum = use.reduce((s, u) => s + u.value, 0n);
    const fee = feeFor(n, rate, use.length, sizes);
    const amount = sum - fee;
    if (amount <= n.dust) throw new SendError('TOO_MUCH', `Your ${n.symbol} is not enough to cover the network fee.`);
    return planOf(o, paid(fee), total, { ins: use, outs: outs(amount), change: 0n } satisfies CoinData, null, amount);
  }
  if (o.amount <= n.dust) throw new SendError('TOO_SMALL', `Send more than ${Number(n.dust) / 1e8} ${n.symbol}. Smaller amounts are not relayed by the network.`);
  const use: CoinIn[] = [];
  let sum = 0n;
  for (const u of coins) {
    use.push(u);
    sum += u.value;
    if (sum >= o.amount + feeFor(n, rate, use.length, [...sizes, 34]) || use.length >= 200) break;
  }
  const plain = feeFor(n, rate, use.length, sizes);
  if (sum < o.amount + plain) {
    if (o.amount > total) throw new SendError('TOO_MUCH', `You have less ${n.symbol} than this amount.`);
    throw new SendError('TOO_MUCH', `This amount and the network fee add up to more ${n.symbol} than you have.`);
  }
  let fee = feeFor(n, rate, use.length, [...sizes, 34]);
  let change = sum - o.amount - fee;
  if (change <= n.dust) {
    change = 0n;
    fee = sum - o.amount;
  }
  return planOf(o, paid(fee), total, { ins: use, outs: outs(o.amount), change } satisfies CoinData);
}

function bytesOf(h: string): Uint8Array {
  return Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));
}

async function send(secret: Uint8Array, p: SendPlan): Promise<string> {
  const n = coinNet(mustNetwork(p.asset.net));
  if (coinNormal(n.kind, coinAddressOf(n.kind, ecPub(secret))) !== p.from) throw wrongKey();
  const d = p.data as CoinData;
  const list: CoinOut[] = d.outs.map((o) => ({ script: bytesOf(o.script), value: o.value }));
  const mine = coinScript(n.kind, p.from) as Uint8Array;
  if (d.change > 0n) list.push({ script: mine, value: d.change });
  const inSum = d.ins.reduce((s, u) => s + u.value, 0n);
  const outSum = list.reduce((s, u) => s + u.value, 0n);
  if (inSum - outSum > p.fee.max + n.dust || inSum < outSum) throw new SendError('FAILED', 'The network fee looks too high. Nothing was sent.');
  const branch = n.kind === 'zec' ? await branchOf(n) : undefined;
  const s = coinSign({ kind: n.kind, ins: d.ins, outs: list, branch }, secret);
  return coinPush(n, s.raw, s.txid);
}

export async function coinPush(n: CoinNetwork, raw: string, txid: string): Promise<string> {
  try {
    if (at(n) === 'insight') await svc(n.id, '/insight-api/tx/send', { json: { rawtx: raw } });
    else {
      const r = await svcText(n.id, '/api/v2/sendtx/', { text: raw, type: 'text/plain' });
      if (r.status !== 200 && !/already|known/i.test(r.text)) throw new SvcError(r.text.slice(0, 300), r.status, r.text);
    }
  } catch (err) {
    if (err instanceof SvcError && (err.status === 0 || err.status >= 500)) return txid;
    throw refused(err);
  }
  return txid;
}

async function status(net: Network, hash: string): Promise<TxSight> {
  const n = coinNet(net);
  try {
    const r = await book<{ confirmations?: number }>(n, at(n) === 'insight' ? `/insight-api/tx/${hash}` : `/api/v2/tx/${hash}`);
    return Number(r.confirmations) > 0 ? 'done' : 'pending';
  } catch (err) {
    if (missing(err) || (err instanceof SvcError && err.status === 400)) return 'missing';
    throw err;
  }
}

interface Side {
  addr: string | null;
  value: bigint;
}

function flow(net: Network, owner: string, hash: string, time: number, confirmed: boolean, ins: Side[], outs: Side[], fee: bigint | null): RemoteTx | null {
  const spent = ins.filter((x) => x.addr === owner).reduce((s, x) => s + x.value, 0n);
  const got = outs.filter((x) => x.addr === owner).reduce((s, x) => s + x.value, 0n);
  const sent = spent > got;
  const amount = sent ? spent - got - (fee ?? 0n) : got - spent;
  if (amount <= 0n) return null;
  return { hash, at: time * 1000, asset: nativeKey(net), symbol: net.symbol, decimals: net.decimals, amount: amount.toString(), out: sent, counterparty: (sent ? outs : ins).find((x) => x.addr && x.addr !== owner)?.addr ?? null, status: confirmed ? 'done' : 'pending', fee: sent && fee !== null ? fee.toString() : null };
}

async function history(net: Network, owner: string): Promise<RemoteTx[]> {
  const n = coinNet(net);
  if (at(n) === 'insight') {
    type Row = { txid: string; time?: number; confirmations?: number; fees?: number; vin?: Array<{ addr?: string; valueSat?: number }>; vout?: Array<{ value?: string; scriptPubKey?: { addresses?: string[] } }> };
    const r = await book<{ txs?: Row[] }>(n, `/insight-api/txs?address=${owner}&pageNum=0`).catch(() => null);
    return (r?.txs ?? [])
      .map((t) => flow(net, owner, t.txid, t.time ?? 0, Number(t.confirmations) > 0, (t.vin ?? []).map((v) => ({ addr: v.addr ?? null, value: BigInt(Math.round(v.valueSat ?? 0)) })), (t.vout ?? []).map((v) => ({ addr: v.scriptPubKey?.addresses?.[0] ?? null, value: BigInt(Math.round(Number(v.value ?? 0) * 1e8)) })), t.fees === undefined ? null : BigInt(Math.round(t.fees * 1e8))))
      .filter((x): x is RemoteTx => x !== null);
  }
  type Row = { txid: string; blockTime?: number; confirmations?: number; fees?: string; vin?: Array<{ addresses?: string[]; value?: string }>; vout?: Array<{ addresses?: string[]; value?: string }> };
  const r = await book<{ transactions?: Row[] }>(n, `/api/v2/address/${owner}?details=txs&pageSize=25`).catch(() => null);
  return (r?.transactions ?? [])
    .map((t) => flow(net, owner, t.txid, t.blockTime ?? 0, Number(t.confirmations) > 0, (t.vin ?? []).map((v) => ({ addr: v.addresses?.[0] ?? null, value: big(v.value) })), (t.vout ?? []).map((v) => ({ addr: v.addresses?.[0] ?? null, value: big(v.value) })), t.fees ? big(t.fees) : null))
    .filter((x): x is RemoteTx => x !== null);
}

export const family: FamilyModule = { balances, plan, send, status, history };

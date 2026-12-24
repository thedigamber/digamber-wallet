import type { Asset } from './assets';
import { assetKey } from './assets';
import { mustNetwork, type UtxoNetwork } from './networks';
import { normalizeAddress } from './uri';
import { SendError, type RemoteTx, type SendPlan, type TxSight, type TxState } from './types';
import { apiFetch } from '../net/api';

export interface Utxo {
  txid: string;
  vout: number;
  value: string;
  confirmed: boolean;
}

async function utxoApi<T>(coin: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await apiFetch(`/api/utxo/${coin}/${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      credentials: 'omit',
      cache: 'no-store',
      headers: body === undefined ? { Accept: 'application/json' } : { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error('Could not reach the network. Check your connection.');
  }
  const j = (await res.json().catch(() => null)) as (T & { error?: { message?: string } }) | null;
  if (!res.ok || !j) throw new Error(j?.error?.message || 'The network did not answer. Try again in a moment.');
  return j;
}

function net(id: string): UtxoNetwork {
  const n = mustNetwork(id);
  if (n.family !== 'utxo') throw new Error('Not a UTXO network');
  return n;
}

export async function utxoBalance(id: string, address: string): Promise<Map<string, bigint>> {
  const r = await utxoApi<{ confirmed: string; unconfirmed: string }>(id, `account/${encodeURIComponent(address)}`);
  const total = BigInt(r.confirmed || '0') + BigInt(r.unconfirmed || '0');
  return new Map([[assetKey({ net: id, address: null }), total < 0n ? 0n : total]]);
}

function outputBytes(n: UtxoNetwork, address: string): number {
  const a = address.toLowerCase();
  if (n.bech32 && a.startsWith(`${n.bech32}1`)) {
    if (a.length > 50) return 43;
    return 31;
  }
  if (/^[3M2]/.test(address) || (n.coin === 'doge' && /^[9A]/.test(address))) return 32;
  return 34;
}

function sizeOf(n: UtxoNetwork, inputs: number, outs: number[]): number {
  const outBytes = outs.reduce((s, x) => s + x, 0);
  if (n.segwit) return Math.ceil(10.5 + inputs * 68 + outBytes);
  return 10 + inputs * 148 + outBytes;
}

interface UtxoData {
  inputs: Utxo[];
  change: string;
  feeRate: number;
  note?: string;
}

function pickRate(n: UtxoNetwork, fees: { fast: number; normal: number; slow: number }): number {
  const r = Math.max(1, Math.ceil(fees.normal || fees.fast || 1));
  if (n.coin === 'doge') return Math.max(r, 1000);
  return r;
}

const NOTE_MAX = 80;

function noteScript(note: string | Uint8Array | null | undefined): Uint8Array | null {
  if (!note?.length) return null;
  const body = typeof note === 'string' ? new TextEncoder().encode(note) : note;
  if (body.length > NOTE_MAX) throw new SendError('FAILED', 'This route needs a longer note than the network allows. Pick another one.');
  return new Uint8Array(body.length > 75 ? [0x6a, 0x4c, body.length, ...body] : [0x6a, body.length, ...body]);
}

export async function utxoPlan(opts: { asset: Asset; from: string; to: string; amount: bigint; max?: boolean; note?: string | Uint8Array | null }): Promise<SendPlan> {
  const { asset, from, to } = opts;
  const n = net(asset.net);
  const [list, fees] = await Promise.all([utxoApi<{ utxos: Utxo[] }>(n.id, `utxos/${encodeURIComponent(from)}`), utxoApi<{ fast: number; normal: number; slow: number }>(n.id, 'fees')]);
  const rate = pickRate(n, fees);
  const utxos = [...list.utxos].sort((a, b) => Number(b.confirmed) - Number(a.confirmed) || (BigInt(b.value) > BigInt(a.value) ? 1 : -1));
  const total = utxos.reduce((s, u) => s + BigInt(u.value), 0n);
  const toBytes = outputBytes(n, to);
  const changeBytes = outputBytes(n, from);
  const note = noteScript(opts.note);
  const extra = note ? [note.length + 9] : [];
  const more = note ? { note: [...note].map((b) => b.toString(16).padStart(2, '0')).join('') } : {};
  if (!utxos.length) throw new SendError('TOO_MUCH', `You have no ${n.symbol} to send yet.`);

  if (opts.max) {
    const limit = Math.min(utxos.length, n.coin === 'doge' ? 60 : 200);
    const use = utxos.slice(0, limit);
    const sum = use.reduce((s, u) => s + BigInt(u.value), 0n);
    const fee = BigInt(Math.ceil(sizeOf(n, use.length, [toBytes, ...extra]) * rate));
    const amount = sum - fee;
    if (amount <= n.dust) throw new SendError('TOO_MUCH', `Your ${n.symbol} is not enough to cover the network fee.`);
    return { asset, from, to, amount, nativeBalance: total, fee: { gasless: false, sponsor: null, typical: fee, max: fee }, note: null, data: { inputs: use, change: from, feeRate: rate, ...more } satisfies UtxoData };
  }

  const amount = opts.amount;
  if (amount <= n.dust) throw new SendError('TOO_SMALL', `Send more than ${Number(n.dust) / 1e8} ${n.symbol}. Smaller amounts are not relayed by the network.`);
  const chosen: Utxo[] = [];
  let sum = 0n;
  let fee = 0n;
  for (const u of utxos) {
    chosen.push(u);
    sum += BigInt(u.value);
    fee = BigInt(Math.ceil(sizeOf(n, chosen.length, [toBytes, changeBytes, ...extra]) * rate));
    if (sum >= amount + fee) break;
    if (chosen.length >= (n.coin === 'doge' ? 60 : 200)) break;
  }
  if (sum < amount + fee) {
    const noChange = BigInt(Math.ceil(sizeOf(n, chosen.length, [toBytes, ...extra]) * rate));
    if (sum >= amount + noChange) fee = noChange;
    else if (amount > total) throw new SendError('TOO_MUCH', `You have less ${n.symbol} than this amount.`);
    else throw new SendError('TOO_MUCH', `This amount and the network fee add up to more ${n.symbol} than you have.`);
  }
  let change = sum - amount - fee;
  if (change > 0n && change <= n.dust) {
    fee += change;
    change = 0n;
  }
  return { asset, from, to, amount, nativeBalance: total, fee: { gasless: false, sponsor: null, typical: fee, max: fee }, note: null, data: { inputs: chosen, change: from, feeRate: rate, ...more } satisfies UtxoData };
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/^0x/, '');
  if (!/^[0-9a-fA-F]*$/.test(clean) || clean.length % 2) throw new Error('bad hex');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export async function utxoSend(keys: { priv: Uint8Array; pub: Uint8Array }, plan: SendPlan): Promise<string> {
  const n = net(plan.asset.net);
  const d = plan.data as UtxoData;
  const btc = await import('@scure/btc-signer');
  const network = { bech32: n.bech32 ?? 'xx', pubKeyHash: n.pubKeyHash, scriptHash: n.scriptHash, wif: n.wif };
  const pay = n.segwit ? btc.p2wpkh(keys.pub, network) : btc.p2pkh(keys.pub, network);
  if (pay.address !== plan.from) throw new SendError('FAILED', 'This wallet cannot sign for that address.');
  if (!normalizeAddress(n.id, plan.to)) throw new SendError('BAD_ADDRESS', 'The receiving address is not valid.');
  const tx = new btc.Transaction(d.note ? { allowUnknownOutputs: true } : {});
  let inSum = 0n;
  for (const u of d.inputs) {
    const amount = BigInt(u.value);
    inSum += amount;
    if (n.segwit) {
      tx.addInput({ txid: u.txid, index: u.vout, witnessUtxo: { script: pay.script, amount } });
    } else {
      const raw = await utxoApi<{ hex: string }>(n.id, `tx/${encodeURIComponent(u.txid)}`);
      tx.addInput({ txid: u.txid, index: u.vout, nonWitnessUtxo: hexToBytes(raw.hex) });
    }
  }
  tx.addOutputAddress(plan.to, plan.amount, network);
  const change = inSum - plan.amount - plan.fee.typical;
  if (change < 0n) throw new SendError('TOO_MUCH', 'This amount and the network fee add up to more than you have.');
  if (change > n.dust) tx.addOutputAddress(d.change, change, network);
  if (d.note) tx.addOutput({ script: hexToBytes(d.note), amount: 0n });
  const fee = inSum - plan.amount - (change > n.dust ? change : 0n);
  const vsize = sizeOf(n, d.inputs.length, [outputBytes(n, plan.to), change > n.dust ? outputBytes(n, d.change) : 0, d.note ? d.note.length / 2 + 9 : 0]);
  if (fee > BigInt(Math.ceil(vsize * d.feeRate * 3)) + n.dust * 2n) throw new SendError('FAILED', 'The network fee looks too high. Nothing was sent.');
  tx.sign(keys.priv);
  tx.finalize();
  return utxoPush(n.id, tx.hex, tx.id);
}

export async function utxoPush(net: string, hex: string, id: string): Promise<string> {
  try {
    const r = await utxoApi<{ txid: string }>(net, 'broadcast', { hex });
    return r.txid || id;
  } catch (e) {
    const msg = e instanceof Error ? e.message : '';
    if (/already|known/i.test(msg)) return id;
    throw new SendError('FAILED', msg || 'The network did not accept this payment. Nothing was sent.');
  }
}

export async function utxoStatus(id: string, txid: string): Promise<TxSight> {
  const r = await utxoApi<{ status: TxState; known?: boolean }>(id, `status/${encodeURIComponent(txid)}`);
  return r.status === 'pending' && r.known === false ? 'missing' : r.status;
}

export async function utxoHistory(id: string, address: string): Promise<RemoteTx[]> {
  try {
    const r = await utxoApi<{ txs: RemoteTx[] }>(id, `history/${encodeURIComponent(address)}`);
    return Array.isArray(r.txs) ? r.txs : [];
  } catch {
    return [];
  }
}

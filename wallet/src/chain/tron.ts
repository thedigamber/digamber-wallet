import { SigningKey, getBytes, hexlify, sha256 } from 'ethers';
import { b58check } from '../core/keys';
import type { Asset } from './assets';
import { assetKey } from './assets';
import { SendError, type RemoteTx, type SendPlan, type TxSight, type TxState } from './types';
import { apiFetch } from '../net/api';

async function tronApi<T>(path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await apiFetch(`/api/tron/${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      credentials: 'omit',
      cache: 'no-store',
      headers: body === undefined ? { Accept: 'application/json' } : { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error('Could not reach the TRON network. Check your connection.');
  }
  const j = (await res.json().catch(() => null)) as (T & { error?: { message?: string } }) | null;
  if (!res.ok || !j) throw new Error(j?.error?.message || 'The TRON network did not answer. Try again in a moment.');
  return j;
}

export function tronHex(address: string): Uint8Array {
  const raw = b58check.decode(address);
  if (raw.length !== 21 || raw[0] !== 0x41) throw new Error('Bad TRON address');
  return raw;
}

function varint(n: bigint): number[] {
  const out: number[] = [];
  let v = n;
  if (v < 0n) throw new Error('negative');
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v > 0n) b |= 0x80;
    out.push(b);
  } while (v > 0n);
  return out;
}

class Proto {
  private parts: number[] = [];
  int(field: number, value: bigint | number): this {
    const v = BigInt(value);
    if (v === 0n) return this;
    this.parts.push(...varint(BigInt((field << 3) | 0)), ...varint(v));
    return this;
  }
  bytes(field: number, value: Uint8Array): this {
    if (!value.length) return this;
    this.parts.push(...varint(BigInt((field << 3) | 2)), ...varint(BigInt(value.length)), ...value);
    return this;
  }
  str(field: number, value: string): this {
    return this.bytes(field, new TextEncoder().encode(value));
  }
  done(): Uint8Array {
    return new Uint8Array(this.parts);
  }
}

export interface RefBlock {
  number: number;
  hash: string;
  timestamp: number;
}

export function encodeTransfer(owner: string, to: string, amount: bigint): Uint8Array {
  return new Proto().bytes(1, tronHex(owner)).bytes(2, tronHex(to)).int(3, amount).done();
}

export function encodeTrigger(owner: string, contract: string, data: Uint8Array, value = 0n): Uint8Array {
  return new Proto().bytes(1, tronHex(owner)).bytes(2, tronHex(contract)).int(3, value).bytes(4, data).done();
}

export function trc20TransferData(to: string, amount: bigint): Uint8Array {
  const out = new Uint8Array(68);
  out.set([0xa9, 0x05, 0x9c, 0xbb], 0);
  out.set(tronHex(to).slice(1), 16);
  const hex = amount.toString(16).padStart(64, '0');
  if (hex.length > 64) throw new Error('amount too large');
  out.set(getBytes('0x' + hex), 36);
  return out;
}

export function encodeRaw(opts: { ref: RefBlock; contractType: number; typeUrl: string; parameter: Uint8Array; feeLimit?: bigint; expiration: number; timestamp: number; note?: string }): Uint8Array {
  const numBytes = new Uint8Array(8);
  new DataView(numBytes.buffer).setBigUint64(0, BigInt(opts.ref.number), false);
  const refBytes = numBytes.slice(6, 8);
  const refHash = getBytes('0x' + opts.ref.hash.replace(/^0x/, '')).slice(8, 16);
  const any = new Proto().str(1, opts.typeUrl).bytes(2, opts.parameter).done();
  const contract = new Proto().int(1, opts.contractType).bytes(2, any).done();
  const p = new Proto().bytes(1, refBytes).bytes(4, refHash).int(8, opts.expiration);
  if (opts.note) p.bytes(10, new TextEncoder().encode(opts.note));
  p.bytes(11, contract).int(14, opts.timestamp);
  if (opts.feeLimit && opts.feeLimit > 0n) p.int(18, opts.feeLimit);
  return p.done();
}

export function encodeSigned(raw: Uint8Array, signature: Uint8Array): Uint8Array {
  return new Proto().bytes(1, raw).bytes(2, signature).done();
}

export function signRaw(raw: Uint8Array, privateKey: string): { txid: string; signature: Uint8Array } {
  const txid = sha256(raw);
  const sig = new SigningKey(privateKey).sign(txid);
  const out = new Uint8Array(65);
  out.set(getBytes(sig.r), 0);
  out.set(getBytes(sig.s), 32);
  out[64] = sig.v;
  return { txid: txid.slice(2), signature: out };
}

interface Account {
  trx: string;
  trc20: Record<string, string> | null;
  exists: boolean;
  freeBandwidth: number;
  energy: number;
}

export async function tronBalances(owner: string, assets: Asset[]): Promise<{ balances: Map<string, bigint>; found: Array<{ contract: string; amount: bigint }> }> {
  const tokens = assets.filter((a) => a.address).map((a) => a.address as string);
  const acc = await tronApi<{ account: Account; tokens: Record<string, string> }>('account', { address: owner, tokens });
  const balances = new Map<string, bigint>();
  for (const a of assets) {
    if (!a.address) balances.set(assetKey(a), BigInt(acc.account.trx || '0'));
    else {
      const v = acc.tokens[a.address] ?? acc.account.trc20?.[a.address] ?? '0';
      balances.set(assetKey(a), BigInt(v));
    }
  }
  const found = Object.entries(acc.account.trc20 || {})
    .map(([contract, v]) => ({ contract, amount: BigInt(v) }))
    .filter((x) => x.amount > 0n);
  return { balances, found };
}

export async function tronReadToken(contract: string): Promise<{ symbol: string; name: string; decimals: number }> {
  const r = await tronApi<{ symbol: string; name: string; decimals: number }>('token', { contract });
  if (!Number.isInteger(r.decimals) || r.decimals < 0 || r.decimals > 36 || !r.symbol) throw new Error('This contract does not look like a TRC-20 token.');
  return r;
}

interface TronData {
  kind: 'trx' | 'trc20';
  feeLimit: string;
  note?: string;
}

const NOTE_SUN = 1_000_000n;

export async function tronPlan(opts: { asset: Asset; from: string; to: string; amount: bigint; note?: string | null }): Promise<SendPlan> {
  const more = opts.note ? { note: opts.note } : {};
  const { asset, from, to, amount } = opts;
  const est = await tronApi<{ trx: string; bandwidthSun: string; energySun: string; energy: number; newAccount: boolean; activationSun: string }>('estimate', {
    from,
    to,
    contract: asset.address,
    amount: amount.toString(),
  });
  const nativeBalance = BigInt(est.trx || '0');
  const bandwidth = BigInt(est.bandwidthSun || '0') + (opts.note ? NOTE_SUN + BigInt(opts.note.length + 4) * 1000n : 0n);
  const energy = BigInt(est.energySun || '0');
  const activation = BigInt(est.activationSun || '0');
  if (!asset.address) {
    const fee = bandwidth + activation;
    return {
      asset,
      from,
      to,
      amount,
      nativeBalance,
      fee: { gasless: false, sponsor: null, typical: fee, max: fee },
      note: activation > 0n ? 'This address is new on TRON. The network charges about 1 TRX to open it.' : null,
      data: { kind: 'trx', feeLimit: '0', ...more } satisfies TronData,
    };
  }
  const typical = bandwidth + energy;
  let feeLimit = (energy * 13n) / 10n + 1_000_000n;
  if (feeLimit < 5_000_000n) feeLimit = 5_000_000n;
  if (feeLimit > 150_000_000n) feeLimit = 150_000_000n;
  const max = bandwidth + feeLimit;
  return {
    asset,
    from,
    to,
    amount,
    nativeBalance,
    fee: { gasless: false, sponsor: null, typical, max },
    note: est.newAccount ? `The receiver has never held ${asset.symbol}, so TRON charges more energy for this first transfer.` : null,
    data: { kind: 'trc20', feeLimit: feeLimit.toString(), ...more } satisfies TronData,
  };
}

export async function tronAllowance(owner: string, contract: string, spender: string): Promise<bigint> {
  const r = await tronApi<{ amount: string }>('allowance', { owner, contract, spender });
  return BigInt(r.amount || '0');
}

export async function tronCallRaw(o: { from: string; contract: string; data: Uint8Array; value: bigint; feeLimit: bigint }): Promise<Uint8Array> {
  const ref = await tronApi<RefBlock>('block');
  const now = Date.now();
  return encodeRaw({ ref, contractType: 31, typeUrl: 'type.googleapis.com/protocol.TriggerSmartContract', parameter: encodeTrigger(o.from, o.contract, o.data, o.value), feeLimit: o.feeLimit, expiration: now + 60_000, timestamp: now });
}

export async function tronPush(raw: Uint8Array, privateKey: string): Promise<string> {
  const { txid, signature } = signRaw(raw, privateKey);
  await pushSigned(encodeSigned(raw, signature), txid);
  return txid;
}

async function pushSigned(signed: Uint8Array, txid: string): Promise<void> {
  try {
    const r = await tronApi<{ result: boolean; txid?: string; code?: string; message?: string }>('broadcast', { hex: hexlify(signed).slice(2) });
    if (!r.result) {
      if (/balance is not sufficient|BANDWITH_ERROR|insufficient/i.test(`${r.code} ${r.message}`)) throw new SendError('NO_GAS', 'There is not enough TRX to pay the network fee.');
      if (/DUP_TRANSACTION/i.test(String(r.code))) return;
      throw new SendError('FAILED', 'The TRON network did not accept this payment. Nothing was sent. Try again in a moment.');
    }
  } catch (e) {
    if (e instanceof SendError) throw e;
    throw new SendError('FAILED', e instanceof Error ? e.message : 'The payment was not sent. Try again.');
  }
  if (!txid) throw new SendError('FAILED', 'The payment was not sent. Try again.');
}

export async function tronSend(privateKey: string, plan: SendPlan): Promise<string> {
  const d = plan.data as TronData;
  const ref = await tronApi<RefBlock>('block');
  const now = Date.now();
  const raw =
    d.kind === 'trx'
      ? encodeRaw({ ref, contractType: 1, typeUrl: 'type.googleapis.com/protocol.TransferContract', parameter: encodeTransfer(plan.from, plan.to, plan.amount), expiration: now + 60_000, timestamp: now, note: d.note })
      : encodeRaw({
          ref,
          contractType: 31,
          typeUrl: 'type.googleapis.com/protocol.TriggerSmartContract',
          parameter: encodeTrigger(plan.from, plan.asset.address as string, trc20TransferData(plan.to, plan.amount)),
          feeLimit: BigInt(d.feeLimit),
          expiration: now + 60_000,
          timestamp: now,
          note: d.note,
        });
  return tronPush(raw, privateKey);
}

export async function tronStatus(txid: string): Promise<TxSight> {
  const r = await tronApi<{ status: TxState }>(`status/${encodeURIComponent(txid)}`);
  return r.status === 'pending' ? 'missing' : r.status;
}

export async function tronHistory(address: string): Promise<RemoteTx[]> {
  try {
    const r = await tronApi<{ txs: RemoteTx[] }>(`history/${encodeURIComponent(address)}`);
    return Array.isArray(r.txs) ? r.txs : [];
  } catch {
    return [];
  }
}

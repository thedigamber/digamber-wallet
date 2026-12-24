import { base58 } from '@scure/base';
import { Pack, concat, hex, le, unhex, type Bytes } from './bin';
import { blake, edPub, edSign } from './crypt';

export interface SuiRef {
  id: string;
  version: bigint;
  digest: string;
}

export type SuiInput = { pure: Uint8Array } | { object: SuiRef } | { withdraw: { amount: bigint; type: string } };
export type SuiArg = 'gas' | { input: number } | { result: number } | { nested: [number, number] };
export type SuiCommand =
  | { split: { coin: SuiArg; amounts: SuiArg[] } }
  | { merge: { into: SuiArg; from: SuiArg[] } }
  | { transfer: { objects: SuiArg[]; to: SuiArg } }
  | { call: { pkg: string; module: string; fn: string; types: string[]; args: SuiArg[] } };

export interface SuiTx {
  sender: string;
  inputs: SuiInput[];
  commands: SuiCommand[];
  payment: SuiRef[];
  price: bigint;
  budget: bigint;
  during?: { epoch: bigint; chain: string; nonce: number } | null;
}

export const SUI_TYPE = '0x2::sui::SUI';

export function suiAddr(text: string): Bytes {
  const t = text.replace(/^0x/i, '');
  if (!/^[0-9a-fA-F]{1,64}$/.test(t)) throw new Error('Bad Sui address');
  return unhex(t.padStart(64, '0'));
}

export function suiNorm(text: string): string {
  return `0x${hex(suiAddr(text))}`;
}

export function suiAddressOf(pub: Uint8Array): string {
  return `0x${hex(blake(concat([0], pub), 32))}`;
}

function split(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let at = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '<') depth += 1;
    else if (text[i] === '>') depth -= 1;
    else if (text[i] === ',' && depth === 0) {
      out.push(text.slice(at, i));
      at = i + 1;
    }
  }
  out.push(text.slice(at));
  return out.map((s) => s.trim()).filter(Boolean);
}

const PRIMS: Record<string, number> = { bool: 0, u8: 1, u64: 2, u128: 3, address: 4, signer: 5, u16: 8, u32: 9, u256: 10 };

export function typeTag(text: string): Bytes {
  const t = text.trim();
  if (t in PRIMS) return new Uint8Array([PRIMS[t]]);
  const v = /^vector<(.+)>$/.exec(t);
  if (v) return concat([6], typeTag(v[1]));
  const m = /^(0x[0-9a-fA-F]{1,64})::([A-Za-z_][A-Za-z0-9_]*)::([A-Za-z_][A-Za-z0-9_]*)(?:<(.+)>)?$/.exec(t);
  if (!m) throw new Error('Bad coin type');
  const params = m[4] ? split(m[4]) : [];
  const p = new Pack().u8(7).raw(suiAddr(m[1])).str(m[2]).str(m[3]).uleb(params.length);
  for (const x of params) p.raw(typeTag(x));
  return p.done();
}

function ref(r: SuiRef): Bytes {
  const d = base58.decode(r.digest);
  if (d.length !== 32) throw new Error('Bad object digest');
  return new Pack().raw(suiAddr(r.id)).u64(r.version).blob(d).done();
}

function arg(a: SuiArg): Bytes {
  if (a === 'gas') return new Uint8Array([0]);
  if ('input' in a) return new Pack().u8(1).u16(a.input).done();
  if ('result' in a) return new Pack().u8(2).u16(a.result).done();
  return new Pack().u8(3).u16(a.nested[0]).u16(a.nested[1]).done();
}

function args(list: SuiArg[]): Bytes {
  const p = new Pack().uleb(list.length);
  for (const a of list) p.raw(arg(a));
  return p.done();
}

export function suiTx(t: SuiTx): Bytes {
  const p = new Pack().u8(0).u8(0).uleb(t.inputs.length);
  for (const i of t.inputs) {
    if ('pure' in i) p.u8(0).blob(i.pure);
    else if ('object' in i) p.u8(1).u8(0).raw(ref(i.object));
    else p.u8(2).u8(0).u64(i.withdraw.amount).u8(0).raw(typeTag(i.withdraw.type)).u8(0);
  }
  p.uleb(t.commands.length);
  for (const c of t.commands) {
    if ('call' in c) {
      p.u8(0).raw(suiAddr(c.call.pkg)).str(c.call.module).str(c.call.fn).uleb(c.call.types.length);
      for (const x of c.call.types) p.raw(typeTag(x));
      p.raw(args(c.call.args));
    } else if ('transfer' in c) p.u8(1).raw(args(c.transfer.objects)).raw(arg(c.transfer.to));
    else if ('split' in c) p.u8(2).raw(arg(c.split.coin)).raw(args(c.split.amounts));
    else p.u8(3).raw(arg(c.merge.into)).raw(args(c.merge.from));
  }
  p.raw(suiAddr(t.sender)).uleb(t.payment.length);
  for (const r of t.payment) p.raw(ref(r));
  p.raw(suiAddr(t.sender)).u64(t.price).u64(t.budget);
  if (t.during) {
    p.u8(2).u8(1).u64(t.during.epoch).u8(1).u64(t.during.epoch + 1n).u8(0).u8(0).blob(base58.decode(t.during.chain)).u32(t.during.nonce);
  } else p.u8(0);
  return p.done();
}

export function reservation(amount: bigint, owner: string, chain: string, epoch: bigint): SuiRef {
  const key = suiAddr(owner);
  const tag = typeTag('0x2::accumulator::Key<0x2::balance::Balance<0x2::sui::SUI>>');
  const id = blake(concat([0xf0], suiAddr('0xacc'), le(key.length, 8), key, tag), 32);
  const c = base58.decode(chain);
  for (let i = 0; i < 32; i++) id[i] ^= c[i];
  const digest = new Uint8Array(32).fill(0xac);
  digest.set(le(amount, 8), 0);
  digest.set(le(epoch, 4), 8);
  return { id: `0x${hex(id)}`, version: 0n, digest: base58.encode(digest) };
}

export function suiSign(tx: Uint8Array, secret: Uint8Array): { signature: Bytes; digest: string } {
  const sig = edSign(blake(concat([0, 0, 0], tx), 32), secret);
  return { signature: concat([0], sig, edPub(secret)), digest: base58.encode(blake(concat(new TextEncoder().encode('TransactionData::'), tx), 32)) };
}

export function suiSignMessage(message: Uint8Array, secret: Uint8Array): Bytes {
  const body = new Pack().blob(message).done();
  const sig = edSign(blake(concat([3, 0, 0], body), 32), secret);
  return concat([0], sig, edPub(secret));
}

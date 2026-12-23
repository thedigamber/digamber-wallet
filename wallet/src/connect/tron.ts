import { concat, getAddress, getBytes, hexlify, keccak256, sha256, toUtf8Bytes, SigningKey } from 'ethers';
import { tronFromEvm } from '../core/keys';
import { decodeCall, type Action } from './decode';

type Wire = Map<number, Array<bigint | Uint8Array>>;

function readWire(bytes: Uint8Array): Wire {
  const out: Wire = new Map();
  let at = 0;
  const varint = (): bigint => {
    let v = 0n;
    for (let i = 0n; i < 10n; i += 1n) {
      if (at >= bytes.length) throw new Error('short');
      const b = bytes[at++];
      v |= BigInt(b & 0x7f) << (7n * i);
      if (!(b & 0x80)) return v;
    }
    throw new Error('bad number');
  };
  while (at < bytes.length) {
    const tag = Number(varint());
    const field = tag >>> 3;
    const type = tag & 7;
    if (!field) throw new Error('bad field');
    let value: bigint | Uint8Array;
    if (type === 0) value = varint();
    else if (type === 2) {
      const len = Number(varint());
      if (at + len > bytes.length) throw new Error('short');
      value = bytes.slice(at, at + len);
      at += len;
    } else throw new Error('bad type');
    const list = out.get(field);
    if (list) list.push(value);
    else out.set(field, [value]);
  }
  return out;
}

function last(w: Wire, field: number): bigint | Uint8Array | undefined {
  const list = w.get(field);
  return list?.[list.length - 1];
}

function num(w: Wire, field: number): bigint {
  const v = last(w, field);
  return typeof v === 'bigint' ? v : 0n;
}

function bytes(w: Wire, field: number): Uint8Array {
  const v = last(w, field);
  return v instanceof Uint8Array ? v : new Uint8Array(0);
}

function evmOf(raw: Uint8Array): string {
  if (raw.length !== 21 || raw[0] !== 0x41) throw new Error('bad address');
  return getAddress(hexlify(raw.slice(1)));
}

function addressOf(raw: Uint8Array): string {
  return tronFromEvm(evmOf(raw));
}

export type TronAction =
  | { type: 'send'; to: string; amount: bigint }
  | { type: 'asset'; to: string; amount: bigint; id: string }
  | { type: 'contract'; contract: string; value: bigint; action: Action }
  | { type: 'stake'; amount: bigint; on: boolean }
  | { type: 'lend'; amount: bigint; to: string; on: boolean }
  | { type: 'vote' }
  | { type: 'collect' };

export interface TronTx {
  id: string;
  rawHex: string;
  owner: string;
  action: TronAction;
  feeLimit: bigint;
  expires: number;
  body: Record<string, unknown>;
}

export class TronRefusal extends Error {}

const MAX_LIFE_MS = 26 * 60 * 60 * 1000;

function toTron(action: Action): Action {
  const t = (a: string) => tronFromEvm(a);
  switch (action.type) {
    case 'native':
      return { ...action, to: t(action.to) };
    case 'token':
      return { ...action, token: t(action.token), to: t(action.to) };
    case 'pull':
      return { ...action, token: t(action.token), from: t(action.from), to: t(action.to) };
    case 'approve':
      return { ...action, token: t(action.token), spender: t(action.spender) };
    case 'approveAll':
      return { ...action, token: t(action.token), spender: t(action.spender) };
    case 'item':
      return { ...action, token: t(action.token), from: t(action.from), to: t(action.to) };
    default:
      return action;
  }
}

export function readTronTx(input: unknown): TronTx {
  let body = input as Record<string, unknown> | null;
  if (body && typeof body === 'object' && !body.raw_data_hex && body.transaction && typeof body.transaction === 'object') body = body.transaction as Record<string, unknown>;
  const rawHex = body && typeof body.raw_data_hex === 'string' ? body.raw_data_hex.replace(/^0x/i, '').toLowerCase() : '';
  if (!body || !/^([0-9a-f]{2}){40,65536}$/.test(rawHex)) throw new Error('missing transaction');
  const raw = getBytes(`0x${rawHex}`);
  const id = sha256(raw).slice(2);
  if (typeof body.txID === 'string' && body.txID.replace(/^0x/i, '').toLowerCase() !== id) throw new TronRefusal('The payment details do not match what the app wants signed.');
  const w = readWire(raw);
  const contracts = w.get(11) ?? [];
  if (contracts.length !== 1 || !(contracts[0] instanceof Uint8Array)) throw new TronRefusal('This kind of TRON transaction is not supported.');
  const c = readWire(contracts[0]);
  const kind = Number(num(c, 1));
  const p = readWire(bytes(readWire(bytes(c, 2)), 2));
  if (num(c, 5) !== 0n) throw new TronRefusal('This transaction uses another permission of your account, so it was refused.');
  const expires = Number(num(w, 8));
  if (expires > Date.now() + MAX_LIFE_MS) throw new TronRefusal('This transaction would stay valid for too long, so it was refused.');
  let owner = addressOf(bytes(p, 1));
  let action: TronAction;
  switch (kind) {
    case 1:
      action = { type: 'send', to: addressOf(bytes(p, 2)), amount: num(p, 3) };
      break;
    case 2:
      owner = addressOf(bytes(p, 2));
      action = { type: 'asset', id: new TextDecoder().decode(bytes(p, 1)).slice(0, 40), to: addressOf(bytes(p, 3)), amount: num(p, 4) };
      break;
    case 4:
      action = { type: 'vote' };
      break;
    case 13:
    case 56:
      action = { type: 'collect' };
      break;
    case 31: {
      if (num(p, 5) !== 0n) throw new TronRefusal('This kind of TRON transaction is not supported.');
      const target = evmOf(bytes(p, 2));
      const value = num(p, 3);
      const data = bytes(p, 4);
      action = { type: 'contract', contract: tronFromEvm(target), value, action: data.length ? toTron(decodeCall(target, value, hexlify(data))) : { type: 'call', name: null, selector: '' } };
      break;
    }
    case 54:
    case 55:
      action = { type: 'stake', amount: num(p, 2), on: kind === 54 };
      break;
    case 57:
    case 58:
      action = { type: 'lend', amount: num(p, 3), to: addressOf(bytes(p, 4)), on: kind === 57 };
      break;
    case 46:
      throw new TronRefusal('This would hand control of your TRON account to someone else, so it was refused.');
    default:
      throw new TronRefusal('This kind of TRON transaction is not supported.');
  }
  return { id, rawHex, owner, action, feeLimit: num(w, 18), expires, body };
}

function compact(sig: { r: string; s: string; v: number }): string {
  return `${sig.r.slice(2)}${sig.s.slice(2)}${sig.v.toString(16).padStart(2, '0')}`;
}

export function signTronTx(tx: TronTx, privateKey: string): Record<string, unknown> {
  const signature = compact(new SigningKey(privateKey).sign(`0x${tx.id}`));
  return { ...tx.body, txID: tx.id, raw_data_hex: tx.rawHex, signature: [signature] };
}

export function signTronText(text: string, privateKey: string): string {
  const body = toUtf8Bytes(text);
  const digest = keccak256(concat([toUtf8Bytes('\x19TRON Signed Message:\n'), toUtf8Bytes(String(body.length)), body]));
  return new SigningKey(privateKey).sign(digest).serialized;
}

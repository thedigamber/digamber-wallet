import { TypedDataEncoder, concat, getAddress, getBytes, hexlify, isAddress, isHexString, keccak256, toUtf8Bytes, toUtf8String, type TypedDataField } from 'ethers';
import { base58 } from '@scure/base';
import type { EvmCall } from '../chain/evm';
import type { Addresses } from '../core/keys';
import type { AddedNetwork } from '../chain/networks';
import { SOL_CHAIN, SOL_CHAIN_OLD, TRON_CHAIN, isEvmChain } from './config';
import { decodeCall, readPermissions, type Action, type Permission } from './decode';
import { AskError } from './problem';
import type { OtherAsk } from './other/types';
import { isSolTxMessage, readSolTx, signsFor, type SolTx } from './solana';
import { TronRefusal, readTronTx, type TronTx } from './tron';

export { AskError };

export const REJECTED = { code: 4001, message: 'User rejected the request.' };

export interface SignIn {
  domain: string;
  statement: string | null;
}

export interface TypedRow {
  key: string;
  depth: number;
  value: string | null;
}

export type Ask =
  | { kind: 'message'; net: string; way: 'evm' | 'sol' | 'tron'; bytes: Uint8Array; text: string | null; signIn: SignIn | null }
  | { kind: 'typed'; chainId: number; digest: string; primaryType: string; app: string | null; contract: string | null; rows: TypedRow[]; cut: boolean; permissions: Permission[]; otherChain: number | null }
  | { kind: 'evm'; send: boolean; call: EvmCall; action: Action }
  | { kind: 'sol'; send: boolean; many: boolean; txs: SolTx[]; options: unknown }
  | { kind: 'tron'; tx: TronTx }
  | OtherAsk;

export interface NetworkAsk {
  kind: 'network';
  net: AddedNetwork;
  listed: boolean;
}

export interface AppRequest {
  chainId: string;
  method: string;
  params: unknown;
}

type Obj = Record<string, unknown>;

function obj(v: unknown): Obj {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {};
}

function list(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function bad(message: string, shown: string | null = null): AskError {
  return new AskError(-32602, message, shown);
}

function isMine(v: unknown, me: string): boolean {
  return typeof v === 'string' && isAddress(v) && getAddress(v) === getAddress(me);
}

function mustBeMine(v: unknown, me: string): void {
  if (!isMine(v, me)) throw bad('This wallet does not hold the requested address.', 'The app asked for an address that is not in this wallet.');
}

const UNSEEN = /(?![\u200C\u200D\n\t])[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}]/gu;

function readable(bytes: Uint8Array): string | null {
  let text: string;
  try {
    text = toUtf8String(bytes);
  } catch {
    return null;
  }
  const plain = text.replace(/\r\n?/g, '\n').replace(UNSEEN, '\uFFFD');
  return plain.includes('\uFFFD') && plain.split('\uFFFD').length > 1 + plain.length / 8 ? null : plain;
}

const SIGN_IN = /^(?:[a-z][a-z0-9+.-]*:\/\/)?([^\s/?#]{1,253}) wants you to sign in with your ([A-Za-z][A-Za-z0-9 -]{1,30}) account:\n([^\n]{10,120})(?:\n\n([^\n]{1,600})\n)?/;

export function readSignIn(text: string | null): (SignIn & { account: string }) | null {
  const m = text ? SIGN_IN.exec(text) : null;
  if (!m) return null;
  const statement = m[4] && !/^(URI|Version|Chain ID|Nonce): /.test(m[4]) ? m[4] : null;
  return { domain: m[1].replace(/^www\./, '').toLowerCase(), statement, account: m[3].trim() };
}

function message(way: 'evm' | 'sol' | 'tron', net: string, bytes: Uint8Array, me: string): Ask {
  if (!bytes.length) throw bad('The message is empty.', 'The app sent an empty message.');
  if (bytes.length > 64_000) throw bad('The message is too long.', 'The app sent a message that is too long to show.');
  const text = readable(bytes);
  const s = readSignIn(text);
  const same = !s || (way === 'evm' ? isMine(s.account, me) : s.account === me);
  if (!same) throw bad('The sign-in message names another account.', 'The app asked you to sign in with an account that is not in this wallet.');
  return { kind: 'message', net, way, bytes, text, signIn: s ? { domain: s.domain, statement: s.statement } : null };
}

function personal(net: string, params: unknown[], me: string): Ask {
  const [a, b] = params;
  const first = isMine(b, me) ? a : isMine(a, me) ? b : undefined;
  if (first === undefined) mustBeMine(b, me);
  if (typeof first !== 'string') throw bad('The message must be text.');
  return message('evm', net, isHexString(first) && first.length % 2 === 0 ? getBytes(first) : toUtf8Bytes(first), me);
}

const BASE = /^(.*?)((?:\[\d*\])*)$/;

function reach(types: Record<string, TypedDataField[]>, root: string): Record<string, TypedDataField[]> {
  const out: Record<string, TypedDataField[]> = {};
  const todo = [root];
  while (todo.length) {
    const name = todo.pop() as string;
    if (out[name] || !types[name]) continue;
    out[name] = types[name];
    for (const f of types[name]) todo.push((BASE.exec(f.type) as RegExpExecArray)[1]);
  }
  return out;
}

function tidy(types: Record<string, TypedDataField[]>, type: string, value: unknown): unknown {
  const m = BASE.exec(type) as RegExpExecArray;
  if (m[2]) {
    const inner = type.slice(0, type.lastIndexOf('['));
    return Array.isArray(value) ? value.map((v) => tidy(types, inner, v)) : value;
  }
  if (types[type]) {
    const v = obj(value);
    return Object.fromEntries(types[type].map((f) => [f.name, tidy(types, f.type, v[f.name])]));
  }
  if (type === 'address' && typeof value === 'string' && /^0x[0-9a-f]{40}$/i.test(value)) return getAddress(value.toLowerCase());
  if (type === 'bool') return typeof value === 'string' ? value === 'true' : Boolean(value);
  return value;
}

const DOMAIN_FIELDS: Array<[string, string]> = [
  ['name', 'string'],
  ['version', 'string'],
  ['chainId', 'uint256'],
  ['verifyingContract', 'address'],
  ['salt', 'bytes32'],
];

function readTypes(v: unknown): Record<string, TypedDataField[]> {
  const out: Record<string, TypedDataField[]> = {};
  for (const [name, fields] of Object.entries(obj(v))) {
    if (!Array.isArray(fields)) throw bad('The data types are not valid.');
    out[name] = fields.map((f) => {
      const { name: n, type } = obj(f);
      if (typeof n !== 'string' || typeof type !== 'string') throw bad('The data types are not valid.');
      return { name: n, type };
    });
  }
  return out;
}

const MAX_ROWS = 300;
const MAX_VALUE = 1200;

function show(v: unknown): string {
  const t = typeof v === 'string' ? v : typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v);
  const plain = t.replace(UNSEEN, ' ');
  return plain.length > MAX_VALUE ? `${plain.slice(0, MAX_VALUE)}...` : plain;
}

function domainChain(domain: Obj): number | null {
  const given = domain.chainId ?? domain.salt;
  if (given === undefined || given === null) return null;
  try {
    const n = BigInt(given as string | number);
    return n > 0n && n <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(n) : null;
  } catch {
    return null;
  }
}

function rowsOf(types: Record<string, TypedDataField[]>, type: string, value: unknown, depth: number, out: TypedRow[], label: string | null): void {
  if (out.length > MAX_ROWS) return;
  const m = BASE.exec(type) as RegExpExecArray;
  if (m[2] && Array.isArray(value)) {
    if (label !== null) out.push({ key: label, depth, value: value.length ? null : 'None' });
    const inner = type.slice(0, type.lastIndexOf('['));
    value.forEach((v, i) => rowsOf(types, inner, v, depth + 1, out, String(i + 1)));
    return;
  }
  if (types[type]) {
    if (label !== null) out.push({ key: label, depth, value: null });
    for (const f of types[type]) rowsOf(types, f.type, obj(value)[f.name], label === null ? depth : depth + 1, out, f.name);
    return;
  }
  out.push({ key: label ?? type, depth, value: show(value) });
}

export function readTyped(chainId: number, raw: unknown): Extract<Ask, { kind: 'typed' }> {
  let data: Obj;
  try {
    data = obj(typeof raw === 'string' ? JSON.parse(raw) : raw);
  } catch {
    throw bad('The data is not valid JSON.');
  }
  const types = readTypes(data.types);
  const primaryType = typeof data.primaryType === 'string' ? data.primaryType : '';
  const domain = obj(data.domain);
  if (!primaryType || !types[primaryType]) throw bad('The data has no main type.');
  const domainType = types.EIP712Domain ?? DOMAIN_FIELDS.filter(([n]) => domain[n] !== undefined && domain[n] !== null).map(([name, type]) => ({ name, type }));
  let digest: string;
  let message: unknown;
  try {
    const separator = domainType.length ? TypedDataEncoder.hashStruct('EIP712Domain', { EIP712Domain: domainType }, tidy({ EIP712Domain: domainType }, 'EIP712Domain', domain) as Obj) : keccak256(keccak256(toUtf8Bytes('EIP712Domain()')));
    const used = reach(types, primaryType);
    message = tidy(used, primaryType, data.message);
    digest = primaryType === 'EIP712Domain' ? keccak256(concat(['0x1901', separator])) : keccak256(concat(['0x1901', separator, TypedDataEncoder.hashStruct(primaryType, used, message as Obj)]));
  } catch {
    throw bad('The data does not match its own types.', 'The app sent data that does not add up, so there is nothing safe to sign.');
  }
  const rows: TypedRow[] = [];
  rowsOf(types, primaryType, message, 0, rows, null);
  const signed: Obj = Object.fromEntries(domainType.map((f) => [f.name, domain[f.name]]));
  const own = domainChain(signed);
  const contract = typeof signed.verifyingContract === 'string' && isAddress(signed.verifyingContract) ? getAddress(signed.verifyingContract) : null;
  return {
    kind: 'typed',
    chainId: own ?? chainId,
    digest,
    primaryType: primaryType.slice(0, 80),
    app: typeof signed.name === 'string' && signed.name.trim() ? show(signed.name).trim().slice(0, 60) : null,
    contract,
    rows: rows.slice(0, MAX_ROWS),
    cut: rows.length > MAX_ROWS,
    permissions: readPermissions(primaryType, signed, message),
    otherChain: own !== null && own !== chainId ? own : null,
  };
}

function quantity(v: unknown, name: string): bigint | null {
  if (v === undefined || v === null || v === '') return null;
  try {
    const n = typeof v === 'string' && v === '0x' ? 0n : BigInt(v as string | number);
    if (n < 0n || n >= 1n << 256n) throw new Error('range');
    return n;
  } catch {
    throw bad(`The transaction has a wrong ${name}.`);
  }
}

function transaction(chainId: number, raw: unknown, me: string): { call: EvmCall; action: Action } {
  const t = obj(raw);
  mustBeMine(t.from ?? me, me);
  if (t.authorizationList !== undefined || Number(t.type) === 4) throw bad('Account delegation is not supported.', 'This would hand control of your account to a contract, so it was refused.');
  const asked = quantity(t.chainId, 'network');
  if (asked !== null && asked !== BigInt(chainId)) throw bad('The transaction is for another network.', 'The app mixed up two networks in one request, so it was refused.');
  let to: string | null = null;
  if (typeof t.to === 'string' && t.to !== '' && t.to !== '0x') {
    if (!/^0x[0-9a-f]{40}$/i.test(t.to)) throw bad('The transaction has a wrong address.');
    to = getAddress(t.to.toLowerCase());
  }
  const pick = (v: unknown): string | null => {
    if (v === undefined || v === null || v === '') return null;
    if (typeof v !== 'string' || !isHexString(v) || v.length % 2) throw bad('The transaction has wrong data.');
    return v.toLowerCase();
  };
  const data = pick(t.data);
  const input = pick(t.input);
  if (data && input && data !== input) throw bad('The transaction has two different data fields.');
  const body = data && data !== '0x' ? data : (input ?? '0x');
  if (!to && body === '0x') throw bad('The transaction has no receiver.');
  const call: EvmCall = { chainId, from: getAddress(me), to, value: quantity(t.value, 'amount') ?? 0n, data: body, gas: quantity(t.gas ?? t.gasLimit, 'gas limit') };
  return { call, action: decodeCall(to, call.value, body) };
}

function solTx(raw: unknown, me: string): SolTx {
  if (typeof raw !== 'string') throw bad('The transaction is missing.');
  let tx: SolTx;
  try {
    tx = readSolTx(raw);
  } catch {
    throw bad('The transaction could not be read.', 'The app sent a Solana transaction that could not be read.');
  }
  if (!signsFor(tx, me)) throw bad('The transaction does not need this wallet.', 'The app sent a transaction for another Solana address.');
  return tx;
}

function solBytes(raw: unknown): Uint8Array {
  if (typeof raw !== 'string') throw bad('The message must be text.');
  try {
    return base58.decode(raw);
  } catch {
    throw bad('The message could not be read.');
  }
}

export function readAsk(req: AppRequest, addresses: Addresses): Ask {
  const { chainId, method } = req;
  if (chainId.startsWith('eip155:')) {
    if (!isEvmChain(chainId)) throw new AskError(4902, 'This network is not supported.');
    const id = Number(chainId.slice(7));
    const net = String(id);
    const p = list(req.params);
    const me = addresses.evm;
    switch (method) {
      case 'personal_sign':
        return personal(net, p, me);
      case 'eth_signTypedData':
      case 'eth_signTypedData_v3':
      case 'eth_signTypedData_v4': {
        if (Array.isArray(p[0])) throw new AskError(4200, 'This old way of signing is not supported.', 'The app uses an old way of signing that this wallet does not support.');
        const swapped = !isMine(p[0], me) && isMine(p[1], me);
        mustBeMine(swapped ? p[1] : p[0], me);
        return readTyped(id, swapped ? p[0] : p[1]);
      }
      case 'eth_sendTransaction':
      case 'eth_signTransaction':
        return { kind: 'evm', send: method === 'eth_sendTransaction', ...transaction(id, p[0], me) };
      case 'eth_sign':
        throw new AskError(4200, 'eth_sign is not supported.', 'The app asked for a blind signature. Those can empty a wallet, so it was refused.');
      default:
        throw new AskError(4200, 'This method is not supported.');
    }
  }
  if (chainId === SOL_CHAIN || chainId === SOL_CHAIN_OLD) {
    const p = obj(Array.isArray(req.params) ? req.params[0] : req.params);
    const me = addresses.sol;
    switch (method) {
      case 'solana_signMessage': {
        if (p.pubkey !== undefined && p.pubkey !== me) throw bad('This wallet does not hold the requested address.', 'The app asked for an address that is not in this wallet.');
        const bytes = solBytes(p.message);
        if (isSolTxMessage(bytes)) throw bad('A transaction cannot be signed as a message.', 'The app hid a transaction inside a message, so it was refused.');
        return message('sol', 'sol', bytes, me);
      }
      case 'solana_signTransaction':
        return { kind: 'sol', send: false, many: false, txs: [solTx(p.transaction, me)], options: null };
      case 'solana_signAndSendTransaction':
        return { kind: 'sol', send: true, many: false, txs: [solTx(p.transaction, me)], options: p.sendOptions ?? p.options ?? null };
      case 'solana_signAllTransactions': {
        const all = list(p.transactions);
        if (!all.length || all.length > 20) throw bad('Send between 1 and 20 transactions.');
        return { kind: 'sol', send: false, many: true, txs: all.map((t) => solTx(t, me)), options: null };
      }
      default:
        throw new AskError(4200, 'This method is not supported.');
    }
  }
  if (chainId === TRON_CHAIN) {
    const p = obj(Array.isArray(req.params) ? req.params[0] : req.params);
    const me = addresses.tron;
    if (p.address !== undefined && p.address !== me) throw bad('This wallet does not hold the requested address.', 'The app asked for an address that is not in this wallet.');
    if (method === 'tron_signMessage') {
      if (typeof p.message !== 'string') throw bad('The message must be text.');
      return message('tron', 'tron', toUtf8Bytes(p.message), me);
    }
    if (method === 'tron_signTransaction') {
      let tx: TronTx;
      try {
        tx = readTronTx(p.transaction);
      } catch (e) {
        if (e instanceof TronRefusal) throw bad(e.message, e.message);
        throw bad('The transaction could not be read.', 'The app sent a TRON transaction that could not be read.');
      }
      if (tx.owner !== me) throw bad('The transaction is for another address.', 'The app sent a transaction for another TRON address.');
      return { kind: 'tron', tx };
    }
    throw new AskError(4200, 'This method is not supported.');
  }
  throw new AskError(5100, 'This network is not supported.');
}

export function hexOf(bytes: Uint8Array): string {
  return hexlify(bytes);
}

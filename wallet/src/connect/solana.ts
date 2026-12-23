import { base58, base64 } from '@scure/base';
import { ed25519 } from '@noble/curves/ed25519.js';
import { SYSTEM, TOKEN, TOKEN22, shortvec, solRpc } from '../chain/sol';
import type { CoinChange, Effects } from './effects';
import { tokenAsset } from './effects';

export interface SolIx {
  program: string | null;
  accounts: Array<string | null>;
  data: Uint8Array;
}

export interface SolTx {
  signatures: Uint8Array[];
  message: Uint8Array;
  keys: string[];
  signers: number;
  readonlySigned: number;
  readonlyRest: number;
  ixs: SolIx[];
  tables: SolTable[];
}

export interface SolTable {
  key: string;
  writable: number[];
  others: number[];
}

class Reader {
  at = 0;
  constructor(private b: Uint8Array) {}
  byte(): number {
    if (this.at >= this.b.length) throw new Error('short');
    return this.b[this.at++];
  }
  take(n: number): Uint8Array {
    if (this.at + n > this.b.length) throw new Error('short');
    const out = this.b.slice(this.at, this.at + n);
    this.at += n;
    return out;
  }
  count(): number {
    let n = 0;
    for (let i = 0; i < 3; i += 1) {
      const b = this.byte();
      n |= (b & 0x7f) << (7 * i);
      if (!(b & 0x80)) return n;
    }
    throw new Error('bad count');
  }
  get rest(): number {
    return this.b.length - this.at;
  }
}

type Body = Omit<SolTx, 'signatures' | 'message'>;

function readMessage(message: Uint8Array): Body {
  const r = new Reader(message);
  let signers = r.byte();
  const versioned = (signers & 0x80) !== 0;
  if (versioned) {
    if ((signers & 0x7f) !== 0) throw new Error('unknown version');
    signers = r.byte();
  }
  const readonlySigned = r.byte();
  const readonlyRest = r.byte();
  const count = r.count();
  if (signers < 1 || signers > count || readonlySigned >= signers || readonlyRest > count - signers || count > 256) throw new Error('bad header');
  const keys = Array.from({ length: count }, () => base58.encode(r.take(32)));
  r.take(32);
  const raw = Array.from({ length: r.count() }, () => {
    const program = r.byte();
    const accounts = [...r.take(r.count())];
    return { program, accounts, data: r.take(r.count()) };
  });
  const tables = Array.from({ length: versioned ? r.count() : 0 }, () => ({ key: base58.encode(r.take(32)), writable: [...r.take(r.count())], others: [...r.take(r.count())] }));
  if (r.rest !== 0) throw new Error('extra bytes');
  const ixs = raw.map((x) => ({ program: keys[x.program] ?? null, accounts: x.accounts.map((i) => keys[i] ?? null), data: x.data }));
  return { keys, signers, readonlySigned, readonlyRest, ixs, tables };
}

export function readSolTx(text: string): SolTx {
  const wire = base64.decode(text);
  if (wire.length > 1232) throw new Error('too large');
  const r = new Reader(wire);
  const signatures = Array.from({ length: r.count() }, () => r.take(64));
  const message = wire.slice(r.at);
  const body = readMessage(message);
  if (signatures.length !== body.signers) throw new Error('signature count');
  return { signatures, message, ...body };
}

export function isSolTxMessage(bytes: Uint8Array): boolean {
  try {
    readMessage(bytes);
    return true;
  } catch {
    return false;
  }
}

export function signsFor(tx: SolTx, address: string): boolean {
  return tx.keys.slice(0, tx.signers).includes(address);
}

function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export function signSolTx(tx: SolTx, secret: Uint8Array): { transaction: string; signature: string; complete: boolean } {
  const me = base58.encode(ed25519.getPublicKey(secret));
  const slot = tx.keys.slice(0, tx.signers).indexOf(me);
  if (slot < 0) throw new Error('not a signer');
  const own = ed25519.sign(tx.message, secret);
  const signatures = tx.signatures.map((s, i) => (i === slot ? own : s));
  return {
    transaction: base64.encode(join([shortvec(signatures.length), ...signatures, tx.message])),
    signature: base58.encode(own),
    complete: signatures.every((s) => s.some((b) => b !== 0)),
  };
}

export function firstSignature(transaction: string): string {
  const r = new Reader(base64.decode(transaction));
  r.count();
  return base58.encode(r.take(64));
}

export interface SolRisk {
  kind: 'allow' | 'owner' | 'account' | 'later';
  target: string | null;
}

export function solRisks(tx: SolTx, me: string): SolRisk[] {
  const out: SolRisk[] = [];
  tx.ixs.forEach((ix, n) => {
    const d = ix.data;
    if (ix.program === SYSTEM && d.length >= 4) {
      const op = d[0] | (d[1] << 8) | (d[2] << 16) | (d[3] << 24);
      if ((op === 1 || op === 10) && ix.accounts[0] === me) out.push({ kind: 'account', target: d.length >= 36 && op === 1 ? base58.encode(d.slice(4, 36)) : null });
      if (op === 4 && n === 0) out.push({ kind: 'later', target: null });
    }
    if (ix.program === TOKEN || ix.program === TOKEN22) {
      if (d[0] === 4 && ix.accounts[2] === me) out.push({ kind: 'allow', target: ix.accounts[1] ?? null });
      if (d[0] === 13 && ix.accounts[3] === me) out.push({ kind: 'allow', target: ix.accounts[2] ?? null });
      if (d[0] === 6 && ix.accounts[1] === me && (d[1] === 2 || d[1] === 3)) out.push({ kind: 'owner', target: d[2] === 1 && d.length >= 35 ? base58.encode(d.slice(3, 35)) : null });
    }
  });
  return out;
}

interface ParsedAccount {
  lamports?: number;
  owner?: string;
  data?: { parsed?: { type?: string; info?: { mint?: string; owner?: string; delegate?: string; tokenAmount?: { amount?: string } } } };
}

const TABLE_START = 56;
const MOST_ACCOUNTS = 64;

async function tableKeys(tables: SolTable[]): Promise<string[]> {
  if (!tables.length) return [];
  const { value } = await solRpc<{ value: Array<{ data?: unknown } | null> }>('getMultipleAccounts', [tables.map((t) => t.key), { encoding: 'base64', commitment: 'confirmed' }]);
  return tables.flatMap((t, i) => {
    const data = value?.[i]?.data;
    const raw = base64.decode(Array.isArray(data) && typeof data[0] === 'string' ? data[0] : '');
    return t.writable.map((n) => {
      const at = TABLE_START + n * 32;
      if (raw.length < at + 32) throw new Error('missing table entry');
      return base58.encode(raw.slice(at, at + 32));
    });
  });
}

function writableKeys(tx: SolTx): string[] {
  return tx.keys.filter((_, i) => (i < tx.signers ? i < tx.signers - tx.readonlySigned : i < tx.keys.length - tx.readonlyRest));
}

function tokenOf(a: ParsedAccount | null | undefined, me: string): { mint: string; amount: bigint } | null {
  const info = a?.data?.parsed?.type === 'account' ? a.data.parsed.info : undefined;
  if (!info?.mint || info.owner !== me) return null;
  return { mint: info.mint, amount: BigInt(info.tokenAmount?.amount ?? '0') };
}

export interface SolPreview {
  effects: Effects | null;
  risks: SolRisk[];
  failed: boolean;
  fee: bigint | null;
  balance: bigint | null;
}

export async function previewSol(tx: SolTx, me: string): Promise<SolPreview> {
  const hidden = await tableKeys(tx.tables).catch(() => null);
  const all = [...new Set([me, ...writableKeys(tx), ...(hidden ?? [])])];
  const watch = all.slice(0, MOST_ACCOUNTS);
  const whole = hidden !== null && watch.length === all.length;
  const wire = base64.encode(join([shortvec(tx.signatures.length), ...tx.signatures, tx.message]));
  type Sim = { value: { err: unknown; accounts?: Array<ParsedAccount | null> | null } };
  const [before, sim, fee] = await Promise.all([
    solRpc<{ value: Array<ParsedAccount | null> }>('getMultipleAccounts', [watch, { encoding: 'jsonParsed', commitment: 'confirmed' }]).catch(() => null),
    solRpc<Sim>('simulateTransaction', [wire, { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed', accounts: { encoding: 'jsonParsed', addresses: watch } }]).catch(() => null),
    solRpc<{ value: number | null }>('getFeeForMessage', [base64.encode(tx.message), { commitment: 'confirmed' }]).catch(() => null),
  ]);
  const paid = typeof fee?.value === 'number' ? BigInt(fee.value) : null;
  const had = before?.value;
  const balance = had ? BigInt(had[0]?.lamports ?? 0) : null;
  const payer = tx.keys[0] === me;
  const unknown = (failed: boolean): SolPreview => ({ effects: null, risks: [], failed, fee: payer ? paid : 0n, balance });
  if (!sim?.value) return unknown(false);
  if (sim.value.err) return unknown(true);
  const after = sim.value.accounts;
  if (!whole || !had || !Array.isArray(after) || after.length !== watch.length || had.length !== watch.length) return unknown(false);
  const risks: SolRisk[] = [];
  if (after[0]?.owner && after[0].owner !== SYSTEM && had[0]?.owner !== after[0].owner) risks.push({ kind: 'account', target: after[0].owner });
  const sums = new Map<string, bigint>();
  const add = (mint: string, n: bigint) => sums.set(mint, (sums.get(mint) ?? 0n) + n);
  watch.forEach((_, i) => {
    if (i === 0) return;
    const a = tokenOf(had[i], me);
    const b = tokenOf(after[i], me);
    if (a) add(a.mint, -a.amount);
    if (b) add(b.mint, b.amount);
    const was = had[i]?.data?.parsed?.info?.delegate;
    const now = after[i]?.data?.parsed?.info?.delegate;
    if (b && now && now !== was) risks.push({ kind: 'allow', target: now });
    const heir = after[i]?.data?.parsed?.info?.owner;
    if (a && !b && heir && heir !== me) risks.push({ kind: 'owner', target: heir });
  });
  const coins: CoinChange[] = [];
  const lamports = BigInt(after[0]?.lamports ?? 0) - BigInt(had[0]?.lamports ?? 0) + (payer ? (paid ?? 0n) : 0n);
  if (lamports !== 0n) coins.push({ token: null, asset: await tokenAsset('sol', null), delta: lamports });
  for (const [mint, delta] of sums) {
    if (delta === 0n) continue;
    coins.push({ token: mint, asset: await tokenAsset('sol', mint), delta });
  }
  coins.sort((a, b) => (a.delta < 0n ? 0 : 1) - (b.delta < 0n ? 0 : 1));
  return { effects: { coins, items: [], grants: [], everything: [] }, risks, failed: false, fee: payer ? paid : 0n, balance };
}

export async function sendSolTx(transaction: string, options: unknown): Promise<string> {
  const o = (options && typeof options === 'object' ? options : {}) as { skipPreflight?: unknown; preflightCommitment?: unknown; maxRetries?: unknown; minContextSlot?: unknown };
  const levels = ['processed', 'confirmed', 'finalized'];
  return solRpc<string>('sendTransaction', [
    transaction,
    {
      encoding: 'base64',
      preflightCommitment: levels.includes(String(o.preflightCommitment)) ? o.preflightCommitment : 'confirmed',
      ...(o.skipPreflight === true ? { skipPreflight: true } : {}),
      ...(typeof o.minContextSlot === 'number' ? { minContextSlot: o.minContextSlot } : {}),
      maxRetries: 5,
    },
  ]);
}

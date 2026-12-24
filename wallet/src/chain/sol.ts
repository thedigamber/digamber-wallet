import { base58, base64 } from '@scure/base';
import { sha256 } from '@noble/hashes/sha2.js';
import { ed25519 } from '@noble/curves/ed25519.js';
import type { Asset } from './assets';
import { assetKey } from './assets';
import { SendError, type RemoteTx, type SendPlan, type TxSight } from './types';
import { apiFetch } from '../net/api';

export const SYSTEM = '11111111111111111111111111111111';
export const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN22 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
export const BUDGET = 'ComputeBudget111111111111111111111111111111';
const RENT_EMPTY = 890_880n;
const RENT_TOKEN = 2_039_280n;
const BASE_FEE = 5_000n;

let rpcId = 0;

export async function solRpc<T>(method: string, params: unknown[]): Promise<T> {
  let res: Response;
  try {
    res = await apiFetch('/api/sol', {
      method: 'POST',
      credentials: 'omit',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
    });
  } catch {
    throw new Error('Could not reach the Solana network. Check your connection.');
  }
  const j = (await res.json().catch(() => null)) as { result?: T; error?: { message?: string } } | null;
  if (!res.ok || !j) throw new Error('The Solana network did not answer. Try again in a moment.');
  if (j.error) throw new Error(j.error.message || 'Solana request failed');
  return j.result as T;
}

function u64(n: bigint): Uint8Array {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, n, true);
  return b;
}

function u32(n: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, true);
  return b;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const len = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function shortvec(n: number): Uint8Array {
  const out: number[] = [];
  let v = n;
  for (;;) {
    let b = v & 0x7f;
    v >>= 7;
    if (v === 0) {
      out.push(b);
      break;
    }
    b |= 0x80;
    out.push(b);
  }
  return new Uint8Array(out);
}

export function isOnCurve(bytes: Uint8Array): boolean {
  try {
    ed25519.Point.fromBytes(bytes, true);
    return true;
  } catch {
    return false;
  }
}

export function findProgramAddress(seeds: Uint8Array[], program: string): string {
  const pid = base58.decode(program);
  const marker = new TextEncoder().encode('ProgramDerivedAddress');
  for (let bump = 255; bump >= 0; bump--) {
    const h = sha256(concat(...seeds, new Uint8Array([bump]), pid, marker));
    if (!isOnCurve(h)) return base58.encode(h);
  }
  throw new Error('Could not derive address');
}

export function ataOf(owner: string, mint: string, tokenProgram: string): string {
  return findProgramAddress([base58.decode(owner), base58.decode(tokenProgram), base58.decode(mint)], ATA);
}

interface Meta {
  key: string;
  signer: boolean;
  writable: boolean;
}

export interface Ix {
  program: string;
  keys: Meta[];
  data: Uint8Array;
}

export function compileMessage(payer: string, ixs: Ix[], blockhash: string): Uint8Array {
  const metas = new Map<string, Meta>();
  const add = (m: Meta) => {
    const cur = metas.get(m.key);
    if (cur) {
      cur.signer = cur.signer || m.signer;
      cur.writable = cur.writable || m.writable;
    } else metas.set(m.key, { ...m });
  };
  add({ key: payer, signer: true, writable: true });
  for (const ix of ixs) {
    for (const k of ix.keys) add(k);
    add({ key: ix.program, signer: false, writable: false });
  }
  const all = [...metas.values()];
  const rank = (m: Meta) => (m.signer ? (m.writable ? 0 : 1) : m.writable ? 2 : 3);
  const sorted = [all[0], ...all.slice(1).sort((a, b) => rank(a) - rank(b))];
  const index = new Map(sorted.map((m, i) => [m.key, i]));
  const signers = sorted.filter((m) => m.signer);
  const header = new Uint8Array([signers.length, signers.filter((m) => !m.writable).length, sorted.filter((m) => !m.signer && !m.writable).length]);
  const keys = concat(shortvec(sorted.length), ...sorted.map((m) => base58.decode(m.key)));
  const ixBytes = ixs.map((ix) => {
    const accounts = ix.keys.map((k) => index.get(k.key) as number);
    return concat(new Uint8Array([index.get(ix.program) as number]), shortvec(accounts.length), new Uint8Array(accounts), shortvec(ix.data.length), ix.data);
  });
  const bh = base58.decode(blockhash);
  if (bh.length !== 32) throw new Error('Bad blockhash');
  return concat(header, keys, bh, shortvec(ixs.length), ...ixBytes);
}

export function transferIx(from: string, to: string, lamports: bigint): Ix {
  return {
    program: SYSTEM,
    keys: [
      { key: from, signer: true, writable: true },
      { key: to, signer: false, writable: true },
    ],
    data: concat(u32(2), u64(lamports)),
  };
}

export function transferCheckedIx(source: string, mint: string, dest: string, owner: string, amount: bigint, decimals: number, tokenProgram: string): Ix {
  return {
    program: tokenProgram,
    keys: [
      { key: source, signer: false, writable: true },
      { key: mint, signer: false, writable: false },
      { key: dest, signer: false, writable: true },
      { key: owner, signer: true, writable: false },
    ],
    data: concat(new Uint8Array([12]), u64(amount), new Uint8Array([decimals])),
  };
}

export function createAtaIx(payer: string, ata: string, owner: string, mint: string, tokenProgram: string): Ix {
  return {
    program: ATA,
    keys: [
      { key: payer, signer: true, writable: true },
      { key: ata, signer: false, writable: true },
      { key: owner, signer: false, writable: false },
      { key: mint, signer: false, writable: false },
      { key: SYSTEM, signer: false, writable: false },
      { key: tokenProgram, signer: false, writable: false },
    ],
    data: new Uint8Array([1]),
  };
}

export function cuLimitIx(units: number): Ix {
  return { program: BUDGET, keys: [], data: concat(new Uint8Array([2]), u32(units)) };
}

export function cuPriceIx(microLamports: bigint): Ix {
  return { program: BUDGET, keys: [], data: concat(new Uint8Array([3]), u64(microLamports)) };
}

export function signMessage(message: Uint8Array, secret: Uint8Array): { wire: Uint8Array; signature: string } {
  const sig = ed25519.sign(message, secret);
  return { wire: concat(shortvec(1), sig, message), signature: base58.encode(sig) };
}

interface TokenAccount {
  pubkey: string;
  mint: string;
  amount: bigint;
  decimals: number;
  program: string;
}

async function tokenAccounts(owner: string): Promise<TokenAccount[]> {
  type Res = { value: Array<{ pubkey: string; account: { owner: string; data: { parsed?: { info?: { mint?: string; tokenAmount?: { amount?: string; decimals?: number } } } } } }> };
  const out: TokenAccount[] = [];
  const lists = await Promise.all([TOKEN, TOKEN22].map((program) => solRpc<Res>('getTokenAccountsByOwner', [owner, { programId: program }, { encoding: 'jsonParsed', commitment: 'confirmed' }]).then((r) => ({ program, r }))));
  for (const { program, r } of lists) {
    for (const v of r.value || []) {
      const info = v.account?.data?.parsed?.info;
      if (!info?.mint || !info.tokenAmount?.amount) continue;
      try {
        out.push({ pubkey: v.pubkey, mint: info.mint, amount: BigInt(info.tokenAmount.amount), decimals: Number(info.tokenAmount.decimals ?? 0), program });
      } catch {
        continue;
      }
    }
  }
  return out;
}

export async function solBalances(owner: string, assets: Asset[]): Promise<{ balances: Map<string, bigint>; found: Array<{ mint: string; amount: bigint; decimals: number }> }> {
  const balances = new Map<string, bigint>();
  const [lamports, accounts] = await Promise.all([solRpc<{ value: number }>('getBalance', [owner, { commitment: 'confirmed' }]), tokenAccounts(owner)]);
  const byMint = new Map<string, { amount: bigint; decimals: number }>();
  for (const a of accounts) {
    const cur = byMint.get(a.mint);
    byMint.set(a.mint, { amount: (cur?.amount ?? 0n) + a.amount, decimals: a.decimals });
  }
  for (const a of assets) {
    if (!a.address) balances.set(assetKey(a), BigInt(lamports.value ?? 0));
    else balances.set(assetKey(a), byMint.get(a.address)?.amount ?? 0n);
  }
  const found = [...byMint.entries()].filter(([, v]) => v.amount > 0n).map(([mint, v]) => ({ mint, amount: v.amount, decimals: v.decimals }));
  return { balances, found };
}

export async function solReadToken(mint: string): Promise<{ decimals: number; program: string }> {
  type Res = { value: null | { owner: string; data: { parsed?: { type?: string; info?: { decimals?: number } } } } };
  const r = await solRpc<Res>('getAccountInfo', [mint, { encoding: 'jsonParsed' }]);
  const v = r.value;
  if (!v || (v.owner !== TOKEN && v.owner !== TOKEN22) || v.data?.parsed?.type !== 'mint') throw new Error('No Solana token was found at this mint address.');
  const d = Number(v.data.parsed.info?.decimals);
  if (!Number.isInteger(d) || d < 0 || d > 19) throw new Error('This token has an unusual setup and cannot be added.');
  return { decimals: d, program: v.owner };
}

async function priorityPrice(): Promise<bigint> {
  try {
    const fees = await solRpc<Array<{ prioritizationFee: number }>>('getRecentPrioritizationFees', [[]]);
    const vals = fees.map((f) => f.prioritizationFee).filter((x) => x > 0).sort((a, b) => a - b);
    if (!vals.length) return 1_000n;
    const p75 = vals[Math.min(vals.length - 1, Math.floor(vals.length * 0.75))];
    return BigInt(Math.max(1_000, Math.min(1_000_000, Math.round(p75))));
  } catch {
    return 1_000n;
  }
}

interface SolData {
  kind: 'sol' | 'token';
  units: number;
  price: string;
  source?: string;
  dest?: string;
  createAta?: boolean;
  program?: string;
  note?: string;
}

const MEMO = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';

export function memoIx(text: string): Ix {
  return { program: MEMO, keys: [], data: new TextEncoder().encode(text) };
}

export async function solPlan(opts: { asset: Asset; from: string; to: string; amount: bigint; note?: string | null }): Promise<SendPlan> {
  const more = opts.note ? { note: opts.note } : {};
  const room = opts.note ? 40_000 : 0;
  const { asset, from, to, amount } = opts;
  type Info = { value: null | { owner: string; lamports: number; data: { parsed?: { type?: string; info?: { mint?: string; owner?: string } } } } };
  const [bal, price, toInfo] = await Promise.all([solRpc<{ value: number }>('getBalance', [from, { commitment: 'confirmed' }]), priorityPrice(), solRpc<Info>('getAccountInfo', [to, { encoding: 'jsonParsed' }])]);
  const nativeBalance = BigInt(bal.value ?? 0);
  if (!asset.address) {
    const units = 1_000 + room;
    const fee = BASE_FEE + (price * BigInt(units) + 999_999n) / 1_000_000n;
    if (!toInfo.value && amount < RENT_EMPTY) throw new SendError('TOO_SMALL', 'A new Solana address needs at least 0.00089088 SOL. Send a little more.');
    const left = nativeBalance - amount - fee;
    if (left > 0n && left < RENT_EMPTY) throw new SendError('DUST', 'Send everything with Max, or leave at least 0.00089088 SOL in this wallet.');
    return { asset, from, to, amount, nativeBalance, fee: { gasless: false, sponsor: null, typical: fee, max: fee }, note: null, data: { kind: 'sol', units, price: price.toString(), ...more } satisfies SolData };
  }
  const mint = asset.address;
  const accounts = (await tokenAccounts(from)).filter((a) => a.mint === mint).sort((a, b) => (b.amount > a.amount ? 1 : -1));
  const source = accounts[0];
  if (!source || source.amount < amount) throw new SendError('TOO_MUCH', `You have less ${asset.symbol} than this amount.`);
  let dest: string;
  let createAta = false;
  const parsed = toInfo.value?.data?.parsed;
  if (toInfo.value && (toInfo.value.owner === TOKEN || toInfo.value.owner === TOKEN22) && parsed?.type === 'account') {
    if (parsed.info?.mint !== mint) throw new SendError('BAD_ADDRESS', `This address holds a different token, not ${asset.symbol}.`);
    dest = to;
  } else {
    dest = ataOf(to, mint, source.program);
    const d = await solRpc<{ value: unknown }>('getAccountInfo', [dest, { encoding: 'base64', dataSlice: { offset: 0, length: 0 } }]);
    createAta = !d.value;
  }
  const units = (createAta ? 80_000 : 40_000) + room;
  const rent = createAta ? (source.program === TOKEN ? RENT_TOKEN : RENT_TOKEN + 100_000n) : 0n;
  const fee = BASE_FEE + (price * BigInt(units) + 999_999n) / 1_000_000n + rent;
  const left = nativeBalance - fee;
  if (left < 0n) throw new SendError('NO_GAS', 'You need a little SOL to pay the network fee.');
  if (left > 0n && left < RENT_EMPTY) throw new SendError('NO_GAS', 'Keep at least 0.0009 SOL plus the fee in this wallet to send tokens.');
  return {
    asset,
    from,
    to,
    amount,
    nativeBalance,
    fee: { gasless: false, sponsor: null, typical: fee, max: fee },
    note: createAta ? `The receiver has no ${asset.symbol} account yet. About 0.002 SOL of the fee opens one for them.` : null,
    data: { kind: 'token', units, price: price.toString(), source: source.pubkey, dest, createAta, program: source.program, ...more } satisfies SolData,
  };
}

export function solMessage(plan: SendPlan, blockhash: string): Uint8Array {
  const d = plan.data as SolData;
  const ixs: Ix[] = [cuLimitIx(d.units), cuPriceIx(BigInt(d.price))];
  if (d.kind === 'sol') ixs.push(transferIx(plan.from, plan.to, plan.amount));
  else {
    if (!d.source || !d.dest || !d.program || !plan.asset.address) throw new SendError('FAILED', 'This payment could not be prepared.');
    if (d.createAta) ixs.push(createAtaIx(plan.from, d.dest, plan.to, plan.asset.address, d.program));
    ixs.push(transferCheckedIx(d.source, plan.asset.address, d.dest, plan.from, plan.amount, plan.asset.decimals, d.program));
  }
  if (d.note) ixs.push(memoIx(d.note));
  return compileMessage(plan.from, ixs, blockhash);
}

export async function solSend(secret: Uint8Array, plan: SendPlan): Promise<string> {
  const pub = base58.encode(ed25519.getPublicKey(secret));
  if (pub !== plan.from) throw new SendError('FAILED', 'This wallet cannot sign for that address.');
  const bh = await solRpc<{ value: { blockhash: string } }>('getLatestBlockhash', [{ commitment: 'confirmed' }]);
  const message = solMessage(plan, bh.value.blockhash);
  const { wire, signature } = signMessage(message, secret);
  try {
    const sent = await solRpc<string>('sendTransaction', [base64.encode(wire), { encoding: 'base64', preflightCommitment: 'confirmed', maxRetries: 5 }]);
    return typeof sent === 'string' && sent ? sent : signature;
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (/insufficient (funds|lamports)/i.test(msg)) throw new SendError('NO_GAS', 'There is not enough SOL to pay the network fee.');
    if (/rent/i.test(msg)) throw new SendError('DUST', 'Solana needs a small minimum balance on each address. Send a little more, or use Max.');
    throw new SendError('FAILED', 'The Solana network did not accept this payment. Nothing was sent. Try again in a moment.');
  }
}

export async function solStatus(signature: string): Promise<TxSight> {
  const r = await solRpc<{ value: Array<null | { err: unknown; confirmationStatus?: string }> }>('getSignatureStatuses', [[signature], { searchTransactionHistory: true }]);
  const v = r.value?.[0];
  if (!v) return 'missing';
  if (v.err) return 'failed';
  return v.confirmationStatus === 'confirmed' || v.confirmationStatus === 'finalized' ? 'done' : 'pending';
}

export async function solHistory(address: string): Promise<RemoteTx[]> {
  const res = await apiFetch(`/api/sol/history/${encodeURIComponent(address)}`, { credentials: 'omit', cache: 'no-store' });
  if (!res.ok) return [];
  const j = (await res.json().catch(() => null)) as { txs?: RemoteTx[] } | null;
  return Array.isArray(j?.txs) ? j.txs : [];
}

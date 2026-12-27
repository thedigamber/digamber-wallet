import { UpstreamError, TtlCache, firstOk, getJson } from '../out';
import { failure, json } from '../api';
import { symbolOf } from './symbols';

const METHODS = new Set([
  'getBalance',
  'getTokenAccountsByOwner',
  'getAccountInfo',
  'getMultipleAccounts',
  'getLatestBlockhash',
  'getRecentPrioritizationFees',
  'getMinimumBalanceForRentExemption',
  'getFeeForMessage',
  'getSignatureStatuses',
  'simulateTransaction',
  'sendTransaction',
]);

const UPSTREAMS = ['https://solana-rpc.publicnode.com', 'https://api.mainnet-beta.solana.com'];
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;
const MAX_PARAMS_CHARS = 8000;
const SOL_DUST = 10000n;
const LOOKED_AT = 60;
const SHOWN = 15;
const cache = new TtlCache<unknown>(2000);

type Obj = Record<string, unknown>;

function obj(v: unknown): Obj {
  return v && typeof v === 'object' ? (v as Obj) : {};
}

function list(v: unknown): Obj[] {
  return Array.isArray(v) ? (v as Obj[]) : [];
}

async function call(method: string, params: unknown[], opts: { whole?: boolean; must?: boolean } = {}): Promise<unknown> {
  return firstOk(opts.whole ? [...UPSTREAMS].reverse() : UPSTREAMS, async (url) => {
    const j = await getJson<Obj>(url, { json: { jsonrpc: '2.0', id: 1, method, params }, timeout: 15000, maxChars: 4 * 1024 * 1024 });
    if (!j || typeof j !== 'object' || Array.isArray(j)) throw new UpstreamError('bad reply');
    if (j.error) {
      const e = obj(j.error);
      const code = Number(e.code);
      const final = method === 'sendTransaction' || code === -32602 || code === -32002 || code === -32003;
      throw new UpstreamError('rpc error', 200, { code, message: String(e.message || 'Error').slice(0, 300) }, final);
    }
    if (opts.must && !j.result) throw new UpstreamError('not here');
    return j.result;
  });
}

function checkParams(method: string, params: unknown): string | null {
  if (!Array.isArray(params)) return 'Invalid params';
  if (JSON.stringify(params).length > MAX_PARAMS_CHARS) return 'Params too large';
  const p0 = params[0];
  if (['getBalance', 'getAccountInfo', 'getTokenAccountsByOwner'].includes(method) && !ADDRESS.test(String(p0 || ''))) return 'Invalid address';
  if (method === 'getMultipleAccounts' && (!Array.isArray(p0) || p0.length > 64 || !p0.every((a) => ADDRESS.test(String(a))))) return 'Invalid address';
  if (method === 'getSignatureStatuses' && (!Array.isArray(p0) || p0.length > 20 || !p0.every((s) => SIGNATURE.test(String(s))))) return 'Invalid signature';
  if (method === 'getRecentPrioritizationFees' && params.length && (!Array.isArray(p0) || p0.length > 64 || !p0.every((a) => ADDRESS.test(String(a))))) return 'Invalid address';
  if ((method === 'sendTransaction' || method === 'simulateTransaction') && (typeof p0 !== 'string' || p0.length > 1700 || !/^[A-Za-z0-9+/]+=*$/.test(p0))) return 'Invalid transaction';
  if (method === 'getTokenAccountsByOwner') {
    const f = obj(params[1]);
    if (!(ADDRESS.test(String(f.programId || '')) || ADDRESS.test(String(f.mint || '')))) return 'Invalid filter';
  }
  return null;
}

export async function solRpcRoute(body: unknown): Promise<Response> {
  const b = obj(body);
  if (!body || Array.isArray(body) || b.jsonrpc !== '2.0') return json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } }, 400);
  const id = typeof b.id === 'number' || (typeof b.id === 'string' && b.id.length <= 64) ? b.id : null;
  const method = String(b.method || '');
  if (!METHODS.has(method)) return json({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not available' } });
  const params = b.params === undefined ? [] : b.params;
  const problem = checkParams(method, params);
  if (problem) return json({ jsonrpc: '2.0', id, error: { code: -32602, message: problem } });
  try {
    return json({ jsonrpc: '2.0', id, result: await call(method, params as unknown[]) });
  } catch (err) {
    const e = err instanceof UpstreamError ? obj(err.body) : {};
    if (e.message) return json({ jsonrpc: '2.0', id, error: { code: Number(e.code) || -32603, message: String(e.message) } });
    return json({ jsonrpc: '2.0', id, error: { code: -32603, message: 'The Solana network did not answer. Try again in a moment.' } });
  }
}

function keyOf(k: unknown): string {
  if (typeof k === 'string') return k;
  const o = obj(k);
  return typeof o.pubkey === 'string' ? o.pubkey : '';
}

function units(b: Obj): { amount: bigint; decimals: number } {
  const u = obj(b.uiTokenAmount);
  return { amount: BigInt(String(u.amount || '0')), decimals: Number(u.decimals) || 0 };
}

function tokenSums(rows: unknown, owner: string): Map<string, { amount: bigint; decimals: number }> {
  const outMap = new Map<string, { amount: bigint; decimals: number }>();
  for (const b of list(rows)) {
    if (b.owner !== owner || !b.mint || !b.uiTokenAmount) continue;
    const u = units(b);
    const mint = String(b.mint);
    const prev = outMap.get(mint) || { amount: 0n, decimals: u.decimals };
    outMap.set(mint, { amount: prev.amount + u.amount, decimals: prev.decimals });
  }
  return outMap;
}

function tokenOwners(pre: unknown, post: unknown, mint: string, owner: string): Map<string, bigint> {
  const by = new Map<string, bigint>();
  for (const [rows, sign] of [
    [pre, -1n],
    [post, 1n],
  ] as Array<[unknown, bigint]>) {
    for (const b of list(rows)) {
      if (b.mint !== mint || !b.owner || b.owner === owner || !b.uiTokenAmount) continue;
      const o = String(b.owner);
      by.set(o, (by.get(o) || 0n) + sign * units(b).amount);
    }
  }
  return by;
}

async function parseTx(address: string, sig: string, raw: unknown) {
  const tx = obj(raw);
  if (!tx.meta || !tx.transaction || !obj(tx.transaction).message) return [];
  const meta = obj(tx.meta);
  const message = obj(obj(tx.transaction).message);
  const keys = (Array.isArray(message.accountKeys) ? (message.accountKeys as unknown[]) : []).map(keyOf);
  const at = tx.blockTime ? Number(tx.blockTime) * 1000 : Date.now();
  const status = meta.err ? 'failed' : 'done';
  const fee = BigInt(Number(meta.fee || 0));
  const payer = keys[0] === address;
  const items = [];
  const pre = tokenSums(meta.preTokenBalances, address);
  const post = tokenSums(meta.postTokenBalances, address);
  for (const mint of new Set([...pre.keys(), ...post.keys()])) {
    const a = pre.get(mint) || { amount: 0n, decimals: post.get(mint)?.decimals || 0 };
    const b = post.get(mint) || { amount: 0n, decimals: a.decimals };
    const delta = b.amount - a.amount;
    if (delta === 0n) continue;
    const sending = delta < 0n;
    const amount = sending ? -delta : delta;
    const decimals = b.decimals || a.decimals;
    if (!sending && decimals >= 2 && amount < 10n ** BigInt(decimals - 2)) continue;
    let counterparty: string | null = null;
    let best = 0n;
    for (const [owner, change] of tokenOwners(meta.preTokenBalances, meta.postTokenBalances, mint, address)) {
      const fits = sending ? change > 0n : change < 0n;
      const size = change < 0n ? -change : change;
      if (fits && size > best) {
        best = size;
        counterparty = owner;
      }
    }
    items.push({ hash: sig, at, asset: `sol:${mint}`, symbol: (await symbolOf('sol', mint)) || 'Token', decimals, amount: amount.toString(), out: sending, counterparty, status, fee: sending && payer ? fee.toString() : null });
  }
  if (items.length) return items;
  const idx = keys.indexOf(address);
  const preB = Array.isArray(meta.preBalances) ? (meta.preBalances as unknown[]) : null;
  const postB = Array.isArray(meta.postBalances) ? (meta.postBalances as unknown[]) : null;
  if (idx < 0 || !preB || !postB) return [];
  const bal = (arr: unknown[], i: number) => BigInt(Number(arr[i] || 0));
  const delta = bal(postB, idx) - bal(preB, idx);
  const sending = delta < 0n;
  const amount = sending ? -delta - (payer ? fee : 0n) : delta;
  if (amount <= 0n) return [];
  if (!sending && amount < SOL_DUST) return [];
  let counterparty: string | null = null;
  let best = 0n;
  keys.forEach((k, i) => {
    if (i === idx || !k) return;
    const change = bal(postB, i) - bal(preB, i);
    const fits = sending ? change > 0n : change < 0n;
    const size = change < 0n ? -change : change;
    if (fits && size > best) {
      best = size;
      counterparty = k;
    }
  });
  return [{ hash: sig, at, asset: 'sol:native', symbol: 'SOL', decimals: 9, amount: amount.toString(), out: sending, counterparty, status, fee: sending && payer ? fee.toString() : null }];
}

async function history(address: string) {
  const sigs = await call('getSignaturesForAddress', [address, { limit: LOOKED_AT, commitment: 'confirmed' }], { whole: true });
  if (!Array.isArray(sigs)) throw new UpstreamError('bad signatures');
  const picked = list(sigs)
    .filter((s) => !s.err && SIGNATURE.test(String(s.signature)))
    .slice(0, SHOWN)
    .map((s) => String(s.signature));
  const txs: unknown[] = [];
  for (let i = 0; i < picked.length; i += 5) {
    const chunk = picked.slice(i, i + 5);
    const got = await Promise.all(
      chunk.map((s) => cache.wrap(`tx:${s}`, 3600000, () => call('getTransaction', [s, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0, commitment: 'confirmed' }], { must: true })).catch(() => null)),
    );
    for (let k = 0; k < chunk.length; k += 1) {
      try {
        txs.push(...(await parseTx(address, chunk[k], got[k])));
      } catch {
        continue;
      }
    }
  }
  return txs;
}

export async function solHistoryRoute(address: string): Promise<Response> {
  if (!ADDRESS.test(address)) return failure(400, 'Invalid address', 'VALIDATION_ERROR');
  try {
    return json({ txs: await cache.wrap(`h:${address}`, 45000, () => history(address)) });
  } catch {
    return failure(502, 'The Solana network did not answer. Try again in a moment.');
  }
}

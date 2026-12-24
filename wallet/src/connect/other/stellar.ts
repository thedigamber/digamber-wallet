import { svc } from '../../net/svc';
import { stellarDecode, stellarEncode } from '../../chain/more/addr';
import { Reader, assetBytes, assetContract, networkId, readAllowed, signatureValue, type Called, type Val } from './soroban';
import { be, concat, hex, unb64, utf8 } from '../../chain/more/bin';
import { edPub, edSign, sha256 } from '../../chain/more/crypt';
import { PASS } from '../../chain/more/stellar';
import type { Asset } from '../../chain/assets';
import { loadCatalog } from '../../chain/assets';
import type { Permission } from '../decode';
import { formatAmount } from '../../chain/format';
import { refused } from '../../chain/more/common';
import { UNREADABLE, b64Of, bad, blank, coinOf, feeOf, first, plainText, shown, str, unknownMethod, withKey } from './common';
import type { Caution, Ctx, Line, Moved, OtherAsk, Speaker } from './types';

const OPS = ['Create an account', 'Payment', 'Swap', 'Trade order', 'Trade order', 'Change account settings', 'Change a trust line', 'Change a trust line', 'Close the account', 'Inflation', 'Save data', 'Skip a number', 'Trade order', 'Swap', 'Lock coins', 'Claim coins', 'Sponsor', 'Sponsor', 'Sponsor', 'Take back coins', 'Take back coins', 'Change a trust line', 'Add to a pool', 'Take from a pool', 'Contract call', 'Contract storage', 'Contract storage'];

function tail(b: Uint8Array, end: number): { start: number; count: number } {
  const u32 = (at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
  for (let k = 0; k <= 20; k += 1) {
    const start = end - 4 - 72 * k;
    if (start < 0) break;
    if (u32(start) !== k) continue;
    let fine = true;
    for (let i = 0; i < k; i += 1) if (u32(start + 8 + 72 * i) !== 64) fine = false;
    if (fine) return { start, count: k };
  }
  throw new Error('No signatures');
}

export interface Envelope {
  kind: 0 | 2 | 5;
  from: number;
  start: number;
  count: number;
  tx: Uint8Array;
  payer: string | null;
}

export function readEnvelope(b: Uint8Array): Envelope {
  const x = new Reader(b);
  const kind = x.u32();
  if (kind === 0 || kind === 2) {
    const t = tail(b, b.length);
    return { kind, from: 4, start: t.start, count: t.count, tx: b.slice(4, t.start), payer: null };
  }
  if (kind !== 5) throw new Error('Unknown envelope');
  const payer = x.muxed();
  x.i64();
  if (x.u32() !== 2) throw new Error('Unknown inner envelope');
  const outer = tail(b, b.length);
  const inner = tail(b, outer.start - 4);
  return { kind, from: x.at, start: inner.start, count: inner.count, tx: b.slice(x.at, inner.start), payer };
}

export function envelopeHash(e: Envelope): Uint8Array {
  return sha256(concat(sha256(utf8(PASS)), be(2, 4), e.kind === 0 ? be(0, 4) : [], e.tx));
}

export function signEnvelope(b: Uint8Array, e: Envelope, secret: Uint8Array): Uint8Array {
  const sig = edSign(envelopeHash(e), secret);
  const end = e.start + 4 + 72 * e.count;
  return concat(b.slice(0, e.start), be(e.count + 1, 4), b.slice(e.start + 4, end), edPub(secret).slice(28), be(64, 4), sig, b.slice(end));
}

interface Told {
  fee: bigint;
  source: string;
  moves: Array<{ token: string | null; delta: bigint }>;
  lines: Line[];
  cautions: Caution[];
  to: string | null;
  memo: string | null;
  calls: Called[];
  root: Called | null;
}

export function readStellarTx(e: Envelope, me: string): Told {
  const x = new Reader(e.tx);
  const source = e.kind === 0 ? stellarEncode(0x30, x.need(32)) : x.muxed();
  const out: Told = { fee: BigInt(x.u32()), source, moves: [], lines: [], cautions: [], to: null, memo: null, calls: [], root: null };
  x.i64();
  const cond = x.u32();
  if (e.kind === 0 ? cond === 1 : cond === 1) x.need(16);
  else if (cond === 2) {
    if (x.u32()) x.need(16);
    if (x.u32()) x.need(8);
    if (x.u32()) x.need(8);
    x.need(8);
    x.need(4);
    const extra = x.u32();
    if (extra) {
      out.cautions.push(UNREADABLE);
      return out;
    }
  }
  const memo = x.u32();
  if (memo === 1) out.memo = plainText(x.blob());
  else if (memo === 2) out.memo = BigInt.asUintN(64, x.i64()).toString();
  else if (memo === 3 || memo === 4) out.memo = hex(x.need(32));
  const n = x.u32();
  const move = (owner: string, token: string | null, delta: bigint) => {
    if (owner === me) out.moves.push({ token, delta });
  };
  for (let i = 0; i < n && i < 100; i += 1) {
    const who = x.u32() ? x.muxed() : source;
    const op = x.u32();
    if (op === 0) {
      const to = x.account();
      const amount = x.i64();
      move(who, null, -amount);
      move(to, null, amount);
      out.to ??= to;
    } else if (op === 1) {
      const to = x.muxed();
      const token = x.asset();
      const amount = x.i64();
      move(who, token, -amount);
      move(to, token, amount);
      out.to ??= to;
    } else if (op === 2 || op === 13) {
      const from = x.asset();
      const a = x.i64();
      const to = x.muxed();
      const dest = x.asset();
      const b = x.i64();
      const hops = x.u32();
      for (let k = 0; k < hops; k += 1) x.asset();
      move(who, from, -a);
      move(to, dest, b);
      if (to !== me) out.to ??= to;
    } else if (op === 3 || op === 12) {
      const sell = x.asset();
      const buy = x.asset();
      const amount = x.i64();
      const num = x.u32();
      const den = x.u32();
      const id = x.i64();
      const code = (t: string | null) => (t ? t.split('-')[0] : 'XLM');
      out.lines.push({ label: amount === 0n ? 'Cancels order' : op === 3 ? 'Sells' : 'Buys', value: amount === 0n ? id.toString() : `${formatAmount(amount, 7)} ${code(op === 3 ? sell : buy)} for ${code(op === 3 ? buy : sell)} at ${(num / den).toPrecision(6)}` });
    } else if (op === 6) {
      const kind = x.u32();
      if (kind === 3) {
        out.cautions.push(UNREADABLE);
        return out;
      }
      const code = kind === 0 ? 'XLM' : new TextDecoder().decode(x.need(kind === 1 ? 4 : 12)).replace(/\0+$/, '');
      const issuer = kind === 0 ? '' : x.account();
      const limit = x.i64();
      out.lines.push({ label: limit === 0n ? 'Turns off' : 'Turns on', value: `${code} by ${issuer.slice(0, 6)}...${issuer.slice(-6)}` });
    } else if (op === 8) {
      const to = x.muxed();
      out.to = to;
      out.cautions.push({ accept: true, text: 'This closes your Stellar account and sends all its XLM to another address.' });
    } else if (op === 10) {
      const name = plainText(x.blob()) ?? 'data';
      const value = x.u32() ? x.blob() : null;
      out.lines.push({ label: 'Saves', value: value ? `${name}: ${plainText(value) ?? hex(value)}` : name });
    } else if (op === 11) x.i64();
    else if (op === 24) {
      if (x.u32() !== 0) {
        out.lines.push({ label: 'Action', value: 'Publish a contract' });
        out.cautions.push(UNREADABLE);
        return out;
      }
      out.root = x.call();
      const n2 = x.u32();
      for (let k = 0; k < n2 && k < 200; k += 1) {
        const a = readAllowed(x);
        if (a.own ? who === me : a.who === me) out.calls.push(...a.calls);
      }
    } else if (op === 25 || op === 26) {
      x.need(4);
      if (op === 25) x.u32();
      out.lines.push({ label: 'Action', value: 'Keep a contract running' });
    } else {
      out.lines.push({ label: 'Also', value: OPS[op] ?? `Step ${op}` });
      if (op === 5) out.cautions.push({ accept: true, text: 'This can change who controls your account. Someone else could take it over.' });
      else out.cautions.push(UNREADABLE);
      if (i < n - 1) out.lines.push({ label: 'And', value: `${n - 1 - i} more steps the wallet cannot show` });
      return out;
    }
  }
  return out;
}

async function assetFor(c: Ctx, token: string | null): Promise<Asset> {
  if (!token) return coinOf(c.net);
  return (await loadCatalog('xlm')).find((a) => a.address === token) ?? { net: 'xlm', address: token, symbol: token.split('-')[0], name: token.split('-')[0], decimals: 7 };
}

async function contractAssets(c: Ctx): Promise<Map<string, Asset>> {
  const key = (account: string) => stellarDecode(account) as Uint8Array;
  const out = new Map<string, Asset>([[assetContract(assetBytes(null, key)), coinOf(c.net)]]);
  for (const a of await loadCatalog('xlm')) {
    if (!a.address || !/^[A-Za-z0-9]{1,12}-G[A-Z2-7]{55}$/.test(a.address)) continue;
    out.set(assetContract(assetBytes(a.address, key)), a);
  }
  return out;
}

function showVal(v: Val): string {
  if (v === null) return 'none';
  if (typeof v === 'object') return Array.isArray(v) ? `[${v.map(showVal).join(', ')}]` : `{ ${Object.entries(v).map(([k, x]) => `${k}: ${showVal(x)}`).join(', ')} }`;
  return String(v);
}

interface Worked {
  moves: Moved[];
  lines: Line[];
  grants: Permission[];
  cautions: Caution[];
  to: string | null;
}

async function work(c: Ctx, root: Called | null, calls: Called[]): Promise<Worked> {
  const known = await contractAssets(c);
  const sums = new Map<string, bigint>();
  const out: Worked = { moves: [], lines: [], grants: [], cautions: [], to: null };
  const big = (v: Val | undefined): bigint => (typeof v === 'bigint' ? v : 0n);
  for (const x of calls) {
    if (x.name === 'transfer' && x.args[0] === c.me && x.args[1] !== c.me) {
      sums.set(x.contract, (sums.get(x.contract) ?? 0n) - big(x.args[2]));
      if (root === x || (root && root.name === 'transfer' && root.contract === x.contract)) out.to = typeof x.args[1] === 'string' ? x.args[1] : null;
    } else if (x.name === 'burn' && x.args[0] === c.me) sums.set(x.contract, (sums.get(x.contract) ?? 0n) - big(x.args[1]));
    else if (x.name === 'approve' && x.args[0] === c.me && big(x.args[2]) > 0n) {
      const asset = known.get(x.contract);
      out.lines.push({ label: 'Can spend', value: asset ? `${formatAmount(big(x.args[2]), asset.decimals)} ${asset.symbol}` : `${big(x.args[2])} units of ${x.contract}` }, { label: 'Who', value: String(x.args[1]), mono: true });
      out.cautions.push({ accept: true, text: 'This lets another address spend these coins from your wallet later.' });
    }
  }
  for (const [contract, delta] of sums) {
    const asset = known.get(contract);
    if (delta === 0n) continue;
    if (asset) out.moves.push({ asset, delta });
    else out.lines.push({ label: 'You pay', value: `${-delta} units of ${contract}` });
  }
  if (root && root.name !== 'transfer') {
    out.lines.push({ label: 'Action', value: shown(root.name.replace(/_/g, ' '), 60) }, { label: 'Contract', value: root.contract, mono: true });
    root.args.slice(0, 6).forEach((a, i) => {
      const t = showVal(a);
      out.lines.push({ label: `Value ${i + 1}`, value: t.length > 160 ? `${t.slice(0, 160)}...` : t });
    });
    if (!out.moves.length) out.cautions.push({ accept: false, text: 'The wallet cannot check what this contract does. Go on only if you trust this app.' });
  }
  return out;
}

function same(v: unknown, me: string): void {
  const t = str(v).split(':').pop() ?? '';
  if (t && t !== me) throw bad('This wallet does not hold the requested account.', 'The app asked for an account that is not in this wallet.');
}

async function xdr(p: Record<string, unknown>, c: Ctx, send: boolean): Promise<OtherAsk> {
  same(p.account, c.me);
  let bytes: Uint8Array;
  let e: Envelope;
  let t: Told;
  try {
    bytes = unb64(str(p.xdr));
    e = readEnvelope(bytes);
    t = readStellarTx(e, c.me);
  } catch {
    throw bad('The transaction could not be read.', 'The app sent a Stellar transaction that could not be read.');
  }
  if (e.count >= 20) throw bad('The transaction has too many signatures.');
  if (e.kind === 5 && t.source !== c.me) throw bad('The inner transaction is for another account.');
  const sums = new Map<string | null, bigint>();
  for (const m of t.moves) sums.set(m.token, (sums.get(m.token) ?? 0n) + m.delta);
  const moves: Moved[] = [];
  for (const [token, delta] of sums) if (delta !== 0n) moves.push({ asset: await assetFor(c, token), delta });
  const extra = t.root ? await work(c, t.root, t.calls) : null;
  if (extra) for (const m of extra.moves) moves.push(m);
  const lines = [...t.lines, ...(extra?.lines ?? [])];
  if (t.memo) lines.push({ label: 'Memo', value: t.memo });
  if (e.payer && e.payer !== c.me) lines.push({ label: 'Fee paid by', value: e.payer, mono: true });
  const chain = 'stellar:pubnet';
  return blank(c, 'tx', {
    send,
    moves,
    to: t.to ?? extra?.to ?? null,
    lines: lines.slice(0, 14),
    fee: e.payer ? null : feeOf(c.net, t.fee, Boolean(t.root)),
    cautions: [...new Set([...t.cautions, ...(extra?.cautions ?? [])])],
    raw: str(p.xdr),
    go: (session) =>
      withKey(session, 'xlm', async (secret) => {
        const signedXDR = b64Of(signEnvelope(bytes, e, secret));
        if (!send) return { result: { signedXDR, signerAddress: `${chain}:${c.me}` }, hash: null };
        const hash = hex(envelopeHash(e));
        try {
          await svc('xlm', '/transactions', { text: `tx=${encodeURIComponent(signedXDR)}`, type: 'application/x-www-form-urlencoded' });
        } catch (err) {
          throw refused(err);
        }
        return { result: { status: 'success', tx_hash: hash, signedXDR, signerAddress: `${chain}:${c.me}`, ...(p.waitForInclusion === true ? { successful: true } : {}) }, hash };
      }),
  });
}

async function authEntry(p: Record<string, unknown>, c: Ctx): Promise<OtherAsk> {
  same(p.account, c.me);
  let bytes: Uint8Array;
  let calls: Called[];
  let nonce: bigint;
  let until: number;
  let tree: Uint8Array;
  let finish: (pub: Uint8Array, sig: Uint8Array) => Uint8Array;
  try {
    bytes = unb64(str(p.authEntry) || str(p.entryXdr));
    const r = new Reader(bytes);
    if (r.u32() === 9) {
      if (hex(r.need(32)) !== hex(networkId())) throw new Error('Other network');
      nonce = r.i64();
      until = r.u32();
      const from = r.at;
      calls = [];
      r.tree(calls);
      tree = bytes.slice(from, r.at);
      finish = (_, sig) => sig;
    } else {
      r.at = 0;
      const a = readAllowed(r);
      if (a.own || a.who !== c.me || !a.signAt) throw new Error('Other account');
      const cut = a.signAt;
      ({ calls, nonce, until } = a);
      tree = bytes.slice(a.treeAt.from, a.treeAt.to);
      finish = (pub, sig) => concat(bytes.slice(0, cut.from), signatureValue(pub, sig), bytes.slice(cut.to));
    }
    if (r.at !== bytes.length) throw new Error('Too long');
  } catch (e) {
    if (e instanceof Error && e.message === 'Other account') throw bad('This wallet does not hold the requested account.', 'The app asked for an account that is not in this wallet.');
    throw bad('The request could not be read.', 'The app sent a Stellar permission that could not be read.');
  }
  const w = await work(c, calls[0] ?? null, calls);
  return blank(c, 'tx', {
    moves: w.moves,
    to: w.to,
    lines: w.lines.slice(0, 14),
    cautions: [{ accept: false, text: 'This is a permission. The app can use it later, until it runs out.' }, ...w.cautions],
    raw: b64Of(bytes),
    go: (session) =>
      withKey(session, 'xlm', (secret) => {
        const digest = sha256(concat(be(9, 4), networkId(), be(BigInt.asUintN(64, nonce), 8), be(until, 4), tree));
        return { result: { signedAuthEntry: b64Of(finish(edPub(secret), edSign(digest, secret))), signerAddress: `stellar:pubnet:${c.me}` }, hash: null };
      }),
  });
}

export const speaker: Speaker = {
  read: async (method, params, c) => {
    const p = first(params);
    if (method === 'stellar_signAuthEntry') return authEntry(p, c);
    if (method === 'stellar_signXDR') return xdr(p, c, false);
    if (method === 'stellar_signAndSubmitXDR') return xdr(p, c, true);
    if (method === 'stellar_signMessage') {
      same(p.account, c.me);
      if (typeof p.message !== 'string' || !p.message) throw bad('The message must be text.');
      const body = p.messageEncoding === 'base64' ? unb64(p.message) : utf8(p.message);
      return blank(c, 'message', {
        text: p.messageEncoding === 'base64' ? (plainText(body) ?? hex(body)) : shown(p.message),
        go: (session) => withKey(session, 'xlm', (secret) => ({ result: { signature: b64Of(edSign(sha256(concat(utf8('Stellar Signed Message:\n'), body)), secret)), signerAddress: `stellar:pubnet:${c.me}` }, hash: null })),
      });
    }
    throw unknownMethod();
  },
};

import { svc } from '../../net/svc';
import { loadCatalog, type Asset } from '../../chain/assets';
import { formatAmount } from '../../chain/format';
import { c32Decode, c32Encode } from '../../chain/more/addr';
import { be, concat, hex, same, unhex, utf8, type Bytes } from '../../chain/more/bin';
import { big, refused } from '../../chain/more/common';
import { ecPub, ecSignRecoverable, hash160, sha256, sha512_256 } from '../../chain/more/crypt';
import { family } from '../../chain/more/stacks';
import { SendError } from '../../chain/types';
import { bad, blank, coinOf, feeOf, first, mineOnly, obj, plainText, shown, str, unknownMethod, whole, withKey } from './common';
import type { Caution, Ctx, Line, Moved, OtherAsk, Speaker } from './types';

class In {
  at = 0;
  constructor(readonly b: Uint8Array) {}
  take(n: number): Uint8Array {
    if (this.at + n > this.b.length) throw new Error('End of data');
    const v = this.b.subarray(this.at, this.at + n);
    this.at += n;
    return v;
  }
  u8(): number {
    return this.take(1)[0];
  }
  big(n: number): bigint {
    return BigInt(`0x${hex(this.take(n)) || '0'}`);
  }
  u32(): number {
    return Number(this.big(4));
  }
  name(): string {
    return new TextDecoder().decode(this.take(this.u8()));
  }
  who(named: boolean): string {
    const version = this.u8();
    const at = c32Encode(version, this.take(20));
    return named ? `${at}.${this.name()}` : at;
  }
}

export function readClarity(r: In, depth = 0): string {
  if (depth > 20) throw new Error('Too deep');
  switch (r.u8()) {
    case 0:
      return BigInt.asIntN(128, r.big(16)).toString();
    case 1:
      return r.big(16).toString();
    case 2:
      return `0x${hex(r.take(r.u32()))}`;
    case 3:
      return 'true';
    case 4:
      return 'false';
    case 5:
      return r.who(false);
    case 6:
      return r.who(true);
    case 7:
      return `ok ${readClarity(r, depth + 1)}`;
    case 8:
      return `error ${readClarity(r, depth + 1)}`;
    case 9:
      return 'none';
    case 10:
      return readClarity(r, depth + 1);
    case 11: {
      const n = r.u32();
      if (n > 2000) throw new Error('Too long');
      return `[${Array.from({ length: n }, () => readClarity(r, depth + 1)).join(', ')}]`;
    }
    case 12: {
      const n = r.u32();
      if (n > 200) throw new Error('Too long');
      return `{ ${Array.from({ length: n }, () => `${r.name()}: ${readClarity(r, depth + 1)}`).join(', ')} }`;
    }
    case 13:
    case 14:
      return shown(new TextDecoder().decode(r.take(r.u32())));
    default:
      throw new Error('Unknown value');
  }
}

function clarityText(bytes: Uint8Array): string {
  const r = new In(bytes);
  const t = readClarity(r);
  if (r.at !== bytes.length) throw new Error('Too long');
  return t;
}

function principal(text: string): Bytes {
  const [addr, name] = text.split('.');
  const d = c32Decode(addr);
  if (!d) throw new Error('Not an address');
  const head = concat([name ? 6 : 5, d.version], d.hash);
  return name ? concat(head, [utf8(name).length], utf8(name)) : head;
}

export function clarityOf(v: unknown, depth = 0): Bytes {
  if (depth > 20) throw new Error('Too deep');
  if (typeof v === 'string') return unhex(v.replace(/^0x/, ''));
  const o = obj(v);
  const n = () => BigInt(str(o.value).replace(/n$/, ''));
  const long = (kind: number, b: Uint8Array) => concat([kind], be(b.length, 4), b);
  switch (o.type) {
    case 'int':
      return concat([0], be(BigInt.asUintN(128, n()), 16));
    case 'uint':
      return concat([1], be(n(), 16));
    case 'buffer':
      return long(2, unhex(str(o.value).replace(/^0x/, '')));
    case 'true':
      return new Uint8Array([3]);
    case 'false':
      return new Uint8Array([4]);
    case 'address':
    case 'contract':
      return principal(str(o.value));
    case 'ok':
      return concat([7], clarityOf(o.value, depth + 1));
    case 'err':
      return concat([8], clarityOf(o.value, depth + 1));
    case 'none':
      return new Uint8Array([9]);
    case 'some':
      return concat([10], clarityOf(o.value, depth + 1));
    case 'list': {
      const all = Array.isArray(o.value) ? o.value : [];
      return concat([11], be(all.length, 4), ...all.map((x) => clarityOf(x, depth + 1)));
    }
    case 'tuple': {
      const all = obj(o.value);
      const keys = Object.keys(all).sort();
      return concat([12], be(keys.length, 4), ...keys.flatMap((k) => [new Uint8Array([utf8(k).length]), utf8(k), clarityOf(all[k], depth + 1)]));
    }
    case 'ascii':
      return long(13, utf8(str(o.value)));
    case 'utf8':
      return long(14, utf8(str(o.value)));
    default:
      throw new Error('Unknown value');
  }
}

interface Limit {
  who: string | null;
  code: number;
  amount: bigint;
  asset: string | null;
  item: string | null;
}

interface Call {
  contract: string;
  name: string;
  args: string[];
}

export interface StxRead {
  signer: Uint8Array;
  nonce: bigint;
  fee: bigint;
  at: { nonce: number; sig: number };
  sponsor: { from: number; to: number } | null;
  open: boolean;
  limits: Limit[];
  pay: { to: string; amount: bigint; memo: string } | null;
  call: Call | null;
  deploy: boolean;
}

export function readStacks(raw: Uint8Array): StxRead {
  const r = new In(raw);
  if (r.u8() !== 0 || r.u32() !== 1) throw new Error('Not for the main network');
  const auth = r.u8();
  if (auth !== 4 && auth !== 5) throw new Error('Unknown auth');
  if (r.u8() !== 0) throw new Error('Shared accounts are not supported');
  const signer = r.take(20).slice();
  const nonceAt = r.at;
  const nonce = r.big(8);
  const fee = r.big(8);
  if (r.u8() !== 0) throw new Error('Unknown key');
  const sigAt = r.at;
  r.take(65);
  let sponsor: StxRead['sponsor'] = null;
  if (auth === 5) {
    const from = r.at;
    const mode = r.u8();
    r.take(36);
    if (mode === 0 || mode === 2) r.take(66);
    else {
      const n = r.u32();
      for (let i = 0; i < n; i += 1) r.take(r.u8() < 2 ? 33 : 65);
      r.take(2);
    }
    sponsor = { from, to: r.at };
  }
  r.u8();
  const mode = r.u8();
  const limits: Limit[] = [];
  const count = r.u32();
  for (let i = 0; i < count; i += 1) {
    const kind = r.u8();
    const p = r.u8();
    const who = p === 1 ? null : r.who(p === 3);
    if (kind === 0) limits.push({ who, code: r.u8(), amount: r.big(8), asset: null, item: null });
    else {
      const asset = `${r.who(true)}::${r.name()}`;
      const item = kind === 2 ? readClarity(r) : null;
      limits.push({ who, code: r.u8(), amount: kind === 1 ? r.big(8) : 0n, asset, item });
    }
  }
  const out: StxRead = { signer, nonce, fee, at: { nonce: nonceAt, sig: sigAt }, sponsor, open: mode === 1, limits, pay: null, call: null, deploy: false };
  const kind = r.u8();
  if (kind === 0) {
    const to = r.who(r.u8() === 6);
    const amount = r.big(8);
    out.pay = { to, amount, memo: plainText(r.take(34).filter((x) => x)) ?? '' };
  } else if (kind === 2) {
    const contract = r.who(true);
    const name = r.name();
    const n = r.u32();
    if (n > 100) throw new Error('Too long');
    out.call = { contract, name, args: Array.from({ length: n }, () => readClarity(r)) };
  } else if (kind === 1 || kind === 6) {
    out.deploy = true;
    return out;
  } else throw new Error('Unknown payload');
  if (r.at !== raw.length) throw new Error('Too long');
  return out;
}

export function signStacks(raw: Uint8Array, t: StxRead, secret: Uint8Array): { raw: Bytes; hash: string; signature: string } {
  if (!same(hash160(ecPub(secret)), t.signer)) throw new SendError('FAILED', 'This wallet cannot sign for that address.');
  const clear = raw.slice();
  clear.fill(0, t.at.nonce, t.at.nonce + 16);
  clear.fill(0, t.at.sig, t.at.sig + 65);
  const bare = t.sponsor ? concat(clear.slice(0, t.sponsor.from), new Uint8Array(103), clear.slice(t.sponsor.to)) : clear;
  const pre = sha512_256(concat(sha512_256(bare), [4], be(t.fee, 8), be(t.nonce, 8)));
  const { rs, v } = ecSignRecoverable(pre, secret);
  const sig = concat([v], rs);
  const done = concat(raw.slice(0, t.at.sig), sig, raw.slice(t.at.sig + 65));
  return { raw: done, hash: hex(sha512_256(done)), signature: hex(sig) };
}

const CODES: Record<number, string> = { 1: '', 2: 'More than ', 3: 'At least ', 4: 'Less than ', 5: 'Up to ' };

async function tokenOf(id: string): Promise<Asset | null> {
  const listed = (await loadCatalog('stx')).find((a) => a.address === id || a.address === id.split('::')[0]);
  if (listed) return listed;
  const r = await svc<{ symbol?: string; name?: string; decimals?: number }>('stx', `/metadata/v1/ft/${id.split('::')[0]}`).catch(() => null);
  return typeof r?.decimals === 'number' && r.decimals <= 36 ? { net: 'stx', address: id, symbol: String(r.symbol || id.split('::')[1]).slice(0, 16), name: String(r.name || r.symbol || id), decimals: r.decimals } : null;
}

async function present(raw: Bytes, c: Ctx, send: boolean): Promise<OtherAsk> {
  let t: StxRead;
  try {
    t = readStacks(raw);
  } catch {
    throw bad('The transaction could not be read.', 'The app sent a Stacks transaction that could not be read.');
  }
  if (c32Encode(22, t.signer) !== c.me) throw bad('The transaction is for another address.', 'The app sent a transaction for another Stacks address.');
  if (t.deploy) throw bad('Publishing contracts is not supported.', 'This wallet does not publish contracts.');
  const coin = coinOf(c.net);
  const moves: Moved[] = [];
  const lines: Line[] = [];
  const cautions: Caution[] = [];
  if (t.pay) {
    moves.push({ asset: coin, delta: -t.pay.amount });
    if (t.pay.memo) lines.push({ label: 'Memo', value: t.pay.memo });
  }
  if (t.call) {
    lines.push({ label: 'Action', value: t.call.name }, { label: 'Contract', value: t.call.contract, mono: true });
    for (const l of t.limits) {
      const mine = l.who === null || l.who === c.me;
      if (l.item !== null) {
        lines.push({ label: mine ? (l.code === 0x10 ? 'You give' : 'You keep') : l.code === 0x10 ? 'It gives' : 'It keeps', value: `1 NFT from ${l.asset?.split('::')[1] ?? 'a collection'}` });
        continue;
      }
      const asset = l.asset ? await tokenOf(l.asset) : coin;
      const size = asset ? `${formatAmount(l.amount, asset.decimals)} ${asset.symbol}` : `${l.amount} units of ${l.asset?.split('::')[1] ?? 'a token'}`;
      if (mine && l.code === 1 && asset && l.amount > 0n) moves.push({ asset, delta: -l.amount });
      else lines.push({ label: mine ? 'You pay' : 'It pays', value: `${CODES[l.code] ?? ''}${size}` });
    }
    t.call.args.slice(0, 8).forEach((a, i) => lines.push({ label: `Value ${i + 1}`, value: a.length > 160 ? `${a.slice(0, 160)}...` : a }));
    if (t.open) cautions.push({ accept: true, text: 'This app did not limit what the contract can take from you. Go on only if you trust it.' });
  }
  if (t.fee > 5_000_000n) cautions.push({ accept: true, text: 'The network fee in this transaction is very high.' });
  return blank(c, 'tx', {
    send,
    moves,
    to: t.pay?.to ?? null,
    lines,
    fee: t.sponsor ? null : feeOf(c.net, t.fee),
    cautions,
    raw: hex(raw),
    go: (session) =>
      withKey(session, 'stx', async (secret) => {
        const s = signStacks(raw, t, secret);
        if (!send) return { result: { signature: `0x${s.signature}`, transaction: `0x${hex(s.raw)}` }, hash: null };
        try {
          await svc('stx', '/v2/transactions', { bytes: s.raw, type: 'application/octet-stream' });
        } catch (err) {
          throw refused(err);
        }
        return { result: { signature: `0x${s.signature}`, transaction: `0x${hex(s.raw)}`, txid: s.hash }, hash: `0x${s.hash}` };
      }),
  });
}

function hexParam(v: unknown): Bytes {
  const t = str(v).replace(/^0x/i, '');
  if (!t || t.length % 2 || !/^[0-9a-f]+$/i.test(t)) throw bad('The transaction must be hex.');
  return unhex(t.toLowerCase());
}

async function nonceOf(me: string): Promise<bigint> {
  const r = await svc<{ possible_next_nonce?: number }>('stx', `/extended/v1/address/${me}/nonces`);
  if (typeof r.possible_next_nonce !== 'number') throw bad('The network did not answer.', 'Stacks did not answer. Start again in the app.');
  return BigInt(r.possible_next_nonce);
}

const COMPARE: Record<string, number> = { eq: 1, gt: 2, gte: 3, lt: 4, lte: 5, sent: 0x10, 'not-sent': 0x11, 'maybe-sent': 0x12 };

function limitBytes(v: unknown): Bytes {
  if (typeof v === 'string') return unhex(v.replace(/^0x/, ''));
  const o = obj(v);
  const at = str(o.address);
  const [addr, name] = at.split('.');
  const d = at === 'origin' ? null : c32Decode(addr);
  if (at !== 'origin' && !d) throw new Error('Not an address');
  const who = d ? concat([name ? 3 : 2, d.version], d.hash, name ? concat([utf8(name).length], utf8(name)) : []) : new Uint8Array([1]);
  const code = COMPARE[str(o.condition)];
  if (code === undefined) throw new Error('Unknown condition');
  if (o.type === 'stx-postcondition') return concat([0], who, [code], be(whole(str(o.amount).replace(/n$/, '')), 8));
  const [contract, token = ''] = str(o.asset).split('::');
  const [ca, cn = ''] = contract.split('.');
  const cd = c32Decode(ca);
  if (!cd || !cn || !token) throw new Error('Not a token');
  const asset = concat([cd.version], cd.hash, [utf8(cn).length], utf8(cn), [utf8(token).length], utf8(token));
  if (o.type === 'ft-postcondition') return concat([1], who, asset, [code], be(whole(str(o.amount).replace(/n$/, '')), 8));
  if (o.type === 'nft-postcondition') return concat([2], who, asset, clarityOf(o.assetId), [code]);
  throw new Error('Unknown condition');
}

async function callContract(p: Record<string, unknown>, c: Ctx): Promise<OtherAsk> {
  const [addr, name = ''] = str(p.contract).split('.');
  const d = c32Decode(addr);
  const fn = str(p.functionName);
  if (!d || !/^[A-Za-z][\w-]{0,127}$/.test(name) || !/^[A-Za-z][\w\-!?+<>=/*]{0,127}$/.test(fn)) throw bad('The contract is not valid.');
  let payload: Bytes;
  let limits: Bytes[];
  try {
    const args = (Array.isArray(p.functionArgs) ? p.functionArgs : []).map((a) => clarityOf(a));
    args.forEach(clarityText);
    limits = (Array.isArray(p.postConditions) ? p.postConditions : []).map(limitBytes);
    payload = concat([2, d.version], d.hash, [utf8(name).length], utf8(name), [utf8(fn).length], utf8(fn), be(args.length, 4), ...args);
  } catch {
    throw bad('The contract call could not be read.', 'The app sent a contract call that could not be read.');
  }
  const open = p.postConditionMode === 'allow' || p.postConditionMode === 1;
  const nonce = await nonceOf(c.me);
  const make = (fee: bigint) => concat([0], be(1, 4), [4, 0], hash160Of(c.me), be(nonce, 8), be(fee, 8), [0], new Uint8Array(65), [3, open ? 1 : 2], be(limits.length, 4), ...limits, payload);
  const size = make(0n).length;
  const e = await svc<{ estimations?: Array<{ fee?: number }> }>('stx', '/v2/fees/transaction', { json: { transaction_payload: hex(payload), estimated_len: size } }).catch(() => null);
  const guess = big(e?.estimations?.[1]?.fee ?? e?.estimations?.[0]?.fee ?? 0);
  const fee = p.fee !== undefined && /^\d{1,9}n?$/.test(str(p.fee)) ? BigInt(str(p.fee).replace(/n$/, '')) : guess > 0n ? (guess > 1_000_000n ? 1_000_000n : guess < 1_000n ? 1_000n : guess) : 20_000n;
  return present(make(fee), c, true);
}

function hash160Of(me: string): Bytes {
  const d = c32Decode(me);
  if (!d) throw bad('The address is not valid.');
  return d.hash;
}

async function transfer(p: Record<string, unknown>, c: Ctx): Promise<OtherAsk> {
  mineOnly(p.sender, c.me);
  const to = str(p.recipient);
  if (!c32Decode(to.split('.')[0])) throw bad('The receiving address is not valid.', 'The app gave an address that is not a Stacks address.');
  const amount = whole(p.amount);
  if (amount <= 0n) throw bad('The amount is not valid.');
  const memo = str(p.memo);
  if (utf8(memo).length > 34) throw bad('The memo is too long.', 'A Stacks memo can be up to 34 letters.');
  const nonce = await nonceOf(c.me);
  const plan = await family.plan({ net: c.net, asset: coinOf(c.net), from: c.me, to, amount, max: false, memo }).catch((e: unknown) => {
    throw bad(e instanceof SendError ? e.message : 'The payment could not be prepared.', e instanceof SendError ? e.message : null);
  });
  const m = new Uint8Array(34);
  m.set(utf8(memo));
  return present(concat([0], be(1, 4), [4, 0], hash160Of(c.me), be(nonce, 8), be(plan.fee.typical, 8), [0], new Uint8Array(65), [3, 2], be(0, 4), [0], principal(to), be(amount, 8), m), c, true);
}

export function stacksTextHash(text: string): Bytes {
  const b = utf8(text);
  const n = b.length;
  const size = n < 0xfd ? [n] : n <= 0xffff ? [0xfd, n & 255, n >> 8] : [0xfe, n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
  return sha256(concat(utf8('\x17Stacks Signed Message:\n'), size, b)) as Bytes;
}

function signText(c: Ctx, text: string, digest: Uint8Array): OtherAsk {
  return blank(c, 'message', {
    text,
    go: (session) =>
      withKey(session, 'stx', (secret) => {
        const { rs, v } = ecSignRecoverable(digest, secret);
        return { result: { signature: `0x${hex(concat(rs, [v]))}`, publicKey: `0x${hex(ecPub(secret))}` }, hash: null };
      }),
  });
}

function structured(p: Record<string, unknown>, c: Ctx): OtherAsk {
  try {
    const domain = clarityOf(p.domain);
    const message = clarityOf(p.message);
    const text = `${clarityText(domain)}\n\n${clarityText(message)}`;
    if (domain[0] !== 12) throw new Error('Not a tuple');
    return signText(c, shown(text), sha256(concat(utf8('SIP018'), sha256(domain), sha256(message))));
  } catch {
    throw bad('The data could not be read.', 'The app sent data that does not add up, so there is nothing safe to sign.');
  }
}

export const speaker: Speaker = {
  quiet: (method, c) => (method === 'stx_getAddresses' || method === 'stx_getAccounts' ? c.pub().then((pub) => ({ addresses: [{ symbol: 'STX', address: c.me, publicKey: hex(pub) }] })) : null),
  props: async (c) => ({ stacks_getAddresses: JSON.stringify([{ symbol: 'STX', address: c.me, publicKey: hex(await c.pub()) }]) }),
  read: async (method, params, c) => {
    const p = first(params);
    if (p.network !== undefined && p.network !== null && str(p.network) !== 'mainnet' && !str(obj(p.network).chainId || '1').match(/^(1|0x1)$/)) throw bad('Only the main network is supported.', 'The app asked for a Stacks test network.');
    mineOnly(p.address, c.me);
    switch (method) {
      case 'stx_transferStx':
        return transfer(p, c);
      case 'stx_signTransaction':
        return present(hexParam(p.transaction), c, p.broadcast === true);
      case 'stx_callContract':
        return callContract(p, c);
      case 'stx_signStructuredMessage':
        return structured(p, c);
      case 'stx_signMessage':
        if (p.messageType === 'structured') return structured(p, c);
        if (typeof p.message !== 'string' || !p.message) throw bad('The message must be text.');
        return signText(c, shown(p.message), stacksTextHash(p.message));
      default:
        throw unknownMethod();
    }
  },
};

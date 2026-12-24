import { be, concat, hex, unhex, utf8, type Bytes } from './bin';
import { ecPub, ecSignDer, hash160, sha512 } from './crypt';
import { xrpDecode, xrpEncode } from './addr';

export interface XrpToken {
  currency: string;
  issuer: string;
}

export type XrpAmount = bigint | { currency: string; issuer: string; value: string };

export function xrpCurrency(code: string): Bytes {
  if (/^[0-9A-Fa-f]{40}$/.test(code)) return unhex(code);
  if (!/^[\x21-\x7e]{3}$/.test(code) || code === 'XRP') throw new Error('Bad currency code');
  const out = new Uint8Array(20);
  out.set(utf8(code), 12);
  return out;
}

export function xrpValue(value: string): Bytes {
  const m = /^(-?)(\d{1,60})(?:\.(\d{1,60}))?(?:e([+-]?\d{1,3}))?$/i.exec(value);
  if (!m) throw new Error('Bad amount');
  let mant = BigInt(m[2] + (m[3] ?? ''));
  let exp = Number(m[4] ?? 0) - (m[3]?.length ?? 0);
  if (mant === 0n) return be(1n << 63n, 8);
  while (mant < 1000000000000000n) {
    mant *= 10n;
    exp -= 1;
  }
  while (mant > 9999999999999999n) {
    mant /= 10n;
    exp += 1;
  }
  if (exp < -96 || exp > 80) throw new Error('Bad amount');
  return be((1n << 63n) | ((m[1] ? 0n : 1n) << 62n) | (BigInt(exp + 97) << 54n) | mant, 8);
}

export function xrpAmountBytes(a: XrpAmount): Bytes {
  if (typeof a === 'bigint') {
    if (a < 0n || a > 100000000000000000n) throw new Error('Bad amount');
    return be(0x4000000000000000n | a, 8);
  }
  return concat(xrpValue(a.value), xrpCurrency(a.currency), account(a.issuer));
}

function account(address: string): Bytes {
  const b = xrpDecode(address);
  if (!b) throw new Error('This is not an XRP Ledger address.');
  return b;
}

export function xrpVl(b: Uint8Array): Bytes {
  if (b.length <= 192) return concat([b.length], b);
  if (b.length <= 12480) {
    const n = b.length - 193;
    return concat([193 + (n >> 8), n & 255], b);
  }
  throw new Error('Field too long');
}

export interface XrpPathStep {
  account?: string;
  currency?: string;
  issuer?: string;
}

export interface XrpTx {
  type: 'Payment' | 'TrustSet';
  account: string;
  sequence: number;
  fee: bigint;
  lastLedger: number;
  flags?: number;
  destination?: string;
  tag?: number | null;
  amount?: XrpAmount;
  sendMax?: XrpAmount;
  deliverMin?: XrpAmount;
  limit?: XrpAmount;
  paths?: XrpPathStep[][];
  memo?: string | null;
}

const TYPES = { Payment: 0, TrustSet: 20 } as const;

export function xrpPaths(list: XrpPathStep[][]): Bytes {
  const out: Uint8Array[] = [];
  list.forEach((p, i) => {
    if (i) out.push(new Uint8Array([0xff]));
    for (const s of p) {
      const kind = (s.account ? 1 : 0) | (s.currency ? 16 : 0) | (s.issuer ? 32 : 0);
      out.push(new Uint8Array([kind]));
      if (s.account) out.push(account(s.account));
      if (s.currency) out.push(s.currency === 'XRP' ? new Uint8Array(20) : xrpCurrency(s.currency));
      if (s.issuer) out.push(account(s.issuer));
    }
  });
  out.push(new Uint8Array([0]));
  return concat(...out);
}

function encode(t: XrpTx, pub: Uint8Array, sig: Uint8Array | null): Bytes {
  const p: Array<Uint8Array | number[]> = [];
  p.push([0x12], be(TYPES[t.type], 2));
  p.push([0x22], be(t.flags ?? 0, 4));
  p.push([0x24], be(t.sequence, 4));
  if (t.tag !== undefined && t.tag !== null) p.push([0x2e], be(t.tag, 4));
  p.push([0x20, 0x1b], be(t.lastLedger, 4));
  if (t.amount !== undefined) p.push([0x61], xrpAmountBytes(t.amount));
  if (t.limit !== undefined) p.push([0x63], xrpAmountBytes(t.limit));
  p.push([0x68], xrpAmountBytes(t.fee));
  if (t.sendMax !== undefined) p.push([0x69], xrpAmountBytes(t.sendMax));
  if (t.deliverMin !== undefined) p.push([0x6a], xrpAmountBytes(t.deliverMin));
  p.push([0x73], xrpVl(pub));
  if (sig) p.push([0x74], xrpVl(sig));
  p.push([0x81], xrpVl(account(t.account)));
  if (t.destination) p.push([0x83], xrpVl(account(t.destination)));
  if (t.memo) p.push([0xf9, 0xea, 0x7d], xrpVl(utf8(t.memo)), [0xe1, 0xf1]);
  if (t.paths?.length) p.push([0x01, 0x12], xrpPaths(t.paths));
  return concat(...p);
}

export function xrpHalf(b: Uint8Array): Bytes {
  return sha512(b).slice(0, 32) as Bytes;
}

export function xrpAddressOf(pub: Uint8Array): string {
  return xrpEncode(hash160(pub));
}

export function xrpSign(t: XrpTx, secret: Uint8Array): { blob: string; hash: string } {
  const pub = ecPub(secret);
  if (xrpAddressOf(pub) !== t.account) throw new Error('This wallet cannot sign for that address.');
  const sig = ecSignDer(xrpHalf(concat([0x53, 0x54, 0x58, 0x00], encode(t, pub, null))), secret);
  const blob = encode(t, pub, sig);
  return { blob: hex(blob).toUpperCase(), hash: hex(xrpHalf(concat([0x54, 0x58, 0x4e, 0x00], blob))).toUpperCase() };
}

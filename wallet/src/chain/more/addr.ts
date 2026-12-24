import { base32nopad, base58, base58xrp, base64url, bech32 } from '@scure/base';
import { getAddress } from 'ethers';
import { b58check } from '../../core/keys';
import { concat, same, unb64, unhex, utf8, type Bytes } from './bin';
import { blake, checksummed, crc16, doubleSha, sha256, sha512_256 } from './crypt';

const xrpCheck = {
  encode: (b: Uint8Array): string => base58xrp.encode(checksummed(b)),
  decode: (t: string): Bytes => {
    const b = base58xrp.decode(t);
    const body = b.slice(0, -4) as Bytes;
    if (b.length < 5 || !same(doubleSha(body).slice(0, 4), b.slice(-4))) throw new Error('Bad checksum');
    return body;
  },
};
const LOWER32 = {
  encode: (b: Uint8Array): string => base32nopad.encode(b).toLowerCase(),
  decode: (t: string): Bytes => base32nopad.decode(t.toUpperCase()) as Bytes,
};
const B58 = /^[1-9A-HJ-NP-Za-km-z]+$/;

function attempt<T>(fn: () => T | null): T | null {
  try {
    return fn();
  } catch {
    return null;
  }
}

export interface TonAddress {
  wc: number;
  hash: Bytes;
  bounce: boolean;
}

export function tonParse(text: string): TonAddress | null {
  return attempt(() => {
    const raw = /^(-1|0):([0-9a-fA-F]{64})$/.exec(text);
    if (raw) return { wc: Number(raw[1]), hash: unhex(raw[2]), bounce: true };
    if (!/^[A-Za-z0-9_+/-]{48}$/.test(text)) return null;
    const b = unb64(text);
    if (b.length !== 36) return null;
    const crc = crc16(b.subarray(0, 34));
    if (b[34] !== crc >> 8 || b[35] !== (crc & 0xff)) return null;
    if (b[0] !== 0x11 && b[0] !== 0x51) return null;
    const wc = b[1] === 0xff ? -1 : b[1];
    if (wc !== 0 && wc !== -1) return null;
    return { wc, hash: b.slice(2, 34) as Bytes, bounce: b[0] === 0x11 };
  });
}

export function tonText(a: { wc: number; hash: Uint8Array }, bounce: boolean): string {
  const body = concat([bounce ? 0x11 : 0x51, a.wc & 0xff], a.hash);
  const crc = crc16(body);
  return base64url.encode(concat(body, [crc >> 8, crc & 0xff]));
}

export function xrpEncode(hash: Uint8Array): string {
  return xrpCheck.encode(concat([0], hash));
}

export function xrpDecode(text: string): Bytes | null {
  return attempt(() => {
    if (!/^r[1-9A-HJ-NP-Za-km-z]{24,34}$/.test(text)) return null;
    const b = xrpCheck.decode(text);
    return b.length === 21 && b[0] === 0 ? (b.slice(1) as Bytes) : null;
  });
}

export function xrpXAddress(text: string): { address: string; tag: number | null } | null {
  return attempt(() => {
    if (!/^X[1-9A-HJ-NP-Za-km-z]{40,55}$/.test(text)) return null;
    const b = xrpCheck.decode(text);
    if (b.length !== 31 || b[0] !== 0x05 || b[1] !== 0x44) return null;
    const flag = b[22];
    if (flag > 1) return null;
    const tag = b[23] + b[24] * 0x100 + b[25] * 0x10000 + b[26] * 0x1000000;
    if (b.slice(27).some((x) => x !== 0) || (flag === 0 && tag !== 0)) return null;
    return { address: xrpEncode(b.slice(2, 22)), tag: flag === 1 ? tag : null };
  });
}

export function bech(prefix: string, data: Uint8Array): string {
  return bech32.encode(prefix, bech32.toWords(data), 200);
}

export function unbech(prefix: string, text: string, sizes: number[]): Bytes | null {
  return attempt(() => {
    const low = text.toLowerCase();
    if (text !== low || !low.startsWith(`${prefix}1`)) return null;
    const d = bech32.decode(low as `${string}1${string}`, 200);
    if (d.prefix !== prefix) return null;
    const b = bech32.fromWords(d.words) as Bytes;
    return sizes.includes(b.length) ? b : null;
  });
}

export function stellarEncode(version: number, data: Uint8Array): string {
  const body = concat([version], data);
  const crc = crc16(body);
  return base32nopad.encode(concat(body, [crc & 0xff, crc >> 8]));
}

export function stellarDecode(text: string): Bytes | null {
  return attempt(() => {
    if (!/^G[A-Z2-7]{55}$/.test(text)) return null;
    const b = base32nopad.decode(text);
    const crc = crc16(b.subarray(0, 33));
    return b.length === 35 && b[0] === 0x30 && b[33] === (crc & 0xff) && b[34] === crc >> 8 ? (b.slice(1, 33) as Bytes) : null;
  });
}

export function algoEncode(pub: Uint8Array): string {
  return base32nopad.encode(concat(pub, sha512_256(pub).slice(28)));
}

export function algoDecode(text: string): Bytes | null {
  return attempt(() => {
    if (!/^[A-Z2-7]{58}$/.test(text)) return null;
    const b = base32nopad.decode(text);
    if (b.length !== 36) return null;
    const pub = b.slice(0, 32) as Bytes;
    return same(sha512_256(pub).slice(28), b.slice(32)) ? pub : null;
  });
}

const TZ: Record<string, { head: number[]; tag: number[]; tail: number[] }> = {
  tz1: { head: [6, 161, 159], tag: [0, 0], tail: [] },
  tz2: { head: [6, 161, 161], tag: [0, 1], tail: [] },
  tz3: { head: [6, 161, 164], tag: [0, 2], tail: [] },
  tz4: { head: [6, 161, 166], tag: [0, 3], tail: [] },
  KT1: { head: [2, 90, 121], tag: [1], tail: [0] },
};

export function tezosEncode(pub: Uint8Array): string {
  return b58check.encode(concat(TZ.tz1.head, blake(pub, 20)));
}

export function tezosDecode(text: string): { contract: Bytes; hash: Bytes; kind: string } | null {
  return attempt(() => {
    if (!/^(tz[1-4]|KT1)[1-9A-HJ-NP-Za-km-z]{33}$/.test(text)) return null;
    const kind = text.slice(0, 3);
    const t = TZ[kind];
    const b = b58check.decode(text);
    if (b.length !== 23 || !same(b.slice(0, 3), new Uint8Array(t.head))) return null;
    const hash = b.slice(3) as Bytes;
    return { kind, hash, contract: concat(t.tag, hash, t.tail) };
  });
}

export function filEncode(protocol: number, payload: Uint8Array): string {
  return `f${protocol}${LOWER32.encode(concat(payload, blake(concat([protocol], payload), 4)))}`;
}

export function filDecode(text: string): Bytes | null {
  return attempt(() => {
    const evm = /^0x[0-9a-fA-F]{40}$/.test(text) ? getAddress(text) : null;
    if (evm) {
      const b = unhex(evm);
      return b.slice(0, 12).every((x, i) => x === (i === 0 ? 0xff : 0)) ? null : concat([4, 10], b);
    }
    const m = /^f([123])([a-z2-7]{30,90})$/.exec(text);
    if (m) {
      const p = Number(m[1]);
      const b = LOWER32.decode(m[2]);
      const payload = b.slice(0, b.length - 4) as Bytes;
      if (payload.length !== (p === 3 ? 48 : 20)) return null;
      return same(blake(concat([p], payload), 4), b.slice(b.length - 4)) ? concat([p], payload) : null;
    }
    const d = /^f410f([a-z2-7]{30,60})$/.exec(text);
    if (d) {
      const b = LOWER32.decode(d[1]);
      const payload = b.slice(0, b.length - 4) as Bytes;
      if (payload.length !== 20) return null;
      const full = concat([4, 10], payload);
      return same(blake(full, 4), b.slice(b.length - 4)) ? full : null;
    }
    return null;
  });
}

const SS58PRE = utf8('SS58PRE');

export function ss58Encode(prefix: number, pub: Uint8Array): string {
  const head = prefix < 64 ? [prefix] : [((prefix & 0xfc) >> 2) | 0x40, (prefix >> 8) | ((prefix & 3) << 6)];
  const body = concat(head, pub);
  return base58.encode(concat(body, blake(concat(SS58PRE, body), 64).slice(0, 2)));
}

export function ss58Decode(text: string): { prefix: number; pub: Bytes } | null {
  return attempt(() => {
    if (!B58.test(text) || text.length < 45 || text.length > 50) return null;
    const b = base58.decode(text);
    const two = b[0] >= 64;
    if (b[0] >= 128) return null;
    const at = two ? 2 : 1;
    if (b.length !== at + 34) return null;
    const body = b.slice(0, b.length - 2);
    if (!same(blake(concat(SS58PRE, body), 64).slice(0, 2), b.slice(b.length - 2))) return null;
    const prefix = two ? ((b[0] & 0x3f) << 2) | (b[1] >> 6) | ((b[1] & 0x3f) << 8) : b[0];
    return { prefix, pub: b.slice(at, at + 32) as Bytes };
  });
}

const CASH = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';

function cashMod(values: number[]): bigint {
  const gen = [0x98f2bc8e61n, 0x79b76d99e2n, 0xf33e5fb3c4n, 0xae2eabe2a8n, 0x1e4f43e470n];
  let c = 1n;
  for (const v of values) {
    const top = c >> 35n;
    c = ((c & 0x07ffffffffn) << 5n) ^ BigInt(v);
    for (let i = 0; i < 5; i++) if ((top >> BigInt(i)) & 1n) c ^= gen[i];
  }
  return c ^ 1n;
}

export function cashEncode(prefix: string, version: number, data: Uint8Array): string {
  const head = [...prefix].map((c) => c.charCodeAt(0) & 31);
  const words = bech32.toWords(concat([version], data));
  const sum = cashMod([...head, 0, ...words, 0, 0, 0, 0, 0, 0, 0, 0]);
  const tail: number[] = [];
  for (let i = 0; i < 8; i++) tail.push(Number((sum >> BigInt(5 * (7 - i))) & 31n));
  return `${prefix}:${[...words, ...tail].map((w) => CASH[w]).join('')}`;
}

export function cashDecode(prefix: string, text: string): { version: number; data: Bytes } | null {
  return attempt(() => {
    let t = text;
    if (t === t.toUpperCase()) t = t.toLowerCase();
    if (t !== t.toLowerCase()) return null;
    const body = t.startsWith(`${prefix}:`) ? t.slice(prefix.length + 1) : t;
    if (!/^[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{30,120}$/.test(body)) return null;
    const words = [...body].map((c) => CASH.indexOf(c));
    const head = [...prefix].map((c) => c.charCodeAt(0) & 31);
    if (cashMod([...head, 0, ...words]) !== 0n) return null;
    const b = bech32.fromWords(words.slice(0, -8)) as Bytes;
    return { version: b[0], data: b.slice(1) as Bytes };
  });
}

export function cardanoDecode(text: string): Bytes | null {
  return attempt(() => {
    if (/^addr1[02-9ac-hj-np-z]{50,110}$/.test(text)) {
      const d = bech32.decode(text as `${string}1${string}`, 150);
      const b = bech32.fromWords(d.words) as Bytes;
      const kind = b[0] >> 4;
      if ((b[0] & 15) !== 1) return null;
      if (kind <= 3) return b.length === 57 ? b : null;
      if (kind === 6 || kind === 7) return b.length === 29 ? b : null;
      return null;
    }
    if (/^(Ae2|DdzFF)[1-9A-HJ-NP-Za-km-z]{50,110}$/.test(text)) {
      const b = base58.decode(text) as Bytes;
      return b[0] === 0x82 && b[1] === 0xd8 && b[2] === 0x18 ? b : null;
    }
    return null;
  });
}

const C32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function c32Encode(version: number, hash: Uint8Array): string {
  const check = sha256(sha256(concat([version], hash))).slice(0, 4);
  let v = 0n;
  const data = concat(hash, check);
  for (const x of data) v = (v << 8n) | BigInt(x);
  let s = '';
  while (v > 0n) {
    s = C32[Number(v & 31n)] + s;
    v >>= 5n;
  }
  for (const x of data) {
    if (x !== 0) break;
    s = `0${s}`;
  }
  return `S${C32[version]}${s}`;
}

export function c32Decode(text: string): { version: number; hash: Bytes } | null {
  return attempt(() => {
    const t = text.toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1');
    if (!/^S[0-9A-HJKMNP-TV-Z]{28,41}$/.test(t)) return null;
    const version = C32.indexOf(t[1]);
    let v = 0n;
    for (const c of t.slice(2)) v = (v << 5n) | BigInt(C32.indexOf(c));
    const b = new Uint8Array(24);
    for (let i = 23; i >= 0; i--) {
      b[i] = Number(v & 0xffn);
      v >>= 8n;
    }
    if (v !== 0n) return null;
    const hash = b.slice(0, 20) as Bytes;
    if (!same(sha256(sha256(concat([version], hash))).slice(0, 4), b.slice(20))) return null;
    return c32Encode(version, hash) === t ? { version, hash } : null;
  });
}

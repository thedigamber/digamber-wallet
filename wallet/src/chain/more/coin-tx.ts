import { blake2b } from '@noble/hashes/blake2.js';
import { b58check } from '../../core/keys';
import { cashDecode, cashEncode } from './addr';
import { compactSize, concat, hex, le, unhex, utf8, type Bytes } from './bin';
import { doubleSha, ecPub, ecSignDer, hash160 } from './crypt';

export type CoinKind = 'bch' | 'dash' | 'zec';

export interface CoinIn {
  txid: string;
  vout: number;
  value: bigint;
}

export interface CoinOut {
  script: Uint8Array;
  value: bigint;
}

export interface CoinTx {
  kind: CoinKind;
  ins: CoinIn[];
  outs: CoinOut[];
  branch?: number;
}

export function p2pkh(hash: Uint8Array): Bytes {
  return concat([0x76, 0xa9, 0x14], hash, [0x88, 0xac]);
}

function p2sh(hash: Uint8Array): Bytes {
  return concat([0xa9, 0x14], hash, [0x87]);
}

export function opReturn(message: string): Bytes {
  const b = utf8(message);
  if (b.length > 220) throw new Error('Message too long');
  return b.length < 76 ? concat([0x6a, b.length], b) : concat([0x6a, 0x4c, b.length], b);
}

const HEADS: Record<'dash' | 'zec', { pkh: number[]; sh: number[] }> = { dash: { pkh: [0x4c], sh: [0x10] }, zec: { pkh: [0x1c, 0xb8], sh: [0x1c, 0xbd] } };

function based(kind: 'dash' | 'zec', text: string): Bytes | null {
  try {
    const b = b58check.decode(text);
    const h = HEADS[kind];
    const n = h.pkh.length;
    if (b.length !== n + 20) return null;
    const hash = b.slice(n) as Bytes;
    if (h.pkh.every((x, i) => b[i] === x)) return p2pkh(hash);
    if (h.sh.every((x, i) => b[i] === x)) return p2sh(hash);
    return null;
  } catch {
    return null;
  }
}

export function coinScript(kind: CoinKind, text: string): Bytes | null {
  if (kind !== 'bch') return based(kind, text);
  const c = cashDecode('bitcoincash', text);
  if (c && c.data.length === 20) {
    const type = c.version >> 3;
    if (type === 0 || type === 2) return p2pkh(c.data);
    if (type === 1 || type === 3) return p2sh(c.data);
    return null;
  }
  if (c && c.data.length === 32 && c.version === 0x0b) return concat([0xaa, 0x20], c.data, [0x87]);
  try {
    const b = b58check.decode(text);
    if (b.length !== 21) return null;
    return b[0] === 0 ? p2pkh(b.slice(1)) : b[0] === 5 ? p2sh(b.slice(1)) : null;
  } catch {
    return null;
  }
}

export function coinNormal(kind: CoinKind, text: string): string | null {
  const t = text.trim();
  if (!coinScript(kind, t)) return null;
  if (kind !== 'bch') return t;
  const low = t.toLowerCase();
  if (cashDecode('bitcoincash', t)) return low.startsWith('bitcoincash:') ? low : `bitcoincash:${low}`;
  const b = b58check.decode(t);
  return cashEncode('bitcoincash', b[0] === 0 ? 0 : 8, b.slice(1));
}

export function coinAddressOf(kind: CoinKind, pub: Uint8Array): string {
  const h = hash160(pub);
  return kind === 'bch' ? cashEncode('bitcoincash', 0, h) : b58check.encode(concat(HEADS[kind].pkh, h));
}

function outpoint(i: CoinIn): Bytes {
  return concat(unhex(i.txid).reverse(), le(i.vout, 4));
}

const SEQ = new Uint8Array([0xfd, 0xff, 0xff, 0xff]);

function outs(list: CoinOut[]): Bytes {
  return concat(...list.map((o) => concat(le(o.value, 8), compactSize(o.script.length), o.script)));
}

function tagged(tag: string | Uint8Array, data: Uint8Array): Bytes {
  return blake2b(data, { dkLen: 32, personalization: typeof tag === 'string' ? utf8(tag) : tag }) as Bytes;
}

const ZHEAD = concat(le(0x80000005, 4), le(0x26a7270a, 4));

function zecDigest(t: CoinTx, script: Uint8Array, at: number | null): Bytes {
  const branch = le(t.branch ?? 0, 4);
  const prevouts = tagged('ZTxIdPrevoutHash', concat(...t.ins.map(outpoint)));
  const sequence = tagged('ZTxIdSequencHash', concat(...t.ins.map(() => SEQ)));
  const outputs = tagged('ZTxIdOutputsHash', outs(t.outs));
  let clear: Bytes;
  if (at === null) clear = tagged('ZTxIdTranspaHash', concat(prevouts, sequence, outputs));
  else {
    const one = t.ins[at];
    const amounts = tagged('ZTxTrAmountsHash', concat(...t.ins.map((i) => le(i.value, 8))));
    const scripts = tagged('ZTxTrScriptsHash', concat(...t.ins.map(() => concat(compactSize(script.length), script))));
    const txin = tagged('Zcash___TxInHash', concat(outpoint(one), le(one.value, 8), compactSize(script.length), script, SEQ));
    clear = tagged('ZTxIdTranspaHash', concat([1], prevouts, amounts, scripts, sequence, outputs, txin));
  }
  const head = tagged('ZTxIdHeadersHash', concat(ZHEAD, branch, le(0, 4), le(0, 4)));
  const none = new Uint8Array(0);
  return tagged(concat(utf8('ZcashTxHash_'), branch), concat(head, clear, tagged('ZTxIdSaplingHash', none), tagged('ZTxIdOrchardHash', none)));
}

function bchDigest(t: CoinTx, script: Uint8Array, at: number): Bytes {
  const one = t.ins[at];
  return doubleSha(
    concat(
      le(2, 4),
      doubleSha(concat(...t.ins.map(outpoint))),
      doubleSha(concat(...t.ins.map(() => SEQ))),
      outpoint(one),
      compactSize(script.length),
      script,
      le(one.value, 8),
      SEQ,
      doubleSha(outs(t.outs)),
      le(0, 4),
      le(0x41, 4),
    ),
  );
}

function plainDigest(t: CoinTx, script: Uint8Array, at: number): Bytes {
  const ins = t.ins.map((i, k) => concat(outpoint(i), k === at ? concat(compactSize(script.length), script) : [0], SEQ));
  return doubleSha(concat(le(2, 4), compactSize(t.ins.length), ...ins, compactSize(t.outs.length), outs(t.outs), le(0, 4), le(1, 4)));
}

export function coinSign(t: CoinTx, secret: Uint8Array): { raw: string; txid: string } {
  const pub = ecPub(secret);
  const script = p2pkh(hash160(pub));
  const type = t.kind === 'bch' ? 0x41 : 1;
  const signed = t.ins.map((i, at) => {
    const digest = t.kind === 'bch' ? bchDigest(t, script, at) : t.kind === 'zec' ? zecDigest(t, script, at) : plainDigest(t, script, at);
    const sig = concat(ecSignDer(digest, secret), [type]);
    const unlock = concat([sig.length], sig, [pub.length], pub);
    return concat(outpoint(i), compactSize(unlock.length), unlock, SEQ);
  });
  const middle = concat(compactSize(t.ins.length), ...signed, compactSize(t.outs.length), outs(t.outs));
  if (t.kind === 'zec') return { raw: hex(concat(ZHEAD, le(t.branch ?? 0, 4), le(0, 4), le(0, 4), middle, [0, 0, 0])), txid: hex(zecDigest(t, script, null).reverse()) };
  const raw = concat(le(2, 4), middle, le(0, 4));
  return { raw: hex(raw), txid: hex(doubleSha(raw).reverse()) };
}

export function coinSize(ins: number, outBytes: number): number {
  return 10 + ins * 148 + outBytes;
}

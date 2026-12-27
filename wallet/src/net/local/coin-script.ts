import { cashDecode, cashEncode } from '../../chain/more/addr';
import { concat, hex, same, unhex, type Bytes } from '../../chain/more/bin';
import { doubleSha, hash160, sha256 } from '../../chain/more/crypt';
import { b58check } from '../../core/keys';
import { UpstreamError } from '../out';

export interface CoinSpec {
  tls: string[];
  wss: string[];
  pkh: string;
  sh: string;
  cash?: string;
  genesis?: string;
  mark?: { height: number; hash: string };
  clock: number;
  late: number;
  ripe: number;
}

export interface TxIn {
  txid: string;
  vout: number;
  script: Bytes;
}

export interface TxOut {
  value: bigint;
  script: Bytes;
}

export interface RawTx {
  ins: TxIn[];
  outs: TxOut[];
  reward: boolean;
  branch: string | null;
  plain: boolean;
}

const MOST_ENDS = 20_000;
const ZCASH_NEW = 5;
const ZCASH_PARTS = 7;
const CLEAR_PART = 0;
const REWARD_PART = 1;
const NOWHERE = /^0{64}$/;

const p2pkh = (h: Uint8Array): Bytes => concat([0x76, 0xa9, 0x14], h, [0x88, 0xac]);
const p2sh = (h: Uint8Array): Bytes => concat([0xa9, 0x14], h, [0x87]);

export function scriptOf(c: CoinSpec, address: string): Bytes | null {
  if (c.cash) {
    const a = cashDecode(c.cash, address);
    if (a) {
      const type = a.version >> 3;
      if (a.data.length === 32) return a.version === 0x0b || a.version === 0x1b ? concat([0xaa, 0x20], a.data, [0x87]) : null;
      if (a.data.length !== 20 || (a.version & 7) !== 0) return null;
      if (type === 0 || type === 2) return p2pkh(a.data);
      return type === 1 || type === 3 ? p2sh(a.data) : null;
    }
  }
  try {
    const b = b58check.decode(address);
    const size = c.pkh.length / 2;
    if (b.length !== size + 20) return null;
    const head = hex(b.slice(0, size));
    if (head === c.pkh) return p2pkh(b.slice(size));
    return head === c.sh ? p2sh(b.slice(size)) : null;
  } catch {
    return null;
  }
}

function nameOf(c: CoinSpec, kind: 'pkh' | 'sh', hash: Uint8Array): string {
  if (c.cash) return cashEncode(c.cash, hash.length === 32 ? 0x0b : kind === 'pkh' ? 0 : 8, hash);
  return b58check.encode(concat(unhex(c[kind]), hash));
}

function view(b: Uint8Array): DataView {
  return new DataView(b.buffer, b.byteOffset, b.byteLength);
}

function withoutToken(s: Bytes): Bytes {
  if (s[0] !== 0xef || s.length < 35) return s;
  const flags = s[33];
  let at = 34;
  const skip = (): number => {
    const x = s[at];
    const v = view(s);
    let out = x;
    let n = 0;
    if (x === 0xfd) [n, out] = [2, v.getUint16(at + 1, true)];
    else if (x === 0xfe) [n, out] = [4, v.getUint32(at + 1, true)];
    else if (x === 0xff) [n, out] = [8, Number(v.getBigUint64(at + 1, true))];
    at += 1 + n;
    return out;
  };
  try {
    if (flags & 0x40) at += skip();
    if (flags & 0x10) skip();
  } catch {
    return s;
  }
  return at <= s.length ? (s.slice(at) as Bytes) : s;
}

export function addressOf(c: CoinSpec, script: Bytes): string | null {
  const s = c.cash ? withoutToken(script) : script;
  if (s.length === 25 && same(s.slice(0, 3), new Uint8Array([0x76, 0xa9, 0x14])) && s[23] === 0x88 && s[24] === 0xac) return nameOf(c, 'pkh', s.slice(3, 23));
  if (s.length === 23 && s[0] === 0xa9 && s[1] === 0x14 && s[22] === 0x87) return nameOf(c, 'sh', s.slice(2, 22));
  if (c.cash && s.length === 35 && s[0] === 0xaa && s[1] === 0x20 && s[34] === 0x87) return nameOf(c, 'sh', s.slice(2, 34));
  return null;
}

export function spenderOf(c: CoinSpec, script: Bytes): string | null {
  const pushes: Uint8Array[] = [];
  let at = 0;
  while (at < script.length) {
    const op = script[at];
    at += 1;
    let n = op;
    if (op === 0x4c) {
      n = script[at] ?? Number.MAX_SAFE_INTEGER;
      at += 1;
    } else if (op === 0x4d) {
      n = at + 2 <= script.length ? view(script).getUint16(at, true) : 0;
      at += 2;
    } else if (op > 0x4d) n = 0;
    if (at + n > script.length) return null;
    pushes.push(script.slice(at, at + n));
    at += n;
  }
  const last = pushes[pushes.length - 1];
  if (!last || pushes.length < 2) return null;
  const key = (last.length === 33 && (last[0] === 2 || last[0] === 3)) || (last.length === 65 && last[0] === 4);
  if (pushes.length === 2 && key) return nameOf(c, 'pkh', hash160(last));
  return last.length > 2 ? nameOf(c, 'sh', hash160(last)) : null;
}

export function flipped(b: Uint8Array): string {
  return hex(Uint8Array.from(b).reverse());
}

const bad = () => new UpstreamError('bad transaction');

class Reader {
  private readonly v: DataView;
  private at = 0;

  constructor(private readonly b: Uint8Array) {
    this.v = view(b);
  }

  take(n: number): number {
    if (n < 0 || this.at + n > this.b.length) throw bad();
    const from = this.at;
    this.at += n;
    return from;
  }

  cut(n: number): Bytes {
    const from = this.take(n);
    return this.b.slice(from, from + n) as Bytes;
  }

  u32(): number {
    return this.v.getUint32(this.take(4), true);
  }

  u64(): bigint {
    return this.v.getBigUint64(this.take(8), true);
  }

  size(): number {
    const x = this.b[this.take(1)];
    if (x < 0xfd) return x;
    if (x === 0xfd) return this.v.getUint16(this.take(2), true);
    if (x === 0xfe) return this.u32();
    const n = this.u64();
    if (n > 0xffffffffn) throw bad();
    return Number(n);
  }

  list<T>(one: (r: Reader) => T): T[] {
    const n = this.size();
    if (n > MOST_ENDS) throw bad();
    const out: T[] = [];
    for (let i = 0; i < n; i += 1) out.push(one(this));
    return out;
  }

  bytes(): Bytes {
    return this.cut(this.size());
  }
}

const pointOf = (r: Reader) => ({ txid: flipped(r.cut(32)), vout: r.u32() });
const outOf = (r: Reader): TxOut => ({ value: r.u64(), script: r.bytes() });

function inOf(r: Reader): TxIn {
  const point = pointOf(r);
  const script = r.bytes();
  r.take(4);
  return { ...point, script };
}

function partOf(r: Reader) {
  const [kind, variant] = [r.size(), r.size()];
  return { kind, variant, data: r.bytes() };
}

function readParts(r: Reader): Pick<RawTx, 'ins' | 'outs' | 'reward'> {
  r.list((x) => [x.size(), x.size(), x.take(8)]);
  const [effects, proofs] = [r.list(partOf), r.list(partOf)];
  const reward = effects.some((p) => p.kind === REWARD_PART);
  const clear = effects.find((p) => p.kind === CLEAR_PART && p.variant === 0);
  if (!clear) return { ins: [], outs: [], reward };
  const c = new Reader(clear.data);
  const points = c.list((x) => {
    const point = pointOf(x);
    x.take(4);
    return point;
  });
  const outs = c.list(outOf);
  const proof = proofs.find((p) => p.kind === CLEAR_PART && p.variant === 0);
  const s = new Reader(proof ? proof.data : new Uint8Array(0));
  const ins = points.map((point) => {
    s.bytes();
    return { ...point, script: s.bytes() };
  });
  return { ins, outs, reward };
}

function startOf(b: Uint8Array) {
  if (b.length < 10) throw bad();
  const v = view(b);
  const head = v.getUint32(0, true);
  const version = head & 0x7fffffff;
  const zcash = head > 0x7fffffff;
  const fresh = zcash && version >= ZCASH_NEW;
  if (fresh && b.length < 12) throw bad();
  return { version, zcash, branch: fresh ? v.getUint32(8, true).toString(16).padStart(8, '0') : null, plain: !fresh };
}

export function readTx(text: string): RawTx {
  const b = unhex(text);
  const { version, zcash, branch, plain } = startOf(b);
  const r = new Reader(b);
  if (zcash && version > ZCASH_PARTS) return { ins: [], outs: [], reward: false, branch, plain };
  r.take(!zcash ? 4 : version === ZCASH_PARTS ? 16 : version >= ZCASH_NEW ? 20 : 8);
  if (zcash && version === ZCASH_PARTS) return { ...readParts(r), branch, plain };
  const [ins, outs] = [r.list(inOf), r.list(outOf)];
  return { ins, outs, reward: ins.length === 1 && NOWHERE.test(ins[0].txid), branch, plain };
}

export const txidOf = (text: string): string => flipped(doubleSha(unhex(text)));
export const listKey = (script: Uint8Array): string => flipped(sha256(script));
export const blockId = (header: string): string => flipped(doubleSha(unhex(header.slice(0, 160))));

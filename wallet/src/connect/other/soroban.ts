import { stellarEncode } from '../../chain/more/addr';
import { be, concat, hex, utf8, type Bytes } from '../../chain/more/bin';
import { sha256 } from '../../chain/more/crypt';
import { PASS } from '../../chain/more/stellar';
import { plainText } from './common';

export type Val = string | bigint | boolean | null | Val[] | { [k: string]: Val };

export interface Called {
  contract: string;
  name: string;
  args: Val[];
}

export class Reader {
  at = 0;
  constructor(readonly b: Uint8Array) {}
  need(n: number): Uint8Array {
    if (this.at + n > this.b.length) throw new Error('End of data');
    const v = this.b.subarray(this.at, this.at + n);
    this.at += n;
    return v;
  }
  u32(): number {
    const v = this.need(4);
    return ((v[0] << 24) | (v[1] << 16) | (v[2] << 8) | v[3]) >>> 0;
  }
  big(n: number, signed = false): bigint {
    const v = BigInt(`0x${hex(this.need(n))}`);
    return signed ? BigInt.asIntN(n * 8, v) : v;
  }
  i64(): bigint {
    return this.big(8, true);
  }
  blob(): Uint8Array {
    const n = this.u32();
    const v = this.need(n);
    this.need((4 - (n % 4)) % 4);
    return v;
  }
  text(): string {
    return plainText(this.blob()) ?? '';
  }
  list<T>(read: () => T, most = 5000): T[] {
    const n = this.u32();
    if (n > most) throw new Error('Too long');
    return Array.from({ length: n }, read);
  }
  account(): string {
    if (this.u32() !== 0) throw new Error('Unknown key');
    return stellarEncode(0x30, this.need(32));
  }
  muxed(): string {
    const kind = this.u32();
    if (kind === 0x100) this.need(8);
    else if (kind !== 0) throw new Error('Unknown account');
    return stellarEncode(0x30, this.need(32));
  }
  asset(): string | null {
    const kind = this.u32();
    if (kind === 0) return null;
    if (kind !== 1 && kind !== 2) throw new Error('Unknown asset');
    const code = new TextDecoder().decode(this.need(kind === 1 ? 4 : 12)).replace(/\0+$/, '');
    return `${code}-${this.account()}`;
  }
  party(): string {
    switch (this.u32()) {
      case 0:
        return this.account();
      case 1:
        return stellarEncode(0x10, this.need(32));
      case 2:
        this.need(8);
        return stellarEncode(0x30, this.need(32));
      case 3:
        this.u32();
        return `balance ${hex(this.need(32))}`;
      case 4:
        return `pool ${hex(this.need(32))}`;
      default:
        throw new Error('Unknown address');
    }
  }
  val(depth = 0): Val {
    if (depth > 40) throw new Error('Too deep');
    const kind = this.u32();
    switch (kind) {
      case 0:
        return this.u32() === 1;
      case 1:
        return null;
      case 2:
        this.need(8);
        return 'error';
      case 3:
        return BigInt(this.u32());
      case 4:
        return this.big(4, true);
      case 5:
      case 7:
      case 8:
        return this.big(8);
      case 6:
        return this.i64();
      case 9:
        return this.big(16);
      case 10:
        return this.big(16, true);
      case 11:
        return this.big(32);
      case 12:
        return this.big(32, true);
      case 13:
        return `0x${hex(this.blob())}`;
      case 14:
      case 15:
        return this.text();
      case 16:
        return this.u32() ? this.list(() => this.val(depth + 1)) : null;
      case 17: {
        if (!this.u32()) return null;
        const out: { [k: string]: Val } = {};
        for (const [k, v] of this.list(() => [this.val(depth + 1), this.val(depth + 1)] as const)) out[typeof k === 'string' ? k : String(k)] = v;
        return out;
      }
      case 18:
        return this.party();
      case 20:
        return null;
      case 21:
        return this.i64();
      default:
        throw new Error('Unknown value');
    }
  }
  call(): Called {
    return { contract: this.party(), name: this.text(), args: this.list(() => this.val()) };
  }
  tree(out: Called[], depth = 0): void {
    if (depth > 20) throw new Error('Too deep');
    if (this.u32() !== 0) throw new Error('Unknown step');
    out.push(this.call());
    const n = this.u32();
    if (n > 500) throw new Error('Too long');
    for (let i = 0; i < n; i += 1) this.tree(out, depth + 1);
  }
}

export interface Allowed {
  own: boolean;
  who: string | null;
  nonce: bigint;
  until: number;
  signAt: { from: number; to: number } | null;
  treeAt: { from: number; to: number };
  calls: Called[];
}

export function readAllowed(r: Reader): Allowed {
  const kind = r.u32();
  let who: string | null = null;
  let nonce = 0n;
  let until = 0;
  let signAt: Allowed['signAt'] = null;
  if (kind === 1) {
    who = r.party();
    nonce = r.i64();
    until = r.u32();
    const from = r.at;
    r.val();
    signAt = { from, to: r.at };
  } else if (kind !== 0) throw new Error('Unknown credentials');
  const from = r.at;
  const calls: Called[] = [];
  r.tree(calls);
  return { own: kind === 0, who, nonce, until, signAt, treeAt: { from, to: r.at }, calls };
}

export function networkId(): Bytes {
  return sha256(utf8(PASS)) as Bytes;
}

export function assetContract(asset: Uint8Array): string {
  return stellarEncode(0x10, sha256(concat(be(8, 4), networkId(), be(1, 4), asset)));
}

export function assetBytes(token: string | null, key: (account: string) => Uint8Array): Bytes {
  if (!token) return be(0, 4);
  const [code, issuer] = token.split('-');
  const size = code.length <= 4 ? 4 : 12;
  const c = new Uint8Array(size);
  c.set(utf8(code));
  return concat(be(size === 4 ? 1 : 2, 4), c, be(0, 4), key(issuer));
}

function padded(b: Uint8Array): Bytes {
  return concat(be(b.length, 4), b, new Uint8Array((4 - (b.length % 4)) % 4));
}

export function signatureValue(pub: Uint8Array, sig: Uint8Array): Bytes {
  const entry = (name: string, v: Uint8Array) => concat(be(15, 4), padded(utf8(name)), be(13, 4), padded(v));
  return concat(be(16, 4), be(1, 4), be(1, 4), be(17, 4), be(1, 4), be(2, 4), entry('public_key', pub), entry('signature', sig));
}

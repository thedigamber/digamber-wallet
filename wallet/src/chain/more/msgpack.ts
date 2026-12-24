import { be, concat, utf8, type Bytes } from './bin';

export type Packed = bigint | number | boolean | string | Uint8Array | Packed[] | { [k: string]: Packed };

function num(v: bigint): Bytes {
  if (v < 0n || v >= 1n << 64n) throw new Error('Bad number');
  if (v < 128n) return be(v, 1);
  if (v < 256n) return concat([0xcc], be(v, 1));
  if (v < 65536n) return concat([0xcd], be(v, 2));
  if (v < 4294967296n) return concat([0xce], be(v, 4));
  return concat([0xcf], be(v, 8));
}

export function pack(v: Packed): Bytes {
  if (typeof v === 'bigint' || typeof v === 'number') return num(BigInt(v));
  if (typeof v === 'boolean') return new Uint8Array([v ? 0xc3 : 0xc2]);
  if (typeof v === 'string') {
    const b = utf8(v);
    return concat(b.length < 32 ? [0xa0 | b.length] : b.length < 256 ? [0xd9, b.length] : concat([0xda], be(b.length, 2)), b);
  }
  if (v instanceof Uint8Array) return concat(v.length < 256 ? [0xc4, v.length] : v.length < 65536 ? concat([0xc5], be(v.length, 2)) : concat([0xc6], be(v.length, 4)), v);
  if (Array.isArray(v)) return concat(v.length < 16 ? [0x90 | v.length] : concat([0xdc], be(v.length, 2)), ...v.map(pack));
  const keys = Object.keys(v).sort();
  return concat(keys.length < 16 ? [0x80 | keys.length] : concat([0xde], be(keys.length, 2)), ...keys.flatMap((k) => [pack(k), pack(v[k])]));
}

export function unpack(b: Uint8Array): Packed {
  let at = 0;
  const take = (n: number): Bytes => {
    if (at + n > b.length) throw new Error('End of data');
    const v = b.slice(at, at + n) as Bytes;
    at += n;
    return v;
  };
  const int = (n: number): bigint => take(n).reduce((s, x) => (s << 8n) | BigInt(x), 0n);
  const read = (depth: number): Packed => {
    if (depth > 12) throw new Error('Too deep');
    const t = take(1)[0];
    const text = (n: number) => new TextDecoder('utf-8', { fatal: true }).decode(take(n));
    const list = (n: number) => Array.from({ length: n }, () => read(depth + 1));
    const map = (n: number) => {
      const o: { [k: string]: Packed } = {};
      for (let i = 0; i < n; i += 1) {
        const k = read(depth + 1);
        if (typeof k !== 'string' || Object.hasOwn(o, k) || k === '__proto__') throw new Error('Bad key');
        o[k] = read(depth + 1);
      }
      return o;
    };
    if (t < 0x80) return BigInt(t);
    if (t < 0x90) return map(t & 15);
    if (t < 0xa0) return list(t & 15);
    if (t < 0xc0) return text(t & 31);
    switch (t) {
      case 0xc2:
        return false;
      case 0xc3:
        return true;
      case 0xc4:
        return take(Number(int(1)));
      case 0xc5:
        return take(Number(int(2)));
      case 0xc6:
        return take(Number(int(4)));
      case 0xcc:
        return int(1);
      case 0xcd:
        return int(2);
      case 0xce:
        return int(4);
      case 0xcf:
        return int(8);
      case 0xd9:
        return text(Number(int(1)));
      case 0xda:
        return text(Number(int(2)));
      case 0xdc:
        return list(Number(int(2)));
      case 0xde:
        return map(Number(int(2)));
      default:
        throw new Error('Unknown type');
    }
  };
  const v = read(0);
  if (at !== b.length) throw new Error('Too long');
  return v;
}

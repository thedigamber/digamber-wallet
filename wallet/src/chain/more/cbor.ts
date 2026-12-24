import { be, concat, utf8, type Bytes } from './bin';

export type Cbor = bigint | number | string | boolean | null | Uint8Array | Cbor[] | CborMap | CborTag | CborRaw;

export class CborMap {
  constructor(readonly entries: Array<[Cbor, Cbor]>) {}
}

export class CborTag {
  constructor(
    readonly tag: number,
    readonly value: Cbor,
  ) {}
}

export class CborRaw {
  constructor(readonly bytes: Uint8Array) {}
}

function head(major: number, n: bigint): Bytes {
  const m = major << 5;
  if (n < 24n) return new Uint8Array([m | Number(n)]);
  if (n < 256n) return concat([m | 24], be(n, 1));
  if (n < 65536n) return concat([m | 25], be(n, 2));
  if (n < 4294967296n) return concat([m | 26], be(n, 4));
  return concat([m | 27], be(n, 8));
}

export function cbor(v: Cbor): Bytes {
  if (v instanceof CborRaw) return v.bytes as Bytes;
  if (typeof v === 'bigint' || typeof v === 'number') {
    const n = BigInt(v);
    return n < 0n ? head(1, -n - 1n) : head(0, n);
  }
  if (typeof v === 'string') return concat(head(3, BigInt(utf8(v).length)), utf8(v));
  if (v === null) return new Uint8Array([0xf6]);
  if (typeof v === 'boolean') return new Uint8Array([v ? 0xf5 : 0xf4]);
  if (v instanceof Uint8Array) return concat(head(2, BigInt(v.length)), v);
  if (Array.isArray(v)) return concat(head(4, BigInt(v.length)), ...v.map(cbor));
  if (v instanceof CborMap) return concat(head(5, BigInt(v.entries.length)), ...v.entries.flatMap(([k, x]) => [cbor(k), cbor(x)]));
  return concat(head(6, BigInt(v.tag)), cbor(v.value));
}

import { b64, concat, unb64, type Bytes } from './bin';
import { sha256 } from './crypt';
import { tonParse, type TonAddress } from './addr';

export interface Cell {
  bits: Bytes;
  len: number;
  refs: Cell[];
}

export class Builder {
  private data = new Uint8Array(128);
  private n = 0;
  private refs: Cell[] = [];

  bit(v: boolean | number): this {
    if (this.n >= 1023) throw new Error('Cell overflow');
    if (v) this.data[this.n >> 3] |= 128 >> (this.n & 7);
    this.n += 1;
    return this;
  }
  uint(value: bigint | number, size: number): this {
    const v = BigInt(value);
    if (v < 0n || v >> BigInt(size) !== 0n) throw new Error('Number does not fit');
    for (let i = size - 1; i >= 0; i--) this.bit(Number((v >> BigInt(i)) & 1n));
    return this;
  }
  int(value: bigint | number, size: number): this {
    const v = BigInt(value);
    return this.uint(v < 0n ? (1n << BigInt(size)) + v : v, size);
  }
  bytes(b: Uint8Array): this {
    for (const x of b) this.uint(x, 8);
    return this;
  }
  coins(value: bigint): this {
    if (value === 0n) return this.uint(0, 4);
    const size = Math.ceil(value.toString(2).length / 8);
    return this.uint(size, 4).uint(value, size * 8);
  }
  address(a: { wc: number; hash: Uint8Array } | null): this {
    if (!a) return this.uint(0, 2);
    return this.uint(4, 3).int(a.wc, 8).bytes(a.hash);
  }
  ref(c: Cell): this {
    if (this.refs.length >= 4) throw new Error('Too many references');
    this.refs.push(c);
    return this;
  }
  maybe(c: Cell | null): this {
    return c ? this.bit(1).ref(c) : this.bit(0);
  }
  slice(c: Cell): this {
    for (let i = 0; i < c.len; i++) this.bit((c.bits[i >> 3] >> (7 - (i & 7))) & 1);
    for (const r of c.refs) this.ref(r);
    return this;
  }
  get left(): number {
    return 1023 - this.n;
  }
  end(): Cell {
    return { bits: this.data.slice(0, Math.ceil(this.n / 8)) as Bytes, len: this.n, refs: [...this.refs] };
  }
}

export function begin(): Builder {
  return new Builder();
}

function depth(c: Cell): number {
  return c.refs.length ? 1 + Math.max(...c.refs.map(depth)) : 0;
}

function padded(c: Cell): Bytes {
  const out = c.bits.slice() as Bytes;
  if (c.len % 8) out[out.length - 1] |= 1 << (7 - (c.len % 8));
  return out;
}

function head(c: Cell): Bytes {
  return new Uint8Array([c.refs.length, Math.floor(c.len / 8) + Math.ceil(c.len / 8)]);
}

const known = new WeakMap<Cell, Bytes>();

export function cellHash(c: Cell): Bytes {
  const hit = known.get(c);
  if (hit) return hit;
  const deps = c.refs.map((r) => {
    const d = depth(r);
    return [d >> 8, d & 255];
  });
  const h = sha256(concat(head(c), padded(c), ...deps, ...c.refs.map(cellHash))) as Bytes;
  known.set(c, h);
  return h;
}

export function toBoc(root: Cell): Bytes {
  const order: Cell[] = [];
  const place = new Map<string, number>();
  const id = (c: Cell) => String.fromCharCode(...cellHash(c));
  const visit = (c: Cell) => {
    const k = id(c);
    if (place.has(k)) return;
    place.set(k, -1);
    for (let i = c.refs.length - 1; i >= 0; i--) visit(c.refs[i]);
    order.unshift(c);
  };
  visit(root);
  order.forEach((c, i) => place.set(id(c), i));
  const refSize = order.length < 256 ? 1 : 2;
  const num = (v: number, size: number) => {
    const out: number[] = [];
    for (let i = size - 1; i >= 0; i--) out.push(Math.floor(v / 256 ** i) & 255);
    return out;
  };
  const cells = order.map((c) => concat(head(c), padded(c), ...c.refs.map((r) => num(place.get(id(r)) as number, refSize))));
  const total = cells.reduce((s, x) => s + x.length, 0);
  const offSize = total < 256 ? 1 : total < 65536 ? 2 : 3;
  const body = concat([0xb5, 0xee, 0x9c, 0x72], [refSize | 0x40], [offSize], num(order.length, refSize), num(1, refSize), num(0, refSize), num(total, offSize), num(0, refSize), ...cells);
  return concat(body, crc32c(body));
}

let table: Uint32Array | null = null;

function crc32c(b: Uint8Array): Bytes {
  if (!table) {
    table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0x82f63b78 : c >>> 1;
      table[i] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (const x of b) c = (table[(c ^ x) & 255] ^ (c >>> 8)) >>> 0;
  c = (c ^ 0xffffffff) >>> 0;
  return new Uint8Array([c & 255, (c >>> 8) & 255, (c >>> 16) & 255, c >>> 24]);
}

export function fromBoc(data: Uint8Array): Cell {
  let at = 0;
  const take = (n: number) => {
    if (at + n > data.length) throw new Error('Bad cell data');
    let v = 0;
    for (let i = 0; i < n; i++) v = v * 256 + data[at++];
    return v;
  };
  if (take(4) !== 0xb5ee9c72) throw new Error('Bad cell data');
  const flags = take(1);
  const refSize = flags & 7;
  const offSize = take(1);
  if (refSize < 1 || refSize > 4 || offSize < 1 || offSize > 8) throw new Error('Bad cell data');
  const count = take(refSize);
  const roots = take(refSize);
  take(refSize);
  take(offSize);
  if (count > 4096 || roots < 1) throw new Error('Bad cell data');
  const rootAt = take(refSize);
  for (let i = 1; i < roots; i++) take(refSize);
  if (flags & 0x80) at += count * offSize;
  const raw: Array<{ cell: Cell; refs: number[] }> = [];
  for (let i = 0; i < count; i++) {
    const d1 = take(1);
    const d2 = take(1);
    const refs = d1 & 7;
    if (d1 & 24 || refs > 4) throw new Error('Unsupported cell');
    const size = Math.ceil(d2 / 2);
    if (at + size > data.length) throw new Error('Bad cell data');
    const bits = data.slice(at, at + size) as Bytes;
    at += size;
    let len = size * 8;
    if (d2 % 2) {
      const last = bits[size - 1];
      if (!last) throw new Error('Bad cell data');
      let z = 0;
      while (!((last >> z) & 1)) z += 1;
      len -= z + 1;
      bits[size - 1] &= ~(1 << z) & 255;
      if (len % 8 === 0) raw.push({ cell: { bits: bits.slice(0, len / 8) as Bytes, len, refs: [] }, refs: [] });
      else raw.push({ cell: { bits, len, refs: [] }, refs: [] });
    } else raw.push({ cell: { bits, len, refs: [] }, refs: [] });
    for (let k = 0; k < refs; k++) raw[i].refs.push(take(refSize));
  }
  for (let i = count - 1; i >= 0; i--) {
    for (const r of raw[i].refs) {
      if (r <= i || r >= count) throw new Error('Bad cell order');
      raw[i].cell.refs.push(raw[r].cell);
    }
  }
  if (rootAt >= count) throw new Error('Bad cell data');
  return raw[rootAt].cell;
}

export function readBoc(text: string): Cell {
  return fromBoc(unb64(text));
}

export function writeBoc(c: Cell): string {
  return b64(toBoc(c));
}

export class Slice {
  private at = 0;
  private r = 0;
  constructor(private c: Cell) {}

  get bitsLeft(): number {
    return this.c.len - this.at;
  }
  get refsLeft(): number {
    return this.c.refs.length - this.r;
  }
  bit(): number {
    if (this.at >= this.c.len) throw new Error('End of cell');
    const v = (this.c.bits[this.at >> 3] >> (7 - (this.at & 7))) & 1;
    this.at += 1;
    return v;
  }
  uint(size: number): bigint {
    let v = 0n;
    for (let i = 0; i < size; i++) v = (v << 1n) | BigInt(this.bit());
    return v;
  }
  bytes(n: number): Bytes {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) out[i] = Number(this.uint(8));
    return out;
  }
  coins(): bigint {
    return this.uint(Number(this.uint(4)) * 8);
  }
  address(): TonAddress | null {
    const kind = Number(this.uint(2));
    if (kind === 0) return null;
    if (kind !== 2) throw new Error('Unknown address');
    if (this.bit()) throw new Error('Unknown address');
    const wc = Number(this.uint(8));
    return { wc: wc > 127 ? wc - 256 : wc, hash: this.bytes(32), bounce: true };
  }
  ref(): Cell {
    if (this.r >= this.c.refs.length) throw new Error('No reference');
    const c = this.c.refs[this.r];
    this.r += 1;
    return c;
  }
}

export function commentCell(message: string): Cell {
  const data = new TextEncoder().encode(message);
  const chunks: Uint8Array[] = [];
  chunks.push(data.subarray(0, 123));
  for (let i = 123; i < data.length; i += 127) chunks.push(data.subarray(i, i + 127));
  let tail: Cell | null = null;
  for (let i = chunks.length - 1; i >= 0; i--) {
    const b = begin();
    if (i === 0) b.uint(0, 32);
    b.bytes(chunks[i]);
    if (tail) b.ref(tail);
    tail = b.end();
  }
  return tail as Cell;
}

export function mustTon(address: string): TonAddress {
  const a = tonParse(address);
  if (!a) throw new Error('This is not a TON address.');
  return a;
}

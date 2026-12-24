export type Bytes = Uint8Array<ArrayBuffer>;

export function concat(...parts: Array<Uint8Array | number[]>): Bytes {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export function hex(b: Uint8Array): string {
  let s = '';
  for (const x of b) s += x.toString(16).padStart(2, '0');
  return s;
}

export function unhex(text: string): Bytes {
  const t = text.replace(/^0x/i, '');
  if (t.length % 2 || !/^[0-9a-fA-F]*$/.test(t)) throw new Error('Bad hex');
  const out = new Uint8Array(t.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(t.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function utf8(text: string): Bytes {
  return new TextEncoder().encode(text) as Bytes;
}

export function text(b: Uint8Array): string {
  return new TextDecoder().decode(b);
}

export function b64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return btoa(s);
}

export function unb64(t: string): Bytes {
  const s = atob(t.replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, ''));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export function same(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

export function be(value: bigint | number, size: number): Bytes {
  let v = BigInt(value);
  if (v < 0n) throw new Error('Negative number');
  const out = new Uint8Array(size);
  for (let i = size - 1; i >= 0; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  if (v !== 0n) throw new Error('Number too large');
  return out;
}

export function le(value: bigint | number, size: number): Bytes {
  return be(value, size).reverse() as Bytes;
}

export function beInt(b: Uint8Array): bigint {
  let v = 0n;
  for (const x of b) v = (v << 8n) | BigInt(x);
  return v;
}

export function leInt(b: Uint8Array): bigint {
  return beInt(Uint8Array.from(b).reverse());
}

export function minimalBe(value: bigint): Bytes {
  if (value < 0n) throw new Error('Negative number');
  if (value === 0n) return new Uint8Array(0);
  let h = value.toString(16);
  if (h.length % 2) h = `0${h}`;
  return unhex(h);
}

export function uleb(value: bigint | number): number[] {
  let v = BigInt(value);
  if (v < 0n) throw new Error('Negative number');
  const out: number[] = [];
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v > 0n) b |= 0x80;
    out.push(b);
  } while (v > 0n);
  return out;
}

export class Pack {
  private parts: Array<Uint8Array | number[]> = [];

  raw(b: Uint8Array | number[]): this {
    this.parts.push(b);
    return this;
  }
  u8(n: number): this {
    return this.raw(be(n, 1));
  }
  u16(n: number): this {
    return this.raw(le(n, 2));
  }
  u32(n: number | bigint): this {
    return this.raw(le(n, 4));
  }
  u64(n: number | bigint): this {
    return this.raw(le(n, 8));
  }
  u128(n: number | bigint): this {
    return this.raw(le(n, 16));
  }
  uleb(n: number | bigint): this {
    return this.raw(uleb(n));
  }
  blob(b: Uint8Array): this {
    return this.uleb(b.length).raw(b);
  }
  str(t: string): this {
    return this.blob(utf8(t));
  }
  done(): Bytes {
    return concat(...this.parts);
  }
}

export class Proto {
  private parts: Array<Uint8Array | number[]> = [];

  int(field: number, value: bigint | number): this {
    const v = BigInt(value);
    if (v !== 0n) this.parts.push(uleb(field << 3), uleb(v));
    return this;
  }
  bytes(field: number, value: Uint8Array): this {
    if (value.length) this.parts.push(uleb((field << 3) | 2), uleb(value.length), value);
    return this;
  }
  must(field: number, value: Uint8Array): this {
    this.parts.push(uleb((field << 3) | 2), uleb(value.length), value);
    return this;
  }
  str(field: number, value: string): this {
    return this.bytes(field, utf8(value));
  }
  done(): Bytes {
    return concat(...this.parts);
  }
}

export function compactSize(n: number): Bytes {
  if (n < 0xfd) return new Uint8Array([n]);
  if (n <= 0xffff) return concat([0xfd], le(n, 2));
  if (n <= 0xffffffff) return concat([0xfe], le(n, 4));
  return concat([0xff], le(n, 8));
}

import { concat, hex, le, leInt, text, type Bytes } from './bin';

export function compact(value: bigint | number): Bytes {
  const v = BigInt(value);
  if (v < 64n) return new Uint8Array([Number(v) << 2]);
  if (v < 16384n) return le((v << 2n) | 1n, 2);
  if (v < 1073741824n) return le((v << 2n) | 2n, 4);
  let size = 4;
  while (v >> BigInt(size * 8) > 0n) size += 1;
  return concat([((size - 4) << 2) | 3], le(v, size));
}

export class Scale {
  at = 0;
  constructor(readonly b: Uint8Array) {}

  u8(): number {
    if (this.at >= this.b.length) throw new Error('End of data');
    const v = this.b[this.at];
    this.at += 1;
    return v;
  }
  take(n: number): Bytes {
    if (this.at + n > this.b.length) throw new Error('End of data');
    const v = this.b.slice(this.at, this.at + n) as Bytes;
    this.at += n;
    return v;
  }
  int(size: number): bigint {
    return leInt(this.take(size));
  }
  compact(): number {
    const first = this.u8();
    const mode = first & 3;
    if (mode === 0) return first >> 2;
    if (mode === 1) return ((this.u8() << 8) | first) >> 2;
    if (mode === 2) return Math.floor((first + this.u8() * 0x100 + this.u8() * 0x10000 + this.u8() * 0x1000000) / 4);
    return Number(this.int((first >> 2) + 4));
  }
  big(): bigint {
    const first = this.b[this.at];
    if ((first & 3) !== 3) return BigInt(this.compact());
    this.at += 1;
    return this.int((first >> 2) + 4);
  }
  str(): string {
    return text(this.take(this.compact()));
  }
  vec<T>(read: () => T): T[] {
    const n = this.compact();
    const out: T[] = [];
    for (let i = 0; i < n; i++) out.push(read());
    return out;
  }
  option<T>(read: () => T): T | null {
    return this.u8() ? read() : null;
  }
}

export interface Field {
  name: string | null;
  type: number;
}

export type TypeDef =
  | { kind: 'composite'; fields: Field[] }
  | { kind: 'variant'; variants: Array<{ name: string; fields: Field[]; index: number }> }
  | { kind: 'sequence'; type: number }
  | { kind: 'array'; len: number; type: number }
  | { kind: 'tuple'; types: number[] }
  | { kind: 'primitive'; prim: number }
  | { kind: 'compact'; type: number }
  | { kind: 'bits' };

export interface Metadata {
  types: Map<number, { path: string[]; def: TypeDef }>;
  calls: Map<string, { pallet: number; call: number; fields: Field[] }>;
  extensions: Array<{ id: string; type: number; extra: number }>;
}

export function readMetadata(bytes: Uint8Array): Metadata {
  const s = new Scale(bytes);
  if (Number(s.int(4)) !== 0x6174656d) throw new Error('Unknown metadata');
  const version = s.u8();
  if (version !== 14) throw new Error('Unknown metadata version');
  const types: Metadata['types'] = new Map();
  const fields = () => s.vec<Field>(() => {
    const name = s.option(() => s.str());
    const type = s.compact();
    s.option(() => s.str());
    s.vec(() => s.str());
    return { name, type };
  });
  s.vec(() => {
    const id = s.compact();
    const path = s.vec(() => s.str());
    s.vec(() => {
      s.str();
      s.option(() => s.compact());
    });
    const kind = s.u8();
    let def: TypeDef;
    if (kind === 0) def = { kind: 'composite', fields: fields() };
    else if (kind === 1)
      def = {
        kind: 'variant',
        variants: s.vec(() => {
          const name = s.str();
          const f = fields();
          const index = s.u8();
          s.vec(() => s.str());
          return { name, fields: f, index };
        }),
      };
    else if (kind === 2) def = { kind: 'sequence', type: s.compact() };
    else if (kind === 3) def = { kind: 'array', len: Number(s.int(4)), type: s.compact() };
    else if (kind === 4) def = { kind: 'tuple', types: s.vec(() => s.compact()) };
    else if (kind === 5) def = { kind: 'primitive', prim: s.u8() };
    else if (kind === 6) def = { kind: 'compact', type: s.compact() };
    else if (kind === 7) {
      s.compact();
      s.compact();
      def = { kind: 'bits' };
    } else throw new Error('Unknown type');
    s.vec(() => s.str());
    types.set(id, { path, def });
  });
  const pallets = s.vec(() => {
    const name = s.str();
    s.option(() => {
      s.str();
      s.vec(() => {
        s.str();
        s.u8();
        const kind = s.u8();
        if (kind === 0) s.compact();
        else {
          s.vec(() => s.u8());
          s.compact();
          s.compact();
        }
        s.take(s.compact());
        s.vec(() => s.str());
      });
    });
    const call = s.option(() => s.compact());
    s.option(() => s.compact());
    s.vec(() => {
      s.str();
      s.compact();
      s.take(s.compact());
      s.vec(() => s.str());
    });
    s.option(() => s.compact());
    const index = s.u8();
    return { name, call, index };
  });
  s.compact();
  s.u8();
  const extensions = s.vec(() => ({ id: s.str(), type: s.compact(), extra: s.compact() }));
  const calls: Metadata['calls'] = new Map();
  for (const p of pallets) {
    if (p.call === null) continue;
    const t = types.get(p.call);
    if (t?.def.kind !== 'variant') continue;
    for (const v of t.def.variants) calls.set(`${p.name}.${v.name}`, { pallet: p.index, call: v.index, fields: v.fields });
  }
  return { types, calls, extensions };
}

export type Value = string | number | bigint | boolean | null | Value[] | { [k: string]: Value };

function together(m: Metadata, fields: Field[], s: Scale, depth: number): Value {
  if (fields.length === 1 && fields[0].name === null) return readValue(m, fields[0].type, s, depth);
  if (fields.every((f) => f.name === null)) return fields.map((f) => readValue(m, f.type, s, depth));
  return Object.fromEntries(fields.map((f, i) => [f.name ?? String(i), readValue(m, f.type, s, depth)]));
}

export function readValue(m: Metadata, id: number, s: Scale, depth = 0): Value {
  const t = m.types.get(id)?.def;
  if (!t || depth > 60) throw new Error('Unknown type');
  const next = depth + 1;
  const list = (type: number, n: number): Value => {
    const inner = m.types.get(type)?.def;
    if (inner?.kind === 'primitive' && inner.prim === 3) return `0x${hex(s.take(n))}`;
    if (n > 5000) throw new Error('Too long');
    return Array.from({ length: n }, () => readValue(m, type, s, next));
  };
  switch (t.kind) {
    case 'composite':
      return together(m, t.fields, s, next);
    case 'variant': {
      const i = s.u8();
      const v = t.variants.find((x) => x.index === i);
      if (!v) throw new Error('Unknown choice');
      return v.fields.length ? { [v.name]: together(m, v.fields, s, next) } : v.name;
    }
    case 'sequence':
      return list(t.type, s.compact());
    case 'array':
      return list(t.type, t.len);
    case 'tuple':
      return t.types.map((x) => readValue(m, x, s, next));
    case 'compact':
      return s.big();
    case 'primitive': {
      if (t.prim === 0) return s.u8() === 1;
      if (t.prim === 1) return String.fromCodePoint(Number(s.int(4)));
      if (t.prim === 2) return s.str();
      const size = [1, 2, 4, 8, 16, 32][(t.prim - 3) % 6];
      const v = s.int(size);
      return t.prim > 8 ? BigInt.asIntN(size * 8, v) : v;
    }
    default:
      throw new Error('Unknown type');
  }
}

export function callType(m: Metadata): number | null {
  for (const [id, t] of m.types) if (t.path[t.path.length - 1] === 'RuntimeCall' && t.def.kind === 'variant') return id;
  return null;
}

export function isEmpty(m: Metadata, id: number): boolean {
  const t = m.types.get(id)?.def;
  if (!t) return false;
  if (t.kind === 'tuple') return t.types.every((x) => isEmpty(m, x));
  if (t.kind === 'composite') return t.fields.every((f) => isEmpty(m, f.type));
  if (t.kind === 'array') return t.len === 0;
  return false;
}

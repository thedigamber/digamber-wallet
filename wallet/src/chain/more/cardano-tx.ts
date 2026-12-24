import { ed25519 } from '@noble/curves/ed25519.js';
import { hmac } from '@noble/hashes/hmac.js';
import { pbkdf2 } from '@noble/hashes/pbkdf2.js';
import { sha512 } from '@noble/hashes/sha2.js';
import { bech32 } from '@scure/base';
import { concat, hex, le, leInt, unhex, type Bytes } from './bin';
import { blake } from './crypt';
import { CborMap, CborRaw, CborTag, cbor, type Cbor } from './cbor';
import { cardanoDecode } from './addr';

const L = 2n ** 252n + 27742317777372353535851937790883648493n;

interface Node {
  kl: Bytes;
  kr: Bytes;
  chain: Bytes;
}

function pubOf(kl: Uint8Array): Bytes {
  return ed25519.Point.BASE.multiply(leInt(kl) % L).toBytes() as Bytes;
}

export function icarusRoot(entropy: Uint8Array): Node {
  const b = pbkdf2(sha512, new Uint8Array(0), entropy, { c: 4096, dkLen: 96 }) as Bytes;
  b[0] &= 0xf8;
  b[31] = (b[31] & 0x1f) | 0x40;
  return { kl: b.slice(0, 32) as Bytes, kr: b.slice(32, 64) as Bytes, chain: b.slice(64) as Bytes };
}

function child(n: Node, index: number, hard: boolean): Node {
  const i = le(hard ? index + 0x80000000 : index, 4);
  const pub = hard ? null : pubOf(n.kl);
  const z = hmac(sha512, n.chain, pub ? concat([2], pub, i) : concat([0], n.kl, n.kr, i)) as Bytes;
  const c = hmac(sha512, n.chain, pub ? concat([3], pub, i) : concat([1], n.kl, n.kr, i)) as Bytes;
  const kl = le(leInt(z.slice(0, 28)) * 8n + leInt(n.kl), 32);
  const kr = le((leInt(z.slice(32)) + leInt(n.kr)) % (1n << 256n), 32);
  return { kl, kr, chain: c.slice(32) as Bytes };
}

export interface CardanoKeys {
  pay: Node;
  payPub: Bytes;
  stakePub: Bytes;
}

export function cardanoKeys(entropy: Uint8Array): CardanoKeys {
  const account = child(child(child(icarusRoot(entropy), 1852, true), 1815, true), 0, true);
  const pay = child(child(account, 0, false), 0, false);
  const stake = child(child(account, 2, false), 0, false);
  return { pay, payPub: pubOf(pay.kl), stakePub: pubOf(stake.kl) };
}

export function cardanoAddressOf(k: CardanoKeys): string {
  return bech32.encode('addr', bech32.toWords(concat([0x01], blake(k.payPub, 28), blake(k.stakePub, 28))), 150);
}

export function cardanoSignHash(k: CardanoKeys, message: Uint8Array): Bytes {
  const r = leInt(sha512(concat(k.pay.kr, message))) % L;
  const R = ed25519.Point.BASE.multiply(r).toBytes();
  const h = leInt(sha512(concat(R, k.payPub, message))) % L;
  const s = (r + h * leInt(k.pay.kl)) % L;
  return concat(R, le(s, 32));
}

export interface CardanoCoin {
  policy: string;
  name: string;
  amount: bigint;
}

export interface CardanoUtxo {
  hash: string;
  index: number;
  lovelace: bigint;
  tokens: CardanoCoin[];
}

export interface CardanoOut {
  to: string;
  lovelace: bigint;
  tokens: CardanoCoin[];
}

export interface CardanoTx {
  inputs: CardanoUtxo[];
  outputs: CardanoOut[];
  fee: bigint;
  ttl: number;
  memo?: string | null;
}

function value(lovelace: bigint, tokens: CardanoCoin[]): Cbor {
  if (!tokens.length) return lovelace;
  const by = new Map<string, CardanoCoin[]>();
  for (const t of tokens) by.set(t.policy, [...(by.get(t.policy) ?? []), t]);
  const order = (a: string, b: string) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
  return [
    lovelace,
    new CborMap(
      [...by.entries()].sort(([a], [b]) => order(a, b)).map(([p, list]) => [unhex(p), new CborMap([...list].sort((a, b) => order(a.name, b.name)).map((t) => [unhex(t.name), t.amount]))]),
    ),
  ];
}

function output(o: CardanoOut): Bytes {
  const to = cardanoDecode(o.to);
  if (!to) throw new Error('This is not a Cardano address.');
  return cbor([to, value(o.lovelace, o.tokens)]);
}

export function leastFor(o: CardanoOut, perByte: bigint): bigint {
  const size = (lovelace: bigint) => BigInt(160 + output({ ...o, lovelace }).length) * perByte;
  return size(size(o.lovelace > 1_000_000n ? o.lovelace : 1_000_000n));
}

function aux(memo: string): Bytes {
  const parts: string[] = [];
  let cur = '';
  for (const ch of memo) {
    if (new TextEncoder().encode(cur + ch).length > 64) {
      parts.push(cur);
      cur = '';
    }
    cur += ch;
  }
  if (cur) parts.push(cur);
  return cbor(new CborMap([[674, new CborMap([['msg', parts]])]]));
}

export function cardanoBody(t: CardanoTx): Bytes {
  const inputs = [...t.inputs].sort((a, b) => (a.hash < b.hash ? -1 : a.hash > b.hash ? 1 : a.index - b.index));
  const entries: Array<[Cbor, Cbor]> = [
    [0, new CborTag(258, inputs.map((i): Cbor => [unhex(i.hash), i.index]))],
    [1, t.outputs.map((o): Cbor => new CborRaw(output(o)))],
    [2, t.fee],
    [3, t.ttl],
  ];
  if (t.memo) entries.push([7, blake(aux(t.memo), 32)]);
  return cbor(new CborMap(entries));
}

export function cardanoSign(t: CardanoTx, k: CardanoKeys): { raw: Bytes; hash: string } {
  const body = cardanoBody(t);
  const id = blake(body, 32);
  return { raw: wrap(body, k.payPub, cardanoSignHash(k, id), t.memo), hash: hex(id) };
}

function wrap(body: Uint8Array, pub: Uint8Array, sig: Uint8Array, memo?: string | null): Bytes {
  return cbor([new CborRaw(body), new CborMap([[0, new CborTag(258, [[pub, sig]])]]), true, memo ? new CborRaw(aux(memo)) : null]);
}

export function cardanoSize(t: CardanoTx): number {
  return wrap(cardanoBody(t), new Uint8Array(32), new Uint8Array(64), t.memo).length;
}

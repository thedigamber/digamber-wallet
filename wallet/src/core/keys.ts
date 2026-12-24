import { HDNodeWallet, Mnemonic, getBytes } from 'ethers';
import { base58, bech32, createBase58check } from '@scure/base';
import { sha256, sha512 } from '@noble/hashes/sha2.js';
import { ripemd160 } from '@noble/hashes/legacy.js';
import { hmac } from '@noble/hashes/hmac.js';
import { ed25519 } from '@noble/curves/ed25519.js';
import type { UtxoNetwork } from '../chain/networks';
import { mustNetwork } from '../chain/networks';

export const b58check = createBase58check(sha256);

export const EVM_PATH = "m/44'/60'/0'/0/0";
export const TRON_PATH = "m/44'/195'/0'/0/0";
export const SOL_PATHS = { tw: "m/44'/501'/0'", phantom: "m/44'/501'/0'/0'" } as const;
export type SolPath = keyof typeof SOL_PATHS;

export interface Addresses {
  evm: string;
  btc: string;
  ltc: string;
  doge: string;
  sol: string;
  tron: string;
  more?: Record<string, string>;
}

export function seedOf(phrase: string): Uint8Array {
  return getBytes(Mnemonic.fromPhrase(phrase).computeSeed());
}

export function hash160(data: Uint8Array): Uint8Array {
  return ripemd160(sha256(data));
}

export function utxoAddressFromPub(net: UtxoNetwork, pub: Uint8Array): string {
  const h = hash160(pub);
  if (net.segwit && net.bech32) return bech32.encode(net.bech32, [0, ...bech32.toWords(h)]);
  const out = new Uint8Array(21);
  out[0] = net.pubKeyHash;
  out.set(h, 1);
  return b58check.encode(out);
}

export function tronFromEvm(evmAddress: string): string {
  const raw = getBytes(evmAddress);
  const out = new Uint8Array(21);
  out[0] = 0x41;
  out.set(raw, 1);
  return b58check.encode(out);
}

function ser32(i: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, i >>> 0, false);
  return b;
}

export function slip10Ed25519(seed: Uint8Array, path: string): Uint8Array {
  const parts = path.split('/');
  if (parts[0] !== 'm') throw new Error('Bad path');
  let I = hmac(sha512, new TextEncoder().encode('ed25519 seed'), seed);
  let key = I.slice(0, 32);
  let chain = I.slice(32);
  for (const p of parts.slice(1)) {
    if (!p.endsWith("'")) throw new Error('Solana paths must be hardened');
    const index = Number(p.slice(0, -1));
    if (!Number.isInteger(index) || index < 0 || index >= 0x80000000) throw new Error('Bad path');
    const data = new Uint8Array(37);
    data.set(key, 1);
    data.set(ser32(index + 0x80000000), 33);
    I.fill(0);
    I = hmac(sha512, chain, data);
    data.fill(0);
    key.fill(0);
    chain.fill(0);
    key = I.slice(0, 32);
    chain = I.slice(32);
  }
  I.fill(0);
  chain.fill(0);
  return key;
}

export function solAddressFromSecret(secret: Uint8Array): string {
  return base58.encode(ed25519.getPublicKey(secret));
}

export function deriveAddresses(phrase: string, solPath: SolPath): Addresses {
  const seed = seedOf(phrase);
  try {
    const root = HDNodeWallet.fromSeed(seed);
    const evm = root.derivePath(EVM_PATH).address;
    const utxo = (id: 'btc' | 'ltc' | 'doge') => {
      const n = mustNetwork(id) as UtxoNetwork;
      return utxoAddressFromPub(n, getBytes(root.derivePath(n.path).publicKey));
    };
    const tron = tronFromEvm(root.derivePath(TRON_PATH).address);
    const solSecret = slip10Ed25519(seed, SOL_PATHS[solPath]);
    const sol = solAddressFromSecret(solSecret);
    solSecret.fill(0);
    return { evm, btc: utxo('btc'), ltc: utxo('ltc'), doge: utxo('doge'), sol, tron };
  } finally {
    seed.fill(0);
  }
}

export function solAddressFor(phrase: string, solPath: SolPath): string {
  const seed = seedOf(phrase);
  try {
    const secret = slip10Ed25519(seed, SOL_PATHS[solPath]);
    const a = solAddressFromSecret(secret);
    secret.fill(0);
    return a;
  } finally {
    seed.fill(0);
  }
}

export function utxoKey(phrase: string, net: UtxoNetwork): { priv: Uint8Array; pub: Uint8Array } {
  const seed = seedOf(phrase);
  try {
    const node = HDNodeWallet.fromSeed(seed).derivePath(net.path);
    return { priv: getBytes(node.privateKey), pub: getBytes(node.publicKey) };
  } finally {
    seed.fill(0);
  }
}

export function tronKey(phrase: string): string {
  const seed = seedOf(phrase);
  try {
    return HDNodeWallet.fromSeed(seed).derivePath(TRON_PATH).privateKey;
  } finally {
    seed.fill(0);
  }
}

export function solSecret(phrase: string, solPath: SolPath): Uint8Array {
  const seed = seedOf(phrase);
  try {
    return slip10Ed25519(seed, SOL_PATHS[solPath]);
  } finally {
    seed.fill(0);
  }
}

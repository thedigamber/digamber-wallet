import { HDNodeWallet, getBytes } from 'ethers';
import { ed25519 } from '@noble/curves/ed25519.js';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { blake2b } from '@noble/hashes/blake2.js';
import { ripemd160 } from '@noble/hashes/legacy.js';
import { sha256, sha512, sha512_256 } from '@noble/hashes/sha2.js';
import { keccak_256, sha3_256 } from '@noble/hashes/sha3.js';
import { slip10Ed25519 } from '../../core/keys';
import { concat, type Bytes } from './bin';

export { blake2b, keccak_256, ripemd160, sha256, sha3_256, sha512, sha512_256 };

export function hash160(b: Uint8Array): Bytes {
  return ripemd160(sha256(b)) as Bytes;
}

export function edPub(secret: Uint8Array): Bytes {
  return ed25519.getPublicKey(secret) as Bytes;
}

export function edSign(message: Uint8Array, secret: Uint8Array): Bytes {
  return ed25519.sign(message, secret) as Bytes;
}

export function edKey(seed: Uint8Array, path: string): Bytes {
  return slip10Ed25519(seed, path) as Bytes;
}

export function ecKey(seed: Uint8Array, path: string): Bytes {
  return getBytes(HDNodeWallet.fromSeed(seed).derivePath(path).privateKey) as Bytes;
}

export function ecPub(secret: Uint8Array, compressed = true): Bytes {
  return secp256k1.getPublicKey(secret, compressed) as Bytes;
}

export function ecSign(digest: Uint8Array, secret: Uint8Array): Bytes {
  return secp256k1.sign(digest, secret, { prehash: false }) as Bytes;
}

export function ecSignDer(digest: Uint8Array, secret: Uint8Array): Bytes {
  return secp256k1.sign(digest, secret, { prehash: false, format: 'der' }) as Bytes;
}

export function ecSignRecoverable(digest: Uint8Array, secret: Uint8Array): { rs: Bytes; v: number } {
  const s = secp256k1.sign(digest, secret, { prehash: false, format: 'recovered' }) as Bytes;
  return { v: s[0], rs: s.slice(1) as Bytes };
}

export function evmHash(pubUncompressed: Uint8Array): Bytes {
  return keccak_256(pubUncompressed.slice(1)).slice(12) as Bytes;
}

export function blake(data: Uint8Array, size: number): Bytes {
  return blake2b(data, { dkLen: size }) as Bytes;
}

export function crc16(data: Uint8Array): number {
  let crc = 0;
  for (const b of data) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

export function doubleSha(b: Uint8Array): Bytes {
  return sha256(sha256(b)) as Bytes;
}

export function checksummed(b: Uint8Array): Bytes {
  return concat(b, doubleSha(b).slice(0, 4));
}

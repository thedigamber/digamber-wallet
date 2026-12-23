import { fromB64, fromUtf8, randomBytes, toB64, utf8, view } from './bytes';

export const PBKDF2_ITERATIONS = 600_000;

export interface Sealed {
  iv: string;
  ct: string;
}

export interface KeyBox {
  v: 1;
  salt: string;
  iterations: number;
  passwordKey: Sealed;
  deviceKey?: Sealed;
  secret: Sealed;
}

const AAD_PASSWORD = 'digamber-wallet:dek:password:v1';
const AAD_DEVICE = 'digamber-wallet:dek:device:v1';
const AAD_SECRET = 'digamber-wallet:secret:v1';

export class WrongPasswordError extends Error {
  constructor() {
    super('That password is not right.');
    this.name = 'WrongPasswordError';
  }
}

async function kekFromPassword(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', view(utf8(password.normalize('NFKC'))), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: view(salt), iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

function aesKey(raw: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', view(raw), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function seal(key: CryptoKey, data: Uint8Array, aad: string): Promise<Sealed> {
  const iv = randomBytes(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: view(iv), additionalData: view(utf8(aad)) }, key, view(data)));
  return { iv: toB64(iv), ct: toB64(ct) };
}

async function unseal(key: CryptoKey, box: Sealed, aad: string): Promise<Uint8Array> {
  const out = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: view(fromB64(box.iv)), additionalData: view(utf8(aad)) }, key, view(fromB64(box.ct)));
  return new Uint8Array(out);
}

export async function createKeyBox(secret: string, password: string): Promise<{ box: KeyBox; dek: Uint8Array }> {
  const dek = randomBytes(32);
  const salt = randomBytes(16);
  const kek = await kekFromPassword(password, salt, PBKDF2_ITERATIONS);
  const box: KeyBox = {
    v: 1,
    salt: toB64(salt),
    iterations: PBKDF2_ITERATIONS,
    passwordKey: await seal(kek, dek, AAD_PASSWORD),
    secret: await seal(await aesKey(dek), utf8(secret), AAD_SECRET),
  };
  return { box, dek };
}

async function openSecret(box: KeyBox, dek: Uint8Array): Promise<string> {
  return fromUtf8(await unseal(await aesKey(dek), box.secret, AAD_SECRET));
}

export async function unlockWithPassword(box: KeyBox, password: string): Promise<{ secret: string; dek: Uint8Array }> {
  const kek = await kekFromPassword(password, fromB64(box.salt), box.iterations);
  let dek: Uint8Array;
  try {
    dek = await unseal(kek, box.passwordKey, AAD_PASSWORD);
  } catch {
    throw new WrongPasswordError();
  }
  return { secret: await openSecret(box, dek), dek };
}

export async function unlockWithDeviceKey(box: KeyBox, deviceKey: Uint8Array): Promise<{ secret: string; dek: Uint8Array }> {
  if (!box.deviceKey) throw new Error('Fingerprint unlock is not set up on this phone.');
  const dek = await unseal(await aesKey(deviceKey), box.deviceKey, AAD_DEVICE);
  return { secret: await openSecret(box, dek), dek };
}

export async function changePassword(box: KeyBox, dek: Uint8Array, password: string): Promise<KeyBox> {
  const salt = randomBytes(16);
  const kek = await kekFromPassword(password, salt, PBKDF2_ITERATIONS);
  return { ...box, salt: toB64(salt), iterations: PBKDF2_ITERATIONS, passwordKey: await seal(kek, dek, AAD_PASSWORD) };
}

export async function addDeviceKey(box: KeyBox, dek: Uint8Array, deviceKey: Uint8Array): Promise<KeyBox> {
  return { ...box, deviceKey: await seal(await aesKey(deviceKey), dek, AAD_DEVICE) };
}

export function removeDeviceKey(box: KeyBox): KeyBox {
  const next = { ...box };
  delete next.deviceKey;
  return next;
}

export interface Locker {
  seal: (text: string, label: string) => Promise<Sealed>;
  open: (box: Sealed, label: string) => Promise<string>;
}

export async function openLocker(dek: Uint8Array, purpose: string): Promise<Locker> {
  const base = await crypto.subtle.importKey('raw', view(dek), 'HKDF', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: view(utf8(`digamber-wallet:${purpose}:v1`)) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  return {
    seal: (text, label) => seal(key, utf8(text), `${purpose}:${label}`),
    open: async (box, label) => fromUtf8(await unseal(key, box, `${purpose}:${label}`)),
  };
}

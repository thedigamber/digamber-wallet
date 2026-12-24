import type { Session } from '../../app/store';
import { nativeAsset, type Asset } from '../../chain/assets';
import type { Network } from '../../chain/networks';
import { AskError } from '../problem';
import type { Caution, Ctx, OtherAsk } from './types';

export type Obj = Record<string, unknown>;

export function obj(v: unknown): Obj {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {};
}

export function first(params: unknown): Obj {
  return obj(Array.isArray(params) ? params[0] : params);
}

export function str(v: unknown): string {
  return typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'bigint' ? String(v) : '';
}

export function bad(message: string, shown: string | null = null): AskError {
  return new AskError(-32602, message, shown);
}

export function unknownMethod(): AskError {
  return new AskError(4200, 'This method is not supported.');
}

export function whole(v: unknown, name = 'amount'): bigint {
  const t = str(v).trim();
  if (!/^\d{1,40}$/.test(t) && !/^0x[0-9a-f]{1,32}$/i.test(t)) throw bad(`The ${name} is not valid.`);
  return BigInt(t);
}

export function mineOnly(v: unknown, me: string): void {
  if (v !== undefined && v !== null && v !== '' && v !== me) throw bad('This wallet does not hold the requested address.', 'The app asked for an address that is not in this wallet.');
}

export function blank(c: Ctx, what: OtherAsk['what'], over: Partial<OtherAsk> & Pick<OtherAsk, 'go'>): OtherAsk {
  return { kind: 'other', net: c.net.id, what, send: false, title: null, text: null, moves: [], to: null, lines: [], grants: [], fee: null, cautions: [], raw: null, ...over };
}

export function coinOf(n: Network): Asset {
  return nativeAsset(n);
}

export function feeOf(n: Network, amount: bigint, most = false): OtherAsk['fee'] {
  return { amount, symbol: n.symbol, decimals: n.decimals, ...(most ? { most } : {}) };
}

export const UNREADABLE: Caution = { accept: true, text: 'The wallet cannot read everything this does. Go on only if you trust this app.' };

export async function withKey<T>(session: Session, net: string, work: (secret: Uint8Array) => T | Promise<T>): Promise<T> {
  const { moreSecret } = await import('../../core/more-keys');
  const secret = moreSecret(session.phrase, net);
  try {
    return await work(secret);
  } finally {
    secret.fill(0);
  }
}

const UNSEEN = /(?![\u200C\u200D\n\t])[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}]/gu;

export function shown(text: string, max = 4000): string {
  const t = text.replace(/\r\n?/g, '\n').replace(UNSEEN, '\uFFFD');
  return t.length > max ? `${t.slice(0, max)}...` : t;
}

export function bytesOf(v: unknown): Uint8Array {
  const o = obj(v);
  const list = Array.isArray(v) ? v : Array.isArray(o.data) ? o.data : null;
  if (list) return Uint8Array.from(list as number[]);
  if (v instanceof Uint8Array) return v;
  if (typeof v === 'string') {
    if (/^0x([0-9a-f]{2})*$/i.test(v)) return Uint8Array.from(v.slice(2).match(/../g) ?? [], (x) => parseInt(x, 16));
    try {
      return Uint8Array.from(atob(v.replace(/-/g, '+').replace(/_/g, '/')), (x) => x.charCodeAt(0));
    } catch {
      throw bad('The data could not be read.');
    }
  }
  const keys = Object.keys(o);
  if (keys.length && keys.every((k) => /^\d+$/.test(k))) return Uint8Array.from(keys.sort((a, b) => Number(a) - Number(b)).map((k) => Number(o[k])));
  throw bad('The data could not be read.');
}

export function hexOf(b: Uint8Array): string {
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

export function b64Of(b: Uint8Array): string {
  let t = '';
  for (let i = 0; i < b.length; i += 0x8000) t += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(t);
}

export function plainText(b: Uint8Array): string | null {
  try {
    const t = new TextDecoder('utf-8', { fatal: true }).decode(b);
    const s = shown(t);
    return s.includes('\uFFFD') && s.split('\uFFFD').length > 1 + s.length / 8 ? null : s;
  } catch {
    return null;
  }
}

import { svc, SvcError, type SvcOptions } from '../../net/svc';
import type { Asset } from '../../chain/assets';
import type { Offer, SwapAsk } from '../types';
import { EVM_NATIVE, EVM_ZERO, isEvm, SOL_NATIVE, SUI_LONG, TRX_NATIVE } from '../nets';

export const APP = 'digamber-vault';

export function call<T>(ask: { signal?: AbortSignal } | null, name: string, path: string, o: SvcOptions = {}): Promise<T> {
  return svc<T>(name, path, { signal: ask?.signal, timeout: 22_000, ...o });
}

export function query(params: Record<string, string | number | boolean | null | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== '') q.set(k, String(v));
  const t = q.toString();
  return t ? `?${t}` : '';
}

let counter = 0;

export function offerId(service: string): string {
  counter += 1;
  return `${service}-${Date.now().toString(36)}-${counter}`;
}

export function soon(seconds: number): number {
  return Date.now() + seconds * 1000;
}

export function sameNet(ask: Pick<SwapAsk, 'from' | 'to'>): boolean {
  return ask.from.net === ask.to.net;
}

export function sameEvm(ask: Pick<SwapAsk, 'from' | 'to'>): boolean {
  return sameNet(ask) && isEvm(ask.from.net);
}

export function ownRecipient(ask: SwapAsk): boolean {
  return ask.recipient.toLowerCase() === ask.sender.toLowerCase();
}

export function evmToken(a: Asset, native: 'zero' | 'e' | 'empty' = 'e'): string {
  if (a.address) return a.address;
  return native === 'zero' ? EVM_ZERO : native === 'empty' ? '' : EVM_NATIVE;
}

export function commonToken(a: Asset): string | null {
  if (a.address) return a.address;
  if (isEvm(a.net)) return EVM_ZERO;
  if (a.net === 'sol') return SOL_NATIVE;
  if (a.net === 'sui') return SUI_LONG;
  if (a.net === 'tron') return TRX_NATIVE;
  if (a.net === 'btc') return 'bitcoin';
  if (a.net === 'zec') return 'zcash';
  return null;
}

export function make(o: Omit<Offer, 'id' | 'via' | 'gasUsd' | 'toll' | 'floating' | 'until'> & Partial<Pick<Offer, 'via' | 'gasUsd' | 'toll' | 'floating' | 'until'>>): Offer {
  return { id: offerId(o.service), via: null, gasUsd: null, toll: 0n, floating: false, until: soon(45), ...o };
}

export function messageOf(e: unknown): string {
  if (!(e instanceof SvcError)) return '';
  const b = e.body as { message?: unknown; error?: unknown; errorMessage?: unknown; detail?: unknown } | string | null;
  if (typeof b === 'string') return b;
  if (!b || typeof b !== 'object') return '';
  const pick = b.message ?? b.errorMessage ?? b.detail ?? (typeof b.error === 'object' && b.error ? (b.error as { message?: unknown }).message : b.error);
  return typeof pick === 'string' ? pick : JSON.stringify(b).slice(0, 400);
}

export function tooMany(e: unknown): boolean {
  return e instanceof SvcError && (e.status === 429 || /limit of requests|rate.?limit|too many requests/i.test(messageOf(e)));
}

export function hashOf(v: unknown): string | null {
  return typeof v === 'string' && v.length >= 20 && v.length <= 130 ? v : null;
}

import { fromB64, randomBytes, toB64 } from '../core/bytes';
import { countdown } from '../net/countdown';

interface NativePort {
  postMessage(message: string): void;
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
}

declare global {
  interface Window {
    dvKeys?: NativePort;
  }
}

type Reply = { id: string; ok: boolean; data?: Record<string, unknown>; error?: string };

const waiting = new Map<string, { resolve: (r: Reply) => void; stop: () => void }>();
let listening = false;
let linkTaker: ((url: string) => void) | null = null;

export function takeNativeLinks(fn: (url: string) => void): void {
  linkTaker = fn;
}

function port(): NativePort | null {
  return typeof window !== 'undefined' && window.dvKeys && typeof window.dvKeys.postMessage === 'function' ? window.dvKeys : null;
}

function listen(p: NativePort) {
  if (listening) return;
  listening = true;
  p.addEventListener('message', (event: MessageEvent) => {
    let reply: (Reply & { event?: unknown; url?: unknown }) | null = null;
    try {
      reply = JSON.parse(String(event.data)) as Reply;
    } catch {
      return;
    }
    if (reply && reply.event === 'link' && typeof reply.url === 'string') {
      linkTaker?.(reply.url);
      return;
    }
    const entry = reply && waiting.get(reply.id);
    if (!entry || !reply) return;
    entry.stop();
    waiting.delete(reply.id);
    entry.resolve(reply);
  });
}

function ask(op: string, data: Record<string, unknown> = {}, timeoutMs = 120_000): Promise<Reply> {
  const p = port();
  if (!p) return Promise.resolve({ id: '', ok: false, error: 'unavailable' });
  listen(p);
  const id = toB64(randomBytes(9));
  return new Promise((resolve) => {
    const stop = countdown(timeoutMs, () => {
      waiting.delete(id);
      resolve({ id, ok: false, error: 'timeout' });
    });
    waiting.set(id, { resolve, stop });
    p.postMessage(JSON.stringify({ id, op, ...data }));
  });
}

export function hasFingerprintBridge(): boolean {
  return port() !== null;
}

export async function fingerprintStatus(): Promise<{ available: boolean; saved: boolean }> {
  if (!port()) return { available: false, saved: false };
  const r = await ask('status', {}, 8000);
  return { available: Boolean(r.ok && r.data?.available), saved: Boolean(r.ok && r.data?.saved) };
}

export async function fingerprintSave(key: Uint8Array): Promise<boolean> {
  const r = await ask('save', { key: toB64(key) });
  return Boolean(r.ok);
}

export async function fingerprintLoad(): Promise<Uint8Array | null> {
  const r = await ask('load');
  const key = r.ok && typeof r.data?.key === 'string' ? r.data.key : null;
  if (!key) return null;
  try {
    const bytes = fromB64(key);
    return bytes.length === 32 ? bytes : null;
  } catch {
    return null;
  }
}

export async function fingerprintForget(): Promise<void> {
  await ask('forget', {}, 8000);
}

export interface NativeCaps {
  net: boolean;
  leave: boolean;
  pay: boolean;
  gpay: boolean;
  edges: boolean;
  country: string | null;
}

const NO_CAPS: NativeCaps = { net: false, leave: false, pay: false, gpay: false, edges: false, country: null };
let capsAsked: Promise<NativeCaps> | null = null;
let capsMissed = 0;
let capsKnown: NativeCaps | null = null;

export function nativeCapsNow(): NativeCaps | null {
  return capsKnown;
}

export function nativeCaps(): Promise<NativeCaps> {
  if (!port()) {
    capsKnown = NO_CAPS;
    return Promise.resolve(NO_CAPS);
  }
  if (!capsAsked) {
    capsAsked = ask('caps', { links: linkTaker !== null }, 4000)
      .then((r) => {
        if (r.error === 'timeout' && (capsMissed += 1) < 3) capsAsked = null;
        const d = (r.ok && r.data) || {};
        const country = typeof d.country === 'string' && /^[A-Za-z]{2}$/.test(d.country) ? d.country.toUpperCase() : null;
        return { net: d.net === true, leave: d.leave === true, pay: d.pay === true, gpay: d.gpay === true, edges: d.edges === true, country };
      })
      .catch(() => NO_CAPS)
      .then((v) => {
        capsKnown = v;
        return v;
      });
  }
  return capsAsked;
}

export function nativeNetKnown(): boolean | null {
  return capsKnown ? capsKnown.net : null;
}

export function hasNativeNet(): Promise<boolean> {
  return nativeCaps().then((c) => c.net);
}

export async function nativeLeave(): Promise<boolean> {
  return (await ask('leave', {}, 4000)).ok;
}

let edgesSaid = '';

export function nativeEdges(top: string, bottom: string): void {
  edgesSaid = top + bottom;
  const now = edgesSaid;
  nativeCaps().then((c) => {
    if (c.edges && now === edgesSaid) ask('edges', { top, bottom }, 4000);
  });
}

export interface NativePayRequest {
  url: string;
  name: string;
  address: string;
  done: string;
  fill: { hosts: string[]; css: string; at: string } | null;
}

export async function nativePay(req: NativePayRequest): Promise<{ opened: boolean; back: string | null }> {
  const r = await ask('pay', { ...req }, 12 * 3600_000);
  return { opened: r.ok, back: r.ok && typeof r.data?.back === 'string' ? r.data.back : null };
}

export interface NativeHttpRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
  b64?: boolean;
  open?: boolean;
  timeout: number;
  binary?: boolean;
}

export async function nativeHttp(req: NativeHttpRequest): Promise<{ status: number; body: string }> {
  const r = await ask('http', { ...req }, req.timeout + 4000);
  if (!r.ok || !r.data) throw new Error(r.error || 'unreachable');
  return { status: Number(r.data.status) || 0, body: typeof r.data.body === 'string' ? r.data.body : '' };
}

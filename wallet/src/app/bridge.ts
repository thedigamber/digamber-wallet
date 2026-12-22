import { fromB64, randomBytes, toB64 } from '../core/bytes';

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

const waiting = new Map<string, { resolve: (r: Reply) => void; timer: number }>();
let listening = false;

function port(): NativePort | null {
  return typeof window !== 'undefined' && window.dvKeys && typeof window.dvKeys.postMessage === 'function' ? window.dvKeys : null;
}

function listen(p: NativePort) {
  if (listening) return;
  listening = true;
  p.addEventListener('message', (event: MessageEvent) => {
    let reply: Reply | null = null;
    try {
      reply = JSON.parse(String(event.data)) as Reply;
    } catch {
      return;
    }
    const entry = reply && waiting.get(reply.id);
    if (!entry || !reply) return;
    window.clearTimeout(entry.timer);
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
    const timer = window.setTimeout(() => {
      waiting.delete(id);
      resolve({ id, ok: false, error: 'timeout' });
    }, timeoutMs);
    waiting.set(id, { resolve, timer });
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

let netCaps: Promise<boolean> | null = null;
let netKnown: boolean | null = null;

export function nativeNetKnown(): boolean | null {
  return netKnown;
}

export function hasNativeNet(): Promise<boolean> {
  if (!port()) {
    netKnown = false;
    return Promise.resolve(false);
  }
  if (!netCaps) {
    netCaps = ask('caps', {}, 4000)
      .then((r) => Boolean(r.ok && r.data && r.data.net === true))
      .catch(() => false)
      .then((v) => {
        netKnown = v;
        return v;
      });
  }
  return netCaps;
}

export interface NativeHttpRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
  timeout: number;
  binary?: boolean;
}

export async function nativeHttp(req: NativeHttpRequest): Promise<{ status: number; body: string }> {
  const r = await ask('http', { ...req }, req.timeout + 4000);
  if (!r.ok || !r.data) throw new Error(r.error || 'unreachable');
  return { status: Number(r.data.status) || 0, body: typeof r.data.body === 'string' ? r.data.body : '' };
}

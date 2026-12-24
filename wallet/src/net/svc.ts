import { apiFetch } from './api';

export class SvcError extends Error {
  status: number;
  body: unknown;
  constructor(message: string, status: number, body: unknown = null) {
    super(message);
    this.name = 'SvcError';
    this.status = status;
    this.body = body;
  }
}

export interface SvcOptions {
  json?: unknown;
  text?: string;
  bytes?: Uint8Array;
  type?: string;
  timeout?: number;
  signal?: AbortSignal;
}

export interface SvcEnvelope {
  k: 'text' | 'b64';
  t: string;
  b: string;
}

const NO_ANSWER = 'The network did not answer. Try again in a moment.';

function envelope(o: SvcOptions): SvcEnvelope | null {
  if (o.json !== undefined) return { k: 'text', t: o.type || 'application/json', b: JSON.stringify(o.json) };
  if (o.text !== undefined) return { k: 'text', t: o.type || 'text/plain', b: o.text };
  if (o.bytes) {
    let s = '';
    for (let i = 0; i < o.bytes.length; i += 8192) s += String.fromCharCode(...o.bytes.subarray(i, i + 8192));
    return { k: 'b64', t: o.type || 'application/octet-stream', b: btoa(s) };
  }
  return null;
}

export async function svcText(svc: string, path: string, o: SvcOptions = {}): Promise<{ status: number; text: string }> {
  const body = envelope(o);
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), o.timeout || 20_000);
  const relay = () => ctrl.abort();
  if (o.signal?.aborted) ctrl.abort();
  o.signal?.addEventListener('abort', relay, { once: true });
  try {
    const res = await apiFetch(`/api/go/${svc}${path}`, {
      method: body ? 'POST' : 'GET',
      credentials: 'omit',
      cache: 'no-store',
      headers: body ? { Accept: 'application/json', 'Content-Type': 'application/json' } : { Accept: 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
    return { status: res.status, text: await res.text() };
  } catch {
    throw new SvcError(NO_ANSWER, 0);
  } finally {
    window.clearTimeout(timer);
    o.signal?.removeEventListener('abort', relay);
  }
}

function parse(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export async function svc<T>(name: string, path: string, o: SvcOptions = {}): Promise<T> {
  const r = await svcText(name, path, o);
  const body = parse(r.text);
  if (r.status < 200 || r.status >= 300) throw new SvcError(NO_ANSWER, r.status, body);
  return body as T;
}

export async function rpc<T>(name: string, method: string, params: unknown, path = '/', timeout?: number): Promise<T> {
  const r = await svc<{ result?: T; error?: { code?: number; message?: string; data?: unknown } }>(name, path, { json: { jsonrpc: '2.0', id: 1, method, params }, timeout });
  if (!r || typeof r !== 'object') throw new SvcError(NO_ANSWER, 0);
  if (r.error) throw new SvcError(String(r.error.message || NO_ANSWER).slice(0, 300), 200, r.error);
  return r.result as T;
}

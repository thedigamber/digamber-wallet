import { hasNativeNet, nativeHttp } from '../app/bridge';

export class UpstreamError extends Error {
  status: number;
  body: unknown;
  final: boolean;
  constructor(message: string, status = 0, body: unknown = null, final = false) {
    super(message);
    this.name = 'UpstreamError';
    this.status = status;
    this.body = body;
    this.final = final;
  }
}

export interface OutOptions {
  method?: string;
  json?: unknown;
  text?: string;
  headers?: Record<string, string>;
  accept?: string;
  timeout?: number;
  maxChars?: number;
  open?: boolean;
}

export interface OutResult {
  status: number;
  ok: boolean;
  text: string;
}

const MAX_CHARS = 8 * 1024 * 1024;

export async function out(url: string, opts: OutOptions = {}): Promise<OutResult> {
  const headers: Record<string, string> = { Accept: opts.accept || 'application/json', ...(opts.headers || {}) };
  let body: string | undefined;
  if (opts.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.json);
  } else if (opts.text !== undefined) {
    headers['Content-Type'] = 'text/plain';
    body = opts.text;
  }
  const method = opts.method || (body === undefined ? 'GET' : 'POST');
  const timeout = opts.timeout || 12000;
  const max = opts.maxChars || MAX_CHARS;
  let status = 0;
  let text = '';
  if (await hasNativeNet()) {
    try {
      const r = await nativeHttp({ url, method, headers, body, timeout, ...(opts.open ? { open: true } : {}) });
      status = r.status;
      text = r.body;
    } catch (err) {
      throw new UpstreamError(err instanceof Error && err.message === 'timeout' ? 'timeout' : 'unreachable');
    }
  } else {
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetch(url, { method, headers, body, signal: ctrl.signal, credentials: 'omit', cache: 'no-store', redirect: 'error' });
      status = res.status;
      text = await res.text();
    } catch (err) {
      throw new UpstreamError(err instanceof DOMException && err.name === 'AbortError' ? 'timeout' : 'unreachable');
    } finally {
      window.clearTimeout(timer);
    }
  }
  if (text.length > max) throw new UpstreamError('response too large', status);
  return { status, ok: status >= 200 && status < 300, text };
}

export async function getJson<T = unknown>(url: string, opts: OutOptions = {}): Promise<T> {
  const r = await out(url, opts);
  let data: unknown = null;
  try {
    data = r.text ? JSON.parse(r.text) : null;
  } catch {
    data = null;
  }
  if (!r.ok) throw new UpstreamError(`upstream ${r.status}`, r.status, data !== null ? data : r.text.slice(0, 300));
  if (data === null) throw new UpstreamError('bad json', r.status, r.text.slice(0, 300));
  return data as T;
}

export async function getText(url: string, opts: OutOptions = {}): Promise<string> {
  const r = await out(url, { accept: 'text/plain, */*', ...opts });
  if (!r.ok) throw new UpstreamError(`upstream ${r.status}`, r.status, r.text.slice(0, 300));
  return r.text;
}

export async function firstOk<I, T>(items: I[], fn: (item: I) => Promise<T>): Promise<T> {
  let last: unknown = null;
  for (const item of items) {
    try {
      return await fn(item);
    } catch (err) {
      last = err;
      if (err instanceof UpstreamError && err.final) break;
    }
  }
  throw last instanceof Error ? last : new UpstreamError('no upstream');
}

export class TtlCache<V> {
  private map = new Map<string, { value: V; exp: number }>();
  private inflight = new Map<string, Promise<V>>();
  constructor(private max = 2000) {}

  get(key: string): V | undefined {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (hit.exp < Date.now()) {
      this.map.delete(key);
      return undefined;
    }
    return hit.value;
  }

  set(key: string, value: V, ttl: number): void {
    this.map.delete(key);
    this.map.set(key, { value, exp: Date.now() + ttl });
    while (this.map.size > this.max) {
      const first = this.map.keys().next().value;
      if (first === undefined) break;
      this.map.delete(first);
    }
  }

  wrap(key: string, ttl: number, load: () => Promise<V>): Promise<V> {
    const hit = this.get(key);
    if (hit !== undefined) return Promise.resolve(hit);
    const running = this.inflight.get(key);
    if (running) return running;
    const p = load()
      .then((value) => {
        this.set(key, value, ttl);
        return value;
      })
      .finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }
}

export async function mapLimit<I, T>(items: I[], limit: number, fn: (item: I) => Promise<T>): Promise<T[]> {
  const result = new Array<T>(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const k = i;
      i += 1;
      result[k] = await fn(items[k]);
    }
  });
  await Promise.all(workers);
  return result;
}

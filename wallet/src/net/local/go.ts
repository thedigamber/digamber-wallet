import { nativeHttp } from '../../app/bridge';
import { failure } from '../api';
import table from '../services.json';

interface Service {
  to: string[];
  get?: string[];
  post?: string[];
  rpc?: string[];
  gap?: number;
  once?: boolean;
  timeout?: number;
  headers?: Record<string, string>;
  key?: { id: string; must?: boolean };
}

const SERVICES = table as unknown as Record<string, Service>;
const TYPES = new Set(['application/json', 'text/plain', 'application/octet-stream', 'application/cbor', 'application/x-binary', 'application/x-www-form-urlencoded']);
const HIDDEN = /%(2e|2f|5c|00|0a|0d)|\\|(^|\/)\.{1,2}(\/|$)|\/\//i;
const TOTAL_MS = 26_000;
const ONE_MS = 14_000;
const turns = new Map<string, number>();

function fits(rules: string[] | undefined, pathname: string): boolean {
  return Boolean(rules && rules.some((r) => new RegExp(`^(?:${r})$`).test(pathname)));
}

interface Envelope {
  k: string;
  t: string;
  b: string;
}

function envelopeOf(service: Service, body: unknown): Envelope | null {
  if (!body || typeof body !== 'object') return null;
  const e = body as Partial<Envelope>;
  if ((e.k !== 'text' && e.k !== 'b64') || typeof e.t !== 'string' || !TYPES.has(e.t) || typeof e.b !== 'string') return null;
  if (service.rpc) {
    try {
      const j = JSON.parse(e.b) as { method?: unknown };
      if (typeof j.method !== 'string' || !service.rpc.includes(j.method)) return null;
    } catch {
      return null;
    }
  }
  return e as Envelope;
}

async function turn(id: string, gap: number): Promise<void> {
  if (!gap) return;
  const now = Date.now();
  const at = Math.max(now, turns.get(id) ?? 0);
  turns.set(id, at + gap);
  if (at > now) await new Promise((done) => window.setTimeout(done, at - now));
}

export async function goRoute(method: string, id: string, path: string, body: unknown): Promise<Response | null> {
  const service = SERVICES[id];
  if (!service || service.key?.must) return null;
  const at = path.indexOf('?');
  const pathname = at < 0 ? path : path.slice(0, at);
  if (HIDDEN.test(pathname) || !fits(method === 'POST' ? service.post : service.get, pathname)) return null;
  const envelope = method === 'POST' ? envelopeOf(service, body) : null;
  if (method === 'POST' && !envelope) return failure(400, 'Invalid request', 'VALIDATION_ERROR');
  await turn(id, service.gap ?? 0);
  const started = Date.now();
  let last: Response | null = null;
  for (const base of service.to) {
    const left = TOTAL_MS - (Date.now() - started);
    if (left < 1500) break;
    try {
      const headers: Record<string, string> = { Accept: 'application/json', ...(envelope ? { 'Content-Type': envelope.t } : {}) };
      const r = await nativeHttp({ url: base + path, method, headers, body: envelope?.b, b64: envelope?.k === 'b64' || undefined, timeout: Math.min(service.timeout ?? ONE_MS, left) });
      const looksJson = /^\s*[[{"\d]|^\s*(true|false|null)\s*$/.test(r.body);
      const res = new Response(r.body, { status: r.status >= 200 && r.status < 600 ? r.status : 502, headers: { 'Content-Type': looksJson ? 'application/json' : 'text/plain', 'X-Svc': '1' } });
      if (r.status !== 403 && r.status !== 408 && r.status !== 429 && r.status < 500) return res;
      last = res;
    } catch {
      if (method === 'POST' && service.once) break;
    }
  }
  return last ?? failure(502, 'The network did not answer. Try again in a moment.');
}

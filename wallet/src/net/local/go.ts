import { nativeHttp } from '../../app/bridge';
import { failure } from '../api';
import table from '../services.json';
import { Resting } from './hosts';
import { asBlockbook, type Got } from './zec';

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
  as?: string;
}

const SERVICES = table as unknown as Record<string, Service>;
const TYPES = new Set(['application/json', 'text/plain', 'application/octet-stream', 'application/cbor', 'application/x-binary', 'application/x-www-form-urlencoded']);
const HIDDEN = /%(2e|2f|5c|00|0a|0d)|\\|(^|\/)\.{1,2}(\/|$)|\/\//i;
const TOTAL_MS = 26_000;
const ONE_MS = 14_000;
const turns = new Map<string, number>();
const resting = new Resting();
const JSON_HEAD = /^\s*[[{"\d]|^\s*(true|false|null)\s*$/;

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
  const got =
    service.as === 'zecblock'
      ? await asBlockbook(method, path, envelope?.b ?? '', (m, p, b) => askAll(service, m, p, b === undefined ? null : { k: 'text', t: 'application/json', b }))
      : await askAll(service, method, path, envelope);
  if (!got) return failure(502, 'The network did not answer. Try again in a moment.');
  return new Response(got.body, { status: got.status >= 200 && got.status < 600 ? got.status : 502, headers: { 'Content-Type': JSON_HEAD.test(got.body) ? 'application/json' : 'text/plain', 'X-Svc': '1' } });
}

function restFor(r: Got, many: boolean): number {
  if (r.status === 429) return 60_000;
  if (r.status === 403) return 300_000;
  if (r.status === 408 || r.status >= 500) return r.status === 500 && JSON_HEAD.test(r.body) && /failed to execute message|insufficient|out of gas|account sequence/i.test(r.body.slice(0, 2000)) ? 0 : 60_000;
  return many && r.status >= 400 && !JSON_HEAD.test(r.body) ? 300_000 : 0;
}

async function askAll(service: Service, method: string, path: string, envelope: Envelope | null): Promise<Got | null> {
  const started = Date.now();
  const single = method === 'POST' && Boolean(service.once);
  let last: Got | null = null;
  for (const base of resting.order(service.to)) {
    const left = TOTAL_MS - (Date.now() - started);
    if (left < 1500) break;
    try {
      const headers: Record<string, string> = { Accept: 'application/json', ...(envelope ? { 'Content-Type': envelope.t } : {}) };
      const r = await nativeHttp({ url: base + path, method: method === 'POST' ? 'POST' : 'GET', headers, body: envelope?.b, b64: envelope?.k === 'b64' || undefined, timeout: Math.min(service.timeout ?? ONE_MS, left) });
      const pause = restFor(r, service.to.length > 1 && !single);
      if (!pause) {
        resting.wake(base);
        return r;
      }
      resting.rest(base, pause);
      last = r;
    } catch {
      resting.rest(base, 60_000);
      if (single) break;
    }
  }
  return last;
}

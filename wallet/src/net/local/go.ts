import { nativeHttp } from '../../app/bridge';
import { failure } from '../api';
import table from '../services.json';
import { electrumBook, electrumInsight } from './electrum';
import { Resting, SLOW_MS, inTurn } from './hosts';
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
  then?: string;
}

const SERVICES = table as unknown as Record<string, Service>;
const TYPES = new Set(['application/json', 'text/plain', 'application/octet-stream', 'application/cbor', 'application/x-binary', 'application/x-www-form-urlencoded']);
const HIDDEN = /%(2e|2f|5c|00|0a|0d)|\\|(^|\/)\.{1,2}(\/|$)|\/\//i;
const TOTAL_MS = 26_000;
const ONE_MS = 14_000;
const PATIENCE_MS = 4000;
const SENDS = /send|submit|push|broadcast/i;
const LOOKS = /\/simulate$|estimate/i;
const turns = new Map<string, number>();
const resting = new Resting();
const HOST_CODES = new Set([4, 8, 12, 14]);
const TROUBLE = /connection refused|connect: |no such host|unavailable|timed? ?out|deadline|relay send failed|failed to marshal|unexpected eof|broken pipe|connection reset|transport|goroutine|panic|not ready|catching up|height .* (is not|not) available|pruned/i;

function looksJson(body: string): boolean {
  const head = body.slice(0, 64).trim();
  return /^[[{"]/.test(head) || /^(-?\d+(\.\d+)?|true|false|null)$/.test(head);
}

function settled(r: Got): boolean {
  if (r.status !== 500 || !looksJson(r.body)) return false;
  try {
    const j = JSON.parse(r.body) as { code?: unknown; message?: unknown } | null;
    if (!j || typeof j.code !== 'number' || typeof j.message !== 'string') return false;
    return !HOST_CODES.has(j.code) && !TROUBLE.test(j.message);
  } catch {
    return false;
  }
}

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
  const got = await askOne(id, service, method, path, envelope);
  if (!got) return failure(502, 'The network did not answer. Try again in a moment.');
  return new Response(got.body, { status: got.status >= 200 && got.status < 600 ? got.status : 502, headers: { 'Content-Type': looksJson(got.body) ? 'application/json' : 'text/plain', 'X-Svc': '1' } });
}

function shaped(shape: string, id: string, service: Service, method: string, path: string, envelope: Envelope | null): Promise<Got | null> {
  const body = envelope?.b ?? '';
  if (shape === 'electrum') return electrumBook(method, path, body, id);
  if (shape === 'insight') return electrumInsight(method, path, body, id);
  return asBlockbook(method, path, body, (m, p, b) => askAll(service, m, p, b === undefined ? null : { k: 'text', t: 'application/json', b }));
}

function answered(r: Got | null): boolean {
  return r !== null && r.status < 500 && ![401, 403, 408, 429].includes(r.status) && (r.status < 400 || looksJson(r.body));
}

async function askOne(id: string, service: Service, method: string, path: string, envelope: Envelope | null): Promise<Got | null> {
  const own = () => (service.as ? shaped(service.as, id, service, method, path, envelope) : askAll(service, method, path, envelope));
  if (!service.then) return own();
  const other = service.then;
  const steps = [own, () => shaped(other, id, service, method, path, envelope)];
  if (service.to.every((u) => resting.tired(u))) steps.reverse();
  const first = await steps[0]().catch(() => null);
  if (answered(first)) return first;
  const next = await steps[1]().catch(() => null);
  return answered(next) ? next : (first ?? next);
}

function restFor(r: Got, many: boolean): number {
  if (r.status === 429) return 60_000;
  if (r.status === 403) return 300_000;
  if (r.status === 408 || r.status >= 500) return settled(r) ? 0 : 60_000;
  return many && r.status >= 400 && !looksJson(r.body) ? 300_000 : 0;
}

function onlyReads(service: Service, method: string, path: string, envelope: Envelope | null): boolean {
  if (method !== 'POST') return true;
  if (service.once) return false;
  if (!service.rpc) return LOOKS.test(path.split('?')[0]);
  try {
    return !SENDS.test(String((JSON.parse(envelope?.b ?? '') as { method?: unknown }).method));
  } catch {
    return false;
  }
}

async function askAll(service: Service, method: string, path: string, envelope: Envelope | null): Promise<Got | null> {
  const started = Date.now();
  const single = method === 'POST' && Boolean(service.once);
  const list = resting.order(service.to);
  let last: Got | null = null;
  const attempt = async (base: string): Promise<Got | null> => {
    const left = TOTAL_MS - (Date.now() - started);
    if (left < 1500) return null;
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
    }
    return null;
  };
  const { value, slow } = await inTurn(single ? list.slice(0, 1) : list, attempt, onlyReads(service, method, path, envelope) ? PATIENCE_MS : 0);
  for (const base of slow) resting.rest(base, SLOW_MS);
  return value ?? last;
}

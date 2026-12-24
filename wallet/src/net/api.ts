import { hasNativeNet, nativeNetKnown } from '../app/bridge';

const DOWN_MS = 60_000;
const SERVER_TIMEOUT_MS = 9_000;
let downUntil = 0;

const NEAR = new Set(['lifi', 'jup', 'raydium', 'symbiosis', 'across', 'debridge', 'skip', 'coffee', 'exolix', 'kyber', 'velora', 'openocean', 'ton', 'stx']);

function goesStraight(path: string): boolean {
  const m = /^\/api\/go\/([a-z0-9-]+)\//.exec(path);
  return m !== null && NEAR.has(m[1]);
}

type Local = (method: string, path: string, body: unknown) => Promise<Response | null>;
let localModule: Promise<Local> | null = null;

function loadLocal(): Promise<Local> {
  if (!localModule) localModule = import('./local/index').then((m) => m.handle);
  return localModule;
}

function isJson(res: Response): boolean {
  return /application\/json/i.test(res.headers.get('content-type') || '');
}

function serverGone(res: Response): boolean {
  return res.status >= 500 && !isJson(res);
}

function upstreamFailed(res: Response): boolean {
  return res.status === 502 && isJson(res);
}

function parseBody(init: RequestInit): unknown {
  if (typeof init.body !== 'string' || !init.body) return undefined;
  try {
    return JSON.parse(init.body);
  } catch {
    return undefined;
  }
}

async function timedFetch(path: string, init: RequestInit, ms: number): Promise<Response> {
  if (!ms) return fetch(path, init);
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), ms);
  const outer = init.signal;
  const relay = () => ctrl.abort();
  if (outer) {
    if (outer.aborted) ctrl.abort();
    else outer.addEventListener('abort', relay, { once: true });
  }
  try {
    return await fetch(path, { ...init, signal: ctrl.signal });
  } finally {
    window.clearTimeout(timer);
    outer?.removeEventListener('abort', relay);
  }
}

async function local(path: string, init: RequestInit): Promise<Response | null> {
  try {
    const handle = await loadLocal();
    return await handle(String(init.method || 'GET').toUpperCase(), path, parseBody(init));
  } catch {
    return null;
  }
}

export function warmNet(): void {
  hasNativeNet().catch(() => false);
}

export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const native = nativeNetKnown() === true;
  if (native && Date.now() < downUntil) {
    const r = await local(path, init);
    if (r) return r;
  }
  if (native && goesStraight(path)) {
    const r = await local(path, init);
    if (r && (r.ok || (r.status >= 400 && r.status < 500 && ![401, 403, 408, 429].includes(r.status)))) return r;
    if (init.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  }
  let res: Response;
  try {
    res = await timedFetch(path, init, native ? (path.startsWith('/api/go/') ? 40_000 : SERVER_TIMEOUT_MS) : 0);
  } catch (err) {
    if (init.signal?.aborted || !(await hasNativeNet())) throw err;
    downUntil = Date.now() + DOWN_MS;
    const r = await local(path, init);
    if (r) return r;
    throw err;
  }
  if (serverGone(res)) {
    if (!(await hasNativeNet())) return res;
    downUntil = Date.now() + DOWN_MS;
    return (await local(path, init)) || res;
  }
  downUntil = 0;
  if (path.startsWith('/api/go/') && !res.headers.has('x-svc') && (await hasNativeNet())) return (await local(path, init)) || res;
  if (upstreamFailed(res) && (await hasNativeNet())) {
    const r = await local(path, init);
    if (r && r.ok) return r;
  }
  return res;
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

export function failure(status: number, message: string, code = 'UPSTREAM'): Response {
  return json({ success: false, error: { code, message } }, status);
}

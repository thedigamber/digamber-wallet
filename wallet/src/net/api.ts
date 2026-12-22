import { hasNativeNet, nativeNetKnown } from '../app/bridge';

const DOWN_MS = 60_000;
const SERVER_TIMEOUT_MS = 9_000;
let downUntil = 0;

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
  let res: Response;
  try {
    res = await timedFetch(path, init, native ? SERVER_TIMEOUT_MS : 0);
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

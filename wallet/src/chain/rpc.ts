import { FetchRequest, JsonRpcProvider, Network, type FetchCancelSignal, type GetUrlResponse } from 'ethers';
import { apiFetch } from '../net/api';

const providers = new Map<string, JsonRpcProvider>();

async function viaApi(path: string, req: FetchRequest, signal?: FetchCancelSignal): Promise<GetUrlResponse> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), req.timeout);
  signal?.addListener(() => ctrl.abort());
  try {
    const body = req.body;
    const res = await apiFetch(path, {
      method: req.method,
      credentials: 'omit',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: body ? new TextDecoder().decode(body) : undefined,
      signal: ctrl.signal,
    });
    const bytes = new Uint8Array(await res.arrayBuffer());
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      headers[k.toLowerCase()] = v;
    });
    return { statusCode: res.status, statusMessage: res.statusText, headers, body: bytes.length ? bytes : null };
  } finally {
    window.clearTimeout(timer);
  }
}

function make(path: string, chainId: number): JsonRpcProvider {
  const req = new FetchRequest(new URL(path, window.location.origin).href);
  req.timeout = 25_000;
  req.getUrlFunc = (r, signal) => viaApi(path, r, signal);
  return new JsonRpcProvider(req, Network.from(chainId), { staticNetwork: Network.from(chainId), batchMaxCount: 20, batchStallTime: 8 });
}

export function provider(chainId: number): JsonRpcProvider {
  const key = `rpc:${chainId}`;
  let p = providers.get(key);
  if (!p) {
    p = make(`/api/rpc/${chainId}`, chainId);
    providers.set(key, p);
  }
  return p;
}

export function gaslessProvider(chainId: number): JsonRpcProvider {
  const key = `gasless:${chainId}`;
  let p = providers.get(key);
  if (!p) {
    p = make(`/api/gasless/${chainId}`, chainId);
    providers.set(key, p);
  }
  return p;
}

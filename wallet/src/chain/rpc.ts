import { FetchRequest, JsonRpcProvider, Network, type FetchCancelSignal, type GetUrlResponse } from 'ethers';
import { apiFetch } from '../net/api';
import { evmNetwork } from './networks';

const providers = new Map<string, JsonRpcProvider>();

type Wrap = (call: string) => string;

async function viaApi(path: string, req: FetchRequest, signal?: FetchCancelSignal, wrap?: Wrap): Promise<GetUrlResponse> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), req.timeout);
  signal?.addListener(() => ctrl.abort());
  try {
    const raw = req.body ? new TextDecoder().decode(req.body) : undefined;
    const body = raw && wrap ? wrap(raw) : raw;
    const res = await apiFetch(path, {
      method: req.method,
      credentials: 'omit',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body,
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

function make(path: string, chainId: number, wrap?: Wrap): JsonRpcProvider {
  const req = new FetchRequest(new URL(path, window.location.origin).href);
  req.timeout = 25_000;
  req.getUrlFunc = (r, signal) => viaApi(path, r, signal, wrap);
  return new JsonRpcProvider(req, Network.from(chainId), { staticNetwork: Network.from(chainId), batchMaxCount: 20, batchStallTime: 8 });
}

export function viaUrls(chainId: number, urls: string[]): JsonRpcProvider {
  const list = JSON.stringify(urls);
  return make('/api/own-rpc', chainId, (call) => `{"urls":${list},"call":${call}}`);
}

export function provider(chainId: number): JsonRpcProvider {
  const own = evmNetwork(chainId)?.rpc;
  const key = own ? `own:${chainId}:${own.join(' ')}` : `rpc:${chainId}`;
  let p = providers.get(key);
  if (!p) {
    p = own ? viaUrls(chainId, own) : make(`/api/rpc/${chainId}`, chainId);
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

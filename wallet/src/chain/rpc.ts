import { FetchRequest, JsonRpcProvider, Network } from 'ethers';

const providers = new Map<string, JsonRpcProvider>();

function make(path: string, chainId: number): JsonRpcProvider {
  const req = new FetchRequest(new URL(path, window.location.origin).href);
  req.timeout = 25_000;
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

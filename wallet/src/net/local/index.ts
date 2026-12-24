import { WALLET_VERSION } from '../../app/version';
import { VAULT_FALLBACK } from '../../ui/brand';
import { json } from '../api';
import { evmRpc, gaslessOff, ownRpc } from './evm';
import { goRoute } from './go';
import { basePricesRoute, chartRoute, tokenPricesRoute } from './prices';
import { solHistoryRoute, solRpcRoute } from './sol';
import { tronRoute } from './tron';
import { utxoRoute } from './utxo';

function segments(pathname: string): string[] | null {
  try {
    return pathname
      .split('/')
      .filter(Boolean)
      .map((s) => decodeURIComponent(s));
  } catch {
    return null;
  }
}

export async function handle(method: string, path: string, body: unknown): Promise<Response | null> {
  let url: URL;
  try {
    url = new URL(path, 'https://wallet.invalid');
  } catch {
    return null;
  }
  if (url.pathname.startsWith('/api/go/')) {
    const m = /^\/api\/go\/([a-z0-9-]{2,24})(\/.*)$/.exec(path);
    return m ? goRoute(method, m[1], m[2], body) : null;
  }
  const parts = segments(url.pathname);
  if (!parts || parts[0] !== 'api' || parts.length < 2) return null;
  const [, area, ...rest] = parts;
  if (area === 'config' && method === 'GET' && !rest.length) {
    return json({ gasless: false, vaultUrl: VAULT_FALLBACK, signInUrl: VAULT_FALLBACK, version: WALLET_VERSION, filmSong: false });
  }
  if (area === 'prices') {
    if (method === 'GET' && !rest.length) return basePricesRoute();
    if (method === 'POST' && rest.length === 1 && rest[0] === 'tokens') return tokenPricesRoute(body);
    if (method === 'GET' && rest.length === 1 && rest[0] === 'chart') return chartRoute(url.searchParams);
    return null;
  }
  if ((area === 'rpc' || area === 'gasless') && method === 'POST' && rest.length === 1 && /^\d{1,10}$/.test(rest[0])) {
    return area === 'rpc' ? evmRpc(Number(rest[0]), body) : gaslessOff();
  }
  if (area === 'own-rpc' && method === 'POST' && !rest.length) return ownRpc(body);
  if (area === 'utxo' && rest.length >= 2) return utxoRoute(method, rest[0], rest.slice(1), body);
  if (area === 'sol') {
    if (method === 'POST' && !rest.length) return solRpcRoute(body);
    if (method === 'GET' && rest.length === 2 && rest[0] === 'history') return solHistoryRoute(rest[1]);
    return null;
  }
  if (area === 'tron' && rest.length >= 1) return tronRoute(method, rest, body);
  return null;
}

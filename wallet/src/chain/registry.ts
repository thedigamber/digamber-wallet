import { isBuiltIn, type AddedNetwork } from './networks';
import { viaUrls } from './rpc';

type Entry = [number, string, string, string, number, string, string[], number, string?];

let list: Promise<AddedNetwork[]> | null = null;

function fromEntry(r: Entry): AddedNetwork {
  return { chainId: r[0], name: r[1], symbol: r[2], coinName: r[3] || r[2], decimals: r[4] || 18, explorer: r[5], rpc: r[6], own: false, ...(r[7] ? { test: true } : {}), ...(r[8] ? { price: r[8] } : {}) };
}

export function loadRegistry(): Promise<AddedNetwork[]> {
  if (!list) {
    const p = fetch('/networks/evm.json', { credentials: 'omit' })
      .then((r) => (r.ok ? (r.json() as Promise<{ n?: Entry[] }>) : Promise.reject(new Error('The list did not load.'))))
      .then((j) => (Array.isArray(j.n) ? j.n.map(fromEntry) : []));
    list = p;
    p.catch(() => {
      if (list === p) list = null;
    });
  }
  return list;
}

export async function registryNetwork(chainId: number): Promise<AddedNetwork | null> {
  if (isBuiltIn(String(chainId))) return null;
  return (await loadRegistry().catch(() => [])).find((n) => n.chainId === chainId) ?? null;
}

const BAD_HOST = /(^|\.)(localhost|local|internal|intranet|lan|home|arpa|test|invalid|example|onion)$/;
const PORTS = new Set(['', '443', '2053', '2083', '2087', '2096', '8443', '8545', '8546', '9545', '9650']);

export function cleanRpc(text: string): string | null {
  let u: URL;
  try {
    u = new URL(text.trim());
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  if (u.protocol !== 'https:' || u.username || u.password || u.hash || !PORTS.has(u.port)) return null;
  if (host.startsWith('[') || /^[\d.]+$/.test(host) || !host.includes('.') || BAD_HOST.test(host)) return null;
  return u.href.length <= 300 ? u.href.replace(/\/$/, u.pathname === '/' && !u.search ? '' : '/') : null;
}

export function cleanSite(text: string): string | null {
  const t = text.trim();
  if (!t) return '';
  try {
    const u = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`);
    if (u.protocol !== 'https:' || u.username || u.password || !u.hostname.includes('.')) return null;
    return `${u.origin}${u.pathname}`.replace(/\/+$/, '').slice(0, 200);
  } catch {
    return null;
  }
}

export async function askChainId(urls: string[]): Promise<number> {
  const raw: unknown = await viaUrls(1, urls).send('eth_chainId', []);
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('No chain ID');
  return id;
}

export async function goodUrls(chainId: number, urls: string[]): Promise<string[]> {
  const answers = await Promise.all(
    urls.slice(0, 5).map((u) =>
      askChainId([u])
        .then((id) => (id === chainId ? u : null))
        .catch(() => null),
    ),
  );
  return answers.filter((u): u is string => u !== null);
}

export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

const text = (s: string, max: number) => s.replace(/[^\p{L}\p{N} ._$()&'-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, max);

export function tidyNetwork(a: { chainId: number; name: string; symbol: string; coinName?: string; decimals?: number; explorer?: string; rpc: string[] }): AddedNetwork | null {
  const symbol = a.symbol.replace(/[^\p{L}\p{N}.$-]/gu, '').slice(0, 12);
  const decimals = a.decimals ?? 18;
  const rpc = [...new Set(a.rpc.map(cleanRpc).filter((u): u is string => u !== null))].slice(0, 5);
  if (!Number.isSafeInteger(a.chainId) || a.chainId <= 0 || !symbol || !rpc.length || !Number.isInteger(decimals) || decimals < 1 || decimals > 36) return null;
  const name = text(a.name, 40) || `Chain ${a.chainId}`;
  return { chainId: a.chainId, name, symbol, coinName: text(a.coinName || symbol, 40) || symbol, decimals, explorer: cleanSite(a.explorer ?? '') ?? '', rpc, own: true };
}

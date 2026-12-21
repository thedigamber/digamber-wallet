import { getAddress } from 'ethers';
import { base58, bech32, bech32m } from '@scure/base';
import { b58check } from '../core/keys';
import { EVM_NETWORKS, mustNetwork, network, type UtxoNetwork } from './networks';

function evmOk(text: string): string | null {
  if (!/^0x[0-9a-fA-F]{40}$/.test(text)) return null;
  try {
    return getAddress(text);
  } catch {
    return null;
  }
}

function segwitOk(text: string, hrp: string): boolean {
  const lower = text.toLowerCase();
  if (text !== lower && text !== text.toUpperCase()) return false;
  if (!lower.startsWith(`${hrp}1`)) return false;
  try {
    const d = bech32.decode(lower as `${string}1${string}`);
    if (d.prefix !== hrp || d.words[0] !== 0) throw new Error('v0');
    const prog = bech32.fromWords(d.words.slice(1));
    return prog.length === 20 || prog.length === 32;
  } catch {
    try {
      const d = bech32m.decode(lower as `${string}1${string}`);
      if (d.prefix !== hrp || d.words[0] < 1 || d.words[0] > 16) return false;
      const prog = bech32m.fromWords(d.words.slice(1));
      return prog.length >= 2 && prog.length <= 40 && (d.words[0] !== 1 || prog.length === 32);
    } catch {
      return false;
    }
  }
}

function base58Version(text: string): number | null {
  if (!/^[1-9A-HJ-NP-Za-km-z]{25,36}$/.test(text)) return null;
  try {
    const raw = b58check.decode(text);
    return raw.length === 21 ? raw[0] : null;
  } catch {
    return null;
  }
}

function utxoOk(n: UtxoNetwork, text: string): boolean {
  if (n.bech32 && segwitOk(text, n.bech32)) return true;
  const v = base58Version(text);
  if (v === null) return false;
  if (n.coin === 'ltc') return v === 0x30 || v === 0x32 || v === 0x05;
  return v === n.pubKeyHash || v === n.scriptHash;
}

function solOk(text: string): boolean {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(text)) return false;
  try {
    return base58.decode(text).length === 32;
  } catch {
    return false;
  }
}

function tronOk(text: string): boolean {
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(text)) return false;
  return base58Version(text) === 0x41;
}

export function normalizeAddress(net: string, text: string): string | null {
  const n = network(net);
  const t = String(text || '').trim();
  if (!n || !t) return null;
  switch (n.family) {
    case 'evm':
      return evmOk(t);
    case 'utxo':
      return utxoOk(n, t) ? (n.bech32 && t.toLowerCase().startsWith(`${n.bech32}1`) ? t.toLowerCase() : t) : null;
    case 'sol':
      return solOk(t) ? t : null;
    case 'tron':
      return tronOk(t) ? t : null;
  }
}

export function familiesFor(text: string): string[] {
  const t = String(text || '').trim();
  const out: string[] = [];
  if (evmOk(t)) out.push('evm');
  for (const id of ['btc', 'ltc', 'doge'] as const) if (utxoOk(mustNetwork(id) as UtxoNetwork, t)) out.push(id);
  if (tronOk(t)) out.push('tron');
  else if (solOk(t)) out.push('sol');
  return out;
}

export interface PaymentRequest {
  address: string;
  nets: string[];
  amount?: string;
  token?: string;
}

const SCHEMES: Record<string, string> = { bitcoin: 'btc', litecoin: 'ltc', dogecoin: 'doge', solana: 'sol', tron: 'tron' };

function cleanAmount(v: string | null): string | undefined {
  if (!v) return undefined;
  const t = v.trim();
  return /^\d+(\.\d+)?$/.test(t) ? t : undefined;
}

export function parsePayment(raw: string): PaymentRequest | null {
  const text = String(raw || '').trim();
  if (!text) return null;
  const m = /^([a-zA-Z][a-zA-Z0-9+.-]*):(.+)$/.exec(text);
  if (m && !/^0x/i.test(text)) {
    const scheme = m[1].toLowerCase();
    const rest = m[2].replace(/^\/\//, '');
    const [path, query = ''] = rest.split('?');
    const params = new URLSearchParams(query);
    if (scheme === 'ethereum') {
      const em = /^(?:pay-)?(0x[0-9a-fA-F]{40})(?:@(\d+))?(?:\/(transfer))?$/.exec(path);
      if (!em) return null;
      const chain = em[2] ? String(Number(em[2])) : '1';
      if (!network(chain) || network(chain)?.family !== 'evm') return null;
      if (em[3] === 'transfer') {
        const to = evmOk(params.get('address') || '');
        const token = evmOk(em[1]);
        if (!to || !token) return null;
        return { address: to, nets: [chain], token };
      }
      const to = evmOk(em[1]);
      if (!to) return null;
      return { address: to, nets: [chain] };
    }
    const net = SCHEMES[scheme];
    if (!net) return null;
    const address = normalizeAddress(net, decodeURIComponent(path));
    if (!address) return null;
    const token = net === 'sol' ? params.get('spl-token') || undefined : undefined;
    return { address, nets: [net], amount: cleanAmount(params.get('amount')), token: token && solOk(token) ? token : undefined };
  }
  const fams = familiesFor(text);
  if (!fams.length) return null;
  const nets = fams.flatMap((f) => (f === 'evm' ? EVM_NETWORKS.map((n) => n.id) : [f]));
  const address = fams[0] === 'evm' ? (evmOk(text) as string) : normalizeAddress(fams[0] === 'evm' ? '1' : fams[0], text) || text;
  return { address, nets };
}

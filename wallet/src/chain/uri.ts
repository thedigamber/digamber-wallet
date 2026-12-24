import { getAddress } from 'ethers';
import { base58, bech32, bech32m } from '@scure/base';
import { b58check } from '../core/keys';
import { algoDecode, c32Decode, cardanoDecode, filDecode, ss58Decode, ss58Encode, stellarDecode, tezosDecode, tonParse, tonText, unbech, xrpDecode, xrpXAddress } from './more/addr';
import { coinNormal } from './more/coin-tx';
import { NETWORKS, allNetworks, mustNetwork, network, type Network, type UtxoNetwork } from './networks';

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

const NEAR_NAME = /^(([a-z\d]+[-_])*[a-z\d]+\.)*([a-z\d]+[-_])*[a-z\d]+$/;

function nearOk(t: string): boolean {
  if (/^[0-9a-f]{64}$/.test(t)) return true;
  return t.length >= 5 && t.length <= 64 && /\.(near|tg|sweat|aurora)$/.test(t) && NEAR_NAME.test(t);
}

function hexAddress(t: string): string | null {
  return /^0x[0-9a-fA-F]{60,64}$/.test(t) ? `0x${t.slice(2).toLowerCase().padStart(64, '0')}` : null;
}

function moreOk(n: Network, t: string): string | null {
  switch (n.family) {
    case 'ton': {
      const a = tonParse(t);
      return a ? tonText(a, a.bounce) : null;
    }
    case 'xrp':
      return xrpDecode(t) ? t : (xrpXAddress(t)?.address ?? null);
    case 'cosmos':
      return unbech(n.prefix, t, [20, 32]) ? t : null;
    case 'sui':
    case 'aptos':
      return hexAddress(t);
    case 'near':
      return nearOk(t) ? t : null;
    case 'stellar':
      return stellarDecode(t) ? t : null;
    case 'polkadot': {
      const d = ss58Decode(t);
      return d && (d.prefix === n.ss58 || d.prefix === 42 || d.prefix === 0) ? ss58Encode(n.ss58, d.pub) : null;
    }
    case 'cardano':
      return cardanoDecode(t) ? t : null;
    case 'algorand':
      return algoDecode(t) ? t : null;
    case 'tezos':
      return tezosDecode(t) ? t : null;
    case 'mvx':
      return unbech('erd', t, [32]) ? t : null;
    case 'vechain':
      return evmOk(t);
    case 'filecoin':
      return filDecode(t) ? t : null;
    case 'stacks': {
      const [addr, name] = t.split('.');
      const d = c32Decode(addr);
      if (!d || (d.version !== 22 && d.version !== 20)) return null;
      return name === undefined ? addr.toUpperCase() : /^[a-zA-Z][a-zA-Z0-9_-]{0,127}$/.test(name) ? `${addr.toUpperCase()}.${name}` : null;
    }
    case 'coin':
      return coinNormal(n.kind, t);
    default:
      return null;
  }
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
    default:
      return moreOk(n, t);
  }
}

export function hiddenTag(net: string, text: string): string | null {
  if (net !== 'xrp') return null;
  const x = xrpXAddress(String(text || '').trim());
  return x && x.tag !== null ? String(x.tag) : null;
}

const SINGLE = NETWORKS.filter((n) => n.family !== 'evm' && n.family !== 'utxo' && n.family !== 'sol' && n.family !== 'tron' && n.family !== 'vechain');

export function familiesFor(text: string): string[] {
  const t = String(text || '').trim();
  const out: string[] = [];
  if (evmOk(t)) out.push('evm');
  for (const id of ['btc', 'ltc', 'doge'] as const) if (utxoOk(mustNetwork(id) as UtxoNetwork, t)) out.push(id);
  if (tronOk(t)) out.push('tron');
  else if (solOk(t)) out.push('sol');
  for (const n of SINGLE) {
    if (n.family === 'near' && /^[0-9a-f]{64}$/.test(t)) continue;
    if (n.family === 'coin' && n.kind === 'bch' && !/^(bitcoincash:)?[qp][0-9a-z]{41}$/i.test(t)) continue;
    if (n.family === 'filecoin' && /^0x/i.test(t)) continue;
    if (n.family === 'polkadot' && n.ss58 !== 0 && ss58Decode(t)?.prefix !== n.ss58) continue;
    if (moreOk(n, t)) out.push(n.id);
  }
  return out;
}

export function netsFor(family: string): string[] {
  return family === 'evm' ? allNetworks().filter((n) => n.family === 'evm' || n.family === 'vechain').map((n) => n.id) : [family];
}

export interface PaymentRequest {
  address: string;
  nets: string[];
  amount?: string;
  token?: string;
  memo?: string;
}

const SCHEMES: Record<string, string> = { bitcoin: 'btc', litecoin: 'ltc', dogecoin: 'doge', solana: 'sol', tron: 'tron', ton: 'ton', ripple: 'xrp', xrp: 'xrp', xrpl: 'xrp', stellar: 'xlm', cardano: 'ada', bitcoincash: 'bch', dash: 'dash', zcash: 'zec', algorand: 'algo', tezos: 'xtz', near: 'near', sui: 'sui', aptos: 'apt', cosmos: 'atom', polkadot: 'dot', filecoin: 'fil', vechain: 'vet', stacks: 'stx' };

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
    const address = normalizeAddress(net, decodeURIComponent(path.replace(/^(transfer|pay)\//, '').replace(/\/$/, '')));
    if (!address) return null;
    const memo = params.get('dt') || params.get('memo') || params.get('text') || params.get('note') || undefined;
    if (net !== 'sol' && net !== 'tron' && network(net)?.memo) return { address, nets: [net], amount: net === 'ton' || net === 'algo' ? undefined : cleanAmount(params.get('amount')), memo: memo?.slice(0, 120) };
    const token = net === 'sol' ? params.get('spl-token') || undefined : undefined;
    return { address, nets: [net], amount: cleanAmount(params.get('amount')), token: token && solOk(token) ? token : undefined };
  }
  const fams = familiesFor(text);
  if (!fams.length) return null;
  const nets = fams.flatMap(netsFor);
  const address = fams[0] === 'evm' ? (evmOk(text) as string) : normalizeAddress(fams[0] === 'evm' ? '1' : fams[0], text) || text;
  const tag = nets.includes('xrp') ? hiddenTag('xrp', text) : null;
  return tag ? { address, nets, memo: tag } : { address, nets };
}

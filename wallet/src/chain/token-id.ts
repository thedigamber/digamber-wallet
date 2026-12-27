import { isClosed } from './ending';
import { network, type Family } from './networks';
import { normalizeAddress } from './uri';

const COIN_TYPE = /^0x[0-9a-fA-F]{1,64}::[A-Za-z_]\w*::[A-Za-z_]\w*(<.+>)?$/;
const WITH_READER: ReadonlySet<Family> = new Set(['evm', 'sol', 'tron', 'ton', 'xrp', 'cosmos', 'sui', 'aptos', 'near', 'stellar', 'cardano', 'algorand', 'mvx', 'vechain']);

export function canAddTokens(net: string): boolean {
  const n = network(net);
  return Boolean(n && WITH_READER.has(n.family));
}

export function tokenIdOf(net: string, text: string): string | null {
  const n = network(net);
  const t = String(text || '').trim();
  if (!n || !t || t.length > 300 || /\s/.test(t)) return null;
  switch (n.family) {
    case 'evm':
    case 'vechain':
    case 'sol':
    case 'tron':
    case 'ton':
      return normalizeAddress(net, t);
    case 'sui':
      return COIN_TYPE.test(t) ? t : null;
    case 'aptos':
      return COIN_TYPE.test(t) || /^0x[0-9a-fA-F]{1,64}$/.test(t) ? t : null;
    case 'near':
      return /^[a-z0-9._-]{2,64}$/.test(t) ? t : null;
    case 'stellar':
      return /^[A-Za-z0-9]{1,12}-G[A-Z2-7]{55}$/.test(t) ? t : null;
    case 'xrp': {
      const m = /^(.{3,40})\.(r[1-9A-HJ-NP-Za-km-z]{24,34})$/.exec(t);
      if (!m) return null;
      if (/^([A-Za-z0-9]{3}|[0-9A-Fa-f]{40})$/.test(m[1])) return t;
      if (!/^[\x21-\x7e]{4,20}$/.test(m[1])) return null;
      return `${[...m[1]].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('').padEnd(40, '0').toUpperCase()}.${m[2]}`;
    }
    case 'algorand':
      return /^\d{1,20}$/.test(t) ? t : null;
    case 'mvx':
      return /^[A-Z0-9]{3,10}-[0-9a-f]{6}$/.test(t) ? t : null;
    case 'cardano':
      return /^[0-9a-fA-F]{56}\.?[0-9a-fA-F]{0,64}$/.test(t) ? t.toLowerCase() : null;
    case 'cosmos':
      return /^(ibc\/[0-9A-F]{64}|[a-z][a-zA-Z0-9/:._-]{2,127})$/.test(t) ? t : null;
    default:
      return null;
  }
}

const WORDS: Partial<Record<Family, { label: string; sample: string }>> = {
  evm: { label: 'Contract address', sample: '0x...' },
  vechain: { label: 'Contract address', sample: '0x...' },
  sol: { label: 'Mint address', sample: 'Mint address' },
  tron: { label: 'Contract address', sample: 'T...' },
  ton: { label: 'Contract address', sample: 'EQ...' },
  sui: { label: 'Coin type', sample: '0x...::coin::COIN' },
  aptos: { label: 'Coin address', sample: '0x...' },
  near: { label: 'Contract name', sample: 'token.near' },
  stellar: { label: 'Code and issuer', sample: 'USDC-GA5Z...' },
  xrp: { label: 'Code and issuer', sample: 'RLUSD.rMxC...' },
  algorand: { label: 'Asset ID', sample: '31566704' },
  mvx: { label: 'Token identifier', sample: 'USDC-c76f1f' },
  cardano: { label: 'Policy ID and asset name', sample: 'Policy ID and name in hex' },
  cosmos: { label: 'Token denom', sample: 'ibc/...' },
};

export function tokenWords(net: string): { label: string; sample: string } {
  const n = network(net);
  return (n && WORDS[n.family]) || { label: 'Contract address', sample: '0x...' };
}

const TRY: readonly string[] = ['1', 'sol', 'tron', 'ton', 'sui', 'xlm', 'xrp', 'egld'];

export function netsForToken(text: string, net: string | null): string[] {
  const t = String(text || '').trim();
  if (t.length < 11 || /\s/.test(t)) return [];
  if (net) return canAddTokens(net) && tokenIdOf(net, t) ? [net] : [];
  if (/^(ibc|factory)\//.test(t)) return ['osmo'];
  if (/\.near$/.test(t)) return ['near'];
  return TRY.filter((n) => !isClosed(n) && tokenIdOf(n, t) !== null);
}

export interface Token {
  chainId: number;
  address: string | null;
  symbol: string;
  name: string;
  decimals: number;
  icon: string | null;
  custom?: boolean;
}

export interface Chain {
  id: number;
  key: string;
  name: string;
  icon: string;
  explorer: string;
  eip1559: boolean;
  opStack: boolean;
  native: Token;
}

function native(chainId: number, symbol: string, name: string, icon: string): Token {
  return { chainId, address: null, symbol, name, decimals: 18, icon };
}

export const CHAINS: Chain[] = [
  { id: 56, key: 'bsc', name: 'BNB Chain', icon: '/icons/networks/bsc.svg', explorer: 'https://bscscan.com', eip1559: false, opStack: false, native: native(56, 'BNB', 'BNB', 'BNB') },
  { id: 1, key: 'eth', name: 'Ethereum', icon: '/icons/networks/eth.svg', explorer: 'https://etherscan.io', eip1559: true, opStack: false, native: native(1, 'ETH', 'Ethereum', 'ETH') },
  { id: 137, key: 'polygon', name: 'Polygon', icon: '/icons/networks/polygon.svg', explorer: 'https://polygonscan.com', eip1559: true, opStack: false, native: native(137, 'POL', 'Polygon', 'POL') },
  { id: 42161, key: 'arbitrum', name: 'Arbitrum', icon: '/icons/networks/arbitrum.svg', explorer: 'https://arbiscan.io', eip1559: true, opStack: false, native: native(42161, 'ETH', 'Ethereum', 'ETH') },
  { id: 8453, key: 'base', name: 'Base', icon: '/icons/networks/base.svg', explorer: 'https://basescan.org', eip1559: true, opStack: true, native: native(8453, 'ETH', 'Ethereum', 'ETH') },
  { id: 10, key: 'optimism', name: 'Optimism', icon: '/icons/networks/optimism.svg', explorer: 'https://optimistic.etherscan.io', eip1559: true, opStack: true, native: native(10, 'ETH', 'Ethereum', 'ETH') },
  { id: 43114, key: 'avalanche', name: 'Avalanche', icon: '/icons/networks/avalanche.svg', explorer: 'https://snowtrace.io', eip1559: true, opStack: false, native: native(43114, 'AVAX', 'Avalanche', 'AVAX') },
];

const BY_ID = new Map(CHAINS.map((c) => [c.id, c]));

export function chainById(id: number): Chain {
  const c = BY_ID.get(id);
  if (!c) throw new Error(`Network ${id} is not supported.`);
  return c;
}

export function isSupportedChain(id: number): boolean {
  return BY_ID.has(id);
}

export const BSC = 56;

function erc20(chainId: number, address: string, symbol: string, name: string, decimals: number, icon: string): Token {
  return { chainId, address, symbol, name, decimals, icon };
}

export const KNOWN_TOKENS: Token[] = [
  erc20(56, '0x55d398326f99059fF775485246999027B3197955', 'USDT', 'Tether USDT', 18, 'USDT'),
  erc20(56, '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', 'USDC', 'USD Coin', 18, 'USDC'),
  erc20(1, '0xdAC17F958D2ee523a2206206994597C13D831ec7', 'USDT', 'Tether USDT', 6, 'USDT'),
  erc20(1, '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', 'USDC', 'USD Coin', 6, 'USDC'),
  erc20(137, '0xc2132D05D31c914a87C6611C10748AEb04B58e8F', 'USDT', 'Tether USDT', 6, 'USDT'),
  erc20(137, '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', 'USDC', 'USD Coin', 6, 'USDC'),
  erc20(42161, '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', 'USDT', 'Tether USDT', 6, 'USDT'),
  erc20(42161, '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', 'USDC', 'USD Coin', 6, 'USDC'),
  erc20(8453, '0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2', 'USDT', 'Tether USDT', 6, 'USDT'),
  erc20(8453, '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', 'USDC', 'USD Coin', 6, 'USDC'),
  erc20(10, '0x94b008aA00579c1307B0EF2c499aD98a8ce58e58', 'USDT', 'Tether USDT', 6, 'USDT'),
  erc20(10, '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85', 'USDC', 'USD Coin', 6, 'USDC'),
  erc20(43114, '0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7', 'USDT', 'Tether USDT', 6, 'USDT'),
  erc20(43114, '0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E', 'USDC', 'USD Coin', 6, 'USDC'),
];

export const USDT_BSC = KNOWN_TOKENS[0];

export function tokenKey(t: Pick<Token, 'chainId' | 'address'>): string {
  return `${t.chainId}:${t.address ? t.address.toLowerCase() : 'native'}`;
}

export function allTokens(custom: Token[]): Token[] {
  const seen = new Set<string>();
  const out: Token[] = [];
  for (const t of [...CHAINS.map((c) => c.native), ...KNOWN_TOKENS, ...custom]) {
    const k = tokenKey(t);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(t);
  }
  return out;
}

export function iconUrl(icon: string | null): string | null {
  return icon ? `/icons/crypto/${icon}.svg` : null;
}

export function explorerTx(chainId: number, hash: string): string {
  return `${chainById(chainId).explorer}/tx/${hash}`;
}

export function explorerAddress(chainId: number, address: string): string {
  return `${chainById(chainId).explorer}/address/${address}`;
}

export function isStable(symbol: string): boolean {
  return symbol === 'USDT' || symbol === 'USDC';
}

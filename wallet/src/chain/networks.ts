export type Family = 'evm' | 'utxo' | 'sol' | 'tron';

interface Base {
  id: string;
  family: Family;
  name: string;
  symbol: string;
  coinName: string;
  decimals: number;
  explorer: string;
  tw?: string;
  llama?: string;
  price: string;
  rank: number;
}

export interface EvmNetwork extends Base {
  family: 'evm';
  chainId: number;
  l1Fee?: 'op' | 'scroll';
  legacyGas?: boolean;
  multicall: string;
}

export interface UtxoNetwork extends Base {
  family: 'utxo';
  coin: 'btc' | 'ltc' | 'doge';
  path: string;
  bech32?: string;
  pubKeyHash: number;
  scriptHash: number;
  wif: number;
  dust: bigint;
  segwit: boolean;
}

export interface SolNetwork extends Base {
  family: 'sol';
}

export interface TronNetwork extends Base {
  family: 'tron';
}

export type Network = EvmNetwork | UtxoNetwork | SolNetwork | TronNetwork;

const MC = '0xcA11bde05977b3631167028862bE2a173976CA11';

function evm(
  chainId: number,
  name: string,
  symbol: string,
  coinName: string,
  explorer: string,
  rank: number,
  price: string,
  extra: Partial<EvmNetwork> = {},
): EvmNetwork {
  return {
    id: String(chainId),
    family: 'evm',
    chainId,
    name,
    symbol,
    coinName,
    decimals: 18,
    explorer,
    rank,
    price,
    multicall: MC,
    ...extra,
  };
}

const ETH_PRICE = 'coingecko:ethereum';

export const NETWORKS: Network[] = [
  {
    id: 'btc', family: 'utxo', coin: 'btc', name: 'Bitcoin', symbol: 'BTC', coinName: 'Bitcoin', decimals: 8,
    explorer: 'https://mempool.space', price: 'coingecko:bitcoin', rank: 1, path: "m/84'/0'/0'/0/0", bech32: 'bc',
    pubKeyHash: 0x00, scriptHash: 0x05, wif: 0x80, dust: 546n, segwit: true,
  },
  evm(1, 'Ethereum', 'ETH', 'Ether', 'https://etherscan.io', 2, ETH_PRICE, { tw: 'ethereum', llama: 'ethereum' }),
  evm(56, 'BNB Chain', 'BNB', 'BNB', 'https://bscscan.com', 3, 'coingecko:binancecoin', { tw: 'smartchain', llama: 'bsc', legacyGas: true }),
  { id: 'sol', family: 'sol', name: 'Solana', symbol: 'SOL', coinName: 'Solana', decimals: 9, explorer: 'https://solscan.io', tw: 'solana', llama: 'solana', price: 'coingecko:solana', rank: 4 },
  { id: 'tron', family: 'tron', name: 'TRON', symbol: 'TRX', coinName: 'TRON', decimals: 6, explorer: 'https://tronscan.org', tw: 'tron', llama: 'tron', price: 'coingecko:tron', rank: 5 },
  evm(137, 'Polygon', 'POL', 'Polygon', 'https://polygonscan.com', 6, 'coingecko:polygon-ecosystem-token', { tw: 'polygon', llama: 'polygon' }),
  evm(8453, 'Base', 'ETH', 'Ether', 'https://basescan.org', 7, ETH_PRICE, { tw: 'base', llama: 'base', l1Fee: 'op' }),
  evm(42161, 'Arbitrum', 'ETH', 'Ether', 'https://arbiscan.io', 8, ETH_PRICE, { tw: 'arbitrum', llama: 'arbitrum' }),
  evm(10, 'Optimism', 'ETH', 'Ether', 'https://optimistic.etherscan.io', 9, ETH_PRICE, { tw: 'optimism', llama: 'optimism', l1Fee: 'op' }),
  evm(43114, 'Avalanche', 'AVAX', 'Avalanche', 'https://snowtrace.io', 10, 'coingecko:avalanche-2', { tw: 'avalanchec', llama: 'avax' }),
  {
    id: 'ltc', family: 'utxo', coin: 'ltc', name: 'Litecoin', symbol: 'LTC', coinName: 'Litecoin', decimals: 8,
    explorer: 'https://litecoinspace.org', price: 'coingecko:litecoin', rank: 11, path: "m/84'/2'/0'/0/0", bech32: 'ltc',
    pubKeyHash: 0x30, scriptHash: 0x32, wif: 0xb0, dust: 5460n, segwit: true,
  },
  {
    id: 'doge', family: 'utxo', coin: 'doge', name: 'Dogecoin', symbol: 'DOGE', coinName: 'Dogecoin', decimals: 8,
    explorer: 'https://blockchair.com/dogecoin', price: 'coingecko:dogecoin', rank: 12, path: "m/44'/3'/0'/0/0",
    pubKeyHash: 0x1e, scriptHash: 0x16, wif: 0x9e, dust: 1000000n, segwit: false,
  },
  evm(59144, 'Linea', 'ETH', 'Ether', 'https://lineascan.build', 20, ETH_PRICE, { tw: 'linea', llama: 'linea' }),
  evm(324, 'zkSync Era', 'ETH', 'Ether', 'https://explorer.zksync.io', 21, ETH_PRICE, { tw: 'zksync', llama: 'era', multicall: '0xF9cda624FBC7e059355ce98a31693d299FACd963' }),
  evm(534352, 'Scroll', 'ETH', 'Ether', 'https://scrollscan.com', 22, ETH_PRICE, { tw: 'scroll', llama: 'scroll', l1Fee: 'scroll' }),
  evm(5000, 'Mantle', 'MNT', 'Mantle', 'https://mantlescan.xyz', 23, 'coingecko:mantle', { tw: 'mantle', llama: 'mantle' }),
  evm(81457, 'Blast', 'ETH', 'Ether', 'https://blastscan.io', 24, ETH_PRICE, { tw: 'blast', llama: 'blast', l1Fee: 'op' }),
  evm(204, 'opBNB', 'BNB', 'BNB', 'https://opbnb.bscscan.com', 25, 'coingecko:binancecoin', { tw: 'opbnb', llama: 'op_bnb', l1Fee: 'op' }),
  evm(146, 'Sonic', 'S', 'Sonic', 'https://sonicscan.org', 26, 'coingecko:sonic-3', { tw: 'sonic', llama: 'sonic' }),
  evm(100, 'Gnosis', 'XDAI', 'xDAI', 'https://gnosisscan.io', 27, 'coingecko:xdai', { tw: 'xdai', llama: 'xdai' }),
  evm(42220, 'Celo', 'CELO', 'Celo', 'https://celoscan.io', 28, 'coingecko:celo', { tw: 'celo', llama: 'celo' }),
  evm(25, 'Cronos', 'CRO', 'Cronos', 'https://explorer.cronos.org', 29, 'coingecko:crypto-com-chain', { tw: 'cronos', llama: 'cronos' }),
  evm(130, 'Unichain', 'ETH', 'Ether', 'https://uniscan.xyz', 30, ETH_PRICE, { llama: 'unichain', l1Fee: 'op' }),
  evm(80094, 'Berachain', 'BERA', 'Berachain', 'https://berascan.com', 31, 'coingecko:berachain-bera', { llama: 'berachain' }),
  evm(1329, 'Sei', 'SEI', 'Sei', 'https://seiscan.io', 32, 'coingecko:sei-network', { llama: 'sei' }),
  evm(999, 'HyperEVM', 'HYPE', 'Hyperliquid', 'https://hyperevmscan.io', 33, 'coingecko:hyperliquid', { llama: 'hyperliquid' }),
  evm(143, 'Monad', 'MON', 'Monad', 'https://monadscan.com', 34, 'coingecko:monad', { tw: 'monad', llama: 'monad' }),
  evm(9745, 'Plasma', 'XPL', 'Plasma', 'https://plasmascan.to', 35, 'coingecko:plasma', { tw: 'plasma', llama: 'plasma' }),
  evm(2222, 'Kava', 'KAVA', 'Kava', 'https://kavascan.com', 36, 'coingecko:kava', { tw: 'kavaevm', llama: 'kava' }),
  evm(1284, 'Moonbeam', 'GLMR', 'Glimmer', 'https://moonscan.io', 37, 'coingecko:moonbeam', { tw: 'moonbeam', llama: 'moonbeam' }),
  evm(1088, 'Metis', 'METIS', 'Metis', 'https://explorer.metis.io', 38, 'coingecko:metis-token', { llama: 'metis' }),
  evm(34443, 'Mode', 'ETH', 'Ether', 'https://modescan.io', 39, ETH_PRICE, { llama: 'mode', l1Fee: 'op' }),
  evm(169, 'Manta Pacific', 'ETH', 'Ether', 'https://pacific-explorer.manta.network', 40, ETH_PRICE, { tw: 'manta', llama: 'manta' }),
  evm(7777777, 'Zora', 'ETH', 'Ether', 'https://explorer.zora.energy', 41, ETH_PRICE, { llama: 'zora', l1Fee: 'op' }),
  evm(167000, 'Taiko', 'ETH', 'Ether', 'https://taikoscan.io', 42, ETH_PRICE, { llama: 'taiko' }),
  evm(57073, 'Ink', 'ETH', 'Ether', 'https://explorer.inkonchain.com', 43, ETH_PRICE, { llama: 'ink', l1Fee: 'op' }),
  evm(1868, 'Soneium', 'ETH', 'Ether', 'https://soneium.blockscout.com', 44, ETH_PRICE, { llama: 'soneium', l1Fee: 'op' }),
  evm(480, 'World Chain', 'ETH', 'Ether', 'https://worldscan.org', 45, ETH_PRICE, { llama: 'wc', l1Fee: 'op' }),
  evm(2741, 'Abstract', 'ETH', 'Ether', 'https://abscan.org', 46, ETH_PRICE, { llama: 'abstract', multicall: '0xAa4De41dba0Ca5dCBb288b7cC6b708F3aaC759E7' }),
  evm(2020, 'Ronin', 'RON', 'Ronin', 'https://app.roninchain.com', 47, 'coingecko:ronin', { tw: 'ronin', llama: 'ronin' }),
  evm(33139, 'ApeChain', 'APE', 'ApeCoin', 'https://apescan.io', 48, 'coingecko:apecoin', { llama: 'apechain' }),
  evm(8217, 'Kaia', 'KAIA', 'Kaia', 'https://kaiascan.io', 49, 'coingecko:kaia', { llama: 'kaia' }),
  evm(250, 'Fantom', 'FTM', 'Fantom', 'https://explorer.fantom.network', 50, 'coingecko:fantom', { tw: 'fantom', llama: 'fantom' }),
];

const BY_ID = new Map(NETWORKS.map((n) => [n.id, n]));

export function network(id: string): Network | undefined {
  return BY_ID.get(id);
}

export function mustNetwork(id: string): Network {
  const n = BY_ID.get(id);
  if (!n) throw new Error('Unknown network');
  return n;
}

export function evmNetwork(chainId: number): EvmNetwork | undefined {
  const n = BY_ID.get(String(chainId));
  return n && n.family === 'evm' ? n : undefined;
}

export const EVM_NETWORKS = NETWORKS.filter((n): n is EvmNetwork => n.family === 'evm');

export function netIcon(id: string): string {
  return `/icons/net/${id}.svg`;
}

const COIN_ICONS = new Set([
  'APE', 'AVAX', 'BERA', 'BNB', 'BTC', 'CELO', 'CRO', 'DOGE', 'ETH', 'FTM', 'GLMR', 'HYPE', 'KAIA', 'KAVA', 'LTC',
  'METIS', 'MNT', 'MON', 'POL', 'RON', 'S', 'SEI', 'SOL', 'TRX', 'XDAI', 'XPL',
]);

export function coinIcon(n: Network): string {
  return COIN_ICONS.has(n.symbol) ? `/icons/coin/${n.symbol}.svg` : netIcon(n.id);
}

export function txUrl(n: Network, hash: string): string {
  if (n.family === 'tron') return `${n.explorer}/#/transaction/${hash.replace(/^0x/, '')}`;
  if (n.id === 'doge') return `${n.explorer}/transaction/${hash}`;
  return `${n.explorer}/tx/${hash}`;
}

export function addressUrl(n: Network, address: string): string {
  if (n.family === 'tron') return `${n.explorer}/#/address/${address}`;
  if (n.family === 'sol') return `${n.explorer}/account/${address}`;
  return `${n.explorer}/address/${address}`;
}

export function tokenUrl(n: Network, contract: string): string {
  if (n.family === 'tron') return `${n.explorer}/#/token20/${contract}`;
  if (n.family === 'sol') return `${n.explorer}/token/${contract}`;
  return `${n.explorer}/token/${contract}`;
}

export function standardOf(n: Network): string {
  if (n.family === 'tron') return 'TRC-20';
  if (n.family === 'sol') return 'SPL';
  if (n.id === '56') return 'BEP-20';
  return 'ERC-20';
}

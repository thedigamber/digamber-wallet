import { isClosed } from './ending';

export type Family = 'evm' | 'utxo' | 'sol' | 'tron' | 'ton' | 'xrp' | 'cosmos' | 'sui' | 'aptos' | 'near' | 'stellar' | 'polkadot' | 'cardano' | 'algorand' | 'tezos' | 'mvx' | 'vechain' | 'filecoin' | 'stacks' | 'coin';

export type MemoKind = 'tag' | 'memo' | 'comment';

interface Base {
  id: string;
  family: Family;
  name: string;
  symbol: string;
  coinName: string;
  decimals: number;
  explorer: string;
  paths?: { tx: string; addr: string; token?: string };
  tw?: string;
  llama?: string;
  price: string | null;
  rank: number;
  memo?: MemoKind;
}

export interface EvmNetwork extends Base {
  family: 'evm';
  chainId: number;
  l1Fee?: 'op' | 'scroll' | 'morph';
  legacyGas?: boolean;
  multicall: string;
  added?: 'list' | 'own';
  rpc?: string[];
  test?: boolean;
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

export interface CoinNetwork extends Base {
  family: 'coin';
  kind: 'bch' | 'dash' | 'zec';
  path: string;
  dust: bigint;
}

export interface CosmosNetwork extends Base {
  family: 'cosmos';
  chain: string;
  prefix: string;
  path: string;
  denom: string;
  gasPrice: number;
  keyKind?: 'inj' | 'evm' | 'ethermint' | 'init';
  flatFee?: string;
}

export interface PolkadotNetwork extends Base {
  family: 'polkadot';
  ss58: number;
  genesis: string;
  path: string;
  least: bigint;
}

export interface PlainNetwork extends Base {
  family: 'sol' | 'tron' | 'ton' | 'xrp' | 'sui' | 'aptos' | 'near' | 'stellar' | 'cardano' | 'algorand' | 'tezos' | 'mvx' | 'vechain' | 'filecoin' | 'stacks';
}

export type Network = EvmNetwork | UtxoNetwork | CoinNetwork | CosmosNetwork | PolkadotNetwork | PlainNetwork;

export const MULTICALL = '0xcA11bde05977b3631167028862bE2a173976CA11';

function evm(
  chainId: number,
  name: string,
  symbol: string,
  coinName: string,
  explorer: string,
  rank: number,
  price: string | null,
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
    multicall: MULTICALL,
    ...extra,
  };
}

function cosmos(id: string, chain: string, name: string, symbol: string, coinName: string, decimals: number, prefix: string, coin: number, denom: string, gasPrice: number, explorer: string, price: string | null, rank: number, extra: Partial<CosmosNetwork> = {}): CosmosNetwork {
  return { id, family: 'cosmos', chain, name, symbol, coinName, decimals, prefix, path: `m/44'/${coin}'/0'/0/0`, denom, gasPrice, explorer, price: price ? `coingecko:${price}` : null, rank, memo: 'memo', ...extra };
}

function plain(family: PlainNetwork['family'], id: string, name: string, symbol: string, coinName: string, decimals: number, explorer: string, tx: string, addr: string, price: string, rank: number, extra: Partial<PlainNetwork> = {}): PlainNetwork {
  return { id, family, name, symbol, coinName, decimals, explorer, paths: { tx, addr }, price: `coingecko:${price}`, rank, ...extra };
}

const ETH_PRICE = 'coingecko:ethereum';

export const NETWORKS: Network[] = [
  {
    id: 'btc', family: 'utxo', coin: 'btc', name: 'Bitcoin', symbol: 'BTC', coinName: 'Bitcoin', decimals: 8,
    explorer: 'https://mempool.space', price: 'coingecko:bitcoin', rank: 1, path: "m/84'/0'/0'/0/0", bech32: 'bc',
    pubKeyHash: 0x00, scriptHash: 0x05, wif: 0x80, dust: 546n, segwit: true,
  },
  evm(1, 'Ethereum', 'ETH', 'Ether', 'https://etherscan.io', 2, ETH_PRICE, { tw: 'ethereum', llama: 'ethereum' }),
  evm(56, 'BNB Smart Chain', 'BNB', 'BNB', 'https://bscscan.com', 3, 'coingecko:binancecoin', { tw: 'smartchain', llama: 'bsc', legacyGas: true }),
  { id: 'sol', family: 'sol', name: 'Solana', symbol: 'SOL', coinName: 'Solana', decimals: 9, explorer: 'https://solscan.io', paths: { tx: '/tx/{}', addr: '/account/{}', token: '/token/{}' }, tw: 'solana', llama: 'solana', price: 'coingecko:solana', rank: 4 },
  { id: 'tron', family: 'tron', name: 'TRON', symbol: 'TRX', coinName: 'TRON', decimals: 6, explorer: 'https://tronscan.org', paths: { tx: '/#/transaction/{}', addr: '/#/address/{}', token: '/#/token20/{}' }, tw: 'tron', llama: 'tron', price: 'coingecko:tron', rank: 5 },
  evm(137, 'Polygon', 'POL', 'Polygon', 'https://polygonscan.com', 6, 'coingecko:polygon-ecosystem-token', { tw: 'polygon', llama: 'polygon' }),
  evm(8453, 'Base', 'ETH', 'Ether', 'https://basescan.org', 7, ETH_PRICE, { tw: 'base', llama: 'base', l1Fee: 'op' }),
  evm(42161, 'Arbitrum One', 'ETH', 'Ether', 'https://arbiscan.io', 8, ETH_PRICE, { tw: 'arbitrum', llama: 'arbitrum' }),
  evm(10, 'OP Mainnet', 'ETH', 'Ether', 'https://optimistic.etherscan.io', 9, ETH_PRICE, { tw: 'optimism', llama: 'optimism', l1Fee: 'op' }),
  evm(43114, 'Avalanche C-Chain', 'AVAX', 'Avalanche', 'https://snowtrace.io', 10, 'coingecko:avalanche-2', { tw: 'avalanchec', llama: 'avax' }),
  {
    id: 'ltc', family: 'utxo', coin: 'ltc', name: 'Litecoin', symbol: 'LTC', coinName: 'Litecoin', decimals: 8,
    explorer: 'https://litecoinspace.org', price: 'coingecko:litecoin', rank: 11, path: "m/84'/2'/0'/0/0", bech32: 'ltc',
    pubKeyHash: 0x30, scriptHash: 0x32, wif: 0xb0, dust: 5460n, segwit: true,
  },
  {
    id: 'doge', family: 'utxo', coin: 'doge', name: 'Dogecoin', symbol: 'DOGE', coinName: 'Dogecoin', decimals: 8,
    explorer: 'https://blockchair.com/dogecoin', paths: { tx: '/transaction/{}', addr: '/address/{}' }, price: 'coingecko:dogecoin', rank: 12, path: "m/44'/3'/0'/0/0",
    pubKeyHash: 0x1e, scriptHash: 0x16, wif: 0x9e, dust: 1000000n, segwit: false,
  },
  evm(59144, 'Linea', 'ETH', 'Ether', 'https://lineascan.build', 20, ETH_PRICE, { tw: 'linea', llama: 'linea' }),
  evm(324, 'ZKsync Era', 'ETH', 'Ether', 'https://explorer.zksync.io', 21, ETH_PRICE, { tw: 'zksync', llama: 'era', multicall: '0xF9cda624FBC7e059355ce98a31693d299FACd963' }),
  evm(534352, 'Scroll', 'ETH', 'Ether', 'https://scrollscan.com', 22, ETH_PRICE, { tw: 'scroll', llama: 'scroll', l1Fee: 'scroll' }),
  evm(5000, 'Mantle', 'MNT', 'Mantle', 'https://mantlescan.xyz', 23, 'coingecko:mantle', { tw: 'mantle', llama: 'mantle' }),
  evm(81457, 'Blast', 'ETH', 'Ether', 'https://blastscan.io', 24, ETH_PRICE, { tw: 'blast', llama: 'blast', l1Fee: 'op' }),
  evm(204, 'opBNB', 'BNB', 'BNB', 'https://opbnb.bscscan.com', 25, 'coingecko:binancecoin', { tw: 'opbnb', llama: 'op_bnb', l1Fee: 'op' }),
  evm(146, 'Sonic', 'S', 'Sonic', 'https://sonicscan.org', 26, 'coingecko:sonic-3', { tw: 'sonic', llama: 'sonic' }),
  evm(100, 'Gnosis Chain', 'XDAI', 'xDAI', 'https://gnosisscan.io', 27, 'coingecko:xdai', { tw: 'xdai', llama: 'xdai' }),
  evm(42220, 'Celo', 'CELO', 'Celo', 'https://celoscan.io', 28, 'coingecko:celo', { tw: 'celo', llama: 'celo' }),
  evm(25, 'Cronos', 'CRO', 'Cronos', 'https://explorer.cronos.org', 29, 'coingecko:crypto-com-chain', { tw: 'cronos', llama: 'cronos' }),
  evm(130, 'Unichain', 'ETH', 'Ether', 'https://uniscan.xyz', 30, ETH_PRICE, { llama: 'unichain', l1Fee: 'op' }),
  evm(80094, 'Berachain', 'BERA', 'Berachain', 'https://berascan.com', 31, 'coingecko:berachain-bera', { llama: 'berachain' }),
  evm(1329, 'Sei', 'SEI', 'Sei', 'https://seiscan.io', 32, 'coingecko:sei-network', { llama: 'sei' }),
  evm(999, 'HyperEVM', 'HYPE', 'Hyperliquid', 'https://hyperevmscan.io', 33, 'coingecko:hyperliquid', { llama: 'hyperliquid' }),
  evm(143, 'Monad', 'MON', 'Monad', 'https://monadscan.com', 34, 'coingecko:monad', { tw: 'monad', llama: 'monad' }),
  evm(9745, 'Plasma', 'XPL', 'Plasma', 'https://plasmascan.to', 35, 'coingecko:plasma', { tw: 'plasma', llama: 'plasma' }),
  evm(2222, 'Kava EVM', 'KAVA', 'Kava', 'https://kavascan.com', 36, 'coingecko:kava', { tw: 'kavaevm', llama: 'kava' }),
  evm(1284, 'Moonbeam', 'GLMR', 'Glimmer', 'https://moonscan.io', 37, 'coingecko:moonbeam', { tw: 'moonbeam', llama: 'moonbeam' }),
  evm(1088, 'Metis', 'METIS', 'Metis', 'https://explorer.metis.io', 38, 'coingecko:metis-token', { llama: 'metis' }),
  evm(34443, 'Mode', 'ETH', 'Ether', 'https://modescan.io', 39, ETH_PRICE, { llama: 'mode', l1Fee: 'op' }),
  evm(169, 'Manta Pacific', 'ETH', 'Ether', 'https://pacific-explorer.manta.network', 40, ETH_PRICE, { tw: 'manta', llama: 'manta', l1Fee: 'op' }),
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
  plain('ton', 'ton', 'TON', 'GRAM', 'Gram', 9, 'https://tonviewer.com', '/transaction/{}', '/{}', 'the-open-network', 5.1, { memo: 'comment', paths: { tx: '/transaction/{}', addr: '/{}', token: '/{}' } }),
  plain('xrp', 'xrp', 'XRP Ledger', 'XRP', 'XRP', 6, 'https://livenet.xrpl.org', '/transactions/{}', '/accounts/{}', 'ripple', 4.5, { memo: 'tag' }),
  plain('sui', 'sui', 'Sui', 'SUI', 'Sui', 9, 'https://suiscan.xyz/mainnet', '/tx/{}', '/account/{}', 'sui', 12.2, { llama: 'sui', paths: { tx: '/tx/{}', addr: '/account/{}', token: '/coin/{}' } }),
  plain('cardano', 'ada', 'Cardano', 'ADA', 'Cardano', 6, 'https://cardanoscan.io', '/transaction/{}', '/address/{}', 'cardano', 12.1, { memo: 'memo' }),
  { id: 'bch', family: 'coin', kind: 'bch', name: 'Bitcoin Cash', symbol: 'BCH', coinName: 'Bitcoin Cash', decimals: 8, explorer: 'https://blockchair.com/bitcoin-cash', paths: { tx: '/transaction/{}', addr: '/address/{}' }, price: 'coingecko:bitcoin-cash', rank: 12.3, path: "m/44'/145'/0'/0/0", dust: 546n },
  plain('stellar', 'xlm', 'Stellar', 'XLM', 'Stellar Lumens', 7, 'https://stellar.expert/explorer/public', '/tx/{}', '/account/{}', 'stellar', 12.4, { memo: 'memo' }),
  plain('near', 'near', 'NEAR Protocol', 'NEAR', 'NEAR', 24, 'https://nearblocks.io', '/txns/{}', '/address/{}', 'near', 12.6, { llama: 'near', paths: { tx: '/txns/{}', addr: '/address/{}', token: '/token/{}' } }),
  { id: 'zec', family: 'coin', kind: 'zec', name: 'Zcash', symbol: 'ZEC', coinName: 'Zcash', decimals: 8, explorer: 'https://blockchair.com/zcash', paths: { tx: '/transaction/{}', addr: '/address/{}' }, price: 'coingecko:zcash', rank: 12.7, path: "m/44'/133'/0'/0/0", dust: 1000n },
  { id: 'dash', family: 'coin', kind: 'dash', name: 'Dash', symbol: 'DASH', coinName: 'Dash', decimals: 8, explorer: 'https://insight.dash.org/insight', price: 'coingecko:dash', rank: 14, path: "m/44'/5'/0'/0/0", dust: 5460n },
  { id: 'dot', family: 'polkadot', name: 'Polkadot', symbol: 'DOT', coinName: 'Polkadot', decimals: 10, explorer: 'https://assethub-polkadot.subscan.io', paths: { tx: '/extrinsic/{}', addr: '/account/{}' }, price: 'coingecko:polkadot', rank: 12.8, path: "m/44'/354'/0'/0'/0'", ss58: 0, genesis: '0x68d56f15f85d3136970ec16946040bc1752654e906147f7e43e9d539d7c3de2f', least: 100000000n },
  { id: 'ksm', family: 'polkadot', name: 'Kusama', symbol: 'KSM', coinName: 'Kusama', decimals: 12, explorer: 'https://assethub-kusama.subscan.io', paths: { tx: '/extrinsic/{}', addr: '/account/{}' }, price: 'coingecko:kusama', rank: 59, path: "m/44'/434'/0'/0'/0'", ss58: 2, genesis: '0x48239ef607d7928874027a43a67689209727dfb3d3dc5e5b03a39bdc2eda771a', least: 3333333n },
  plain('aptos', 'apt', 'Aptos', 'APT', 'Aptos', 8, 'https://explorer.aptoslabs.com', '/txn/{}?network=mainnet', '/account/{}?network=mainnet', 'aptos', 12.9, { llama: 'aptos' }),
  plain('aptos', 'move', 'Movement', 'MOVE', 'Movement', 8, 'https://explorer.movementnetwork.xyz', '/txn/{}?network=mainnet', '/account/{}?network=mainnet', 'movement', 58, { llama: 'move' }),
  plain('algorand', 'algo', 'Algorand', 'ALGO', 'Algorand', 6, 'https://allo.info', '/tx/{}', '/account/{}', 'algorand', 14.5, { memo: 'memo' }),
  plain('tezos', 'xtz', 'Tezos', 'XTZ', 'Tez', 6, 'https://tzkt.io', '/{}', '/{}', 'tezos', 14.6),
  plain('filecoin', 'fil', 'Filecoin', 'FIL', 'Filecoin', 18, 'https://filfox.info/en', '/message/{}', '/address/{}', 'filecoin', 14.7),
  plain('vechain', 'vet', 'VeChain', 'VET', 'VeChain', 18, 'https://explore.vechain.org', '/transactions/{}', '/accounts/{}', 'vechain', 14.8),
  plain('mvx', 'egld', 'MultiversX', 'EGLD', 'eGold', 18, 'https://explorer.multiversx.com', '/transactions/{}', '/accounts/{}', 'elrond-erd-2', 14.9, { memo: 'memo', paths: { tx: '/transactions/{}', addr: '/accounts/{}', token: '/tokens/{}' } }),
  plain('stacks', 'stx', 'Stacks', 'STX', 'Stacks', 6, 'https://explorer.hiro.so', '/txid/{}?chain=mainnet', '/address/{}?chain=mainnet', 'blockstack', 15, { memo: 'memo' }),
  cosmos('atom', 'cosmoshub-4', 'Cosmos Hub', 'ATOM', 'Cosmos', 6, 'cosmos', 118, 'uatom', 0.025, 'https://www.mintscan.io/cosmos', 'cosmos', 13),
  cosmos('osmo', 'osmosis-1', 'Osmosis', 'OSMO', 'Osmosis', 6, 'osmo', 118, 'uosmo', 0.1, 'https://www.mintscan.io/osmosis', 'osmosis', 60),
  cosmos('rune', 'thorchain-1', 'THORChain', 'RUNE', 'THORChain', 8, 'thor', 931, 'rune', 0.025, 'https://runescan.io', 'thorchain', 14.2, { flatFee: '2000000' }),
  cosmos('cacao', 'mayachain-mainnet-v1', 'Maya Protocol', 'CACAO', 'Cacao', 10, 'maya', 931, 'cacao', 0.025, 'https://www.mayascan.org', 'cacao', 61, { flatFee: '5000000000' }),
  cosmos('inj', 'injective-1', 'Injective', 'INJ', 'Injective', 18, 'inj', 60, 'inj', 1000000000, 'https://explorer.injective.network', 'injective-protocol', 62, { keyKind: 'inj', paths: { tx: '/transaction/{}', addr: '/account/{}' } }),
  cosmos('tia', 'celestia', 'Celestia', 'TIA', 'Celestia', 6, 'celestia', 118, 'utia', 0.02, 'https://mintscan.io/celestia', 'celestia', 63),
  cosmos('dydx', 'dydx-mainnet-1', 'dYdX Chain', 'DYDX', 'dYdX', 18, 'dydx', 118, 'adydx', 12500000000, 'https://www.mintscan.io/dydx', 'dydx-chain', 64),
  cosmos('noble', 'noble-1', 'Noble', 'USDC', 'USD Coin', 6, 'noble', 118, 'uusdc', 0.1, 'https://www.mintscan.io/noble', 'usd-coin', 65),
  cosmos('akt', 'akashnet-2', 'Akash', 'AKT', 'Akash Network', 6, 'akash', 118, 'uakt', 0.05, 'https://www.mintscan.io/akash', 'akash-network', 66),
  cosmos('axl', 'axelar-dojo-1', 'Axelar', 'AXL', 'Axelar', 6, 'axelar', 118, 'uaxl', 0.007, 'https://www.mintscan.io/axelar', 'axelar', 67),
  cosmos('juno', 'juno-1', 'Juno', 'JUNO', 'Juno', 6, 'juno', 118, 'ujuno', 0.1, 'https://ezstaking.app', 'juno-network', 68, { paths: { tx: '/juno/txs/{}', addr: '/juno/account/{}' } }),
  cosmos('luna', 'phoenix-1', 'Terra', 'LUNA', 'Luna', 6, 'terra', 330, 'uluna', 0.02, 'https://www.mintscan.io/terra', 'terra-luna-2', 69),
  cosmos('scrt', 'secret-4', 'Secret Network', 'SCRT', 'Secret Network', 6, 'secret', 529, 'uscrt', 0.1, 'https://www.mintscan.io/secret', 'secret', 70),
  cosmos('xprt', 'core-1', 'Persistence', 'XPRT', 'Persistence', 6, 'persistence', 118, 'uxprt', 0.025, 'https://www.mintscan.io/persistence', 'persistence', 71),
  cosmos('band', 'laozi-mainnet', 'BandChain', 'BAND', 'Band Protocol', 6, 'band', 494, 'uband', 0.003, 'https://www.mintscan.io/band', 'band-protocol', 72),
  cosmos('cropos', 'crypto-org-chain-mainnet-1', 'Cronos POS', 'CRO', 'Cronos', 8, 'cro', 394, 'basecro', 0.03, 'https://www.mintscan.io/crypto-org', 'crypto-com-chain', 73),
  cosmos('dym', 'dymension_1100-1', 'Dymension', 'DYM', 'Dymension', 18, 'dym', 60, 'adym', 20000000000, 'https://www.mintscan.io/dymension', 'dymension', 74, { keyKind: 'ethermint' }),
  cosmos('ntrn', 'neutron-1', 'Neutron', 'NTRN', 'Neutron', 6, 'neutron', 118, 'untrn', 0.0053, 'https://www.mintscan.io/neutron', 'neutron-3', 75),
  cosmos('mantra', 'mantra-1', 'MANTRA', 'MANTRA', 'MANTRA', 18, 'mantra', 60, 'amantra', 80000000000, 'https://www.mintscan.io/mantra', 'mantra', 76, { keyKind: 'evm' }),
  cosmos('fet', 'fetchhub-4', 'Fetch.ai', 'FET', 'Fetch.ai', 18, 'fetch', 118, 'afet', 0.025, 'https://www.mintscan.io/fetchai', 'fetch-ai', 77),
  cosmos('coreum', 'coreum-mainnet-1', 'TX', 'TX', 'TX', 6, 'core', 990, 'ucore', 0.0625, 'https://www.mintscan.io/coreum', 'tx', 78),
  cosmos('baby', 'bbn-1', 'Babylon', 'BABY', 'Babylon', 6, 'bbn', 118, 'ubbn', 0.007, 'https://www.mintscan.io/babylon', 'babylon', 79),
  cosmos('hash', 'pio-mainnet-1', 'Provenance', 'HASH', 'Hash', 9, 'pb', 505, 'nhash', 1, 'https://www.mintscan.io/provenance', 'hash-2', 80),
  cosmos('kavacosmos', 'kava_2222-10', 'Kava (Cosmos)', 'KAVA', 'Kava', 6, 'kava', 459, 'ukava', 0.1, 'https://www.mintscan.io/kava', 'kava', 81),
  cosmos('iris', 'irishub-2', 'IRISnet', 'IRIS', 'IRISnet', 6, 'iaa', 118, 'uiris', 0.3, 'https://mintscan.io/iris', 'iris-network', 82),
  cosmos('bld', 'agoric-3', 'Agoric', 'BLD', 'Agoric', 6, 'agoric', 564, 'ubld', 0.05, 'https://agoric.explorers.guru', 'agoric', 83, { paths: { tx: '/transaction/{}', addr: '/account/{}' } }),
  cosmos('regen', 'regen-1', 'Regen', 'REGEN', 'Regen Network', 6, 'regen', 118, 'uregen', 0.025, 'https://ezstaking.app', 'regen', 84, { paths: { tx: '/regen/txs/{}', addr: '/regen/account/{}' } }),
  cosmos('kyve', 'kyve-1', 'KYVE', 'KYVE', 'KYVE', 6, 'kyve', 118, 'ukyve', 80, 'https://www.mintscan.io/kyve', 'kyve-network', 85),
  cosmos('lava', 'lava-mainnet-1', 'Lava', 'LAVA', 'Lava', 6, 'lava@', 118, 'ulava', 0.025, 'https://explorer.finteh.org', 'lava-network', 86, { paths: { tx: '/lava/tx/{}', addr: '/lava/account/{}' } }),
  cosmos('dvpn', 'sentinelhub-2', 'Sentinel', 'P2P', 'Sentinel', 6, 'sent', 118, 'udvpn', 0.25, 'https://explorer.sentinel.co', 'sentinel', 87, { paths: { tx: '/transactions/{}', addr: '/accounts/{}' } }),
  cosmos('like', 'likecoin-mainnet-2', 'LikeCoin', 'LIKE', 'LikeCoin', 9, 'like', 118, 'nanolike', 10000, 'https://staking-explorer.com', 'likecoin', 88, { paths: { tx: '/transaction.php?chain=likecoin&tx={}', addr: '/account.php?chain=likecoin&addr={}' } }),
  cosmos('xion', 'xion-mainnet-1', 'Verona', 'VERONA', 'Verona', 6, 'xion', 118, 'uxion', 0.001, 'https://www.mintscan.io/xion', 'xion-2', 89),
  cosmos('init', 'interwoven-1', 'Initia', 'INIT', 'Initia', 6, 'init', 60, 'uinit', 0.015, 'https://scan.initia.xyz', 'initia', 91, { keyKind: 'init', paths: { tx: '/interwoven-1/txs/{}', addr: '/interwoven-1/accounts/{}' } }),
  cosmos('strd', 'stride-1', 'Stride', 'STRD', 'Stride', 6, 'stride', 118, 'ustrd', 0.005, 'https://www.mintscan.io/stride', 'stride', 92),
  cosmos('saga', 'ssc-1', 'Saga', 'SAGA', 'Saga', 6, 'saga', 118, 'usaga', 0.025, 'https://www.mintscan.io/saga', 'saga-2', 93),
  cosmos('cheq', 'cheqd-mainnet-1', 'Cheqd', 'CHEQ', 'cheqd', 9, 'cheqd', 118, 'ncheq', 7500, 'https://explorer.cheqd.io', 'cheqd-network', 94, { paths: { tx: '/transactions/{}', addr: '/accounts/{}' } }),
  cosmos('somm', 'sommelier-3', 'Sommelier', 'SOMM', 'Sommelier', 6, 'somm', 118, 'usomm', 0.025, 'https://www.mintscan.io/sommelier', 'sommelier', 95),
  cosmos('btsg', 'bitsong-2b', 'BitSong', 'BTSG', 'BitSong', 6, 'bitsong', 639, 'ubtsg', 10, 'https://www.mintscan.io/bitsong', 'bitsong', 96),
  cosmos('jkl', 'jackal-1', 'Jackal', 'JKL', 'Jackal', 6, 'jkl', 118, 'ujkl', 0.004, 'https://staking-explorer.com', 'jackal-protocol', 97, { paths: { tx: '/transaction.php?chain=jackal&tx={}', addr: '/account.php?chain=jackal&addr={}' } }),
  cosmos('huahua', 'chihuahua-1', 'Chihuahua', 'HUAHUA', 'Chihuahua', 6, 'chihuahua', 118, 'uhuahua', 1250, 'https://mintscan.io/chihuahua', 'chihuahua-token', 98),
  cosmos('arch', 'archway-1', 'Archway', 'ARCH', 'Archway', 18, 'archway', 118, 'aarch', 225400000000, 'https://mintscan.io/archway', 'archway', 99),
  cosmos('ctk', 'shentu-2.2', 'Shentu', 'CTK', 'Shentu', 6, 'shentu', 118, 'uctk', 0.025, 'https://www.mintscan.io/shentu', 'certik', 100),
  cosmos('orai', 'Oraichain', 'Oraichain', 'ORAI', 'Oraichain', 6, 'orai', 118, 'orai', 0.005, 'https://mintscan.io/oraichain', 'oraichain-token', 101),
  cosmos('nym', 'nyx', 'Nym', 'NYM', 'Nym', 6, 'n', 118, 'unym', 0.025, 'https://www.mintscan.io/nyx', 'nym', 102),
  cosmos('kuji', 'kaiyo-1', 'Kujira', 'KUJI', 'Kujira', 6, 'kujira', 118, 'ukuji', 0.0051, 'https://staking-explorer.com', 'kujira', 103, { paths: { tx: '/transaction.php?chain=kujira&tx={}', addr: '/account.php?chain=kujira&addr={}' } }),
  evm(4663, 'Robinhood Chain', 'ETH', 'Ether', 'https://robinhoodchain.blockscout.com', 51, ETH_PRICE, { llama: 'robinhood' }),
  evm(196, 'X Layer', 'OKB', 'OKB', 'https://www.oklink.com/xlayer', 51.1, 'coingecko:okb', { llama: 'xlayer', l1Fee: 'op' }),
  evm(4326, 'MegaETH', 'ETH', 'Ether', 'https://mega.etherscan.io', 51.2, ETH_PRICE, { llama: 'megaeth', l1Fee: 'op' }),
  evm(5042, 'Arc', 'USDC', 'USDC', 'https://explorer.arc.io', 51.3, 'coingecko:usd-coin', { llama: 'arc' }),
  evm(988, 'Stable', 'USDT0', 'USDT0', 'https://stablescan.xyz', 51.4, 'coingecko:tether', { llama: 'stable' }),
  evm(747474, 'Katana', 'ETH', 'Ether', 'https://katanascan.com', 51.5, ETH_PRICE, { llama: 'katana', l1Fee: 'op' }),
  evm(98866, 'Plume', 'PLUME', 'Plume', 'https://explorer.plume.org', 51.6, 'coingecko:plume', { llama: 'plume_mainnet' }),
  evm(252, 'Fraxtal', 'FRAX', 'Frax', 'https://fraxscan.com', 51.7, 'coingecko:frax-share', { llama: 'fraxtal', l1Fee: 'op' }),
  evm(2818, 'Morph', 'ETH', 'Ether', 'https://explorer.morphl2.io', 51.8, ETH_PRICE, { llama: 'morph', l1Fee: 'morph' }),
  evm(5031, 'Somnia', 'SOMI', 'Somnia', 'https://explorer.somnia.network', 51.9, 'coingecko:somnia', { llama: 'somnia', multicall: '0x5e44F178E8cF9B2F5409B6f18ce936aB817C5a11' }),
  evm(16661, '0G', '0G', '0G', 'https://chainscan.0g.ai', 52, 'coingecko:zero-gravity', { llama: '0g' }),
  evm(43111, 'Hemi', 'ETH', 'Ether', 'https://explorer.hemi.xyz', 52.1, ETH_PRICE, { llama: 'hemi', l1Fee: 'op' }),
  evm(42793, 'Etherlink', 'XTZ', 'Tez', 'https://explorer.etherlink.com', 52.2, 'coingecko:tezos', { llama: 'etlk' }),
  evm(13371, 'Immutable zkEVM', 'IMX', 'Immutable', 'https://explorer.immutable.com', 52.3, 'coingecko:immutable-x', { llama: 'imx', multicall: '0x236bdA4589e44e6850f5aC6a74BfCa398a86c6c0' }),
  evm(14, 'Flare', 'FLR', 'Flare', 'https://flare-explorer.flare.network', 52.4, 'coingecko:flare-networks', { llama: 'flare' }),
  evm(1776, 'Injective EVM', 'INJ', 'Injective', 'https://blockscout.injective.network', 52.5, 'coingecko:injective-protocol', { llama: 'injective' }),
  evm(747, 'Flow EVM', 'FLOW', 'Flow', 'https://evm.flowscan.io', 52.6, 'coingecko:flow', { llama: 'flow' }),
  evm(60808, 'BOB', 'ETH', 'Ether', 'https://explorer.gobob.xyz', 52.7, ETH_PRICE, { llama: 'bob', l1Fee: 'op' }),
  evm(48900, 'Zircuit', 'ETH', 'Ether', 'https://explorer.zircuit.com', 52.8, ETH_PRICE, { llama: 'zircuit', l1Fee: 'op' }),
  evm(30, 'Rootstock', 'RBTC', 'Smart Bitcoin', 'https://explorer.rootstock.io', 52.9, 'coingecko:rootstock', { llama: 'rsk', legacyGas: true }),
  evm(288, 'Boba Network', 'ETH', 'Ether', 'https://bobascan.com', 53, ETH_PRICE, { llama: 'boba', l1Fee: 'op' }),
  evm(42170, 'Arbitrum Nova', 'ETH', 'Ether', 'https://nova.arbiscan.io', 53.1, ETH_PRICE, { llama: 'arbitrum_nova' }),
  evm(50, 'XDC Network', 'XDC', 'XDC', 'https://xdcscan.com', 53.2, 'coingecko:xdce-crowd-sale', { llama: 'xdc', multicall: '0x0B1795ccA8E4eC4df02346a082df54D437F8D9aF' }),
  evm(88, 'Viction', 'VIC', 'Viction', 'https://vicscan.xyz', 53.3, 'coingecko:tomochain', { llama: 'tomochain' }),
  evm(61, 'Ethereum Classic', 'ETC', 'Ethereum Classic', 'https://etc.blockscout.com', 14.4, 'coingecko:ethereum-classic', { llama: 'ethereumclassic', legacyGas: true }),
  evm(369, 'PulseChain', 'PLS', 'Pulse', 'https://ipfs.scan.pulsechain.com', 53.5, 'coingecko:pulsechain', { llama: 'pulse' }),
  evm(295, 'Hedera', 'HBAR', 'Hedera', 'https://hashscan.io/mainnet', 14.3, 'coingecko:hedera-hashgraph', { llama: 'hedera', paths: { tx: '/transaction/{}', addr: '/address/{}', token: '/token/{}' } }),
  evm(1116, 'Core', 'CORE', 'Core', 'https://scan.coredao.org', 53.7, 'coingecko:coredaoorg', { llama: 'core' }),
  evm(1030, 'Conflux eSpace', 'CFX', 'Conflux', 'https://evm.confluxscan.org', 53.8, 'coingecko:conflux-token', { llama: 'conflux', multicall: '0xEFf0078910f638cd81996cc117bccD3eDf2B072F' }),
  evm(314, 'Filecoin EVM', 'FIL', 'Filecoin', 'https://filecoin.blockscout.com', 53.9, 'coingecko:filecoin', { llama: 'filecoin' }),
  evm(199, 'BitTorrent Chain', 'BTT', 'BitTorrent', 'https://bttcscan.com', 54, 'coingecko:bittorrent', { llama: 'bittorrent' }),
  evm(1313161554, 'Aurora', 'ETH', 'Ether', 'https://explorer.aurora.dev', 54.1, ETH_PRICE, { llama: 'aurora' }),
  evm(4200, 'Merlin Chain', 'BTC', 'Bitcoin', 'https://scan.merlinchain.io', 54.2, 'coingecko:bitcoin', { llama: 'merlin' }),
  evm(200901, 'Bitlayer', 'BTC', 'Bitcoin', 'https://www.btrscan.com', 54.3, 'coingecko:bitcoin', { llama: 'btr' }),
  evm(7000, 'ZetaChain', 'ZETA', 'ZetaChain', 'https://zetascan.com', 54.4, 'coingecko:zetachain', { llama: 'zetachain' }),
  evm(40, 'Telos', 'TLOS', 'Telos', 'https://www.teloscan.io', 54.5, 'coingecko:telos', { llama: 'telos' }),
  evm(1480, 'Vana', 'VANA', 'Vana', 'https://vanascan.io', 54.6, 'coingecko:vana', { llama: 'vana', multicall: '0xD8d2dFca27E8797fd779F8547166A2d3B29d360E' }),
];

const BY_ID = new Map<string, Network>(NETWORKS.map((n) => [n.id, n]));
const BUILT_IN: ReadonlySet<string> = new Set(NETWORKS.map((n) => n.id));

export interface AddedNetwork {
  chainId: number;
  name: string;
  symbol: string;
  coinName: string;
  decimals: number;
  explorer: string;
  rpc: string[];
  own: boolean;
  test?: boolean;
  price?: string;
}

export function isBuiltIn(id: string): boolean {
  return BUILT_IN.has(id);
}

export function isHeld(id: string): boolean {
  return BY_ID.has(id);
}

export function addedNetwork(a: AddedNetwork): EvmNetwork {
  return { id: String(a.chainId), family: 'evm', chainId: a.chainId, name: a.name, symbol: a.symbol, coinName: a.coinName, decimals: a.decimals, explorer: a.explorer, price: a.price && !a.test ? `coingecko:${a.price}` : null, rank: 200, multicall: MULTICALL, added: a.own ? 'own' : 'list', rpc: a.rpc, ...(a.test ? { test: true } : {}) };
}

export function applyAddedNetworks(list: AddedNetwork[]): void {
  const keep = new Set(list.map((a) => String(a.chainId)));
  for (const [id, n] of BY_ID) if (n.family === 'evm' && n.added && !keep.has(id)) BY_ID.delete(id);
  for (const a of list) if (!BUILT_IN.has(String(a.chainId))) BY_ID.set(String(a.chainId), addedNetwork(a));
}

const LENT = new Map<string, Network>();

export function lendNetwork(a: AddedNetwork): void {
  const id = String(a.chainId);
  if (!BY_ID.has(id) && !LENT.has(id)) LENT.set(id, addedNetwork(a));
}

export function allNetworks(): Network[] {
  return [...BY_ID.values()].filter((n) => !isClosed(n.id)).sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
}

export function network(id: string): Network | undefined {
  return BY_ID.get(id) ?? LENT.get(id);
}

export function mustNetwork(id: string): Network {
  const n = network(id);
  if (!n) throw new Error('Unknown network');
  return n;
}

export function evmNetwork(chainId: number): EvmNetwork | undefined {
  const n = network(String(chainId));
  return n && n.family === 'evm' ? n : undefined;
}

export const EVM_NETWORKS = NETWORKS.filter((n): n is EvmNetwork => n.family === 'evm');

export function netIcon(id: string): string {
  return `/icons/net/${id}.svg`;
}

const COIN_ICONS = new Set([
  'AKT', 'APE', 'ARCH', 'ATOM', 'AVAX', 'AXL', 'BCH', 'BERA', 'BLD', 'BNB', 'BTC', 'CELO', 'CFX', 'CHEQ', 'CRO', 'CTK',
  'DASH', 'DOGE', 'DOT', 'DYDX', 'ETC', 'ETH', 'FET', 'FIL', 'FLOW', 'FLR', 'FRAX', 'FTM', 'GLMR', 'HBAR', 'HUAHUA',
  'HYPE', 'IMX', 'JKL', 'JUNO', 'KAIA', 'KAVA', 'KSM', 'KUJI', 'KYVE', 'LTC', 'LUNA', 'METIS', 'MNT', 'MON', 'NYM',
  'ORAI', 'OSMO', 'POL', 'REGEN', 'RON', 'RUNE', 'S', 'SCRT', 'SEI', 'SOL', 'SOMM', 'STRD', 'TIA', 'TRX', 'USDC',
  'XDAI', 'XDC', 'XPL', 'XPRT', 'XTZ', 'ZEC',
]);

export function isAdded(id: string): boolean {
  return !BUILT_IN.has(id);
}

export function coinIcon(n: Network): string | undefined {
  const own = n.symbol === 'USDT0' ? 'USDT' : n.symbol;
  if (COIN_ICONS.has(own)) return `/icons/coin/${own}.svg`;
  return isAdded(n.id) ? undefined : netIcon(n.id);
}

const HOMES = new Map<string, string>();
for (const n of [...NETWORKS].sort((a, b) => a.rank - b.rank)) if (!HOMES.has(n.symbol)) HOMES.set(n.symbol, n.id);
HOMES.set('USDC', '');
HOMES.set('USDT0', '');

export function isHome(n: Network): boolean {
  return HOMES.get(n.symbol) === n.id;
}

function fill(n: Network, kind: 'tx' | 'addr' | 'token', value: string): string {
  if (!n.explorer) return '';
  const own = kind === 'token' ? (n.paths?.token ?? (n.paths ? n.paths.addr : undefined)) : n.paths?.[kind];
  const path = own ?? (kind === 'tx' ? '/tx/{}' : kind === 'addr' ? '/address/{}' : '/token/{}');
  return n.explorer + path.replace('{}', encodeURIComponent(value).replace(/%3A/gi, ':'));
}

export function txUrl(n: Network, hash: string): string {
  const h = hash.split('#')[0];
  return fill(n, 'tx', n.family === 'tron' ? h.replace(/^0x/, '') : h);
}

export function addressUrl(n: Network, address: string): string {
  return fill(n, 'addr', address);
}

export function tokenUrl(n: Network, contract: string): string {
  return fill(n, 'token', contract);
}

const STANDARDS: Partial<Record<Family, string>> = { tron: 'TRC-20', sol: 'SPL', ton: 'Jetton', near: 'NEP-141', mvx: 'ESDT', vechain: 'VIP-180', algorand: 'ASA', sui: 'Sui coin', aptos: 'Aptos coin' };

export function tokenStandard(n: Network): string | null {
  if (n.id === '56') return 'BEP-20';
  if (n.family === 'evm') return 'ERC-20';
  return STANDARDS[n.family] ?? null;
}

export function fullName(n: Network): string {
  const standard = tokenStandard(n);
  return standard ? `${n.name} ${standard}` : n.name;
}

const ALSO: Record<string, string> = {
  '1': 'erc20 erc-20 eth mainnet', '56': 'bsc bep20 bep-20 binance bnb chain', '137': 'matic', '10': 'optimism', '42161': 'arb arbitrum', '43114': 'avax avalanche',
  '324': 'zksync', '100': 'xdai', '59144': 'linea', '534352': 'scroll', '250': 'ftm', '25': 'crypto.com', '8217': 'klaytn', '2020': 'axie',
  tron: 'trc20 trc-20 trx', sol: 'spl', ton: 'ton toncoin telegram the open network', xrp: 'ripple xrpl', egld: 'elrond', atom: 'cosmos', bch: 'bitcoin cash', fet: 'fetch asi',
  luna: 'terra', rune: 'thor thorchain', cacao: 'maya mayachain', apt: 'aptos', dot: 'polkadot', ksm: 'kusama', inj: 'injective', tia: 'celestia', vet: 'vechain', stx: 'stacks',
  fil: 'filecoin', algo: 'algorand', xlm: 'stellar', ada: 'cardano', near: 'near protocol', xtz: 'tezos', zec: 'zcash',
};

export function netWords(id: string): string {
  const n = BY_ID.get(id);
  return n ? ` ${n.name} ${ALSO[id] ?? ''}`.toLowerCase() : '';
}

export function searchWords(id: string): string {
  const n = BY_ID.get(id);
  return n ? `${n.name} ${n.symbol} ${n.coinName} ${ALSO[id] ?? ''}`.toLowerCase() : '';
}

export function netMatches(n: Network, q: string): boolean {
  const t = q.trim().toLowerCase();
  if (!t) return true;
  if (n.family === 'evm' && String(n.chainId) === t) return true;
  const all = searchWords(n.id);
  return t.split(/\s+/).every((w) => all.includes(w));
}

export function isCalled(id: string, q: string): boolean {
  return q !== '' && (ALSO[id] ?? '').split(' ').includes(q);
}

const WITH_TOKENS: ReadonlySet<Family> = new Set(['evm', 'sol', 'tron', 'ton', 'xrp', 'cosmos', 'sui', 'aptos', 'near', 'stellar', 'polkadot', 'cardano', 'algorand', 'mvx', 'vechain']);

export function hasTokens(n: Network): boolean {
  return WITH_TOKENS.has(n.family);
}

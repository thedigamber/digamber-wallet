import { allNetworks, coinIcon, mustNetwork, network, type Network } from './networks';

export interface Asset {
  net: string;
  address: string | null;
  symbol: string;
  name: string;
  decimals: number;
  icon?: string;
  logo?: boolean;
  custom?: boolean;
  price?: string;
}

export function normAddress(net: string, address: string): string {
  const n = network(net);
  return n?.family === 'evm' || n?.family === 'vechain' ? address.toLowerCase() : address;
}

export function assetKey(a: Pick<Asset, 'net' | 'address'>): string {
  return `${a.net}:${a.address ? normAddress(a.net, a.address) : 'native'}`;
}

export function sameAsset(a: Pick<Asset, 'net' | 'address'>, b: Pick<Asset, 'net' | 'address'>): boolean {
  return assetKey(a) === assetKey(b);
}

export function nativeAsset(n: Network): Asset {
  const icon = coinIcon(n);
  return { net: n.id, address: null, symbol: n.symbol, name: n.coinName, decimals: n.decimals, ...(icon ? { icon } : {}), ...(n.price ? { price: n.price } : {}) };
}

export function nativeOf(net: string): Asset {
  return nativeAsset(mustNetwork(net));
}

export function isNative(a: Pick<Asset, 'address'>): boolean {
  return a.address === null;
}

export function networkOf(a: Pick<Asset, 'net'>): Network {
  return mustNetwork(a.net);
}

export function priceId(a: Asset): string | null {
  if (a.price) return a.price;
  const n = network(a.net);
  if (!a.address) return n?.price ?? null;
  if (!n?.llama) return null;
  return `${n.llama}:${a.address}`;
}

export function logoPath(a: Asset): string | null {
  if (a.icon) return a.icon;
  if (!a.logo || !a.address) return null;
  const n = network(a.net);
  if (!n?.tw) return null;
  return `/api/logo/${n.tw}/${a.address}`;
}

const USDT = '/icons/coin/USDT.svg';
const USDC = '/icons/coin/USDC.svg';

function stable(net: string, address: string, symbol: 'USDT' | 'USDC', decimals: number, price: string): Asset {
  return {
    net,
    address,
    symbol,
    name: symbol === 'USDT' ? 'Tether' : 'USD Coin',
    decimals,
    icon: symbol === 'USDT' ? USDT : USDC,
    price,
  };
}

const PT = 'coingecko:tether';
const PC = 'coingecko:usd-coin';

export const STABLES: Asset[] = [
  stable('tron', 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', 'USDT', 6, PT),
  stable('56', '0x55d398326f99059fF775485246999027B3197955', 'USDT', 18, PT),
  stable('1', '0xdAC17F958D2ee523a2206206994597C13D831ec7', 'USDT', 6, PT),
  stable('sol', 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', 'USDT', 6, PT),
  stable('137', '0xc2132D05D31c914a87C6611C10748AEb04B58e8F', 'USDT', 6, PT),
  stable('42161', '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', 'USDT', 6, PT),
  stable('10', '0x94b008aA00579c1307B0EF2c499aD98a8ce58e58', 'USDT', 6, PT),
  stable('43114', '0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7', 'USDT', 6, PT),
  stable('8453', '0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2', 'USDT', 6, PT),
  { ...stable('9745', '0xB8CE59FC3717ada4C02eaDF9682A9e934F625ebb', 'USDT', 6, PT), symbol: 'USDT0', name: 'USDT0' },
  stable('1', '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', 'USDC', 6, PC),
  stable('56', '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', 'USDC', 18, PC),
  stable('sol', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'USDC', 6, PC),
  stable('8453', '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', 'USDC', 6, PC),
  stable('42161', '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', 'USDC', 6, PC),
  stable('137', '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', 'USDC', 6, PC),
  stable('10', '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85', 'USDC', 6, PC),
  stable('43114', '0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E', 'USDC', 6, PC),
];

function stableOf(net: string, symbol: string): Asset {
  const a = STABLES.find((x) => x.net === net && x.symbol === symbol);
  if (!a) throw new Error('Missing stablecoin');
  return a;
}

export const VAULT_COIN: Asset = stableOf('56', 'USDT');

const FREE_SENDS: ReadonlySet<string> = new Set(['USDT', 'USDC'].map((symbol) => String(stableOf('56', symbol).address).toLowerCase()));

export function mayGoFree(asset: Asset): boolean {
  return asset.net === '56' && asset.address !== null && FREE_SENDS.has(asset.address.toLowerCase());
}

const DEFAULT_KEYS = [
  'btc:native',
  '1:native',
  '56:native',
  'sol:native',
  'tron:native',
  assetKey(stableOf('tron', 'USDT')),
  assetKey(stableOf('56', 'USDT')),
  assetKey(stableOf('1', 'USDT')),
  assetKey(stableOf('1', 'USDC')),
  'ltc:native',
  'doge:native',
  '137:native',
];

export function knownAsset(key: string): Asset | null {
  const [net, addr] = splitKey(key);
  if (!network(net)) return null;
  if (addr === 'native') return nativeOf(net);
  return STABLES.find((s) => assetKey(s) === key) ?? null;
}

export function splitKey(key: string): [string, string] {
  const i = key.indexOf(':');
  return i < 0 ? [key, ''] : [key.slice(0, i), key.slice(i + 1)];
}

export function defaultAssets(): Asset[] {
  return DEFAULT_KEYS.map((k) => knownAsset(k)).filter((a): a is Asset => a !== null);
}

export function allNatives(): Asset[] {
  return allNetworks().map(nativeAsset);
}

export type CatalogRow = [string, string, string, number, number, string?, string?];

export const CATALOG_NETS: ReadonlySet<string> = new Set(['1', '10', '14', '25', '30', '56', '100', '130', '137', '143', '146', '169', '196', '204', '250', '252', '324', '480', '988', '999', '1284', '1329', '1868', '2020', '2222', '4663', '5000', '5042', '8217', '8453', '9745', '34443', '42161', '42220', '43111', '43114', '57073', '59144', '80094', '81457', '98866', '534352', '747474', '7777777', 'algo', 'apt', 'arch', 'atom', 'axl', 'baby', 'bld', 'coreum', 'dot', 'dydx', 'hash', 'init', 'inj', 'juno', 'kavacosmos', 'kuji', 'luna', 'egld', 'mantra', 'move', 'near', 'noble', 'ntrn', 'orai', 'osmo', 'rune', 'scrt', 'sol', 'strd', 'sui', 'ton', 'tron', 'vet', 'xion', 'xlm', 'xprt', 'xrp']);

const catalogs = new Map<string, Promise<Asset[]>>();

export function loadCatalog(net: string): Promise<Asset[]> {
  if (!CATALOG_NETS.has(net)) return Promise.resolve([]);
  let p = catalogs.get(net);
  if (!p) {
    p = fetch(`/tokens/${net}.json`, { credentials: 'omit' })
      .then((r) => (r.ok ? r.json() : { t: [] }))
      .then((j: { t?: CatalogRow[] }) =>
        (Array.isArray(j.t) ? j.t : []).map((row) => {
          const known = knownAsset(`${net}:${normAddress(net, row[0])}`);
          return {
            net,
            address: row[0],
            symbol: row[1],
            name: known?.name ?? row[2],
            decimals: row[3],
            icon: known?.icon ?? ((row[4] & 8) !== 0 ? `/icons/coin/${row[6] ?? row[1]}.svg` : undefined),
            logo: (row[4] & 4) !== 0,
            popular: (row[4] & 1) !== 0,
            ...(known?.price || row[5] ? { price: known?.price ?? row[5] } : {}),
          };
        }),
      )
      .catch(() => {
        catalogs.delete(net);
        return [];
      });
    catalogs.set(net, p);
  }
  return p;
}

export function isPopular(a: Asset): boolean {
  return (a as Asset & { popular?: boolean }).popular === true;
}

export function cleanAsset(a: Asset): Asset {
  const out: Asset = { net: a.net, address: a.address, symbol: a.symbol, name: a.name, decimals: a.decimals };
  if (a.icon) out.icon = a.icon;
  if (a.logo) out.logo = true;
  if (a.custom) out.custom = true;
  if (a.price) out.price = a.price;
  return out;
}

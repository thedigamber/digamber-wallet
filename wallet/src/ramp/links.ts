import { STABLES, nativeOf, type Asset } from '../chain/assets';

export type Side = 'buy' | 'sell';
export type ServiceId = 'onramp' | 'moonpay' | 'ramp' | 'paybis' | 'alchemy';
export type Fit = 'ready' | 'pick';

export interface RampCoin {
  id: string;
  asset: Asset;
}

export interface LinkInput {
  side: Side;
  coin: string;
  country: string;
  currency?: string;
  address: string;
}

function stable(symbol: 'USDT' | 'USDC', net: string): RampCoin {
  const asset = STABLES.find((x) => x.net === net && x.symbol === symbol);
  if (!asset) throw new Error('Missing stablecoin');
  return { id: `${symbol}:${net}`, asset };
}

function native(net: string): RampCoin {
  const asset = nativeOf(net);
  return { id: `${asset.symbol}:${net}`, asset };
}

export const COINS: RampCoin[] = [
  stable('USDT', '56'),
  stable('USDT', '137'),
  stable('USDT', 'sol'),
  stable('USDT', 'tron'),
  stable('USDT', '1'),
  stable('USDT', '42161'),
  stable('USDT', '10'),
  stable('USDT', '43114'),
  stable('USDC', '8453'),
  stable('USDC', 'sol'),
  stable('USDC', '1'),
  stable('USDC', '56'),
  stable('USDC', '137'),
  stable('USDC', '42161'),
  stable('USDC', '10'),
  stable('USDC', '43114'),
  native('56'),
  native('btc'),
  native('1'),
  native('8453'),
  native('42161'),
  native('10'),
  native('sol'),
  native('tron'),
  native('137'),
  native('43114'),
  native('ltc'),
  native('doge'),
];

const BY_ID = new Map(COINS.map((c) => [c.id, c]));
const FIRST_CHOICE = ['USDT:56', 'USDC:8453', 'USDC:sol', 'USDT:137', 'USDT:sol', 'BNB:56', 'ETH:1'];

export function coinOf(id: string): RampCoin {
  const c = BY_ID.get(id);
  if (!c) throw new Error('Unknown coin');
  return c;
}

export function symbolOf(id: string): string {
  return id.slice(0, id.indexOf(':'));
}

const ONRAMP: Record<string, [string, string]> = {
  'USDT:56': ['usdt', 'bep20'],
  'USDT:137': ['usdt', 'matic20'],
  'USDT:sol': ['usdt', 'spl'],
  'USDT:tron': ['usdt', 'trc20'],
  'USDT:1': ['usdt', 'erc20'],
  'USDT:42161': ['usdt', 'arbitrum'],
  'USDT:10': ['usdt', 'optimism'],
  'USDT:43114': ['usdt', 'avaxc'],
  'USDC:8453': ['usdc', 'base'],
  'USDC:sol': ['usdc', 'spl'],
  'USDC:1': ['usdc', 'erc20'],
  'BNB:56': ['bnb', 'bep20'],
  'BTC:btc': ['btc', 'btc'],
  'ETH:1': ['eth', 'erc20'],
  'ETH:8453': ['eth', 'base'],
  'ETH:42161': ['eth', 'arbitrum'],
  'ETH:10': ['eth', 'optimism'],
  'SOL:sol': ['sol', 'spl'],
  'TRX:tron': ['trx', 'trc20'],
  'POL:137': ['pol', 'matic20'],
  'AVAX:43114': ['avax', 'avaxc'],
  'LTC:ltc': ['ltc', 'ltc'],
  'DOGE:doge': ['doge', 'doge'],
};

const ONRAMP_FIAT: Record<string, number> = {
  IN: 1, AE: 3, MX: 4, VN: 5, NG: 6, PE: 8, CO: 9, CL: 10, PH: 11, ID: 14, KE: 15, GH: 16, ZA: 17, RW: 18, CM: 19, GB: 20, BW: 22, MW: 23, TZ: 24, UG: 25, ZM: 26, MY: 28,
  AR: 29, TW: 34, SG: 35, NZ: 36, JP: 37, KR: 38, BJ: 39, GA: 41, CG: 42, EC: 43, PY: 44, UY: 45, PA: 46, CR: 47, GT: 48, SV: 49, BO: 51, HK: 53, IL: 55, SA: 56, SL: 57,
  DO: 58, HN: 59, JM: 60,
};

const ONRAMP_EURO = 12;

const MOONPAY: Record<string, string> = {
  'USDT:56': 'usdt_bsc',
  'USDT:137': 'usdt_polygon',
  'USDT:sol': 'usdt_sol',
  'USDT:tron': 'usdt_trx',
  'USDT:1': 'usdt',
  'USDT:42161': 'usdt_arbitrum',
  'USDC:8453': 'usdc_base',
  'USDC:sol': 'usdc_sol',
  'USDC:1': 'usdc',
  'USDC:137': 'usdc_polygon',
  'USDC:42161': 'usdc_arbitrum',
  'USDC:10': 'usdc_optimism',
  'USDC:43114': 'usdc_cchain',
  'BNB:56': 'bnb_bsc',
  'BTC:btc': 'btc',
  'ETH:1': 'eth',
  'ETH:8453': 'eth_base',
  'ETH:42161': 'eth_arbitrum',
  'ETH:10': 'eth_optimism',
  'SOL:sol': 'sol',
  'TRX:tron': 'trx',
  'POL:137': 'pol_polygon',
  'AVAX:43114': 'avax_cchain',
  'LTC:ltc': 'ltc',
  'DOGE:doge': 'doge',
};

const MOONPAY_BUY_ONLY = new Set(['USDC:10', 'USDC:43114', 'ETH:10']);

const RAMP_PAGE: Record<string, string> = {
  USDT: 'tether',
  USDC: 'usdc',
  BNB: 'bnb',
  BTC: 'bitcoin',
  ETH: 'ethereum',
  SOL: 'solana',
  TRX: 'tron',
  POL: 'polygon',
  AVAX: 'avalanche',
  LTC: 'litecoin',
  DOGE: 'dogecoin',
};

const RAMP_READY = new Set(['USDT:tron', 'USDC:1', 'BNB:56', 'BTC:btc', 'ETH:1', 'SOL:sol', 'TRX:tron', 'POL:137', 'AVAX:43114', 'LTC:ltc', 'DOGE:doge']);
const RAMP_NOT_US = new Set(['USDT:tron', 'USDC:56']);
const RAMP_NO_SELL_PAGE = new Set(['TRX', 'POL']);

const PAYBIS: Record<Side, Record<string, string>> = {
  buy: {
    'USDT:137': 'buy-tether-polygon',
    'USDT:sol': 'buy-tether-solana',
    'USDT:tron': 'buy-tether-trc20',
    'USDT:1': 'buy-tether',
    'USDC:sol': 'buy-usd-coin-solana',
    'USDC:1': 'buy-usd-coin',
    'BNB:56': 'buy-binance-coin',
    'BTC:btc': 'buy-bitcoin',
    'ETH:1': 'buy-ethereum',
    'ETH:8453': 'buy-ethereum-base',
    'SOL:sol': 'buy-solana',
    'TRX:tron': 'buy-tron',
    'POL:137': 'buy-polygon',
    'LTC:ltc': 'buy-litecoin',
    'DOGE:doge': 'buy-dogecoin',
  },
  sell: {
    'USDT:137': 'sell-tether-polygon',
    'USDT:tron': 'sell-tether-trc20',
    'USDT:1': 'sell-usdt',
    'USDC:8453': 'sell-usdc-base',
    'USDC:1': 'sell-usdc',
    'BTC:btc': 'sell-bitcoin',
    'ETH:1': 'sell-ethereum',
    'ETH:8453': 'sell-ethereum-base',
    'SOL:sol': 'sell-solana',
    'POL:137': 'sell-polygon',
    'LTC:ltc': 'sell-litecoin',
    'DOGE:doge': 'sell-dogecoin',
  },
};

const ALCHEMY: Record<string, [string, string]> = {
  'USDT:56': ['USDT', 'BSC'],
  'USDT:sol': ['USDT', 'SOL'],
  'USDT:tron': ['USDT', 'TRX'],
  'USDT:1': ['USDT', 'ETH'],
  'BNB:56': ['BNB', 'BSC'],
  'BTC:btc': ['BTC', 'BTC'],
  'ETH:1': ['ETH', 'ETH'],
  'SOL:sol': ['SOL', 'SOL'],
  'TRX:tron': ['TRX', 'TRX'],
};

const ALCHEMY_SELL = new Set(['USDT:tron']);

export const SERVICES: Record<ServiceId, { name: string; site: string }> = {
  onramp: { name: 'Onramp.money', site: 'onramp.money' },
  moonpay: { name: 'MoonPay', site: 'moonpay.com' },
  ramp: { name: 'Ramp Network', site: 'rampnetwork.com' },
  paybis: { name: 'Paybis', site: 'paybis.com' },
  alchemy: { name: 'Alchemy Pay', site: 'alchemypay.org' },
};

export function fitOf(id: ServiceId, side: Side, coin: string, country: string): Fit | null {
  if (id === 'onramp') {
    if (!ONRAMP[coin] || (side === 'sell' && coin === 'POL:137')) return null;
    return 'ready';
  }
  if (id === 'moonpay') return MOONPAY[coin] && !(side === 'sell' && MOONPAY_BUY_ONLY.has(coin)) ? 'ready' : null;
  if (id === 'ramp') {
    if (country === 'US' && RAMP_NOT_US.has(coin)) return null;
    if (side === 'sell' && RAMP_NO_SELL_PAGE.has(symbolOf(coin))) return 'pick';
    return RAMP_READY.has(coin) ? 'ready' : 'pick';
  }
  if (id === 'paybis') return PAYBIS[side][coin] ? 'ready' : null;
  if (side === 'sell') return ALCHEMY_SELL.has(coin) ? 'pick' : null;
  return ALCHEMY[coin] ? 'ready' : null;
}

export function fillsAddress(id: ServiceId, side: Side): boolean {
  return id === 'onramp' && side === 'buy';
}

function onrampFiat(country: string, currency: string | undefined): number | null {
  return ONRAMP_FIAT[country] ?? (currency === 'EUR' ? ONRAMP_EURO : null);
}

export function serviceLink(id: ServiceId, input: LinkInput): string {
  const { side, coin, country, currency, address } = input;
  if (id === 'onramp') {
    const [code, net] = ONRAMP[coin];
    const q = new URLSearchParams({ appId: '1', coinCode: code, network: net });
    const fiat = onrampFiat(country, currency);
    if (fiat !== null) q.set('fiatType', String(fiat));
    if (side === 'buy') q.set('walletAddress', address);
    return `https://onramp.money/main/${side}/?${q.toString()}`;
  }
  if (id === 'moonpay') {
    return side === 'buy' ? `https://buy.moonpay.com/?defaultCurrencyCode=${MOONPAY[coin]}` : `https://sell.moonpay.com/?defaultBaseCurrencyCode=${MOONPAY[coin]}`;
  }
  if (id === 'ramp') {
    const symbol = symbolOf(coin);
    if (side === 'sell' && RAMP_NO_SELL_PAGE.has(symbol)) return 'https://rampnetwork.com/sell-crypto';
    return `https://rampnetwork.com/${side}-crypto/${RAMP_PAGE[symbol]}`;
  }
  if (id === 'paybis') return `https://paybis.com/${PAYBIS[side][coin]}/`;
  const q = new URLSearchParams();
  if (side === 'buy') {
    const [crypto, network] = ALCHEMY[coin];
    q.set('crypto', crypto);
    q.set('network', network);
  }
  if (currency) q.set('fiat', currency);
  q.set('country', country);
  q.set('showTable', side);
  return `https://ramp.alchemypay.org/?${q.toString()}`;
}

export function coinFor(id: ServiceId, side: Side, wanted: string, country: string, blocked: readonly string[]): { coin: string; fit: Fit } | null {
  const usable = (c: string) => (blocked.includes(symbolOf(c)) ? null : fitOf(id, side, c, country));
  const own = usable(wanted);
  if (own) return { coin: wanted, fit: own };
  const symbol = symbolOf(wanted);
  const near = [...COINS.map((c) => c.id).filter((c) => symbolOf(c) === symbol), ...FIRST_CHOICE, ...COINS.map((c) => c.id)];
  for (const c of near) {
    const fit = usable(c);
    if (fit) return { coin: c, fit };
  }
  return null;
}

export function firstCoin(id: ServiceId, side: Side, country: string, blocked: readonly string[]): string | null {
  for (const c of [...FIRST_CHOICE, ...COINS.map((x) => x.id)]) {
    if (!blocked.includes(symbolOf(c)) && fitOf(id, side, c, country)) return c;
  }
  return null;
}

import { STABLES, assetKey, nativeOf, type Asset } from '../chain/assets';
import type { Market, SellId, SellOffer } from './market';
import { onrampFiat } from './pages';

function stable(symbol: 'USDT' | 'USDC', net: string): Asset {
  const asset = STABLES.find((x) => x.net === net && x.symbol === symbol);
  if (!asset) throw new Error('Missing stablecoin');
  return asset;
}

export interface SellCoin {
  id: string;
  key: string;
  asset: Asset;
}

function coin(asset: Asset): SellCoin {
  return { id: `${asset.symbol}:${asset.net}`, key: assetKey(asset), asset };
}

export const SELL_COINS: SellCoin[] = [
  ...['56', 'tron', '1', '137', 'sol', '42161', '10', '43114'].map((n) => coin(stable('USDT', n))),
  ...['8453', 'sol', '1', '56', '137', '42161', '10', '43114'].map((n) => coin(stable('USDC', n))),
  ...['btc', '1', '56', 'sol', 'tron', '8453', '42161', '10', '137', '43114', 'ltc', 'doge'].map((n) => coin(nativeOf(n))),
];

const ONRAMP: Record<string, string> = {
  'USDT:56': 'usdt:bep20', 'USDT:137': 'usdt:matic20', 'USDT:sol': 'usdt:spl', 'USDT:tron': 'usdt:trc20', 'USDT:1': 'usdt:erc20', 'USDT:42161': 'usdt:arbitrum', 'USDT:10': 'usdt:optimism', 'USDT:43114': 'usdt:avaxc',
  'USDC:8453': 'usdc:base', 'USDC:sol': 'usdc:spl', 'USDC:1': 'usdc:erc20', 'BNB:56': 'bnb:bep20', 'BTC:btc': 'btc:btc', 'ETH:1': 'eth:erc20', 'ETH:8453': 'eth:base', 'ETH:42161': 'eth:arbitrum', 'ETH:10': 'eth:optimism',
  'SOL:sol': 'sol:spl', 'TRX:tron': 'trx:trc20', 'AVAX:43114': 'avax:avaxc', 'LTC:ltc': 'ltc:ltc', 'DOGE:doge': 'doge:doge',
};

const MOONPAY: Record<string, string> = {
  'USDT:56': 'usdt_bsc', 'USDT:137': 'usdt_polygon', 'USDT:sol': 'usdt_sol', 'USDT:tron': 'usdt_trx', 'USDT:1': 'usdt', 'USDT:42161': 'usdt_arbitrum', 'USDC:8453': 'usdc_base', 'USDC:sol': 'usdc_sol', 'USDC:1': 'usdc',
  'USDC:137': 'usdc_polygon', 'USDC:42161': 'usdc_arbitrum', 'BNB:56': 'bnb_bsc', 'BTC:btc': 'btc', 'ETH:1': 'eth', 'ETH:8453': 'eth_base', 'ETH:42161': 'eth_arbitrum', 'SOL:sol': 'sol', 'TRX:tron': 'trx',
  'POL:137': 'pol_polygon', 'AVAX:43114': 'avax_cchain', 'LTC:ltc': 'ltc', 'DOGE:doge': 'doge',
};

const RAMP_PAGE: Record<string, string> = { USDT: 'tether', USDC: 'usdc', BNB: 'bnb', BTC: 'bitcoin', ETH: 'ethereum', SOL: 'solana', AVAX: 'avalanche', LTC: 'litecoin', DOGE: 'dogecoin' };
const RAMP_READY = new Set(['USDT:tron', 'USDC:1', 'BNB:56', 'BTC:btc', 'ETH:1', 'SOL:sol', 'AVAX:43114', 'LTC:ltc', 'DOGE:doge']);
const RAMP_NOT_US = new Set(['USDT:tron', 'USDC:56']);

const PAYBIS: Record<string, string> = {
  'USDT:137': 'sell-tether-polygon', 'USDT:tron': 'sell-tether-trc20', 'USDT:1': 'sell-usdt', 'USDC:8453': 'sell-usdc-base', 'USDC:1': 'sell-usdc', 'BTC:btc': 'sell-bitcoin', 'ETH:1': 'sell-ethereum', 'ETH:8453': 'sell-ethereum-base',
  'SOL:sol': 'sell-solana', 'POL:137': 'sell-polygon', 'LTC:ltc': 'sell-litecoin', 'DOGE:doge': 'sell-dogecoin',
};

const ALCHEMY = new Set(['USDT:tron']);

export const SELLERS: Record<SellId, string> = { onramp: 'Onramp.money', moonpay: 'MoonPay', ramp: 'Ramp Network', paybis: 'Paybis', alchemy: 'Alchemy Pay' };

export interface SellChoice extends SellOffer {
  name: string;
  url: string;
  pick: boolean;
}

function symbolOf(id: string): string {
  return id.slice(0, id.indexOf(':'));
}

function link(id: SellId, coinId: string, market: Market): { url: string; pick: boolean } | null {
  const symbol = symbolOf(coinId);
  if (id === 'onramp') {
    const code = ONRAMP[coinId];
    if (!code) return null;
    const [c, net] = code.split(':');
    const q = new URLSearchParams({ appId: '1', coinCode: c, network: net });
    const fiat = onrampFiat(market.code, market.currency);
    if (fiat !== null) q.set('fiatType', String(fiat));
    return { url: `https://onramp.money/main/sell/?${q.toString()}`, pick: false };
  }
  if (id === 'moonpay') return MOONPAY[coinId] ? { url: `https://sell.moonpay.com/?defaultBaseCurrencyCode=${MOONPAY[coinId]}`, pick: false } : null;
  if (id === 'ramp') {
    if (market.code === 'US' && RAMP_NOT_US.has(coinId)) return null;
    return RAMP_PAGE[symbol] ? { url: `https://rampnetwork.com/sell-crypto/${RAMP_PAGE[symbol]}`, pick: !RAMP_READY.has(coinId) } : { url: 'https://rampnetwork.com/sell-crypto', pick: true };
  }
  if (id === 'paybis') return PAYBIS[coinId] ? { url: `https://paybis.com/${PAYBIS[coinId]}/`, pick: false } : null;
  if (!ALCHEMY.has(coinId)) return null;
  const q = new URLSearchParams({ fiat: market.currency, country: market.code, showTable: 'sell' });
  return { url: `https://ramp.alchemypay.org/?${q.toString()}`, pick: true };
}

export function sellChoices(market: Market, coinId: string): SellChoice[] {
  if (market.skip.sell.includes(symbolOf(coinId))) return [];
  const out: SellChoice[] = [];
  for (const o of market.sell) {
    const l = link(o.id, coinId, market);
    if (l) out.push({ ...o, name: SELLERS[o.id], ...l });
  }
  return out;
}

export function sellable(market: Market): SellCoin[] {
  return SELL_COINS.filter((c) => sellChoices(market, c.id).length > 0);
}

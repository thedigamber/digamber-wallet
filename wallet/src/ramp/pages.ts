import { toUsd, type BuyCoin, type Market, type Money, type PageId } from './market';
import { BOUGHT_URL } from './quotes';

export interface Fill {
  hosts: string[];
  css: string;
  at: string;
}

export interface PageOffer {
  id: PageId;
  name: string;
  about: string;
  compares: boolean;
  url: string;
  pay: number;
  currency: string;
  fill: Fill | null;
}

const INFO: Record<PageId, { name: string; about: string; compares: boolean }> = {
  bitpay: { name: 'BitPay', about: 'MoonPay, Simplex and more', compares: true },
  onramp: { name: 'Onramp.money', about: '', compares: false },
  alchemy: { name: 'Alchemy Pay', about: '', compares: false },
  changelly: { name: 'Changelly', about: 'More than 15 companies', compares: true },
};

const FILLED_BY_LINK: ReadonlySet<PageId> = new Set<PageId>(['bitpay']);

const BITPAY_MONEY = new Set(['ARS', 'AUD', 'BRL', 'CAD', 'COP', 'EUR', 'GBP', 'INR', 'JPY', 'NGN', 'NZD', 'USD']);
const BITPAY_WAY: Record<string, string> = { Card: 'credit_card', 'Apple Pay': 'credit_card', 'Google Pay': 'credit_card', PayPal: 'paypal', 'Bank transfer': 'bank_transfer' };

const CHANGELLY_MONEY = new Set(
  'AED ARS AUD AZN BHD BMD BRL CAD CHF CLP CNY COP CRC CZK DKK DOP EGP EUR GBP GEL HKD HUF IDR ILS INR ISK JOD JPY KES KRW KWD LKR MAD MXN MYR NGN NOK NZD OMR PEN PLN QAR RON RSD SAR SEK SGD THB TRY TWD UAH USD UYU VND XAF XOF ZAR'.split(' '),
);

const ONRAMP_FIAT: Record<string, number> = {
  IN: 1, AE: 3, MX: 4, VN: 5, NG: 6, PE: 8, CO: 9, CL: 10, PH: 11, ID: 14, KE: 15, GH: 16, ZA: 17, RW: 18, CM: 19, GB: 20, BW: 22, MW: 23, TZ: 24, UG: 25, ZM: 26, MY: 28,
  AR: 29, TW: 34, SG: 35, NZ: 36, JP: 37, KR: 38, BJ: 39, GA: 41, CG: 42, EC: 43, PY: 44, UY: 45, PA: 46, CR: 47, GT: 48, SV: 49, BO: 51, HK: 53, IL: 55, SA: 56, SL: 57,
  DO: 58, HN: 59, JM: 60,
};
const ONRAMP_EURO = 12;

export function onrampFiat(country: string, currency: string): number | null {
  return ONRAMP_FIAT[country] ?? (currency === 'EUR' ? ONRAMP_EURO : null);
}

function pair(code: string): [string, string] {
  const i = code.indexOf(':');
  return [code.slice(0, i), code.slice(i + 1)];
}

interface Ask {
  market: Market;
  coin: BuyCoin;
  way: string;
  amount: number;
  money: Money;
  address: string;
}

function plain(n: number): string {
  return String(Math.round(n * 100) / 100);
}

function build(id: PageId, ask: Ask): PageOffer | null {
  const { market, coin, way, amount, money, address } = ask;
  const code = coin.codes[id];
  if (!code || !market.pages[id]?.includes(way) || market.skip.buy.includes(coin.asset.symbol)) return null;
  const base = { id, ...INFO[id] };
  if (id === 'bitpay') {
    const method = BITPAY_WAY[way];
    if (!method) return null;
    const own = BITPAY_MONEY.has(market.currency);
    const currency = own ? market.currency : 'USD';
    const pay = own ? amount : toUsd(amount, market.currency, money);
    const [symbol, chain] = pair(code);
    const q = new URLSearchParams({ fiat_amount: plain(pay), fiat_currency: currency.toLowerCase(), crypto_currency: symbol, crypto_chain: chain, crypto_address: address, transaction_method: method });
    return { ...base, url: `https://bitpay.com/crypto-widget/buy?${q.toString()}`, pay, currency, fill: null };
  }
  if (id === 'changelly') {
    const own = CHANGELLY_MONEY.has(market.currency);
    const currency = own ? market.currency : 'USD';
    const pay = own ? amount : toUsd(amount, market.currency, money);
    const q = new URLSearchParams({ from: currency.toLowerCase(), to: code, amount: plain(pay) });
    return { ...base, url: `https://changelly.com/buy?${q.toString()}`, pay, currency, fill: { hosts: ['changelly.com'], css: 'input[name="wallet-address"]', at: '/buy' } };
  }
  const [symbol, net] = pair(code);
  if (id === 'onramp') {
    const fiat = onrampFiat(market.code, market.currency);
    if (fiat === null) return null;
    const q = new URLSearchParams({ appId: '1', coinCode: symbol, network: net, fiatType: String(fiat), fiatAmount: plain(amount), redirectUrl: BOUGHT_URL });
    return { ...base, url: `https://onramp.money/main/buy/?${q.toString()}`, pay: amount, currency: market.currency, fill: { hosts: ['onramp.money'], css: '#walletAddressInput', at: '/main/buy' } };
  }
  const q = new URLSearchParams({ crypto: symbol, network: net, fiat: market.currency, country: market.code, fiatAmount: plain(amount), showTable: 'buy' });
  return { ...base, url: `https://ramp.alchemypay.org/?${q.toString()}`, pay: amount, currency: market.currency, fill: { hosts: ['ramp.alchemypay.org'], css: 'input.input[type="text"]', at: '#/receivingMode' } };
}

export function pageOffers(ask: Ask, inside: boolean): PageOffer[] {
  const order: PageId[] = ['onramp', 'alchemy', 'bitpay', 'changelly'];
  const out: PageOffer[] = [];
  for (const id of order) {
    if (!inside && !FILLED_BY_LINK.has(id)) continue;
    const offer = build(id, ask);
    if (offer) out.push(offer);
  }
  return out;
}

export function hasPage(market: Market, coin: BuyCoin, way: string, inside: boolean): boolean {
  return (Object.keys(market.pages) as PageId[]).some((id) => (inside || FILLED_BY_LINK.has(id)) && Boolean(coin.codes[id]) && Boolean(market.pages[id]?.includes(way)) && !market.skip.buy.includes(coin.asset.symbol));
}

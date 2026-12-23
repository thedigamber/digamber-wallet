export const BUY_ID = '607dd294da7a789fc6f3232650214473';
const BASE = 'https://rpc.walletconnect.org/v1/onramp';
export const BOUGHT_URL = 'https://wallet.digamber.in/bought';

const SHUT = ['BINANCECONNECT', 'COINBASEPAY'];
const NAMES: Record<string, string> = {
  ALCHEMYPAY: 'Alchemy Pay',
  BANXA: 'Banxa',
  BLOCKCHAINDOTCOM: 'Blockchain.com',
  BTCDIRECT: 'BTC Direct',
  COINME: 'Coinme',
  ELDORADO: 'El Dorado',
  FLASHNET: 'Flashnet',
  FONBNK: 'Fonbnk',
  GUARDARIAN: 'Guardarian',
  KOYWE: 'Koywe',
  KRYPTONIM: 'Kryptonim',
  MERCURYO: 'Mercuryo',
  MOONPAY: 'MoonPay',
  ONMETA: 'Onmeta',
  ONRAMPMONEY: 'Onramp.money',
  PAYPAL: 'PayPal',
  RAMPNOW: 'Rampnow',
  REVOLUT: 'Revolut',
  ROBINHOOD: 'Robinhood',
  SIMPLEX: 'Simplex',
  STRIPE: 'Stripe',
  SWAPPED: 'Swapped',
  TOPPER: 'Topper',
  TRANSAK: 'Transak',
  TZERO: 'T-0',
  UPHOLD: 'Uphold',
  YELLOWCARD: 'Yellow Card',
};

const WAIT_MS = 15_000;
const KEEP_MS = 30_000;

export interface QuoteAsk {
  country: string;
  currency: string;
  amount: number;
  coin: string;
  address: string;
  way: string;
}

export interface LiveOffer {
  by: string;
  name: string;
  way: string;
  currency: string;
  pay: number;
  get: number;
  fee: number | null;
}

export type Trouble = 'low' | 'high' | 'none' | 'busy' | 'offline';

export class QuoteError extends Error {
  kind: Trouble;
  limit: { amount: number; currency: string } | null;
  constructor(kind: Trouble, limit: { amount: number; currency: string } | null = null) {
    super(kind);
    this.name = 'QuoteError';
    this.kind = kind;
    this.limit = limit;
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function serviceName(id: string): string {
  return NAMES[id] ?? id.charAt(0) + id.slice(1).toLowerCase();
}

export function readTrouble(status: number, body: unknown): QuoteError {
  const code = isRecord(body) && typeof body.code === 'string' ? body.code : '';
  const text = isRecord(body) && typeof body.message === 'string' ? body.message : '';
  if (code === 'INVALID_AMOUNT_TOO_LOW' || code === 'INVALID_AMOUNT_TOO_HIGH') {
    const m = /which is ([\d.]+) ([A-Z]{3})\b/.exec(text);
    const amount = m ? Number(m[1]) : NaN;
    return new QuoteError(code === 'INVALID_AMOUNT_TOO_LOW' ? 'low' : 'high', m && amount > 0 ? { amount, currency: m[2] } : null);
  }
  if (status === 429 || status >= 500) return new QuoteError('busy');
  return new QuoteError('none');
}

export function readOffers(body: unknown, ask: QuoteAsk): LiveOffer[] {
  if (!Array.isArray(body)) throw new QuoteError('none');
  const best = new Map<string, LiveOffer>();
  for (const q of body) {
    if (!isRecord(q) || typeof q.serviceProvider !== 'string' || !/^[A-Z0-9_]{2,40}$/.test(q.serviceProvider) || SHUT.includes(q.serviceProvider)) continue;
    if (q.paymentMethodType !== ask.way) continue;
    const get = Number(q.destinationAmount);
    const fee = Number(q.totalFee);
    if (!Number.isFinite(get) || get <= 0) continue;
    const offer: LiveOffer = { by: q.serviceProvider, name: serviceName(q.serviceProvider), way: ask.way, currency: ask.currency, pay: ask.amount, get, fee: Number.isFinite(fee) && fee >= 0 ? fee : null };
    const had = best.get(offer.by);
    if (!had || had.get < get) best.set(offer.by, offer);
  }
  if (!best.size) throw new QuoteError('none');
  return [...best.values()].sort((a, b) => b.get - a.get);
}

async function post(path: string, body: unknown, signal?: AbortSignal): Promise<{ status: number; data: unknown }> {
  const stop = new AbortController();
  const timer = window.setTimeout(() => stop.abort(), WAIT_MS);
  const cancel = () => stop.abort();
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    const r = await fetch(`${BASE}${path}?projectId=${BUY_ID}`, {
      method: 'POST',
      credentials: 'omit',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal: stop.signal,
    });
    const data = await r.json().catch(() => null);
    return { status: r.status, data };
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new QuoteError('offline');
  } finally {
    window.clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

const seen = new Map<string, { at: number; offers: LiveOffer[] }>();

export async function askOffers(ask: QuoteAsk, signal?: AbortSignal, fresh = false): Promise<LiveOffer[]> {
  const key = [ask.country, ask.currency, ask.amount, ask.coin, ask.address, ask.way].join('|');
  const hit = seen.get(key);
  if (!fresh && hit && Date.now() - hit.at < KEEP_MS) return hit.offers;
  const { status, data } = await post(
    '/multi/quotes',
    {
      projectId: BUY_ID,
      countryCode: ask.country,
      destinationCurrencyCode: ask.coin,
      sourceAmount: ask.amount,
      sourceCurrencyCode: ask.currency,
      walletAddress: ask.address,
      paymentMethodType: ask.way,
      excludeProviders: SHUT,
    },
    signal,
  );
  if (status !== 200) throw readTrouble(status, data);
  const offers = readOffers(data, ask);
  if (seen.size > 60) seen.clear();
  seen.set(key, { at: Date.now(), offers });
  return offers;
}

export function safePage(text: unknown): string | null {
  if (typeof text !== 'string') return null;
  try {
    const u = new URL(text);
    return u.protocol === 'https:' && !u.username && !u.password ? u.href : null;
  } catch {
    return null;
  }
}

export async function openCheckout(ask: QuoteAsk, offer: LiveOffer): Promise<string> {
  const { status, data } = await post('/widget', {
    projectId: BUY_ID,
    sessionData: {
      countryCode: ask.country,
      destinationCurrencyCode: ask.coin,
      paymentMethodType: offer.way,
      serviceProvider: offer.by,
      sourceAmount: offer.pay,
      sourceCurrencyCode: offer.currency,
      walletAddress: ask.address,
      redirectUrl: BOUGHT_URL,
    },
  });
  const url = status === 200 && isRecord(data) ? safePage(data.widgetUrl) : null;
  if (!url) throw status === 200 ? new QuoteError('busy') : readTrouble(status, data);
  return url;
}

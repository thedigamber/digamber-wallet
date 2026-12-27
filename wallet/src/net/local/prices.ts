import { TtlCache, getJson } from '../out';
import { failure, json } from '../api';
import { lastFiat } from '../memo';

const LLAMA = 'https://coins.llama.fi';
const BINANCE_HOSTS = ['https://api.binance.com', 'https://data-api.binance.vision'];
const FX = 'https://open.er-api.com/v6/latest/USD';
const ID = /^(coingecko:[a-z0-9-]{1,80}|[a-z0-9_-]{2,32}:[A-Za-z0-9][A-Za-z0-9_:.-]{2,159})$/;
const MAX_IDS = 300;
const CHUNK = 40;
const FIATS = ['INR', 'EUR', 'GBP', 'AED', 'SGD', 'JPY', 'PKR', 'BDT', 'NPR'];
const SYMBOLS: Record<string, string> = {
  BTC: 'coingecko:bitcoin',
  ETH: 'coingecko:ethereum',
  BNB: 'coingecko:binancecoin',
  SOL: 'coingecko:solana',
  TRX: 'coingecko:tron',
  LTC: 'coingecko:litecoin',
  DOGE: 'coingecko:dogecoin',
  POL: 'coingecko:polygon-ecosystem-token',
  AVAX: 'coingecko:avalanche-2',
  ARB: 'coingecko:arbitrum',
  OP: 'coingecko:optimism',
};
const RANGES: Record<string, { span: number; period: string; width: string; binance: string; ttl: number }> = {
  '1D': { span: 96, period: '15m', width: '8m', binance: '15m', ttl: 120000 },
  '1W': { span: 84, period: '2h', width: '1h', binance: '2h', ttl: 300000 },
  '1M': { span: 90, period: '8h', width: '4h', binance: '8h', ttl: 600000 },
  '1Y': { span: 122, period: '3d', width: '36h', binance: '3d', ttl: 3600000 },
};
const RANGE_MS: Record<string, number> = { '1D': 15 * 60 * 1000, '1W': 2 * 3600 * 1000, '1M': 8 * 3600 * 1000, '1Y': 3 * 86400 * 1000 };
const BINANCE: Record<string, string> = {
  'coingecko:bitcoin': 'BTCUSDT',
  'coingecko:ethereum': 'ETHUSDT',
  'coingecko:binancecoin': 'BNBUSDT',
  'coingecko:solana': 'SOLUSDT',
  'coingecko:tron': 'TRXUSDT',
  'coingecko:litecoin': 'LTCUSDT',
  'coingecko:dogecoin': 'DOGEUSDT',
  'coingecko:avalanche-2': 'AVAXUSDT',
  'coingecko:polygon-ecosystem-token': 'POLUSDT',
  'coingecko:ripple': 'XRPUSDT',
  'coingecko:cardano': 'ADAUSDT',
  'coingecko:sui': 'SUIUSDT',
  'coingecko:polkadot': 'DOTUSDT',
  'coingecko:stellar': 'XLMUSDT',
  'coingecko:near': 'NEARUSDT',
  'coingecko:cosmos': 'ATOMUSDT',
  'coingecko:aptos': 'APTUSDT',
  'coingecko:bitcoin-cash': 'BCHUSDT',
  'coingecko:zcash': 'ZECUSDT',
  'coingecko:dash': 'DASHUSDT',
  'coingecko:hedera-hashgraph': 'HBARUSDT',
  'coingecko:algorand': 'ALGOUSDT',
  'coingecko:vechain': 'VETUSDT',
  'coingecko:filecoin': 'FILUSDT',
  'coingecko:tezos': 'XTZUSDT',
  'coingecko:ethereum-classic': 'ETCUSDT',
  'coingecko:injective-protocol': 'INJUSDT',
  'coingecko:celestia': 'TIAUSDT',
  'coingecko:thorchain': 'RUNEUSDT',
  'coingecko:blockstack': 'STXUSDT',
  'coingecko:elrond-erd-2': 'EGLDUSDT',
  'coingecko:fetch-ai': 'FETUSDT',
  'coingecko:sei-network': 'SEIUSDT',
  'coingecko:kusama': 'KSMUSDT',
};

type Obj = Record<string, unknown>;
type Price = { usd: number; chg24: number | null };

const prices = new TtlCache<Price | null>(4000);
const charts = new TtlCache<Array<[number, number]>>(200);
const misc = new TtlCache<unknown>(20);

function pick(coins: unknown, id: string): unknown {
  if (!coins || typeof coins !== 'object') return undefined;
  const c = coins as Obj;
  if (c[id] !== undefined) return c[id];
  const lower = id.toLowerCase();
  for (const k of Object.keys(c)) if (k.toLowerCase() === lower) return c[k];
  return undefined;
}

async function fetchChunk(ids: string[]): Promise<Record<string, Price | null>> {
  const joined = ids.join(',');
  const [now, pct] = await Promise.all([
    getJson<Obj>(`${LLAMA}/prices/current/${joined}?searchWidth=4h`, { timeout: 10000 }),
    getJson<Obj>(`${LLAMA}/percentage/${joined}?period=24h`, { timeout: 10000 }).catch(() => ({ coins: {} }) as Obj),
  ]);
  const gone = ids.filter((id) => pick(now.coins, id) === undefined);
  const late = gone.length ? await getJson<Obj>(`${LLAMA}/prices/current/${gone.join(',')}?searchWidth=26h`, { timeout: 8000 }).catch(() => null) : null;
  const result: Record<string, Price | null> = {};
  for (const id of ids) {
    const p = (pick(now.coins, id) ?? pick(late?.coins, id)) as Obj | undefined;
    const price = p ? Number(p.price) : NaN;
    const confidence = p && p.confidence !== undefined ? Number(p.confidence) : 1;
    if (!Number.isFinite(price) || price <= 0 || confidence < 0.5) {
      result[id] = null;
      continue;
    }
    const c = Number(pick(pct.coins, id));
    result[id] = { usd: Number(price.toPrecision(12)), chg24: Number.isFinite(c) && Math.abs(c) < 100000 ? Number(c.toFixed(4)) : null };
  }
  return result;
}

async function tokenPrices(ids: string[]): Promise<Record<string, Price>> {
  const result: Record<string, Price> = {};
  const missing: string[] = [];
  for (const id of ids) {
    const hit = prices.get(id);
    if (hit === undefined) missing.push(id);
    else if (hit) result[id] = hit;
  }
  for (let i = 0; i < missing.length; i += CHUNK) {
    const chunk = missing.slice(i, i + CHUNK);
    try {
      const got = await fetchChunk(chunk);
      for (const id of chunk) {
        const v = got[id];
        prices.set(id, v || null, v ? 60000 : 600000);
        if (v) result[id] = v;
      }
    } catch {
      continue;
    }
  }
  return result;
}

async function fiatRates(): Promise<Record<string, number>> {
  const saved = lastFiat();
  if (saved && Object.keys(saved).length) return saved;
  try {
    return (await misc.wrap('fx', 3600000, async () => {
      const j = await getJson<Obj>(FX, { timeout: 10000 });
      const rates = (j.rates && typeof j.rates === 'object' ? j.rates : {}) as Obj;
      const result: Record<string, number> = {};
      for (const code of FIATS) {
        const v = Number(rates[code]);
        if (Number.isFinite(v) && v > 0) result[code] = v;
      }
      return result;
    })) as Record<string, number>;
  } catch {
    return {};
  }
}

export async function basePricesRoute(): Promise<Response> {
  const [coins, fiat] = await Promise.all([tokenPrices(Object.values(SYMBOLS)), fiatRates()]);
  const usd: Record<string, number> = {};
  for (const [sym, id] of Object.entries(SYMBOLS)) if (coins[id]) usd[sym] = coins[id].usd;
  return json({ usd, fiat });
}

export async function tokenPricesRoute(body: unknown): Promise<Response> {
  const raw = body && typeof body === 'object' && Array.isArray((body as Obj).ids) ? ((body as Obj).ids as unknown[]) : null;
  if (!raw || raw.length > MAX_IDS) return failure(400, 'Invalid request', 'VALIDATION_ERROR');
  const ids = [...new Set(raw.map(String))].filter((id) => ID.test(id));
  return json({ prices: await tokenPrices(ids) });
}

function clean(points: Array<[number, number]>): Array<[number, number]> {
  const seen = new Set<number>();
  return points
    .filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) && p[1] > 0)
    .sort((a, b) => a[0] - b[0])
    .filter((p) => (seen.has(p[0]) ? false : (seen.add(p[0]), true)))
    .slice(-200)
    .map((p) => [Math.round(p[0]), Number(p[1].toPrecision(10))] as [number, number]);
}

async function llamaChart(id: string, range: string): Promise<Array<[number, number]>> {
  const r = RANGES[range];
  const start = Math.floor((Date.now() - r.span * RANGE_MS[range]) / 1000);
  const j = await getJson<Obj>(`${LLAMA}/chart/${id}?start=${start}&span=${r.span}&period=${r.period}&searchWidth=${r.width}`, { timeout: 12000 });
  const c = pick(j.coins, id) as Obj | undefined;
  const rows = c && Array.isArray(c.prices) ? (c.prices as Obj[]) : [];
  return rows.map((p) => [Number(p.timestamp) * 1000, Number(p.price)]);
}

async function binanceChart(symbol: string, range: string): Promise<Array<[number, number]>> {
  const r = RANGES[range];
  let last: unknown = null;
  for (const host of BINANCE_HOSTS) {
    try {
      const j = await getJson<unknown[]>(`${host}/api/v3/klines?symbol=${symbol}&interval=${r.binance}&limit=${r.span}`, { timeout: 10000 });
      if (!Array.isArray(j)) throw new Error('bad klines');
      return j.map((k) => [Number((k as unknown[])[6]), Number((k as unknown[])[4])]);
    } catch (err) {
      last = err;
    }
  }
  throw last instanceof Error ? last : new Error('no host');
}

export async function chartRoute(query: URLSearchParams): Promise<Response> {
  const id = String(query.get('id') || '');
  const range = String(query.get('range') || '1D').toUpperCase();
  if (!ID.test(id) || !RANGES[range]) return failure(400, 'Invalid request', 'VALIDATION_ERROR');
  try {
    const points = await charts.wrap(`${id}|${range}`, RANGES[range].ttl, async () => {
      let found: Array<[number, number]> = [];
      try {
        found = clean(await llamaChart(id, range));
      } catch {
        found = [];
      }
      if (found.length < 8 && BINANCE[id]) found = await binanceChart(BINANCE[id], range).then(clean, () => found);
      if (!found.length) throw new Error('no data');
      return found;
    });
    return json({ points });
  } catch {
    return failure(502, 'The chart is not available right now.');
  }
}

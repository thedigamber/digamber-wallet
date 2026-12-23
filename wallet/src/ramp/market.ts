import { api } from '../app/api';
import { nativeCaps } from '../app/bridge';
import { assetKey, knownAsset, nativeOf, normAddress, type Asset } from '../chain/assets';
import { network } from '../chain/networks';
import { lastFiat } from '../net/memo';

export type Side = 'buy' | 'sell';
export type PageId = 'bitpay' | 'onramp' | 'alchemy' | 'changelly';
export type SellId = 'onramp' | 'moonpay' | 'ramp' | 'paybis' | 'alchemy';
export type Speed = 1 | 2 | 3;

export interface Way {
  label: string;
  code: string;
}

export interface SellOffer {
  id: SellId;
  methods: string[];
  speed: Speed;
}

export interface Market {
  code: string;
  currency: string;
  usd: boolean;
  ways: Way[];
  pages: Partial<Record<PageId, string[]>>;
  sell: SellOffer[];
  skip: Record<Side, string[]>;
  strict: boolean;
}

export interface Money {
  rate: number;
  min: number;
  max: number;
  chips: number[];
  start: number;
}

export interface BuyCoin {
  key: string;
  asset: Asset;
  live: string;
  stripe: boolean;
  codes: Record<PageId, string>;
}

export interface RampInfo {
  country: string | null;
  market: Market | null;
  money: Map<string, Money>;
  coins: BuyCoin[];
}

const PAGES: PageId[] = ['bitpay', 'onramp', 'alchemy', 'changelly'];
const SELLERS = new Set<string>(['onramp', 'moonpay', 'ramp', 'paybis', 'alchemy']);
const CODE = /^[A-Z]{2}$/;
const MONEY = /^[A-Z]{3}$/;
const WAY = /^[A-Z][A-Z0-9_]{1,40}$/;
const WAIT_MS = 3500;
const KEEP_MS = 10 * 60_000;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function words(v: unknown, limit: number): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 32).slice(0, limit) : [];
}

function readWays(v: unknown): Way[] {
  const out: Way[] = [];
  for (const row of Array.isArray(v) ? v : []) {
    if (!Array.isArray(row) || typeof row[0] !== 'string' || !row[0] || row[0].length > 32) continue;
    out.push({ label: row[0], code: typeof row[1] === 'string' && WAY.test(row[1]) ? row[1] : '' });
  }
  return out.slice(0, 24);
}

function readSell(v: unknown): SellOffer[] {
  const out: SellOffer[] = [];
  for (const row of Array.isArray(v) ? v : []) {
    if (!Array.isArray(row) || typeof row[0] !== 'string' || !SELLERS.has(row[0])) continue;
    const methods = words(row[1], 6);
    if (methods.length) out.push({ id: row[0] as SellId, methods, speed: row[2] === 1 || row[2] === 2 ? row[2] : 3 });
  }
  return out;
}

export function readMarket(code: string, row: unknown): Market | null {
  if (!CODE.test(code) || !isRecord(row) || typeof row.cur !== 'string' || !MONEY.test(row.cur)) return null;
  const given = isRecord(row.pages) ? row.pages : {};
  const pages: Market['pages'] = {};
  for (const id of PAGES) {
    const list = words(given[id], 12);
    if (list.length) pages[id] = list;
  }
  const skip = isRecord(row.skip) ? row.skip : {};
  const market: Market = {
    code,
    currency: row.cur,
    usd: row.usd === 1 && row.cur !== 'USD',
    ways: readWays(row.ways),
    pages,
    sell: readSell(row.sell),
    skip: { buy: words(skip.buy, 40), sell: words(skip.sell, 40) },
    strict: row.strict === true,
  };
  return market.ways.length || market.sell.length ? market : null;
}

function readMoney(v: unknown): Map<string, Money> {
  const out = new Map<string, Money>();
  for (const [code, row] of Object.entries(isRecord(v) ? v : {})) {
    if (!MONEY.test(code) || !Array.isArray(row)) continue;
    const [rate, min, max, chips, start] = row as unknown[];
    const list = Array.isArray(chips) ? chips.filter((n): n is number => typeof n === 'number' && n > 0).slice(0, 5) : [];
    if (typeof rate !== 'number' || !(rate > 0) || typeof min !== 'number' || typeof max !== 'number' || !list.length) continue;
    out.set(code, { rate, min, max, chips: list, start: typeof start === 'number' && start > 0 ? start : list[0] });
  }
  return out;
}

export function readCoins(raw: unknown): BuyCoin[] {
  const out: BuyCoin[] = [];
  for (const row of isRecord(raw) && Array.isArray(raw.coins) ? raw.coins : []) {
    if (!Array.isArray(row) || typeof row[0] !== 'string' || !network(row[0])) continue;
    const [net, address, symbol, name, decimals, logo, live, stripe, bitpay, changelly, onramp, alchemy] = row as unknown[];
    const text = (v: unknown) => (typeof v === 'string' ? v : '');
    let asset: Asset;
    if (address === null) asset = nativeOf(row[0]);
    else if (typeof address === 'string' && address) {
      const id = net as string;
      asset = knownAsset(`${id}:${normAddress(id, address)}`) ?? { net: id, address, symbol: text(symbol), name: text(name), decimals: Number(decimals), logo: logo === 1 };
      if (!asset.symbol || !Number.isInteger(asset.decimals)) continue;
    } else continue;
    out.push({ key: assetKey(asset), asset, live: text(live), stripe: stripe === 1, codes: { bitpay: text(bitpay), changelly: text(changelly), onramp: text(onramp), alchemy: text(alchemy) } });
  }
  return out;
}

interface Files {
  countries: Record<string, unknown>;
  money: Map<string, Money>;
  zones: Record<string, string[]>;
  coins: BuyCoin[];
}

let files: Promise<Files> | null = null;

async function readFile(path: string): Promise<unknown> {
  const r = await fetch(path, { credentials: 'omit' });
  if (!r.ok) throw new Error('missing');
  return r.json();
}

function loadFiles(): Promise<Files> {
  if (!files) {
    files = Promise.all([readFile('/ramp/markets.json'), readFile('/ramp/coins.json')])
      .then(([m, c]) => {
        if (!isRecord(m) || !isRecord(m.countries)) throw new Error('damaged');
        const zones: Record<string, string[]> = {};
        if (isRecord(m.zones)) for (const [code, list] of Object.entries(m.zones)) if (CODE.test(code) && Array.isArray(list)) zones[code] = list.map(String);
        return { countries: m.countries, money: readMoney(m.money), zones, coins: readCoins(c) };
      })
      .catch((e) => {
        files = null;
        throw e;
      });
  }
  return files;
}

function zoneCountry(zones: Record<string, string[]>): string | null {
  let zone = '';
  try {
    zone = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    zone = '';
  }
  if (!zone) return null;
  for (const [code, list] of Object.entries(zones)) if (list.includes(zone)) return code;
  return null;
}

function within<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve(null), ms);
    p.then(
      (v) => {
        window.clearTimeout(timer);
        resolve(v);
      },
      () => {
        window.clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

export function pickCountry(found: Array<string | null | undefined>, has: (code: string) => boolean): string | null {
  const list = found.filter((c): c is string => typeof c === 'string' && CODE.test(c));
  return list.find(has) ?? list[0] ?? null;
}

let kept: { at: number; info: RampInfo } | null = null;

export async function loadRamp(): Promise<RampInfo> {
  if (kept && Date.now() - kept.at < KEEP_MS) return kept.info;
  const [own, live, caps] = await Promise.all([loadFiles(), within(api.ramp(), WAIT_MS), nativeCaps()]);
  const fresh = live && isRecord(live.markets) && isRecord(live.markets.countries) && Object.keys(live.markets.countries).length ? live.markets : null;
  const countries = fresh ? (fresh.countries as Record<string, unknown>) : own.countries;
  const country = pickCountry([caps.country, live?.country, zoneCountry(own.zones)], (c) => readMarket(c, countries[c]) !== null);
  const money = fresh ? readMoney(fresh.money) : own.money;
  const info: RampInfo = { country, market: country ? readMarket(country, countries[country]) : null, money: money.size ? money : own.money, coins: own.coins };
  if (live) kept = { at: Date.now(), info };
  return info;
}

export function moneyFor(info: RampInfo, currency: string): Money {
  return info.money.get(currency) ?? info.money.get('USD') ?? { rate: 1, min: 20, max: 10_000, chips: [50, 100, 200, 500], start: 100 };
}

export function toUsd(amount: number, currency: string, money: Money): number {
  if (currency === 'USD') return amount;
  const rate = lastFiat()?.[currency] ?? money.rate;
  const usd = amount / rate;
  return usd >= 100 ? Math.round(usd) : Math.round(usd * 100) / 100;
}

const SHORT_NAMES: Record<string, string> = { HK: 'Hong Kong', MO: 'Macao' };
const WITH_THE = /^(United |Isle of |Dominican Rep|Central African|U\.S\. |British )|^(Netherlands|Caribbean Netherlands|Philippines|Bahamas|Gambia|Maldives|Comoros|Seychelles)$|Islands$/;
let names: Intl.DisplayNames | null | undefined;

export function countryName(code: string): string {
  if (SHORT_NAMES[code]) return SHORT_NAMES[code];
  if (names === undefined) {
    try {
      names = new Intl.DisplayNames(['en'], { type: 'region' });
    } catch {
      names = null;
    }
  }
  try {
    return names?.of(code) || code;
  } catch {
    return code;
  }
}

export function inText(name: string): string {
  return WITH_THE.test(name) ? `the ${name}` : name;
}

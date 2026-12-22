import { api } from '../app/api';
import { SERVICES, type ServiceId, type Side } from './links';

export type Speed = 1 | 2 | 3;

export interface Offer {
  id: ServiceId;
  methods: string[];
  speed: Speed;
}

export interface CountryOffers {
  currency?: string;
  buy: Offer[];
  sell: Offer[];
  blocked: Record<Side, string[]>;
  strict: boolean;
}

export type Directory = Map<string, CountryOffers>;

export interface RampInfo {
  directory: Directory;
  seen: string | null;
  guess: string | null;
}

const CODE = /^[A-Z]{2}$/;
const KNOWN = new Set(Object.keys(SERVICES));
const WAIT_MS = 3500;
const KEEP_MS = 10 * 60_000;

interface Bundle {
  directory: Directory;
  zones: Record<string, string[]>;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function readOffers(v: unknown): Offer[] {
  if (!Array.isArray(v)) return [];
  const out: Offer[] = [];
  for (const row of v) {
    if (!Array.isArray(row) || typeof row[0] !== 'string' || !KNOWN.has(row[0]) || !Array.isArray(row[1])) continue;
    const methods = row[1].filter((m): m is string => typeof m === 'string' && m.length > 0 && m.length <= 32).slice(0, 6);
    if (!methods.length) continue;
    out.push({ id: row[0] as ServiceId, methods, speed: row[2] === 1 || row[2] === 2 ? row[2] : 3 });
  }
  return out;
}

function readSymbols(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

export function readDirectory(raw: unknown): Directory {
  const out: Directory = new Map();
  const list = isRecord(raw) && isRecord(raw.countries) ? raw.countries : {};
  for (const [code, row] of Object.entries(list)) {
    if (!CODE.test(code) || !isRecord(row)) continue;
    const buy = readOffers(row.buy);
    const sell = readOffers(row.sell);
    if (!buy.length && !sell.length) continue;
    const skip = isRecord(row.skip) ? row.skip : {};
    out.set(code, {
      currency: typeof row.currency === 'string' && /^[A-Z]{3}$/.test(row.currency) ? row.currency : undefined,
      buy,
      sell,
      blocked: { buy: readSymbols(skip.buy), sell: readSymbols(skip.sell) },
      strict: row.strict === true,
    });
  }
  return out;
}

let bundle: Promise<Bundle> | null = null;

function loadBundle(): Promise<Bundle> {
  if (!bundle) {
    bundle = fetch('/ramp/services.json', { credentials: 'omit' })
      .then((r) => {
        if (!r.ok) throw new Error('missing');
        return r.json();
      })
      .then((raw: unknown) => {
        const zones: Record<string, string[]> = {};
        if (isRecord(raw) && isRecord(raw.zones)) {
          for (const [code, list] of Object.entries(raw.zones)) if (CODE.test(code)) zones[code] = readSymbols(list);
        }
        return { directory: readDirectory(raw), zones };
      })
      .catch((e) => {
        bundle = null;
        throw e;
      });
  }
  return bundle;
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

let kept: { at: number; info: RampInfo } | null = null;

export async function loadRamp(): Promise<RampInfo> {
  if (kept && Date.now() - kept.at < KEEP_MS) return kept.info;
  const [live, own] = await Promise.all([within(api.ramp(), WAIT_MS), loadBundle().catch(() => null)]);
  const fresh = live ? readDirectory(live.services) : null;
  const directory = fresh && fresh.size ? fresh : own?.directory;
  if (!directory || !directory.size) throw new Error('unavailable');
  const seen = live && typeof live.country === 'string' && CODE.test(live.country) ? live.country : null;
  const info: RampInfo = { directory, seen, guess: own ? zoneCountry(own.zones) : null };
  if (fresh && fresh.size) kept = { at: Date.now(), info };
  return info;
}

export function chooseCountry(info: RampInfo, saved: string | undefined): { code: string | null; from: 'saved' | 'seen' | 'guess' | null } {
  if (saved && CODE.test(saved)) return { code: saved, from: 'saved' };
  if (info.seen && info.directory.has(info.seen)) return { code: info.seen, from: 'seen' };
  if (info.guess && info.directory.has(info.guess)) return { code: info.guess, from: 'guess' };
  if (info.seen) return { code: info.seen, from: 'seen' };
  if (info.guess) return { code: info.guess, from: 'guess' };
  return { code: null, from: null };
}

const SHORT_NAMES: Record<string, string> = { HK: 'Hong Kong', MO: 'Macao' };
const WITH_THE = /^(United |Isle of |Dominican Rep|Central African|U\.S\. |British )|^(Netherlands|Caribbean Netherlands|Philippines|Bahamas|Gambia|Maldives|Comoros|Seychelles)$|Islands$/;

export function otherCountry(info: RampInfo, code: string | null, from: 'saved' | 'seen' | 'guess' | null): string | null {
  if (from !== 'seen' || !info.guess || info.guess === code || !info.directory.has(info.guess)) return null;
  return info.guess;
}

let names: Intl.DisplayNames | null | undefined;

export function inText(name: string): string {
  return WITH_THE.test(name) ? `the ${name}` : name;
}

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

import type { Offer, SwapAsk } from './types';
import { NoOffer } from './types';
import { KEYED, SERVICES } from './services';
import { plain, usdOf } from './units';
import { isClosed } from '../chain/ending';
import { mustNetwork } from '../chain/networks';

export interface Priced {
  offer: Offer;
  worth: number;
  usd: number | null;
  cost: number;
}

export interface Board {
  list: Priced[];
  asked: number;
  waiting: number;
  small: boolean;
  least: string | null;
  large: boolean;
  best: string | null;
  fastest: string | null;
  fair: number | null;
  paused: boolean;
}

export const EMPTY_BOARD: Board = { list: [], asked: 0, waiting: 0, small: false, least: null, large: false, best: null, fastest: null, fair: null, paused: false };

const EVERY: Record<string, number> = { lifi: 60, symbiosis: 45, exolix: 60, changenow: 60, stealthex: 60, intents: 30, thor: 30, maya: 40, flip: 30, skip: 40, jupiter: 20 };
const USUAL_GAP = 20;
const ONE_ASK_MS = 25_000;
const KEEP_MS = 100_000;
const WATCH_MS = 6 * 60_000;

export function fitting(ask: Pick<SwapAsk, 'from' | 'to'>, on: readonly string[]) {
  if (isClosed(ask.from.net) || isClosed(ask.to.net)) return [];
  return SERVICES.filter((s) => (!KEYED.has(s.id) || on.includes(s.id)) && s.fits(ask));
}

interface Seat {
  offers: Offer[];
  at: number;
  busy: boolean;
  answered: boolean;
  trouble: NoOffer | null;
}

function middle(values: number[]): number {
  const v = [...values].sort((a, b) => a - b);
  return v[Math.floor(v.length / 2)];
}

export function rank(offers: Offer[], ask: Pick<SwapAsk, 'from' | 'to' | 'amount' | 'fromUsd' | 'toUsd' | 'nativeUsd'>): Priced[] {
  const native = mustNetwork(ask.from.net).decimals;
  const units = (raw: bigint) => Number(plain(raw, ask.to.decimals));
  const paid = usdOf(ask.amount, ask.from.decimals, ask.fromUsd);
  const fair = paid !== null && ask.toUsd ? paid / ask.toUsd : null;
  const all = offers.filter((o) => o.out > 0n);
  const tops = new Map<string, number>();
  all.forEach((o) => tops.set(o.service, Math.max(tops.get(o.service) ?? 0, units(o.out))));
  const mid = tops.size >= 3 ? middle([...tops.values()]) : null;
  const sane = all.filter((o) => {
    const got = units(o.out);
    if (mid !== null && got > mid * 1.06 && (fair === null || got > fair * 1.05)) return false;
    return !(mid === null && fair !== null && got > fair * (tops.size === 1 && o.min > 0n ? 2.5 : 1.25));
  });
  const best = new Map<string, Priced>();
  for (const offer of sane) {
    const usd = usdOf(offer.out, ask.to.decimals, ask.toUsd);
    const cost = (offer.gasUsd ?? 0) + (usdOf(offer.toll, native, ask.nativeUsd) ?? 0);
    const p: Priced = { offer, usd, cost, worth: usd !== null ? usd - cost : units(offer.out) };
    const have = best.get(offer.name);
    if (!have || p.worth > have.worth) best.set(offer.name, p);
  }
  return [...best.values()].sort((a, b) => b.worth - a.worth);
}

export interface QuoteWatch {
  stop: () => void;
  again: () => void;
}

export function watchQuotes(make: (signal: AbortSignal) => SwapAsk, on: readonly string[], push: (b: Board) => void): QuoteWatch {
  const life = new AbortController();
  const first = make(life.signal);
  const services = fitting(first, on);
  const seats = new Map<string, Seat>(services.map((s) => [s.id, { offers: [], at: 0, busy: false, answered: false, trouble: null }]));
  const timers = new Set<number>();
  let until = Date.now() + WATCH_MS;
  let frame = 0;

  const show = () => {
    if (life.signal.aborted) return;
    const now = Date.now();
    const offers: Offer[] = [];
    let waiting = 0;
    let small = false;
    let large = false;
    let least: string | null = null;
    seats.forEach((s) => {
      if (!s.answered) waiting += 1;
      if (now - s.at < KEEP_MS) offers.push(...s.offers);
      if (s.trouble?.code === 'small') {
        small = true;
        if (s.trouble.least && (least === null || Number(s.trouble.least) < Number(least))) least = s.trouble.least;
      }
      if (s.trouble?.code === 'large') large = true;
    });
    const ask = make(life.signal);
    const list = rank(offers, ask);
    const quick = [...list].filter((p) => p.offer.seconds !== null).sort((a, b) => (a.offer.seconds as number) - (b.offer.seconds as number) || b.worth - a.worth)[0];
    const paid = usdOf(ask.amount, ask.from.decimals, ask.fromUsd);
    push({ list, asked: seats.size, waiting, small, least, large, best: list[0]?.offer.id ?? null, fastest: list.length > 1 && quick ? quick.offer.id : null, fair: paid !== null && ask.toUsd ? paid / ask.toUsd : null, paused: now > until });
  };

  const soonShow = () => {
    if (frame) return;
    frame = window.setTimeout(() => {
      frame = 0;
      show();
    }, 60);
  };

  const later = (fn: () => void, ms: number) => {
    const t = window.setTimeout(() => {
      timers.delete(t);
      fn();
    }, ms);
    timers.add(t);
  };

  const run = async (id: string) => {
    const seat = seats.get(id);
    const service = services.find((s) => s.id === id);
    if (!seat || !service || seat.busy || life.signal.aborted) return;
    seat.busy = true;
    const own = new AbortController();
    const cut = () => own.abort();
    life.signal.addEventListener('abort', cut, { once: true });
    const limit = window.setTimeout(cut, ONE_ASK_MS);
    try {
      const offers = await Promise.race([
        service.offers(make(own.signal)),
        new Promise<never>((_, no) => own.signal.addEventListener('abort', () => no(new Error('timeout')), { once: true })),
      ]);
      seat.offers = offers;
      seat.at = Date.now();
      seat.trouble = null;
    } catch (e) {
      if (e instanceof NoOffer) {
        seat.offers = [];
        seat.trouble = e;
      }
    } finally {
      window.clearTimeout(limit);
      life.signal.removeEventListener('abort', cut);
      seat.busy = false;
      seat.answered = true;
    }
    if (life.signal.aborted) return;
    soonShow();
    const gap = (EVERY[id] ?? USUAL_GAP) * 1000;
    const next = () => {
      if (life.signal.aborted) return;
      if (Date.now() > until) {
        soonShow();
        return;
      }
      if (document.visibilityState !== 'visible') {
        later(next, 3000);
        return;
      }
      run(id).catch(() => undefined);
    };
    later(next, seat.offers.length ? gap : gap * 2);
  };

  const all = () => services.forEach((s) => run(s.id).catch(() => undefined));
  all();
  show();

  return {
    stop: () => {
      life.abort();
      timers.forEach((t) => window.clearTimeout(t));
      timers.clear();
      if (frame) window.clearTimeout(frame);
    },
    again: () => {
      until = Date.now() + WATCH_MS;
      timers.forEach((t) => window.clearTimeout(t));
      timers.clear();
      all();
      soonShow();
    },
  };
}

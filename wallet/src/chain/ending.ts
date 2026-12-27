import table from './ending.json';

export type EndState = 'closed' | 'closing' | 'stopped' | 'care';

export interface Ending {
  state: EndState;
  text?: string;
  by?: string;
  ends?: string;
  after?: string;
  link?: string;
  since?: string;
}

type Row = Ending | { state: 'open' };

const STATES: ReadonlySet<string> = new Set(['closed', 'closing', 'stopped', 'care', 'open']);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const OWN = table as Record<string, Row>;
let live: Record<string, Row> = {};

function words(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim().slice(0, 400) : undefined;
}

function tidy(v: unknown): Row | null {
  const e = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  if (typeof e.state !== 'string' || !STATES.has(e.state)) return null;
  if (e.state === 'open') return { state: 'open' };
  const text = words(e.text);
  const since = typeof e.since === 'string' && Number.isFinite(Date.parse(e.since)) ? e.since : undefined;
  if (!text && !(e.state === 'stopped' && since)) return null;
  const day = (x: unknown) => (typeof x === 'string' && DAY.test(x) ? x : undefined);
  const link = typeof e.link === 'string' && /^https:\/\/[a-z0-9.-]+(\/[\w./-]*)?$/i.test(e.link) ? e.link : undefined;
  return { state: e.state as EndState, text, by: day(e.by), ends: day(e.ends), after: words(e.after), link, since };
}

export function applyEndings(list: unknown): void {
  const next: Record<string, Row> = {};
  if (list && typeof list === 'object') {
    for (const [id, v] of Object.entries(list as Record<string, unknown>).slice(0, 400)) {
      const row = tidy(v);
      if (row) next[id] = row;
    }
  }
  live = next;
}

export function endingOf(net: string, now = Date.now()): Ending | null {
  const e = live[net] ?? OWN[net];
  if (!e || e.state === 'open') return null;
  if (e.state === 'closing' && e.ends && now >= Date.parse(`${e.ends}T23:59:59Z`)) return { ...e, state: 'closed', text: e.after ?? e.text };
  return e;
}

export function isClosed(net: string): boolean {
  return endingOf(net)?.state === 'closed';
}

export function mayGrow(net: string): boolean {
  const e = endingOf(net);
  return !e || e.state === 'care';
}

export function endingNets(states: EndState[]): string[] {
  return [...new Set([...Object.keys(OWN), ...Object.keys(live)])].filter((id) => {
    const e = endingOf(id);
    return e !== null && states.includes(e.state);
  });
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function dayText(day: string): string {
  const [y, m, d] = day.slice(0, 10).split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

export function endingTitle(name: string, e: Ending): string {
  if (e.state === 'closed') return `${name} has closed`;
  if (e.state === 'stopped') return `${name} has stopped for now`;
  if (e.state === 'care') return `${name} is in maintenance only`;
  return `${name} is shutting down`;
}

export function endingText(name: string, e: Ending): string {
  if (e.text) return e.text;
  return `${name} has made no new block since ${dayText(new Date(e.since ?? 0).toISOString())}. Payments there wait until it starts again.`;
}

export function endingLabel(e: Ending): string {
  if (e.state === 'closed') return 'Closed';
  if (e.state === 'stopped') return 'Stopped';
  if (e.state === 'care') return 'Maintenance';
  return 'Closing';
}

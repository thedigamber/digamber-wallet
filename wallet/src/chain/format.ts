import { formatUnits, parseUnits } from 'ethers';

export function toDecimal(raw: bigint, decimals: number): string {
  return formatUnits(raw, decimals);
}

export function trimDecimal(text: string, maxFraction: number): string {
  const [whole, frac = ''] = text.split('.');
  const cut = frac.slice(0, maxFraction).replace(/0+$/, '');
  return cut ? `${whole}.${cut}` : whole;
}

function groupWhole(whole: string): string {
  const neg = whole.startsWith('-');
  const digits = neg ? whole.slice(1) : whole;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return neg ? `-${grouped}` : grouped;
}

export function formatAmount(raw: bigint, decimals: number, opts: { stable?: boolean; max?: number } = {}): string {
  const text = formatUnits(raw, decimals);
  const value = Number(text);
  let places = opts.max ?? (opts.stable ? 2 : value >= 1000 ? 2 : value >= 1 ? 4 : 6);
  if (!opts.stable && opts.max === undefined && value > 0 && value < 0.000001) places = 8;
  const [whole, frac = ''] = text.split('.');
  let cut = frac.slice(0, places);
  if (opts.stable) cut = cut.padEnd(2, '0');
  else cut = cut.replace(/0+$/, '');
  if (raw > 0n && whole === '0' && /^0*$/.test(cut)) return `< 0.${'0'.repeat(Math.max(0, places - 1))}1`;
  return cut ? `${groupWhole(whole)}.${cut}` : groupWhole(whole);
}

export function parseAmount(text: string, decimals: number): bigint | null {
  const clean = String(text || '').trim().replace(/,/g, '');
  if (!/^\d*\.?\d*$/.test(clean) || clean === '' || clean === '.') return null;
  const [, frac = ''] = clean.split('.');
  if (frac.length > decimals) return null;
  try {
    return parseUnits(clean.startsWith('.') ? `0${clean}` : clean, decimals);
  } catch {
    return null;
  }
}

export function toNumber(raw: bigint, decimals: number): number {
  return Number(formatUnits(raw, decimals));
}

const fiatFormatters = new Map<string, Intl.NumberFormat>();

export function formatFiat(value: number, currency: string): string {
  let f = fiatFormatters.get(currency);
  if (!f) {
    try {
      f = new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 });
    } catch {
      f = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    fiatFormatters.set(currency, f);
  }
  if (!Number.isFinite(value)) return f.format(0);
  if (value > 0 && value < 0.01) return `< ${f.format(0.01)}`;
  return f.format(value);
}

export function shortAddress(address: string, head = 6, tail = 4): string {
  if (!address || address.length <= head + tail + 1) return address;
  return `${address.slice(0, head)}…${address.slice(-tail)}`;
}

export function formatPrice(value: number, currency: string): string {
  if (!Number.isFinite(value) || value <= 0) return formatFiat(0, currency);
  if (value >= 1) return formatFiat(value, currency);
  const digits = Math.min(10, Math.max(4, 2 - Math.floor(Math.log10(value)) + 2));
  try {
    return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency, minimumFractionDigits: 2, maximumSignificantDigits: 4, maximumFractionDigits: digits } as Intl.NumberFormatOptions).format(value);
  } catch {
    return formatFiat(value, currency);
  }
}

export function formatPct(p: number): string {
  if (!Number.isFinite(p)) return '0.00%';
  const v = Math.abs(p) < 0.005 ? 0 : p;
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(2)}%`;
}

export function compactAmount(raw: bigint, decimals: number): string {
  const v = toNumber(raw, decimals);
  if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  return formatAmount(raw, decimals);
}

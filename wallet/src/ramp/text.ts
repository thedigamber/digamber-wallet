const cashFormats = new Map<string, Intl.NumberFormat>();

function cashFormat(currency: string, whole: boolean): Intl.NumberFormat {
  const key = `${currency}:${whole}`;
  let f = cashFormats.get(key);
  if (!f) {
    const locale = currency === 'INR' ? 'en-IN' : 'en-US';
    try {
      f = new Intl.NumberFormat(locale, { style: 'currency', currency, currencyDisplay: 'narrowSymbol', minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 });
    } catch {
      f = new Intl.NumberFormat('en-US', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 });
    }
    cashFormats.set(key, f);
  }
  return f;
}

export function cash(value: number, currency: string): string {
  const cents = Math.round(value * 100);
  return cashFormat(currency, cents % 100 === 0 || Math.abs(value) >= 10_000).format(value);
}

export function cashSign(currency: string): { text: string; before: boolean } {
  const parts = cashFormat(currency, true).formatToParts(1);
  const at = parts.findIndex((p) => p.type === 'currency');
  if (at < 0) return { text: currency, before: true };
  return { text: parts[at].value, before: at < parts.findIndex((p) => p.type === 'integer') };
}

export function coinsText(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0';
  const digits = value >= 1 ? 2 : Math.min(8, 3 - Math.floor(Math.log10(value)));
  return new Intl.NumberFormat('en-US', { minimumFractionDigits: value >= 1 ? 2 : 0, maximumFractionDigits: digits }).format(value);
}

export function groupDigits(text: string, currency: string): string {
  const [whole, frac] = text.split('.');
  const grouped = whole === '' ? '' : currency === 'INR' ? whole.replace(/\B(?=(\d\d)*(\d{3})$)/g, ',') : whole.replace(/\B(?=(\d{3})+$)/g, ',');
  return frac === undefined ? grouped : `${grouped || '0'}.${frac}`;
}

export function cleanDigits(text: string): string {
  const only = text.replace(/[^\d.]/g, '');
  const dot = only.indexOf('.');
  const whole = (dot < 0 ? only : only.slice(0, dot)).replace(/^0+(?=\d)/, '').slice(0, 10);
  if (dot < 0) return whole;
  return `${whole || '0'}.${only.slice(dot + 1).replace(/\./g, '').slice(0, 2)}`;
}

export function listed(items: string[], word: string): string {
  if (items.length < 2) return items.join('');
  return `${items.slice(0, -1).join(', ')} ${word} ${items[items.length - 1]}`;
}

const PLAIN = new Set(['Card', 'Bank transfer', 'Instant bank transfer', 'Mobile money', 'E-wallet', 'Wire', 'QR code']);

export function inSentence(method: string): string {
  if (method === 'Visa card') return 'Visa card';
  return PLAIN.has(method) ? method.charAt(0).toLowerCase() + method.slice(1) : method;
}

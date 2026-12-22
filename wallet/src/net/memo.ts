const FIAT_KEY = 'dv.fiat';
const FIAT_MAX_AGE = 30 * 86400 * 1000;
const CODES = /^[A-Z]{3}$/;

function clean(raw: unknown): Record<string, number> {
  const result: Record<string, number> = {};
  if (!raw || typeof raw !== 'object') return result;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const n = Number(v);
    if (CODES.test(k) && Number.isFinite(n) && n > 0) result[k] = n;
  }
  return result;
}

export function rememberFiat(fiat: unknown): void {
  const f = clean(fiat);
  if (!Object.keys(f).length) return;
  try {
    localStorage.setItem(FIAT_KEY, JSON.stringify({ at: Date.now(), f }));
  } catch {
    return;
  }
}

export function lastFiat(): Record<string, number> | null {
  try {
    const j = JSON.parse(localStorage.getItem(FIAT_KEY) || 'null') as { at?: unknown; f?: unknown } | null;
    if (!j || typeof j.at !== 'number' || Date.now() - j.at > FIAT_MAX_AGE) return null;
    const f = clean(j.f);
    return Object.keys(f).length ? f : null;
  } catch {
    return null;
  }
}

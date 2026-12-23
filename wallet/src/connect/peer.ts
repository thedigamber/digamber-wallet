export type Trust = 'match' | 'unknown' | 'mismatch' | 'scam';

export interface Peer {
  name: string;
  host: string;
  icon: string | null;
  back: string | null;
}

export interface Origin {
  trust: Trust;
  host: string | null;
}

interface Meta {
  name?: unknown;
  url?: unknown;
  icons?: unknown;
  redirect?: { native?: unknown; universal?: unknown } | null;
}

interface VerifyContext {
  verified?: { origin?: unknown; validation?: unknown; isScam?: unknown };
}

const HIDDEN = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{So}<>]/gu;

export function plainText(text: unknown, max: number): string {
  const t = typeof text === 'string' ? text : '';
  return t.replace(HIDDEN, '').replace(/\s+/g, ' ').trim().slice(0, max).trim();
}

export function hostOf(url: unknown): string | null {
  if (typeof url !== 'string' || !url) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `https://${url}`);
    return u.host.replace(/^www\./, '') || null;
  } catch {
    return null;
  }
}

function iconOf(icons: unknown): string | null {
  if (!Array.isArray(icons)) return null;
  for (const i of icons) {
    if (typeof i !== 'string' || i.length > 600) continue;
    try {
      if (new URL(i).protocol === 'https:') return i;
    } catch {
      continue;
    }
  }
  return null;
}

const OPEN_SCHEME = /^[a-z][a-z0-9+.-]{1,60}:\/\//i;
const CLOSED_SCHEMES = /^(javascript|data|blob|file|content|about|intent|vbscript|http|wc|digamberwallet|in\.digamber\.vault):/i;

function backOf(redirect: Meta['redirect']): string | null {
  for (const v of [redirect?.native, redirect?.universal]) {
    if (typeof v === 'string' && v.length <= 300 && OPEN_SCHEME.test(v) && !CLOSED_SCHEMES.test(v)) return v;
  }
  return null;
}

export function readPeer(meta: unknown): Peer {
  const m = (meta && typeof meta === 'object' ? meta : {}) as Meta;
  const host = hostOf(m.url) ?? '';
  return { name: plainText(m.name, 40) || host || 'Unknown app', host, icon: iconOf(m.icons), back: backOf(m.redirect) };
}

export function readOrigin(context: unknown): Origin {
  const v = (context as VerifyContext | null)?.verified;
  if (!v) return { trust: 'unknown', host: null };
  const host = hostOf(v.origin);
  if (v.isScam === true) return { trust: 'scam', host };
  if (v.validation === 'VALID') return { trust: 'match', host };
  if (v.validation === 'INVALID') return { trust: 'mismatch', host };
  return { trust: 'unknown', host };
}

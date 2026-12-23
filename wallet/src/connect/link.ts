import { SELF } from './config';

export interface AppLink {
  uri: string | null;
  topic: string | null;
  requestId: string | null;
}

export type UriProblem = 'old' | 'expired' | 'broken';

const HEX64 = /^[0-9a-f]{64}$/i;
const OWN_HOST = new URL(SELF.url).host;
const LINK_SCHEMES = ['wc:', 'digamberwallet:', 'in.digamber.vault:'];

function paramAfter(query: string, name: string): string | null {
  const at = query.search(new RegExp(`(^|[?&])${name}=`));
  if (at < 0) return null;
  const start = query.indexOf('=', at) + 1;
  const rest = query.slice(start);
  if (/^wc:/i.test(rest)) return rest;
  const end = rest.indexOf('&');
  try {
    return decodeURIComponent(end < 0 ? rest : rest.slice(0, end));
  } catch {
    return null;
  }
}

export function pairingUri(text: string): string | null {
  let t = String(text || '').trim();
  for (let i = 0; i < 3 && !/^wc:/i.test(t); i += 1) {
    const q = t.indexOf('?');
    if (!/^[a-z][a-z0-9+.-]*:/i.test(t) || q < 0) return null;
    const inner = paramAfter(t.slice(q + 1).split('#')[0], 'uri');
    if (!inner) return null;
    t = inner.trim();
    if (/^wc%3a/i.test(t)) {
      try {
        t = decodeURIComponent(t);
      } catch {
        return null;
      }
    }
  }
  if (/^wc:[^?]*%/i.test(t)) {
    try {
      t = decodeURIComponent(t);
    } catch {
      return null;
    }
  }
  t = t.replace(/^wc:\/*/i, 'wc:');
  return /^wc:/.test(t) ? t : null;
}

export function uriProblem(uri: string, now = Date.now()): UriProblem | null {
  const m = /^wc:([^@?]+)@(\d+)\?(.*)$/.exec(uri);
  if (!m) return 'broken';
  if (m[2] === '1') return 'old';
  if (m[2] !== '2' || !HEX64.test(m[1])) return 'broken';
  const q = new URLSearchParams(m[3]);
  if (!HEX64.test(q.get('symKey') || '') || q.get('relay-protocol') !== 'irn') return 'broken';
  const expiry = Number(q.get('expiryTimestamp'));
  if (Number.isFinite(expiry) && expiry > 0 && expiry * 1000 < now) return 'expired';
  return null;
}

export function uriTopic(uri: string): string {
  return uri.slice(3, uri.indexOf('@'));
}

export function readAppLink(text: string): AppLink | null {
  const uri = pairingUri(text);
  if (uri) return { uri, topic: null, requestId: null };
  let url: URL;
  try {
    url = new URL(String(text || '').trim());
  } catch {
    return null;
  }
  const own = (url.protocol === 'https:' && url.host === OWN_HOST && /^\/wc\/?$/.test(url.pathname)) || (LINK_SCHEMES.includes(url.protocol) && /^(\/\/)?\/?wc\/?$/.test(`${url.host ? `//${url.host}` : ''}${url.pathname}`));
  if (!own) return null;
  const topic = url.searchParams.get('sessionTopic');
  const requestId = url.searchParams.get('requestId');
  return {
    uri: null,
    topic: topic && HEX64.test(topic) ? topic : null,
    requestId: requestId && /^\d{1,24}$/.test(requestId) ? requestId : null,
  };
}

type Listener = () => void;

let waiting: AppLink | null = null;
const listeners = new Set<Listener>();

export function peekLink(): AppLink | null {
  return waiting;
}

export function takeLink(): AppLink | null {
  const link = waiting;
  waiting = null;
  if (link) listeners.forEach((fn) => fn());
  return link;
}

export function offerLink(text: string): boolean {
  const link = readAppLink(text);
  if (!link) return false;
  waiting = link;
  listeners.forEach((fn) => fn());
  return true;
}

export function onLink(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function captureLink(): void {
  if (!/^\/wc\/?$/.test(window.location.pathname)) return;
  offerLink(window.location.href);
  window.history.replaceState(window.history.state, '', '/');
}

const LIMIT_CODES = new Set([-32005, -32029, -32097, -16401, -16412, 429]);
const LIMIT_TEXT = /too many requests|rate.?limit|requests? limit|limit (of requests )?(has been )?(exceeded|reached)|quota|compute units|capacity|throttl|api.?key|unauthori[sz]ed|must authenticate|forbidden|free ?tier|paid (tier|plan)|upgrade your plan|suitable provider|temporar(y|ily) (internal error|unavailable)|no available (node|upstream)|no healthy|service unavailable|bad gateway/i;
const OWN_TEXT = /revert|insufficient funds|execution|vm exception|out of gas|intrinsic gas|nonce|underpriced|allowance|block gas limit|gas limit/i;

export function hostLimited(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { code?: unknown; message?: unknown };
  const text = String(e.message || '');
  if (Number(e.code) === 3 || OWN_TEXT.test(text)) return false;
  return LIMIT_CODES.has(Number(e.code)) || LIMIT_TEXT.test(text);
}

export function anyLimited(data: unknown): boolean {
  return (Array.isArray(data) ? data : [data]).some((x) => Boolean(x) && typeof x === 'object' && hostLimited((x as { error?: unknown }).error));
}

const MOST = 500;

export class Resting {
  private until = new Map<string, number>();

  rest(url: string, ms: number): void {
    const now = Date.now();
    if (this.until.size >= MOST) for (const [k, at] of this.until) if (at <= now || this.until.size >= MOST) this.until.delete(k);
    this.until.set(url, now + ms);
  }

  wake(url: string): void {
    this.until.delete(url);
  }

  tired(url: string): boolean {
    return (this.until.get(url) ?? 0) > Date.now();
  }

  order(urls: string[]): string[] {
    if (urls.length < 2 || !this.until.size) return urls;
    const now = Date.now();
    const tired = urls.filter((u) => (this.until.get(u) ?? 0) > now);
    return tired.length ? [...urls.filter((u) => !tired.includes(u)), ...tired] : urls;
  }
}

export const SLOW_MS = 300_000;

export function inTurn<I, T>(list: I[], attempt: (item: I) => Promise<T | null>, patience: number): Promise<{ value: T | null; slow: I[] }> {
  return new Promise((done) => {
    const open = new Set<I>();
    let next = 0;
    let over = false;
    let timer = 0;
    const finish = (value: T | null) => {
      over = true;
      window.clearTimeout(timer);
      done({ value, slow: [...open] });
    };
    const start = () => {
      window.clearTimeout(timer);
      if (over) return;
      if (next >= list.length) {
        if (!open.size) finish(null);
        return;
      }
      const item = list[next];
      next += 1;
      open.add(item);
      if (patience && next < list.length) timer = window.setTimeout(start, patience);
      attempt(item)
        .catch(() => null)
        .then((value) => {
          if (over) return;
          open.delete(item);
          if (value) finish(value);
          else start();
        });
    };
    start();
  });
}

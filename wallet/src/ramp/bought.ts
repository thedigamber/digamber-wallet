import { SELF } from '../connect/config';

const CHANNEL = 'dw-bought';
const BAD = /fail|cancel|reject|declin|refus|expired|error/i;
const ABOUT = /status|state|result/i;

export function paidWell(url: string): boolean {
  let query: URLSearchParams;
  try {
    query = new URL(url, SELF.url).searchParams;
  } catch {
    return true;
  }
  return ![...query].some(([key, value]) => ABOUT.test(key) && BAD.test(value));
}

export function isBoughtPath(path: string): boolean {
  return /^\/bought\/?$/.test(path);
}

export function tellBought(well: boolean): void {
  try {
    const channel = new BroadcastChannel(CHANNEL);
    channel.postMessage({ well });
    channel.close();
  } catch {
    return;
  }
}

export function onBought(fn: (well: boolean) => void): () => void {
  let channel: BroadcastChannel;
  try {
    channel = new BroadcastChannel(CHANNEL);
  } catch {
    return () => undefined;
  }
  channel.onmessage = (e: MessageEvent) => fn((e.data as { well?: unknown } | null)?.well !== false);
  return () => channel.close();
}

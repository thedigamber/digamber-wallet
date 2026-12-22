import { nativeHttp, nativeNetKnown } from '../app/bridge';

const SOURCE = 'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains';
const PNG_B64 = 'iVBORw0KGgo';
const MAX_B64 = 280 * 1024;
const PATH = /^\/api\/logo\/([a-z]{2,20})\/([A-Za-z0-9]{20,64})$/;
const found = new Map<string, Promise<string | null>>();

export function rescuableLogo(src: string): { tw: string; address: string } | null {
  if (nativeNetKnown() !== true) return null;
  const m = PATH.exec(src);
  return m ? { tw: m[1], address: m[2] } : null;
}

export function rescueLogo(tw: string, address: string): Promise<string | null> {
  const key = `${tw}/${address}`;
  let p = found.get(key);
  if (!p) {
    p = nativeHttp({ url: `${SOURCE}/${tw}/assets/${address}/logo.png`, method: 'GET', headers: { Accept: 'image/png' }, timeout: 10000, binary: true })
      .then((r) => (r.status === 200 && r.body.startsWith(PNG_B64) && r.body.length <= MAX_B64 && /^[A-Za-z0-9+/]+=*$/.test(r.body) ? `data:image/png;base64,${r.body}` : null))
      .catch(() => null);
    found.set(key, p);
  }
  return p;
}

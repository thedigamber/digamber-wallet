import { nativeCapsNow, nativePay } from '../app/bridge';
import { paidWell } from './bought';
import type { Fill } from './pages';
import { BOUGHT_URL } from './quotes';

export type PayEnd = 'done' | 'refused' | 'closed' | 'failed';

export function paysInside(): boolean {
  return nativeCapsNow()?.pay === true;
}

export async function payInside(req: { url: string; name: string; address: string; fill: Fill | null }): Promise<PayEnd> {
  const end = await nativePay({ ...req, done: BOUGHT_URL });
  if (!end.opened) return 'failed';
  if (end.back === null) return 'closed';
  return paidWell(end.back) ? 'done' : 'refused';
}

export function openBeside(url: string): boolean {
  if (ownApp() || !window.matchMedia('(min-width: 900px) and (pointer: fine)').matches) return false;
  const width = 480;
  const height = Math.min(820, Math.max(560, window.screen.availHeight - 90));
  const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - width) / 2));
  const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - height) / 2));
  window.open(url, 'digamber-pay', `popup=yes,noopener,noreferrer,width=${width},height=${height},left=${left},top=${top}`);
  return true;
}

export type Device = 'android' | 'windows' | 'apple' | 'other';

export function deviceKind(ua = navigator.userAgent): Device {
  if (/Android/i.test(ua)) return 'android';
  if (/iPhone|iPad|iPod|Macintosh/i.test(ua)) return 'apple';
  if (/Windows NT/i.test(ua)) return 'windows';
  return 'other';
}

export function ownApp(): boolean {
  return /DigamberVault(App|Windows)\//.test(navigator.userAgent);
}

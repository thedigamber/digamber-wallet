import { nativeCapsNow, nativeLeave } from './bridge';

export function canLeave(back: string | null): boolean {
  return Boolean(back) || nativeCapsNow()?.leave === true;
}

export function leaveToApp(back: string | null): void {
  const opens = back !== null && (/^https:/i.test(back) || !/DigamberVaultWindows\//.test(navigator.userAgent));
  if (opens) window.location.href = back;
  else nativeLeave().catch(() => false);
}

export type Start = 'to-vault' | 'swap';

let wanted: Start | null = null;

export function captureStart(): void {
  const q = new URLSearchParams(window.location.search);
  const open = q.get('open');
  if (open !== 'to-vault' && open !== 'swap') return;
  wanted = open;
  q.delete('open');
  const rest = q.toString();
  window.history.replaceState(window.history.state, '', `${window.location.pathname}${rest ? `?${rest}` : ''}${window.location.hash}`);
}

export function takeStart(): Start | null {
  const s = wanted;
  wanted = null;
  return s;
}

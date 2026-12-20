import { idbGet, idbSet } from '../core/idb';
import { Token, tokenKey } from '../chain/chains';

export type ActivityKind = 'sent' | 'received' | 'toVault' | 'fromVault';
export type ActivityStatus = 'pending' | 'done' | 'failed';

export interface ActivityItem {
  id: string;
  kind: ActivityKind;
  chainId: number;
  token: string;
  symbol: string;
  decimals: number;
  icon: string | null;
  amount: string;
  counterparty: string | null;
  hash: string | null;
  status: ActivityStatus;
  at: number;
  gasless: boolean;
}

const MAX_ITEMS = 300;
const key = (address: string) => `activity:${address.toLowerCase()}`;
const snapKey = (address: string) => `snap:${address.toLowerCase()}`;

export async function loadActivity(address: string): Promise<ActivityItem[]> {
  const items = (await idbGet<ActivityItem[]>(key(address))) || [];
  return items.sort((a, b) => b.at - a.at);
}

export async function saveActivity(address: string, items: ActivityItem[]): Promise<void> {
  await idbSet(key(address), items.sort((a, b) => b.at - a.at).slice(0, MAX_ITEMS));
}

export function itemFor(kind: ActivityKind, token: Token, amount: bigint, extra: Partial<ActivityItem> = {}): ActivityItem {
  return {
    id: extra.id || extra.hash || `${kind}:${tokenKey(token)}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
    kind,
    chainId: token.chainId,
    token: tokenKey(token),
    symbol: token.symbol,
    decimals: token.decimals,
    icon: token.icon,
    amount: amount.toString(),
    counterparty: null,
    hash: null,
    status: 'pending',
    at: Date.now(),
    gasless: false,
    ...extra,
  };
}

export async function loadSnapshot(address: string): Promise<Record<string, string> | null> {
  return (await idbGet<Record<string, string>>(snapKey(address))) || null;
}

export async function saveSnapshot(address: string, balances: Map<string, bigint>): Promise<void> {
  const out: Record<string, string> = {};
  balances.forEach((v, k) => (out[k] = v.toString()));
  await idbSet(snapKey(address), out);
}

export function findArrivals(prev: Record<string, string> | null, next: Map<string, bigint>, tokens: Map<string, Token>, items: ActivityItem[]): ActivityItem[] {
  if (!prev) return [];
  const out: ActivityItem[] = [];
  next.forEach((value, k) => {
    const before = prev[k] === undefined ? null : BigInt(prev[k]);
    if (before === null) return;
    const gain = value - before;
    if (gain <= 0n) return;
    const token = tokens.get(k);
    if (!token) return;
    const waitingVault = items.find((i) => i.kind === 'fromVault' && i.status === 'pending' && i.token === k);
    if (waitingVault) return;
    out.push(itemFor('received', token, gain, { status: 'done' }));
  });
  return out;
}

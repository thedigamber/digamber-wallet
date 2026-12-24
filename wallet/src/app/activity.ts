import { idbGet, idbSet } from '../core/idb';
import { assetKey, logoPath, type Asset } from '../chain/assets';
import type { SwapNote } from '../swap/follow';

export type ActivityKind = 'sent' | 'received' | 'toVault' | 'fromVault' | 'app' | 'swap';
export type ActivityStatus = 'pending' | 'done' | 'failed';

export interface ActivityItem {
  id: string;
  kind: ActivityKind;
  net: string;
  asset: string;
  symbol: string;
  decimals: number;
  icon: string | null;
  amount: string;
  counterparty: string | null;
  hash: string | null;
  status: ActivityStatus;
  at: number;
  gasless: boolean;
  fee?: string | null;
  remote?: boolean;
  app?: string;
  swap?: SwapNote;
}

interface LegacyItem extends Partial<ActivityItem> {
  chainId?: number;
  token?: string;
}

const MAX_ITEMS = 400;
const key = (address: string) => `activity:${address.toLowerCase()}`;
const snapKey = (address: string) => `snap:${address.toLowerCase()}`;

function upgrade(raw: LegacyItem): ActivityItem | null {
  const net = raw.net ?? (typeof raw.chainId === 'number' ? String(raw.chainId) : null);
  const asset = raw.asset ?? raw.token ?? null;
  if (!net || !asset || !raw.id || !raw.kind) return null;
  let icon = raw.icon ?? null;
  if (icon && !icon.startsWith('/')) icon = null;
  if (icon && (icon.startsWith('/icons/crypto/') || icon.startsWith('/icons/networks/'))) icon = null;
  return {
    id: raw.id,
    kind: raw.kind,
    net,
    asset,
    symbol: raw.symbol ?? '',
    decimals: raw.decimals ?? 18,
    icon,
    amount: raw.amount ?? '0',
    counterparty: raw.counterparty ?? null,
    hash: raw.hash ?? null,
    status: raw.status ?? 'done',
    at: raw.at ?? 0,
    gasless: Boolean(raw.gasless),
    fee: raw.fee ?? null,
    ...(raw.app ? { app: raw.app } : {}),
    ...(raw.kind === 'swap' && raw.swap?.to?.net && raw.swap.from?.net ? { swap: raw.swap } : {}),
  };
}

export async function loadActivity(address: string): Promise<ActivityItem[]> {
  const items = ((await idbGet<LegacyItem[]>(key(address))) || []).map(upgrade).filter((i): i is ActivityItem => i !== null);
  return items.sort((a, b) => b.at - a.at);
}

export async function saveActivity(address: string, items: ActivityItem[]): Promise<void> {
  await idbSet(
    key(address),
    items
      .filter((i) => !i.remote)
      .sort((a, b) => b.at - a.at)
      .slice(0, MAX_ITEMS),
  );
}

export function itemFor(kind: ActivityKind, asset: Asset, amount: bigint, extra: Partial<ActivityItem> = {}): ActivityItem {
  const k = assetKey(asset);
  return {
    id: extra.id || extra.hash || `${kind}:${k}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
    kind,
    net: asset.net,
    asset: k,
    symbol: asset.symbol,
    decimals: asset.decimals,
    icon: logoPath(asset),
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

export function findArrivals(prev: Record<string, string> | null, next: Map<string, bigint>, assets: Map<string, Asset>, items: ActivityItem[], skipNets: Set<string>): ActivityItem[] {
  if (!prev) return [];
  const out: ActivityItem[] = [];
  next.forEach((value, k) => {
    const before = prev[k] === undefined ? null : BigInt(prev[k]);
    if (before === null) return;
    const gain = value - before;
    if (gain <= 0n) return;
    const asset = assets.get(k);
    if (!asset || skipNets.has(asset.net)) return;
    const waitingVault = items.find((i) => i.kind === 'fromVault' && i.status === 'pending' && i.asset === k);
    if (waitingVault) return;
    const ownSwap = items.find((i) => i.kind === 'swap' && i.swap && assetKey(i.swap.to) === k && (i.status === 'pending' || Date.now() - i.at < 3 * 3600_000));
    if (ownSwap) return;
    out.push(itemFor('received', asset, gain, { status: 'done' }));
  });
  return out;
}

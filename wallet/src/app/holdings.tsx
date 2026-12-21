import { createContext, useContext } from 'react';
import type { Asset } from '../chain/assets';
import type { ActivityItem } from './activity';

export interface Holding {
  asset: Asset;
  key: string;
  raw: bigint;
  amount: number;
  price: number | null;
  change24: number | null;
  usd: number | null;
}

export interface HoldingsApi {
  ready: boolean;
  loading: boolean;
  holdings: Holding[];
  totalUsd: number;
  change24Usd: number | null;
  failed: string[];
  activity: ActivityItem[];
  currency: string;
  currencies: string[];
  money: (usd: number) => string;
  priceText: (usd: number) => string;
  toFiat: (usd: number) => number;
  holdingOf: (a: Asset) => Holding | undefined;
  balanceOf: (a: Asset) => bigint;
  priceOf: (a: Asset) => number | null;
  change24Of: (a: Asset) => number | null;
  isEnabled: (a: Asset) => boolean;
  setEnabled: (a: Asset, on: boolean) => Promise<void>;
  refresh: () => Promise<void>;
  addActivity: (item: ActivityItem) => Promise<void>;
}

export const HoldingsCtx = createContext<HoldingsApi | null>(null);

export function useHoldings(): HoldingsApi {
  const c = useContext(HoldingsCtx);
  if (!c) throw new Error('Holdings context is missing');
  return c;
}

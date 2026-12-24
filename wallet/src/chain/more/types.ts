import type { Asset } from '../assets';
import type { Network } from '../networks';
import type { RemoteTx, SendPlan, TxSight } from '../types';

export interface PlanOpts {
  net: Network;
  asset: Asset;
  from: string;
  to: string;
  amount: bigint;
  memo?: string | null;
  note?: string | null;
  max?: boolean;
}

export interface FoundToken {
  address: string;
  amount: bigint;
  decimals?: number;
  symbol?: string;
  name?: string;
}

export interface FamilyBalances {
  balances: Map<string, bigint>;
  found: FoundToken[];
}

export interface FamilyModule {
  balances(net: Network, owner: string, assets: Asset[]): Promise<FamilyBalances>;
  plan(o: PlanOpts): Promise<SendPlan>;
  send(secret: Uint8Array, plan: SendPlan): Promise<string>;
  status(net: Network, hash: string, owner: string): Promise<TxSight>;
  history?(net: Network, owner: string): Promise<RemoteTx[]>;
  readToken?(net: Network, address: string): Promise<Asset>;
}

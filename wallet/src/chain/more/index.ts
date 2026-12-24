import type { Network } from '../networks';
import type { FamilyModule } from './types';

type Loader = () => Promise<{ family: FamilyModule }>;

const LOAD: Partial<Record<Network['family'], Loader>> = {
  ton: () => import('./ton'),
  xrp: () => import('./xrp'),
  cosmos: () => import('./cosmos'),
  sui: () => import('./sui'),
  aptos: () => import('./aptos'),
  near: () => import('./near'),
  stellar: () => import('./stellar'),
  polkadot: () => import('./polkadot'),
  cardano: () => import('./cardano'),
  algorand: () => import('./algorand'),
  tezos: () => import('./tezos'),
  mvx: () => import('./mvx'),
  vechain: () => import('./vechain'),
  filecoin: () => import('./filecoin'),
  stacks: () => import('./stacks'),
  coin: () => import('./coin'),
};

export function isMore(n: Network): boolean {
  return n.family in LOAD;
}

export async function moduleOf(n: Network): Promise<FamilyModule> {
  const load = LOAD[n.family];
  if (!load) throw new Error('Unknown network');
  return (await load()).family;
}

import { mustNetwork } from '../../chain/networks';
import { SPACES, otherNet, type Space } from './chains';
import type { Ctx, OtherAsk, Speaker } from './types';

const LOAD: Record<Space, () => Promise<{ speaker: Speaker }>> = {
  bip122: () => import('./bitcoin'),
  cosmos: () => import('./cosmos'),
  sui: () => import('./sui'),
  ton: () => import('./ton'),
  stellar: () => import('./stellar'),
  stacks: () => import('./stacks'),
  near: () => import('./near'),
  polkadot: () => import('./polkadot'),
  xrpl: () => import('./xrpl'),
  algorand: () => import('./algorand'),
  tezos: () => import('./tezos'),
  mvx: () => import('./mvx'),
  vechain: () => import('./vechain'),
};

export type PubOf = (net: string) => Promise<Uint8Array>;

function isSpace(name: string): name is Space {
  return (SPACES as readonly string[]).includes(name);
}

function contextOf(chain: string, host: string | null, address: (chain: string) => string | null, pub: PubOf): Ctx | null {
  const net = otherNet(chain);
  const me = net ? address(chain) : null;
  if (!net || !me) return null;
  return { chain, net: mustNetwork(net), me, host, pub: () => pub(net) };
}

export interface OtherCall {
  chain: string;
  method: string;
  params: unknown;
  host: string | null;
  address: (chain: string) => string | null;
  pub: PubOf;
}

export async function answerQuietly(o: OtherCall): Promise<{ value: unknown } | null> {
  const space = o.chain.split(':')[0];
  const c = contextOf(o.chain, o.host, o.address, o.pub);
  if (!isSpace(space) || !c) return null;
  const { speaker } = await LOAD[space]();
  const answer = speaker.quiet?.(o.method, c);
  return answer ? { value: await answer } : null;
}

export async function readOther(o: OtherCall): Promise<OtherAsk | null> {
  const space = o.chain.split(':')[0];
  const c = contextOf(o.chain, o.host, o.address, o.pub);
  if (!isSpace(space) || !c) return null;
  const { speaker } = await LOAD[space]();
  return speaker.read(o.method, o.params, c);
}

export async function propsFor(chains: string[], address: (chain: string) => string | null, pub: PubOf): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const seen = new Set<string>();
  for (const chain of chains) {
    const space = chain.split(':')[0];
    if (!isSpace(space) || seen.has(space)) continue;
    const c = contextOf(chain, null, address, pub);
    if (!c) continue;
    const { speaker } = await LOAD[space]();
    if (!speaker.props) continue;
    seen.add(space);
    Object.assign(out, await speaker.props(c));
  }
  return out;
}

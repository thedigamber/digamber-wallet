import { NETWORKS } from '../chain/networks';
import { ownerOf } from '../chain/engine';
import type { SwapAsk } from './types';
import { NoOffer } from './types';

export async function hopAddresses(ask: SwapAsk, chains: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const chain of chains) {
    const n = NETWORKS.find((x) => (x.family === 'cosmos' && x.chain === chain) || (x.family === 'evm' && x.id === chain) || (x.family === 'sol' && chain === 'solana'));
    if (!n) throw new NoOffer('none');
    out[chain] = ownerOf(ask.addresses, n.id);
  }
  const last = chains[chains.length - 1];
  if (last) out[last] = ask.recipient;
  return out;
}

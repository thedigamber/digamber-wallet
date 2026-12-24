import type { Asset } from '../chain/assets';
import { mustNetwork } from '../chain/networks';
import { maxSendable, planSend } from '../chain/engine';

const KEEP: Record<string, bigint> = {
  sol: 15_000_000n,
  ton: 450_000_000n,
  tron: 45_000_000n,
  sui: 80_000_000n,
  near: 20_000_000_000_000_000_000_000n,
};

export async function swapMax(asset: Asset, owner: string, balance: bigint): Promise<bigint> {
  if (asset.address || balance <= 0n) return balance;
  const n = mustNetwork(asset.net);
  const keep = KEEP[asset.net];
  if (keep !== undefined) return balance > keep ? balance - keep : 0n;
  if (n.family === 'evm') {
    const p = await planSend({ asset, from: owner, to: owner, amount: 1n, allowGasless: false });
    const hold = p.fee.max * 30n;
    return balance > hold ? balance - hold : 0n;
  }
  const most = await maxSendable({ asset, from: owner, to: owner, balance, allowGasless: false });
  const fee = balance - most;
  const left = most - fee / 2n;
  return left > 0n ? left : 0n;
}

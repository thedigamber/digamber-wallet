import { useCallback } from 'react';
import { nativeOf, type Asset } from '../chain/assets';
import type { AddedNetwork } from '../chain/networks';
import { useHoldings } from './holdings';
import { useWallet } from './store';

export function useOwnNets(): { list: AddedNetwork[]; add: (n: AddedNetwork) => Promise<Asset>; remove: (chainId: number) => Promise<void> } {
  const { prefs, setPrefs } = useWallet();
  const h = useHoldings();
  const list = prefs.ownNets ?? [];
  const add = useCallback(
    async (n: AddedNetwork) => {
      const rest = (prefs.ownNets ?? []).filter((x) => x.chainId !== n.chainId);
      await setPrefs({ ownNets: [...rest, n] });
      const coin = nativeOf(String(n.chainId));
      await h.setEnabled(coin, true);
      return coin;
    },
    [prefs.ownNets, setPrefs, h],
  );
  const remove = useCallback(
    async (chainId: number) => {
      const id = String(chainId);
      await setPrefs({ ownNets: (prefs.ownNets ?? []).filter((x) => x.chainId !== chainId), ...(prefs.assets ? { assets: prefs.assets.filter((a) => a.net !== id) } : {}) });
    },
    [prefs.ownNets, prefs.assets, setPrefs],
  );
  return { list, add, remove };
}

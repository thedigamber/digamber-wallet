import type { ReactNode } from 'react';
import { motion } from 'motion/react';
import type { Asset } from '../chain/assets';
import { netWords, network } from '../chain/networks';
import { AssetIcon, needsBadge } from './asset-icon';
import { IconSearch } from './icons';
import { Tag } from './kit';
import { spring } from './motion';

export function coinMatches(a: Asset, q: string): boolean {
  const t = q.trim().toLowerCase();
  if (!t) return true;
  const own = `${a.symbol} ${a.name}`.toLowerCase();
  const around = netWords(a.net);
  return t.split(/\s+/).every((w) => own.includes(w) || around.includes(` ${w}`));
}

export function CoinRow({ asset, i = 0, onPick, trailing }: { asset: Asset; i?: number; onPick: (a: Asset) => void; trailing?: ReactNode }) {
  const n = network(asset.net);
  return (
    <motion.button
      type="button"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...spring.soft, delay: Math.min(i, 14) * 0.02 }}
      whileTap={{ scale: 0.985 }}
      onClick={() => onPick(asset)}
      className="flex w-full items-center gap-3.5 px-5 py-3 text-left active:bg-raised"
    >
      <AssetIcon asset={asset} size={40} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-[16px] font-semibold">{asset.symbol}</span>
          {n && needsBadge(asset) && <Tag>{n.name}</Tag>}
        </span>
        <span className="block truncate text-[13.5px] text-ink-3">{asset.address || needsBadge(asset) ? asset.name : n?.name}</span>
      </span>
      {trailing}
    </motion.button>
  );
}

export function CoinSearch({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="sticky top-[calc(env(safe-area-inset-top)+3.5rem)] z-10 bg-sheet px-5 pb-2 pt-1">
      <label className="flex h-12 items-center gap-2.5 rounded-2xl bg-raised px-4">
        <IconSearch size={19} className="text-ink-3" />
        <input value={value} onChange={(e) => onChange(e.target.value)} placeholder="Search coins and networks" aria-label="Search coins and networks" autoComplete="off" className="h-full min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-ink-3" />
      </label>
    </div>
  );
}

export function ListTitle({ children }: { children: ReactNode }) {
  return <h2 className="px-5 pb-1 pt-5 text-[13.5px] font-medium text-ink-3 first-of-type:pt-3">{children}</h2>;
}

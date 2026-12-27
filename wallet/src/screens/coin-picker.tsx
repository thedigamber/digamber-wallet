import { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { assetKey, type Asset } from '../chain/assets';
import { isClosed, mayGrow } from '../chain/ending';
import { formatAmount } from '../chain/format';
import { allNetworks, netMatches, network } from '../chain/networks';
import { netsForToken, tokenIdOf } from '../chain/token-id';
import { readToken } from '../chain/engine';
import { inWords } from '../chain/types';
import { useHoldings } from '../app/holdings';
import { useWallet } from '../app/store';
import { AssetIcon, NetBadge, needsBadge } from '../ui/asset-icon';
import { useCoinFind } from '../ui/coin-find';
import { IconCheck, IconDown, IconSearch } from '../ui/icons';
import { Button, Notice, Sheet, Spinner, Tag, cx } from '../ui/kit';
import { spring } from '../ui/motion';

export const TOP_NETS = ['56', '1', 'sol', 'tron', 'btc', '8453', '42161', '137', 'ton', 'xrp', '10', '43114', 'sui'];

export function NetworkSheet({ open, onClose, value, onPick, all, only }: { open: boolean; onClose: () => void; value: string | null; onPick: (net: string | null) => void; all?: boolean; only?: (net: string) => boolean }) {
  const [q, setQ] = useState('');
  const t = q.trim().toLowerCase();
  const list = allNetworks().filter((n) => (!only || only(n.id)) && netMatches(n, t));
  return (
    <Sheet open={open} onClose={onClose} title="Networks">
      <label className="sticky top-0 z-10 mb-1 flex h-12 items-center gap-2.5 rounded-2xl bg-raised px-4">
        <IconSearch size={19} className="text-ink-3" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search networks" aria-label="Search networks" autoComplete="off" className="h-full min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-ink-3" />
      </label>
      <div className="min-h-[52dvh] space-y-0.5">
        {all && !t && (
          <button type="button" onClick={() => onPick(null)} className="flex h-[52px] w-full items-center gap-3 rounded-2xl px-3 text-left hover:bg-raised">
            <span className="flex-1 text-[16px] font-medium">All networks</span>
            {value === null && <IconCheck size={18} className="text-up" />}
          </button>
        )}
        {list.map((n) => (
          <button key={n.id} type="button" onClick={() => onPick(n.id)} className="flex h-[52px] w-full items-center gap-3 rounded-2xl px-3 text-left hover:bg-raised">
            <NetBadge net={n.id} size={28} className="ring-0" />
            <span className="min-w-0 flex-1 truncate text-[16px] font-medium">{n.name}</span>
            <span className="text-[13px] text-ink-3">{n.symbol}</span>
            {n.id === value && <IconCheck size={18} className="text-up" />}
          </button>
        ))}
        {!list.length && <p className="px-6 py-10 text-center text-[15px] text-ink-3">No network matches this name.</p>}
      </div>
    </Sheet>
  );
}

export function CoinPicker({ open, title, onClose, onPick, funded, skip, grow }: { open: boolean; title: string; onClose: () => void; onPick: (a: Asset) => void; funded?: boolean; skip?: Asset | null; grow?: boolean }) {
  return (
    <Sheet open={open} onClose={onClose} title={title}>
      {open && <PickerBody onPick={onPick} funded={Boolean(funded)} skip={skip ?? null} grow={Boolean(grow)} />}
    </Sheet>
  );
}

const goesOn = (a: Asset) => mayGrow(a.net);
const reachable = (a: Asset) => !isClosed(a.net);

function PickerBody({ onPick, funded, skip, grow }: { onPick: (a: Asset) => void; funded: boolean; skip: Asset | null; grow: boolean }) {
  const h = useHoldings();
  const { prefs } = useWallet();
  const [q, setQ] = useState('');
  const [net, setNet] = useState<string | null>(null);
  const [nets, setNets] = useState(false);
  const [reading, setReading] = useState(false);
  const [trouble, setTrouble] = useState<string | null>(null);
  const own = useMemo(() => h.holdings.filter((x) => (funded ? x.raw > 0n : true)).map((x) => x.asset), [h.holdings, funded]);
  const skipKey = skip ? assetKey(skip) : '';
  const { list, loading } = useCoinFind({ q, net, own, ok: grow ? goesOn : reachable });
  const shown = list.filter((a) => assetKey(a) !== skipKey);
  const chips = net && !TOP_NETS.includes(net) ? [net, ...TOP_NETS] : TOP_NETS;
  const typed = q.trim();
  const targets = useMemo(() => netsForToken(typed, net).flatMap((n) => (n === '1' ? ['56', '1', '8453', '42161', '137'] : [n])), [typed, net]);

  const read = async (n: string) => {
    const address = tokenIdOf(n, typed);
    if (!address) return;
    setReading(true);
    setTrouble(null);
    try {
      onPick(await readToken(n, address));
    } catch (e) {
      setTrouble(inWords(e, 'This coin could not be read.'));
    } finally {
      setReading(false);
    }
  };

  return (
    <div className="min-h-[74dvh]">
      <div className="sticky top-0 z-10 -mx-5 bg-sheet pb-2">
        <div className="px-5">
          <label className="flex h-12 items-center gap-2.5 rounded-2xl bg-raised px-4">
            <IconSearch size={19} className="text-ink-3" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, symbol or contract" aria-label="Search coins" autoComplete="off" spellCheck={false} className="h-full min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-ink-3" />
            {loading && <Spinner size={16} className="text-ink-3" />}
          </label>
        </div>
        <div className="no-scrollbar mt-2.5 flex gap-2 overflow-x-auto px-5">
          <button type="button" onClick={() => setNet(null)} aria-pressed={net === null} className={cx('inline-flex h-9 shrink-0 items-center rounded-full px-3.5 text-[14px] font-semibold', net === null ? 'bg-cta text-cta-ink' : 'bg-raised text-ink-2 hover:bg-sunken')}>
            All
          </button>
          <button type="button" onClick={() => setNets(true)} className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full bg-raised px-3.5 text-[14px] font-semibold text-ink-2 hover:bg-sunken">
            Networks
            <IconDown size={15} strokeWidth={2.2} />
          </button>
          {chips.map((id) => (
            <button key={id} type="button" onClick={() => setNet(net === id ? null : id)} aria-pressed={net === id} aria-label={network(id)?.name} className={cx('inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-[14px] font-semibold', net === id ? 'bg-cta text-cta-ink' : 'bg-raised text-ink-2 hover:bg-sunken')}>
              <NetBadge net={id} size={19} className="ring-0" />
              {net === id && <span>{network(id)?.name}</span>}
            </button>
          ))}
        </div>
      </div>
      {targets.length > 0 && (
        <div className="mb-2 mt-1 rounded-2xl bg-raised p-4">
          <p className="text-[14.5px] leading-[1.5] text-ink-2">This is a contract address. Pick the network it is on.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {targets.map((n) => (
              <Button key={n} size="sm" kind="secondary" full={false} className="bg-sheet" disabled={reading} onClick={() => read(n)}>
                <NetBadge net={n} size={17} className="ring-0" />
                {network(n)?.name}
              </Button>
            ))}
          </div>
          {reading && <p className="mt-3 flex items-center gap-2 text-[14px] text-ink-3"><Spinner size={15} />Reading the coin</p>}
          {trouble && <Notice tone="bad" className="mt-3">{trouble}</Notice>}
        </div>
      )}
      <div className="-mx-5">
        {shown.map((a, i) => {
          const n = network(a.net);
          const raw = h.balanceOf(a);
          const price = h.priceOf(a);
          return (
            <motion.button key={assetKey(a)} type="button" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring.soft, delay: Math.min(i, 12) * 0.015 }} whileTap={{ scale: 0.985 }} onClick={() => onPick(a)} className="flex w-full items-center gap-3.5 px-5 py-2.5 text-left active:bg-raised">
              <AssetIcon asset={a} size={40} />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <span className="truncate text-[16px] font-semibold">{a.symbol}</span>
                  {n && needsBadge(a) && <Tag>{n.name}</Tag>}
                </span>
                <span className="block truncate text-[13.5px] text-ink-3">{a.address ? a.name : n?.name}</span>
              </span>
              {raw > 0n && (
                <span className="shrink-0 text-right">
                  <span className="block text-[15px] font-semibold tnum">{prefs.hideBalance ? '••••' : formatAmount(raw, a.decimals)}</span>
                  {price !== null && !prefs.hideBalance && <span className="block text-[13px] text-ink-3 tnum">{h.money((Number(raw) / 10 ** a.decimals) * price)}</span>}
                </span>
              )}
            </motion.button>
          );
        })}
        {!shown.length && !loading && !targets.length && <p className="px-8 py-12 text-center text-[15px] leading-[1.5] text-ink-3">{net ? `No coin on ${network(net)?.name} matches. Paste its contract address to use any other coin.` : 'No coin matches. Paste its contract address to use any other coin.'}</p>}
      </div>
      <NetworkSheet
        open={nets}
        onClose={() => setNets(false)}
        value={net}
        all
        onPick={(id) => {
          setNet(id);
          setNets(false);
        }}
      />
    </div>
  );
}

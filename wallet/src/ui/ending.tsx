import { useMemo } from 'react';
import { motion } from 'motion/react';
import { STABLES, nativeOf, type Asset } from '../chain/assets';
import { dayText, endingLabel, endingOf, endingText, endingTitle, type Ending } from '../chain/ending';
import { formatAmount } from '../chain/format';
import { network } from '../chain/networks';
import { useHoldings, type Holding } from '../app/holdings';
import { useNav } from '../app/nav';
import { fitting } from '../swap/quotes';
import { useWallet } from '../app/store';
import { NetBadge } from './asset-icon';
import { IconExternal, IconSwap } from './icons';
import { Button, Notice, Tag, cx } from './kit';
import { spring } from './motion';

const WORTH_USD = 0.1;

function LinkOut({ e, big = false, className = '' }: { e: Ending; big?: boolean; className?: string }) {
  if (!e.link) return null;
  return (
    <a
      href={e.link}
      target="_blank"
      rel="noopener noreferrer"
      className={cx('inline-flex items-center gap-1.5 font-semibold', big ? 'h-12 w-full justify-center rounded-full bg-sheet text-[15.5px]' : 'text-[14px] underline decoration-ink-3/50 underline-offset-4', className)}
    >
      {e.state === 'closed' ? 'Open its site' : 'Open its own bridge'}
      <IconExternal size={15} strokeWidth={2} />
    </a>
  );
}

export function EndTag({ net, short = false }: { net: string; short?: boolean }) {
  const e = endingOf(net);
  if (!e) return null;
  return <Tag className={cx('shrink-0 whitespace-nowrap', e.state !== 'care' && 'bg-warn/15 text-warn')}>{!short && e.state === 'closing' && e.ends ? `Closes ${dayText(e.ends)}` : endingLabel(e)}</Tag>;
}

export function EndingNote({ net, className = '' }: { net: string; className?: string }) {
  const n = network(net);
  const e = endingOf(net);
  if (!n || !e) return null;
  return (
    <Notice tone={e.state === 'care' ? 'info' : 'warn'} className={className}>
      {e.state !== 'closed' && <b className="font-semibold">{endingTitle(n.name, e)}. </b>}
      {endingText(n.name, e)}
      {e.link && <LinkOut e={e} className="mt-1.5 flex" />}
    </Notice>
  );
}

export function moveOutTo(a: Asset): Asset {
  if (network(a.net)?.family === 'cosmos') return nativeOf('atom');
  return (a.address && STABLES.find((s) => s.net === '1' && s.symbol === a.symbol)) || nativeOf('1');
}

export function useWayOut(a: Asset): Asset | null {
  const { config } = useWallet();
  return useMemo(() => wayOut(a, config?.swaps ?? []), [a.net, a.address, config]);
}

function wayOut(a: Asset, on: readonly string[]): Asset | null {
  const to = moveOutTo(a);
  return endingOf(a.net)?.state === 'closing' && fitting({ from: a, to }, on).length ? to : null;
}

function urgency(net: string): number {
  const e = endingOf(net);
  if (e?.state === 'closing') return e.by ? Date.parse(e.by) : 9e13;
  return e?.state === 'stopped' ? 9.1e13 : 9.2e13;
}

export function EndingCards() {
  const h = useHoldings();
  const nav = useNav();
  const { config, prefs } = useWallet();
  const list = useMemo(() => {
    const by = new Map<string, Holding[]>();
    for (const x of h.holdings) {
      if (x.raw <= 0n || (x.usd !== null && x.usd < WORTH_USD)) continue;
      const e = endingOf(x.asset.net);
      if (!e || e.state === 'care' || (e.state === 'closed' && !e.link)) continue;
      by.set(x.asset.net, [...(by.get(x.asset.net) ?? []), x]);
    }
    return [...by.entries()].sort((a, b) => urgency(a[0]) - urgency(b[0]));
  }, [h.holdings, config]);
  if (!list.length) return null;
  return (
    <div className="mx-5 mb-2 mt-1 space-y-2.5">
      {list.map(([net, mine]) => {
        const n = network(net);
        const e = endingOf(net);
        if (!n || !e) return null;
        const top = mine[0].asset;
        const goal = wayOut(top, config?.swaps ?? []);
        return (
          <motion.section key={net} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={spring.soft} aria-label={endingTitle(n.name, e)} className="rounded-[22px] bg-warn/10 p-4">
            <div className="flex items-start gap-3">
              <NetBadge net={net} size={30} className="ring-0" />
              <div className="min-w-0 flex-1">
                <p className="text-[15.5px] font-semibold leading-[1.35] tracking-[-0.01em]">{endingTitle(n.name, e)}</p>
                <p className="mt-1 text-[14px] leading-[1.5] text-ink-2">{endingText(n.name, e)}</p>
                <p className="mt-1.5 truncate text-[13.5px] text-ink-3 tnum">
                  You have {prefs.hideBalance ? '••••' : mine.slice(0, 3).map((x) => `${formatAmount(x.raw, x.asset.decimals)} ${x.asset.symbol}`).join(', ')}
                  {mine.length > 3 && ` and ${mine.length - 3} more`} there
                </p>
              </div>
            </div>
            {goal && (
              <Button size="md" icon={IconSwap} className="mt-3.5" onClick={() => nav.push({ name: 'swap', from: top, to: goal })}>
                Move {top.symbol} to {network(goal.net)?.name}
              </Button>
            )}
            <LinkOut e={e} big={!goal} className={goal ? 'mt-3 h-9 w-full justify-center' : 'mt-3.5'} />
          </motion.section>
        );
      })}
    </div>
  );
}

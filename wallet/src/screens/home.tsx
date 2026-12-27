import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useMotionValueEvent, useScroll, useTransform } from 'motion/react';
import type { Asset } from '../chain/assets';
import { endingLabel, endingOf } from '../chain/ending';
import { formatAmount, formatPct, shortAddress } from '../chain/format';
import { network, txUrl } from '../chain/networks';
import { useHoldings, type Holding } from '../app/holdings';
import { useNav, type Tab } from '../app/nav';
import { takeStart } from '../app/start';
import { useWallet } from '../app/store';
import type { ActivityItem } from '../app/activity';
import { AssetIcon, NetBadge, needsBadge } from '../ui/asset-icon';
import { EndingCards } from '../ui/ending';
import { AppSwitch, VAULT_FALLBACK } from '../ui/brand';
import { IconBuy, IconClock, IconDownLeft, IconExternal, IconEye, IconEyeOff, IconGear, IconHome, IconPlus, IconReceive, IconScan, IconSell, IconSend, IconSliders, IconSwap, IconUpRight, type Icon } from '../ui/icons';
import { Button, Detail, Empty, IconButton, Segmented, Sheet, Skeleton, Spinner, Tag, cx } from '../ui/kit';
import { haptic, spring } from '../ui/motion';
import { Rolling } from '../ui/number';
import { PULL_AT, usePull } from '../ui/pull';
import { SkyLayers, useLiveHour } from '../ui/sky';
import { skyAt } from '../ui/skymodel';
import { SettingsTab } from './settings';
import { ScanSheet } from './scan';
import { SwapAdvice, SwapSteps, SwapTab, swapHeadline } from './swap';
import type { SwapNote } from '../swap/follow';

let homeSeen = false;

const MASK = '••••••';

function ChangeLine({ usd, pct, hide, money }: { usd: number | null; pct: number | null; hide: boolean; money: (n: number) => string }) {
  if (usd === null || pct === null) return <span className="h-7" />;
  const up = usd >= 0;
  return (
    <motion.span initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={spring.soft} className="glass-sky inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-[13.5px] font-semibold text-white tnum">
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" className={up ? '' : 'rotate-180'}>
        <path d="M5 1.5 9 8H1z" fill="currentColor" />
      </svg>
      {hide ? MASK : money(Math.abs(usd))}
      <span className="font-medium text-white/75">{formatPct(pct)} today</span>
    </motion.span>
  );
}

function SkyAction({ label, icon: I, onClick }: { label: string; icon: Icon; onClick: () => void }) {
  return (
    <motion.button type="button" onClick={onClick} whileTap={{ scale: 0.9 }} transition={spring.tap} className="group flex w-[64px] flex-col items-center gap-2">
      <span className="glass-sky inline-flex h-[52px] w-[52px] items-center justify-center rounded-full text-white transition-colors group-hover:bg-white/25">
        <I size={23} strokeWidth={2} />
      </span>
      <span className="text-[13px] font-medium text-white/90">{label}</span>
    </motion.button>
  );
}

export function HoldingRow({ h, index, onOpen, hide, money, priceText, animateIn }: { h: Holding; index: number; onOpen: (a: Asset) => void; hide: boolean; money: (n: number) => string; priceText: (n: number) => string; animateIn: boolean }) {
  const n = network(h.asset.net);
  const showTag = needsBadge(h.asset);
  const ending = endingOf(h.asset.net);
  const chg = h.change24;
  return (
    <motion.button
      type="button"
      layout="position"
      initial={animateIn ? { opacity: 0, y: 14 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={animateIn ? { ...spring.soft, delay: 0.12 + Math.min(index, 10) * 0.035 } : spring.ui}
      whileTap={{ scale: 0.985 }}
      onClick={() => onOpen(h.asset)}
      className="flex w-full items-center gap-3.5 px-5 py-[11px] text-left transition-colors active:bg-raised"
    >
      <AssetIcon asset={h.asset} size={44} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-[16.5px] font-semibold tracking-[-0.01em]">{h.asset.symbol}</span>
          {showTag && n && <Tag>{n.name}</Tag>}
          {ending && ending.state !== 'care' && <Tag className="shrink-0 bg-warn/15 text-warn">{endingLabel(ending)}</Tag>}
        </span>
        <span className="mt-0.5 flex items-center gap-1.5 text-[13.5px] text-ink-3 tnum">
          {h.price !== null ? (
            <>
              <span className="truncate">{priceText(h.price)}</span>
              {chg !== null && <span className={cx('font-medium', chg > 0.005 ? 'text-up' : chg < -0.005 ? 'text-down' : 'text-ink-3')}>{formatPct(chg)}</span>}
            </>
          ) : (
            <span className="truncate">{h.asset.name}</span>
          )}
        </span>
      </span>
      <span className="shrink-0 text-right">
        <span className="block text-[16.5px] font-semibold tracking-[-0.01em] tnum">{hide ? MASK : h.usd !== null ? money(h.usd) : formatAmount(h.raw, h.asset.decimals)}</span>
        <span className="mt-0.5 block text-[13.5px] text-ink-3 tnum">{hide ? '••••' : h.usd !== null ? formatAmount(h.raw, h.asset.decimals) : h.asset.symbol}</span>
      </span>
    </motion.button>
  );
}

function RowSkeleton() {
  return (
    <div className="flex items-center gap-3.5 px-5 py-[11px]">
      <Skeleton className="h-11 w-11 rounded-full" />
      <span className="flex-1 space-y-2">
        <Skeleton className="h-4 w-16" />
        <Skeleton className="h-3 w-24" />
      </span>
      <span className="flex flex-col items-end space-y-2">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-3 w-12" />
      </span>
    </div>
  );
}

function PullRing({ pull, busy }: { pull: ReturnType<typeof usePull>['pull']; busy: boolean }) {
  const progress = useTransform(pull, [0, PULL_AT], [0, 1]);
  const opacity = useTransform(pull, [8, 40], [0, 1]);
  const dash = useTransform(progress, (p) => `${Math.min(1, p) * 62.8} 62.8`);
  return (
    <motion.div style={{ opacity }} className="pointer-events-none absolute inset-x-0 top-[calc(env(safe-area-inset-top)+62px)] z-20 flex justify-center text-white">
      {busy ? (
        <Spinner size={24} />
      ) : (
        <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" className="-rotate-90">
          <circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2.4" />
          <motion.circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" style={{ strokeDasharray: dash }} />
        </svg>
      )}
    </motion.div>
  );
}

export function HomeTab() {
  const h = useHoldings();
  const { prefs, setPrefs, config } = useWallet();
  const nav = useNav();
  const hour = useLiveHour();
  const sky = useMemo(() => skyAt(hour), [hour]);
  const ref = useRef<HTMLDivElement>(null);
  const { scrollY } = useScroll({ container: ref });
  const skyY = useTransform(scrollY, [0, 400], [0, -120]);
  const heroOpacity = useTransform(scrollY, [0, 170], [1, 0]);
  const heroScale = useTransform(scrollY, [0, 300], [1, 0.94]);
  const [compact, setCompact] = useState(false);
  const [scan, setScan] = useState(false);
  const { pull, busy } = usePull(ref, h.refresh);
  const animateIn = useRef(!homeSeen).current;
  const hide = prefs.hideBalance;

  useEffect(() => {
    homeSeen = true;
  }, []);

  useMotionValueEvent(scrollY, 'change', (v) => {
    const next = v > 210;
    if (next !== compact) setCompact(next);
  });

  const total = h.money(h.totalUsd);
  const dot = total.lastIndexOf('.');
  const pct = h.change24Usd !== null && h.totalUsd - h.change24Usd > 0 ? (h.change24Usd / (h.totalUsd - h.change24Usd)) * 100 : null;
  const openCoin = (a: Asset) => nav.push({ name: 'coin', asset: a });

  return (
    <div className="page bg-sheet" data-edge-top={compact ? undefined : sky.top}>
      <motion.div style={{ y: skyY }} className="absolute inset-x-0 top-0 h-[520px]">
        <SkyLayers state={sky} />
      </motion.div>
      <PullRing pull={pull} busy={busy} />
      <AnimatePresence>
        {compact && (
          <motion.header initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2 }} className="glass absolute inset-x-0 top-0 z-30 pt-safe">
            <div className="flex h-14 items-center justify-between px-5">
              <span className="text-[15px] font-semibold text-ink-2">Total</span>
              <span className="text-[17px] font-semibold tracking-[-0.01em] tnum">{hide ? MASK : total}</span>
            </div>
          </motion.header>
        )}
      </AnimatePresence>
      <div ref={ref} className="scroll relative z-10">
        <motion.div style={{ y: pull }}>
          <header className="pt-safe text-white">
            <div className="flex h-14 items-center justify-between px-4">
              <AppSwitch vaultUrl={config?.vaultUrl || VAULT_FALLBACK} />
              <IconButton label="Scan a QR code" icon={IconScan} kind="sky" onClick={() => setScan(true)} />
            </div>
            <motion.div style={{ opacity: heroOpacity, scale: heroScale }} className="flex flex-col items-center px-6 pb-6 pt-7">
              <button
                type="button"
                onClick={() => {
                  haptic('tick');
                  setPrefs({ hideBalance: !hide });
                }}
                aria-label={hide ? 'Show balance' : 'Hide balance'}
                className="group flex flex-col items-center"
              >
                <span className="relative text-[14.5px] font-medium text-white/80">
                  Total balance
                  <span className="absolute inset-y-0 left-full ml-1.5 flex items-center" aria-hidden="true">
                    {hide ? <IconEyeOff size={15} /> : <IconEye size={15} className="opacity-0 transition-opacity group-hover:opacity-100" />}
                  </span>
                </span>
                <span className="mt-1.5 text-[48px] font-semibold leading-none tracking-[-0.04em] [text-shadow:0_1px_24px_rgb(0_0_0/0.12)]">
                  {!h.ready ? (
                    <span className="inline-block h-[1.12em] w-[5.5ch] animate-pulse rounded-xl bg-white/20 align-top" />
                  ) : hide ? (
                    <span className="inline-block h-[1.12em] leading-[1.12em]">{MASK}</span>
                  ) : (
                    <Rolling text={total} countUp={animateIn} dimFrom={dot >= 0 ? dot : undefined} />
                  )}
                </span>
              </button>
              <div className="mt-4 h-7">{h.ready && <ChangeLine usd={h.change24Usd} pct={pct} hide={hide} money={h.money} />}</div>
            </motion.div>
            <motion.div style={{ opacity: heroOpacity }} className="mx-auto flex w-full max-w-[372px] justify-between px-6 pb-9">
              <SkyAction label="Send" icon={IconSend} onClick={() => nav.push({ name: 'send' })} />
              <SkyAction label="Receive" icon={IconReceive} onClick={() => nav.push({ name: 'receive' })} />
              <SkyAction label="Buy" icon={IconBuy} onClick={() => nav.push({ name: 'ramp', side: 'buy' })} />
              <SkyAction label="Sell" icon={IconSell} onClick={() => nav.push({ name: 'ramp', side: 'sell' })} />
            </motion.div>
          </header>
          <section className="relative min-h-[calc(100dvh-120px)] rounded-t-[30px] bg-sheet pb-36 sheet-shadow">
            <div className="flex items-center justify-between px-5 pb-1.5 pt-5">
              <h2 className="text-[20px] font-semibold tracking-[-0.02em]">Coins</h2>
              <motion.button type="button" whileTap={{ scale: 0.94 }} onClick={() => nav.push({ name: 'manage' })} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-raised px-3.5 text-[14px] font-semibold text-ink hover:bg-sunken">
                <IconSliders size={17} />
                Manage
              </motion.button>
            </div>
            {h.ready && <EndingCards />}
            {h.failed.length > 0 && h.ready && (
              <p className="mx-5 mt-1 rounded-xl bg-warn/10 px-3.5 py-2.5 text-[13.5px] leading-[1.45] text-ink-2">
                Some networks did not answer. Balances on {h.failed.map((id) => network(id)?.name || id).join(', ')} may be out of date.
              </p>
            )}
            <div className="mt-1">
              {!h.ready
                ? Array.from({ length: 6 }, (_, i) => <RowSkeleton key={i} />)
                : h.holdings.map((x, i) => <HoldingRow key={x.key} h={x} index={i} onOpen={openCoin} hide={hide} money={h.money} priceText={h.priceText} animateIn={animateIn} />)}
            </div>
            {h.ready && h.holdings.length === 0 && (
              <Empty icon={IconPlus} title="No coins on the list" action={<Button size="md" full={false} onClick={() => nav.push({ name: 'manage' })}>Add coins</Button>}>
                Pick the coins you want to see here.
              </Empty>
            )}
            {h.ready && h.holdings.length > 0 && (
              <div className="flex justify-center pt-5">
                <motion.button type="button" whileTap={{ scale: 0.96 }} onClick={() => nav.push({ name: 'manage' })} className="inline-flex h-11 items-center gap-2 rounded-full px-5 text-[15px] font-semibold text-ink-2 hover:bg-raised">
                  <IconPlus size={18} />
                  Add more coins
                </motion.button>
              </div>
            )}
          </section>
        </motion.div>
      </div>
      <ScanSheet open={scan} onClose={() => setScan(false)} />
    </div>
  );
}

const KIND_LABEL: Record<ActivityItem['kind'], string> = { sent: 'Sent', received: 'Received', toVault: 'To Vault', fromVault: 'From Vault', app: 'App', swap: 'Swap' };

function dayLabel(at: number): string {
  const d = new Date(at);
  const today = new Date();
  const y = new Date();
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
}

function itemAsset(i: ActivityItem): Asset {
  return { net: i.net, address: i.asset.endsWith(':native') ? null : i.asset.slice(i.asset.indexOf(':') + 1), symbol: i.symbol, name: i.symbol, decimals: i.decimals, icon: i.icon ?? undefined };
}

function isOut(kind: ActivityItem['kind']): boolean {
  return kind === 'sent' || kind === 'toVault' || kind === 'app' || kind === 'swap';
}

function labelOf(item: ActivityItem): string {
  if (item.kind === 'swap') return swapHeadline(item);
  return item.kind === 'app' ? (item.app ?? KIND_LABEL.app) : KIND_LABEL[item.kind];
}

function SwapRow({ item, onOpen, hide }: { item: ActivityItem; onOpen: (id: string) => void; hide: boolean }) {
  const s = item.swap as SwapNote;
  const got = BigInt(s.received ?? s.out);
  return (
    <motion.button type="button" layout="position" whileTap={{ scale: 0.985 }} onClick={() => onOpen(item.id)} className="flex w-full items-center gap-3.5 px-5 py-3 text-left active:bg-raised">
      <span className="relative h-[42px] w-[42px] shrink-0">
        <span className="absolute left-0 top-0 inline-flex">
          <AssetIcon asset={s.from} size={28} badge={false} />
        </span>
        <span className="absolute bottom-0 right-0 inline-flex rounded-full ring-2 ring-sheet">
          <AssetIcon asset={s.to} size={28} badge={false} />
        </span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[16px] font-semibold tracking-[-0.01em]">{labelOf(item)}</span>
        <span className="mt-0.5 flex items-center gap-1.5 text-[13.5px] text-ink-3">
          {item.status === 'pending' ? (
            <span className="inline-flex items-center gap-1.5 font-medium text-warn">
              <Spinner size={12} />
              {s.phase === 'moving' ? 'On its way' : 'Pending'}
            </span>
          ) : (
            <span className={cx('truncate', item.status === 'failed' && s.phase !== 'refunded' && 'font-medium text-down')}>{item.status === 'failed' && s.phase === 'failed' ? 'Failed' : `With ${s.name}`}</span>
          )}
        </span>
      </span>
      <span className="shrink-0 text-right">
        <span className={cx('block text-[16px] font-semibold tnum', item.status === 'done' && 'text-up')}>{hide ? '••••' : `${item.status === 'done' ? '+' : ''}${formatAmount(got, s.to.decimals)} ${s.to.symbol}`}</span>
        <span className="mt-0.5 block text-[13.5px] text-ink-3 tnum">{hide ? '••••' : `−${formatAmount(BigInt(item.amount), item.decimals)} ${item.symbol}`}</span>
      </span>
    </motion.button>
  );
}

export function ActivityRow({ item, onOpen, hide }: { item: ActivityItem; onOpen: (id: string) => void; hide: boolean }) {
  return item.kind === 'swap' && item.swap ? <SwapRow item={item} onOpen={onOpen} hide={hide} /> : <PlainRow item={item} onOpen={onOpen} hide={hide} />;
}

function PlainRow({ item, onOpen, hide }: { item: ActivityItem; onOpen: (id: string) => void; hide: boolean }) {
  const out = isOut(item.kind);
  const still = item.kind === 'app' && item.amount === '0';
  const a = useMemo(() => itemAsset(item), [item]);
  const n = network(item.net);
  return (
    <motion.button type="button" layout="position" whileTap={{ scale: 0.985 }} onClick={() => onOpen(item.id)} className="flex w-full items-center gap-3.5 px-5 py-3 text-left active:bg-raised">
      <span className="relative">
        <AssetIcon asset={a} size={42} badge={false} />
        <span className={cx('absolute -bottom-1 -right-1 inline-flex h-[20px] w-[20px] items-center justify-center rounded-full ring-2 ring-sheet', out ? 'bg-cta text-cta-ink' : 'bg-up text-white')}>
          {out ? <IconUpRight size={12} strokeWidth={2.6} /> : <IconDownLeft size={12} strokeWidth={2.6} />}
        </span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[16px] font-semibold tracking-[-0.01em]">{labelOf(item)}</span>
        <span className="mt-0.5 flex items-center gap-1.5 text-[13.5px] text-ink-3">
          {item.status === 'pending' ? (
            <span className="inline-flex items-center gap-1.5 font-medium text-warn">
              <Spinner size={12} />
              Pending
            </span>
          ) : item.status === 'failed' ? (
            <span className="font-medium text-down">Failed</span>
          ) : item.counterparty ? (
            <span className="truncate">{out ? 'To' : 'From'} {shortAddress(item.counterparty)}</span>
          ) : (
            <span className="truncate">{n?.name}</span>
          )}
        </span>
      </span>
      <span className="shrink-0 text-right">
        {still ? (
          <span className="block text-[13.5px] text-ink-3">No coins moved</span>
        ) : (
          <>
            <span className={cx('block text-[16px] font-semibold tnum', out ? '' : 'text-up')}>{hide ? '••••' : `${out ? '−' : '+'}${formatAmount(BigInt(item.amount), item.decimals)}`}</span>
            <span className="mt-0.5 block text-[13.5px] text-ink-3">{item.symbol}</span>
          </>
        )}
      </span>
    </motion.button>
  );
}

export function ItemSheet({ item, onClose }: { item: ActivityItem | null; onClose: () => void }) {
  const { prefs } = useWallet();
  const n = item ? network(item.net) : null;
  const out = item ? isOut(item.kind) : false;
  const still = item?.kind === 'app' && item.amount === '0';
  return (
    <Sheet open={Boolean(item)} onClose={onClose} title={item ? labelOf(item) : ''}>
      {item?.kind === 'swap' && item.swap ? (
        <div className="pt-1">
          <SwapSteps item={item} />
          <SwapAdvice item={item} />
          <p className="mt-3 text-center text-[13.5px] text-ink-3">{new Date(item.at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}</p>
        </div>
      ) : item && n && (
        <div>
          <div className="flex flex-col items-center pb-4 pt-2">
            <AssetIcon asset={itemAsset(item)} size={56} badge={false} />
            {still ? (
              <p className="mt-3 text-[24px] font-semibold tracking-[-0.025em]">No coins moved</p>
            ) : (
              <p className={cx('mt-3 text-[30px] font-semibold tracking-[-0.03em] tnum', out ? '' : 'text-up')}>
                {prefs.hideBalance ? '••••' : `${out ? '−' : '+'}${formatAmount(BigInt(item.amount), item.decimals)}`} <span className="text-ink-3">{item.symbol}</span>
              </p>
            )}
            <p className="mt-1 text-[14px] text-ink-3">{new Date(item.at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}</p>
          </div>
          <div className="divide-y divide-line rounded-2xl bg-raised px-4">
            <Detail label="Status">
              <span className={cx(item.status === 'done' ? 'text-up' : item.status === 'failed' ? 'text-down' : 'text-warn')}>{item.status === 'done' ? 'Completed' : item.status === 'failed' ? 'Failed' : 'Pending'}</span>
            </Detail>
            <Detail label="Network">
              <span className="inline-flex items-center gap-2">
                <NetBadge net={n.id} size={18} className="ring-0" />
                {n.name}
              </span>
            </Detail>
            {item.kind === 'app' && item.app && <Detail label="App">{item.app}</Detail>}
            {item.counterparty && (
              <Detail label={out ? 'To' : 'From'}>
                <span className="mono-addr text-[13.5px]">{shortAddress(item.counterparty, 10, 8)}</span>
              </Detail>
            )}
            {item.gasless && <Detail label="Network fee">Paid by Digamber</Detail>}
          </div>
          {item.hash && (
            <a href={txUrl(n, item.hash)} target="_blank" rel="noopener noreferrer" className="mt-4 inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-raised text-[15.5px] font-semibold hover:bg-sunken">
              View on explorer
              <IconExternal size={17} />
            </a>
          )}
        </div>
      )}
    </Sheet>
  );
}

export function ActivityTab() {
  const h = useHoldings();
  const { prefs } = useWallet();
  const [filter, setFilter] = useState<'all' | 'out' | 'in'>('all');
  const [open, setOpen] = useState<string | null>(null);
  const items = h.activity.filter((i) => (filter === 'all' ? true : filter === 'out' ? isOut(i.kind) : i.kind === 'received' || i.kind === 'fromVault'));
  const groups: Array<{ day: string; items: ActivityItem[] }> = [];
  for (const i of items) {
    const d = dayLabel(i.at);
    const last = groups[groups.length - 1];
    if (last && last.day === d) last.items.push(i);
    else groups.push({ day: d, items: [i] });
  }
  return (
    <div className="page bg-sheet">
      <div className="scroll">
        <div className="pt-safe">
          <div className="h-3" />
        </div>
        <div className="flex items-end justify-between px-5 pb-3 pt-6">
          <h1 className="text-[32px] font-semibold leading-none tracking-[-0.03em]">Activity</h1>
        </div>
        <div className="px-5 pb-2">
          <Segmented
            id="activity-filter"
            value={filter}
            onChange={setFilter}
            className="w-full"
            options={[
              { value: 'all', label: 'All' },
              { value: 'out', label: 'Sent' },
              { value: 'in', label: 'Received' },
            ]}
          />
        </div>
        {groups.length === 0 ? (
          <Empty icon={IconClock} title="Nothing here yet">
            Coins you send and receive with this wallet show up here.
          </Empty>
        ) : (
          groups.map((g) => (
            <section key={g.day} className="pt-3">
              <h2 className="px-5 pb-1 text-[13.5px] font-semibold text-ink-3">{g.day}</h2>
              {g.items.map((i) => (
                <ActivityRow key={i.id} item={i} onOpen={setOpen} hide={prefs.hideBalance} />
              ))}
            </section>
          ))
        )}
        <div className="h-36" />
      </div>
      <ItemSheet item={h.activity.find((i) => i.id === open) ?? null} onClose={() => setOpen(null)} />
    </div>
  );
}

const TABS: Array<{ id: Tab; label: string; icon: Icon }> = [
  { id: 'home', label: 'Wallet', icon: IconHome },
  { id: 'swap', label: 'Swap', icon: IconSwap },
  { id: 'activity', label: 'Activity', icon: IconClock },
  { id: 'settings', label: 'Settings', icon: IconGear },
];

function TabBar({ tab, onTab, pending }: { tab: Tab; onTab: (t: Tab) => void; pending: number }) {
  return (
    <nav aria-label="Main" className="pointer-events-none absolute inset-x-0 bottom-0 z-40 flex justify-center pb-[calc(env(safe-area-inset-bottom)+14px)]">
      <div className="glass pointer-events-auto flex items-center gap-1 rounded-full p-1.5">
        {TABS.map((t) => {
          const active = t.id === tab;
          return (
            <motion.button
              key={t.id}
              type="button"
              aria-current={active ? 'page' : undefined}
              whileTap={{ scale: 0.92 }}
              onClick={() => {
                if (!active) haptic('tick');
                onTab(t.id);
              }}
              className={cx('relative flex h-[52px] w-[80px] flex-col items-center justify-center gap-0.5 rounded-full text-[11.5px] font-semibold transition-colors', active ? 'text-ink' : 'text-ink-3 hover:text-ink-2')}
            >
              {active && <motion.span layoutId="tab-pill" transition={spring.ui} className="absolute inset-0 rounded-full bg-raised" />}
              <span className="relative">
                <t.icon size={22} strokeWidth={active ? 2.1 : 1.8} />
                {t.id === 'activity' && pending > 0 && <span className="absolute -right-1 -top-0.5 h-2 w-2 rounded-full bg-warn ring-2 ring-sheet" />}
              </span>
              <span className="relative">{t.label}</span>
            </motion.button>
          );
        })}
      </div>
    </nav>
  );
}

export function Tabs() {
  const { tab, setTab, push } = useNav();
  const h = useHoldings();
  const pending = h.activity.filter((i) => i.status === 'pending').length;
  useEffect(() => {
    const start = takeStart();
    if (start === 'swap') setTab('swap');
    else if (start === 'to-vault') push({ name: 'swap', toVault: true });
  }, [push, setTab]);
  const [firstTab] = useState(tab);
  const [switched, setSwitched] = useState(false);
  if (!switched && tab !== firstTab) setSwitched(true);
  return (
    <div className="absolute inset-0">
      <AnimatePresence>
        <motion.div key={tab} className="absolute inset-0" initial={switched || tab !== firstTab ? { opacity: 0, scale: 0.985 } : false} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}>
          {tab === 'home' ? <HomeTab /> : tab === 'swap' ? <SwapTab /> : tab === 'activity' ? <ActivityTab /> : <SettingsTab />}
        </motion.div>
      </AnimatePresence>
      <TabBar tab={tab} onTab={setTab} pending={pending} />
    </div>
  );
}

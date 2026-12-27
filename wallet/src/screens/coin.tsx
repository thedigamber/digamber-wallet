import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { VAULT_COIN, assetKey, priceId, sameAsset, type Asset } from '../chain/assets';
import { isClosed, mayGrow } from '../chain/ending';
import { formatAmount, formatPct, shortAddress } from '../chain/format';
import { addressUrl, fullName, mustNetwork, tokenUrl } from '../chain/networks';
import { api, type ChartRange } from '../app/api';
import { copyText } from '../app/clipboard';
import { useHoldings } from '../app/holdings';
import { useNav } from '../app/nav';
import { useWallet } from '../app/store';
import { AssetIcon, NetBadge, needsBadge } from '../ui/asset-icon';
import { PriceChart, type Point } from '../ui/chart';
import { EndingNote, useWayOut } from '../ui/ending';
import { IconBuy, IconExternal, IconMove, IconReceive, IconSend, IconSwap } from '../ui/icons';
import { Button, CopyButton, Detail, Page, Segmented, Skeleton, Tag, cx } from '../ui/kit';
import { spring } from '../ui/motion';
import { Rolling } from '../ui/number';
import { useCanBuy } from './buy';
import { ActivityRow, ItemSheet } from './home';

const chartCache = new Map<string, { at: number; points: Point[] }>();

function useChart(id: string | null, range: ChartRange): { points: Point[] | null; failed: boolean } {
  const key = `${id}|${range}`;
  const [state, setState] = useState<{ key: string; points: Point[] | null; failed: boolean }>(() => {
    const c = chartCache.get(key);
    return { key, points: c ? c.points : null, failed: false };
  });
  useEffect(() => {
    if (!id) return;
    let alive = true;
    const c = chartCache.get(key);
    if (c && Date.now() - c.at < 120_000) {
      setState({ key, points: c.points, failed: false });
      return;
    }
    setState((s) => (s.key === key ? s : { key, points: c ? c.points : null, failed: false }));
    api
      .chart(id, range)
      .then((r) => {
        if (!alive) return;
        const pts = (r.points || []).filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) && p[1] > 0);
        chartCache.set(key, { at: Date.now(), points: pts });
        setState({ key, points: pts, failed: pts.length < 2 });
      })
      .catch(() => alive && setState({ key, points: null, failed: true }));
    return () => {
      alive = false;
    };
  }, [id, range, key]);
  return state.key === key ? { points: state.points, failed: state.failed } : { points: null, failed: false };
}

const RANGE_LABEL: Record<ChartRange, string> = { '1D': 'today', '1W': 'past week', '1M': 'past month', '1Y': 'past year' };

function when(t: number, range: ChartRange): string {
  const d = new Date(t);
  if (range === '1D') return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  if (range === '1W') return d.toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: range === '1Y' ? 'numeric' : undefined });
}

export function Coin({ asset }: { asset: Asset }) {
  const h = useHoldings();
  const nav = useNav();
  const { prefs, addressOf } = useWallet();
  const n = mustNetwork(asset.net);
  const holding = h.holdingOf(asset);
  const raw = holding?.raw ?? 0n;
  const price = h.priceOf(asset);
  const pid = priceId(asset);
  const [range, setRange] = useState<ChartRange>('1D');
  const { points, failed } = useChart(price !== null ? pid : null, range);
  const [scrub, setScrub] = useState<Point | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const k = assetKey(asset);
  const items = useMemo(() => h.activity.filter((i) => i.asset === k), [h.activity, k]);
  const mine = addressOf(asset.net);
  const hide = prefs.hideBalance;
  const gone = isClosed(asset.net);
  const grows = mayGrow(asset.net);
  const wayOut = useWayOut(asset);
  const canBuy = useCanBuy(asset, h.ready && raw === 0n && grows);

  const first = points && points.length > 1 ? points[0][1] : null;
  const shown = scrub ? scrub[1] : price;
  const rangeChange = first !== null && shown !== null ? ((shown - first) / first) * 100 : range === '1D' ? h.change24Of(asset) : null;
  const usd = holding?.usd ?? null;

  return (
    <Page title={asset.symbol} onBack={nav.back} surface="sheet" revealTitle>
      <div className="px-5">
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={spring.soft} className="flex items-center gap-3.5 pt-1">
          <AssetIcon asset={asset} size={52} />
          <div className="min-w-0">
            <h1 className="truncate text-[22px] font-semibold leading-tight tracking-[-0.02em]">{asset.name}</h1>
            <div className="mt-1 flex items-center gap-1.5 text-[14px] text-ink-3">
              <span className="font-medium">{asset.symbol}</span>
              {asset.address ? <Tag>{fullName(n)}</Tag> : needsBadge(asset) ? <Tag>{n.name}</Tag> : null}
            </div>
          </div>
        </motion.div>
        <EndingNote net={asset.net} className="mt-5" />

        {price !== null ? (
          <section className="mt-6">
            <div className="text-[34px] font-semibold leading-none tracking-[-0.035em]">{shown !== null && <Rolling text={h.priceText(shown)} instant={Boolean(scrub)} />}</div>
            <div className="mt-2 flex h-5 items-center gap-2 text-[14.5px] tnum">
              {rangeChange !== null && <span className={cx('font-semibold', rangeChange > 0.005 ? 'text-up' : rangeChange < -0.005 ? 'text-down' : 'text-ink-3')}>{formatPct(rangeChange)}</span>}
              <span className="text-ink-3">{scrub ? when(scrub[0], range) : RANGE_LABEL[range]}</span>
            </div>
            <div className="-mx-5 mt-4">
              <AnimatePresence mode="wait" initial={false}>
                {points && points.length > 1 ? (
                  <motion.div key="c" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                    <PriceChart points={points} onScrub={setScrub} version={range} />
                  </motion.div>
                ) : failed ? (
                  <motion.div key="f" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex h-[180px] items-center justify-center text-[14px] text-ink-3">
                    Price history is not available right now.
                  </motion.div>
                ) : (
                  <motion.div key="l" exit={{ opacity: 0 }} className="px-5">
                    <Skeleton className="h-[180px] w-full rounded-2xl" />
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
            <Segmented
              id="chart-range"
              value={range}
              onChange={setRange}
              className="mt-3 w-full"
              small
              options={(['1D', '1W', '1M', '1Y'] as ChartRange[]).map((r) => ({ value: r, label: r }))}
            />
          </section>
        ) : gone ? null : (
          <p className="mt-6 rounded-2xl bg-raised px-4 py-3.5 text-[14.5px] leading-[1.5] text-ink-2">We do not have a price for this coin yet. Your balance is still correct.</p>
        )}

        <section className="mt-6 rounded-[22px] bg-raised p-4">
          <p className="text-[13.5px] font-medium text-ink-3">{gone ? 'Your last known balance' : 'Your balance'}</p>
          <div className="mt-1.5 flex items-end justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-[24px] font-semibold tracking-[-0.02em] tnum">{hide ? '••••••' : usd !== null ? h.money(usd) : `${formatAmount(raw, asset.decimals)} ${asset.symbol}`}</p>
              {(hide || usd !== null) && <p className="mt-0.5 truncate text-[14.5px] text-ink-3 tnum">{hide ? '••••' : `${formatAmount(raw, asset.decimals)} ${asset.symbol}`}</p>}
            </div>
          </div>
          {!gone && !grows && (
            <div className="mt-4 space-y-2.5">
              {wayOut && (
                <Button size="md" icon={IconSwap} onClick={() => nav.push({ name: 'swap', from: asset, to: wayOut })}>
                  Move to {mustNetwork(wayOut.net).name}
                </Button>
              )}
              <Button size="md" kind={wayOut ? 'secondary' : 'primary'} icon={IconSend} className={wayOut ? 'bg-sheet' : ''} onClick={() => nav.push({ name: 'send', asset })}>
                Send
              </Button>
            </div>
          )}
          {grows && (
            <>
              <div className="mt-4 grid grid-cols-2 gap-2.5">
                {canBuy ? (
                  <Button size="md" icon={IconBuy} onClick={() => nav.push({ name: 'buy', coin: asset })}>
                    Buy
                  </Button>
                ) : (
                  <Button size="md" icon={IconSend} onClick={() => nav.push({ name: 'send', asset })}>
                    Send
                  </Button>
                )}
                <Button size="md" kind="secondary" icon={IconReceive} className="bg-sheet" onClick={() => nav.push({ name: 'receive', asset })}>
                  Receive
                </Button>
              </div>
              <Button size="md" kind="secondary" icon={IconSwap} className="mt-2.5 bg-sheet" onClick={() => nav.push(raw > 0n ? { name: 'swap', from: asset } : { name: 'swap', to: asset })}>
                Swap
              </Button>
              {sameAsset(asset, VAULT_COIN) && (
                <Button size="md" kind="secondary" icon={IconMove} className="mt-2.5 bg-sheet" onClick={() => nav.push({ name: 'transfer' })}>
                  Move to or from Vault
                </Button>
              )}
            </>
          )}
        </section>

        <section className="mt-6">
          <h2 className="pb-1 text-[17px] font-semibold tracking-[-0.01em]">About</h2>
          <div className="divide-y divide-line">
            <Detail label="Network">
              <span className="inline-flex items-center gap-2">
                <NetBadge net={n.id} size={18} className="ring-0" />
                {n.name}
              </span>
            </Detail>
            {asset.address && (
              <Detail label="Contract">
                <span className="inline-flex items-center gap-1.5">
                  <span className="mono-addr text-[13.5px]">{shortAddress(asset.address, 6, 6)}</span>
                  <CopyButton kind="plain" className="h-8 w-8" onCopy={() => copyText(asset.address as string)} label="Copy contract address" />
                </span>
              </Detail>
            )}
            {mine && (
              <a href={asset.address ? tokenUrl(n, asset.address) : addressUrl(n, mine)} target="_blank" rel="noopener noreferrer" className="flex items-center justify-between py-3.5 text-[15px] font-medium hover:text-ink-2">
                View on explorer
                <IconExternal size={17} className="text-ink-3" />
              </a>
            )}
          </div>
        </section>

        <section className="mt-5">
          <h2 className="pb-1 text-[17px] font-semibold tracking-[-0.01em]">Activity</h2>
          {items.length === 0 ? (
            <p className="py-6 text-center text-[14.5px] text-ink-3">No {asset.symbol} activity in this wallet yet.</p>
          ) : (
            <div className="-mx-5">
              {items.slice(0, 30).map((i) => (
                <ActivityRow key={i.id} item={i} onOpen={setOpen} hide={hide} />
              ))}
            </div>
          )}
        </section>
      </div>
      <ItemSheet item={items.find((i) => i.id === open) ?? null} onClose={() => setOpen(null)} />
    </Page>
  );
}

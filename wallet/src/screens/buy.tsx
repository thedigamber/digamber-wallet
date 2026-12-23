import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { assetKey, networkOf, sameAsset, type Asset } from '../chain/assets';
import { shortAddress } from '../chain/format';
import { nativeCapsNow } from '../app/bridge';
import { copyText } from '../app/clipboard';
import { useHoldings } from '../app/holdings';
import { useNav } from '../app/nav';
import { useWallet } from '../app/store';
import { onBought } from '../ramp/bought';
import { countryName, inText, moneyFor, toUsd, type BuyCoin, type Market, type Money, type RampInfo, type Way } from '../ramp/market';
import { deviceKind, openBeside, ownApp, payInside, paysInside } from '../ramp/open';
import { hasPage, pageOffers, type PageOffer } from '../ramp/pages';
import { QuoteError, askOffers, openCheckout, type LiveOffer, type QuoteAsk } from '../ramp/quotes';
import { cash, cashSign, cleanDigits, coinsText, groupDigits, inSentence, listed } from '../ramp/text';
import { useRamp } from '../ramp/use';
import { AssetIcon, CompanyMark, NetBadge } from '../ui/asset-icon';
import { CoinRow, CoinSearch, ListTitle, coinMatches } from '../ui/coin-row';
import { IconExternal, IconReceive, IconRefresh } from '../ui/icons';
import { Button, CopyButton, Detail, Notice, Page, Sheet, Skeleton, Tag, cx, useToast } from '../ui/kit';
import { haptic, spring } from '../ui/motion';

const POPULAR = 14;
const FIRST_LOT = 48;
const REFRESH_MS = 45_000;

export function RampTrouble({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="mt-14 px-8 text-center">
      <p className="text-[15px] leading-[1.55] text-ink-2">This page could not be loaded. Check your internet connection.</p>
      <Button kind="secondary" size="md" full={false} icon={IconRefresh} className="mt-4" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

export function RampClosed({ country, side }: { country: string | null; side: 'buy' | 'sell' }) {
  const { push } = useNav();
  return (
    <div className="mt-12 px-6 text-center">
      <h2 className="text-[20px] font-semibold tracking-[-0.02em]">
        {side === 'buy' ? 'Buying' : 'Selling'} is not open {country ? `in ${inText(countryName(country))}` : 'where you are'} yet
      </h2>
      <p className="mx-auto mt-2 max-w-[34ch] text-[15px] leading-[1.55] text-ink-2">You can still receive crypto from anyone and send it anywhere.</p>
      <Button kind="secondary" size="md" full={false} icon={IconReceive} className="mt-5" onClick={() => push({ name: 'receive' })}>
        Receive
      </Button>
    </div>
  );
}

export function ListSkeleton() {
  return (
    <div className="px-5 pt-3" aria-busy="true">
      {Array.from({ length: 7 }, (_, i) => (
        <div key={i} className="flex items-center gap-3.5 py-3">
          <Skeleton className="h-10 w-10 rounded-full" />
          <div className="flex-1">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="mt-2 h-3.5 w-36" />
          </div>
        </div>
      ))}
    </div>
  );
}

function wayWorks(way: Way): boolean {
  const kind = deviceKind();
  if (way.code === 'APPLE_PAY' || way.label === 'Apple Pay') return kind === 'apple';
  if (way.code === 'GOOGLE_PAY' || way.label === 'Google Pay') return ownApp() ? nativeCapsNow()?.gpay === true : kind !== 'apple';
  return true;
}

export function waysFor(market: Market, coin: BuyCoin, inside: boolean): Way[] {
  return market.ways.filter((w) => {
    if (!wayWorks(w)) return false;
    const live = Boolean(w.code) && Boolean(coin.live) && (w.code !== 'ACH' || coin.stripe);
    return live || hasPage(market, coin, w.label, inside);
  });
}

function buyable(info: RampInfo): BuyCoin[] {
  const { market } = info;
  if (!market) return [];
  const inside = paysInside();
  return info.coins.filter((c) => waysFor(market, c, inside).length > 0);
}

export function useCanBuy(asset: Asset, wanted: boolean): boolean {
  const { info } = useRamp(wanted);
  const market = info?.market;
  if (!wanted || !info || !market) return false;
  const coin = info.coins.find((c) => sameAsset(c.asset, asset));
  return Boolean(coin && waysFor(market, coin, paysInside()).length);
}

export function Buy() {
  const { back, push } = useNav();
  const h = useHoldings();
  const { info, failed, retry } = useRamp();
  const [q, setQ] = useState('');
  const [all, setAll] = useState(false);
  const coins = useMemo(() => (info ? buyable(info) : []), [info]);
  const open = (a: Asset) => {
    haptic('tick');
    push({ name: 'buy', coin: a });
  };
  const byKey = useMemo(() => new Map(coins.map((c) => [c.key, c])), [coins]);
  const mine = h.holdings.filter((x) => x.raw > 0n && byKey.has(x.key)).map((x) => x.asset);
  const mineKeys = new Set(mine.map(assetKey));
  const found = q.trim() ? coins.filter((c) => coinMatches(c.asset, q)) : null;
  const popular = coins.slice(0, POPULAR).filter((c) => !mineKeys.has(c.key));
  const rest = coins.slice(POPULAR).filter((c) => !mineKeys.has(c.key));
  const shown = all ? rest : rest.slice(0, FIRST_LOT - POPULAR);

  return (
    <Page title="Buy" onBack={back} large surface="sheet">
      {failed && !info ? (
        <RampTrouble onRetry={retry} />
      ) : !info ? (
        <ListSkeleton />
      ) : !coins.length ? (
        <RampClosed country={info.country} side="buy" />
      ) : (
        <>
          <CoinSearch value={q} onChange={setQ} />
          {found ? (
            found.length ? (
              found.map((c, i) => <CoinRow key={c.key} asset={c.asset} i={i} onPick={open} />)
            ) : (
              <p className="px-8 py-12 text-center text-[15px] leading-[1.55] text-ink-3">No coin called “{q.trim()}” can be bought here.</p>
            )
          ) : (
            <>
              {mine.length > 0 && <ListTitle>Your coins</ListTitle>}
              {mine.map((a, i) => (
                <CoinRow key={assetKey(a)} asset={a} i={i} onPick={open} />
              ))}
              <ListTitle>Popular</ListTitle>
              {popular.map((c, i) => (
                <CoinRow key={c.key} asset={c.asset} i={i + mine.length} onPick={open} />
              ))}
              {shown.length > 0 && <ListTitle>More coins</ListTitle>}
              {shown.map((c) => (
                <CoinRow key={c.key} asset={c.asset} i={14} onPick={open} />
              ))}
              {shown.length < rest.length && (
                <div className="px-5 pt-3">
                  <Button kind="secondary" size="md" onClick={() => setAll(true)}>
                    Show all {coins.length} coins
                  </Button>
                </div>
              )}
            </>
          )}
        </>
      )}
    </Page>
  );
}

const lastAmount = new Map<string, string>();
const lastWay = new Map<string, string>();

function AmountField({ currency, value, onChange, trouble }: { currency: string; value: string; onChange: (v: string) => void; trouble: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  const caret = useRef<number | null>(null);
  const sign = cashSign(currency);
  const shown = groupDigits(value, currency);
  const size = shown.length > 11 ? 'text-[36px]' : shown.length > 8 ? 'text-[44px]' : 'text-[54px]';
  useEffect(() => {
    const el = ref.current;
    if (!el || caret.current === null) return;
    const at = Math.max(0, el.value.length - caret.current);
    caret.current = null;
    if (document.activeElement === el) el.setSelectionRange(at, at);
  });
  const mark = <span className="text-[0.6em] font-semibold text-ink-3">{sign.text}</span>;
  return (
    <label className={cx('flex w-full cursor-text items-baseline justify-center gap-1.5 font-semibold leading-none tracking-[-0.035em] tnum transition-colors', size, trouble ? 'text-down' : 'text-ink')}>
      {sign.before && mark}
      <span className="relative -mx-[0.05em] inline-block max-w-[78vw] px-[0.05em]">
        <span aria-hidden="true" className="invisible whitespace-pre">
          {shown || '0'}
        </span>
        <input
          ref={ref}
          value={shown}
          onChange={(e) => {
            const el = e.currentTarget;
            const at = el.selectionStart ?? el.value.length;
            const point = (e.nativeEvent as InputEvent).data === ',' && el.value[at - 1] === ',';
            caret.current = el.value.length - at;
            onChange(cleanDigits(point ? `${el.value.slice(0, at - 1)}.${el.value.slice(at)}` : el.value));
          }}
          inputMode="decimal"
          enterKeyHint="done"
          autoComplete="off"
          aria-label={`Amount in ${currency}`}
          placeholder="0"
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
          className="absolute inset-0 h-full w-full bg-transparent p-0 text-center outline-none placeholder:text-ink-3/60"
        />
      </span>
      {!sign.before && mark}
    </label>
  );
}

function Pills({ items, value, onPick, label }: { items: string[]; value: string | null; onPick: (v: string) => void; label: string }) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    row.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [value]);
  return (
    <div ref={row} role="radiogroup" aria-label={label} className="no-scrollbar -mx-5 flex gap-2 overflow-x-auto px-5 py-0.5">
      {items.map((m) => {
        const on = m === value;
        return (
          <motion.button
            key={m}
            type="button"
            role="radio"
            aria-checked={on}
            whileTap={{ scale: 0.95 }}
            transition={spring.tap}
            onClick={() => {
              haptic('tick');
              onPick(m);
            }}
            className={cx('inline-flex h-11 shrink-0 items-center rounded-full px-4 text-[14.5px] font-semibold tracking-[-0.005em] transition-colors', on ? 'bg-cta text-cta-ink' : 'bg-sheet text-ink hover:bg-raised')}
          >
            {m}
          </motion.button>
        );
      })}
    </div>
  );
}

function OfferRow({ name, sub, right, below, onOpen, label, i }: { name: string; sub: string; right: ReactNode; below?: ReactNode; onOpen: () => void; label: string; i: number }) {
  return (
    <motion.button
      type="button"
      layout="position"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...spring.soft, delay: i * 0.03 }}
      whileTap={{ scale: 0.985 }}
      onClick={onOpen}
      aria-label={label}
      className="flex w-full items-center gap-3.5 px-4 py-3.5 text-left transition-colors hover:bg-raised/60 [&+&]:border-t [&+&]:border-line"
    >
      <CompanyMark name={name} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[16px] font-semibold tracking-[-0.01em]">{name}</span>
        <span className="mt-0.5 block truncate text-[13.5px] text-ink-3">{sub}</span>
      </span>
      <span className="shrink-0 text-right">
        <span className="block text-[16px] font-semibold tracking-[-0.01em] tnum">{right}</span>
        {below && <span className="mt-0.5 block text-[13px] text-ink-3 tnum">{below}</span>}
      </span>
    </motion.button>
  );
}

function limitText(e: QuoteError, market: Market, money: Money, way: string): string {
  if (e.kind === 'offline') return 'The offers could not be loaded. Check your internet connection.';
  if (e.kind === 'busy') return 'The companies are not answering right now. Try again in a moment.';
  if (e.kind === 'none') return `No company takes ${inSentence(way)} for this amount right now. Try another amount or another way to pay.`;
  const limit = e.limit ? (e.limit.currency === market.currency ? e.limit.amount : e.limit.currency === 'USD' ? e.limit.amount * money.rate : null) : null;
  if (limit === null) return e.kind === 'low' ? 'This amount is too small. Try a bigger one.' : 'This amount is too big. Try a smaller one.';
  const step = 10 ** Math.max(0, Math.floor(Math.log10(limit)) - 1);
  return e.kind === 'low' ? `The smallest amount is about ${cash(Math.ceil(limit / step) * step, market.currency)}.` : `The biggest amount is about ${cash(Math.floor(limit / step) * step, market.currency)}.`;
}

interface Found {
  offers: LiveOffer[];
  trouble: QuoteError | null;
}

async function gather(asks: QuoteAsk[], signal: AbortSignal, fresh: boolean): Promise<Found> {
  const got = await Promise.allSettled(asks.map((a) => askOffers(a, signal, fresh)));
  const offers: LiveOffer[] = [];
  for (const r of got) if (r.status === 'fulfilled') for (const o of r.value) if (!offers.some((x) => x.by === o.by)) offers.push(o);
  if (offers.length) return { offers: offers.sort((a, b) => b.get - a.get), trouble: null };
  const errors = got.map((r) => (r.status === 'rejected' && r.reason instanceof QuoteError ? r.reason : new QuoteError('busy')));
  return { offers, trouble: errors.find((e) => e.kind === 'low' || e.kind === 'high') ?? errors[0] };
}

type Chosen = { kind: 'live'; offer: LiveOffer; ask: QuoteAsk } | { kind: 'page'; offer: PageOffer };

function PaySheet({ chosen, coin, way, address, onEnd }: { chosen: Chosen; coin: BuyCoin; way: string; address: string; onEnd: () => void }) {
  const h = useHoldings();
  const { reset } = useNav();
  const toast = useToast();
  const { offer } = chosen;
  const { asset } = coin;
  const net = networkOf(asset);
  const [url, setUrl] = useState<string | null>(chosen.kind === 'page' ? chosen.offer.url : null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const [stage, setStage] = useState<'review' | 'paying'>('review');
  const inside = paysInside();

  useEffect(() => {
    if (chosen.kind !== 'live') return;
    let alive = true;
    setTrouble(null);
    openCheckout(chosen.ask, chosen.offer).then(
      (u) => alive && setUrl(u),
      (e) => alive && setTrouble(e instanceof QuoteError && e.kind === 'offline' ? 'The page could not be opened. Check your internet connection.' : `${chosen.offer.name} is not answering right now. Try again, or pick another company.`),
    );
    return () => {
      alive = false;
    };
  }, [chosen, tries]);

  const finish = () => {
    onEnd();
    reset({ name: 'tabs' });
    h.refresh().catch(() => undefined);
  };
  const ended = (well: boolean) => {
    if (well) {
      toast.show(`Order placed. Your ${asset.symbol} comes by itself.`, 'success');
      finish();
    } else {
      setTrouble(`${offer.name} says the payment did not go through. Try again, or pick another company.`);
      setStage('review');
    }
  };
  const latest = useRef(ended);
  latest.current = ended;
  useEffect(() => (stage === 'paying' ? onBought((well) => latest.current(well)) : undefined), [stage]);
  const started = () => {
    haptic('tick');
    if (!h.isEnabled(asset)) h.setEnabled(asset, true).catch(() => undefined);
    setStage('paying');
  };
  const go = async () => {
    if (!url) return;
    started();
    const end = await payInside({ url, name: offer.name, address, fill: chosen.kind === 'page' ? chosen.offer.fill : null });
    if (end === 'done') ended(true);
    else if (end === 'refused') ended(false);
    else if (end === 'failed') window.open(url, '_blank', 'noopener,noreferrer');
  };

  if (stage === 'paying') {
    return (
      <div className="pb-1 text-center">
        <div className="relative mx-auto mt-3 flex h-24 w-24 items-center justify-center">
          <span className="ring-pulse absolute inset-0 rounded-full bg-ink/10" />
          <AssetIcon asset={asset} size={64} />
        </div>
        <h3 className="mt-6 text-[22px] font-semibold tracking-[-0.02em]">Pay on {offer.name}</h3>
        <p className="mx-auto mt-2 max-w-[34ch] text-[15px] leading-[1.55] text-ink-2">Your {asset.symbol} comes to this wallet by itself after you pay, usually within minutes.</p>
        <Button className="mt-7" onClick={finish}>
          Done
        </Button>
        {url && (
          <Button kind="secondary" className="mt-2.5" onClick={() => (inside ? go() : openBeside(url) || window.open(url, '_blank', 'noopener,noreferrer'))}>
            Open {offer.name} again
          </Button>
        )}
      </div>
    );
  }

  const pay = cash(offer.pay, offer.currency);
  return (
    <div>
      <div className="flex items-center gap-4">
        <AssetIcon asset={asset} size={52} />
        <div className="min-w-0">
          <p className="truncate text-[28px] font-semibold leading-tight tracking-[-0.03em] tnum">{chosen.kind === 'live' ? `${coinsText(chosen.offer.get)} ${asset.symbol}` : pay}</p>
          <p className="mt-0.5 text-[15px] text-ink-2 tnum">{chosen.kind === 'live' ? `for ${pay} by ${inSentence(way)}` : `for ${asset.symbol}, by ${inSentence(way)}`}</p>
        </div>
      </div>
      <div className="mt-5 divide-y divide-line rounded-2xl bg-raised px-4">
        {chosen.kind === 'live' && chosen.offer.fee !== null && <Detail label="Fee, already included">{cash(chosen.offer.fee, offer.currency)}</Detail>}
        {chosen.kind === 'page' && <Detail label="Price and fee">On their page</Detail>}
        <Detail label="Network">
          <span className="inline-flex items-center gap-2">
            <NetBadge net={net.id} size={18} className="ring-0" />
            {net.name}
          </span>
        </Detail>
        <Detail label="Comes to this wallet" className="items-center">
          <span className="inline-flex items-center gap-1">
            <span className="mono-addr whitespace-nowrap text-[13.5px]">{shortAddress(address)}</span>
            <CopyButton kind="plain" className="-my-2 h-9 w-9" onCopy={() => copyText(address)} label="Copy your address" />
          </span>
        </Detail>
      </div>
      {trouble ? (
        <>
          <Notice tone="warn" className="mt-4">
            {trouble}
          </Notice>
          <Button
            kind="secondary"
            icon={IconRefresh}
            className="mt-4"
            onClick={() => {
              setTrouble(null);
              if (chosen.kind === 'live') setUrl(null);
              setTries((n) => n + 1);
            }}
          >
            Try again
          </Button>
        </>
      ) : inside || !url ? (
        <Button className="mt-6" loading={!url} onClick={go}>
          Continue to {offer.name}
        </Button>
      ) : (
        <motion.a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          whileTap={{ scale: 0.97 }}
          transition={spring.tap}
          onClick={(e) => {
            if (openBeside(url)) e.preventDefault();
            started();
          }}
          className="mt-6 inline-flex h-[54px] w-full items-center justify-center gap-2 whitespace-nowrap rounded-full bg-cta px-4 text-[16.5px] font-semibold tracking-[-0.005em] text-cta-ink max-[350px]:text-[15.5px]"
        >
          Continue to {offer.name}
          <IconExternal size={18} strokeWidth={2} />
        </motion.a>
      )}
      <p className="mx-auto mt-4 max-w-[42ch] text-center text-[13px] leading-[1.5] text-ink-3">
        {chosen.kind === 'page' && chosen.offer.compares ? 'You choose a company on their page. It takes your payment and sends the coins.' : `${offer.name} takes your payment and sends the coins.`} The first time, they may ask for your ID.
      </p>
    </div>
  );
}

function AppHint({ market, coin, shown }: { market: Market; coin: BuyCoin; shown: Way[] }) {
  const { config } = useWallet();
  const kind = deviceKind();
  if (ownApp() || !config?.vaultUrl || (kind !== 'android' && kind !== 'windows')) return null;
  const have = new Set(shown.map((w) => w.label));
  const more = waysFor(market, coin, true).filter((w) => !have.has(w.label)).map((w) => w.label);
  if (!more.length) return null;
  return (
    <a href={`${config.vaultUrl}/download`} target="_blank" rel="noopener noreferrer" className="mt-4 flex items-center gap-3 rounded-[22px] bg-sheet px-4 py-3.5 text-[14.5px] leading-[1.45] text-ink-2 hover:bg-raised">
      <span className="min-w-0 flex-1">
        Our {kind === 'android' ? 'Android' : 'Windows'} app also takes <span className="font-semibold text-ink">{listed(more.slice(0, 3).map(inSentence), 'and')}</span>.
      </span>
      <IconExternal size={17} className="shrink-0 text-ink-3" />
    </a>
  );
}

function Offers({ info, market, coin }: { info: RampInfo; market: Market; coin: BuyCoin }) {
  const { addressOf } = useWallet();
  const inside = paysInside();
  const { asset } = coin;
  const address = addressOf(asset.net) || '';
  const money = moneyFor(info, market.currency);
  const ways = useMemo(() => waysFor(market, coin, inside), [market, coin, inside]);
  const [text, setText] = useState(() => lastAmount.get(market.currency) ?? String(money.start));
  const [picked, setPicked] = useState<string | null>(() => lastWay.get(market.code) ?? null);
  const [found, setFound] = useState<Found>({ offers: [], trouble: null });
  const [busy, setBusy] = useState(true);
  const [tick, setTick] = useState(0);
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [opened, setOpened] = useState(false);
  const amount = Number(text) || 0;
  const way = ways.find((w) => w.label === picked) ?? ways[0];
  const live = Boolean(way?.code) && Boolean(coin.live) && (way.code !== 'ACH' || coin.stripe);
  const usd = toUsd(amount, market.currency, money);
  const asks = useMemo<QuoteAsk[]>(() => {
    if (!live || amount <= 0) return [];
    const own: QuoteAsk = { country: market.code, currency: market.currency, amount, coin: coin.live, address, way: way.code };
    return market.usd && ['CREDIT_DEBIT_CARD', 'APPLE_PAY', 'GOOGLE_PAY'].includes(way.code) ? [own, { ...own, currency: 'USD', amount: usd }] : [own];
  }, [live, amount, market, coin.live, address, way, usd]);

  useEffect(() => {
    lastAmount.set(market.currency, text);
  }, [market.currency, text]);

  useEffect(() => {
    if (!asks.length) {
      setFound({ offers: [], trouble: null });
      setBusy(false);
      return;
    }
    const stop = new AbortController();
    setBusy(true);
    const timer = window.setTimeout(() => {
      gather(asks, stop.signal, tick > 0).then(
        (r) => {
          if (stop.signal.aborted) return;
          setFound(r);
          setBusy(false);
        },
        () => undefined,
      );
    }, 420);
    return () => {
      window.clearTimeout(timer);
      stop.abort();
    };
  }, [asks, tick]);

  useEffect(() => {
    if (opened || !asks.length) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') setTick((n) => n + 1);
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [opened, asks.length]);

  const pages = way && amount > 0 ? pageOffers({ market, coin, way: way.label, amount, money, address }, inside) : [];
  const show = (c: Chosen) => {
    haptic('tick');
    setChosen(c);
    setOpened(true);
  };
  const { offers, trouble } = found;
  const top = offers[0]?.get ?? 0;
  const wrong = !busy && !offers.length && trouble !== null && (trouble.kind === 'low' || trouble.kind === 'high');

  return (
    <div className="px-5">
      <div className="flex items-center justify-center gap-2 text-[14px] text-ink-2">
        <AssetIcon asset={asset} size={24} badge={false} />
        <span className="font-medium">{asset.symbol}</span>
        <span className="text-ink-3">on {networkOf(asset).name}</span>
      </div>
      <div className="mt-7">
        <AmountField currency={market.currency} value={text} onChange={setText} trouble={wrong} />
      </div>
      <div className="mt-6 flex justify-center gap-2">
        {money.chips.map((n) => {
          const on = amount === n;
          return (
            <motion.button
              key={n}
              type="button"
              whileTap={{ scale: 0.95 }}
              transition={spring.tap}
              aria-pressed={on}
              onClick={() => {
                haptic('tick');
                setText(String(n));
              }}
              className={cx('h-10 min-w-0 rounded-full px-3 text-[13.5px] font-semibold tnum transition-colors', on ? 'bg-ink/10 text-ink' : 'text-ink-2 hover:bg-ink/5')}
            >
              {cash(n, market.currency)}
            </motion.button>
          );
        })}
      </div>

      <h2 className="mt-7 pb-2.5 text-[13.5px] font-medium text-ink-3">Pay with</h2>
      <Pills
        items={ways.map((w) => w.label)}
        value={way?.label ?? null}
        label="Pay with"
        onPick={(m) => {
          lastWay.set(market.code, m);
          setPicked(m);
        }}
      />

      {live && amount > 0 && (
        <>
          <div className="mt-7 flex items-center justify-between pb-2.5">
            <h2 className="text-[13.5px] font-medium text-ink-3">You get</h2>
            {offers.length > 0 && <span className="text-[13px] text-ink-3">{busy ? 'Updating' : 'Live prices'}</span>}
          </div>
          <div aria-live="polite" aria-busy={busy}>
            <AnimatePresence mode="wait" initial={false}>
              {offers.length > 0 ? (
                <motion.div key={`${way.code}`} initial={{ opacity: 0 }} animate={{ opacity: busy ? 0.55 : 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} className="overflow-hidden rounded-[24px] bg-sheet">
                  {offers.map((o, i) => {
                    const less = top > 0 ? ((top - o.get) / top) * 100 : 0;
                    const other = o.currency !== market.currency;
                    return (
                      <OfferRow
                        key={o.by}
                        i={i}
                        name={o.name}
                        sub={other ? `Charged as ${cash(o.pay, o.currency)}` : o.fee !== null ? `Fee ${cash(o.fee, o.currency)} included` : 'Fee included'}
                        right={`${coinsText(o.get)} ${asset.symbol}`}
                        below={i === 0 && offers.length > 1 ? <Tag className="bg-up/12 text-up">Best price</Tag> : less >= 0.05 ? `${less.toFixed(1)}% less` : null}
                        label={`${o.name}: ${coinsText(o.get)} ${asset.symbol} for ${cash(o.pay, o.currency)}`}
                        onOpen={() => {
                          const ask = asks.find((a) => a.currency === o.currency);
                          if (ask) show({ kind: 'live', offer: o, ask });
                        }}
                      />
                    );
                  })}
                </motion.div>
              ) : busy ? (
                <motion.div key="wait" exit={{ opacity: 0 }} transition={{ duration: 0.1 }}>
                  <Skeleton className="h-[136px] w-full rounded-[24px]" />
                </motion.div>
              ) : trouble ? (
                <motion.div key="none" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="rounded-[24px] bg-sheet p-5">
                  <p className="text-[15px] leading-[1.55] text-ink-2">{limitText(trouble, market, money, way.label)}</p>
                  {(trouble.kind === 'offline' || trouble.kind === 'busy') && (
                    <Button kind="secondary" size="md" full={false} icon={IconRefresh} className="mt-4" onClick={() => setTick((n) => n + 1)}>
                      Try again
                    </Button>
                  )}
                </motion.div>
              ) : null}
            </AnimatePresence>
          </div>
        </>
      )}

      {pages.length > 0 && (
        <>
          <h2 className="mt-7 pb-2.5 text-[13.5px] font-medium text-ink-3">{live ? 'More companies' : 'Companies'}</h2>
          <div className="overflow-hidden rounded-[24px] bg-sheet">
            {pages.map((p, i) => (
              <OfferRow
                key={p.id}
                i={i}
                name={p.name}
                sub={p.about || `Pay by ${inSentence(way.label)}`}
                right={<span className="text-[14px] font-medium text-ink-2">See price</span>}
                label={`${p.name}. ${p.about || `Pay by ${inSentence(way.label)}`}. The price is on their page`}
                onOpen={() => show({ kind: 'page', offer: p })}
              />
            ))}
          </div>
        </>
      )}

      {market.strict && (
        <Notice tone="warn" className="mt-5">
          {countryName(market.code)} limits crypto by law. Check the rules before you go on.
        </Notice>
      )}
      <AppHint market={market} coin={coin} shown={ways} />
      <p className="mt-5 text-[13px] leading-[1.55] text-ink-3">These companies are separate from Digamber and have their own terms. They charge you, and they send the coins to your address.</p>

      <Sheet open={opened} onClose={() => setOpened(false)} title={chosen ? `Buy with ${chosen.offer.name}` : ''}>
        {chosen && way && <PaySheet key={`${chosen.offer.name}:${chosen.offer.pay}`} chosen={chosen} coin={coin} way={way.label} address={address} onEnd={() => setOpened(false)} />}
      </Sheet>
    </div>
  );
}

export function BuyCoinPage({ coin: asset }: { coin: Asset }) {
  const { back } = useNav();
  const { info, failed, retry } = useRamp();
  const coin = info?.coins.find((c) => sameAsset(c.asset, asset));
  const market = info?.market ?? null;
  const works = Boolean(info && market && coin && waysFor(market, coin, paysInside()).length);
  return (
    <Page title={`Buy ${asset.symbol}`} onBack={back}>
      {failed && !info ? (
        <RampTrouble onRetry={retry} />
      ) : !info ? (
        <div className="px-5 pt-16" aria-busy="true">
          <Skeleton className="mx-auto h-14 w-44" />
          <Skeleton className="mt-14 h-11 w-full rounded-full" />
          <Skeleton className="mt-9 h-[136px] w-full rounded-[24px]" />
        </div>
      ) : works && market && coin ? (
        <Offers info={info} market={market} coin={coin} />
      ) : (
        <RampClosed country={info.country} side="buy" />
      )}
    </Page>
  );
}

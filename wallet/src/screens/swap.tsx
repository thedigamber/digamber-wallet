import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { VAULT_COIN, cleanAsset, nativeOf, sameAsset, type Asset } from '../chain/assets';
import { isClosed, mayGrow } from '../chain/ending';
import { formatAmount, parseAmount, shortAddress, toDecimal, toNumber, trimDecimal } from '../chain/format';
import { mustNetwork, network, txUrl } from '../chain/networks';
import { SendError } from '../chain/engine';
import { normalizeAddress } from '../chain/uri';
import { itemFor, type ActivityItem } from '../app/activity';
import { api, type VaultInfo } from '../app/api';
import { readClipboard } from '../app/clipboard';
import { useHoldings } from '../app/holdings';
import { useNav } from '../app/nav';
import { useWallet } from '../app/store';
import { throughHub } from '../swap/hub';
import { swapMax } from '../swap/max';
import type { Board, Priced } from '../swap/quotes';
import { reviewSwap, runSwap, RouteError, stale, type Review, type RunStep } from '../swap/run';
import { NoOffer } from '../swap/types';
import { useQuotes, usePrices } from '../swap/use-swap';
import type { SwapNote } from '../swap/follow';
import { AssetIcon } from '../ui/asset-icon';
import { EndingNote } from '../ui/ending';
import { IconCheck, IconChevron, IconDown, IconExternal, IconFlip, IconPaste, IconRefresh, IconSliders, IconSwap } from '../ui/icons';
import { Button, Check, Detail, HoldButton, IconButton, Notice, Page, Segmented, Sheet, Skeleton, Spinner, cx } from '../ui/kit';
import { haptic, spring } from '../ui/motion';
import { CoinPicker } from './coin-picker';
import { useSettleRefresh } from './send';

export const USUAL_SLIPPAGE = 100;

export function timeText(seconds: number | null): string {
  if (seconds === null) return 'A few minutes';
  if (seconds < 50) return `About ${Math.max(5, Math.round(seconds / 5) * 5)} sec`;
  if (seconds < 3000) return `About ${Math.max(1, Math.round(seconds / 60))} min`;
  const h = Math.round(seconds / 1800) / 2;
  return `About ${h} h`;
}

export function fineAmount(raw: bigint, decimals: number): string {
  const v = toNumber(raw, decimals);
  return formatAmount(raw, decimals, { max: Math.min(decimals, v >= 10_000 ? 2 : v >= 100 ? 4 : v >= 1 ? 6 : v >= 0.001 ? 7 : 10) });
}

function ProviderIcon({ name, icon, size = 34 }: { name: string; icon: string; size?: number }) {
  const [bad, setBad] = useState<string | null>(null);
  const src = `/icons/swap/${icon}.svg`;
  if (bad === src || !icon) {
    return (
      <span aria-hidden="true" className="inline-flex shrink-0 items-center justify-center rounded-full bg-sunken font-semibold text-ink-2" style={{ width: size, height: size, fontSize: Math.round(size * 0.42) }}>
        {name.charAt(0).toUpperCase()}
      </span>
    );
  }
  return <img src={src} alt="" width={size} height={size} draggable={false} onError={() => setBad(src)} className="coin-img shrink-0 rounded-full bg-raised object-cover" style={{ width: size, height: size }} />;
}

const FULL_SIZE = 37;
const LEAST_SIZE = 17;

function useFit(text: string, spare: number) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [probe, setProbe] = useState<HTMLSpanElement | null>(null);
  const [size, setSize] = useState(FULL_SIZE);
  useLayoutEffect(() => {
    if (!box || !probe) return;
    const fit = () => {
      const room = box.clientWidth - spare;
      const need = probe.offsetWidth;
      setSize(room <= 0 || need <= room ? FULL_SIZE : Math.max(LEAST_SIZE, Math.floor((FULL_SIZE * room) / need)));
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(box);
    watch.observe(probe);
    return () => watch.disconnect();
  }, [box, probe, text, spare]);
  return { box: setBox, probe: setProbe, size };
}

function Probe({ at, text }: { at: (node: HTMLSpanElement | null) => void; text: string }) {
  return (
    <span ref={at} aria-hidden="true" style={{ fontSize: FULL_SIZE }} className="pointer-events-none invisible absolute left-0 top-0 whitespace-pre font-semibold tracking-[-0.035em] tnum">
      {text}
    </span>
  );
}

function CoinButton({ asset, onClick, locked }: { asset: Asset | null; onClick: () => void; locked?: boolean }) {
  return (
    <motion.button type="button" onClick={onClick} disabled={locked} whileTap={locked ? undefined : { scale: 0.96 }} transition={spring.tap} className="inline-flex h-12 max-w-[60%] shrink-0 items-center gap-2 rounded-full bg-sheet py-1.5 pl-1.5 pr-3 shadow-[0_1px_2px_rgb(0_0_0/0.06),0_2px_10px_rgb(0_0_0/0.05)] ring-1 ring-line">
      {asset ? (
        <>
          <AssetIcon asset={asset} size={34} />
          <span className="min-w-0 text-left">
            <span className="block truncate text-[16px] font-semibold leading-tight">{asset.symbol}</span>
            <span className="block truncate text-[11.5px] leading-tight text-ink-3">{network(asset.net)?.name}</span>
          </span>
        </>
      ) : (
        <span className="pl-2.5 text-[15.5px] font-semibold">Pick a coin</span>
      )}
      {!locked && <IconDown size={16} strokeWidth={2.2} className="shrink-0 text-ink-3" />}
    </motion.button>
  );
}

function Quote({ p, to, on, best, fast, onPick, money }: { p: Priced; to: Asset; on: boolean; best: boolean; fast: boolean; onPick: () => void; money: (n: number) => string }) {
  const o = p.offer;
  return (
    <motion.button
      type="button"
      layout="position"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      transition={spring.ui}
      whileTap={{ scale: 0.985 }}
      onClick={onPick}
      role="radio"
      aria-checked={on}
      className={cx('flex w-full items-center gap-3 rounded-2xl px-3.5 py-3 text-left transition-colors', on ? 'bg-raised ring-[1.5px] ring-ink' : 'ring-1 ring-line hover:bg-raised/60')}
    >
      <ProviderIcon name={o.name} icon={o.icon} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-[15.5px] font-semibold tracking-[-0.01em]">{o.name}</span>
          {best && <span className="inline-flex h-[19px] shrink-0 items-center rounded-md bg-up/12 px-1.5 text-[11.5px] font-semibold text-up">Best price</span>}
          {fast && !best && <span className="inline-flex h-[19px] shrink-0 items-center rounded-md bg-focus/12 px-1.5 text-[11.5px] font-semibold text-focus">Fastest</span>}
        </span>
        <span className="mt-0.5 block truncate text-[13px] text-ink-3">
          {timeText(o.seconds)}
          {o.via ? `, via ${o.via}` : ''}
          {o.floating ? ', price can move' : ''}
          {p.cost >= 0.01 ? `, fee ${money(p.cost)}` : ''}
        </span>
      </span>
      <span className="shrink-0 text-right">
        <span className="block text-[15.5px] font-semibold tracking-[-0.01em] tnum">{fineAmount(o.out, to.decimals)}</span>
        <span className="mt-0.5 block text-[13px] text-ink-3 tnum">{p.usd !== null ? money(p.usd) : to.symbol}</span>
      </span>
    </motion.button>
  );
}

const SLIPS = [
  { value: '50', label: '0.5%' },
  { value: '100', label: '1%' },
  { value: '300', label: '3%' },
  { value: 'own', label: 'Other' },
];

function SlipSheet({ open, onClose, value, onChange }: { open: boolean; onClose: () => void; value: number; onChange: (v: number) => void }) {
  const [own, setOwn] = useState(['50', '100', '300'].includes(String(value)) ? '' : String(value / 100));
  const [mode, setMode] = useState(['50', '100', '300'].includes(String(value)) ? String(value) : 'own');
  const typed = Number(own.replace(',', '.'));
  const bad = mode === 'own' && own !== '' && !(typed >= 0.05 && typed <= 20);
  const pick = (m: string) => {
    setMode(m);
    if (m !== 'own') onChange(Number(m));
  };
  return (
    <Sheet open={open} onClose={onClose} title="Price protection">
      <p className="px-1 text-[15px] leading-[1.55] text-ink-2">If the price gets worse than this before your swap goes through, the swap stops and you keep your coins.</p>
      <Segmented id="slip" value={mode} onChange={pick} className="mt-4 w-full" options={SLIPS} />
      {mode === 'own' && (
        <div className="mt-3">
          <label className={cx('flex h-[54px] items-center gap-2 rounded-2xl bg-raised px-4 ring-1', bad ? 'ring-down/70' : 'ring-transparent focus-within:ring-focus')}>
            <input
              value={own}
              onChange={(e) => {
                const v = e.target.value.replace(/[^\d.,]/g, '').slice(0, 5);
                setOwn(v);
                const n = Number(v.replace(',', '.'));
                if (n >= 0.05 && n <= 20) onChange(Math.round(n * 100));
              }}
              inputMode="decimal"
              placeholder="1.5"
              aria-label="Your own limit in percent"
              className="h-full min-w-0 flex-1 bg-transparent text-[17px] font-semibold outline-none tnum placeholder:text-ink-3"
            />
            <span className="text-[16px] text-ink-3">%</span>
          </label>
          {bad && <p className="mt-2 px-1 text-[13.5px] text-down">Pick a number from 0.05 to 20.</p>}
        </div>
      )}
      {value >= 300 && <Notice tone="warn" className="mt-4">With a high limit you can get clearly less than the price you see.</Notice>}
      <Button className="mt-5" onClick={onClose}>
        Done
      </Button>
    </Sheet>
  );
}

type Where = 'mine' | 'vault' | 'other';

function WhereSheet({ open, onClose, to, where, vault, text, memo, onWhere, onText, onMemo }: { open: boolean; onClose: () => void; to: Asset; where: Where; vault: VaultInfo | null; text: string; memo: string; onWhere: (w: Where) => void; onText: (v: string) => void; onMemo: (v: string) => void }) {
  const { addressOf } = useWallet();
  const n = mustNetwork(to.net);
  const mine = addressOf(to.net) ?? '';
  const ok = normalizeAddress(to.net, text);
  const rows: Array<{ id: Where; title: string; sub: string }> = [
    { id: 'mine', title: 'This wallet', sub: shortAddress(mine, 10, 8) },
    ...(vault && sameAsset(to, VAULT_COIN) ? [{ id: 'vault' as const, title: 'Your Digamber Vault', sub: shortAddress(vault.depositAddress, 10, 8) }] : []),
    { id: 'other', title: 'Another address', sub: ok && where === 'other' ? shortAddress(ok, 10, 8) : `Any ${n.name} address` },
  ];
  return (
    <Sheet open={open} onClose={onClose} title="Where should it arrive?">
      <div role="radiogroup" className="space-y-2">
        {rows.map((r) => (
          <button key={r.id} type="button" role="radio" aria-checked={where === r.id} onClick={() => onWhere(r.id)} className={cx('flex w-full items-center gap-3 rounded-2xl px-4 py-3.5 text-left', where === r.id ? 'bg-raised ring-[1.5px] ring-ink' : 'ring-1 ring-line')}>
            <span className="min-w-0 flex-1">
              <span className="block text-[16px] font-semibold">{r.title}</span>
              <span className="mono-addr mt-0.5 block truncate text-[13px] text-ink-3">{r.sub}</span>
            </span>
            {where === r.id && <IconCheck size={19} className="text-up" />}
          </button>
        ))}
      </div>
      {where === 'other' && (
        <div className="mt-4">
          <div className={cx('flex items-center gap-1 rounded-2xl bg-raised py-1 pl-4 pr-1.5 ring-1', text && !ok ? 'ring-down/70' : 'ring-transparent focus-within:ring-focus')}>
            <textarea value={text} onChange={(e) => onText(e.target.value.trim())} rows={text.length > 32 ? 2 : 1} placeholder={`${n.name} address`} aria-label={`${n.name} address`} spellCheck={false} autoCapitalize="off" autoCorrect="off" className="mono-addr min-h-[40px] flex-1 resize-none bg-transparent py-2.5 text-[14.5px] leading-[1.4] outline-none placeholder:font-sans placeholder:text-ink-3" />
            <IconButton
              label="Paste"
              icon={IconPaste}
              size={40}
              onClick={async () => {
                const t = await readClipboard();
                if (t) onText(t.trim());
              }}
            />
          </div>
          {text && !ok && <p className="mt-2 px-1 text-[13.5px] text-down">This is not a {n.name} address.</p>}
          {n.memo && (
            <input value={memo} onChange={(e) => onMemo(e.target.value)} placeholder={n.memo === 'tag' ? 'Destination tag, if they gave you one' : n.memo === 'comment' ? 'Comment, if they gave you one' : 'Memo, if they gave you one'} aria-label="Memo" autoComplete="off" spellCheck={false} className="mt-2.5 h-[50px] w-full rounded-2xl bg-raised px-4 text-[15px] outline-none ring-1 ring-transparent placeholder:text-ink-3 focus:ring-focus" />
          )}
          <Notice className="mt-3">Check it twice. Coins sent to a wrong address cannot be brought back.</Notice>
        </div>
      )}
      <Button className="mt-5" disabled={where === 'other' && !ok} onClick={onClose}>
        Done
      </Button>
    </Sheet>
  );
}

function troubleText(e: unknown): string {
  if (e instanceof RouteError || e instanceof SendError) return e.message;
  if (e instanceof NoOffer) return e.code === 'small' ? 'This amount is too small for this provider.' : e.code === 'large' ? 'This amount is too big for this provider.' : 'This provider took its price back. Pick another one.';
  return 'This provider did not answer. Try again, or pick another one.';
}

const STEP_TEXT: Record<RunStep, string> = { allow: 'Giving permission', confirm: 'Waiting for the network', sign: 'Signing', send: 'Sending' };

export interface SwapStart {
  from?: Asset;
  to?: Asset;
  toVault?: boolean;
}

let kept: { from: Asset | null; to: Asset | null; text: string } = { from: null, to: null, text: '' };

export function SwapDesk({ start, onDone, keep }: { start: SwapStart; onDone?: () => void; keep?: boolean }) {
  const h = useHoldings();
  const { session, prefs, setPrefs, config, me, addressOf } = useWallet();
  const nav = useNav();
  const settle = useSettleRefresh();
  const on = config?.swaps ?? [];
  const [picked, setPicked] = useState<{ from: Asset | null; to: Asset | null }>(keep ? { from: kept.from, to: kept.to } : { from: start.from ?? null, to: start.toVault ? VAULT_COIN : (start.to ?? null) });
  const richest = h.holdings.find((x) => x.raw > 0n && (!picked.to || !sameAsset(x.asset, picked.to)))?.asset ?? null;
  const from = picked.from ?? richest ?? nativeOf('56');
  const to = picked.to ?? (sameAsset(from, VAULT_COIN) ? nativeOf('btc') : VAULT_COIN);
  const [text, setText] = useState(keep ? kept.text : '');
  const [choice, setChoice] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [sheet, setSheet] = useState<'from' | 'to' | 'slip' | 'where' | null>(null);
  const [vault, setVault] = useState<VaultInfo | null>(null);
  const [where, setWhere] = useState<Where>(start.toVault ? 'vault' : 'mine');
  const [other, setOther] = useState('');
  const [memo, setMemo] = useState('');
  const [maxBusy, setMaxBusy] = useState(false);
  const [review, setReview] = useState<Review | null>(null);
  const [open, setOpen] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [step, setStep] = useState<RunStep | null>(null);
  const [agree, setAgree] = useState(false);
  const [doneId, setDoneId] = useState<string | null>(null);
  const round = useRef(0);
  const slippage = prefs.slippage ?? USUAL_SLIPPAGE;
  const fixed = Boolean(start.toVault);

  useEffect(() => {
    if (keep) kept = { ...picked, text };
  }, [keep, picked, text]);

  useEffect(() => {
    if (!me?.signedIn) return;
    api
      .vault()
      .then(setVault)
      .catch(() => setVault(null));
  }, [me?.signedIn]);

  const goesToVault = where === 'vault' && sameAsset(to, VAULT_COIN);
  const recipient = goesToVault ? (vault?.depositAddress ?? null) : where === 'other' ? normalizeAddress(to.net, other) : addressOf(to.net);
  const recipientMemo = where === 'other' && memo.trim() && network(to.net)?.memo ? memo.trim() : null;
  const amount = useMemo(() => (text ? parseAmount(text, from.decimals) : null), [text, from.decimals]);
  const balance = h.balanceOf(from);
  const over = amount !== null && h.ready && amount > balance;
  const priceOf = usePrices([from, to, nativeOf(from.net)]);
  const { board, asking, ask, again } = useQuotes({ from, to, amount, recipient, recipientMemo, slippage, addresses: session?.addresses ?? null, on, paused: open || doneId !== null }, priceOf);
  const shown = board.list;
  const current = shown.find((p) => p.offer.name === choice) ?? shown[0] ?? null;
  const fromPrice = priceOf(from);
  const paidUsd = amount !== null && fromPrice !== null ? toNumber(amount, from.decimals) * fromPrice : null;
  const loss = current && paidUsd && current.usd !== null ? (1 - current.usd / paidUsd) * 100 : null;
  const hub = useMemo(() => (board.asked === 0 && amount && !asking ? throughHub(from, to, on) : null), [board.asked, amount, asking, from, to, on]);
  const minVault = goesToVault && vault ? parseAmount(vault.minDeposit, VAULT_COIN.decimals) : null;
  const underVault = Boolean(current && minVault !== null && current.offer.out < minVault);

  const setPair = (next: { from?: Asset; to?: Asset }) => {
    haptic('tick');
    setChoice(null);
    setMore(false);
    const f = next.from ?? from;
    const t = next.to ?? to;
    if (sameAsset(f, t)) {
      if (fixed) return;
      setPicked(next.from ? { from: f, to: from } : { from: to, to: t });
    } else {
      setPicked({ from: f, to: t });
    }
    if (!fixed && (next.to || sameAsset(f, t)) && where !== 'mine') setWhere('mine');
    if (next.from && !sameAsset(next.from, from)) setText('');
  };

  const flip = () => {
    haptic('tick');
    setChoice(null);
    setWhere('mine');
    setPicked({ from: to, to: from });
    setText(current ? trimDecimal(toDecimal(current.offer.out, to.decimals), Math.min(8, to.decimals)) : '');
  };

  const fillMax = async (part: number) => {
    haptic('tick');
    if (part < 100) {
      setText(trimDecimal(toDecimal((balance * BigInt(part)) / 100n, from.decimals), Math.min(8, from.decimals)));
      return;
    }
    setMaxBusy(true);
    try {
      const max = await swapMax(from, addressOf(from.net) ?? '', balance);
      setText(max > 0n ? trimDecimal(toDecimal(max, from.decimals), from.decimals) : '0');
    } catch {
      setText(trimDecimal(toDecimal(balance, from.decimals), from.decimals));
    } finally {
      setMaxBusy(false);
    }
  };

  const prepare = async (p: Priced) => {
    if (!ask) return;
    round.current += 1;
    const mine = round.current;
    setOpen(true);
    setReview(null);
    setTrouble(null);
    setAgree(false);
    setPreparing(true);
    try {
      const r = await reviewSwap(ask(), p.offer, balance);
      if (round.current === mine) setReview(r);
    } catch (e) {
      if (round.current === mine) setTrouble(troubleText(e));
    } finally {
      if (round.current === mine) setPreparing(false);
    }
  };

  const nextOffer = (() => {
    if (!current) return null;
    const i = shown.findIndex((p) => p.offer.id === current.offer.id);
    return shown[i + 1] ?? null;
  })();

  const confirm = async () => {
    if (!review || !session || !recipient || step) return;
    if (stale(review)) {
      if (current) prepare(current).catch(() => undefined);
      return;
    }
    setTrouble(null);
    setStep('send');
    try {
      const hash = await runSwap(session, review, setStep);
      const note: SwapNote = {
        name: review.offer.name,
        track: review.ready.track,
        from: cleanAsset(from),
        to: cleanAsset(to),
        out: review.ready.out.toString(),
        min: review.ready.min.toString(),
        sender: addressOf(from.net) ?? '',
        recipient,
        phase: 'waiting',
        outHash: null,
        received: null,
        link: null,
        ...(goesToVault ? { vault: true } : {}),
      };
      const item: ActivityItem = itemFor('swap', from, amount ?? 0n, { id: `swap:${from.net}:${hash}`, hash, status: 'pending', gasless: review.fee.gasless, fee: review.fee.typical.toString(), swap: note });
      await h.addActivity(item);
      if (where === 'mine' && !h.isEnabled(to)) h.setEnabled(cleanAsset(to), true).catch(() => undefined);
      settle();
      setOpen(false);
      setReview(null);
      setDoneId(item.id);
      haptic('success');
    } catch (e) {
      setTrouble(e instanceof SendError || e instanceof RouteError ? e.message : 'The swap was not sent. Your coins are still in this wallet.');
      setReview(null);
    } finally {
      setStep(null);
    }
  };

  const gets = current ? fineAmount(current.offer.out, to.decimals) : '';
  const payFit = useFit(text || '0', 3);
  const getFit = useFit(gets || '0', 1);

  const done = doneId ? h.activity.find((i) => i.id === doneId) : null;
  if (done?.swap) {
    return (
      <SwapProgress
        item={done}
        onClose={() => {
          setDoneId(null);
          setText('');
          setChoice(null);
          onDone?.();
        }}
        onAgain={() => {
          setDoneId(null);
          setText('');
          setChoice(null);
        }}
      />
    );
  }

  const button = (() => {
    if (isClosed(from.net) || !mayGrow(to.net)) return { label: 'Pick another coin', off: true };
    if (!amount || amount <= 0n) return { label: 'Enter an amount', off: true };
    if (goesToVault && !vault) return { label: 'Sign in to your Vault first', off: true };
    if (!recipient) return { label: 'Add the address', off: true };
    if (over) return { label: `Not enough ${from.symbol}`, off: true };
    if (underVault) return { label: `Your Vault takes ${vault?.minDeposit} USDT or more`, off: true };
    if (!current) return { label: asking ? 'Finding prices' : 'No price for this swap', off: true };
    return { label: 'Review swap', off: false };
  })();

  return (
    <div className="px-4 pb-10">
      <div className="relative">
        <section className="rounded-[26px] bg-raised px-4 pb-3.5 pt-3.5">
          <div className="flex h-7 items-center justify-between">
            <label htmlFor="swap-pay" className="text-[14px] font-medium text-ink-3">
              You pay
            </label>
            {balance > 0n && (
              <span className="flex items-center gap-1">
                {[25, 50].map((x) => (
                  <button key={x} type="button" onClick={() => fillMax(x)} className="h-7 rounded-full px-2.5 text-[13px] font-semibold text-ink-2 hover:bg-sunken">
                    {x}%
                  </button>
                ))}
                <button type="button" onClick={() => fillMax(100)} disabled={maxBusy} className="inline-flex h-7 items-center gap-1 rounded-full bg-sunken px-2.5 text-[13px] font-semibold text-ink">
                  {maxBusy && <Spinner size={11} />}
                  Max
                </button>
              </span>
            )}
          </div>
          <div className="mt-1.5 flex items-center gap-3">
            <div ref={payFit.box} className="relative flex h-12 min-w-0 flex-1 items-center overflow-hidden">
              <Probe at={payFit.probe} text={text || '0'} />
              <input
                id="swap-pay"
                value={text}
                onChange={(e) => {
                  const v = e.target.value.replace(',', '.').replace(/[^\d.]/g, '');
                  if (/^\d*\.?\d*$/.test(v) && v.length <= 24 && (v.split('.')[1] ?? '').length <= from.decimals) setText(v.replace(/^0+(?=\d)/, ''));
                }}
                inputMode="decimal"
                autoComplete="off"
                placeholder="0"
                style={{ fontSize: payFit.size }}
                className={cx('h-full w-full min-w-0 bg-transparent font-semibold tracking-[-0.035em] outline-none tnum placeholder:text-ink-3', over && 'text-down')}
              />
            </div>
            <CoinButton asset={from} onClick={() => setSheet('from')} />
          </div>
          <div className="mt-1.5 flex h-5 items-center justify-between text-[13.5px] text-ink-3 tnum">
            <span className="truncate">{paidUsd !== null && amount ? h.money(paidUsd) : ' '}</span>
            <span className={cx('truncate', over && 'text-down')}>{h.ready ? `You have ${prefs.hideBalance ? '••••' : formatAmount(balance, from.decimals)}` : ' '}</span>
          </div>
        </section>
        <div className="relative z-10 -my-[17px] flex justify-center">
          <motion.button type="button" onClick={flip} aria-label="Swap the two coins" whileTap={{ scale: 0.88, rotate: 180 }} transition={spring.tap} disabled={fixed} className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-cta text-cta-ink ring-[5px] ring-sheet disabled:opacity-40">
            <IconFlip size={19} strokeWidth={2.1} />
          </motion.button>
        </div>
        <section className="rounded-[26px] bg-raised px-4 pb-3.5 pt-4">
          <div className="flex h-7 items-center justify-between">
            <span className="text-[14px] font-medium text-ink-3">You get</span>
            <button type="button" disabled={fixed} onClick={() => setSheet('where')} className="inline-flex h-7 max-w-[70%] items-center gap-1 rounded-full px-1 text-[13px] font-semibold text-ink-2 hover:text-ink">
              <span className="truncate">{goesToVault ? 'To my Vault' : where === 'other' ? (recipient ? `To ${shortAddress(recipient)}` : 'Add the address') : 'To this wallet'}</span>
              {!fixed && <IconChevron size={13} strokeWidth={2.4} className="shrink-0" />}
            </button>
          </div>
          <div className="mt-1.5 flex items-center gap-3">
            <div ref={getFit.box} className="relative flex h-12 min-w-0 flex-1 items-center overflow-hidden">
              <Probe at={getFit.probe} text={gets || '0'} />
              {current ? (
                <motion.p key={`${current.offer.id}`} initial={{ opacity: 0.4 }} animate={{ opacity: 1 }} style={{ fontSize: getFit.size }} className="truncate font-semibold leading-[1.3] tracking-[-0.035em] tnum">
                  {gets}
                </motion.p>
              ) : asking && amount ? (
                <Skeleton className="h-8 w-36 max-w-full rounded-xl" />
              ) : (
                <p className="text-[37px] font-semibold leading-[1.3] tracking-[-0.035em] text-ink-3">0</p>
              )}
            </div>
            <CoinButton asset={to} onClick={() => setSheet('to')} locked={fixed} />
          </div>
          <div className="mt-1.5 flex h-5 items-center justify-between text-[13.5px] text-ink-3 tnum">
            <span className="truncate">
              {current?.usd != null ? h.money(current.usd) : ' '}
              {loss !== null && loss > 0.05 && <span className={cx('ml-1.5', loss > 10 ? 'text-down' : loss > 3 ? 'text-warn' : '')}>−{loss.toFixed(loss < 10 ? 2 : 1)}%</span>}
            </span>
            <span className="truncate">{to.address ? to.name : network(to.net)?.name}</span>
          </div>
        </section>
      </div>

      {isClosed(from.net) ? <EndingNote net={from.net} className="mt-4" /> : !mayGrow(to.net) && <EndingNote net={to.net} className="mt-4" />}

      <div className="mt-4">
        <Button disabled={button.off} loading={preparing && open} onClick={() => current && prepare(current)}>
          {button.label}
        </Button>
      </div>

      {amount !== null && amount > 0n && (
        <section className="mt-5">
          <div className="flex h-9 items-center justify-between px-1">
            <h2 className="flex items-center gap-2 text-[15px] font-semibold tracking-[-0.01em]">
              Providers
              {asking && <Spinner size={13} className="text-ink-3" />}
            </h2>
            <span className="flex items-center gap-0.5 text-[13px] text-ink-3">
              <span className="tnum">{board.asked ? (board.waiting ? `${board.asked - board.waiting} of ${board.asked} answered` : `${shown.length} ${shown.length === 1 ? 'price' : 'prices'}`) : ''}</span>
              <IconButton label="Get new prices" icon={IconRefresh} size={36} disabled={!board.asked} onClick={again} />
              <IconButton label="Price protection" icon={IconSliders} size={36} onClick={() => setSheet('slip')} />
            </span>
          </div>
          <Offers board={board} asking={asking} current={current} to={to} more={more} onMore={() => setMore(true)} onPick={(p) => (haptic('tick'), setChoice(p.offer.name))} money={h.money} />
          {!asking && !shown.length && <Nothing board={board} from={from} to={to} hub={hub} onHub={(x) => setPair({ to: x })} onAgain={again} />}
          {board.paused && shown.length > 0 && (
            <button type="button" onClick={again} className="mt-3 w-full rounded-2xl bg-raised px-4 py-3 text-center text-[14px] font-semibold text-ink-2 hover:bg-sunken">
              These prices are a few minutes old. Tap for new ones.
            </button>
          )}
        </section>
      )}

      {!text && (
        <div className="mt-6 px-1 text-[13.5px] leading-[1.6] text-ink-3">
          <p>Swap any coin for any other coin, on the same network or across networks. We ask many providers at once and show who gives you the most. Digamber adds no fee of its own.</p>
        </div>
      )}

      <CoinPicker open={sheet === 'from'} title="You pay with" funded onClose={() => setSheet(null)} onPick={(a) => (setSheet(null), setPair({ from: a }))} />
      <CoinPicker open={sheet === 'to'} title="You get" grow onClose={() => setSheet(null)} onPick={(a) => (setSheet(null), setPair({ to: a }))} />
      <SlipSheet open={sheet === 'slip'} onClose={() => setSheet(null)} value={slippage} onChange={(v) => setPrefs({ slippage: v })} />
      <WhereSheet open={sheet === 'where'} onClose={() => setSheet(null)} to={to} where={goesToVault ? 'vault' : where === 'vault' ? 'mine' : where} vault={vault} text={other} memo={memo} onWhere={(w) => setWhere(w)} onText={setOther} onMemo={setMemo} />

      <Sheet
        open={open}
        onClose={() => {
          if (step) return;
          round.current += 1;
          setOpen(false);
          setReview(null);
          setTrouble(null);
          setPreparing(false);
        }}
        title="Review swap"
        busy={step !== null}
        flush
      >
        {current && amount !== null && (
          <div className={cx(!(review && !preparing) && 'pb-[calc(env(safe-area-inset-bottom)+20px)]')}>
            <div className="flex items-center justify-between gap-3 rounded-[22px] bg-raised px-4 py-4">
              <span className="min-w-0 flex-1 text-center">
                <span className="flex justify-center"><AssetIcon asset={from} size={44} /></span>
                <span className="mt-2 block text-[17px] font-semibold leading-snug tracking-[-0.02em] tnum">{fineAmount(amount, from.decimals)} {from.symbol}</span>
                <span className="block truncate text-[13px] text-ink-3">{network(from.net)?.name}</span>
              </span>
              <IconChevron size={20} className="shrink-0 text-ink-3" />
              <span className="min-w-0 flex-1 text-center">
                <span className="flex justify-center"><AssetIcon asset={to} size={44} /></span>
                <span className="mt-2 block text-[17px] font-semibold leading-snug tracking-[-0.02em] tnum">{fineAmount(review?.ready.out ?? current.offer.out, to.decimals)} {to.symbol}</span>
                <span className="block truncate text-[13px] text-ink-3">{network(to.net)?.name}</span>
              </span>
            </div>
            {preparing && (
              <div className="flex flex-col items-center gap-3 py-10 text-[15px] text-ink-2">
                <Spinner size={24} />
                Getting the final price and testing the swap
              </div>
            )}
            {review && !preparing && <ReviewBody review={review} from={from} to={to} recipient={recipient ?? ''} goesToVault={goesToVault} money={h.money} nativePrice={priceOf(nativeOf(from.net))} />}
            {review && !preparing && loss !== null && loss > 10 && (
              <Notice tone="bad" className="mt-3">
                You would get about {loss.toFixed(0)}% less than your coins are worth. This is a bad price.
                <Check checked={agree} onChange={setAgree}>
                  <span className="text-[14px]">I want this swap anyway</span>
                </Check>
              </Notice>
            )}
            {trouble && !preparing && (
              <Notice tone="bad" className="mt-3">
                {trouble}
              </Notice>
            )}
            {trouble && !preparing && !review && (
              <div className="mt-4 space-y-2.5">
                {nextOffer && (
                  <Button
                    onClick={() => {
                      setChoice(nextOffer.offer.name);
                      prepare(nextOffer).catch(() => undefined);
                    }}
                  >
                    Use {nextOffer.offer.name} instead
                  </Button>
                )}
                <Button kind="secondary" onClick={() => prepare(current)}>
                  Try again
                </Button>
              </div>
            )}
            {review && !preparing && (
              <div className={cx('-mx-5 mt-2 bg-sheet px-5 pb-[calc(env(safe-area-inset-bottom)+20px)] pt-3', !(loss !== null && loss > 10) && 'sticky bottom-0 before:pointer-events-none before:absolute before:inset-x-0 before:-top-6 before:h-6 before:bg-linear-to-t before:from-sheet before:to-transparent')}>
                <HoldButton loading={step !== null} busyText={step ? STEP_TEXT[step] : 'Sending'} disabled={loss !== null && loss > 10 && !agree} onDone={confirm}>
                  Hold to swap
                </HoldButton>
              </div>
            )}
          </div>
        )}
      </Sheet>
      {goesToVault && !me?.signedIn && (
        <Notice tone="warn" className="mt-4">
          Sign in to Digamber Vault in this browser first, so the wallet knows your deposit address.
          <button type="button" onClick={() => nav.push({ name: 'transfer' })} className="mt-1 block font-semibold underline">
            Open Vault transfers
          </button>
        </Notice>
      )}
    </div>
  );
}

function Offers({ board, asking, current, to, more, onMore, onPick, money }: { board: Board; asking: boolean; current: Priced | null; to: Asset; more: boolean; onMore: () => void; onPick: (p: Priced) => void; money: (n: number) => string }) {
  const list = more ? board.list : board.list.slice(0, 5);
  return (
    <div role="radiogroup" aria-label="Providers" className="mt-1.5 space-y-2">
      <AnimatePresence initial={false}>
        {list.map((p) => (
          <Quote key={p.offer.name} p={p} to={to} on={current?.offer.name === p.offer.name} best={board.best === p.offer.id} fast={board.fastest === p.offer.id} onPick={() => onPick(p)} money={money} />
        ))}
      </AnimatePresence>
      {asking &&
        list.length < 3 &&
        Array.from({ length: 3 - list.length }, (_, i) => (
          <div key={i} className="flex items-center gap-3 rounded-2xl px-3.5 py-3 ring-1 ring-line">
            <Skeleton className="h-[34px] w-[34px] rounded-full" />
            <span className="flex-1 space-y-2">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-3 w-16" />
            </span>
            <Skeleton className="h-4 w-20" />
          </div>
        ))}
      {!more && board.list.length > 5 && (
        <button type="button" onClick={onMore} className="h-11 w-full rounded-2xl text-[14.5px] font-semibold text-ink-2 hover:bg-raised">
          Show {board.list.length - 5} more
        </button>
      )}
    </div>
  );
}

function Nothing({ board, from, to, hub, onHub, onAgain }: { board: Board; from: Asset; to: Asset; hub: Asset | null; onHub: (a: Asset) => void; onAgain: () => void }) {
  if (hub) {
    return (
      <div className="rounded-[22px] bg-raised p-4">
        <p className="text-[15.5px] font-semibold">Do it in two swaps</p>
        <p className="mt-1 text-[14.5px] leading-[1.5] text-ink-2">
          No provider goes straight from {from.symbol} on {network(from.net)?.name} to {to.symbol} on {network(to.net)?.name}. First swap to {hub.symbol} on {network(hub.net)?.name}, then swap that to {to.symbol}.
        </p>
        <Button size="md" kind="secondary" className="mt-3 bg-sheet" onClick={() => onHub(hub)}>
          Start with {hub.symbol} on {network(hub.net)?.name}
        </Button>
      </div>
    );
  }
  const text = !board.asked
    ? `No swap provider works between ${network(from.net)?.name} and ${network(to.net)?.name} yet.`
    : board.small
      ? board.least
        ? `This amount is too small. The smallest one is about ${board.least} ${from.symbol}.`
        : 'This amount is too small for the providers. Try a bigger one.'
      : board.large
        ? 'This amount is too big for the providers. Try a smaller one.'
        : 'No provider gives a price for this swap right now. Try another amount, or try again in a moment.';
  return (
    <div className="rounded-[22px] bg-raised p-4 text-center">
      <p className="text-[14.5px] leading-[1.55] text-ink-2">{text}</p>
      {board.asked > 0 && (
        <Button size="sm" kind="secondary" full={false} className="mt-3 bg-sheet" onClick={onAgain}>
          Try again
        </Button>
      )}
    </div>
  );
}

function ReviewBody({ review, from, to, recipient, goesToVault, money, nativePrice }: { review: Review; from: Asset; to: Asset; recipient: string; goesToVault: boolean; money: (n: number) => string; nativePrice: number | null }) {
  const { offer, ready, fee, feeCoin, toll } = review;
  const cost = (raw: bigint) => (nativePrice !== null ? money(toNumber(raw, feeCoin.decimals) * nativePrice) : null);
  const line = (raw: bigint): ReactNode => (
    <span className="tnum">
      <span className="block">
        {formatAmount(raw, feeCoin.decimals, { max: 6 })} {feeCoin.symbol}
      </span>
      {cost(raw) && <span className="block text-[13px] font-normal text-ink-3">{cost(raw)}</span>}
    </span>
  );
  return (
    <div className="mt-3">
      <div className="divide-y divide-line rounded-2xl bg-raised px-4">
        <Detail label="Provider">
          <span className="inline-flex items-center gap-2">
            <ProviderIcon name={offer.name} icon={offer.icon} size={20} />
            {offer.name}
            {offer.via && <span className="font-normal text-ink-3">via {offer.via}</span>}
          </span>
        </Detail>
        {ready.min > 0n ? (
          <Detail label="You get at least">
            <span className="tnum">
              {fineAmount(ready.min, to.decimals)} {to.symbol}
            </span>
          </Detail>
        ) : (
          <Detail label="Final amount">Set when your coins arrive</Detail>
        )}
        <Detail label="Arrives in">{timeText(offer.seconds)}</Detail>
        <Detail label="Arrives at">
          <span className={cx(!goesToVault && 'mono-addr text-[13.5px]')}>{goesToVault ? 'Your Digamber Vault' : shortAddress(recipient, 10, 8)}</span>
        </Detail>
        <Detail label="Network fee">{fee.gasless ? <span className="text-up">Free, paid by Digamber</span> : fee.max === 0n ? <span className="text-up">None</span> : line(fee.typical)}</Detail>
        {toll > 0n && <Detail label="Provider’s extra fee">{line(toll)}</Detail>}
      </div>
      {offer.route === 'deposit' && (
        <Notice className="mt-3">
          Your {from.symbol} goes to a deposit address of {offer.name}. {offer.name} then sends the {to.symbol} to {goesToVault ? 'your Vault' : 'your address'}.{offer.floating ? ' The price can move until your coins arrive.' : ''}
        </Notice>
      )}
      {offer.route === 'order' && <Notice className="mt-3">You sign an order and pay no network fee for the swap. If nobody can fill it in 20 minutes, it ends and you keep your coins.</Notice>}
      {review.allow && offer.route !== 'order' && from.net !== 'xrp' && <Notice className="mt-3">The swap needs a permission for exactly this amount of {from.symbol}. The wallet gives it in the same go, and nothing more.</Notice>}
      {review.note && <Notice className="mt-3">{review.note}</Notice>}
      {!review.checked && <Notice className="mt-3">This network cannot test the swap first. The wallet checked who gets paid and how much leaves.</Notice>}
    </div>
  );
}

const PHASES: Record<SwapNote['phase'], string> = { waiting: 'Sent. The network is confirming it.', moving: 'On its way.', done: 'Finished.', failed: 'It did not go through.', refunded: 'Sent back to you.', action: 'It needs your attention.' };

export function swapHeadline(i: ActivityItem): string {
  const s = i.swap;
  if (!s) return 'Swap';
  return i.status === 'done' ? 'Swapped' : i.status === 'failed' ? (s.phase === 'refunded' ? 'Swap sent back' : s.phase === 'action' ? 'Swap needs attention' : 'Swap failed') : 'Swapping';
}

function Dot({ state }: { state: 'done' | 'now' | 'next' | 'bad' }) {
  return (
    <span className={cx('inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full', state === 'done' ? 'bg-up text-white' : state === 'bad' ? 'bg-down text-white' : state === 'now' ? 'bg-cta text-cta-ink' : 'bg-sunken text-ink-3')}>
      {state === 'done' ? <IconCheck size={15} strokeWidth={2.8} /> : state === 'now' ? <Spinner size={14} /> : <span className="h-1.5 w-1.5 rounded-full bg-current" />}
    </span>
  );
}

export function SwapSteps({ item }: { item: ActivityItem }) {
  const s = item.swap;
  if (!s) return null;
  const ended = item.status !== 'pending';
  const failed = item.status === 'failed';
  const got = s.received ?? s.out;
  const nFrom = network(s.from.net);
  const nTo = network(s.to.net);
  const far = s.from.net !== s.to.net;
  const rows: Array<{ state: 'done' | 'now' | 'next' | 'bad'; title: string; sub: string; href: string | null }> = [
    { state: failed && s.phase === 'failed' && !s.outHash ? 'bad' : s.phase === 'waiting' && !ended ? 'now' : 'done', title: `${fineAmount(BigInt(item.amount), s.from.decimals)} ${s.from.symbol} sent`, sub: nFrom?.name ?? '', href: item.hash && nFrom && item.hash.length < 100 ? txUrl(nFrom, item.hash) : null },
    ...(far || s.phase !== 'done' ? [{ state: (failed ? 'bad' : s.phase === 'done' ? 'done' : s.phase === 'moving' ? 'now' : 'next') as 'done' | 'now' | 'next' | 'bad', title: s.phase === 'done' ? `${s.name} swapped it` : `${s.name} is swapping it`, sub: PHASES[s.phase], href: s.link }] : []),
    { state: s.phase === 'done' ? 'done' : 'next', title: s.phase === 'done' ? `${fineAmount(BigInt(got), s.to.decimals)} ${s.to.symbol} arrived` : `About ${fineAmount(BigInt(s.out), s.to.decimals)} ${s.to.symbol} arrives`, sub: s.vault ? 'In your Digamber Vault' : (nTo?.name ?? ''), href: s.outHash && nTo && s.outHash.length < 100 ? txUrl(nTo, s.outHash) : null },
  ];
  return (
    <ol className="rounded-[22px] bg-raised px-4 py-2">
      {rows.map((r, i) => (
        <li key={i} className="relative flex gap-3.5 py-3">
          {i < rows.length - 1 && <span aria-hidden="true" className={cx('absolute left-[13px] top-[44px] h-[calc(100%-32px)] w-[2px] rounded-full', r.state === 'done' ? 'bg-up/50' : 'bg-line-strong')} />}
          <Dot state={r.state} />
          <span className="min-w-0 flex-1">
            <span className="block text-[15.5px] font-semibold tracking-[-0.01em] tnum">{r.title}</span>
            <span className="mt-0.5 block text-[13.5px] leading-[1.45] text-ink-3">{r.sub}</span>
          </span>
          {r.href && (
            <a href={r.href} target="_blank" rel="noopener noreferrer" aria-label="Open details" className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-3 hover:bg-sunken hover:text-ink">
              <IconExternal size={17} />
            </a>
          )}
        </li>
      ))}
    </ol>
  );
}

export function SwapAdvice({ item }: { item: ActivityItem }) {
  const s = item.swap;
  if (!s || item.status !== 'failed') return null;
  const text =
    s.phase === 'refunded'
      ? `${s.name} could not finish the swap and sent your ${s.from.symbol} back to this wallet.`
      : s.phase === 'action'
        ? `${s.name} is holding this swap. Open its page from the step above and follow what it asks. Your swap number there is the transaction of the first step.`
        : `The swap did not go through. If ${s.from.symbol} already left this wallet, open the details above to see where it is.`;
  return (
    <Notice tone={s.phase === 'refunded' ? 'info' : 'warn'} className="mt-3">
      {text}
    </Notice>
  );
}

function SwapProgress({ item, onClose, onAgain }: { item: ActivityItem; onClose: () => void; onAgain: () => void }) {
  const s = item.swap as SwapNote;
  return (
    <div className="px-4 pb-10">
      <div className="flex flex-col items-center pb-6 pt-4 text-center">
        <span className="relative flex items-center">
          <AssetIcon asset={s.from} size={58} badge={false} className="ring-4 ring-sheet rounded-full" />
          <AssetIcon asset={s.to} size={58} badge={false} className="-ml-4 ring-4 ring-sheet rounded-full" />
        </span>
        <motion.h2 key={item.status} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={spring.soft} className="mt-5 text-[26px] font-semibold tracking-[-0.025em]">
          {swapHeadline(item)}
        </motion.h2>
        <p className="mt-1.5 max-w-[34ch] text-[15px] leading-[1.5] text-ink-2">{item.status === 'pending' ? 'You can close this screen. The wallet keeps following the swap, and it stays in Activity.' : item.status === 'done' ? `${s.to.symbol} is in ${s.vault ? 'your Vault' : 'your wallet'}.` : PHASES[s.phase]}</p>
      </div>
      <SwapSteps item={item} />
      <SwapAdvice item={item} />
      <div className="mt-6 space-y-2.5">
        <Button onClick={onClose}>Done</Button>
        <Button kind="secondary" icon={IconSwap} onClick={onAgain}>
          Swap again
        </Button>
      </div>
    </div>
  );
}

export function SwapTab() {
  return (
    <div className="page bg-sheet">
      <div className="scroll">
        <div className="pt-safe">
          <div className="h-3" />
        </div>
        <div className="flex items-end justify-between px-5 pb-4 pt-6">
          <h1 className="text-[32px] font-semibold leading-none tracking-[-0.03em]">Swap</h1>
        </div>
        <SwapDesk start={{}} keep />
        <div className="h-28" />
      </div>
    </div>
  );
}

export function SwapPage({ start }: { start: SwapStart }) {
  const nav = useNav();
  return (
    <Page title={start.toVault ? 'Any coin to my Vault' : 'Swap'} onBack={nav.back} surface="sheet">
      <div className="h-2" />
      <SwapDesk start={start} onDone={nav.back} />
    </Page>
  );
}

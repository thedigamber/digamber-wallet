import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { VAULT_COIN, isNative, mayGoFree, nativeOf, sameAsset, type Asset } from '../chain/assets';
import { isClosed } from '../chain/ending';
import { formatAmount, parseAmount, shortAddress, toDecimal, toNumber, trimDecimal } from '../chain/format';
import { mustNetwork, network, txUrl } from '../chain/networks';
import { memoKind, memoProblem, memoWords } from '../chain/memo';
import { hiddenTag, normalizeAddress, parsePayment } from '../chain/uri';
import { SendError, checkPlan, maxSendable, planSend, sendPlan, type SendPlan } from '../chain/engine';
import { inWords } from '../chain/types';
import { itemFor } from '../app/activity';
import { api, type VaultInfo } from '../app/api';
import { readClipboard } from '../app/clipboard';
import { useHoldings, type Holding } from '../app/holdings';
import { useNav } from '../app/nav';
import { useWallet } from '../app/store';
import { AssetIcon, NetBadge, needsBadge } from '../ui/asset-icon';
import { IconBack, IconClose, IconExternal, IconFlip, IconPaste, IconScan, IconSearch } from '../ui/icons';
import { Button, Detail, HoldButton, IconButton, Notice, Sheet, SheetFoot, Spinner, Tag, cx } from '../ui/kit';
import { haptic, spring } from '../ui/motion';
import { ScanSheet } from './scan';

type Step = 'asset' | 'to' | 'amount' | 'done';

export function useSettleRefresh() {
  const { refresh } = useHoldings();
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);
  return () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [0, 4000, 12000, 30000].map((ms) => window.setTimeout(() => refresh(), ms));
  };
}

function StepHeader({ title, onBack, onClose }: { title: string; onBack?: () => void; onClose?: () => void }) {
  return (
    <header className="shrink-0 pt-safe">
      <div className="flex h-14 items-center px-2">
        <div className="w-12">{onBack && <IconButton label="Back" icon={IconBack} onClick={onBack} />}</div>
        <h1 className="flex-1 text-center text-[17px] font-semibold tracking-[-0.01em]">{title}</h1>
        <div className="flex w-12 justify-end">{onClose && <IconButton label="Close" icon={IconClose} onClick={onClose} />}</div>
      </div>
    </header>
  );
}

const slide = {
  enter: (d: number) => ({ x: d > 0 ? 60 : -60, opacity: 0 }),
  center: { x: 0, opacity: 1 },
  exit: (d: number) => ({ x: d > 0 ? -60 : 60, opacity: 0 }),
};

function AssetStep({ onPick, toFilter }: { onPick: (a: Asset) => void; toFilter: string[] | null }) {
  const h = useHoldings();
  const { prefs } = useWallet();
  const [q, setQ] = useState('');
  const list = h.holdings
    .filter((x) => !isClosed(x.asset.net) && (toFilter ? toFilter.includes(x.asset.net) : true))
    .filter((x) => {
      const t = q.trim().toLowerCase();
      if (!t) return true;
      return x.asset.symbol.toLowerCase().includes(t) || x.asset.name.toLowerCase().includes(t) || (network(x.asset.net)?.name.toLowerCase().includes(t) ?? false);
    })
    .sort((a, b) => Number(b.raw > 0n) - Number(a.raw > 0n));
  return (
    <div className="flex h-full flex-col">
      <div className="px-5 pb-2">
        <label className="flex h-12 items-center gap-2.5 rounded-2xl bg-raised px-4">
          <IconSearch size={19} className="text-ink-3" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your coins" aria-label="Search your coins" className="h-full flex-1 bg-transparent text-[16px] outline-none placeholder:text-ink-3" />
        </label>
      </div>
      <div className="scroll">
        {list.map((x, i) => (
          <PickRow key={x.key} h={x} index={i} onPick={onPick} hide={prefs.hideBalance} />
        ))}
        {list.length === 0 && <p className="px-8 py-12 text-center text-[15px] text-ink-3">No coins match. Add more coins from Manage coins.</p>}
        <div className="h-10" />
      </div>
    </div>
  );
}

function PickRow({ h, index, onPick, hide }: { h: Holding; index: number; onPick: (a: Asset) => void; hide: boolean }) {
  const n = network(h.asset.net);
  return (
    <motion.button
      type="button"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...spring.soft, delay: Math.min(index, 12) * 0.025 }}
      whileTap={{ scale: 0.985 }}
      onClick={() => onPick(h.asset)}
      disabled={h.raw === 0n}
      className="flex w-full items-center gap-3.5 px-5 py-3 text-left active:bg-raised disabled:opacity-45"
    >
      <AssetIcon asset={h.asset} size={42} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-[16px] font-semibold">{h.asset.symbol}</span>
          {n && needsBadge(h.asset) && <Tag>{n.name}</Tag>}
        </span>
        <span className="block truncate text-[13.5px] text-ink-3">{h.asset.name}</span>
      </span>
      <span className="text-right text-[15px] font-semibold tnum">{hide ? '••••' : formatAmount(h.raw, h.asset.decimals)}</span>
    </motion.button>
  );
}

function ToStep({ asset, value, memo, onChange, onMemo, onNext, vault }: { asset: Asset; value: string; memo: string; onChange: (v: string) => void; onMemo: (v: string) => void; onNext: (address: string) => void; vault: VaultInfo | null }) {
  const h = useHoldings();
  const { addressOf } = useWallet();
  const [scan, setScan] = useState(false);
  const n = mustNetwork(asset.net);
  const me = addressOf(asset.net);
  const addr = normalizeAddress(asset.net, value);
  const isVault = Boolean(addr && vault?.depositAddress && n.family === 'evm' && normalizeAddress('56', vault.depositAddress) === addr);
  const error = !value.trim()
    ? null
    : !addr
      ? `This is not a ${n.name} address. Check the network and try again.`
      : me && addr === normalizeAddress(asset.net, me)
        ? 'This is the address of this wallet.'
        : isVault && !sameAsset(asset, VAULT_COIN)
          ? 'Your Vault takes only USDT on BNB Smart Chain. Other coins sent to this address can be lost.'
          : null;
  const recent = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const i of h.activity) {
      if (i.kind !== 'sent' || !i.counterparty || i.remote) continue;
      const a = normalizeAddress(asset.net, i.counterparty);
      if (!a || seen.has(a)) continue;
      seen.add(a);
      out.push(a);
      if (out.length >= 4) break;
    }
    return out;
  }, [h.activity, asset.net]);
  const kind = memoKind(asset.net);
  const words = memoWords(asset.net);
  const memoError = kind ? memoProblem(asset.net, memo) : null;
  const take = (text: string) => {
    const req = parsePayment(text);
    const mine = req && req.nets.includes(asset.net) ? req : null;
    onChange(mine ? mine.address : text.trim());
    const tag = kind ? (mine?.memo ?? hiddenTag(asset.net, text)) : null;
    if (tag) onMemo(tag);
  };
  return (
    <div className="flex h-full flex-col">
      <div className="scroll px-5">
        <div className="flex items-center gap-3 rounded-2xl bg-raised p-3">
          <AssetIcon asset={asset} size={36} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-semibold">Send {asset.symbol}</p>
            <p className="truncate text-[13px] text-ink-3">on {n.name}</p>
          </div>
        </div>
        <label htmlFor="send-to" className="mt-6 block px-1 text-[14px] font-medium text-ink-2">
          To
        </label>
        <div className={cx('mt-2 flex items-center gap-1 rounded-2xl bg-sheet py-1.5 pl-4 pr-1.5 ring-1 transition-shadow', error ? 'ring-down/70' : 'ring-line focus-within:ring-2 focus-within:ring-focus')}>
          <textarea
            id="send-to"
            value={value}
            onChange={(e) => take(e.target.value)}
            rows={value.length > 30 ? 2 : 1}
            placeholder={`${n.name} address`}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            className="mono-addr min-h-[40px] flex-1 resize-none bg-transparent py-2 text-[15px] leading-[1.4] outline-none placeholder:font-sans placeholder:text-ink-3"
          />
          <IconButton
            label="Paste"
            icon={IconPaste}
            size={40}
            onClick={async () => {
              const t = await readClipboard();
              if (t) take(t);
            }}
          />
          <IconButton label="Scan a QR code" icon={IconScan} size={40} onClick={() => setScan(true)} />
        </div>
        <AnimatePresence initial={false}>
          {error && (
            <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="mt-2 px-1 text-[13.5px] leading-[1.45] text-down">
              {error}
            </motion.p>
          )}
          {isVault && !error && (
            <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="mt-2 px-1 text-[13.5px] leading-[1.45] text-up">
              This is your Vault deposit address.
            </motion.p>
          )}
        </AnimatePresence>
        {kind && (
          <div className="mt-5">
            <label htmlFor="send-memo" className="block px-1 text-[14px] font-medium text-ink-2">
              {words.label} <span className="text-ink-3">(only if they gave you one)</span>
            </label>
            <input
              id="send-memo"
              value={memo}
              onChange={(e) => onMemo(e.target.value)}
              inputMode={kind === 'tag' ? 'numeric' : 'text'}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              placeholder={words.sample}
              className={cx('mt-2 h-[54px] w-full rounded-2xl bg-sheet px-4 text-[15.5px] outline-none ring-1 transition-shadow placeholder:text-ink-3', memoError ? 'ring-down/70' : 'ring-line focus:ring-2 focus:ring-focus')}
            />
            <p className={cx('mt-2 px-1 text-[13.5px] leading-[1.45]', memoError ? 'text-down' : 'text-ink-3')}>{memoError ?? `Exchanges use it to find your account. Without the ${words.label.toLowerCase()} they show, coins sent to them can be lost.`}</p>
          </div>
        )}
        {recent.length > 0 && !value && (
          <section className="mt-7">
            <h2 className="px-1 pb-1 text-[13.5px] font-medium text-ink-3">Recent</h2>
            {recent.map((r) => (
              <button key={r} type="button" onClick={() => onChange(r)} className="flex w-full items-center gap-3 rounded-2xl px-1 py-2.5 text-left hover:bg-raised">
                <NetBadge net={asset.net} size={32} className="ring-0" />
                <span className="mono-addr text-[14px]">{shortAddress(r, 10, 8)}</span>
              </button>
            ))}
          </section>
        )}
        <Notice className="mt-6">Make sure the address is for {n.name}. Coins sent on the wrong network cannot be brought back.</Notice>
      </div>
      <div className="shrink-0 px-5 pb-[calc(env(safe-area-inset-bottom)+16px)] pt-3">
        <Button disabled={!addr || Boolean(error) || Boolean(memoError)} onClick={() => addr && onNext(addr)}>
          Continue
        </Button>
      </div>
      <ScanSheet
        open={scan}
        onClose={() => setScan(false)}
        onText={(t) => {
          setScan(false);
          take(t);
        }}
      />
    </div>
  );
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'del'];

function Keypad({ onKey }: { onKey: (k: string) => void }) {
  return (
    <div className="grid grid-cols-3 gap-1 px-4">
      {KEYS.map((k) => (
        <motion.button
          key={k}
          type="button"
          whileTap={{ scale: 0.9, backgroundColor: 'rgba(127,127,127,0.12)' }}
          transition={spring.tap}
          onClick={() => {
            haptic('tick');
            onKey(k);
          }}
          aria-label={k === 'del' ? 'Delete' : k === '.' ? 'Decimal point' : k}
          className="flex h-[58px] items-center justify-center rounded-2xl text-[26px] font-medium text-ink"
        >
          {k === 'del' ? (
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21 5H9l-6 7 6 7h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1z" />
              <path d="m17 9-5 6M12 9l5 6" />
            </svg>
          ) : (
            k
          )}
        </motion.button>
      ))}
    </div>
  );
}

function applyKey(text: string, k: string, maxFrac: number): string {
  if (k === 'del') return text.slice(0, -1);
  if (k === '.') {
    if (text.includes('.') || maxFrac === 0) return text;
    return text ? `${text}.` : '0.';
  }
  if (text === '0') return k;
  const [, frac] = text.split('.');
  if (frac !== undefined && frac.length >= maxFrac) return text;
  if (text.replace('.', '').length >= 18) return text;
  return text + k;
}

function AmountStep({ asset, to, memo, initial, onReview, vault }: { asset: Asset; to: string; memo: string | null; initial?: string; onReview: (plan: SendPlan) => void; vault: VaultInfo | null }) {
  const h = useHoldings();
  const { addressOf, config } = useWallet();
  const n = mustNetwork(asset.net);
  const from = addressOf(asset.net) || '';
  const balance = h.balanceOf(asset);
  const price = h.priceOf(asset);
  const fiatRate = price !== null ? h.toFiat(price) : null;
  const [unit, setUnit] = useState<'coin' | 'fiat'>('coin');
  const [text, setText] = useState(initial || '');
  const [busy, setBusy] = useState(false);
  const [maxBusy, setMaxBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shake, setShake] = useState(0);
  const [preview, setPreview] = useState<SendPlan | null>(null);
  const allowGasless = Boolean(config?.gasless) && mayGoFree(asset);
  const isVault = Boolean(vault?.depositAddress && normalizeAddress('56', vault.depositAddress) === to && asset.net === '56');

  const raw = useMemo(() => {
    if (!text) return null;
    if (unit === 'coin') return parseAmount(text, asset.decimals);
    if (!fiatRate) return null;
    const v = Number(text);
    if (!Number.isFinite(v)) return null;
    const coin = v / fiatRate;
    return parseAmount(trimDecimal(coin.toFixed(Math.min(asset.decimals, 12)), asset.decimals), asset.decimals);
  }, [text, unit, fiatRate, asset.decimals]);

  const minVault = isVault && vault ? parseAmount(vault.minDeposit, VAULT_COIN.decimals) : null;
  const over = raw !== null && raw > balance;
  const under = raw !== null && minVault !== null && raw < minVault;
  const amountError = over ? `You have ${formatAmount(balance, asset.decimals)} ${asset.symbol}.` : under ? `Your Vault credits deposits of at least ${vault?.minDeposit} USDT.` : null;

  useEffect(() => {
    setPreview(null);
    if (!raw || raw <= 0n || over || under) return;
    let alive = true;
    const t = window.setTimeout(() => {
      planSend({ asset, from, to, amount: raw, allowGasless, memo })
        .then((p) => alive && setPreview(p))
        .catch(() => undefined);
    }, 450);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [raw, over, under, asset, from, to, memo, allowGasless]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (/^[0-9]$/.test(e.key)) setText((t) => applyKey(t, e.key, unit === 'coin' ? asset.decimals : 2));
      else if (e.key === '.' || e.key === ',') setText((t) => applyKey(t, '.', unit === 'coin' ? asset.decimals : 2));
      else if (e.key === 'Backspace') setText((t) => applyKey(t, 'del', 0));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [unit, asset.decimals]);

  useEffect(() => {
    if (amountError) {
      setShake((s) => s + 1);
      haptic('error');
    }
  }, [amountError]);

  const flip = () => {
    if (!fiatRate) return;
    haptic('tick');
    if (raw && raw > 0n) {
      const coin = toNumber(raw, asset.decimals);
      setText(unit === 'coin' ? (coin * fiatRate).toFixed(2).replace(/\.00$/, '') : trimDecimal(toDecimal(raw, asset.decimals), Math.min(8, asset.decimals)));
    }
    setUnit((u) => (u === 'coin' ? 'fiat' : 'coin'));
  };

  const setMax = async () => {
    setMaxBusy(true);
    setError(null);
    try {
      const max = await maxSendable({ asset, from, to, balance, allowGasless, memo });
      if (max <= 0n) {
        setError(isNative(asset) ? `Your ${asset.symbol} is not enough to cover the network fee.` : 'Nothing to send yet.');
        return;
      }
      setUnit('coin');
      setText(trimDecimal(toDecimal(max, asset.decimals), asset.decimals));
    } catch {
      setError('Could not work out the maximum. Check your connection.');
    } finally {
      setMaxBusy(false);
    }
  };

  const review = async () => {
    if (!raw || raw <= 0n || amountError) return;
    setBusy(true);
    setError(null);
    try {
      const p = preview && preview.amount === raw ? preview : await planSend({ asset, from, to, amount: raw, allowGasless, memo });
      checkPlan(p, balance);
      onReview(p);
    } catch (e) {
      setError(e instanceof SendError ? e.message : 'This payment could not be prepared. Check your connection and try again.');
      setShake((s) => s + 1);
    } finally {
      setBusy(false);
    }
  };

  const display = text || '0';
  const secondary = (() => {
    if (!fiatRate) return null;
    if (unit === 'coin') return raw ? h.money(toNumber(raw, asset.decimals) * (price as number)) : h.money(0);
    return `${raw ? formatAmount(raw, asset.decimals) : '0'} ${asset.symbol}`;
  })();
  const feeLine = preview ? (preview.fee.gasless ? 'Network fee paid by Digamber' : `Network fee about ${formatAmount(preview.fee.typical, preview.feeAsset?.decimals ?? n.decimals, { max: 6 })} ${preview.feeAsset?.symbol ?? n.symbol}`) : null;
  const size = display.length > 12 ? 'text-[40px]' : display.length > 9 ? 'text-[50px]' : 'text-[62px]';

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-center gap-2 px-5 text-[14px] text-ink-3">
        <span>To</span>
        <NetBadge net={asset.net} size={18} className="ring-0" />
        <span className="mono-addr text-[13.5px] text-ink-2">{shortAddress(to, 8, 6)}</span>
      </div>
      <div className="flex flex-1 flex-col items-center justify-center px-5">
        <motion.div key={shake} animate={shake ? { x: [0, -12, 10, -7, 4, 0] } : undefined} transition={{ duration: 0.4 }} className={cx('flex max-w-full items-baseline gap-1.5 font-semibold tracking-[-0.04em] tnum', size, amountError ? 'text-down' : 'text-ink')}>
          {unit === 'fiat' && <span className="text-ink-3">{h.money(0).replace(/[\d.,\s]/g, '')}</span>}
          <motion.span key={display} initial={{ y: 10, opacity: 0.5 }} animate={{ y: 0, opacity: 1 }} transition={spring.bouncy} className="min-w-0 truncate">
            {display}
          </motion.span>
          {unit === 'coin' && <span className="text-[0.42em] font-semibold tracking-[-0.01em] text-ink-3">{asset.symbol}</span>}
        </motion.div>
        <div className="mt-3 flex h-9 items-center gap-2">
          {secondary && (
            <button type="button" onClick={flip} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-raised px-3.5 text-[14.5px] font-medium text-ink-2 hover:bg-sunken tnum">
              {secondary}
              <IconFlip size={15} />
            </button>
          )}
          <button type="button" onClick={setMax} disabled={maxBusy} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-raised px-3.5 text-[14.5px] font-semibold text-ink hover:bg-sunken">
            {maxBusy ? <Spinner size={14} /> : null}
            Max
          </button>
        </div>
        <p className="mt-3 h-5 text-[13.5px] text-ink-3">{amountError || error ? <span className="text-down">{amountError || error}</span> : feeLine || `Balance ${formatAmount(balance, asset.decimals)} ${asset.symbol}`}</p>
      </div>
      <Keypad onKey={(k) => setText((t) => applyKey(t, k, unit === 'coin' ? asset.decimals : 2))} />
      <div className="shrink-0 px-5 pb-[calc(env(safe-area-inset-bottom)+16px)] pt-3">
        <Button loading={busy} disabled={!raw || raw <= 0n || Boolean(amountError)} onClick={review}>
          Review
        </Button>
      </div>
    </div>
  );
}

function SuccessMark() {
  return (
    <div className="relative flex h-28 w-28 items-center justify-center">
      <span className="ring-pulse absolute inset-0 rounded-full bg-up/25" />
      <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={spring.bouncy} className="absolute inset-2 rounded-full bg-up" />
      <svg width="54" height="54" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" className="relative" aria-hidden="true">
        <motion.path d="m5 12.5 4.5 4.5L19 7.5" initial={{ pathLength: 0.02, pathSpacing: 3, opacity: 0 }} animate={{ pathLength: 1, pathSpacing: 3, opacity: 1 }} transition={{ duration: 0.45, delay: 0.25, ease: [0.22, 1, 0.36, 1], opacity: { duration: 0.01, delay: 0.25 } }} />
      </svg>
    </div>
  );
}

export function Sent({ asset, amount, to, hash, title = 'Sent', note, onDone }: { asset: Asset; amount: bigint; to: string; hash: string | null; title?: string; note?: string; onDone: () => void }) {
  const n = mustNetwork(asset.net);
  useEffect(() => {
    haptic('success');
  }, []);
  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
        <SuccessMark />
        <motion.h1 initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring.soft, delay: 0.35 }} className="mt-7 text-[28px] font-semibold tracking-[-0.025em]">
          {title}
        </motion.h1>
        <motion.p initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring.soft, delay: 0.42 }} className="mt-2 text-[16px] text-ink-2 tnum">
          {formatAmount(amount, asset.decimals, { max: 8 })} {asset.symbol} to {shortAddress(to)}
        </motion.p>
        <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.5 }} className="mt-1.5 max-w-[30ch] text-[14.5px] leading-[1.5] text-ink-3">
          {note || `It usually arrives within a few minutes on ${n.name}.`}
        </motion.p>
        {hash && (
          <motion.a initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.6 }} href={txUrl(n, hash)} target="_blank" rel="noopener noreferrer" className="mt-7 inline-flex h-11 items-center gap-2 rounded-full bg-raised px-5 text-[15px] font-semibold hover:bg-sunken">
            View on explorer
            <IconExternal size={17} />
          </motion.a>
        )}
      </div>
      <div className="shrink-0 px-5 pb-[calc(env(safe-area-inset-bottom)+16px)] pt-3">
        <Button onClick={onDone}>Done</Button>
      </div>
    </div>
  );
}

export function FeeText({ plan }: { plan: SendPlan }) {
  const n = mustNetwork(plan.asset.net);
  const h = useHoldings();
  if (plan.fee.gasless) return <span className="text-up">Free, paid by Digamber</span>;
  const p = plan.feeAsset ? null : h.priceOf(nativeOf(n.id));
  const decimals = plan.feeAsset?.decimals ?? n.decimals;
  return (
    <span className="text-right tnum">
      <span className="block">
        {formatAmount(plan.fee.typical, decimals, { max: 6 })} {plan.feeAsset?.symbol ?? n.symbol}
      </span>
      {p !== null && <span className="block text-[13px] font-normal text-ink-3">{h.money(toNumber(plan.fee.typical, decimals) * p)}</span>}
    </span>
  );
}

export function Send({ asset: initialAsset, to: initialTo, amount: initialAmount }: { asset?: Asset; to?: string; amount?: string }) {
  const nav = useNav();
  const { session, me } = useWallet();
  const h = useHoldings();
  const settle = useSettleRefresh();
  const pre = initialTo ? parsePayment(initialTo) : null;
  const [asset, setAsset] = useState<Asset | null>(initialAsset ?? null);
  const [step, setStep] = useState<Step>(initialAsset ? (initialTo ? 'amount' : 'to') : 'asset');
  const [firstStep] = useState(step);
  const [stepped, setStepped] = useState(false);
  const [dir, setDir] = useState(1);
  const [to, setTo] = useState(initialTo ? (pre?.address ?? initialTo) : '');
  const [memo, setMemo] = useState(pre?.memo ?? '');
  const [plan, setPlan] = useState<SendPlan | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ hash: string; plan: SendPlan; vault: boolean } | null>(null);
  const [vault, setVault] = useState<VaultInfo | null>(null);
  const toFilter = pre && !initialAsset ? pre.nets : null;

  useEffect(() => {
    if (!me?.signedIn) return;
    api
      .vault()
      .then(setVault)
      .catch(() => setVault(null));
  }, [me?.signedIn]);

  useEffect(() => {
    if (step === 'amount' && asset && !normalizeAddress(asset.net, to)) {
      setStepped(true);
      setStep('to');
    }
  }, [step, asset, to]);

  const go = (s: Step, d: number) => {
    setDir(d);
    setStepped(true);
    setStep(s);
  };

  const confirm = async () => {
    if (!plan || !session || sending) return;
    setSending(true);
    setError(null);
    try {
      const isVault = Boolean(vault?.depositAddress && plan.asset.net === '56' && normalizeAddress('56', vault.depositAddress) === plan.to);
      const hash = await sendPlan(session, plan);
      await h.addActivity(itemFor(isVault ? 'toVault' : 'sent', plan.asset, plan.amount, { id: `${plan.asset.net}:${hash}`, hash, counterparty: plan.to, gasless: plan.fee.gasless, status: 'pending', fee: plan.fee.typical.toString() }));
      settle();
      setPlan(null);
      setDone({ hash, plan, vault: isVault });
      go('done', 1);
    } catch (e) {
      setError(inWords(e, 'The payment was not sent. Check your activity, then try again.'));
    } finally {
      setSending(false);
    }
  };

  const title = step === 'asset' ? 'Send' : step === 'to' ? 'Send to' : step === 'amount' ? `Send ${asset?.symbol ?? ''}` : '';
  const backStep = step === 'amount' ? () => go('to', -1) : step === 'to' && !initialAsset ? () => go('asset', -1) : undefined;

  return (
    <div className="page bg-sheet">
      {step !== 'done' && <StepHeader title={title} onBack={backStep} onClose={nav.back} />}
      <div className="relative flex-1 overflow-hidden">
        <AnimatePresence custom={dir} mode="wait">
          <motion.div key={step} custom={dir} variants={slide} initial={step === firstStep && !stepped ? false : 'enter'} animate="center" exit="exit" transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }} className={cx('absolute inset-0', step === 'done' && 'pt-safe')}>
            {step === 'asset' && (
              <AssetStep
                toFilter={toFilter}
                onPick={(a) => {
                  setAsset(a);
                  if (to && normalizeAddress(a.net, to)) go('amount', 1);
                  else {
                    setTo('');
                    setMemo('');
                    go('to', 1);
                  }
                }}
              />
            )}
            {step === 'to' && asset && <ToStep asset={asset} value={to} memo={memo} onChange={setTo} onMemo={setMemo} vault={vault} onNext={(a) => (setTo(a), go('amount', 1))} />}
            {step === 'amount' && asset && <AmountStep asset={asset} to={to} memo={memoKind(asset.net) && memo.trim() ? memo.trim() : null} initial={initialAmount} vault={vault} onReview={setPlan} />}
            {step === 'done' && done && (
              <Sent asset={done.plan.asset} amount={done.plan.amount} to={done.plan.to} hash={done.hash} title={done.vault ? 'On its way to your Vault' : 'Sent'} note={done.vault ? 'Your Vault adds it to your balance after the network confirms it.' : undefined} onDone={() => nav.back()} />
            )}
          </motion.div>
        </AnimatePresence>
      </div>
      <ReviewSheet plan={plan} onClose={() => !sending && (setPlan(null), setError(null))} onConfirm={confirm} sending={sending} error={error} />
    </div>
  );
}

function ReviewSheet({ plan, onClose, onConfirm, sending, error }: { plan: SendPlan | null; onClose: () => void; onConfirm: () => void; sending: boolean; error: string | null }) {
  const h = useHoldings();
  const n = plan ? mustNetwork(plan.asset.net) : null;
  const usd = plan ? h.priceOf(plan.asset) : null;
  return (
    <Sheet open={Boolean(plan)} onClose={onClose} title="Review" busy={sending} flush>
      {plan && n && (
        <div>
          <div className="flex flex-col items-center pb-5 pt-1 text-center">
            <AssetIcon asset={plan.asset} size={52} />
            <p className="mt-3 text-[32px] font-semibold leading-tight tracking-[-0.03em] tnum">
              {formatAmount(plan.amount, plan.asset.decimals, { max: 8 })} <span className="text-ink-3">{plan.asset.symbol}</span>
            </p>
            {usd !== null && <p className="mt-1 text-[15px] text-ink-3 tnum">{h.money(toNumber(plan.amount, plan.asset.decimals) * usd)}</p>}
          </div>
          <div className="divide-y divide-line rounded-2xl bg-raised px-4">
            <Detail label="To">
              <span className="mono-addr text-[13.5px]">{shortAddress(plan.to, 10, 8)}</span>
            </Detail>
            {plan.memo && (
              <Detail label={memoWords(plan.asset.net).label}>
                <span className="break-all">{plan.memo}</span>
              </Detail>
            )}
            <Detail label="Network">
              <span className="inline-flex items-center gap-2">
                <NetBadge net={n.id} size={18} className="ring-0" />
                {n.name}
              </span>
            </Detail>
            <Detail label="Network fee">
              <FeeText plan={plan} />
            </Detail>
          </div>
          {plan.note && (
            <Notice className="mt-3" tone="info">
              {plan.note}
            </Notice>
          )}
          {error && (
            <Notice tone="bad" className="mt-3">
              {error}
            </Notice>
          )}
          <SheetFoot>
            <HoldButton loading={sending} busyText="Sending" onDone={onConfirm}>
              Hold to send
            </HoldButton>
          </SheetFoot>
        </div>
      )}
    </Sheet>
  );
}


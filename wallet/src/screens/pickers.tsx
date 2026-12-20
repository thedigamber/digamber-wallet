import { useMemo, useState } from 'react';
import { Token, chainById, tokenKey } from '../chain/chains';
import { formatAmount, formatFiat } from '../chain/format';
import { useHoldings, useMoney } from '../app/holdings';
import { CoinIcon } from '../ui/coin';
import { IconDown } from '../ui/icons';
import { Sheet, cx } from '../ui/kit';

export function TokenButton({ token, onClick, label = 'Coin' }: { token: Token; onClick: () => void; label?: string }) {
  const chain = chainById(token.chainId);
  return (
    <div>
      <span className="mb-1.5 block text-[14px] font-medium text-muted">{label}</span>
      <button type="button" onClick={onClick} className="flex h-14 w-full items-center gap-3 rounded-xl bg-surface-2 px-3.5 text-left hover:bg-surface-3">
        <CoinIcon token={token} size={32} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15.5px] font-semibold">{token.symbol}</span>
          <span className="block truncate text-[13px] text-subtle">{chain.name}</span>
        </span>
        <IconDown size={20} className="shrink-0 text-subtle" />
      </button>
    </div>
  );
}

export function TokenSheet({
  open,
  onClose,
  onPick,
  title,
  current,
  only,
}: {
  open: boolean;
  onClose: () => void;
  onPick: (t: Token) => void;
  title: string;
  current?: Token | null;
  only?: (t: Token) => boolean;
}) {
  const { holdings, fiat } = useHoldings();
  const { currency } = useMoney();
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return holdings
      .filter((h) => (only ? only(h.token) : true))
      .filter((h) => {
        if (!needle) return true;
        const c = chainById(h.token.chainId);
        return [h.token.symbol, h.token.name, c.name].some((s) => s.toLowerCase().includes(needle));
      })
      .sort((a, b) => (b.usd ?? 0) - (a.usd ?? 0) || Number(b.raw > 0n) - Number(a.raw > 0n));
  }, [holdings, q, only]);
  return (
    <Sheet
      open={open}
      onClose={() => {
        setQ('');
        onClose();
      }}
      title={title}
    >
      <label htmlFor="coin-search" className="sr-only">
        Search coins
      </label>
      <input
        id="coin-search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search coin or network"
        autoComplete="off"
        spellCheck={false}
        className="h-11 w-full rounded-xl bg-surface-2 px-3.5 text-[16px] text-fg outline-none ring-1 ring-transparent placeholder:text-subtle focus:ring-brass/60"
      />
      <ul className="mt-2">
        {list.map((h) => {
          const on = current && tokenKey(current) === tokenKey(h.token);
          return (
            <li key={tokenKey(h.token)}>
              <button
                type="button"
                onClick={() => {
                  setQ('');
                  onPick(h.token);
                }}
                aria-current={on || undefined}
                className={cx('flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-surface-2', on && 'bg-surface-2')}
              >
                <CoinIcon token={h.token} size={36} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15.5px] font-semibold">{h.token.symbol}</span>
                  <span className="block truncate text-[13px] text-subtle">{chainById(h.token.chainId).name}</span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="tnum block text-[15px] font-medium">{formatAmount(h.raw, h.token.decimals, { stable: false, max: 6 })}</span>
                  {h.usd !== null && h.raw > 0n && <span className="tnum block text-[13px] text-subtle">{formatFiat(fiat(h.usd), currency)}</span>}
                </span>
              </button>
            </li>
          );
        })}
        {!list.length && <li className="py-8 text-center text-[14.5px] text-subtle">No coins match that search.</li>}
      </ul>
    </Sheet>
  );
}

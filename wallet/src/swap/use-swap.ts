import { useEffect, useMemo, useRef, useState } from 'react';
import { priceId, assetKey, type Asset } from '../chain/assets';
import { nativeOf } from '../chain/assets';
import { ownerOf } from '../chain/engine';
import type { Addresses } from '../core/keys';
import { api } from '../app/api';
import { useHoldings } from '../app/holdings';
import { EMPTY_BOARD, watchQuotes, type Board, type QuoteWatch } from './quotes';
import type { SwapAsk } from './types';

export function usePrices(assets: Asset[]): (a: Asset) => number | null {
  const h = useHoldings();
  const [own, setOwn] = useState<Record<string, number>>({});
  const missing = assets.filter((a) => h.priceOf(a) === null && priceId(a) !== null);
  const key = [...new Set(missing.map((a) => priceId(a) as string))].join('|');
  useEffect(() => {
    if (!key) return;
    let alive = true;
    const load = () =>
      api
        .tokenPrices(key.split('|'))
        .then((r) => {
          if (!alive || !r?.prices) return;
          setOwn((p) => {
            const next = { ...p };
            for (const [id, v] of Object.entries(r.prices)) if (v && Number.isFinite(v.usd) && v.usd > 0) next[id] = v.usd;
            return next;
          });
        })
        .catch(() => undefined);
    load();
    const t = window.setInterval(load, 60_000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, [key]);
  return (a) => h.priceOf(a) ?? own[priceId(a) ?? ''] ?? null;
}

export interface QuoteInput {
  from: Asset | null;
  to: Asset | null;
  amount: bigint | null;
  recipient: string | null;
  recipientMemo: string | null;
  slippage: number;
  addresses: Addresses | null;
  on: readonly string[];
  paused: boolean;
}

export function useQuotes(q: QuoteInput, priceOf: (a: Asset) => number | null): { board: Board; asking: boolean; ask: (() => SwapAsk) | null; again: () => void } {
  const [state, setState] = useState<{ key: string; board: Board }>({ key: '', board: EMPTY_BOARD });
  const watch = useRef<QuoteWatch | null>(null);
  const prices = useRef(priceOf);
  prices.current = priceOf;
  const ready = Boolean(q.from && q.to && q.amount && q.amount > 0n && q.recipient && q.addresses && assetKey(q.from) !== assetKey(q.to));
  const key = ready ? [assetKey(q.from as Asset), assetKey(q.to as Asset), String(q.amount), q.recipient, q.recipientMemo ?? '', q.slippage, q.on.join(',')].join('~') : '';
  const make = useMemo(() => {
    if (!ready || !q.from || !q.to || !q.amount || !q.recipient || !q.addresses) return null;
    const { from, to, amount, recipient, recipientMemo, addresses, slippage } = q;
    const sender = ownerOf(addresses, from.net);
    return (signal: AbortSignal): SwapAsk => ({ from, to, amount, sender, recipient, recipientMemo, addresses, slippage, fromUsd: prices.current(from), toUsd: prices.current(to), nativeUsd: prices.current(nativeOf(from.net)), signal });
  }, [key]);
  useEffect(() => {
    if (!make || q.paused) return;
    let w: QuoteWatch | null = null;
    const t = window.setTimeout(() => {
      w = watchQuotes(make, q.on, (board) => setState({ key, board }));
      watch.current = w;
    }, 420);
    return () => {
      window.clearTimeout(t);
      w?.stop();
      if (watch.current === w) watch.current = null;
    };
  }, [make, key, q.paused]);
  const fresh = state.key === key && key !== '';
  return {
    board: fresh ? state.board : EMPTY_BOARD,
    asking: key !== '' && (!fresh || state.board.waiting > 0),
    ask: make ? () => make(new AbortController().signal) : null,
    again: () => watch.current?.again(),
  };
}

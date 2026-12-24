import type { Asset } from '../../chain/assets';
import type { Followed, Ready, SwapAction, SwapAsk, SwapService, SwapState } from '../types';
import { NoOffer } from '../types';
import { ACROSS, code, DEBRIDGE, EVM_ZERO, isEvm, onBoth, RELAY, SOL_NATIVE, TRX_NATIVE } from '../nets';
import { lessSlip, whole } from '../units';
import { call, evmToken, hashOf, make, messageOf, query, soon } from './shared';

function dlnToken(a: Asset): string {
  if (a.address) return a.address;
  return a.net === 'sol' ? SOL_NATIVE : a.net === 'tron' ? TRX_NATIVE : EVM_ZERO;
}

interface DlnQuote {
  estimation?: { srcChainTokenIn?: { amount?: string }; dstChainTokenOut?: { amount?: string; recommendedAmount?: string } };
  tx?: { to?: string; data?: string; value?: string; allowanceTarget?: string };
  orderId?: string;
  fixFee?: string;
  order?: { approximateFulfillmentDelay?: number };
}

export const debridge: SwapService = {
  id: 'debridge',
  name: 'deBridge',
  site: 'https://debridge.com',
  fits: (a) => a.from.net !== a.to.net && onBoth(DEBRIDGE, a.from, a.to) && a.from.net !== 'tron',
  async offers(ask) {
    if (ask.recipientMemo) return [];
    const base = { srcChainId: code(DEBRIDGE, ask.from.net), srcChainTokenIn: dlnToken(ask.from), srcChainTokenInAmount: ask.amount.toString(), dstChainId: code(DEBRIDGE, ask.to.net), dstChainTokenOut: dlnToken(ask.to), dstChainTokenOutAmount: 'auto', prependOperatingExpenses: false };
    const load = async (signal: AbortSignal | null, full: boolean) =>
      call<DlnQuote>(signal ? { signal } : null, 'debridge', `/dln/order/create-tx${query({ ...base, ...(full ? { dstChainTokenOutRecipient: ask.recipient, senderAddress: ask.sender, srcChainOrderAuthorityAddress: ask.sender, dstChainOrderAuthorityAddress: ask.recipient, enableEstimate: false } : {}) })}`).catch((e) => {
        if (/small|not enough|minimum|cover/i.test(messageOf(e))) throw new NoOffer('small');
        throw new NoOffer('none');
      });
    const q = await load(ask.signal, false);
    const out = whole(q.estimation?.dstChainTokenOut?.recommendedAmount ?? q.estimation?.dstChainTokenOut?.amount);
    if (out <= 0n) return [];
    return [
      make({
        service: 'debridge',
        name: 'deBridge',
        icon: 'debridge',
        out,
        min: out,
        seconds: (q.order?.approximateFulfillmentDelay ?? 5) + 10,
        toll: whole(q.fixFee ?? '0'),
        route: 'contract',
        prepare: async (): Promise<Ready> => {
          const x = await load(null, true);
          const amount = whole(x.estimation?.dstChainTokenOut?.recommendedAmount ?? x.estimation?.dstChainTokenOut?.amount);
          if (!x.tx?.data || amount <= 0n) throw new NoOffer('none');
          const action: SwapAction = isEvm(ask.from.net)
            ? { kind: 'evm', to: String(x.tx.to), data: x.tx.data, value: whole(x.tx.value ?? '0'), spender: ask.from.address ? x.tx.allowanceTarget ?? x.tx.to ?? null : null, gas: null }
            : { kind: 'sol', tx: x.tx.data };
          return { out: amount, min: amount, action, track: { service: 'debridge', ...(x.orderId ? { id: x.orderId } : {}) }, until: soon(28) };
        },
      }),
    ];
  },
  async state(f: Followed): Promise<SwapState> {
    let id = f.track.id ?? '';
    if (!id) {
      const r = await call<{ orderIds?: string[] }>(null, 'debridge', `/dln/tx/${f.hash}/order-ids`);
      id = r.orderIds?.[0] ?? '';
      if (!id) return { phase: 'waiting' };
    }
    const link = `https://app.debridge.com/order?orderId=${id}`;
    const r = await call<{ status?: string }>(null, 'debridge', `/dln/order/${id}/status`);
    const s = String(r.status ?? '');
    if (/Fulfilled|SentUnlock|ClaimedUnlock/i.test(s)) return { phase: 'done', link };
    if (/SentOrderCancel|ClaimedOrderCancel/i.test(s)) return { phase: 'refunded', link };
    if (/OrderCancelled/i.test(s)) return { phase: 'failed', link };
    return { phase: /Created/i.test(s) ? 'moving' : 'waiting', link };
  },
};

interface AcrossQuote {
  expectedOutputAmount?: string;
  minOutputAmount?: string;
  expectedFillTime?: number;
  approvalTxns?: Array<{ to: string; data: string }>;
  checks?: { allowance?: { spender?: string } };
  swapTx?: { to?: string; data?: string; value?: string };
  steps?: { bridge?: { outputAmount?: string } };
}

export const across: SwapService = {
  id: 'across',
  name: 'Across',
  site: 'https://across.to',
  fits: (a) => a.from.net !== a.to.net && onBoth(ACROSS, a.from, a.to),
  async offers(ask) {
    const path = `/swap/approval${query({ tradeType: 'exactInput', amount: ask.amount.toString(), inputToken: evmToken(ask.from, 'zero'), outputToken: evmToken(ask.to, 'zero'), originChainId: code(ACROSS, ask.from.net), destinationChainId: code(ACROSS, ask.to.net), depositor: ask.sender, recipient: ask.recipient, slippage: ask.slippage / 10_000, skipOriginTxEstimation: true })}`;
    const load = async (signal: AbortSignal | null) =>
      call<AcrossQuote>(signal ? { signal } : null, 'across', path).catch((e) => {
        if (/too low|minimum|cover/i.test(messageOf(e))) throw new NoOffer('small');
        throw new NoOffer('none');
      });
    const read = (x: AcrossQuote) => {
      const out = whole(x.expectedOutputAmount ?? x.steps?.bridge?.outputAmount);
      return { out, min: x.minOutputAmount ? whole(x.minOutputAmount) : lessSlip(out, ask.slippage) };
    };
    const q = await load(ask.signal);
    const n = read(q);
    if (n.out <= 0n) return [];
    return [
      make({
        service: 'across',
        name: 'Across',
        icon: 'across',
        ...n,
        seconds: q.expectedFillTime ?? 10,
        route: 'contract',
        prepare: async (): Promise<Ready> => {
          const x = await load(null);
          if (!x.swapTx?.to || !x.swapTx.data) throw new NoOffer('none');
          return { ...read(x), action: { kind: 'evm', to: x.swapTx.to, data: x.swapTx.data, value: whole(x.swapTx.value ?? '0'), spender: ask.from.address ? x.checks?.allowance?.spender ?? x.swapTx.to : null, gas: null }, track: { service: 'across' }, until: soon(40) };
        },
      }),
    ];
  },
  async state(f: Followed): Promise<SwapState> {
    const link = `https://app.across.to/transactions?search=${f.hash}`;
    const r = await call<{ status?: string; fillTx?: string; fillTxnRef?: string }>(null, 'across', `/deposit/status${query({ depositTxnRef: f.hash })}`);
    if (r.status === 'filled') return { phase: 'done', outHash: hashOf(r.fillTxnRef ?? r.fillTx), link };
    if (r.status === 'refunded') return { phase: 'refunded', link };
    if (r.status === 'expired') return { phase: 'action', link };
    return { phase: r.status === 'pending' ? 'moving' : 'waiting', link };
  },
};

interface RelayStep {
  id?: string;
  kind?: string;
  requestId?: string;
  depositAddress?: string;
  items?: Array<{ data?: { to?: string; data?: string; value?: string; chainId?: number; psbt?: string; instructions?: unknown; addressLookupTableAddresses?: string[]; parameter?: unknown; type?: string } }>;
}

interface RelayQuote {
  steps?: RelayStep[];
  details?: { currencyOut?: { amount?: string; minimumAmount?: string }; timeEstimate?: number };
  fees?: { gas?: { amountUsd?: string } };
}

function relayToken(a: Asset): string {
  if (a.address) return a.address;
  if (a.net === 'sol') return SOL_NATIVE;
  if (a.net === 'btc') return 'bc1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqmql8k8';
  if (a.net === 'tron') return TRX_NATIVE;
  return EVM_ZERO;
}

export const relay: SwapService = {
  id: 'relay',
  name: 'Relay',
  site: 'https://relay.link',
  fits: (a) => onBoth(RELAY, a.from, a.to) && a.from.net !== 'ton' && a.to.net !== 'ton',
  async offers(ask) {
    const far = !isEvm(ask.from.net);
    if (far && ask.from.address) return [];
    const json = {
      user: ask.sender,
      recipient: ask.recipient,
      originChainId: Number(code(RELAY, ask.from.net)),
      destinationChainId: Number(code(RELAY, ask.to.net)),
      originCurrency: relayToken(ask.from),
      destinationCurrency: relayToken(ask.to),
      amount: ask.amount.toString(),
      tradeType: 'EXACT_INPUT',
      slippageTolerance: String(ask.slippage),
      refundTo: ask.sender,
      ...(far ? { useDepositAddress: true } : {}),
    };
    const load = async (signal: AbortSignal | null) =>
      call<RelayQuote>(signal ? { signal } : null, 'relay', '/quote/v2', { json }).catch((e) => {
        if (/too low|minimum|small/i.test(messageOf(e))) throw new NoOffer('small');
        throw new NoOffer('none');
      });
    const read = (x: RelayQuote) => ({ out: whole(x.details?.currencyOut?.amount), min: whole(x.details?.currencyOut?.minimumAmount ?? x.details?.currencyOut?.amount) });
    const q = await load(ask.signal);
    const n = read(q);
    if (n.out <= 0n) return [];
    return [
      make({
        service: 'relay',
        name: 'Relay',
        icon: 'relay',
        ...n,
        seconds: q.details?.timeEstimate ?? null,
        gasUsd: Number(q.fees?.gas?.amountUsd ?? NaN) || null,
        route: far ? 'deposit' : 'contract',
        prepare: async (): Promise<Ready> => {
          const x = await load(null);
          const steps = (x.steps ?? []).filter((s) => s.id !== 'approve');
          const step = steps[0];
          if (!step || steps.length !== 1) throw new NoOffer('none');
          const id = step.requestId ?? '';
          const track = { service: 'relay', ...(id ? { id } : {}) };
          if (far) {
            if (!step.depositAddress) throw new NoOffer('none');
            return { ...read(x), action: { kind: 'pay', to: step.depositAddress, amount: ask.amount, memo: null }, track: { ...track, deposit: step.depositAddress }, until: soon(120) };
          }
          const t = step.items?.[0]?.data;
          if (!t?.to || !t.data) throw new NoOffer('none');
          return { ...read(x), action: { kind: 'evm', to: t.to, data: t.data, value: whole(t.value ?? '0'), spender: ask.from.address ? t.to : null, gas: null }, track, until: soon(28) };
        },
      }),
    ];
  },
  async state(f: Followed): Promise<SwapState> {
    const link = `https://relay.link/transaction/${f.track.id ?? f.hash}`;
    if (!f.track.id) return { phase: 'waiting', link };
    const r = await call<{ status?: string; txHashes?: string[] }>(null, 'relay', `/intents/status/v3${query({ requestId: f.track.id })}`);
    if (r.status === 'success') return { phase: 'done', outHash: hashOf(r.txHashes?.[0]), link };
    if (r.status === 'refund' || r.status === 'refunded') return { phase: 'refunded', link };
    if (r.status === 'failure') return { phase: 'failed', link };
    return { phase: r.status === 'pending' || r.status === 'submitted' || r.status === 'delayed' ? 'moving' : 'waiting', link };
  },
};

export type { SwapAsk };

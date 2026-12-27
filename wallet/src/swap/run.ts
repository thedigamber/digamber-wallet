import { getAddress } from 'ethers';
import { mustNetwork, type EvmNetwork } from '../chain/networks';
import { checkPlan, planSend, sendPlan, type Signer } from '../chain/engine';
import { erc20, evmAllowance, evmBundle, evmDeliver, evmMined, evmQuote, type BundleCall } from '../chain/evm';
import { SendError, type FeeQuote } from '../chain/types';
import { solSecret, tronKey } from '../core/keys';
import { judge, simulateCalls } from './check';
import { isEvm } from './nets';
import type { Offer, Ready, SwapAsk } from './types';
import { NoOffer } from './types';
import { usdOf } from './units';

export type RunStep = 'allow' | 'confirm' | 'send' | 'sign';

export interface Review {
  offer: Offer;
  ready: Ready;
  fee: FeeQuote;
  feeCoin: { symbol: string; decimals: number };
  toll: bigint;
  allow: boolean;
  checked: boolean;
  note: string | null;
  go: (signer: Signer, report: (step: RunStep) => void) => Promise<string>;
}

type Draft = Omit<Review, 'offer' | 'ready'>;

export class RouteError extends Error {}

const STALE = 'This price has expired. Get a new one.';
const FAILS = 'This route would fail right now. Pick another one.';
const UNSAFE = 'This route asks for more than it should, so it was stopped. Pick another one.';
const LESS = 'This route would give you less than it promises. Pick another one.';

const free: FeeQuote = { gasless: false, sponsor: null, typical: 0n, max: 0n };

function coinOf(net: string): { symbol: string; decimals: number } {
  const n = mustNetwork(net);
  return { symbol: n.symbol, decimals: n.decimals };
}

function enough(o: { ask: SwapAsk; balance: bigint; native: bigint; feeMax: bigint; value: bigint }): void {
  const n = mustNetwork(o.ask.from.net);
  if (o.ask.from.address && o.ask.amount > o.balance) throw new SendError('TOO_MUCH', `You have less ${o.ask.from.symbol} than this amount.`);
  if (o.value + o.feeMax > o.native) {
    if (o.ask.from.address) throw new SendError('NO_GAS', `You need a little more ${n.symbol} on ${n.name} for the network fee.`);
    throw new SendError('TOO_MUCH', `This amount and the network fee add up to more ${n.symbol} than you have.`);
  }
}

async function payDraft(ask: SwapAsk, balance: bigint, to: string, amount: bigint, extra: { memo?: string | null; note?: string | null }): Promise<Draft> {
  const plan = await planSend({ asset: ask.from, from: ask.sender, to, amount, allowGasless: false, memo: extra.memo ?? null, note: extra.note ?? null });
  checkPlan(plan, balance);
  return {
    fee: plan.fee,
    feeCoin: plan.feeAsset ? { symbol: plan.feeAsset.symbol, decimals: plan.feeAsset.decimals } : coinOf(ask.from.net),
    toll: 0n,
    allow: false,
    checked: true,
    note: plan.note,
    go: async (signer, report) => {
      report('send');
      return sendPlan(signer, plan);
    },
  };
}

const RESET_FIRST = new Set(['1:0xdac17f958d2ee523a2206206994597c13d831ec7']);

async function approvals(ask: SwapAsk, spender: string | null): Promise<Array<{ to: string; data: string; value: bigint }>> {
  if (!spender || !ask.from.address) return [];
  const token = ask.from.address;
  const have = await evmAllowance(Number(ask.from.net), token, ask.sender, spender);
  if (have >= ask.amount) return [];
  const approve = (amount: bigint) => ({ to: token, data: erc20.encodeFunctionData('approve', [spender, amount]), value: 0n });
  return have > 0n && RESET_FIRST.has(`${ask.from.net}:${token.toLowerCase()}`) ? [approve(0n), approve(ask.amount)] : [approve(ask.amount)];
}

const more = (gas: bigint) => (gas * 13n) / 10n + 20_000n;

function fairToll(ask: SwapAsk, extra: bigint): boolean {
  if (extra <= 0n) return true;
  const n = mustNetwork(ask.from.net);
  const usd = usdOf(extra, n.decimals, ask.nativeUsd);
  if (usd === null) return true;
  const paid = usdOf(ask.amount, ask.from.decimals, ask.fromUsd) ?? 0;
  return usd <= Math.max(30, paid * 0.1);
}

async function evmDraft(ask: SwapAsk, balance: bigint, ready: Ready, a: Extract<Ready['action'], { kind: 'evm' }>): Promise<Draft> {
  const chainId = Number(ask.from.net);
  const n = mustNetwork(ask.from.net) as EvmNetwork;
  const to = getAddress(a.to);
  if (ask.from.address && getAddress(ask.from.address) === to) throw new RouteError(UNSAFE);
  if (!ask.from.address && a.value < ask.amount) throw new RouteError(FAILS);
  const extra = ask.from.address ? a.value : a.value - ask.amount;
  if (!fairToll(ask, extra)) throw new RouteError(UNSAFE);
  const pre = await approvals(ask, a.spender);
  const calls = [...pre, { to, data: a.data, value: a.value }];
  const sameNet = ask.from.net === ask.to.net;
  const sim = await simulateCalls(chainId, ask.sender, calls);
  let gas: bigint[];
  let checked = false;
  if (sim) {
    const verdict = judge({ sim, from: ask.sender, spends: { token: ask.from.address, amount: ask.amount, value: a.value }, gets: sameNet ? { who: ask.recipient, token: ask.to.address, min: ready.min } : null, spender: a.spender });
    if (verdict === 'unsafe') throw new RouteError(UNSAFE);
    if (verdict === 'less') throw new RouteError(LESS);
    if (verdict === 'fails') {
      if (ask.from.address && ask.amount > balance) throw new SendError('TOO_MUCH', `You have less ${ask.from.symbol} than this amount.`);
      throw new RouteError(FAILS);
    }
    gas = sim.gas.map(more);
    checked = true;
  } else if (!pre.length) {
    const q = await evmQuote({ chainId, from: ask.sender, to, value: a.value, data: a.data, gas: a.gas });
    if (q.trouble) throw new RouteError(FAILS);
    gas = [BigInt(q.request.gasLimit ?? 0n)];
  } else {
    gas = [...pre.map(() => 90_000n), a.gas && a.gas > 100_000n ? a.gas : 900_000n];
  }
  const bundle: BundleCall[] = calls.map((c, i) => ({ ...c, gas: gas[i] }));
  const { requests, fee, nativeBalance } = await evmBundle(n.chainId, ask.sender, bundle);
  enough({ ask, balance, native: nativeBalance, feeMax: fee.max, value: a.value });
  return {
    fee,
    feeCoin: coinOf(ask.from.net),
    toll: extra,
    allow: pre.length > 0,
    checked,
    note: null,
    go: async (signer, report) => {
      let last = '';
      for (let i = 0; i < requests.length; i++) {
        const final = i === requests.length - 1;
        report(final ? 'send' : 'allow');
        try {
          last = await evmDeliver(signer.wallet, chainId, requests[i]);
        } catch (e) {
          if (i === 0 || !last) throw e;
          report('confirm');
          if (!(await evmMined(chainId, last))) throw new SendError('FAILED', 'The permission did not go through, so nothing was swapped.');
          report(final ? 'send' : 'allow');
          last = await evmDeliver(signer.wallet, chainId, requests[i]);
        }
      }
      return last;
    },
  };
}

async function orderDraft(ask: SwapAsk, balance: bigint, a: Extract<Ready['action'], { kind: 'order' }>): Promise<Draft> {
  const chainId = Number(ask.from.net);
  if (ask.amount > balance) throw new SendError('TOO_MUCH', `You have less ${ask.from.symbol} than this amount.`);
  const m = a.message;
  if (String(m.receiver).toLowerCase() !== ask.recipient.toLowerCase() || BigInt(String(m.sellAmount)) !== ask.amount || String(m.sellToken).toLowerCase() !== ask.from.address?.toLowerCase()) throw new RouteError(UNSAFE);
  const pre = await approvals(ask, a.spender);
  let fee = free;
  let requests: Awaited<ReturnType<typeof evmBundle>>['requests'] = [];
  if (pre.length) {
    const b = await evmBundle(chainId, ask.sender, pre.map((c) => ({ ...c, gas: 80_000n })));
    fee = b.fee;
    requests = b.requests;
    enough({ ask, balance, native: b.nativeBalance, feeMax: fee.max, value: 0n });
  }
  return {
    fee,
    feeCoin: coinOf(ask.from.net),
    toll: 0n,
    allow: pre.length > 0,
    checked: true,
    note: null,
    go: async (signer, report) => {
      for (const r of requests) {
        report('allow');
        const hash = await evmDeliver(signer.wallet, chainId, r);
        report('confirm');
        if (!(await evmMined(chainId, hash))) throw new SendError('FAILED', 'The permission did not go through, so nothing was swapped.');
      }
      report('sign');
      const signature = await signer.wallet.signTypedData(a.domain, a.types, a.message);
      report('send');
      return a.submit(signature);
    },
  };
}

function withSol<T>(signer: Signer, work: (secret: Uint8Array) => T): T {
  const secret = solSecret(signer.phrase, signer.solPath);
  try {
    return work(secret);
  } finally {
    secret.fill(0);
  }
}

const SOL_ROOM = 12_000_000n;

async function solDraft(ask: SwapAsk, ready: Ready, a: Extract<Ready['action'], { kind: 'sol' }>): Promise<Draft> {
  const { previewSol, readSolTx, sendSolTx, signSolTx, signsFor, solRisks } = await import('../connect/solana');
  const tx = readSolTx(a.tx);
  if (!signsFor(tx, ask.sender) || tx.keys[0] !== ask.sender) throw new RouteError(UNSAFE);
  const others = tx.signers > 1 && tx.signatures.slice(1, tx.signers).some((s) => s.every((b) => b === 0));
  if (others && !a.submit) throw new RouteError(FAILS);
  if (solRisks(tx, ask.sender).some((r) => r.kind !== 'later')) throw new RouteError(UNSAFE);
  const p = await previewSol(tx, ask.sender);
  if (p.failed && !others) throw new RouteError(FAILS);
  let checked = false;
  if (p.effects) {
    if (p.risks.length) throw new RouteError(UNSAFE);
    for (const c of p.effects.coins) {
      if (c.delta >= 0n) continue;
      const limit = c.token === null ? (ask.from.address ? 0n : ask.amount) + SOL_ROOM : c.token === ask.from.address ? ask.amount : 0n;
      if (-c.delta > limit) throw new RouteError(UNSAFE);
    }
    if (ask.to.net === 'sol') {
      const got = p.effects.coins.find((c) => c.token === ask.to.address)?.delta ?? 0n;
      if (ask.to.address && got < ready.min) throw new RouteError(LESS);
    }
    checked = true;
  }
  const fee = p.fee ?? 10_000n;
  if (p.balance !== null && p.balance < fee + (ask.from.address ? 0n : ask.amount)) throw new SendError(ask.from.address ? 'NO_GAS' : 'TOO_MUCH', 'There is not enough SOL for this swap and its fee.');
  return {
    fee: { ...free, typical: fee, max: fee },
    feeCoin: coinOf('sol'),
    toll: 0n,
    allow: false,
    checked,
    note: null,
    go: async (signer, report) => {
      report('sign');
      const signed = withSol(signer, (k) => signSolTx(tx, k));
      report('send');
      if (a.submit) return a.submit(signed.transaction);
      try {
        return await sendSolTx(signed.transaction, null);
      } catch (e) {
        const m = e instanceof Error ? e.message : '';
        if (/blockhash not found|block height exceeded/i.test(m)) throw new SendError('FAILED', STALE);
        throw new SendError('FAILED', 'Solana did not accept this swap. Nothing was sent.');
      }
    },
  };
}

export async function reviewSwap(ask: SwapAsk, offer: Offer, balance: bigint): Promise<Review> {
  if (ask.amount > balance) throw new SendError('TOO_MUCH', `You have less ${ask.from.symbol} than this amount.`);
  const ready = await offer.prepare();
  const a = ready.action;
  const draft = await (async (): Promise<Draft> => {
    switch (a.kind) {
      case 'pay':
        return payDraft(ask, balance, a.to, a.amount, { memo: a.memo });
      case 'memo':
        if (a.to === null) return (await import('./run-more')).depositDraft(ask, balance, a.amount, a.memo);
        return payDraft(ask, balance, a.to, a.amount, { note: a.memo });
      case 'evm':
        if (!isEvm(ask.from.net)) throw new NoOffer('none');
        return evmDraft(ask, balance, ready, a);
      case 'order':
        return orderDraft(ask, balance, a);
      case 'sol':
        return solDraft(ask, ready, a);
      case 'tron':
      case 'tronCall':
        return (await import('./run-more')).tronDraft(ask, balance, a, offer);
      case 'ton':
        return (await import('./run-more')).tonDraft(ask, balance, a);
      case 'sui':
        return (await import('./run-more')).suiDraft(ask, ready, a);
      case 'psbt':
        return (await import('./run-more')).psbtDraft(ask, a);
      case 'cosmos':
        return (await import('./run-more')).cosmosDraft(ask, a);
      case 'near':
        return (await import('./run-more')).nearDraft(ask, a);
      case 'path':
        return (await import('./run-more')).pathDraft(ask, a);
      default:
        throw new NoOffer('none');
    }
  })();
  return { ...draft, offer, ready, toll: draft.toll > offer.toll ? draft.toll : offer.toll };
}

export function stale(r: Review): boolean {
  return Date.now() > r.ready.until;
}

export async function runSwap(signer: Signer, r: Review, report: (step: RunStep) => void): Promise<string> {
  if (stale(r)) throw new RouteError(STALE);
  const hash = await r.go(signer, report);
  if (r.ready.sent) r.ready.sent(hash).catch(() => undefined);
  return hash;
}

export function tronSecret(signer: Signer): string {
  return tronKey(signer.phrase);
}

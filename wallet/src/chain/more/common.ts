import { SvcError } from '../../net/svc';
import { assetKey, type Asset } from '../assets';
import type { Network } from '../networks';
import { SendError, type FeeQuote, type SendPlan } from '../types';
import type { PlanOpts } from './types';

export function paid(typical: bigint, max = typical): FeeQuote {
  return { gasless: false, sponsor: null, typical, max };
}

export function nativeKey(net: Network): string {
  return assetKey({ net: net.id, address: null });
}

export function keyFor(net: Network, address: string): string {
  return assetKey({ net: net.id, address });
}

export function tokensOf(assets: Asset[]): Asset[] {
  return assets.filter((a) => a.address !== null);
}

export function planOf(o: PlanOpts, fee: FeeQuote, nativeBalance: bigint, data: unknown, note: string | null = null, amount = o.amount): SendPlan {
  return { asset: o.asset, from: o.from, to: o.to, amount, fee, nativeBalance, note, memo: o.memo || null, data };
}

export function big(v: unknown): bigint {
  const t = String(v ?? '0').trim();
  return /^\d+$/.test(t) ? BigInt(t) : 0n;
}

export function missing(err: unknown): boolean {
  return err instanceof SvcError && err.status === 404;
}

export function refused(err: unknown, fallback = 'The network did not accept this payment. Nothing was sent. Try again in a moment.'): SendError {
  if (err instanceof SendError) return err;
  const text = JSON.stringify(err instanceof SvcError ? (err.body ?? err.message) : String(err)).slice(0, 2000);
  if (/insufficient|underfunded|not enough|too low|balance_too_low/i.test(text)) return new SendError('NO_GAS', 'There is not enough balance to pay the network fee.');
  return new SendError('FAILED', fallback);
}

export function wrongKey(): SendError {
  return new SendError('FAILED', 'This wallet cannot sign for that address.');
}

export function mustHave(o: PlanOpts, balance: bigint, fee: bigint, keep = 0n): bigint {
  const n = o.net;
  if (o.max) {
    const left = balance - fee - keep;
    if (left <= 0n) throw new SendError('TOO_MUCH', `Your ${n.symbol} is not enough to cover the network fee.`);
    return left;
  }
  if (o.amount > balance) throw new SendError('TOO_MUCH', `You have less ${n.symbol} than this amount.`);
  if (o.amount + fee > balance) throw new SendError('TOO_MUCH', `This amount and the network fee add up to more ${n.symbol} than you have.`);
  return o.amount;
}

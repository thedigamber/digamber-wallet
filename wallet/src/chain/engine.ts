import { solSecret, tronKey, utxoKey, type Addresses, type SolPath } from '../core/keys';
import { assetKey, type Asset } from './assets';
import { evmBalances, evmPlan, evmReadToken, evmSend, evmSight } from './evm';
import { isClosed } from './ending';
import { moduleOf } from './more';
import { mustNetwork, network, type Family, type UtxoNetwork } from './networks';
import { solBalances, solHistory, solPlan, solReadToken, solSend, solStatus } from './sol';
import { tronBalances, tronHistory, tronPlan, tronReadToken, tronSend, tronStatus } from './tron';
import { SendError, type RemoteTx, type SendPlan, type TxSight, type TxState } from './types';
import { utxoBalance, utxoHistory, utxoPlan, utxoSend, utxoStatus } from './utxo';
import type { HDNodeWallet } from 'ethers';

export { SendError };
export type { SendPlan, RemoteTx, TxState };

export interface Signer {
  phrase: string;
  wallet: HDNodeWallet;
  solPath: SolPath;
}

export function ownerOf(addresses: Addresses, net: string): string {
  const n = mustNetwork(net);
  if (n.family === 'evm') return addresses.evm;
  if (n.family === 'sol') return addresses.sol;
  if (n.family === 'tron') return addresses.tron;
  if (n.family === 'utxo') return addresses[n.coin];
  const own = addresses.more?.[net];
  if (!own) throw new Error('Unknown network');
  return own;
}

export interface SendOpts {
  asset: Asset;
  from: string;
  to: string;
  amount: bigint;
  allowGasless: boolean;
  memo?: string | null;
  note?: string | null;
}

export async function planSend(opts: SendOpts): Promise<SendPlan> {
  const n = mustNetwork(opts.asset.net);
  switch (n.family) {
    case 'evm':
      return evmPlan(opts);
    case 'utxo':
      return utxoPlan(opts);
    case 'sol':
      return solPlan(opts);
    case 'tron':
      return tronPlan(opts);
    default:
      return (await moduleOf(n)).plan({ net: n, asset: opts.asset, from: opts.from, to: opts.to, amount: opts.amount, memo: opts.memo, note: opts.note });
  }
}

const CHECKED_HERE: ReadonlySet<string> = new Set(['evm', 'sol', 'tron']);

export function checkPlan(plan: SendPlan, balance: bigint): void {
  const n = mustNetwork(plan.asset.net);
  if (plan.amount <= 0n) throw new SendError('TOO_SMALL', 'Enter an amount above zero.');
  if (plan.asset.address) {
    if (plan.amount > balance) throw new SendError('TOO_MUCH', `You have less ${plan.asset.symbol} than this amount.`);
    if (plan.feeAsset) return;
    if (plan.fee.max > plan.nativeBalance) throw new SendError('NO_GAS', `You need a little ${n.symbol} on ${n.name} to pay the network fee.`);
    return;
  }
  if (!CHECKED_HERE.has(n.family)) return;
  if (plan.amount + plan.fee.max > plan.nativeBalance) throw new SendError('TOO_MUCH', `This amount and the network fee add up to more ${n.symbol} than you have.`);
}

export async function maxSendable(opts: { asset: Asset; from: string; to: string; balance: bigint; allowGasless: boolean; memo?: string | null }): Promise<bigint> {
  if (opts.asset.address) return opts.balance;
  if (opts.balance <= 0n) return 0n;
  const n = mustNetwork(opts.asset.net);
  if (n.family === 'utxo') {
    try {
      return (await utxoPlan({ asset: opts.asset, from: opts.from, to: opts.to, amount: 0n, max: true })).amount;
    } catch {
      return 0n;
    }
  }
  if (n.family === 'sol') {
    try {
      const p = await solPlan({ asset: opts.asset, from: opts.from, to: opts.to, amount: opts.balance > 1_000_000n ? 1_000_000n : 1n });
      const left = opts.balance - p.fee.max;
      return left > 0n ? left : 0n;
    } catch {
      const left = opts.balance - 10_000n;
      return left > 0n ? left : 0n;
    }
  }
  if (!CHECKED_HERE.has(n.family)) {
    try {
      return (await (await moduleOf(n)).plan({ net: n, asset: opts.asset, from: opts.from, to: opts.to, amount: 0n, memo: opts.memo, max: true })).amount;
    } catch {
      return 0n;
    }
  }
  const probe = await planSend({ asset: opts.asset, from: opts.from, to: opts.to, amount: 1n, allowGasless: false });
  const left = opts.balance - (n.family === 'evm' ? (probe.fee.max * 9n) / 8n : probe.fee.max);
  return left > 0n ? left : 0n;
}

export async function sendPlan(signer: Signer, plan: SendPlan): Promise<string> {
  const n = mustNetwork(plan.asset.net);
  switch (n.family) {
    case 'evm':
      return evmSend(signer.wallet, plan);
    case 'utxo': {
      const keys = utxoKey(signer.phrase, n as UtxoNetwork);
      try {
        return await utxoSend(keys, plan);
      } finally {
        keys.priv.fill(0);
      }
    }
    case 'sol': {
      const secret = solSecret(signer.phrase, signer.solPath);
      try {
        return await solSend(secret, plan);
      } finally {
        secret.fill(0);
      }
    }
    case 'tron':
      return tronSend(tronKey(signer.phrase), plan);
    default: {
      const { moreSecret } = await import('../core/more-keys');
      const secret = moreSecret(signer.phrase, n.id);
      try {
        return await (await moduleOf(n)).send(secret, plan);
      } finally {
        secret.fill(0);
      }
    }
  }
}

export async function txSight(net: string, hash: string, owner = ''): Promise<TxSight> {
  const n = mustNetwork(net);
  switch (n.family) {
    case 'evm':
      return evmSight(n.chainId, hash);
    case 'utxo':
      return utxoStatus(n.id, hash);
    case 'sol':
      return solStatus(hash);
    case 'tron':
      return tronStatus(hash);
    default:
      return (await moduleOf(n)).status(n, hash, owner);
  }
}

export async function txStatus(net: string, hash: string, owner = ''): Promise<TxState> {
  const s = await txSight(net, hash, owner);
  return s === 'missing' ? 'pending' : s;
}

const HOUR = 3600_000;
const FORGOTTEN = 14 * 24 * HOUR;
const SLOW: ReadonlySet<Family> = new Set(['utxo', 'coin', 'cardano', 'filecoin', 'stacks']);

function isSlow(net: string): boolean {
  return net === '1' || SLOW.has(network(net)?.family ?? 'evm');
}

export function givenUp(net: string, sight: TxSight, age: number): boolean {
  if (sight === 'pending') return age > FORGOTTEN;
  return sight === 'missing' && age > (isSlow(net) ? 24 : 2) * HOUR;
}

export function mayRecover(net: string, age: number): boolean {
  return isSlow(net) && age < FORGOTTEN;
}

export interface Found {
  net: string;
  address: string;
  amount: bigint;
  decimals?: number;
  symbol?: string;
  name?: string;
}

export async function loadBalances(addresses: Addresses, assets: Asset[]): Promise<{ balances: Map<string, bigint>; failed: string[]; found: Found[] }> {
  const byNet = new Map<string, Asset[]>();
  for (const a of assets) {
    if (!network(a.net) || isClosed(a.net)) continue;
    const list = byNet.get(a.net) ?? [];
    list.push(a);
    byNet.set(a.net, list);
  }
  const balances = new Map<string, bigint>();
  const failed: string[] = [];
  const found: Found[] = [];
  await Promise.all(
    [...byNet.entries()].map(async ([net, list]) => {
      const n = mustNetwork(net);
      const owner = ownerOf(addresses, net);
      try {
        if (n.family === 'evm') (await evmBalances(n.chainId, owner, list)).forEach((v, k) => balances.set(k, v));
        else if (n.family === 'utxo') (await utxoBalance(net, owner)).forEach((v, k) => balances.set(k, v));
        else if (n.family === 'sol') {
          const r = await solBalances(owner, list);
          r.balances.forEach((v, k) => balances.set(k, v));
          r.found.forEach((f) => found.push({ net, address: f.mint, amount: f.amount, decimals: f.decimals }));
        } else if (n.family === 'tron') {
          const r = await tronBalances(owner, list);
          r.balances.forEach((v, k) => balances.set(k, v));
          r.found.forEach((f) => found.push({ net, address: f.contract, amount: f.amount }));
        } else {
          const r = await (await moduleOf(n)).balances(n, owner, list);
          r.balances.forEach((v, k) => balances.set(k, v));
          r.found.forEach((f) => found.push({ net, ...f }));
        }
      } catch {
        failed.push(net);
      }
    }),
  );
  return { balances, failed, found };
}

const ODD_CHARS = /[\p{So}\p{Cf}\p{Co}\p{Cn}\p{Cs}\uFE00-\uFE0F\u0000-\u001F\u007F<>]/gu;

function cleanLabel(s: string, max: number): string {
  return s.replace(ODD_CHARS, '').replace(/\s+/g, ' ').trim().slice(0, max).trim();
}

export async function readToken(net: string, address: string): Promise<Asset> {
  const a = await readTokenRaw(net, address);
  const symbol = cleanLabel(String(a.symbol || ''), 16) || address.slice(0, 4).toUpperCase();
  return { ...a, symbol, name: cleanLabel(String(a.name || ''), 48) || symbol };
}

async function readTokenRaw(net: string, address: string): Promise<Asset> {
  const n = mustNetwork(net);
  if (n.family === 'evm') return evmReadToken(n.chainId, address);
  if (n.family === 'sol') {
    const r = await solReadToken(address);
    return { net, address, symbol: address.slice(0, 4).toUpperCase(), name: 'Solana token', decimals: r.decimals, custom: true };
  }
  if (n.family === 'tron') {
    const r = await tronReadToken(address);
    return { net, address, symbol: r.symbol, name: r.name || r.symbol, decimals: r.decimals, custom: true };
  }
  const m = n.family === 'utxo' ? null : await moduleOf(n);
  if (m?.readToken) return m.readToken(n, address);
  throw new Error(`${n.name} has no tokens here.`);
}

export async function remoteHistory(net: string, address: string): Promise<RemoteTx[]> {
  const n = mustNetwork(net);
  if (n.family === 'utxo') return utxoHistory(net, address);
  if (n.family === 'sol') return solHistory(address);
  if (n.family === 'tron') return tronHistory(address);
  if (n.family === 'evm') return [];
  const m = await moduleOf(n);
  return m.history ? m.history(n, address) : [];
}

export function keyOf(net: string, address: string | null): string {
  return assetKey({ net, address });
}

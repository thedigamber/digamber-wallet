import { solSecret, tronKey, utxoKey, type Addresses, type SolPath } from '../core/keys';
import { assetKey, type Asset } from './assets';
import { evmBalances, evmPlan, evmReadToken, evmSend, evmStatus } from './evm';
import { mustNetwork, network, type UtxoNetwork } from './networks';
import { solBalances, solHistory, solPlan, solReadToken, solSend, solStatus } from './sol';
import { tronBalances, tronHistory, tronPlan, tronReadToken, tronSend, tronStatus } from './tron';
import { SendError, type RemoteTx, type SendPlan, type TxState } from './types';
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
  return addresses[n.coin];
}

export async function planSend(opts: { asset: Asset; from: string; to: string; amount: bigint; allowGasless: boolean }): Promise<SendPlan> {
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
  }
}

export function checkPlan(plan: SendPlan, balance: bigint): void {
  const n = mustNetwork(plan.asset.net);
  if (plan.amount <= 0n) throw new SendError('TOO_SMALL', 'Enter an amount above zero.');
  if (plan.asset.address) {
    if (plan.amount > balance) throw new SendError('TOO_MUCH', `You have less ${plan.asset.symbol} than this amount.`);
    if (plan.fee.max > plan.nativeBalance) throw new SendError('NO_GAS', `You need a little ${n.symbol} on ${n.name} to pay the network fee.`);
    return;
  }
  if (n.family === 'utxo') return;
  if (plan.amount + plan.fee.max > plan.nativeBalance) throw new SendError('TOO_MUCH', `This amount and the network fee add up to more ${n.symbol} than you have.`);
}

export async function maxSendable(opts: { asset: Asset; from: string; to: string; balance: bigint; allowGasless: boolean }): Promise<bigint> {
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
  const probe = await planSend({ asset: opts.asset, from: opts.from, to: opts.to, amount: 1n, allowGasless: false });
  const left = opts.balance - probe.fee.max;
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
  }
}

export async function txStatus(net: string, hash: string): Promise<TxState> {
  const n = mustNetwork(net);
  switch (n.family) {
    case 'evm':
      return evmStatus(n.chainId, hash);
    case 'utxo':
      return utxoStatus(n.id, hash);
    case 'sol':
      return solStatus(hash);
    case 'tron':
      return tronStatus(hash);
  }
}

export interface Found {
  net: string;
  address: string;
  amount: bigint;
  decimals?: number;
}

export async function loadBalances(addresses: Addresses, assets: Asset[]): Promise<{ balances: Map<string, bigint>; failed: string[]; found: Found[] }> {
  const byNet = new Map<string, Asset[]>();
  for (const a of assets) {
    if (!network(a.net)) continue;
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
        } else {
          const r = await tronBalances(owner, list);
          r.balances.forEach((v, k) => balances.set(k, v));
          r.found.forEach((f) => found.push({ net, address: f.contract, amount: f.amount }));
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
  throw new Error('Tokens are not supported on this network.');
}

export async function remoteHistory(net: string, address: string): Promise<RemoteTx[]> {
  const n = mustNetwork(net);
  if (n.family === 'utxo') return utxoHistory(net, address);
  if (n.family === 'sol') return solHistory(address);
  if (n.family === 'tron') return tronHistory(address);
  return [];
}

export function keyOf(net: string, address: string | null): string {
  return assetKey({ net, address });
}

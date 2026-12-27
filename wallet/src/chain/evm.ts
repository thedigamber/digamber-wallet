import { HDNodeWallet, Interface, Transaction, decodeBytes32String, getAddress, isAddress, toQuantity, type JsonRpcProvider, type TransactionRequest } from 'ethers';
import type { Asset } from './assets';
import { assetKey, mayGoFree } from './assets';
import { evmNetwork, type EvmNetwork } from './networks';
import { gaslessProvider, provider } from './rpc';
import { SendError, type FeeQuote, type SendPlan } from './types';

const ORACLES: Record<NonNullable<EvmNetwork['l1Fee']>, string> = {
  op: '0x420000000000000000000000000000000000000F',
  scroll: '0x5300000000000000000000000000000000000002',
  morph: '0x530000000000000000000000000000000000000f',
};
const PLAIN_GAS = 21000n;
const PLAIN: ReadonlySet<number> = new Set([1, 56, 137, 43114]);
const oracle = new Interface(['function getL1Fee(bytes _data) view returns (uint256)']);

const multicall = new Interface([
  'function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)',
  'function getEthBalance(address addr) view returns (uint256 balance)',
]);

export const erc20 = new Interface([
  'function balanceOf(address owner) view returns (uint256)',
  'function decimals() view returns (uint8)',
  'function symbol() view returns (string)',
  'function name() view returns (string)',
  'function transfer(address to, uint256 amount) returns (bool)',
  'function approve(address spender, uint256 amount) returns (bool)',
  'function allowance(address owner, address spender) view returns (uint256)',
]);

const FREE_GAS_CAP = 100_000n;

export interface EvmData {
  request: TransactionRequest;
}

function net(chainId: number): EvmNetwork {
  const n = evmNetwork(chainId);
  if (!n) throw new SendError('FAILED', 'This network is not supported.');
  return n;
}

const noMulticall = new Set<string>();

export async function evmBalances(chainId: number, owner: string, assets: Asset[]): Promise<Map<string, bigint>> {
  const n = net(chainId);
  const out = new Map<string, bigint>();
  const CHUNK = 120;
  const alone = noMulticall.has(n.id);
  for (let i = 0; i < assets.length; i += CHUNK) {
    const part = assets.slice(i, i + CHUNK);
    const calls = part.map((a) =>
      a.address
        ? { target: a.address, allowFailure: true, callData: erc20.encodeFunctionData('balanceOf', [owner]) }
        : { target: n.multicall, allowFailure: true, callData: multicall.encodeFunctionData('getEthBalance', [owner]) },
    );
    let results: Array<{ success: boolean; returnData: string }>;
    try {
      if (alone) throw new Error('No multicall');
      const raw = await provider(chainId).call({ to: n.multicall, data: multicall.encodeFunctionData('aggregate3', [calls]) });
      if (raw === '0x') noMulticall.add(n.id);
      [results] = multicall.decodeFunctionResult('aggregate3', raw) as unknown as [Array<{ success: boolean; returnData: string }>];
    } catch {
      results = await Promise.all(
        part.slice(0, 40).map(async (a) => {
          try {
            if (!a.address) return { success: true, returnData: '0x' + (await provider(chainId).getBalance(owner)).toString(16).padStart(64, '0') };
            return { success: true, returnData: await provider(chainId).call({ to: a.address, data: erc20.encodeFunctionData('balanceOf', [owner]) }) };
          } catch {
            return { success: false, returnData: '0x' };
          }
        }),
      );
      if (results.every((r) => !r.success)) throw new Error('Network did not answer');
    }
    results.forEach((r, k) => {
      if (!r.success || !r.returnData || r.returnData.length < 66) return;
      try {
        out.set(assetKey(part[k]), BigInt(r.returnData.slice(0, 66)));
      } catch {
        return;
      }
    });
  }
  if (assets.some((a) => !a.address) && !out.has(`${chainId}:native`)) {
    out.set(`${chainId}:native`, await provider(chainId).getBalance(owner));
  }
  return out;
}

const clean = (s: string, max: number) => s.replace(/[^\p{L}\p{N} ._$-]/gu, '').trim().slice(0, max);

export async function evmReadToken(chainId: number, address: string): Promise<Asset> {
  const n = net(chainId);
  if (!isAddress(address)) throw new Error('This is not a valid token contract address.');
  const target = getAddress(address);
  const p = provider(chainId);
  const code = await p.getCode(target);
  if (!code || code === '0x') throw new Error(`No token contract was found at this address on ${n.name}.`);
  const calls = ['decimals', 'symbol', 'name'].map((fn) => ({ target, allowFailure: true, callData: erc20.encodeFunctionData(fn, []) }));
  let results: Array<{ success: boolean; returnData: string }>;
  try {
    const raw = await p.call({ to: n.multicall, data: multicall.encodeFunctionData('aggregate3', [calls]) });
    [results] = multicall.decodeFunctionResult('aggregate3', raw) as unknown as [Array<{ success: boolean; returnData: string }>];
  } catch {
    results = await Promise.all(calls.map((c) => p.call({ to: target, data: c.callData }).then((returnData) => ({ success: true, returnData }), () => ({ success: false, returnData: '0x' }))));
  }
  const pick = (i: number, fn: string): unknown => {
    const r = results[i];
    if (!r || !r.success || r.returnData === '0x') return null;
    try {
      return erc20.decodeFunctionResult(fn, r.returnData)[0];
    } catch {
      try {
        return fn === 'decimals' ? null : decodeBytes32String(r.returnData);
      } catch {
        return null;
      }
    }
  };
  const decimals = Number(pick(0, 'decimals'));
  const symbol = clean(String(pick(1, 'symbol') ?? ''), 16);
  const name = clean(String(pick(2, 'name') ?? ''), 48);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36 || !symbol) throw new Error('This contract does not look like a token.');
  return { net: n.id, address: target, symbol, name: name || symbol, decimals, custom: true };
}

function baseRequest(asset: Asset, chainId: number, from: string, to: string, amount: bigint): TransactionRequest {
  if (asset.address) return { from, to: asset.address, value: 0n, data: erc20.encodeFunctionData('transfer', [to, amount]), chainId };
  return { from, to, value: amount, data: '0x', chainId };
}

async function estimateGas(asset: Asset, chainId: number, req: TransactionRequest, to: string): Promise<bigint> {
  const p = provider(chainId);
  if (!asset.address && PLAIN.has(chainId)) {
    const code = await p.getCode(to);
    if (!code || code === '0x') return PLAIN_GAS;
  }
  const est = await p.estimateGas({ from: req.from, to: req.to, value: req.value, data: req.data });
  return !asset.address && est <= PLAIN_GAS ? PLAIN_GAS : (est * 125n) / 100n;
}

async function l1Fee(n: EvmNetwork, req: TransactionRequest): Promise<bigint> {
  if (!n.l1Fee) return 0n;
  const unsigned = Transaction.from({
    type: req.type === 0 ? 0 : 2,
    chainId: n.chainId,
    nonce: Number(req.nonce ?? 0),
    to: req.to as string,
    value: req.value as bigint,
    data: req.data as string,
    gasLimit: req.gasLimit as bigint,
    ...(req.type === 0 ? { gasPrice: req.gasPrice as bigint } : { maxFeePerGas: req.maxFeePerGas as bigint, maxPriorityFeePerGas: req.maxPriorityFeePerGas as bigint }),
  }).unsignedSerialized;
  try {
    const out = await provider(n.chainId).call({ to: ORACLES[n.l1Fee], data: oracle.encodeFunctionData('getL1Fee', [unsigned]) });
    return (BigInt(out) * 13n) / 10n;
  } catch {
    return 0n;
  }
}

async function sponsorFor(req: TransactionRequest, gas: bigint): Promise<string | null> {
  try {
    const res = (await gaslessProvider(56).send('pm_isSponsorable', [
      { to: req.to, from: req.from, value: toQuantity((req.value as bigint) ?? 0n), data: req.data || '0x', gas: toQuantity(gas) },
    ])) as { sponsorable?: boolean; sponsorName?: string } | null;
    if (res && res.sponsorable) return res.sponsorName || 'Digamber';
  } catch {
    return null;
  }
  return null;
}

async function baseFeeNow(p: JsonRpcProvider): Promise<bigint | null> {
  const b = (await p.send('eth_getBlockByNumber', ['latest', false])) as { baseFeePerGas?: unknown } | null;
  return typeof b?.baseFeePerGas === 'string' && /^0x[0-9a-f]+$/i.test(b.baseFeePerGas) ? BigInt(b.baseFeePerGas) : null;
}

const NEW_ON_FILECOIN = /get nonce from mpool|actor not found|resolution lookup failed/i;

async function nextNonce(p: JsonRpcProvider, n: EvmNetwork, from: string): Promise<number> {
  try {
    return await p.getTransactionCount(from, 'pending');
  } catch (err) {
    if (n.chainId === 314 && NEW_ON_FILECOIN.test(err instanceof Error ? err.message : '')) return 0;
    throw err;
  }
}

async function priced(n: EvmNetwork, base: TransactionRequest, gasLimit: bigint): Promise<{ request: TransactionRequest; fee: FeeQuote }> {
  const p = provider(n.chainId);
  const [nonce, baseFee, gasPriceHex, tipHex] = await Promise.all([
    nextNonce(p, n, base.from as string),
    baseFeeNow(p),
    p.send('eth_gasPrice', []) as Promise<string>,
    n.legacyGas ? Promise.resolve(null) : (p.send('eth_maxPriorityFeePerGas', []) as Promise<string>).catch(() => null),
  ]);
  const gasPrice = BigInt(gasPriceHex);

  if (n.legacyGas || baseFee === null) {
    const request: TransactionRequest = { ...base, type: 0, gasPrice, gasLimit, nonce };
    const cost = gasLimit * gasPrice + (await l1Fee(n, request));
    return { request, fee: { gasless: false, sponsor: null, typical: cost, max: cost } };
  }

  let tip = tipHex !== null ? BigInt(tipHex) : gasPrice > baseFee ? gasPrice - baseFee : 0n;
  if (tip > gasPrice) tip = gasPrice;
  const maxFeePerGas = baseFee * 2n + tip;
  const request: TransactionRequest = { ...base, type: 2, maxFeePerGas, maxPriorityFeePerGas: tip, gasLimit, nonce };
  const extra = await l1Fee(n, request);
  return { request, fee: { gasless: false, sponsor: null, typical: gasLimit * (baseFee + tip) + extra, max: gasLimit * maxFeePerGas + extra } };
}

function planTrouble(err: unknown, asset: Asset, n: EvmNetwork, amount: bigint, mine: bigint): SendError {
  const e = (err ?? {}) as { code?: string; reason?: string | null; shortMessage?: string; message?: string };
  const poor = e.code === 'INSUFFICIENT_FUNDS' || NO_FUNDS.test(`${e.reason ?? ''} ${e.shortMessage ?? ''} ${e.message ?? ''}`);
  if (!asset.address) {
    if (amount > mine) return new SendError('TOO_MUCH', `You have less ${n.symbol} than this amount.`);
    if (poor) return new SendError('TOO_MUCH', `This amount and the network fee add up to more ${n.symbol} than you have.`);
  } else if (poor && e.code !== 'INSUFFICIENT_FUNDS') return new SendError('TOO_MUCH', `You have less ${asset.symbol} than this amount.`);
  else if (poor || mine === 0n) return new SendError('NO_GAS', `You need a little ${n.symbol} on ${n.name} to pay the network fee.`);
  if (troubleOf(err)) return new SendError('FAILED', 'The network does not accept this payment. Check the address and the amount.');
  return new SendError('FAILED', 'The network did not answer. Check your connection and try again.');
}

export async function evmPlan(opts: { asset: Asset; from: string; to: string; amount: bigint; allowGasless: boolean }): Promise<SendPlan> {
  const { asset, from, to, amount } = opts;
  const n = net(Number(asset.net));
  const p = provider(n.chainId);
  const base = baseRequest(asset, n.chainId, from, to, amount);
  const [guess, nativeBalance] = await Promise.all([
    estimateGas(asset, n.chainId, base, to).then(
      (gas) => ({ gas, err: null as unknown }),
      (err: unknown) => ({ gas: null, err }),
    ),
    p.getBalance(from),
  ]);
  if (guess.gas === null) throw planTrouble(guess.err, asset, n, amount, nativeBalance);
  const gasLimit = guess.gas;

  if (opts.allowGasless && mayGoFree(asset) && gasLimit <= FREE_GAS_CAP) {
    const sponsor = await sponsorFor(base, gasLimit);
    if (sponsor) {
      const nonce = await gaslessProvider(56).getTransactionCount(from, 'pending');
      const request: TransactionRequest = { ...base, type: 0, gasPrice: 0n, gasLimit, nonce };
      return { asset, from, to, amount, nativeBalance, fee: { gasless: true, sponsor, typical: 0n, max: 0n }, note: null, data: { request } satisfies EvmData };
    }
  }

  const { request, fee } = await priced(n, base, gasLimit);
  return { asset, from, to, amount, nativeBalance, fee, note: null, data: { request } satisfies EvmData };
}

async function deliver(wallet: HDNodeWallet, target: JsonRpcProvider, request: TransactionRequest): Promise<string> {
  const signed = await wallet.signTransaction(request);
  const hash = Transaction.from(signed).hash as string;
  try {
    await target.send('eth_sendRawTransaction', [signed]);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (/already known|known transaction/i.test(msg)) return hash;
    if (/insufficient funds/i.test(msg)) throw new SendError('NO_GAS', 'There is not enough balance to pay the network fee.');
    if (/nonce too low/i.test(msg)) throw new SendError('FAILED', 'Another payment from this wallet went out first. Check your activity and try again.');
    if (/replacement|underpriced/i.test(msg)) throw new SendError('FAILED', 'An earlier payment from this wallet is still waiting. Let it finish, then try again.');
    const seen = await (provider(Number(request.chainId)).send('eth_getTransactionByHash', [hash]) as Promise<unknown>).catch(() => null);
    if (seen) return hash;
    throw new SendError('FAILED', 'The network did not accept this payment. Nothing was sent. Try again in a moment.');
  }
  return hash;
}

function mustOwn(wallet: HDNodeWallet, from: string): void {
  if (getAddress(wallet.address) !== getAddress(from)) throw new SendError('FAILED', 'This wallet cannot sign for that address.');
}

export async function evmSend(wallet: HDNodeWallet, plan: SendPlan): Promise<string> {
  mustOwn(wallet, plan.from);
  const { request } = plan.data as EvmData;
  return deliver(wallet, plan.fee.gasless ? gaslessProvider(56) : provider(Number(plan.asset.net)), request);
}

export interface EvmCall {
  chainId: number;
  from: string;
  to: string | null;
  value: bigint;
  data: string;
  gas: bigint | null;
}

export interface EvmQuote {
  request: TransactionRequest;
  fee: FeeQuote;
  nativeBalance: bigint;
  trouble: string | null;
}

const NO_FUNDS = /insufficient (funds|balance)|exceeds? (the )?balance/i;

function troubleOf(err: unknown): string | null {
  const e = (err ?? {}) as { code?: string; reason?: string | null; shortMessage?: string; message?: string };
  const text = `${e.reason ?? ''} ${e.shortMessage ?? ''} ${e.message ?? ''}`;
  if (e.code === 'INSUFFICIENT_FUNDS' || NO_FUNDS.test(text)) return 'There is not enough balance for this.';
  if (e.code === 'CALL_EXCEPTION' || /revert|out of gas|invalid opcode|gas required exceeds/i.test(text)) {
    const reason = typeof e.reason === 'string' ? clean(e.reason, 80) : '';
    return reason && !/^require\(false\)$/i.test(reason) ? `The contract says: ${reason}.` : 'The contract does not accept it right now.';
  }
  return null;
}

export async function evmQuote(call: EvmCall): Promise<EvmQuote> {
  const n = net(call.chainId);
  const p = provider(n.chainId);
  const base: TransactionRequest = { from: call.from, to: call.to, value: call.value, data: call.data, chainId: n.chainId };
  const [estimate, nativeBalance] = await Promise.all([
    p.estimateGas({ from: call.from, to: call.to, value: call.value, data: call.data }).then(
      (gas) => ({ gas, trouble: null as string | null }),
      (err: unknown) => {
        const trouble = troubleOf(err);
        if (!trouble) throw new SendError('FAILED', 'The network did not answer. Check your connection and try again.');
        return { gas: 0n, trouble };
      },
    ),
    p.getBalance(call.from),
  ]);
  const { gas, trouble } = estimate;
  const asked = call.gas !== null && call.gas > 21_000n && call.gas <= 30_000_000n ? call.gas : null;
  let gasLimit = trouble ? (asked ?? 600_000n) : gas === 21_000n ? gas : (gas * 125n) / 100n;
  if (!trouble && asked !== null && asked > gasLimit && asked <= gas * 4n) gasLimit = asked;
  return { ...(await priced(n, base, gasLimit)), nativeBalance, trouble };
}

export interface BundleCall {
  to: string;
  data: string;
  value: bigint;
  gas: bigint;
}

export async function evmBundle(chainId: number, from: string, calls: BundleCall[]): Promise<{ requests: TransactionRequest[]; fee: FeeQuote; nativeBalance: bigint }> {
  const n = net(chainId);
  const [nativeBalance, ...list] = await Promise.all([provider(n.chainId).getBalance(from), ...calls.map((c) => priced(n, { from, to: c.to, value: c.value, data: c.data, chainId: n.chainId }, c.gas))]);
  const first = Number(list[0].request.nonce);
  const requests = list.map((x, i) => ({ ...x.request, nonce: first + i }));
  const sum = (pick: 'typical' | 'max') => list.reduce((t, x) => t + x.fee[pick], 0n);
  return { requests, fee: { gasless: false, sponsor: null, typical: sum('typical'), max: sum('max') }, nativeBalance };
}

export async function evmAllowance(chainId: number, token: string, owner: string, spender: string): Promise<bigint> {
  const data = erc20.encodeFunctionData('allowance', [owner, spender]);
  const r = await provider(net(chainId).chainId).call({ to: token, data });
  return r && r !== '0x' ? BigInt(r.slice(0, 66)) : 0n;
}

export async function evmMined(chainId: number, hash: string, limitMs = 120_000): Promise<boolean> {
  const until = Date.now() + limitMs;
  while (Date.now() < until) {
    const s = await evmStatus(chainId, hash).catch(() => 'pending' as const);
    if (s === 'done') return true;
    if (s === 'failed') return false;
    await new Promise((done) => setTimeout(done, 1500));
  }
  return false;
}

export async function evmDeliver(wallet: HDNodeWallet, chainId: number, request: TransactionRequest): Promise<string> {
  mustOwn(wallet, String(request.from));
  return deliver(wallet, provider(net(chainId).chainId), request);
}

export async function evmSignOnly(wallet: HDNodeWallet, request: TransactionRequest): Promise<string> {
  mustOwn(wallet, String(request.from));
  return wallet.signTransaction(request);
}

export async function evmStatus(chainId: number, hash: string): Promise<'pending' | 'done' | 'failed'> {
  const r = await provider(chainId).getTransactionReceipt(hash);
  if (!r) return 'pending';
  return r.status === 1 ? 'done' : 'failed';
}

export async function evmSight(chainId: number, hash: string): Promise<'pending' | 'done' | 'failed' | 'missing'> {
  const s = await evmStatus(chainId, hash);
  if (s !== 'pending') return s;
  const seen = await provider(chainId).send('eth_getTransactionByHash', [hash]).then(Boolean, () => true);
  return seen ? 'pending' : 'missing';
}

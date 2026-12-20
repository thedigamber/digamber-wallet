import { HDNodeWallet, Interface, Transaction, TransactionRequest, getAddress, isAddress, toQuantity } from 'ethers';
import { erc20 } from './balances';
import { BSC, Token, chainById } from './chains';
import { gaslessProvider, provider } from './rpc';

const OP_ORACLE = '0x420000000000000000000000000000000000000F';
const oracle = new Interface(['function getL1Fee(bytes _data) view returns (uint256)']);

export interface FeeQuote {
  gasless: boolean;
  sponsor: string | null;
  typical: bigint;
  max: bigint;
}

export interface SendPlan {
  token: Token;
  from: string;
  to: string;
  amount: bigint;
  request: TransactionRequest;
  fee: FeeQuote;
  nativeBalance: bigint;
}

export class SendError extends Error {
  code: 'NO_GAS' | 'TOO_MUCH' | 'BAD_ADDRESS' | 'FAILED';
  constructor(code: SendError['code'], message: string) {
    super(message);
    this.code = code;
    this.name = 'SendError';
  }
}

export function readRecipient(text: string): { address: string; chainId: number | null } | null {
  const raw = String(text || '').trim();
  const m = /^ethereum:(?:pay-)?(0x[0-9a-fA-F]{40})(?:@(\d+))?/.exec(raw);
  const candidate = m ? m[1] : raw;
  if (!isAddress(candidate)) return null;
  try {
    return { address: getAddress(candidate), chainId: m && m[2] ? Number(m[2]) : null };
  } catch {
    return null;
  }
}

function baseRequest(token: Token, from: string, to: string, amount: bigint): TransactionRequest {
  if (token.address) return { from, to: token.address, value: 0n, data: erc20.encodeFunctionData('transfer', [to, amount]), chainId: token.chainId };
  return { from, to, value: amount, data: '0x', chainId: token.chainId };
}

async function estimateGas(token: Token, req: TransactionRequest, to: string): Promise<bigint> {
  const p = provider(token.chainId);
  if (!token.address) {
    const code = await p.getCode(to);
    if (!code || code === '0x') return 21000n;
  }
  const est = await p.estimateGas({ from: req.from, to: req.to, value: req.value, data: req.data });
  return (est * 125n) / 100n;
}

async function l1Fee(chainId: number, req: TransactionRequest): Promise<bigint> {
  if (!chainById(chainId).opStack) return 0n;
  const unsigned = Transaction.from({
    type: 2,
    chainId,
    nonce: Number(req.nonce ?? 0),
    to: req.to as string,
    value: req.value as bigint,
    data: req.data as string,
    gasLimit: req.gasLimit as bigint,
    maxFeePerGas: req.maxFeePerGas as bigint,
    maxPriorityFeePerGas: req.maxPriorityFeePerGas as bigint,
  }).unsignedSerialized;
  const out = await provider(chainId).call({ to: OP_ORACLE, data: oracle.encodeFunctionData('getL1Fee', [unsigned]) });
  return (BigInt(out) * 13n) / 10n;
}

async function sponsorFor(req: TransactionRequest, gas: bigint): Promise<string | null> {
  try {
    const res = (await gaslessProvider(BSC).send('pm_isSponsorable', [
      { to: req.to, from: req.from, value: toQuantity((req.value as bigint) ?? 0n), data: req.data || '0x', gas: toQuantity(gas) },
    ])) as { sponsorable?: boolean; sponsorName?: string } | null;
    if (res && res.sponsorable) return res.sponsorName || 'Digamber';
  } catch {
    return null;
  }
  return null;
}

export async function planSend(opts: { token: Token; from: string; to: string; amount: bigint; allowGasless: boolean }): Promise<SendPlan> {
  const { token, from, to, amount } = opts;
  const chain = chainById(token.chainId);
  const p = provider(chain.id);
  const base = baseRequest(token, from, to, amount);
  const [gasLimit, nativeBalance] = await Promise.all([estimateGas(token, base, to), p.getBalance(from)]);

  if (chain.id === BSC && opts.allowGasless) {
    const sponsor = await sponsorFor(base, gasLimit);
    if (sponsor) {
      const nonce = await gaslessProvider(BSC).getTransactionCount(from, 'pending');
      const request: TransactionRequest = { ...base, type: 0, gasPrice: 0n, gasLimit, nonce };
      return { token, from, to, amount, request, nativeBalance, fee: { gasless: true, sponsor, typical: 0n, max: 0n } };
    }
  }

  const nonce = await p.getTransactionCount(from, 'pending');
  if (!chain.eip1559) {
    const gasPrice = BigInt(await p.send('eth_gasPrice', []));
    const request: TransactionRequest = { ...base, type: 0, gasPrice, gasLimit, nonce };
    const cost = gasLimit * gasPrice;
    return { token, from, to, amount, request, nativeBalance, fee: { gasless: false, sponsor: null, typical: cost, max: cost } };
  }

  const fd = await p.getFeeData();
  const maxPriorityFeePerGas = fd.maxPriorityFeePerGas ?? 1_000_000n;
  const maxFeePerGas = fd.maxFeePerGas ?? (fd.gasPrice ?? 0n) * 2n;
  const request: TransactionRequest = { ...base, type: 2, maxFeePerGas, maxPriorityFeePerGas, gasLimit, nonce };
  const extra = await l1Fee(chain.id, request);
  const typicalPrice = fd.gasPrice && fd.gasPrice < maxFeePerGas ? fd.gasPrice : maxFeePerGas;
  return {
    token,
    from,
    to,
    amount,
    request,
    nativeBalance,
    fee: { gasless: false, sponsor: null, typical: gasLimit * typicalPrice + extra, max: gasLimit * maxFeePerGas + extra },
  };
}

export function checkPlan(plan: SendPlan, tokenBalance: bigint): void {
  if (plan.amount <= 0n) throw new SendError('TOO_MUCH', 'Enter an amount above zero.');
  if (plan.token.address) {
    if (plan.amount > tokenBalance) throw new SendError('TOO_MUCH', `You have less ${plan.token.symbol} than this amount.`);
    if (plan.fee.max > plan.nativeBalance) {
      const n = chainById(plan.token.chainId).native.symbol;
      throw new SendError('NO_GAS', `You need a little ${n} on ${chainById(plan.token.chainId).name} to pay the network fee.`);
    }
    return;
  }
  if (plan.amount + plan.fee.max > plan.nativeBalance) {
    throw new SendError('TOO_MUCH', `This amount and the network fee add up to more ${plan.token.symbol} than you have.`);
  }
}

export async function maxSendable(opts: { token: Token; from: string; to: string; balance: bigint; allowGasless: boolean }): Promise<bigint> {
  if (opts.token.address) return opts.balance;
  if (opts.balance <= 0n) return 0n;
  const probe = await planSend({ token: opts.token, from: opts.from, to: opts.to, amount: 1n, allowGasless: false });
  const left = opts.balance - probe.fee.max;
  return left > 0n ? left : 0n;
}

export async function sendPlan(wallet: HDNodeWallet, plan: SendPlan): Promise<string> {
  if (getAddress(wallet.address) !== getAddress(plan.from)) throw new SendError('FAILED', 'This wallet cannot sign for that address.');
  const signed = await wallet.signTransaction(plan.request);
  const hash = Transaction.from(signed).hash as string;
  const target = plan.fee.gasless ? gaslessProvider(BSC) : provider(plan.token.chainId);
  try {
    await target.send('eth_sendRawTransaction', [signed]);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (/already known|known transaction/i.test(msg)) return hash;
    if (/insufficient funds/i.test(msg)) throw new SendError('NO_GAS', 'There is not enough balance to pay the network fee.');
    if (/nonce too low/i.test(msg)) throw new SendError('FAILED', 'Another payment from this wallet went out first. Check your activity and try again.');
    throw new SendError('FAILED', 'The network did not accept this payment. Nothing was sent. Try again in a moment.');
  }
  return hash;
}

export async function receiptStatus(chainId: number, hash: string): Promise<'pending' | 'done' | 'failed'> {
  const r = await provider(chainId).getTransactionReceipt(hash);
  if (!r) return 'pending';
  return r.status === 1 ? 'done' : 'failed';
}

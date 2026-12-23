import { Interface, MaxUint256, getAddress, id as topicOf, isAddress } from 'ethers';

export type Action =
  | { type: 'native'; to: string; amount: bigint }
  | { type: 'token'; token: string; to: string; amount: bigint }
  | { type: 'pull'; token: string; from: string; to: string; amount: bigint }
  | { type: 'approve'; token: string; spender: string; amount: bigint; unlimited: boolean; fixed: boolean }
  | { type: 'approveAll'; token: string; spender: string; on: boolean }
  | { type: 'item'; token: string; from: string; to: string; ids: bigint[] }
  | { type: 'deploy' }
  | { type: 'call'; name: string | null; selector: string };

const known = new Interface([
  'function approve(address spender, uint256 amount)',
  'function safeTransferFrom(address from, address to, uint256 tokenId)',
  'function safeTransferFrom(address from, address to, uint256 tokenId, bytes data)',
  'function safeTransferFrom(address from, address to, uint256 id, uint256 amount, bytes data)',
  'function safeBatchTransferFrom(address from, address to, uint256[] ids, uint256[] amounts, bytes data)',
  'function deposit()',
]);

export const MANY_STEPS = 'Several steps at once';

const NAMES: Array<[string, string[]]> = [
  [
    'Swap',
    [
      'swapExactTokensForTokens(uint256,uint256,address[],address,uint256)',
      'swapTokensForExactTokens(uint256,uint256,address[],address,uint256)',
      'swapExactETHForTokens(uint256,address[],address,uint256)',
      'swapETHForExactTokens(uint256,address[],address,uint256)',
      'swapExactTokensForETH(uint256,uint256,address[],address,uint256)',
      'swapTokensForExactETH(uint256,uint256,address[],address,uint256)',
      'swapExactTokensForTokensSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)',
      'swapExactETHForTokensSupportingFeeOnTransferTokens(uint256,address[],address,uint256)',
      'swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)',
      'exactInput((bytes,address,uint256,uint256,uint256))',
      'exactInputSingle((address,address,uint24,address,uint256,uint256,uint256,uint160))',
      'exactInputSingle((address,address,uint24,address,uint256,uint256,uint160))',
      'exactOutput((bytes,address,uint256,uint256,uint256))',
      'exactOutputSingle((address,address,uint24,address,uint256,uint256,uint256,uint160))',
      'swap(address,(address,address,address,address,uint256,uint256,uint256),bytes)',
      'swap(address,(address,address,address,address,uint256,uint256,uint256),bytes,bytes)',
      'transformERC20(address,address,uint256,uint256,(uint32,bytes)[])',
      'exchange(int128,int128,uint256,uint256)',
      'exchange(uint256,uint256,uint256,uint256)',
    ],
  ],
  [MANY_STEPS, ['multicall(bytes[])', 'multicall(uint256,bytes[])', 'multicall(bytes32,bytes[])', 'execute(bytes,bytes[],uint256)', 'execute(bytes,bytes[])']],
  ['Add liquidity', ['addLiquidity(address,address,uint256,uint256,uint256,uint256,address,uint256)', 'addLiquidityETH(address,uint256,uint256,uint256,address,uint256)', 'modifyLiquidities(bytes,uint256)']],
  ['Remove liquidity', ['removeLiquidity(address,address,uint256,uint256,uint256,address,uint256)', 'removeLiquidityETH(address,uint256,uint256,uint256,address,uint256)']],
  ['Supply', ['supply(address,uint256,address,uint16)', 'deposit(address,uint256,address,uint16)', 'supply(address,uint256)', 'mint(uint256)', 'deposit(uint256,address)', 'deposit(uint256)']],
  ['Borrow', ['borrow(address,uint256,uint256,uint16,address)', 'borrow(uint256)']],
  ['Repay', ['repay(address,uint256,uint256,address)', 'repayBorrow(uint256)']],
  ['Withdraw', ['withdraw(uint256)', 'withdraw(address,uint256,address)', 'withdraw(uint256,address,address)', 'withdraw()', 'redeem(uint256)', 'redeem(uint256,address,address)', 'exit()']],
  ['Stake', ['stake(uint256)', 'stake()', 'submit(address)', 'delegate(address)', 'delegate(address,uint256)']],
  ['Unstake', ['unstake(uint256)', 'unstake()', 'undelegate(address,uint256)', 'requestWithdrawals(uint256[],address)']],
  ['Claim', ['claim()', 'claim(address)', 'claimRewards()', 'claimRewards(address[],uint256,address)', 'getReward()', 'harvest()', 'claim(uint256,address,uint256,bytes32[])']],
  ['Mint', ['mint()', 'mint(address)', 'mint(address,uint256)', 'publicMint(uint256)', 'safeMint(address)']],
  ['Vote', ['castVote(uint256,uint8)', 'castVoteWithReason(uint256,uint8,string)']],
];

let names: Map<string, string> | null = null;

function nameOf(selector: string): string | null {
  if (!names) {
    names = new Map();
    for (const [label, list] of NAMES) for (const sig of list) names.set(topicOf(sig).slice(0, 10), label);
  }
  return names.get(selector) ?? null;
}

const NO_LIMIT = MaxUint256 / 2n;
const MAX_160 = (1n << 160n) - 1n;

export function isUnlimited(amount: bigint): boolean {
  return amount >= NO_LIMIT || amount === MAX_160 || amount === (1n << 128n) - 1n || amount === (1n << 96n) - 1n;
}

function plainCall(to: string, selector: string, data: string): Action | null {
  const word = (i: number) => data.slice(10 + i * 64, 74 + i * 64).padEnd(64, '0');
  const who = (i: number) => getAddress(`0x${word(i).slice(24)}`);
  const amount = (i: number) => BigInt(`0x${word(i)}`);
  const allow = (token: string, spender: string, n: bigint, fixed: boolean): Action => ({ type: 'approve', token, spender, amount: n, unlimited: isUnlimited(n), fixed });
  switch (selector) {
    case '0xa9059cbb':
      return { type: 'token', token: to, to: who(0), amount: amount(1) };
    case '0x23b872dd':
      return { type: 'pull', token: to, from: who(0), to: who(1), amount: amount(2) };
    case '0x095ea7b3':
      return allow(to, who(0), amount(1), false);
    case '0x39509351':
      return allow(to, who(0), amount(1), true);
    case '0xa22cb465':
      return { type: 'approveAll', token: to, spender: who(0), on: amount(1) !== 0n };
    case '0x87517c45':
      return allow(who(0), who(1), amount(2) & MAX_160, true);
    default:
      return null;
  }
}

export function decodeCall(to: string | null, value: bigint, data: string): Action {
  if (!to) return { type: 'deploy' };
  if (data === '0x') return { type: 'native', to, amount: value };
  const selector = data.slice(0, 10).toLowerCase();
  const plain = plainCall(to, selector, data.toLowerCase());
  if (plain) return plain;
  try {
    const p = known.parseTransaction({ data });
    if (p) {
      const a = p.args;
      switch (p.signature) {
        case 'safeBatchTransferFrom(address,address,uint256[],uint256[],bytes)':
          return { type: 'item', token: to, from: a[0] as string, to: a[1] as string, ids: [...(a[2] as bigint[])] };
        case 'deposit()':
          return { type: 'call', name: 'Deposit', selector };
        default:
          return { type: 'item', token: to, from: a[0] as string, to: a[1] as string, ids: [a[2] as bigint] };
      }
    }
  } catch {
    return { type: 'call', name: nameOf(selector), selector };
  }
  return { type: 'call', name: nameOf(selector), selector };
}

export function approveData(spender: string, amount: bigint): string {
  return known.encodeFunctionData('approve', [spender, amount]);
}

export interface Permission {
  token: string;
  spender: string;
  amount: bigint | null;
  until: number | null;
  pays?: boolean;
  all?: boolean;
}

const PAYS = new Set(['TransferWithAuthorization', 'ReceiveWithAuthorization']);
const RELAYED = new Map<string, { to: string | null; data: string }>([
  ['MetaTransaction', { to: null, data: 'functionSignature' }],
  ['ForwardRequest', { to: 'to', data: 'data' }],
]);

type Obj = Record<string, unknown>;

function obj(v: unknown): Obj {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {};
}

function addr(v: unknown): string | null {
  return typeof v === 'string' && isAddress(v) ? getAddress(v) : null;
}

function big(v: unknown): bigint | null {
  try {
    if (typeof v === 'bigint') return v;
    if (typeof v === 'number' && Number.isFinite(v)) return BigInt(Math.trunc(v));
    if (typeof v === 'string' && v.trim()) return BigInt(v.trim());
  } catch {
    return null;
  }
  return null;
}

function when(v: unknown): number | null {
  const n = big(v);
  return n !== null && n > 0n && n < 100_000_000_000n ? Number(n) : null;
}

function fromCall(to: string | null, data: unknown): Permission[] {
  if (!to || typeof data !== 'string' || !/^0x(?:[0-9a-f]{2})*$/i.test(data)) return [];
  const a = decodeCall(to, 0n, data);
  if ((a.type === 'token' || a.type === 'pull') && a.amount > 0n) return [{ token: a.token, spender: a.to, amount: a.amount, until: null, pays: true }];
  if (a.type === 'approve' && a.amount > 0n) return [{ token: a.token, spender: a.spender, amount: a.unlimited ? null : a.amount, until: null }];
  if (a.type === 'approveAll' && a.on) return [{ token: a.token, spender: a.spender, amount: null, until: null, all: true }];
  return [];
}

export function readPermissions(primaryType: string, domain: unknown, message: unknown): Permission[] {
  const m = obj(message);
  const d = obj(domain);
  const contract = addr(d.verifyingContract);
  const relayed = RELAYED.get(primaryType);
  if (relayed) return fromCall(relayed.to ? addr(m[relayed.to]) : contract, m[relayed.data]);
  if (primaryType === 'Permit' && contract) {
    const spender = addr(m.spender);
    if (!spender) return [];
    if ('allowed' in m) return m.allowed === true || m.allowed === 'true' || m.allowed === 1 ? [{ token: contract, spender, amount: null, until: when(m.expiry) }] : [];
    const amount = big(m.value);
    return amount === null || amount === 0n ? [] : [{ token: contract, spender, amount: isUnlimited(amount) ? null : amount, until: when(m.deadline) }];
  }
  if (PAYS.has(primaryType) && contract) {
    const to = addr(m.to);
    const amount = big(m.value);
    return to && amount !== null && amount > 0n ? [{ token: contract, spender: to, amount, until: when(m.validBefore), pays: true }] : [];
  }
  if (!primaryType.startsWith('Permit')) return [];
  const spender = addr(m.spender);
  if (!spender) return [];
  const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : [obj(v)]);
  const single = primaryType === 'PermitSingle' || primaryType === 'PermitBatch';
  const rows = single ? list(m.details) : list(m.permitted);
  const out: Permission[] = [];
  for (const r of rows) {
    const token = addr(r.token);
    const amount = big(r.amount);
    if (!token || amount === null || amount === 0n) continue;
    out.push({ token, spender, amount: isUnlimited(amount) ? null : amount, until: when(single ? (r.expiration ?? m.sigDeadline) : m.deadline) });
  }
  return out;
}

export type Later = 'sells' | 'moves' | 'acts' | 'borrows' | 'shared' | null;

export function laterUse(primaryType: string): Later {
  if (primaryType === 'DelegationWithSig') return 'borrows';
  if (primaryType === 'SafeTx') return 'shared';
  if (RELAYED.has(primaryType)) return 'acts';
  if (/order|maker|listing|^root$/i.test(primaryType)) return 'sells';
  if (/send|withdraw|transfer|payment|approv|allowance|delegat|permit|useroperation/i.test(primaryType)) return 'moves';
  return null;
}

export interface Move {
  token: string | null;
  amount: bigint;
}

export function sureMoves(action: Action, value: bigint, me: string): Move[] {
  const out: Move[] = [];
  if (value > 0n) out.push({ token: null, amount: value });
  if ((action.type === 'token' || (action.type === 'pull' && action.from === me)) && action.amount > 0n) out.push({ token: action.token, amount: action.amount });
  return out;
}

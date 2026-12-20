import { Interface, getAddress, isAddress } from 'ethers';
import { CHAINS, Token, chainById, tokenKey } from './chains';
import { provider } from './rpc';

export const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11';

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
]);

export type Balances = Map<string, bigint>;

export interface ChainResult {
  chainId: number;
  ok: boolean;
}

async function chainBalances(chainId: number, owner: string, tokens: Token[]): Promise<Map<string, bigint>> {
  const calls = tokens.map((t) =>
    t.address
      ? { target: t.address, allowFailure: true, callData: erc20.encodeFunctionData('balanceOf', [owner]) }
      : { target: MULTICALL3, allowFailure: true, callData: multicall.encodeFunctionData('getEthBalance', [owner]) },
  );
  const data = multicall.encodeFunctionData('aggregate3', [calls]);
  const raw = await provider(chainId).call({ to: MULTICALL3, data });
  const [results] = multicall.decodeFunctionResult('aggregate3', raw) as unknown as [Array<{ success: boolean; returnData: string }>];
  const out = new Map<string, bigint>();
  results.forEach((r, i) => {
    if (!r.success || !r.returnData || r.returnData === '0x') return;
    try {
      out.set(tokenKey(tokens[i]), BigInt(r.returnData.slice(0, 66)));
    } catch {
      return;
    }
  });
  return out;
}

export async function loadBalances(owner: string, tokens: Token[]): Promise<{ balances: Balances; chains: ChainResult[] }> {
  const balances: Balances = new Map();
  const chains = await Promise.all(
    CHAINS.map(async (c) => {
      const list = tokens.filter((t) => t.chainId === c.id);
      if (!list.length) return { chainId: c.id, ok: true };
      try {
        const got = await chainBalances(c.id, owner, list);
        got.forEach((v, k) => balances.set(k, v));
        return { chainId: c.id, ok: true };
      } catch {
        return { chainId: c.id, ok: false };
      }
    }),
  );
  return { balances, chains };
}

export async function readToken(chainId: number, address: string): Promise<Token> {
  chainById(chainId);
  if (!isAddress(address)) throw new Error('This is not a valid token contract address.');
  const target = getAddress(address);
  const p = provider(chainId);
  const code = await p.getCode(target);
  if (!code || code === '0x') throw new Error('No token contract was found at this address on this network.');
  const calls = ['decimals', 'symbol', 'name'].map((fn) => ({ target, allowFailure: true, callData: erc20.encodeFunctionData(fn, []) }));
  const raw = await p.call({ to: MULTICALL3, data: multicall.encodeFunctionData('aggregate3', [calls]) });
  const [results] = multicall.decodeFunctionResult('aggregate3', raw) as unknown as [Array<{ success: boolean; returnData: string }>];
  const pick = (i: number, fn: string): unknown => {
    const r = results[i];
    if (!r || !r.success || r.returnData === '0x') return null;
    try {
      return erc20.decodeFunctionResult(fn, r.returnData)[0];
    } catch {
      return null;
    }
  };
  const decimals = Number(pick(0, 'decimals'));
  const symbol = String(pick(1, 'symbol') ?? '').trim();
  const name = String(pick(2, 'name') ?? '').trim();
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36 || !symbol) throw new Error('This contract does not look like a token.');
  const clean = (s: string, max: number) => s.replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, max);
  return { chainId, address: target, symbol: clean(symbol, 12) || 'TOKEN', name: clean(name, 40) || clean(symbol, 12), decimals, icon: null, custom: true };
}

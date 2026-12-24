import { getAddress, toQuantity } from 'ethers';
import { provider } from '../chain/rpc';
import { tally, type Tally } from '../connect/effects';

export interface SimCall {
  to: string;
  data: string;
  value: bigint;
}

export interface Simulated {
  gas: bigint[];
  failed: number;
  of: (who: string) => Tally;
}

const NATIVE = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';

export async function simulateCalls(chainId: number, from: string, calls: SimCall[]): Promise<Simulated | null> {
  let raw: unknown;
  try {
    raw = await provider(chainId).send('eth_simulateV1', [{ blockStateCalls: [{ calls: calls.map((c) => ({ from, to: c.to, value: toQuantity(c.value), ...(c.data !== '0x' ? { data: c.data } : {}) })) }], traceTransfers: true, validation: false }, 'latest']);
  } catch {
    return null;
  }
  const first = Array.isArray(raw) ? (raw[0] as { calls?: Array<{ status?: unknown; gasUsed?: unknown; logs?: unknown }> } | undefined) : undefined;
  const list = first?.calls;
  if (!list || list.length !== calls.length) return null;
  const failed = list.findIndex((c) => c.status !== '0x1');
  const logs = list.flatMap((c) => (Array.isArray(c.logs) ? (c.logs as Array<Record<string, unknown>>) : []));
  return { failed, gas: list.map((c) => (typeof c.gasUsed === 'string' ? BigInt(c.gasUsed) : 0n)), of: (who) => tally(logs, who) };
}

export type Verdict = 'ok' | 'fails' | 'less' | 'unsafe';

export function judge(o: { sim: Simulated; from: string; spends: { token: string | null; amount: bigint; value: bigint }; gets: { who: string; token: string | null; min: bigint } | null; spender: string | null }): Verdict {
  if (o.sim.failed >= 0) return 'fails';
  const mine = o.sim.of(o.from);
  const paid = o.spends.token ? getAddress(o.spends.token) : null;
  for (const [token, delta] of mine.coins) {
    if (delta >= 0n) continue;
    const allowed = token === NATIVE ? o.spends.value : token === paid ? o.spends.amount : 0n;
    if (-delta > allowed) return 'unsafe';
  }
  if ([...mine.items.values()].some((i) => i.out) || mine.everything.size) return 'unsafe';
  for (const g of mine.grants.values()) {
    if (g.token !== paid || !o.spender || g.spender !== getAddress(o.spender) || g.amount === null || g.amount > o.spends.amount) return 'unsafe';
  }
  if (o.gets) {
    const theirs = o.sim.of(o.gets.who);
    const got = theirs.coins.get(o.gets.token ? getAddress(o.gets.token) : NATIVE) ?? 0n;
    if (got < o.gets.min) return 'less';
  }
  return 'ok';
}

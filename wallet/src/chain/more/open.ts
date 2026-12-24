import type { Asset } from '../assets';
import type { Signer } from '../engine';
import { mustNetwork } from '../networks';
import { SendError, type TxSight } from '../types';

const NEEDS = new Set(['xrp', 'xlm', 'algo']);

export interface Opening {
  open: boolean;
  ready: boolean;
  fee: bigint;
  holds: bigint;
}

export function needsOpening(a: Asset): boolean {
  return a.address !== null && NEEDS.has(a.net);
}

const big = (v: unknown) => BigInt(Math.trunc(Number(v ?? 0)));

export async function openingOf(a: Asset, owner: string): Promise<Opening> {
  const n = mustNetwork(a.net);
  if (a.net === 'xrp') {
    const { xrpAccount, xrpCode, xrpLines, xrpNow, xrpToken } = await import('./xrp');
    const id = xrpToken(a.address ?? '');
    if (!id) throw new SendError('FAILED', 'This token is not known.');
    const [me, now] = await Promise.all([xrpAccount(n, owner), xrpNow(n)]);
    if (!me.exists) return { open: false, ready: false, fee: now.fee, holds: now.step };
    const open = (await xrpLines(n, owner, id.issuer)).some((l) => xrpCode(l.currency) === xrpCode(id.currency) && Number(l.limit) > 0);
    return { open, ready: me.balance >= now.base + now.step * BigInt(me.owners + 1) + now.fee, fee: now.fee, holds: now.step };
  }
  if (a.net === 'xlm') {
    const { stellarAccount, stellarFee, stellarHas, stellarKeeps, stellarToken } = await import('./stellar');
    const id = stellarToken(a.address ?? '');
    if (!id) throw new SendError('FAILED', 'This token is not known.');
    const [me, each] = await Promise.all([stellarAccount(n, owner), stellarFee(n)]);
    const fee = BigInt(each);
    const holds = 5_000_000n;
    if (!me) return { open: false, ready: false, fee, holds };
    const open = me.balances.some((b) => b.asset_code === id.code && b.asset_issuer === id.issuer);
    return { open, ready: stellarHas(me) >= stellarKeeps(me) + holds + fee, fee, holds };
  }
  const { algoAccount } = await import('./algorand');
  const me = await algoAccount(n, owner);
  const holds = 100_000n;
  const fee = 1000n;
  const open = Boolean(me.assets?.some((x) => String(x['asset-id']) === a.address));
  return { open, ready: big(me.amount) >= big(me['min-balance'] ?? 100_000) + holds + fee, fee, holds };
}

export async function openToken(signer: Signer, a: Asset, owner: string): Promise<string> {
  const n = mustNetwork(a.net);
  const { moreSecret } = await import('../../core/more-keys');
  const secret = moreSecret(signer.phrase, n.id);
  try {
    let hash: string;
    let status: (hash: string) => Promise<TxSight>;
    if (a.net === 'xrp') {
      const m = await import('./xrp');
      const id = m.xrpToken(a.address ?? '');
      if (!id) throw new SendError('FAILED', 'This token is not known.');
      const now = await m.xrpNow(n);
      hash = await m.xrpDeliver(n, secret, { type: 'TrustSet', account: owner, limit: { ...id, value: '1000000000' }, flags: 0x00020000, fee: now.fee });
      status = (h) => m.family.status(n, h, owner);
    } else if (a.net === 'xlm') {
      const m = await import('./stellar');
      const id = m.stellarToken(a.address ?? '');
      if (!id) throw new SendError('FAILED', 'This token is not known.');
      hash = await m.stellarDeliver(n, secret, owner, { ops: [{ trust: { asset: id, limit: 9_223_372_036_854_775_807n } }], fee: await m.stellarFee(n), memo: null });
      status = (h) => m.family.status(n, h, owner);
    } else {
      const m = await import('./algorand');
      hash = await m.algoDeliver(n, secret, owner, { to: owner, amount: 0n, fee: 1000n, note: null, asset: Number(a.address) });
      status = (h) => m.family.status(n, h, owner);
    }
    const until = Date.now() + 45_000;
    let state: TxSight = 'pending';
    while (state === 'pending' && Date.now() < until) {
      await new Promise((done) => setTimeout(done, 1800));
      state = await status(hash).catch(() => 'pending' as const);
    }
    if (state === 'failed') throw new SendError('FAILED', `${n.name} refused this. Try again in a minute.`);
    return hash;
  } finally {
    secret.fill(0);
  }
}

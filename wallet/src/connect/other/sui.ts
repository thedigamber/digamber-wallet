import { coinType, gql, suiExecute } from '../../chain/more/sui';
import { SUI_TYPE, suiNorm, suiSign, suiSignMessage } from '../../chain/more/sui-tx';
import type { Asset } from '../../chain/assets';
import { loadCatalog } from '../../chain/assets';
import { UNREADABLE, b64Of, bad, blank, bytesOf, coinOf, feeOf, first, hexOf, shown, str, unknownMethod, withKey } from './common';
import type { Ctx, Moved, OtherAsk, Speaker } from './types';

interface Change {
  address?: string;
  coinType?: string;
  amount?: string;
}

interface Looked {
  simulateTransaction?: { effects?: { transaction?: { sender?: { address?: string }; effects?: { status?: string; balanceChangesJson?: Change[]; gasEffects?: { gasSummary?: { computationCost?: string; storageCost?: string; storageRebate?: string } } } } } };
}

const LOOK = 'query($t:JSON!){simulateTransaction(transaction:$t,checksEnabled:true){effects{transaction{sender{address}effects{status balanceChangesJson gasEffects{gasSummary{computationCost storageCost storageRebate}}}}}}}';

async function assetFor(c: Ctx, type: string): Promise<Asset> {
  if (type === SUI_TYPE) return coinOf(c.net);
  const known = (await loadCatalog('sui')).find((a) => a.address && coinType(a.address) === type);
  if (known) return known;
  const { readToken } = await import('../../chain/engine');
  return readToken('sui', type).catch(() => ({ net: 'sui', address: type, symbol: type.split('::').pop() ?? 'COIN', name: type, decimals: 0 }));
}

function own(v: unknown, me: string): void {
  if (v === undefined || v === null || v === '') return;
  let same = false;
  try {
    same = suiNorm(str(v)) === suiNorm(me);
  } catch {
    same = false;
  }
  if (!same) throw bad('This wallet does not hold the requested address.', 'The app asked for an address that is not in this wallet.');
}

async function transaction(p: Record<string, unknown>, c: Ctx, send: boolean): Promise<OtherAsk> {
  own(p.address, c.me);
  if (typeof p.transaction !== 'string' || p.transaction.trim().startsWith('{')) throw bad('Send the transaction as base64 BCS bytes.', 'The app sent a transaction in a form the wallet cannot read.');
  const bytes = bytesOf(p.transaction);
  const mine = suiNorm(c.me);
  if (!hexOf(bytes).includes(mine.slice(2))) throw bad('The transaction is for another address.', 'The app sent a transaction for another Sui address.');
  const text = b64Of(bytes);
  const r = await gql<Looked>(c.net, LOOK, { t: { bcs: { value: text } } }).catch(() => null);
  const t = r?.simulateTransaction?.effects?.transaction;
  if (t?.sender?.address && suiNorm(t.sender.address) !== mine) throw bad('The transaction is for another address.', 'The app sent a transaction for another Sui address.');
  const moves: Moved[] = [];
  let fee: OtherAsk['fee'] = null;
  const cautions = [];
  if (!t) cautions.push({ accept: true, text: 'The network could not test this transaction, so the wallet cannot show what it does.' });
  else {
    const g = t.effects?.gasEffects?.gasSummary;
    const used = BigInt(g?.computationCost ?? 0) + BigInt(g?.storageCost ?? 0) - BigInt(g?.storageRebate ?? 0);
    if (used > 0n) fee = feeOf(c.net, used);
    if (t.effects?.status !== 'SUCCESS') cautions.push({ accept: true, text: 'This transaction would fail right now. You would only pay its network fee.' });
    const sum = new Map<string, bigint>();
    for (const x of t.effects?.balanceChangesJson ?? []) if (x.address && suiNorm(x.address) === mine && x.coinType && x.amount) sum.set(coinType(x.coinType), (sum.get(coinType(x.coinType)) ?? 0n) + BigInt(x.amount));
    for (const [type, delta] of sum) {
      const net = type === SUI_TYPE ? delta + (used > 0n ? used : 0n) : delta;
      if (net !== 0n) moves.push({ asset: await assetFor(c, type), delta: net });
    }
    if (!moves.length) cautions.push(UNREADABLE);
  }
  return blank(c, 'tx', {
    send,
    moves,
    fee,
    cautions,
    raw: text,
    go: (session) =>
      withKey(session, 'sui', async (secret) => {
        if (send) {
          const digest = await suiExecute(c.net, secret, bytes);
          return { result: { digest }, hash: digest };
        }
        return { result: { signature: b64Of(suiSign(bytes, secret).signature), transactionBytes: text }, hash: null };
      }),
  });
}

async function accounts(c: Ctx): Promise<unknown> {
  const pub = await c.pub();
  return [{ pubkey: b64Of(Uint8Array.from([0, ...pub])), address: c.me }];
}

export const speaker: Speaker = {
  quiet: (method, c) => (method === 'sui_getAccounts' ? accounts(c) : null),
  props: async (c) => ({ sui_getAccounts: JSON.stringify(await accounts(c)) }),
  read: async (method, params, c) => {
    const p = first(params);
    if (method === 'sui_signTransaction') return transaction(p, c, false);
    if (method === 'sui_signAndExecuteTransaction') return transaction(p, c, true);
    if (method === 'sui_signPersonalMessage') {
      own(p.address, c.me);
      if (typeof p.message !== 'string' || !p.message) throw bad('The message must be text.');
      const bytes = new TextEncoder().encode(p.message);
      return blank(c, 'message', { text: shown(p.message), go: (session) => withKey(session, 'sui', (secret) => ({ result: { signature: b64Of(suiSignMessage(bytes, secret)) }, hash: null })) });
    }
    throw unknownMethod();
  },
};

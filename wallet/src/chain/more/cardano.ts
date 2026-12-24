import { SvcError, svc } from '../../net/svc';
import type { Asset } from '../assets';
import { mustNetwork, type Network } from '../networks';
import { SendError, type RemoteTx, type SendPlan, type TxSight } from '../types';
import { big, keyFor, nativeKey, paid, planOf, refused, tokensOf, wrongKey } from './common';
import { cardanoAddressOf, cardanoKeys, cardanoSign, cardanoSize, leastFor, type CardanoCoin, type CardanoOut, type CardanoTx, type CardanoUtxo } from './cardano-tx';
import type { FamilyBalances, FamilyModule, PlanOpts } from './types';

interface KoiosUtxo {
  tx_hash: string;
  tx_index: number;
  value: string;
  asset_list?: Array<{ policy_id: string; asset_name?: string | null; quantity: string }> | null;
}

export function cardanoToken(address: string): { policy: string; name: string } | null {
  const m = /^([0-9a-f]{56})\.([0-9a-f]{0,64})$/.exec(address);
  return m ? { policy: m[1], name: m[2] } : null;
}

async function utxos(net: Network, owner: string): Promise<CardanoUtxo[]> {
  const r = await svc<Array<{ utxo_set?: KoiosUtxo[] }>>(net.id, '/api/v1/address_info', { json: { _addresses: [owner] } });
  if (!Array.isArray(r)) throw new SvcError('The network did not answer.', 0);
  return (r[0]?.utxo_set ?? []).map((u) => ({
    hash: u.tx_hash,
    index: Number(u.tx_index),
    lovelace: big(u.value),
    tokens: (u.asset_list ?? []).map((a) => ({ policy: a.policy_id, name: a.asset_name ?? '', amount: big(a.quantity) })),
  }));
}

async function balances(net: Network, owner: string, assets: Asset[]): Promise<FamilyBalances> {
  const list = await utxos(net, owner);
  const sums = new Map<string, bigint>();
  let ada = 0n;
  for (const u of list) {
    ada += u.lovelace;
    for (const t of u.tokens) sums.set(`${t.policy}.${t.name}`, (sums.get(`${t.policy}.${t.name}`) ?? 0n) + t.amount);
  }
  const out: FamilyBalances = { balances: new Map([[nativeKey(net), ada]]), found: [] };
  for (const t of tokensOf(assets)) out.balances.set(keyFor(net, t.address as string), sums.get(t.address as string) ?? 0n);
  sums.forEach((amount, address) => {
    if (amount > 0n) out.found.push({ address, amount });
  });
  return out;
}

interface Params {
  min_fee_a: number;
  min_fee_b: number;
  coins_per_utxo_size: string;
}

async function params(net: Network): Promise<Params> {
  const r = await svc<Params[]>(net.id, '/api/v1/epoch_params?limit=1');
  if (!r[0]?.min_fee_a) throw new SvcError('The network did not answer.', 0);
  return r[0];
}

async function slot(net: Network): Promise<number> {
  const r = await svc<Array<{ abs_slot?: number }>>(net.id, '/api/v1/tip');
  if (!r[0]?.abs_slot) throw new SvcError('The network did not answer.', 0);
  return r[0].abs_slot;
}

function sumTokens(list: CardanoUtxo[]): CardanoCoin[] {
  const m = new Map<string, CardanoCoin>();
  for (const u of list) for (const t of u.tokens) {
    const k = `${t.policy}.${t.name}`;
    const have = m.get(k);
    if (have) have.amount += t.amount;
    else m.set(k, { ...t });
  }
  return [...m.values()];
}

export function cardanoBuild(o: { coins: CardanoUtxo[]; from: string; to: string; amount: bigint; token: { policy: string; name: string } | null; max: boolean; memo: string | null; ttl: number; a: number; b: number; perByte: bigint }): { tx: CardanoTx; amount: bigint; lovelace: bigint } {
  const total = o.coins.reduce((s, u) => s + u.lovelace, 0n);
  if (!o.coins.length) throw new SendError('TOO_MUCH', 'You have no ADA to send yet.');
  const same = (t: CardanoCoin) => o.token !== null && t.policy === o.token.policy && t.name === o.token.name;
  const sorted = [...o.coins].sort((x, y) => Number(y.tokens.some(same)) - Number(x.tokens.some(same)) || x.tokens.length - y.tokens.length || (y.lovelace > x.lovelace ? 1 : -1));
  const target: CardanoOut = { to: o.to, lovelace: o.token ? 0n : o.amount, tokens: o.token ? [{ ...o.token, amount: o.amount }] : [] };
  const least = leastFor(target, o.perByte);
  if (o.token) target.lovelace = least;
  else if (!o.max && o.amount < least) throw new SendError('TOO_SMALL', `Send at least ${Number(least) / 1e6} ADA. The network does not accept smaller payments.`);
  const chosen: CardanoUtxo[] = [];
  const attempt = (): { tx: CardanoTx; amount: bigint } | null => {
    const ada = chosen.reduce((s, u) => s + u.lovelace, 0n);
    const tokens = sumTokens(chosen);
    if (o.token) {
      const mine = tokens.find(same);
      if (!mine || mine.amount < o.amount) return null;
      mine.amount -= o.amount;
    }
    const rest = tokens.filter((t) => t.amount > 0n);
    let fee = 170_000n;
    for (let round = 0; round < 6; round++) {
      const change = ada - target.lovelace - fee;
      const outs: CardanoOut[] = [{ ...target }];
      if (o.max) {
        if (rest.length) {
          const back: CardanoOut = { to: o.from, lovelace: 0n, tokens: rest };
          back.lovelace = leastFor(back, o.perByte);
          outs[0].lovelace = ada - fee - back.lovelace;
          outs.push(back);
        } else outs[0].lovelace = ada - fee;
        if (outs[0].lovelace < least) return null;
      } else {
        if (change < 0n) return null;
        const back: CardanoOut = { to: o.from, lovelace: change, tokens: rest };
        if (change > 0n || rest.length) {
          if (change < leastFor(back, o.perByte)) {
            if (rest.length || chosen.length < sorted.length) return null;
            fee += change;
            const tx: CardanoTx = { inputs: [...chosen], outputs: outs, fee, ttl: o.ttl, memo: o.memo };
            return { tx, amount: o.amount };
          }
          outs.push(back);
        }
      }
      const tx: CardanoTx = { inputs: [...chosen], outputs: outs, fee, ttl: o.ttl, memo: o.memo };
      const need = BigInt(o.a * (cardanoSize(tx) + 4) + o.b);
      if (need <= fee) return { tx, amount: o.max ? outs[0].lovelace : o.amount };
      fee = need;
    }
    return null;
  };
  if (o.max) chosen.push(...sorted.slice(0, 120));
  else
    for (const u of sorted) {
      chosen.push(u);
      const r = attempt();
      if (r) return { ...r, lovelace: total };
      if (chosen.length >= 120) break;
    }
  const r = o.max ? attempt() : null;
  if (r) return { ...r, lovelace: total };
  if (o.token) throw new SendError('NO_GAS', 'You need a little more ADA. Cardano sends about 1.2 ADA along with every token.');
  if (o.amount > total) throw new SendError('TOO_MUCH', 'You have less ADA than this amount.');
  throw new SendError('TOO_MUCH', 'This amount and the network fee add up to more ADA than you have, or what is left would be too small to keep. Send a little less, or use Max.');
}

async function plan(o: PlanOpts): Promise<SendPlan> {
  const [coins, p, now] = await Promise.all([utxos(o.net, o.from), params(o.net), slot(o.net)]);
  const token = o.asset.address ? cardanoToken(o.asset.address) : null;
  const r = cardanoBuild({ coins, from: o.from, to: o.to, amount: o.amount, token, max: Boolean(o.max), memo: o.memo ?? null, ttl: now + 7200, a: p.min_fee_a, b: p.min_fee_b, perByte: big(p.coins_per_utxo_size) || 4310n });
  const extra = token ? r.tx.outputs[0].lovelace : 0n;
  return planOf(o, paid(r.tx.fee + extra), r.lovelace, r.tx, token ? 'Cardano sends about 1.2 ADA along with every token. The receiver gets it.' : null, r.amount);
}

async function send(secret: Uint8Array, p: SendPlan): Promise<string> {
  const keys = cardanoKeys(secret);
  if (cardanoAddressOf(keys) !== p.from) throw wrongKey();
  const net = mustNetwork(p.asset.net);
  const s = cardanoSign(p.data as CardanoTx, keys);
  try {
    await svc(net.id, '/api/v1/submittx', { bytes: s.raw, type: 'application/cbor' });
  } catch (err) {
    if (err instanceof SvcError && err.status === 0) return s.hash;
    throw refused(err);
  }
  return s.hash;
}

async function status(net: Network, hash: string): Promise<TxSight> {
  const r = await svc<Array<{ num_confirmations?: number | null }>>(net.id, '/api/v1/tx_status', { json: { _tx_hashes: [hash] } });
  return r[0]?.num_confirmations ? 'done' : 'missing';
}

async function history(net: Network, owner: string): Promise<RemoteTx[]> {
  const list = await svc<Array<{ tx_hash: string; block_time?: number }>>(net.id, '/api/v1/address_txs?limit=15', { json: { _addresses: [owner] } }).catch(() => []);
  if (!list.length) return [];
  type Side = { payment_addr?: { bech32?: string }; value?: string };
  const info = await svc<Array<{ tx_hash: string; tx_timestamp?: number; fee?: string; inputs?: Side[]; outputs?: Side[] }>>(net.id, '/api/v1/tx_info', { json: { _tx_hashes: list.slice(0, 15).map((t) => t.tx_hash), _inputs: true, _metadata: false, _assets: false, _withdrawals: false, _certs: false, _scripts: false, _bytecode: false } }).catch(() => []);
  const sum = (s: Side[] | undefined, mine: boolean) => (s ?? []).filter((x) => (x.payment_addr?.bech32 === owner) === mine).reduce((t, x) => t + big(x.value), 0n);
  const out: RemoteTx[] = [];
  for (const t of info) {
    const spent = sum(t.inputs, true);
    const got = sum(t.outputs, true);
    const sent = spent > got;
    const fee = big(t.fee);
    const amount = sent ? spent - got - fee : got - spent;
    if (amount <= 0n) continue;
    const other = (sent ? t.outputs : t.inputs)?.find((x) => x.payment_addr?.bech32 !== owner)?.payment_addr?.bech32 ?? null;
    out.push({ hash: t.tx_hash, at: (t.tx_timestamp ?? 0) * 1000, asset: nativeKey(net), symbol: net.symbol, decimals: net.decimals, amount: amount.toString(), out: sent, counterparty: other, status: 'done', fee: sent ? fee.toString() : null });
  }
  return out;
}

async function readToken(net: Network, address: string): Promise<Asset> {
  const id = cardanoToken(address.toLowerCase().replace(/^([0-9a-f]{56})(?=[0-9a-f])/, '$1.'));
  if (!id) throw new Error('Write the token as its policy ID and asset name in hex.');
  const r = await svc<Array<{ asset_name_ascii?: string; token_registry_metadata?: { name?: string; ticker?: string; decimals?: number } | null }>>(net.id, '/api/v1/asset_info', { json: { _asset_list: [[id.policy, id.name]] } });
  if (!r[0]) throw new Error('No token was found with this policy on Cardano.');
  const m = r[0].token_registry_metadata;
  const label = m?.ticker || m?.name || r[0].asset_name_ascii || 'TOKEN';
  return { net: net.id, address: `${id.policy}.${id.name}`, symbol: label, name: m?.name || label, decimals: Number(m?.decimals ?? 0), custom: true };
}

export const family: FamilyModule = { balances, plan, send, status, history, readToken };

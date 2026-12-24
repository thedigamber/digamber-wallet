import { SvcError, svc } from '../../net/svc';
import type { Asset } from '../assets';
import { mustNetwork, type Network } from '../networks';
import { SendError, type SendPlan, type TxSight } from '../types';
import { b64, le } from './bin';
import { big, keyFor, mustHave, nativeKey, paid, planOf, refused, tokensOf, wrongKey } from './common';
import { edPub } from './crypt';
import { SUI_TYPE, reservation, suiAddr, suiAddressOf, suiNorm, suiSign, suiTx, typeTag, type SuiArg, type SuiCommand, type SuiInput, type SuiRef, type SuiTx } from './sui-tx';
import type { FamilyBalances, FamilyModule, PlanOpts } from './types';

const BUDGET = 8_000_000n;
const TYPICAL = 2_500_000n;
const MAX_COINS = 200;

export async function gql<T>(net: Network, query: string, variables: Record<string, unknown>): Promise<T> {
  const r = await svc<{ data?: T | null; errors?: Array<{ message?: string }> }>(net.id, '/graphql', { json: { query, variables } });
  if (r.errors?.length || !r.data) throw new SvcError(String(r.errors?.[0]?.message ?? 'The network did not answer.').slice(0, 300), 200, r.errors ?? null);
  return r.data;
}

export function coinType(repr: string): string {
  return repr.replace(/0x0*([0-9a-fA-F]+)(?=::)/g, (_, h: string) => `0x${h.toLowerCase()}`);
}

interface Row {
  type: string;
  total: bigint;
  held: bigint;
}

export async function suiBalances(net: Network, owner: string): Promise<Row[]> {
  const out: Row[] = [];
  let after: string | null = null;
  for (let i = 0; i < 6; i++) {
    const q = 'query($o:SuiAddress!,$a:String){address(address:$o){balances(first:50,after:$a){pageInfo{hasNextPage endCursor}nodes{coinType{repr}totalBalance addressBalance}}}}';
    const d: { address?: { balances?: { pageInfo?: { hasNextPage?: boolean; endCursor?: string }; nodes?: Array<{ coinType?: { repr?: string }; totalBalance?: string; addressBalance?: string }> } } | null } = await gql(net, q, { o: owner, a: after });
    const b = d.address?.balances;
    for (const n of b?.nodes ?? []) out.push({ type: coinType(String(n.coinType?.repr ?? '')), total: big(n.totalBalance), held: big(n.addressBalance) });
    if (!b?.pageInfo?.hasNextPage || !b.pageInfo.endCursor) break;
    after = b.pageInfo.endCursor;
  }
  return out;
}

export interface SuiCoin extends SuiRef {
  amount: bigint;
}

export async function suiCoins(net: Network, owner: string, type: string): Promise<SuiCoin[]> {
  const out: SuiCoin[] = [];
  let after: string | null = null;
  for (let i = 0; i < 5 && out.length < MAX_COINS; i++) {
    const q = 'query($o:SuiAddress!,$a:String,$t:String){address(address:$o){objects(first:50,after:$a,filter:{type:$t}){pageInfo{hasNextPage endCursor}nodes{address version digest contents{json}}}}}';
    const d: { address?: { objects?: { pageInfo?: { hasNextPage?: boolean; endCursor?: string }; nodes?: Array<{ address: string; version: number | string; digest: string; contents?: { json?: { balance?: string | { value?: string } } } }> } } | null } = await gql(net, q, { o: owner, a: after, t: `0x2::coin::Coin<${type}>` });
    const b = d.address?.objects;
    for (const n of b?.nodes ?? []) {
      const raw = n.contents?.json?.balance;
      out.push({ id: n.address, version: BigInt(n.version), digest: n.digest, amount: big(typeof raw === 'object' ? raw?.value : raw) });
    }
    if (!b?.pageInfo?.hasNextPage || !b.pageInfo.endCursor) break;
    after = b.pageInfo.endCursor;
  }
  return out.sort((a, b) => (b.amount > a.amount ? 1 : -1));
}

export async function suiNow(net: Network): Promise<{ epoch: bigint; price: bigint; chain: string }> {
  const d = await gql<{ epoch?: { epochId?: number; referenceGasPrice?: string }; checkpoint?: { digest?: string } }>(net, '{epoch{epochId referenceGasPrice}checkpoint(sequenceNumber:0){digest}}', {});
  if (!d.epoch?.referenceGasPrice || !d.checkpoint?.digest) throw new SvcError('The network did not answer.', 0);
  return { epoch: BigInt(d.epoch.epochId ?? 0), price: big(d.epoch.referenceGasPrice), chain: d.checkpoint.digest };
}

export interface SuiData {
  tx: SuiTx;
}

async function gasFor(net: Network, tx: SuiTx): Promise<bigint | null> {
  try {
    const q = 'query($t:JSON!){simulateTransaction(transaction:$t,checksEnabled:true){effects{status executionError{message}gasEffects{gasSummary{computationCost storageCost storageRebate}}}}}';
    const d = await gql<{ simulateTransaction?: { effects?: { status?: string; gasEffects?: { gasSummary?: { computationCost?: number | string; storageCost?: number | string } } } } }>(net, q, { t: { bcs: { value: b64(suiTx(tx)) } } });
    const g = d.simulateTransaction?.effects?.gasEffects?.gasSummary;
    if (!g) return null;
    return big(g.computationCost) + big(g.storageCost);
  } catch {
    return null;
  }
}

async function plan(o: PlanOpts): Promise<SendPlan> {
  const [rows, gasCoins, now] = await Promise.all([suiBalances(o.net, o.from), suiCoins(o.net, o.from, SUI_TYPE), suiNow(o.net)]);
  const sui = rows.find((r) => r.type === SUI_TYPE) ?? { type: SUI_TYPE, total: 0n, held: 0n };
  const refs: SuiRef[] = gasCoins.map(({ id, version, digest }) => ({ id, version, digest }));
  const payment = sui.held > 0n ? [reservation(sui.held, o.from, now.chain, now.epoch), ...refs] : refs;
  const base = { sender: suiNorm(o.from), price: now.price, budget: BUDGET, during: sui.held > 0n ? { epoch: now.epoch, chain: now.chain, nonce: crypto.getRandomValues(new Uint32Array(1))[0] } : null };
  const to: SuiInput = { pure: suiAddr(o.to) };
  const done = async (tx: SuiTx, amount: bigint, rebuild?: (budget: bigint) => SuiTx) => {
    const used = await gasFor(o.net, tx);
    const typical = used ?? TYPICAL;
    const budget = used ? (used * 13n) / 10n : BUDGET;
    const final = rebuild && used ? rebuild(budget) : { ...tx, budget };
    return planOf(o, paid(typical, budget), sui.total, { tx: final } satisfies SuiData, null, amount);
  };

  if (!o.asset.address) {
    if (!payment.length) throw new SendError('TOO_MUCH', `You have no ${o.net.symbol} to send yet.`);
    const amount = mustHave(o, sui.total, o.max ? BUDGET : TYPICAL);
    const make = (budget: bigint): SuiTx => ({
      ...base,
      budget: amount + budget > sui.total ? sui.total - amount : budget,
      payment,
      inputs: [{ pure: le(amount, 8) }, to],
      commands: [{ split: { coin: 'gas', amounts: [{ input: 0 }] } }, { transfer: { objects: [{ nested: [0, 0] }], to: { input: 1 } } }],
    });
    return done(make(BUDGET), amount, make);
  }

  const type = coinType(o.asset.address);
  const row = rows.find((r) => r.type === type);
  if (!row || row.total < o.amount) throw new SendError('TOO_MUCH', `You have less ${o.asset.symbol} than this amount.`);
  if (sui.total < TYPICAL) throw new SendError('NO_GAS', `You need a little ${o.net.symbol} on ${o.net.name} to pay the network fee.`);
  const coins = await suiCoins(o.net, o.from, type);
  const inputs: SuiInput[] = [{ pure: le(o.amount, 8) }, to];
  const commands: SuiCommand[] = [];
  const parts: SuiArg[] = [];
  let sum = 0n;
  for (const c of coins) {
    if (sum >= o.amount) break;
    inputs.push({ object: { id: c.id, version: c.version, digest: c.digest } });
    parts.push({ input: inputs.length - 1 });
    sum += c.amount;
  }
  if (sum < o.amount) {
    inputs.push({ withdraw: { amount: o.amount - sum, type } });
    commands.push({ call: { pkg: '0x2', module: 'coin', fn: 'redeem_funds', types: [type], args: [{ input: inputs.length - 1 }] } });
    parts.push({ nested: [commands.length - 1, 0] });
  }
  if (sum === 0n) commands.push({ transfer: { objects: [parts[0]], to: { input: 1 } } });
  else {
    if (parts.length > 1) commands.push({ merge: { into: parts[0], from: parts.slice(1) } });
    commands.push({ split: { coin: parts[0], amounts: [{ input: 0 }] } });
    commands.push({ transfer: { objects: [{ nested: [commands.length - 1, 0] }], to: { input: 1 } } });
  }
  return done({ ...base, budget: BUDGET < sui.total ? BUDGET : sui.total, payment, inputs, commands }, o.amount);
}

export async function suiExecute(net: Network, secret: Uint8Array, bytes: Uint8Array): Promise<string> {
  const s = suiSign(bytes, secret);
  try {
    const q = 'mutation($t:Base64!,$s:[Base64!]!){executeTransaction(transactionDataBcs:$t,signatures:$s){effects{status executionError{message}transaction{digest}}}}';
    await gql(net, q, { t: b64(bytes), s: [b64(s.signature)] });
  } catch (err) {
    if (err instanceof SvcError && err.status === 0) return s.digest;
    throw refused(err);
  }
  return s.digest;
}

async function send(secret: Uint8Array, p: SendPlan): Promise<string> {
  if (suiAddressOf(edPub(secret)) !== suiNorm(p.from)) throw wrongKey();
  return suiExecute(mustNetwork(p.asset.net), secret, suiTx((p.data as SuiData).tx));
}

async function status(net: Network, hash: string): Promise<TxSight> {
  const d = await gql<{ transactionEffects?: { status?: string } | null }>(net, 'query($d:String!){transactionEffects(digest:$d){status}}', { d: hash });
  const s = d.transactionEffects?.status;
  return s === 'SUCCESS' ? 'done' : s === 'FAILURE' ? 'failed' : 'missing';
}

async function balances(net: Network, owner: string, assets: Asset[]): Promise<FamilyBalances> {
  const rows = await suiBalances(net, owner);
  const have = new Map(rows.map((r) => [r.type, r.total]));
  const out: FamilyBalances = { balances: new Map([[nativeKey(net), have.get(SUI_TYPE) ?? 0n]]), found: [] };
  for (const t of tokensOf(assets)) out.balances.set(keyFor(net, t.address as string), have.get(coinType(t.address as string)) ?? 0n);
  have.forEach((amount, type) => {
    if (type !== SUI_TYPE && amount > 0n) out.found.push({ address: type, amount });
  });
  return out;
}

async function readToken(net: Network, address: string): Promise<Asset> {
  typeTag(address);
  const d = await gql<{ coinMetadata?: { decimals?: number; name?: string; symbol?: string } | null }>(net, 'query($t:String!){coinMetadata(coinType:$t){decimals name symbol}}', { t: address });
  const m = d.coinMetadata;
  if (!m || typeof m.decimals !== 'number') throw new Error('No coin was found with this type on Sui.');
  const symbol = m.symbol || address.split('::').pop() || 'COIN';
  return { net: net.id, address: coinType(address), symbol, name: m.name || symbol, decimals: m.decimals, custom: true };
}

export const family: FamilyModule = { balances, plan, send, status, readToken };

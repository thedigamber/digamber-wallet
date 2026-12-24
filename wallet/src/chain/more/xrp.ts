import { SvcError, svc } from '../../net/svc';
import type { Asset } from '../assets';
import { mustNetwork, type Network } from '../networks';
import { SendError, type RemoteTx, type SendPlan, type TxSight } from '../types';
import { big, keyFor, mustHave, nativeKey, paid, planOf, refused, tokensOf } from './common';
import type { FamilyBalances, FamilyModule, PlanOpts } from './types';
import { xrpSign, type XrpAmount, type XrpTx } from './xrp-tx';

interface AccountInfo {
  exists: boolean;
  balance: bigint;
  sequence: number;
  owners: number;
  needsTag: boolean;
  noXrp: boolean;
}

export interface XrpNow {
  ledger: number;
  fee: bigint;
  base: bigint;
  step: bigint;
}

export interface XrpData {
  tx: Omit<XrpTx, 'sequence' | 'lastLedger'>;
}

const MAX_FEE = 100_000n;
const TOKEN = /^([A-Za-z0-9]{3}|[0-9A-Fa-f]{40})\.(r[1-9A-HJ-NP-Za-km-z]{24,34})$/;

export function xrpCode(currency: string): string {
  return currency.length === 40 ? currency.toUpperCase() : currency;
}

export async function xrpCall<T>(net: Network, method: string, params: Record<string, unknown>): Promise<T & { status?: string; error?: string }> {
  const r = await svc<{ result?: T & { status?: string; error?: string } }>(net.id, '/', { json: { method, params: [params] } });
  if (!r?.result) throw new SvcError('The network did not answer.', 0);
  return r.result;
}

export function xrpToken(address: string): { currency: string; issuer: string } | null {
  const m = TOKEN.exec(address);
  return m ? { currency: m[1], issuer: m[2] } : null;
}

export async function xrpAccount(net: Network, address: string): Promise<AccountInfo> {
  const r = await xrpCall<{ account_data?: { Balance?: string; Sequence?: number; OwnerCount?: number; Flags?: number } }>(net, 'account_info', { account: address, ledger_index: 'current' });
  if (r.error === 'actNotFound') return { exists: false, balance: 0n, sequence: 0, owners: 0, needsTag: false, noXrp: false };
  const a = r.account_data;
  if (!a) throw new SvcError('The network did not answer.', 0);
  const flags = Number(a.Flags ?? 0);
  return { exists: true, balance: big(a.Balance), sequence: Number(a.Sequence), owners: Number(a.OwnerCount ?? 0), needsTag: Boolean(flags & 0x00020000), noXrp: Boolean(flags & 0x00080000) };
}

export async function xrpNow(net: Network): Promise<XrpNow> {
  const r = await xrpCall<{ state?: { validated_ledger?: { seq?: number; base_fee?: number; reserve_base?: number; reserve_inc?: number }; load_factor?: number; load_base?: number } }>(net, 'server_state', {});
  const v = r.state?.validated_ledger;
  if (!v?.seq) throw new SvcError('The network did not answer.', 0);
  const load = Math.max(1, Number(r.state?.load_factor ?? 256) / Math.max(1, Number(r.state?.load_base ?? 256)));
  const fee = BigInt(Math.ceil(Number(v.base_fee ?? 10) * Math.min(load, 1000) * 1.2));
  return { ledger: v.seq, fee: fee > MAX_FEE ? MAX_FEE : fee < 12n ? 12n : fee, base: BigInt(v.reserve_base ?? 1_000_000), step: BigInt(v.reserve_inc ?? 200_000) };
}

export function xrpReserve(now: XrpNow, owners: number): bigint {
  return now.base + now.step * BigInt(owners);
}

interface Line {
  account: string;
  currency: string;
  balance: string;
  limit: string;
}

export async function xrpLines(net: Network, address: string, peer?: string): Promise<Line[]> {
  const r = await xrpCall<{ lines?: Line[] }>(net, 'account_lines', { account: address, limit: 400, ledger_index: 'current', ...(peer ? { peer } : {}) });
  return Array.isArray(r.lines) ? r.lines : [];
}

export const XRP_TOKEN_DECIMALS = 15;

export function xrpUnits(value: string): bigint {
  const m = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(String(value));
  if (!m || m[1]) return 0n;
  const exp = Number(m[4] ?? 0) + XRP_TOKEN_DECIMALS - (m[3]?.length ?? 0);
  const digits = BigInt(m[2] + (m[3] ?? ''));
  return exp >= 0 ? digits * 10n ** BigInt(exp) : digits / 10n ** BigInt(-exp);
}

export function xrpText(units: bigint): string {
  const s = units.toString().padStart(XRP_TOKEN_DECIMALS + 1, '0');
  const whole = s.slice(0, -XRP_TOKEN_DECIMALS);
  const part = s.slice(-XRP_TOKEN_DECIMALS).replace(/0+$/, '');
  return part ? `${whole}.${part}` : whole;
}

async function balances(net: Network, owner: string, assets: Asset[]): Promise<FamilyBalances> {
  const tokens = tokensOf(assets);
  const [acc, lines] = await Promise.all([xrpAccount(net, owner), xrpLines(net, owner).catch(() => null)]);
  const out: FamilyBalances = { balances: new Map([[nativeKey(net), acc.balance]]), found: [] };
  const have = new Map((lines ?? []).map((l) => [`${xrpCode(l.currency)}.${l.account}`, xrpUnits(l.balance)]));
  for (const t of tokens) {
    const id = xrpToken(t.address as string);
    if (id) out.balances.set(keyFor(net, t.address as string), have.get(`${xrpCode(id.currency)}.${id.issuer}`) ?? 0n);
  }
  have.forEach((amount, address) => {
    if (amount > 0n) out.found.push({ address, amount, decimals: XRP_TOKEN_DECIMALS });
  });
  return out;
}

function tagOf(memo: string | null | undefined): number | null {
  if (!memo) return null;
  const t = memo.trim();
  if (!/^\d{1,10}$/.test(t) || Number(t) > 0xffffffff) throw new SendError('FAILED', 'A destination tag is a number of up to ten digits.');
  return Number(t);
}

async function plan(o: PlanOpts): Promise<SendPlan> {
  const [me, them, now] = await Promise.all([xrpAccount(o.net, o.from), xrpAccount(o.net, o.to), xrpNow(o.net)]);
  if (!me.exists) throw new SendError('TOO_MUCH', `You have no ${o.net.symbol} to send yet.`);
  const tag = tagOf(o.memo);
  if (them.needsTag && tag === null) throw new SendError('FAILED', 'This address needs a destination tag. Add the tag that you were given.');
  const keep = xrpReserve(now, me.owners);
  const fee = paid(now.fee);
  if (!o.asset.address) {
    const amount = mustHave(o, me.balance, now.fee, keep);
    if (amount + now.fee + keep > me.balance) throw new SendError('TOO_MUCH', `The XRP Ledger keeps ${Number(keep) / 1e6} XRP in every wallet, so you can send up to ${Math.max(0, Number(me.balance - keep - now.fee) / 1e6)} XRP.`);
    if (!them.exists && amount < now.base) throw new SendError('TOO_SMALL', `This address is new. The first payment to it must be at least ${Number(now.base) / 1e6} XRP.`);
    return planOf(o, fee, me.balance, { tx: { type: 'Payment', account: o.from, destination: o.to, tag, amount, fee: now.fee, ...(o.note ? { memo: o.note } : {}) } } satisfies XrpData, null, amount);
  }
  const id = xrpToken(o.asset.address);
  if (!id) throw new SendError('FAILED', 'This token cannot be sent.');
  const [mine, theirs] = await Promise.all([xrpLines(o.net, o.from, id.issuer), o.to === id.issuer ? Promise.resolve(null) : xrpLines(o.net, o.to, id.issuer)]);
  const cur = xrpCode(id.currency);
  const have = mine.find((l) => xrpCode(l.currency) === cur);
  if (!have || xrpUnits(have.balance) < o.amount) throw new SendError('TOO_MUCH', `You have less ${o.asset.symbol} than this amount.`);
  if (theirs && !theirs.some((l) => xrpCode(l.currency) === cur && Number(l.limit) > 0)) throw new SendError('FAILED', `This address has not turned on ${o.asset.symbol}. It cannot receive it.`);
  const amount: XrpAmount = { ...id, value: xrpText(o.amount) };
  return planOf(o, fee, me.balance, { tx: { type: 'Payment', account: o.from, destination: o.to, tag, amount, sendMax: amount, fee: now.fee, ...(o.note ? { memo: o.note } : {}) } } satisfies XrpData);
}

export function xrpAmountOf(address: string | null, units: bigint): XrpAmount {
  const id = address ? xrpToken(address) : null;
  if (address && !id) throw new SendError('FAILED', 'This token cannot be sent.');
  return id ? { ...id, value: xrpText(units) } : units;
}

export async function xrpDeliver(net: Network, secret: Uint8Array, tx: XrpData['tx']): Promise<string> {
  const [me, now] = await Promise.all([xrpAccount(net, tx.account), xrpNow(net)]);
  const signed = xrpSign({ ...tx, sequence: me.sequence, lastLedger: now.ledger + 40 }, secret);
  const r = await xrpCall<{ engine_result?: string; engine_result_message?: string; accepted?: boolean }>(net, 'submit', { tx_blob: signed.blob }).catch(() => null);
  const code = String(r?.engine_result ?? '');
  if (!code || /^(tes|ter|tec)/.test(code) || code === 'tefALREADY') return signed.hash;
  throw refused(r);
}

async function send(secret: Uint8Array, p: SendPlan): Promise<string> {
  return xrpDeliver(mustNetwork(p.asset.net), secret, (p.data as XrpData).tx);
}

async function status(net: Network, hash: string): Promise<TxSight> {
  const r = await xrpCall<{ validated?: boolean; meta?: { TransactionResult?: string } }>(net, 'tx', { transaction: hash, binary: false });
  if (r.error) return 'missing';
  if (!r.validated) return 'pending';
  return r.meta?.TransactionResult === 'tesSUCCESS' ? 'done' : 'failed';
}

type Amt = string | { currency: string; issuer: string; value: string } | undefined;

async function history(net: Network, owner: string): Promise<RemoteTx[]> {
  const r = await xrpCall<{ transactions?: Array<{ tx?: Record<string, unknown>; tx_json?: Record<string, unknown>; hash?: string; meta?: { TransactionResult?: string; delivered_amount?: Amt }; validated?: boolean }> }>(net, 'account_tx', { account: owner, limit: 30, binary: false });
  const out: RemoteTx[] = [];
  for (const row of r.transactions ?? []) {
    const t = row.tx ?? row.tx_json;
    if (!t || t.TransactionType !== 'Payment') continue;
    const ok = row.meta?.TransactionResult === 'tesSUCCESS';
    const amt = (row.meta?.delivered_amount && row.meta.delivered_amount !== 'unavailable' ? row.meta.delivered_amount : (t.Amount ?? t.DeliverMax)) as Amt;
    if (!amt) continue;
    const token = typeof amt === 'string' ? null : `${xrpCode(amt.currency)}.${amt.issuer}`;
    const sent = t.Account === owner;
    out.push({
      hash: String(t.hash ?? row.hash ?? ''),
      at: (Number(t.date ?? 0) + 946684800) * 1000,
      asset: token ? keyFor(net, token) : nativeKey(net),
      symbol: token ? '' : net.symbol,
      decimals: token ? XRP_TOKEN_DECIMALS : net.decimals,
      amount: typeof amt === 'string' ? big(amt).toString() : xrpUnits(amt.value).toString(),
      out: sent,
      counterparty: String(sent ? t.Destination : t.Account),
      status: ok ? 'done' : 'failed',
    });
  }
  return out;
}

export function currencyLabel(code: string): string {
  if (code.length !== 40) return code;
  const b = code.match(/../g) ?? [];
  return b
    .map((x) => parseInt(x, 16))
    .filter((c) => c >= 0x21 && c < 0x7f)
    .map((c) => String.fromCharCode(c))
    .join('');
}

async function readToken(net: Network, address: string): Promise<Asset> {
  const id = xrpToken(address);
  if (!id) throw new Error('Write the token as CODE.issuer, for example RLUSD and its issuer address.');
  const issuer = await xrpAccount(net, id.issuer);
  if (!issuer.exists) throw new Error('No issuer was found at this address.');
  const symbol = currencyLabel(id.currency);
  return { net: net.id, address: `${xrpCode(id.currency)}.${id.issuer}`, symbol, name: symbol, decimals: XRP_TOKEN_DECIMALS, custom: true };
}

export const family: FamilyModule = { balances, plan, send, status, history, readToken };

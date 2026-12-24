import { getBytes, hexlify } from 'ethers';
import { b58check } from '../../core/keys';
import { UpstreamError, TtlCache, firstOk, getJson, mapLimit } from '../out';
import { failure, json } from '../api';
import { symbolOf } from './symbols';

const ADDRESS = /^T[1-9A-HJ-NP-Za-km-z]{33}$/;
const TXID = /^[0-9a-f]{64}$/i;
const MAX_TOKENS = 40;
const TRX_DUST = 100000n;
const NODES = ['https://tron-rpc.publicnode.com', 'https://api.trongrid.io'];
const GRID = 'https://api.trongrid.io';
const NO_ANSWER = 'The TRON network did not answer. Try again in a moment.';
const cache = new TtlCache<unknown>(2000);

type Obj = Record<string, unknown>;

function obj(v: unknown): Obj {
  return v && typeof v === 'object' ? (v as Obj) : {};
}

function list(v: unknown): Obj[] {
  return Array.isArray(v) ? (v as Obj[]) : [];
}

function toHex(address: unknown): string | null {
  const a = String(address || '');
  if (!ADDRESS.test(a)) return null;
  try {
    const raw = b58check.decode(a);
    if (raw.length !== 21 || raw[0] !== 0x41) return null;
    return hexlify(raw).slice(2);
  } catch {
    return null;
  }
}

function fromHex(hex: unknown): string | null {
  const clean = String(hex || '')
    .toLowerCase()
    .replace(/^0x/, '');
  let body: string;
  if (/^41[0-9a-f]{40}$/.test(clean)) body = clean;
  else if (/^[0-9a-f]{40}$/.test(clean)) body = `41${clean}`;
  else return null;
  return b58check.encode(getBytes(`0x${body}`));
}

function word(hex41: string): string {
  return hex41.slice(2).padStart(64, '0');
}

function post(path: string, body: unknown): Promise<Obj> {
  return firstOk(NODES, (base) => getJson<Obj>(`${base}${path}`, { json: body, timeout: 12000 }));
}

async function chainParams() {
  return cache.wrap('params', 600000, async () => {
    const j = await post('/wallet/getchainparameters', {});
    const map: Record<string, number> = {};
    for (const p of list(j.chainParameter)) if (p.key) map[String(p.key)] = Number(p.value || 0);
    return {
      txFee: map.getTransactionFee || 1000,
      energyFee: map.getEnergyFee || 100,
      createAccountFee: map.getCreateAccountFee || 100000,
      newAccountFee: map.getCreateNewAccountFeeInSystemContract || 1000000,
    };
  }) as Promise<{ txFee: number; energyFee: number; createAccountFee: number; newAccountFee: number }>;
}

async function account(address: string) {
  const j = await post('/wallet/getaccount', { address, visible: true });
  return { exists: Object.keys(j).length > 0, balance: BigInt(Math.trunc(Number(j.balance || 0))) };
}

async function resources(address: string) {
  const j = await post('/wallet/getaccountresource', { address, visible: true });
  const n = (k: string) => Math.max(0, Number(j[k] || 0));
  return { freeBandwidth: Math.max(0, n('freeNetLimit') - n('freeNetUsed')) + Math.max(0, n('NetLimit') - n('NetUsed')), energy: Math.max(0, n('EnergyLimit') - n('EnergyUsed')) };
}

async function constant(owner: string, contract: string, selector: string, parameter = '') {
  const j = await post('/wallet/triggerconstantcontract', { owner_address: owner, contract_address: contract, function_selector: selector, parameter, visible: true });
  const ret = list(obj(j.transaction).ret)[0] || null;
  const ok = obj(j.result).result === true && !(ret && ret.ret === 'FAILED');
  const outHex = Array.isArray(j.constant_result) ? String(j.constant_result[0] || '') : '';
  return { ok, out: outHex, energy: Number(j.energy_used || 0) + Number(j.energy_penalty || 0) };
}

async function tokenBalance(owner: string, contract: string): Promise<bigint> {
  const hex = toHex(owner);
  if (!hex) throw new UpstreamError('bad address');
  const r = await constant(owner, contract, 'balanceOf(address)', word(hex));
  if (!r.ok || !/^[0-9a-f]{64}$/i.test(r.out)) throw new UpstreamError('bad balance');
  return BigInt(`0x${r.out}`);
}

function utf8Of(hex: string): string {
  try {
    return new TextDecoder().decode(getBytes(`0x${hex}`));
  } catch {
    return '';
  }
}

function abiString(hex: string): string {
  if (!/^[0-9a-f]*$/i.test(hex) || hex.length < 64) return '';
  if (hex.length >= 128) {
    const offset = Number(BigInt(`0x${hex.slice(0, 64)}`)) * 2;
    if (offset + 64 <= hex.length) {
      const len = Number(BigInt(`0x${hex.slice(offset, offset + 64)}`));
      if (len > 0 && len <= 256 && offset + 64 + len * 2 <= hex.length) return utf8Of(hex.slice(offset + 64, offset + 64 + len * 2));
    }
  }
  return utf8Of(hex.slice(0, 64)).replace(/\u0000+$/g, '');
}

function cleanText(s: unknown, max: number): string {
  return String(s || '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, max);
}

async function trc20Map(address: string): Promise<Record<string, string> | null> {
  try {
    const j = await getJson<Obj>(`${GRID}/v1/accounts/${address}`, { timeout: 8000 });
    const row = list(j.data)[0];
    if (!row) return {};
    const outMap: Record<string, string> = {};
    for (const item of list(row.trc20)) {
      for (const [contract, value] of Object.entries(item)) {
        if (ADDRESS.test(contract) && /^\d+$/.test(String(value))) outMap[contract] = String(value);
      }
    }
    return outMap;
  } catch {
    return null;
  }
}

function decodeMessage(m: unknown): string {
  const s = String(m || '');
  if (/^[0-9a-f]+$/i.test(s) && s.length % 2 === 0) return utf8Of(s);
  return s;
}

async function history(address: string) {
  const [tokens, plain] = await Promise.all([
    getJson<Obj>(`${GRID}/v1/accounts/${address}/transactions/trc20?limit=30&only_confirmed=false`, { timeout: 10000 }).catch(() => ({ data: [] }) as Obj),
    getJson<Obj>(`${GRID}/v1/accounts/${address}/transactions?limit=30&only_confirmed=false`, { timeout: 10000 }).catch(() => ({ data: [] }) as Obj),
  ]);
  const items = [];
  for (const t of list(tokens.data)) {
    const info = obj(t.token_info);
    if (!TXID.test(String(t.transaction_id || '')) || t.type !== 'Transfer' || !t.token_info) continue;
    const contract = String(info.address || '');
    if (!ADDRESS.test(contract) || !/^\d+$/.test(String(t.value || ''))) continue;
    const value = BigInt(String(t.value));
    const decimals = Number(info.decimals) || 0;
    const sending = t.from === address;
    if (!sending && t.to !== address) continue;
    if (value === 0n) continue;
    if (!sending && decimals >= 2 && value < 10n ** BigInt(decimals - 2)) continue;
    items.push({
      hash: String(t.transaction_id).toLowerCase(),
      at: Number(t.block_timestamp) || Date.now(),
      asset: `tron:${contract}`,
      symbol: (await symbolOf('tron', contract)) || cleanText(info.symbol, 16) || 'Token',
      decimals,
      amount: value.toString(),
      out: sending,
      counterparty: String(sending ? t.to : t.from),
      status: 'done',
      fee: null,
    });
  }
  for (const t of list(plain.data)) {
    const raw = obj(t.raw_data);
    const c = list(raw.contract)[0];
    if (!c || c.type !== 'TransferContract' || !TXID.test(String(t.txID || ''))) continue;
    const v = obj(obj(c.parameter).value);
    const from = fromHex(v.owner_address);
    const to = fromHex(v.to_address);
    const amount = BigInt(Math.trunc(Number(v.amount || 0)));
    const sending = from === address;
    if (!sending && to !== address) continue;
    if (amount <= 0n || (!sending && amount < TRX_DUST)) continue;
    const ret = list(t.ret)[0] || null;
    items.push({
      hash: String(t.txID).toLowerCase(),
      at: Number(t.block_timestamp || raw.timestamp) || Date.now(),
      asset: 'tron:native',
      symbol: 'TRX',
      decimals: 6,
      amount: amount.toString(),
      out: sending,
      counterparty: sending ? to : from,
      status: ret && ret.contractRet && ret.contractRet !== 'SUCCESS' ? 'failed' : 'done',
      fee: sending && ret && ret.fee ? String(ret.fee) : null,
    });
  }
  return items;
}

async function accountRoute(body: Obj): Promise<Response> {
  const address = String(body.address || '');
  if (!toHex(address)) return failure(400, 'Invalid address', 'VALIDATION_ERROR');
  const tokens = Array.isArray(body.tokens) ? [...new Set((body.tokens as unknown[]).map(String))].filter((c) => toHex(c)).slice(0, MAX_TOKENS) : [];
  const key = `acc:${address}:${tokens.slice().sort().join(',')}`;
  const result = await cache.wrap(key, 15000, async () => {
    const [acc, res2, trc20] = await Promise.all([account(address), resources(address).catch(() => ({ freeBandwidth: 0, energy: 0 })), trc20Map(address)]);
    const values = await mapLimit(tokens, 6, (c) => tokenBalance(address, c).then((v) => v.toString(), () => (trc20 && trc20[c] ? trc20[c] : null)));
    const map: Record<string, string> = {};
    tokens.forEach((c, i) => {
      const v = values[i];
      if (v !== null) map[c] = v;
    });
    return { account: { trx: acc.balance.toString(), trc20, exists: acc.exists, freeBandwidth: res2.freeBandwidth, energy: res2.energy }, tokens: map };
  });
  return json(result);
}

async function tokenRoute(body: Obj): Promise<Response> {
  const contract = String(body.contract || '');
  if (!toHex(contract)) return failure(400, 'Invalid contract', 'VALIDATION_ERROR');
  try {
    const info = (await cache.wrap(`tok:${contract}`, 3600000, async () => {
      const [name, symbol, decimals] = await Promise.all([constant(contract, contract, 'name()'), constant(contract, contract, 'symbol()'), constant(contract, contract, 'decimals()')]);
      if (!decimals.ok || !/^[0-9a-f]{64}$/i.test(decimals.out)) throw new UpstreamError('not a token');
      return { symbol: cleanText(abiString(symbol.out), 16), name: cleanText(abiString(name.out), 64), decimals: Number(BigInt(`0x${decimals.out}`)) };
    })) as { symbol: string; name: string; decimals: number };
    if (!info.symbol || !Number.isInteger(info.decimals) || info.decimals > 36) return failure(400, 'This contract does not look like a TRC-20 token.', 'NOT_TOKEN');
    return json(info);
  } catch {
    return failure(400, 'This contract does not look like a TRC-20 token.', 'NOT_TOKEN');
  }
}

async function allowanceRoute(body: Obj): Promise<Response> {
  const [owner, contract, spender] = [body.owner, body.contract, body.spender].map((v) => String(v || ''));
  const a = toHex(owner);
  const b = toHex(spender);
  if (!a || !b || !toHex(contract)) return failure(400, 'Invalid request', 'VALIDATION_ERROR');
  const r = await constant(owner, contract, 'allowance(address,address)', word(a) + word(b));
  if (!r.ok || !/^[0-9a-f]{64}$/i.test(r.out)) throw new UpstreamError('bad allowance');
  return json({ amount: BigInt(`0x${r.out}`).toString() });
}

async function estimateRoute(body: Obj): Promise<Response> {
  const from = String(body.from || '');
  const to = String(body.to || '');
  const contract = body.contract ? String(body.contract) : null;
  const amount = String(body.amount || '');
  const toHexed = toHex(to);
  if (!toHex(from) || !toHexed || (contract && !toHex(contract)) || !/^\d{1,40}$/.test(amount)) return failure(400, 'Invalid request', 'VALIDATION_ERROR');
  const [params, acc, res2, dest] = await Promise.all([chainParams(), account(from), resources(from).catch(() => ({ freeBandwidth: 0, energy: 0 })), account(to)]);
  if (!contract) {
    const bytes = 270;
    const activation = dest.exists ? 0 : params.newAccountFee + params.createAccountFee;
    const bandwidthSun = dest.exists && res2.freeBandwidth < bytes ? bytes * params.txFee : 0;
    return json({ trx: acc.balance.toString(), bandwidthSun: String(bandwidthSun), energySun: '0', energy: 0, newAccount: !dest.exists, activationSun: String(activation) });
  }
  const bytes = 345;
  const bandwidthSun = res2.freeBandwidth < bytes ? bytes * params.txFee : 0;
  const receiverBalance = await tokenBalance(to, contract).catch(() => null);
  const newHolder = receiverBalance === 0n;
  const sim = await constant(from, contract, 'transfer(address,uint256)', word(toHexed) + BigInt(amount).toString(16).padStart(64, '0')).catch(() => null);
  let energy = sim && sim.ok && sim.energy > 0 ? sim.energy : newHolder || receiverBalance === null ? 131000 : 65000;
  if (newHolder && energy < 100000) energy = Math.max(energy, 120000);
  const energySun = Math.max(0, energy - res2.energy) * params.energyFee;
  return json({ trx: acc.balance.toString(), bandwidthSun: String(bandwidthSun), energySun: String(energySun), energy, newAccount: newHolder, activationSun: '0' });
}

async function blockRoute(): Promise<Response> {
  const block = await cache.wrap('block', 3000, async () => {
    const j = await post('/wallet/getnowblock', {});
    const raw = obj(obj(j.block_header).raw_data);
    if (!j.block_header || !/^[0-9a-f]{64}$/i.test(String(j.blockID || ''))) throw new UpstreamError('bad block');
    return { number: Number(raw.number), hash: String(j.blockID).toLowerCase(), timestamp: Number(raw.timestamp) };
  });
  return json(block);
}

async function broadcastRoute(body: Obj): Promise<Response> {
  const hex = String(body.hex || '').trim();
  if (!/^[0-9a-f]+$/i.test(hex) || hex.length % 2 || hex.length > 20000) return failure(400, 'Invalid transaction', 'VALIDATION_ERROR');
  const j = await post('/wallet/broadcasthex', { transaction: hex });
  return json({
    result: j.result === true,
    txid: TXID.test(String(j.txid || '')) ? String(j.txid).toLowerCase() : undefined,
    code: j.code ? String(j.code).slice(0, 64) : undefined,
    message: j.message ? cleanText(decodeMessage(j.message), 300) : undefined,
  });
}

async function statusRoute(txidRaw: string): Promise<Response> {
  const txid = txidRaw.toLowerCase();
  if (!TXID.test(txid)) return failure(400, 'Invalid transaction', 'VALIDATION_ERROR');
  const status = await cache.wrap(`st:${txid}`, 8000, async () => {
    const info = await post('/wallet/gettransactioninfobyid', { value: txid });
    if (!Object.keys(info).length || !info.blockNumber) return 'pending';
    if (info.result === 'FAILED') return 'failed';
    const receipt = obj(info.receipt);
    if (receipt.result && receipt.result !== 'SUCCESS') return 'failed';
    return 'done';
  });
  return json({ status });
}

async function historyRoute(address: string): Promise<Response> {
  if (!toHex(address)) return failure(400, 'Invalid address', 'VALIDATION_ERROR');
  return json({ txs: await cache.wrap(`h:${address}`, 30000, () => history(address)) });
}

export async function tronRoute(method: string, rest: string[], body: unknown): Promise<Response | null> {
  const b = obj(body);
  const [op, arg = ''] = rest;
  try {
    if (method === 'POST' && op === 'account' && rest.length === 1) return await accountRoute(b);
    if (method === 'POST' && op === 'token' && rest.length === 1) return await tokenRoute(b);
    if (method === 'POST' && op === 'estimate' && rest.length === 1) return await estimateRoute(b);
    if (method === 'POST' && op === 'allowance' && rest.length === 1) return await allowanceRoute(b);
    if (method === 'GET' && op === 'block' && rest.length === 1) return await blockRoute();
    if (method === 'POST' && op === 'broadcast' && rest.length === 1) return await broadcastRoute(b);
    if (method === 'GET' && op === 'status' && rest.length === 2) return await statusRoute(arg);
    if (method === 'GET' && op === 'history' && rest.length === 2) return await historyRoute(arg);
  } catch {
    return failure(502, NO_ANSWER);
  }
  return null;
}

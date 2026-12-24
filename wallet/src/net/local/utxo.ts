import { UpstreamError, TtlCache, firstOk, getJson, getText, out } from '../out';
import { failure, json } from '../api';

const B58 = '[1-9A-HJ-NP-Za-km-z]';

interface Coin {
  symbol: string;
  address: RegExp;
  esplora: string[];
  blockbook: string[];
  blockcypher: string;
  minRate: number;
  maxRate: { slow: number; normal: number; fast: number };
  dust: bigint;
}

const COINS: Record<string, Coin> = {
  btc: {
    symbol: 'BTC',
    address: new RegExp(`^(bc1[02-9ac-hj-np-z]{8,87}|[13]${B58}{25,34})$`),
    esplora: ['https://mempool.space/api', 'https://blockstream.info/api'],
    blockbook: [],
    blockcypher: 'btc/main',
    minRate: 1,
    maxRate: { slow: 2000, normal: 2000, fast: 2000 },
    dust: 546n,
  },
  ltc: {
    symbol: 'LTC',
    address: new RegExp(`^(ltc1[02-9ac-hj-np-z]{8,87}|[LM3]${B58}{25,34})$`),
    esplora: ['https://litecoinspace.org/api'],
    blockbook: [],
    blockcypher: 'ltc/main',
    minRate: 1,
    maxRate: { slow: 2000, normal: 2000, fast: 2000 },
    dust: 5460n,
  },
  doge: {
    symbol: 'DOGE',
    address: new RegExp(`^[DA9]${B58}{25,34}$`),
    esplora: [],
    blockbook: ['https://doge1.trezor.io', 'https://doge2.trezor.io'],
    blockcypher: 'doge/main',
    minRate: 1000,
    maxRate: { slow: 1000, normal: 2000, fast: 5000 },
    dust: 1000000n,
  },
};

const TXID = /^[0-9a-f]{64}$/i;
const MAX_UTXOS = 500;
const MAX_TX_HEX = 400000;
const NO_ANSWER = 'The network did not answer. Try again in a moment.';
const cache = new TtlCache<unknown>(2000);

interface Utxo {
  txid: string;
  vout: number;
  value: string;
  confirmed: boolean;
}
interface Fees {
  fast: number;
  normal: number;
  slow: number;
}
interface Leg {
  address: string | null;
  value: bigint;
}
interface Tx {
  txid: string;
  confirmed: boolean;
  time: number | null;
  fee: bigint | null;
  ins: Leg[];
  outs: Leg[];
}
interface Source {
  account(base: string, addr: string): Promise<{ confirmed: string; unconfirmed: string }>;
  utxos(base: string, addr: string): Promise<Utxo[]>;
  fees(base: string): Promise<Fees>;
  hex(base: string, txid: string): Promise<string>;
  broadcast(base: string, hex: string): Promise<string>;
  status(base: string, txid: string): Promise<'done' | 'pending' | 'missing'>;
  history(base: string, addr: string): Promise<Tx[]>;
}

type Obj = Record<string, unknown>;

function sats(value: unknown): bigint {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new UpstreamError('bad amount');
    return BigInt(Math.trunc(value));
  }
  const s = String(value === undefined || value === null ? '' : value).trim();
  if (!/^-?\d+$/.test(s)) throw new UpstreamError('bad amount');
  return BigInt(s);
}

function obj(v: unknown): Obj {
  return v && typeof v === 'object' ? (v as Obj) : {};
}

function list(v: unknown): Obj[] {
  return Array.isArray(v) ? (v as Obj[]) : [];
}

function first(v: unknown): string | null {
  return Array.isArray(v) && v.length ? String(v[0]) : null;
}

const esplora: Source = {
  async account(base, addr) {
    const j = obj(await getJson(`${base}/address/${addr}`));
    const c = obj(j.chain_stats);
    const m = obj(j.mempool_stats);
    return { confirmed: (sats(c.funded_txo_sum) - sats(c.spent_txo_sum)).toString(), unconfirmed: (sats(m.funded_txo_sum) - sats(m.spent_txo_sum)).toString() };
  },
  async utxos(base, addr) {
    const j = await getJson(`${base}/address/${addr}/utxo`);
    if (!Array.isArray(j)) throw new UpstreamError('bad utxos');
    return list(j).map((u) => ({ txid: String(u.txid), vout: Number(u.vout), value: sats(u.value).toString(), confirmed: Boolean(obj(u.status).confirmed) }));
  },
  async fees(base) {
    try {
      const j = obj(await getJson(`${base}/v1/fees/recommended`));
      return { fast: Number(j.fastestFee), normal: Number(j.halfHourFee), slow: Number(j.hourFee || j.economyFee) };
    } catch {
      const j = obj(await getJson(`${base}/fee-estimates`));
      return { fast: Number(j['1'] || j['2']), normal: Number(j['3'] || j['6']), slow: Number(j['6'] || j['12'] || j['144']) };
    }
  },
  async hex(base, txid) {
    const t = (await getText(`${base}/tx/${txid}/hex`)).trim();
    if (!/^[0-9a-f]+$/i.test(t)) throw new UpstreamError('bad hex');
    return t;
  },
  async broadcast(base, hex) {
    const r = await out(`${base}/tx`, { text: hex, accept: 'text/plain, */*' });
    const text = r.text.trim();
    if (!r.ok) throw new UpstreamError('rejected', r.status, text.slice(0, 400), r.status === 400);
    if (!TXID.test(text)) throw new UpstreamError('bad txid');
    return text.toLowerCase();
  },
  async status(base, txid) {
    const r = await out(`${base}/tx/${txid}/status`);
    if (r.status === 404) return 'missing';
    if (!r.ok) throw new UpstreamError(`upstream ${r.status}`, r.status);
    return obj(JSON.parse(r.text)).confirmed ? 'done' : 'pending';
  },
  async history(base, addr) {
    const j = await getJson(`${base}/address/${addr}/txs`);
    if (!Array.isArray(j)) throw new UpstreamError('bad txs');
    return list(j)
      .slice(0, 30)
      .map((t) => {
        const st = obj(t.status);
        return {
          txid: String(t.txid),
          confirmed: Boolean(st.confirmed),
          time: st.block_time ? Number(st.block_time) * 1000 : null,
          fee: t.fee === undefined ? null : sats(t.fee),
          ins: list(t.vin).map((v) => {
            const p = v.prevout ? obj(v.prevout) : null;
            return { address: p ? (p.scriptpubkey_address as string) || null : null, value: p ? sats(p.value) : 0n };
          }),
          outs: list(t.vout).map((v) => ({ address: (v.scriptpubkey_address as string) || null, value: sats(v.value) })),
        };
      });
  },
};

const blockbook: Source = {
  async account(base, addr) {
    const j = obj(await getJson(`${base}/api/v2/address/${addr}?details=basic`));
    return { confirmed: sats(j.balance).toString(), unconfirmed: sats(j.unconfirmedBalance || '0').toString() };
  },
  async utxos(base, addr) {
    const j = await getJson(`${base}/api/v2/utxo/${addr}`);
    if (!Array.isArray(j)) throw new UpstreamError('bad utxos');
    return list(j).map((u) => ({ txid: String(u.txid), vout: Number(u.vout), value: sats(u.value).toString(), confirmed: Number(u.confirmations) > 0 }));
  },
  async fees(base) {
    const rate = async (blocks: number) => {
      const j = obj(await getJson(`${base}/api/v2/estimatefee/${blocks}`));
      const perKb = Number(j.result);
      if (!Number.isFinite(perKb) || perKb <= 0) return 0;
      return (perKb * 1e8) / 1000;
    };
    const [fast, normal, slow] = await Promise.all([rate(2), rate(6), rate(12)]);
    return { fast, normal, slow };
  },
  async hex(base, txid) {
    const j = obj(await getJson(`${base}/api/v2/tx/${txid}`));
    if (typeof j.hex !== 'string' || !/^[0-9a-f]+$/i.test(j.hex)) throw new UpstreamError('bad hex');
    return j.hex;
  },
  async broadcast(base, hex) {
    const r = await out(`${base}/api/v2/sendtx/`, { text: hex });
    let j: Obj | null = null;
    try {
      j = obj(JSON.parse(r.text));
    } catch {
      j = null;
    }
    if (j && typeof j.result === 'string' && TXID.test(j.result)) return j.result.toLowerCase();
    const e = j && j.error ? j.error : null;
    const message = e ? String(typeof e === 'object' ? obj(e).message || '' : e) : r.text;
    throw new UpstreamError('rejected', r.status, message.slice(0, 400), r.status === 400 || Boolean(e));
  },
  async status(base, txid) {
    const r = await out(`${base}/api/v2/tx/${txid}`);
    if (r.status === 400 || r.status === 404) return 'missing';
    if (!r.ok) throw new UpstreamError(`upstream ${r.status}`, r.status);
    return Number(obj(JSON.parse(r.text)).confirmations) > 0 ? 'done' : 'pending';
  },
  async history(base, addr) {
    const j = obj(await getJson(`${base}/api/v2/address/${addr}?details=txs&pageSize=25`));
    return list(j.transactions)
      .slice(0, 30)
      .map((t) => ({
        txid: String(t.txid),
        confirmed: Number(t.confirmations) > 0,
        time: t.blockTime ? Number(t.blockTime) * 1000 : null,
        fee: t.fees === undefined ? null : sats(t.fees),
        ins: list(t.vin).map((v) => ({ address: first(v.addresses), value: v.value === undefined ? 0n : sats(v.value) })),
        outs: list(t.vout).map((v) => ({ address: first(v.addresses), value: v.value === undefined ? 0n : sats(v.value) })),
      }));
  },
};

const blockcypher: Source = {
  async account(base, addr) {
    const j = obj(await getJson(`${base}/addrs/${addr}/balance`));
    return { confirmed: sats(j.balance).toString(), unconfirmed: sats(j.unconfirmed_balance || 0).toString() };
  },
  async utxos(base, addr) {
    const j = obj(await getJson(`${base}/addrs/${addr}?unspentOnly=true&includeScript=false&limit=${MAX_UTXOS}`));
    const done = list(j.txrefs).map((u) => ({ txid: String(u.tx_hash), vout: Number(u.tx_output_n), value: sats(u.value).toString(), confirmed: true }));
    const wait = list(j.unconfirmed_txrefs)
      .filter((u) => Number(u.tx_output_n) >= 0)
      .map((u) => ({ txid: String(u.tx_hash), vout: Number(u.tx_output_n), value: sats(u.value).toString(), confirmed: false }));
    return [...done, ...wait];
  },
  async fees(base) {
    const j = obj(await getJson(base));
    return { fast: Number(j.high_fee_per_kb) / 1000, normal: Number(j.medium_fee_per_kb) / 1000, slow: Number(j.low_fee_per_kb) / 1000 };
  },
  async hex(base, txid) {
    const j = obj(await getJson(`${base}/txs/${txid}?includeHex=true&limit=1`));
    if (typeof j.hex !== 'string' || !/^[0-9a-f]+$/i.test(j.hex)) throw new UpstreamError('bad hex');
    return j.hex;
  },
  async broadcast(base, hex) {
    const r = await out(`${base}/txs/push`, { json: { tx: hex } });
    let j: Obj | null = null;
    try {
      j = obj(JSON.parse(r.text));
    } catch {
      j = null;
    }
    const hash = j ? obj(j.tx).hash : undefined;
    if (r.ok && typeof hash === 'string' && TXID.test(hash)) return hash.toLowerCase();
    throw new UpstreamError('rejected', r.status, String((j && j.error) || r.text).slice(0, 400), r.status === 400);
  },
  async status(base, txid) {
    const r = await out(`${base}/txs/${txid}?limit=1`);
    if (r.status === 404) return 'missing';
    if (!r.ok) throw new UpstreamError(`upstream ${r.status}`, r.status);
    return Number(obj(JSON.parse(r.text)).confirmations) > 0 ? 'done' : 'pending';
  },
  async history(base, addr) {
    const j = obj(await getJson(`${base}/addrs/${addr}/full?limit=25&txlimit=60`));
    return list(j.txs)
      .slice(0, 30)
      .map((t) => ({
        txid: String(t.hash),
        confirmed: Number(t.confirmations) > 0,
        time: Date.parse(String(t.confirmed || t.received || '')) || null,
        fee: t.fees === undefined ? null : sats(t.fees),
        ins: list(t.inputs).map((v) => ({ address: first(v.addresses), value: v.output_value === undefined ? 0n : sats(v.output_value) })),
        outs: list(t.outputs).map((v) => ({ address: first(v.addresses), value: v.value === undefined ? 0n : sats(v.value) })),
      }));
  },
};

function sources(coin: string): Array<{ kind: Source; base: string }> {
  const c = COINS[coin];
  return [
    ...c.esplora.map((base) => ({ kind: esplora, base })),
    ...c.blockbook.map((base) => ({ kind: blockbook, base })),
    { kind: blockcypher, base: `https://api.blockcypher.com/v1/${c.blockcypher}` },
  ];
}

function run<K extends keyof Source>(coin: string, op: K, ...args: string[]): Promise<Awaited<ReturnType<Source[K]>>> {
  return firstOk(sources(coin), (src) => (src.kind[op] as (...a: string[]) => Promise<Awaited<ReturnType<Source[K]>>>)(src.base, ...args));
}

function toRemote(coin: string, addr: string, txs: Tx[]) {
  const c = COINS[coin];
  const outList = [];
  for (const t of txs) {
    if (!TXID.test(t.txid)) continue;
    const inSum = t.ins.reduce((s, v) => (v.address === addr ? s + v.value : s), 0n);
    const outSum = t.outs.reduce((s, v) => (v.address === addr ? s + v.value : s), 0n);
    const sending = inSum > 0n && inSum > outSum;
    const fee = t.fee !== null ? t.fee : 0n;
    const amount = sending ? inSum - outSum - fee : outSum - inSum;
    if (amount <= 0n || (!sending && amount < c.dust)) continue;
    const other = sending ? t.outs.find((v) => v.address && v.address !== addr) : t.ins.find((v) => v.address && v.address !== addr);
    outList.push({
      hash: t.txid.toLowerCase(),
      at: t.time || Date.now(),
      asset: `${coin}:native`,
      symbol: c.symbol,
      decimals: 8,
      amount: amount.toString(),
      out: sending,
      counterparty: other ? other.address : null,
      status: t.confirmed ? 'done' : 'pending',
      fee: sending && t.fee !== null ? t.fee.toString() : null,
    });
  }
  return outList;
}

function cleanMessage(text: unknown): string {
  const s = String(text || '');
  if (/min relay fee|insufficient fee|fee not met|mempool min fee/i.test(s)) return 'The network fee is too low right now. Try again in a moment.';
  if (/dust/i.test(s)) return 'This amount is too small for the network.';
  if (/missing inputs|missingorspent|already spent|bad-txns-inputs/i.test(s)) return 'Some of these coins were already spent. Refresh and try again.';
  if (/already in block chain|txn-already-known|already known|txn-already-in-mempool/i.test(s)) return 'already known';
  return 'The network did not accept this payment. Nothing was sent.';
}

export async function utxoRoute(method: string, coin: string, rest: string[], body: unknown): Promise<Response | null> {
  const c = COINS[coin];
  if (!c) return failure(404, 'Network not available', 'NOT_FOUND');
  const [op, arg = ''] = rest;
  const addrOk = () => c.address.test(arg);
  try {
    if (method === 'GET' && op === 'account' && rest.length === 2) {
      if (!addrOk()) return failure(400, 'Invalid address', 'VALIDATION_ERROR');
      return json(await cache.wrap(`a:${coin}:${arg}`, 15000, () => run(coin, 'account', arg)));
    }
    if (method === 'GET' && op === 'utxos' && rest.length === 2) {
      if (!addrOk()) return failure(400, 'Invalid address', 'VALIDATION_ERROR');
      const got = (await cache.wrap(`u:${coin}:${arg}`, 8000, () => run(coin, 'utxos', arg))) as Utxo[];
      return json({ utxos: got.filter((u) => TXID.test(u.txid) && Number.isInteger(u.vout) && u.vout >= 0 && /^\d+$/.test(u.value)).slice(0, MAX_UTXOS) });
    }
    if (method === 'GET' && op === 'fees' && rest.length === 1) {
      const f = (await cache.wrap(`f:${coin}`, 60000, () => run(coin, 'fees'))) as Fees;
      const fix = (v: number, fallback: number, level: 'slow' | 'normal' | 'fast') => {
        const n = Number(v);
        const x = Number.isFinite(n) && n > 0 ? n : fallback;
        return Math.max(c.minRate, Math.min(x, c.maxRate[level]));
      };
      const normal = fix(f.normal, fix(f.fast, c.minRate, 'fast'), 'normal');
      return json({ fast: Math.max(normal, fix(f.fast, normal, 'fast')), normal, slow: Math.min(normal, fix(f.slow, normal, 'slow')) });
    }
    if (method === 'GET' && op === 'tx' && rest.length === 2) {
      if (!TXID.test(arg)) return failure(400, 'Invalid transaction', 'VALIDATION_ERROR');
      const txid = arg.toLowerCase();
      return json({ hex: await cache.wrap(`h:${coin}:${txid}`, 3600000, () => run(coin, 'hex', txid)) });
    }
    if (method === 'GET' && op === 'status' && rest.length === 2) {
      if (!TXID.test(arg)) return failure(400, 'Invalid transaction', 'VALIDATION_ERROR');
      const txid = arg.toLowerCase();
      const s = await cache.wrap(`s:${coin}:${txid}`, 10000, () => run(coin, 'status', txid));
      return json(s === 'missing' ? { status: 'pending', known: false } : { status: s, known: true });
    }
    if (method === 'GET' && op === 'history' && rest.length === 2) {
      if (!addrOk()) return failure(400, 'Invalid address', 'VALIDATION_ERROR');
      return json({ txs: await cache.wrap(`t:${coin}:${arg}`, 30000, async () => toRemote(coin, arg, (await run(coin, 'history', arg)) as Tx[])) });
    }
  } catch {
    return failure(502, NO_ANSWER);
  }
  if (method === 'POST' && op === 'broadcast' && rest.length === 1) {
    const hex = String((body && typeof body === 'object' ? (body as Obj).hex : '') || '').trim();
    if (!/^[0-9a-f]+$/i.test(hex) || hex.length % 2 || hex.length > MAX_TX_HEX) return failure(400, 'Invalid transaction', 'VALIDATION_ERROR');
    try {
      return json({ txid: await run(coin, 'broadcast', hex) });
    } catch (err) {
      return failure(400, cleanMessage(err instanceof UpstreamError ? err.body : null), 'REJECTED');
    }
  }
  return null;
}

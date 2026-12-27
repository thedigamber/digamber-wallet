import { WALLET_VERSION } from '../../app/version';
import table from '../electrum.json';
import { countdown } from '../countdown';
import { TtlCache, UpstreamError, mapLimit } from '../out';
import { addressOf, blockId, isReward, listKey, readTx, scriptOf, spenderOf, txidOf, type CoinSpec } from './coin-script';
import { Resting } from './hosts';
import type { Got } from './zec';

export const COINS = table as unknown as Record<string, CoinSpec>;

const DIAL_MS = 6000;
const ASK_MS = 10_000;
const TOTAL_MS = 22_000;
const IDLE_MS = 45_000;
const AT_ONCE = 12;
const ROWS = 25;
const MOST_BEFORE = 300;
const YOUNG = 40;
const KEEP_MS = 24 * 3600 * 1000;
const BRANCH_LOOKS = 4;
const TXID = /^[0-9a-f]{64}$/i;
const HEX = /^([0-9a-f]{2})+$/i;
const BIG = /([:,[]\s*)(-?\d{16,})(?=\s*[,}\]])/g;
const GONE = /no such mempool|no information available|not found|missing transaction|unknown transaction/i;
const BUSY = /excessive resource|busy|timed? ?out|daemon (is )?(not|un|down|warm)|connection|warming up|loading block|rate limit|too many|unavailable|internal error|shutting down/i;
const KNOWN = /already in (the )?(block ?chain|mempool)|txn-already-known|already known|txn-already-in-mempool|transaction already|already in utxo/i;

export interface Quick {
  total?: number;
  brisk?: boolean;
}

export interface CoinUtxo {
  txid: string;
  vout: number;
  value: string;
  height: number;
  confirmations: number;
  confirmed: boolean;
  coinbase?: boolean;
}

export interface CoinSide {
  address: string | null;
  value: bigint;
}

export interface CoinRow {
  txid: string;
  confirmed: boolean;
  confirmations: number;
  time: number | null;
  fee: bigint | null;
  ins: CoinSide[];
  outs: CoinSide[];
}

interface Waiting {
  done: (v: unknown) => void;
  fail: (e: Error) => void;
  stop: () => void;
}

type Obj = Record<string, unknown>;

const resting = new Resting();
const lines = new Map<string, Line>();
const lead = new Map<string, number>();
const kept = new TtlCache<string | number>(1500);

function obj(v: unknown): Obj {
  return v && typeof v === 'object' ? (v as Obj) : {};
}

function units(v: unknown): bigint {
  const t = String(v ?? '');
  if (!/^-?\d+$/.test(t)) throw new UpstreamError('bad amount');
  return BigInt(t);
}

function clockOf(header: unknown, at: number): number {
  if (typeof header !== 'string' || !HEX.test(header) || header.length < at * 2 + 8) return 0;
  const p = header.slice(at * 2, at * 2 + 8);
  return parseInt(`${p.slice(6, 8)}${p.slice(4, 6)}${p.slice(2, 4)}${p.slice(0, 2)}`, 16);
}

class Line {
  readonly c: CoinSpec;
  tip = 0;
  private ws: WebSocket | null = null;
  private ready: Promise<void> | null = null;
  private waiting = new Map<number, Waiting>();
  private last = 0;
  private timer = 0;

  constructor(
    readonly coin: string,
    private host: string,
  ) {
    this.c = COINS[coin];
  }

  open(): Promise<void> {
    if (!this.ready) {
      this.ready = this.start().catch((err: Error) => {
        this.drop(err);
        throw err;
      });
    }
    return this.ready;
  }

  private dial(): Promise<void> {
    return new Promise((done, fail) => {
      const ws = new WebSocket(`wss://${this.host}`);
      ws.binaryType = 'arraybuffer';
      this.ws = ws;
      const stop = countdown(DIAL_MS, () => {
        fail(new UpstreamError('timeout'));
        ws.close();
      });
      ws.onopen = () => {
        stop();
        done();
      };
      ws.onmessage = (e: MessageEvent) => {
        const text = typeof e.data === 'string' ? e.data : new TextDecoder().decode(e.data as ArrayBuffer);
        for (const part of text.split('\n')) if (part.trim()) this.read(part);
      };
      const gone = () => {
        stop();
        const e = new UpstreamError('unreachable');
        fail(e);
        if (this.ws === ws) this.drop(e);
      };
      ws.onerror = gone;
      ws.onclose = gone;
    });
  }

  private async start(): Promise<void> {
    await this.dial();
    await this.ask('server.version', [`DigamberWallet/${WALLET_VERSION}`, '1.4'], DIAL_MS);
    const { mark, genesis, late, clock } = this.c;
    const [tip, proof] = await Promise.all([this.ask('blockchain.headers.subscribe', [], DIAL_MS), mark ? this.ask('blockchain.block.header', [mark.height], DIAL_MS) : this.ask('server.features', [], DIAL_MS)]);
    const right = mark ? typeof proof === 'string' && HEX.test(proof) && blockId(proof) === mark.hash : obj(proof).genesis_hash === genesis;
    if (!right) throw new UpstreamError('another chain');
    this.see(tip);
    if (!this.tip || Date.now() / 1000 - clockOf(obj(tip).hex, clock) > late) throw new UpstreamError('behind');
  }

  private see(tip: unknown): void {
    const height = Number(obj(tip).height);
    if (Number.isInteger(height) && height > 0) this.tip = height;
  }

  private read(text: string): void {
    let j: Obj;
    try {
      j = obj(JSON.parse(text.replace(BIG, '$1"$2"')));
    } catch {
      return;
    }
    if (j.method === 'blockchain.headers.subscribe') {
      this.see(Array.isArray(j.params) ? j.params[0] : null);
      return;
    }
    const w = this.waiting.get(j.id as number);
    if (!w) return;
    this.waiting.delete(j.id as number);
    w.stop();
    if (j.error) w.fail(new UpstreamError('refused', 400, String(obj(j.error).message || j.error).slice(0, 2000)));
    else w.done(j.result);
  }

  ask(method: string, params: unknown[], ms = ASK_MS): Promise<unknown> {
    this.rest();
    return new Promise((done, fail) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        fail(new UpstreamError('unreachable'));
        return;
      }
      this.last += 1;
      const id = this.last;
      const stop = countdown(ms, () => {
        this.waiting.delete(id);
        const e = new UpstreamError('timeout');
        fail(e);
        this.drop(e);
      });
      this.waiting.set(id, { done, fail, stop });
      this.ws.send(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }

  private rest(): void {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      if (this.waiting.size) this.rest();
      else this.drop(new UpstreamError('unreachable'));
    }, IDLE_MS);
  }

  private drop(err: Error): void {
    const ws = this.ws;
    this.ws = null;
    this.ready = null;
    window.clearTimeout(this.timer);
    if (ws) ws.close();
    const left = [...this.waiting.values()];
    this.waiting.clear();
    for (const w of left) {
      w.stop();
      w.fail(err);
    }
  }
}

function lineOf(coin: string, host: string): Line {
  const key = `${coin} ${host}`;
  const got = lines.get(key) ?? new Line(coin, host);
  lines.set(key, got);
  return got;
}

function pauseFor(err: unknown): number {
  const e = err instanceof UpstreamError ? err : null;
  if (e?.message === 'another chain') return 3600_000;
  if (e?.message === 'behind') return 600_000;
  return e?.status === 400 ? 0 : 60_000;
}

async function through<T>(coin: string, fn: (line: Line) => Promise<T>, { total = TOTAL_MS, brisk = false }: Quick = {}): Promise<T> {
  const hosts = COINS[coin].wss;
  const from = lead.get(coin) ?? Math.floor(Math.random() * hosts.length);
  lead.set(coin, from);
  const names = [...hosts.slice(from), ...hosts.slice(0, from)].map((h) => `${coin} ${h}`);
  const until = Date.now() + total;
  let last: unknown = null;
  for (const name of brisk ? names.filter((n) => !resting.tired(n)) : resting.order(names)) {
    if (until - Date.now() < 1500) break;
    const host = name.slice(coin.length + 1);
    const line = lineOf(coin, host);
    let stop = () => {};
    try {
      const late = new Promise<never>((_, fail) => {
        stop = countdown(until - Date.now(), () => fail(new UpstreamError('timeout')));
      });
      const got = await Promise.race([line.open().then(() => fn(line)), late]);
      resting.wake(name);
      lead.set(coin, hosts.indexOf(host));
      return got;
    } catch (err) {
      last = err;
      if (err instanceof UpstreamError && err.final) throw err;
      const pause = pauseFor(err);
      if (pause) resting.rest(name, pause);
    } finally {
      stop();
    }
  }
  throw last instanceof Error ? last : new UpstreamError('no upstream');
}

function scriptFor(coin: string, address: string): Uint8Array {
  const script = scriptOf(COINS[coin], address);
  if (!script) throw new UpstreamError('bad address', 400, 'Invalid address', true);
  return script;
}

async function rawOf(line: Line, txid: string): Promise<string> {
  const key = `r:${line.coin}:${txid}`;
  const hit = kept.get(key);
  if (hit) return String(hit);
  const raw = await line.ask('blockchain.transaction.get', [txid]);
  if (typeof raw !== 'string' || !HEX.test(raw)) throw new UpstreamError('bad transaction');
  if (readTx(raw).plain && txidOf(raw) !== txid) throw new UpstreamError('bad transaction');
  if (raw.length <= 40_000) kept.set(key, raw, KEEP_MS);
  return raw;
}

async function timeOf(line: Line, height: number): Promise<number> {
  const key = `h:${line.coin}:${height}`;
  const hit = kept.get(key);
  if (hit) return Number(hit);
  const at = clockOf(await line.ask('blockchain.block.header', [height]), line.c.clock);
  if (!at) throw new UpstreamError('bad header');
  kept.set(key, at, KEEP_MS);
  return at;
}

const depthOf = (line: Line, height: number): number => (height > 0 ? Math.max(1, line.tip - height + 1) : 0);

export async function account(coin: string, address: string, opts?: Quick): Promise<{ confirmed: string; unconfirmed: string }> {
  const key = listKey(scriptFor(coin, address));
  return through(
    coin,
    async (line) => {
      const r = await line.ask('blockchain.scripthash.get_balance', [key]);
      if (!r || typeof r !== 'object') throw new UpstreamError('bad balance');
      return { confirmed: units(obj(r).confirmed).toString(), unconfirmed: units(obj(r).unconfirmed || 0).toString() };
    },
    opts,
  );
}

export async function utxos(coin: string, address: string, opts?: Quick): Promise<CoinUtxo[]> {
  const key = listKey(scriptFor(coin, address));
  return through(
    coin,
    async (line) => {
      const r = await line.ask('blockchain.scripthash.listunspent', [key]);
      if (!Array.isArray(r)) throw new UpstreamError('bad utxos');
      const list: CoinUtxo[] = r
        .map(obj)
        .filter((u) => TXID.test(String(u.tx_hash)) && !u.token_data)
        .map((u) => {
          const height = Math.max(0, Number(u.height) || 0);
          return { txid: String(u.tx_hash).toLowerCase(), vout: Number(u.tx_pos), value: units(u.value).toString(), height, confirmations: depthOf(line, height), confirmed: height > 0 };
        });
      const young = list
        .filter((u) => u.confirmed && u.confirmations < line.c.ripe)
        .sort((a, b) => b.height - a.height)
        .slice(0, YOUNG);
      const rewards = new Set<string>();
      await mapLimit([...new Set(young.map((u) => u.txid))], AT_ONCE, async (id) => {
        if (isReward(readTx(await rawOf(line, id)))) rewards.add(id);
      });
      return list.map((u) => (rewards.has(u.txid) ? { ...u, coinbase: true } : u));
    },
    opts,
  );
}

export function fees(coin: string, opts?: Quick): Promise<{ fast: number; normal: number; slow: number }> {
  return through(
    coin,
    async (line) => {
      const [fast, normal, slow] = await mapLimit([2, 6, 12], AT_ONCE, async (n) => {
        const perKb = Number(await line.ask('blockchain.estimatefee', [n]));
        return Number.isFinite(perKb) && perKb > 0 ? (perKb * 1e8) / 1000 : 0;
      });
      return { fast, normal, slow };
    },
    opts,
  );
}

export function rawTx(coin: string, txid: string, opts?: Quick): Promise<string> {
  return through(coin, (line) => rawOf(line, txid.toLowerCase()), opts);
}

async function heightOf(line: Line, txid: string): Promise<number> {
  for (const o of readTx(await rawOf(line, txid)).outs.slice(0, 3)) {
    if (o.script.length && o.script[0] !== 0x6a) {
      const rows = await line.ask('blockchain.scripthash.get_history', [listKey(o.script)]);
      const row = Array.isArray(rows) ? rows.map(obj).find((x) => String(x.tx_hash).toLowerCase() === txid) : undefined;
      if (row) return Math.max(0, Number(row.height) || 0);
    }
  }
  return 0;
}

function sight(coin: string, id: string, opts?: Quick): Promise<{ confirmations: number; time: number } | null> {
  const txid = id.toLowerCase();
  return through(
    coin,
    async (line) => {
      try {
        const t = await line.ask('blockchain.transaction.get', [txid, true]);
        if (t && typeof t === 'object') return { confirmations: Math.max(0, Number(obj(t).confirmations) || 0), time: Number(obj(t).blocktime || obj(t).time) || 0 };
      } catch (err) {
        if (!(err instanceof UpstreamError) || err.status !== 400) throw err;
        if (GONE.test(String(err.body))) return null;
      }
      const height = await heightOf(line, txid);
      return { confirmations: depthOf(line, height), time: height ? await timeOf(line, height) : 0 };
    },
    opts,
  );
}

export async function status(coin: string, txid: string, opts?: Quick): Promise<'done' | 'pending' | 'missing'> {
  const s = await sight(coin, txid, opts);
  return !s ? 'missing' : s.confirmations > 0 ? 'done' : 'pending';
}

export function broadcast(coin: string, raw: string, opts?: Quick): Promise<string> {
  return through(
    coin,
    async (line) => {
      try {
        const id = await line.ask('blockchain.transaction.broadcast', [raw], 15_000);
        if (typeof id === 'string' && TXID.test(id)) return id.toLowerCase();
      } catch (err) {
        if (!(err instanceof UpstreamError) || err.status !== 400) throw err;
        const text = String(err.body || '')
          .replace(/\[?[0-9a-f]{80,}\]?/gi, '')
          .trim()
          .slice(0, 400);
        if (BUSY.test(text) && !KNOWN.test(text)) throw new UpstreamError('busy', 0, text);
        throw new UpstreamError('rejected', 400, text, true);
      }
      throw new UpstreamError('bad txid');
    },
    opts,
  );
}

export async function history(coin: string, address: string, opts?: Quick): Promise<CoinRow[]> {
  const c = COINS[coin];
  const key = listKey(scriptFor(coin, address));
  return through(
    coin,
    async (line) => {
      const rows = await line.ask('blockchain.scripthash.get_history', [key]);
      if (!Array.isArray(rows)) throw new UpstreamError('bad history');
      const all = rows
        .map(obj)
        .filter((r) => TXID.test(String(r.tx_hash)))
        .map((r) => ({ txid: String(r.tx_hash).toLowerCase(), height: Math.max(0, Number(r.height) || 0) }));
      const mine = new Set(all.map((r) => r.txid));
      const list = all.slice(-ROWS).reverse();
      const txs = await mapLimit(list, AT_ONCE, async (r) => readTx(await rawOf(line, r.txid)));
      const before = [...new Set(txs.flatMap((t) => t.ins.map((i) => i.txid)).filter((id) => mine.has(id)))].slice(0, MOST_BEFORE);
      const past = new Map(await mapLimit(before, AT_ONCE, async (id) => [id, readTx(await rawOf(line, id))] as const));
      const clocks = new Map(await mapLimit([...new Set(list.map((r) => r.height).filter((h) => h > 0))], AT_ONCE, async (h) => [h, await timeOf(line, h)] as const));
      return list.map((r, n) => {
        const t = txs[n];
        let full = coin !== 'zec';
        const ins = t.ins.map((i): CoinSide => {
          const from = past.get(i.txid)?.outs[i.vout];
          if (!from) full = false;
          return from ? { address: addressOf(c, from.script), value: from.value } : { address: spenderOf(c, i.script), value: 0n };
        });
        const outs = t.outs.map((o): CoinSide => ({ address: addressOf(c, o.script), value: o.value }));
        const left = full ? ins.reduce((s, x) => s + x.value, 0n) - outs.reduce((s, x) => s + x.value, 0n) : -1n;
        return { txid: r.txid, confirmed: r.height > 0, confirmations: depthOf(line, r.height), time: r.height ? (clocks.get(r.height) ?? 0) * 1000 : null, fee: left >= 0n ? left : null, ins, outs };
      });
    },
    opts,
  );
}

function branch(coin: string): Promise<{ height: number; branch: string }> {
  return through(coin, async (line) => {
    for (let n = 0; n < BRANCH_LOOKS; n += 1) {
      const id = String(await line.ask('blockchain.transaction.id_from_pos', [line.tip - n, 0]));
      if (!TXID.test(id)) throw new UpstreamError('bad txid');
      const t = readTx(await rawOf(line, id.toLowerCase()));
      if (t.branch) return { height: line.tip, branch: t.branch };
    }
    throw new UpstreamError('no branch');
  });
}

function made(code: number, value: unknown): Got {
  return { status: code, body: JSON.stringify(value) };
}

function side(x: CoinSide) {
  return { addresses: x.address ? [x.address] : [], value: x.value.toString() };
}

async function answered(work: () => Promise<unknown>): Promise<Got | null> {
  try {
    return made(200, await work());
  } catch (err) {
    return err instanceof UpstreamError && err.final ? made(400, { error: String(err.body || 'rejected') }) : null;
  }
}

async function push(coin: string, raw: string): Promise<Got | null> {
  const text = raw.trim();
  if (!HEX.test(text)) return made(400, { error: 'Invalid transaction' });
  try {
    return made(200, { result: await broadcast(coin, text) });
  } catch (err) {
    if (!(err instanceof UpstreamError) || !err.final) return null;
    return KNOWN.test(String(err.body)) ? made(200, { result: txidOf(text) }) : made(400, { error: String(err.body || 'rejected') });
  }
}

function cut(path: string): [string, string] {
  const at = path.indexOf('?');
  return at < 0 ? [path, ''] : [path.slice(0, at), path.slice(at)];
}

export async function electrumBook(method: string, path: string, body: string, coin: string): Promise<Got | null> {
  const [pathname, query] = cut(path);
  if (method === 'POST') return push(coin, body);
  if (pathname === '/api/v2') {
    return answered(async () => {
      if (coin !== 'zec') return { backend: { chain: 'main', blocks: await through(coin, async (line) => line.tip) } };
      const b = await branch(coin);
      return { backend: { chain: 'main', blocks: b.height, consensus: { chaintip: b.branch, nextblock: b.branch } } };
    });
  }
  if (pathname.startsWith('/api/v2/estimatefee/')) {
    if (coin === 'zec') return null;
    return answered(async () => ({ result: (((await fees(coin)).normal * 1000) / 1e8).toFixed(8) }));
  }
  const [, kind, id] = pathname.match(/^\/api\/v2\/(address|utxo|tx)\/(.+)$/) ?? [];
  if (kind === 'utxo') return answered(async () => (await utxos(coin, id)).map(({ txid, vout, value, height, confirmations, coinbase }) => ({ txid, vout, value, height, confirmations, ...(coinbase ? { coinbase } : {}) })));
  if (kind === 'tx') {
    if (!TXID.test(id)) return made(400, { error: 'Invalid transaction' });
    const r = await answered(async () => {
      const s = await sight(coin, id);
      return s && { txid: id.toLowerCase(), confirmations: s.confirmations, blockTime: s.time };
    });
    return r?.body === 'null' ? made(404, { error: 'Transaction not found' }) : r;
  }
  if (kind !== 'address') return null;
  return answered(async () => {
    const full = /(^|[?&])details=txs(&|$)/.test(query);
    const [a, txs] = await Promise.all([account(coin, id), full ? history(coin, id) : null]);
    return {
      address: id,
      balance: a.confirmed,
      unconfirmedBalance: a.unconfirmed,
      ...(txs ? { transactions: txs.map((t) => ({ txid: t.txid, blockTime: Math.floor((t.time || Date.now()) / 1000), confirmations: t.confirmations, ...(t.fee === null ? {} : { fees: t.fee.toString() }), vin: t.ins.map(side), vout: t.outs.map(side) })) } : {}),
    };
  });
}

const coins = (v: bigint): number => Number(v) / 1e8;

export async function electrumInsight(method: string, path: string, body: string, coin: string): Promise<Got | null> {
  const [pathname, query] = cut(path);
  if (method === 'POST') {
    let raw = '';
    try {
      raw = String(obj(JSON.parse(body)).rawtx || '');
    } catch {
      return made(400, { error: 'Invalid transaction' });
    }
    const r = await push(coin, raw);
    return r?.status === 200 ? made(200, { txid: obj(JSON.parse(r.body)).result }) : r;
  }
  const [, id, list] = pathname.match(/^\/insight-api\/addr\/([^/]+)(\/utxo)?$/) ?? [];
  if (id && list) return answered(async () => (await utxos(coin, id)).filter((u) => !u.coinbase || u.confirmations >= COINS[coin].ripe).map((u) => ({ address: id, txid: u.txid, vout: u.vout, satoshis: Number(u.value), confirmations: u.confirmations })));
  if (id) {
    return answered(async () => {
      const a = await account(coin, id);
      return { addrStr: id, balanceSat: Number(a.confirmed), unconfirmedBalanceSat: Number(a.unconfirmed) };
    });
  }
  const [, txid] = pathname.match(/^\/insight-api\/tx\/([0-9a-f]{64})$/i) ?? [];
  if (txid) {
    const r = await answered(async () => {
      const s = await sight(coin, txid);
      return s && { txid: txid.toLowerCase(), confirmations: s.confirmations };
    });
    return r?.body === 'null' ? made(404, { error: 'Not found' }) : r;
  }
  const owner = pathname === '/insight-api/txs' ? /[?&]address=([A-Za-z0-9]+)/.exec(query)?.[1] : undefined;
  if (!owner) return null;
  return answered(async () => ({
    txs: (await history(coin, owner)).map((t) => ({
      txid: t.txid,
      time: Math.floor((t.time || Date.now()) / 1000),
      confirmations: t.confirmations,
      ...(t.fee === null ? {} : { fees: coins(t.fee) }),
      vin: t.ins.map((x) => ({ addr: x.address, valueSat: Number(x.value) })),
      vout: t.outs.map((x) => ({ value: coins(x.value).toFixed(8), scriptPubKey: { addresses: x.address ? [x.address] : [] } })),
    })),
  }));
}

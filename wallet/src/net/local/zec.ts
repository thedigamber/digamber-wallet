const ACTION_FEE = 5000;
const LEAST_FEE = 1000;

export interface Got {
  status: number;
  body: string;
}

export type Call = (method: 'GET' | 'POST', path: string, body?: string) => Promise<Got | null>;

type Obj = Record<string, unknown>;

function made(status: number, value: unknown): Got {
  return { status, body: JSON.stringify(value) };
}

function obj(v: unknown): Obj {
  return v && typeof v === 'object' ? (v as Obj) : {};
}

function parsed(r: Got | null): Obj {
  try {
    return obj(JSON.parse(r?.body ?? ''));
  } catch {
    return {};
  }
}

function dataOf(r: Got | null): Obj | null {
  const d = r?.status === 200 ? parsed(r).data : null;
  return d && typeof d === 'object' ? (d as Obj) : null;
}

function whole(v: unknown): string {
  const t = String(v ?? '');
  return /^\d+$/.test(t) ? t : '0';
}

function rows(v: unknown): Obj[] {
  return Array.isArray(v) ? (v as Obj[]) : [];
}

function moved(address: string, tip: number, t: Obj) {
  const change = Math.trunc(Number(t.netChange) || 0);
  const mine = { addresses: [address], value: String(Math.abs(change)) };
  const theirs = { addresses: typeof t.counterparty === 'string' ? [t.counterparty] : [], value: '0' };
  const height = Number(t.blockHeight) || 0;
  return {
    txid: String(t.txid),
    blockTime: Number(t.blockTime) || 0,
    confirmations: height > 0 ? Math.max(1, tip - height + 1) : 0,
    vin: [change < 0 ? mine : theirs],
    vout: [change < 0 ? theirs : mine],
  };
}

async function addressOf(address: string, query: string, call: Call): Promise<Got | null> {
  const full = /(^|[?&])details=txs(&|$)/.test(query);
  const r = await call('GET', `/v1/addresses/${address}?limit=${full ? 25 : 1}`);
  if (r?.status === 404) return made(200, { address, balance: '0', unconfirmedBalance: '0', txs: 0, ...(full ? { transactions: [] } : {}) });
  const d = dataOf(r);
  if (!d) return r;
  const tip = Number(obj(d.pagination).snapshotHeight) || 0;
  return made(200, {
    address,
    balance: whole(d.balanceZat),
    unconfirmedBalance: '0',
    totalReceived: whole(d.totalReceivedZat),
    totalSent: whole(d.totalSentZat),
    txs: Number(d.txCount) || 0,
    ...(full ? { transactions: rows(d.transactions).map((t) => moved(address, tip, t)) } : {}),
  });
}

async function unspentOf(address: string, call: Call): Promise<Got | null> {
  const r = await call('GET', `/v1/addresses/${address}/utxos?limit=1000`);
  if (r?.status === 404) return made(200, []);
  const d = dataOf(r);
  if (!d || !Array.isArray(d.utxos)) return r;
  return made(
    200,
    rows(d.utxos).map((u) => ({ txid: String(u.txid), vout: Number(u.vout), value: whole(u.valueZat), height: Number(u.height) || 0, confirmations: Number(u.confirmations) || 0, ...(u.coinbase ? { coinbase: true } : {}) })),
  );
}

async function txOf(txid: string, call: Call): Promise<Got | null> {
  const r = await call('GET', `/v1/transactions/${txid}`);
  const d = dataOf(r);
  if (d) return made(200, { txid, confirmations: Number(d.confirmations) || 0, blockTime: Number(d.blockTime) || 0, fees: whole(d.feeZat) });
  if (r?.status !== 404) return r;
  if (dataOf(await call('GET', `/v1/mempool/${txid}`))) return made(200, { txid, confirmations: 0 });
  return made(404, { error: 'Transaction not found' });
}

async function chainOf(call: Call): Promise<Got | null> {
  const d = dataOf(await call('GET', '/v1/network/blockchain-info'));
  const c = obj(d?.consensus);
  const next = String(c.nextblock || c.chaintip || '');
  if (!d || !/^[0-9a-f]{8}$/i.test(next)) return null;
  return made(200, { backend: { chain: 'main', blocks: Number(d.blocks) || 0, consensus: { chaintip: String(c.chaintip || next), nextblock: next } } });
}

async function feeOf(call: Call): Promise<Got> {
  const d = dataOf(await call('GET', '/v1/network/fees').catch(() => null));
  const own = Number(obj(d?.zip317).marginalFee);
  const fee = Number.isFinite(own) && own >= LEAST_FEE && own <= ACTION_FEE * 10 ? Math.round(own) : ACTION_FEE;
  return made(200, { result: (fee / 1e8).toFixed(8) });
}

async function sendOf(raw: string, call: Call): Promise<Got | null> {
  const hex = raw.trim();
  if (!/^([0-9a-f]{2})+$/i.test(hex)) return made(400, { error: 'Invalid transaction' });
  const r = await call('POST', '/v1/transactions/broadcast', JSON.stringify({ rawTx: hex }));
  if (!r) return null;
  const j = parsed(r);
  if (r.status === 200 || r.status === 409) return made(200, { result: String(obj(j.data).txid || '') });
  return made(r.status, { error: [j.code, j.detail || j.title].filter(Boolean).join(': ').slice(0, 300) || 'rejected' });
}

export async function asBlockbook(method: string, path: string, body: string, call: Call): Promise<Got | null> {
  const at = path.indexOf('?');
  const pathname = at < 0 ? path : path.slice(0, at);
  if (method === 'POST') return sendOf(body, call);
  if (pathname === '/api/v2') return chainOf(call);
  if (pathname.startsWith('/api/v2/estimatefee/')) return feeOf(call);
  const [, kind, id] = pathname.match(/^\/api\/v2\/(address|utxo|tx)\/(.+)$/) ?? [];
  if (kind === 'address') return addressOf(id, at < 0 ? '' : path.slice(at), call);
  if (kind === 'utxo') return unspentOf(id, call);
  if (kind === 'tx') return txOf(id, call);
  return null;
}

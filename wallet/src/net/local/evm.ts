import { out } from '../out';
import { json } from '../api';
import table from '../evm-rpc.json';
import { Resting, SLOW_MS, anyLimited, inTurn } from './hosts';

const RPC = table as Record<string, string[]>;
const resting = new Resting();

const READ = new Set([
  'eth_chainId',
  'net_version',
  'eth_blockNumber',
  'eth_getBalance',
  'eth_call',
  'eth_estimateGas',
  'eth_gasPrice',
  'eth_maxPriorityFeePerGas',
  'eth_feeHistory',
  'eth_getTransactionCount',
  'eth_getTransactionReceipt',
  'eth_getTransactionByHash',
  'eth_getCode',
  'eth_getBlockByNumber',
  'eth_simulateV1',
  'eth_sendRawTransaction',
]);

const MAX_BATCH = 20;
const PATIENCE_MS = 3000;
const MAX_PARAMS_CHARS = 140000;
const NO_ANSWER = 'The network did not answer. Try again.';

type Id = number | string | null;
interface Call {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
}
interface Reply {
  jsonrpc: '2.0';
  id: Id;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export function evmUpstreams(chainId: number): string[] {
  return RPC[chainId] || [];
}

function rpcError(id: Id, code: number, message: string): Reply {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

function cleanId(id: unknown): Id | undefined {
  if (id === null || id === undefined) return null;
  if (typeof id === 'number' && Number.isFinite(id)) return id;
  if (typeof id === 'string' && id.length <= 64) return id;
  return undefined;
}

function checkCall(call: Call): { code: number; message: string } | null {
  if (!call || typeof call !== 'object' || Array.isArray(call)) return { code: -32600, message: 'Invalid request' };
  if (call.jsonrpc !== '2.0') return { code: -32600, message: 'Invalid request' };
  if (cleanId(call.id) === undefined) return { code: -32600, message: 'Invalid id' };
  if (typeof call.method !== 'string' || !READ.has(call.method)) return { code: -32601, message: 'Method not available' };
  const params = call.params === undefined ? [] : call.params;
  if (!Array.isArray(params)) return { code: -32602, message: 'Invalid params' };
  if (JSON.stringify(params).length > MAX_PARAMS_CHARS) return { code: -32602, message: 'Params too large' };
  if (call.method === 'eth_getBlockByNumber' && params[1] !== false) return { code: -32602, message: 'Full blocks are not available' };
  if (call.method === 'eth_sendRawTransaction' && (typeof params[0] !== 'string' || !/^0x[0-9a-fA-F]+$/.test(params[0]))) return { code: -32602, message: 'Invalid transaction' };
  return null;
}

async function post(url: string, payload: unknown, open = false): Promise<unknown> {
  const r = await out(url, { json: payload, timeout: 15000, maxChars: 2 * 1024 * 1024, open });
  if (!r.ok) throw new Error(`upstream ${r.status}`);
  return JSON.parse(r.text) as unknown;
}

async function forward(urls: string[], payload: unknown, open = false): Promise<unknown> {
  let last: unknown = null;
  const sends = (Array.isArray(payload) ? payload : [payload]).some((c) => (c as Call | null)?.method === 'eth_sendRawTransaction');
  const attempt = async (url: string): Promise<object | null> => {
    try {
      const data = await post(url, payload, open);
      if (Array.isArray(payload) && !Array.isArray(data)) throw new Error('bad batch reply');
      if (!data || typeof data !== 'object' || (!Array.isArray(payload) && Array.isArray(data))) throw new Error('bad reply');
      if (anyLimited(data)) throw new Error('limited');
      resting.wake(url);
      return data;
    } catch (err) {
      last = err;
      resting.rest(url, 60_000);
      return null;
    }
  };
  const { value, slow } = await inTurn(resting.order(urls), attempt, sends ? 0 : PATIENCE_MS);
  for (const url of slow) resting.rest(url, SLOW_MS);
  if (value) return value;
  throw last instanceof Error ? last : new Error('no upstream');
}

async function answer(urls: string[], body: unknown, open: boolean): Promise<Response> {
  const batch = Array.isArray(body);
  const calls = (batch ? body : [body]) as Call[];
  if (!calls.length || calls.length > MAX_BATCH) return json(rpcError(null, -32600, 'Invalid request'), 400);
  const outList: Array<Reply | null> = new Array(calls.length).fill(null);
  const todo: number[] = [];
  calls.forEach((call, i) => {
    const problem = checkCall(call);
    if (problem) {
      const id = call && typeof call === 'object' ? cleanId(call.id) : null;
      outList[i] = rpcError(id === undefined ? null : id, problem.code, problem.message);
    } else todo.push(i);
  });
  if (todo.length) {
    const one = (i: number) => ({ jsonrpc: '2.0', id: i, method: calls[i].method, params: calls[i].params === undefined ? [] : calls[i].params });
    const single = (i: number) => forward(urls, one(i), open).catch(() => rpcError(i, -32603, NO_ANSWER));
    let replies: unknown[];
    if (todo.length === 1) replies = await Promise.all(todo.map(single));
    else {
      try {
        replies = (await forward(urls, todo.map(one), open)) as unknown[];
      } catch {
        replies = await Promise.all(todo.map(single));
      }
    }
    for (const raw of replies) {
      if (!raw || typeof raw !== 'object') continue;
      const r = raw as { id?: unknown; result?: unknown; error?: { code?: unknown; message?: unknown; data?: unknown } };
      const i = Number(r.id);
      if (!todo.includes(i) || outList[i]) continue;
      const id = cleanId(calls[i].id) ?? null;
      outList[i] = r.error
        ? { jsonrpc: '2.0', id, error: { code: Number(r.error.code) || -32603, message: String(r.error.message || 'Error').slice(0, 300), ...(r.error.data !== undefined ? { data: r.error.data } : {}) } }
        : { jsonrpc: '2.0', id, result: r.result === undefined ? null : r.result };
    }
    for (const i of todo) if (!outList[i]) outList[i] = rpcError(cleanId(calls[i].id) ?? null, -32603, NO_ANSWER);
  }
  return json(batch ? outList : outList[0]);
}

export async function evmRpc(chainId: number, body: unknown): Promise<Response> {
  const urls = evmUpstreams(chainId);
  if (!urls.length) return json(rpcError(null, -32004, 'Network not available'), 404);
  return answer(urls, body, false);
}

function openUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 300) return null;
  try {
    const u = new URL(value.trim());
    const host = u.hostname.toLowerCase();
    if (u.protocol !== 'https:' || u.username || u.password || u.hash || host.startsWith('[') || /^[\d.]+$/.test(host) || !host.includes('.')) return null;
    if (/(^|\.)(localhost|local|internal|intranet|lan|home|arpa|test|invalid|example|onion)$/.test(host)) return null;
    return u.href;
  } catch {
    return null;
  }
}

export async function ownRpc(body: unknown): Promise<Response> {
  const b = (body && typeof body === 'object' ? body : {}) as { urls?: unknown; call?: unknown };
  const urls = (Array.isArray(b.urls) ? b.urls : []).slice(0, 6).map(openUrl).filter((u): u is string => u !== null);
  if (!urls.length) return json(rpcError(null, -32600, 'Invalid request'), 400);
  return answer(urls, b.call, true);
}

export function gaslessOff(): Response {
  return json(rpcError(null, -32005, 'Free network fees are off right now'), 503);
}

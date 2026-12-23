import { out } from '../out';
import { json } from '../api';

const RPC: Record<number, string[]> = {
  1: ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org'],
  56: ['https://bsc-dataseed.bnbchain.org', 'https://bsc-rpc.publicnode.com'],
  137: ['https://polygon-bor-rpc.publicnode.com', 'https://polygon.drpc.org'],
  8453: ['https://base-rpc.publicnode.com', 'https://mainnet.base.org', 'https://base.drpc.org'],
  42161: ['https://arbitrum-one-rpc.publicnode.com', 'https://arb1.arbitrum.io/rpc', 'https://arbitrum.drpc.org'],
  10: ['https://optimism-rpc.publicnode.com', 'https://mainnet.optimism.io', 'https://optimism.drpc.org'],
  43114: ['https://avalanche-c-chain-rpc.publicnode.com', 'https://api.avax.network/ext/bc/C/rpc', 'https://avalanche.drpc.org'],
  59144: ['https://rpc.linea.build', 'https://linea-rpc.publicnode.com', 'https://linea.drpc.org'],
  324: ['https://mainnet.era.zksync.io', 'https://zksync.drpc.org'],
  534352: ['https://rpc.scroll.io', 'https://scroll.drpc.org'],
  5000: ['https://rpc.mantle.xyz', 'https://mantle-rpc.publicnode.com', 'https://mantle.drpc.org'],
  81457: ['https://rpc.blast.io', 'https://blast-rpc.publicnode.com', 'https://blast.drpc.org'],
  204: ['https://opbnb-mainnet-rpc.bnbchain.org', 'https://opbnb-rpc.publicnode.com', 'https://opbnb.drpc.org'],
  146: ['https://rpc.soniclabs.com', 'https://sonic.drpc.org'],
  100: ['https://rpc.gnosischain.com', 'https://gnosis-rpc.publicnode.com', 'https://gnosis.drpc.org'],
  42220: ['https://forno.celo.org', 'https://celo.drpc.org'],
  25: ['https://evm.cronos.org', 'https://cronos-evm-rpc.publicnode.com', 'https://cronos.drpc.org'],
  130: ['https://mainnet.unichain.org', 'https://unichain-rpc.publicnode.com', 'https://unichain.drpc.org'],
  80094: ['https://rpc.berachain.com', 'https://berachain-rpc.publicnode.com', 'https://berachain.drpc.org'],
  1329: ['https://evm-rpc.sei-apis.com', 'https://sei.drpc.org'],
  999: ['https://rpc.hyperliquid.xyz/evm'],
  143: ['https://rpc.monad.xyz', 'https://monad-mainnet.drpc.org'],
  9745: ['https://rpc.plasma.to', 'https://plasma.drpc.org'],
  2222: ['https://evm.kava.io', 'https://kava-evm-rpc.publicnode.com', 'https://kava.drpc.org'],
  1284: ['https://rpc.api.moonbeam.network', 'https://moonbeam-rpc.publicnode.com', 'https://moonbeam.drpc.org'],
  1088: ['https://andromeda.metis.io/?owner=1088', 'https://metis.drpc.org'],
  34443: ['https://mainnet.mode.network', 'https://mode.drpc.org'],
  169: ['https://pacific-rpc.manta.network/http', 'https://manta-pacific.drpc.org'],
  7777777: ['https://rpc.zora.energy', 'https://zora.drpc.org'],
  167000: ['https://rpc.mainnet.taiko.xyz', 'https://taiko.drpc.org'],
  57073: ['https://rpc-gel.inkonchain.com', 'https://ink-rpc.publicnode.com', 'https://ink.drpc.org'],
  1868: ['https://rpc.soneium.org', 'https://soneium.drpc.org'],
  480: ['https://worldchain-mainnet.g.alchemy.com/public', 'https://worldchain.drpc.org'],
  2741: ['https://api.mainnet.abs.xyz', 'https://abstract.drpc.org'],
  2020: ['https://api.roninchain.com/rpc', 'https://ronin.drpc.org'],
  33139: ['https://rpc.apechain.com/http', 'https://apechain.drpc.org'],
  8217: ['https://public-en.node.kaia.io', 'https://klaytn.drpc.org'],
  250: ['https://rpcapi.fantom.network', 'https://rpc.fantom.network', 'https://fantom.drpc.org'],
};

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

async function post(url: string, payload: unknown): Promise<unknown> {
  const r = await out(url, { json: payload, timeout: 15000, maxChars: 2 * 1024 * 1024 });
  if (!r.ok) throw new Error(`upstream ${r.status}`);
  return JSON.parse(r.text) as unknown;
}

async function forward(urls: string[], payload: unknown): Promise<unknown> {
  let last: unknown = null;
  for (const url of urls) {
    try {
      const data = await post(url, payload);
      if (Array.isArray(payload) && !Array.isArray(data)) throw new Error('bad batch reply');
      if (!Array.isArray(payload) && (!data || typeof data !== 'object' || Array.isArray(data))) throw new Error('bad reply');
      return data;
    } catch (err) {
      last = err;
    }
  }
  throw last instanceof Error ? last : new Error('no upstream');
}

export async function evmRpc(chainId: number, body: unknown): Promise<Response> {
  const urls = evmUpstreams(chainId);
  if (!urls.length) return json(rpcError(null, -32004, 'Network not available'), 404);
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
    const single = (i: number) => forward(urls, one(i)).catch(() => rpcError(i, -32603, NO_ANSWER));
    let replies: unknown[];
    if (todo.length === 1) replies = await Promise.all(todo.map(single));
    else {
      try {
        replies = (await forward(urls, todo.map(one))) as unknown[];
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

export function gaslessOff(): Response {
  return json(rpcError(null, -32005, 'Free network fees are off right now'), 503);
}

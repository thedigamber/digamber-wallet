import { AbiCoder, getAddress, id as topicOf, toQuantity } from 'ethers';
import { assetKey, knownAsset, loadCatalog, nativeOf, type Asset } from '../chain/assets';
import { readToken } from '../chain/engine';
import { provider } from '../chain/rpc';
import { isUnlimited, type Permission } from './decode';

export interface CoinChange {
  token: string | null;
  asset: Asset | null;
  delta: bigint;
}

export interface ItemChange {
  token: string;
  name: string;
  count: number;
  out: boolean;
}

export interface Effects {
  coins: CoinChange[];
  items: ItemChange[];
  grants: Permission[];
  everything: Array<{ token: string; spender: string }>;
}

interface Log {
  address?: unknown;
  topics?: unknown;
  data?: unknown;
}

const T_TRANSFER = topicOf('Transfer(address,address,uint256)');
const T_APPROVAL = topicOf('Approval(address,address,uint256)');
const T_ALL = topicOf('ApprovalForAll(address,address,bool)');
const T_ONE = topicOf('TransferSingle(address,address,address,uint256,uint256)');
const T_MANY = topicOf('TransferBatch(address,address,address,uint256[],uint256[])');
const T_WRAP = topicOf('Deposit(address,uint256)');
const T_UNWRAP = topicOf('Withdrawal(address,uint256)');
const NATIVE = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const coder = AbiCoder.defaultAbiCoder();

function party(topic: string): string {
  return getAddress(`0x${topic.slice(26)}`);
}

export interface Tally {
  coins: Map<string, bigint>;
  items: Map<string, { token: string; count: number; out: boolean }>;
  grants: Map<string, Permission>;
  everything: Map<string, { token: string; spender: string }>;
}

export function tally(logs: Log[], me: string): Tally {
  const own = getAddress(me);
  const t: Tally = { coins: new Map(), items: new Map(), grants: new Map(), everything: new Map() };
  const coin = (token: string, amount: bigint) => t.coins.set(token, (t.coins.get(token) ?? 0n) + amount);
  const item = (token: string, count: number, out: boolean) => {
    const k = `${token}:${out}`;
    t.items.set(k, { token, out, count: (t.items.get(k)?.count ?? 0) + count });
  };
  for (const log of logs) {
    if (typeof log.address !== 'string' || !Array.isArray(log.topics) || typeof log.topics[0] !== 'string') continue;
    const topics = log.topics as string[];
    const data = typeof log.data === 'string' ? log.data : '0x';
    try {
      const token = log.address.toLowerCase() === NATIVE ? NATIVE : getAddress(log.address);
      if (topics[0] === T_TRANSFER && topics.length === 3) {
        const from = party(topics[1]);
        const to = party(topics[2]);
        if (from === to) continue;
        const amount = BigInt(data.slice(0, 66));
        if (from === own) coin(token, -amount);
        if (to === own) coin(token, amount);
      } else if (topics[0] === T_TRANSFER && topics.length === 4) {
        const from = party(topics[1]);
        const to = party(topics[2]);
        if (from === own && to !== own) item(token, 1, true);
        if (to === own && from !== own) item(token, 1, false);
      } else if ((topics[0] === T_ONE || topics[0] === T_MANY) && topics.length === 4) {
        const from = party(topics[2]);
        const to = party(topics[3]);
        const count = topics[0] === T_ONE ? 1 : (coder.decode(['uint256[]', 'uint256[]'], data)[0] as bigint[]).length;
        if (from === own && to !== own) item(token, count, true);
        if (to === own && from !== own) item(token, count, false);
      } else if (topics[0] === T_WRAP && topics.length === 2 && party(topics[1]) === own) {
        coin(token, BigInt(data.slice(0, 66)));
      } else if (topics[0] === T_UNWRAP && topics.length === 2 && party(topics[1]) === own) {
        coin(token, -BigInt(data.slice(0, 66)));
      } else if (topics[0] === T_APPROVAL && topics.length === 3 && party(topics[1]) === own) {
        const spender = party(topics[2]);
        const amount = BigInt(data.slice(0, 66));
        const k = `${token}:${spender}`;
        if (amount === 0n) t.grants.delete(k);
        else t.grants.set(k, { token, spender, amount: isUnlimited(amount) ? null : amount, until: null });
      } else if (topics[0] === T_ALL && topics.length === 3 && party(topics[1]) === own) {
        const spender = party(topics[2]);
        const k = `${token}:${spender}`;
        if (BigInt(data.slice(0, 66)) === 0n) t.everything.delete(k);
        else t.everything.set(k, { token, spender });
      }
    } catch {
      continue;
    }
  }
  return t;
}

const read = new Map<string, Promise<Asset | null>>();

export function tokenAsset(net: string, token: string | null): Promise<Asset | null> {
  if (token === null || token === NATIVE) return Promise.resolve(nativeOf(net));
  const key = assetKey({ net, address: token });
  let p = read.get(key);
  if (!p) {
    p = (async () => {
      const own = knownAsset(key);
      if (own) return own;
      const listed = (await loadCatalog(net)).find((a) => assetKey(a) === key);
      if (listed) return listed;
      return readToken(net, token).catch(() => null);
    })();
    read.set(key, p);
    p.then((a) => a || read.delete(key));
  }
  return p;
}

export interface Preview {
  effects: Effects;
  reverted: boolean;
}

export async function previewEvm(call: { chainId: number; from: string; to: string | null; value: bigint; data: string }): Promise<Preview | null> {
  let raw: unknown;
  try {
    raw = await provider(call.chainId).send('eth_simulateV1', [
      { blockStateCalls: [{ calls: [{ from: call.from, ...(call.to ? { to: call.to } : {}), value: toQuantity(call.value), ...(call.data !== '0x' ? { data: call.data } : {}) }] }], traceTransfers: true, validation: false },
      'latest',
    ]);
  } catch {
    return null;
  }
  const first = Array.isArray(raw) ? (raw[0] as { calls?: Array<{ status?: unknown; logs?: unknown }> } | undefined) : undefined;
  const result = first?.calls?.[0];
  if (!result) return null;
  if (result.status !== '0x1') return { effects: { coins: [], items: [], grants: [], everything: [] }, reverted: true };
  const t = tally(Array.isArray(result.logs) ? (result.logs as Log[]) : [], call.from);
  const coins: CoinChange[] = [];
  for (const [token, delta] of t.coins) {
    if (delta === 0n) continue;
    const asset = await tokenAsset(String(call.chainId), token);
    coins.push({ token: token === NATIVE ? null : token, asset, delta });
  }
  coins.sort((a, b) => (a.delta < 0n ? 0 : 1) - (b.delta < 0n ? 0 : 1));
  const items: ItemChange[] = [...t.items.values()].map((i) => ({ token: i.token, name: 'NFT', count: i.count, out: i.out }));
  return { effects: { coins, items, grants: [...t.grants.values()], everything: [...t.everything.values()] }, reverted: false };
}

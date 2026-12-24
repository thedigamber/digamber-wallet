import { loadCatalog, type Asset } from '../../chain/assets';
import { bech } from '../../chain/more/addr';
import { concat, hex, unb64, unhex, utf8, type Bytes } from '../../chain/more/bin';
import { edPub, edSign, keccak_256 } from '../../chain/more/crypt';
import { mvxAddressOf, mvxKey } from '../../chain/more/mvx';
import { SendError } from '../../chain/types';
import { bad, blank, coinOf, feeOf, first, mineOnly, obj, plainText, shown, str, unknownMethod, withKey } from './common';
import type { Caution, Ctx, Line, Moved, OtherAsk, Speaker } from './types';

interface Tx {
  bytes: Bytes;
  value: bigint;
  receiver: string;
  data: string;
  cost: bigint;
  relayer: string | null;
}

export function mvxBytes(o: Record<string, unknown>): Bytes {
  const n = (v: unknown, name: string): number => {
    const x = Number(v);
    if (!Number.isSafeInteger(x) || x < 0) throw bad(`The ${name} is not valid.`);
    return x;
  };
  const text = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
  const value = str(o.value ?? '0');
  if (!/^\d{1,40}$/.test(value)) throw bad('The amount is not valid.');
  return utf8(
    JSON.stringify({
      nonce: n(o.nonce, 'nonce'),
      value,
      receiver: str(o.receiver),
      sender: str(o.sender),
      senderUsername: text(o.senderUsername),
      receiverUsername: text(o.receiverUsername),
      gasPrice: n(o.gasPrice, 'gas price'),
      gasLimit: n(o.gasLimit, 'gas limit'),
      data: text(o.data),
      chainID: str(o.chainID),
      version: n(o.version ?? 1, 'version'),
      options: o.options ? n(o.options, 'options') : undefined,
      guardian: text(o.guardian),
      relayer: text(o.relayer),
    }),
  );
}

function readTx(v: unknown, c: Ctx): Tx {
  const o = obj(v);
  mineOnly(str(o.sender), c.me);
  if (o.sender !== c.me) throw bad('The transaction is for another address.', 'The app sent a transaction for another MultiversX address.');
  if (str(o.chainID) !== '1') throw bad('The transaction is for another network.', 'The app sent a transaction for a MultiversX test network.');
  if (o.guardian) throw bad('Guarded accounts are not supported.', 'This account is protected by a guardian, which this wallet does not support yet.');
  try {
    mvxKey(str(o.receiver));
  } catch {
    throw bad('The receiving address is not valid.', 'The app gave an address that is not a MultiversX address.');
  }
  const bytes = mvxBytes(o);
  let data = '';
  try {
    data = typeof o.data === 'string' && o.data ? new TextDecoder('utf-8', { fatal: true }).decode(unb64(o.data)) : '';
  } catch {
    throw bad('The transaction could not be read.', 'The app sent a MultiversX transaction that could not be read.');
  }
  const base = BigInt(50_000 + 1_500 * utf8(data).length);
  const limit = BigInt(Number(o.gasLimit));
  const price = BigInt(Number(o.gasPrice));
  const cost = limit > base ? base * price + ((limit - base) * price) / 100n : limit * price;
  return { bytes: (Number(o.options ?? 0) & 1 && Number(o.version ?? 1) > 1 ? keccak_256(bytes) : bytes) as Bytes, value: BigInt(str(o.value ?? '0')), receiver: str(o.receiver), data, cost, relayer: str(o.relayer) || null };
}

const num = (t: string | undefined): bigint => (t ? BigInt(`0x${t}`) : 0n);
const name = (t: string | undefined): string => (t && /^([0-9a-f]{2})+$/i.test(t) ? (plainText(unhex(t.toLowerCase())) ?? t) : (t ?? ''));

interface Given {
  token: string;
  nonce: bigint;
  amount: bigint;
}

export function mvxTransfers(data: string, receiver: string): { list: Given[]; to: string; next: string | null } | null {
  const p = data.split('@');
  if (p.slice(1).some((x) => !/^([0-9a-f]{2})*$/i.test(x))) return null;
  const who = (t: string | undefined) => (t && t.length === 64 ? bech('erd', unhex(t.toLowerCase())) : receiver);
  if (p[0] === 'ESDTTransfer') return { list: [{ token: name(p[1]), nonce: 0n, amount: num(p[2]) }], to: receiver, next: p[3] === undefined ? null : name(p[3]) };
  if (p[0] === 'ESDTNFTTransfer') return { list: [{ token: name(p[1]), nonce: num(p[2]), amount: num(p[3]) }], to: who(p[4]), next: p[5] === undefined ? null : name(p[5]) };
  if (p[0] === 'MultiESDTNFTTransfer') {
    const n = Number(num(p[2]));
    if (!n || n > 100 || p.length < 3 + n * 3) return null;
    const list = Array.from({ length: n }, (_, i) => ({ token: name(p[3 + i * 3]), nonce: num(p[4 + i * 3]), amount: num(p[5 + i * 3]) }));
    return { list, to: who(p[1]), next: p[3 + n * 3] === undefined ? null : name(p[3 + n * 3]) };
  }
  return null;
}

async function assetOf(c: Ctx, id: string): Promise<Asset> {
  const known = (await loadCatalog('egld')).find((a) => a.address === id);
  if (known) return known;
  const { readToken } = await import('../../chain/engine');
  return readToken(c.net.id, id).catch(() => ({ net: 'egld', address: id, symbol: id.split('-')[0], name: id, decimals: 0 }));
}

const isContract = (address: string): boolean => mvxKey(address).slice(0, 8).every((x) => x === 0);

async function present(list: Tx[], c: Ctx, many: boolean): Promise<OtherAsk> {
  const sums = new Map<string, bigint>();
  const lines: Line[] = [];
  const cautions: Caution[] = [];
  const to = new Set<string>();
  let cost = 0n;
  const add = (id: string, n: bigint) => sums.set(id, (sums.get(id) ?? 0n) + n);
  const warn = (text: string, accept = true) => {
    if (!cautions.some((x) => x.text === text)) cautions.push({ accept, text });
  };
  const act = (at: string, what: string) => {
    lines.push({ label: 'Action', value: shown(what.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase(), 80) }, { label: 'Contract', value: at, mono: true });
    warn('The wallet cannot check what this contract does. Go on only if you trust this app.', false);
  };
  for (const t of list) {
    if (!t.relayer) cost += t.cost;
    else lines.push({ label: 'Fee paid by', value: t.relayer, mono: true });
    if (t.receiver !== c.me) add('', -t.value);
    if (/^(SetGuardian|GuardAccount)\b/.test(t.data)) throw bad('Guardians are not supported.', 'This would let someone else hold back your payments, so it was refused.');
    const moved = mvxTransfers(t.data, t.receiver);
    if (moved) {
      for (const g of moved.list) {
        if (moved.to === c.me) continue;
        if (g.token === 'EGLD-000000') add('', -g.amount);
        else if (g.nonce === 0n) add(g.token, -g.amount);
        else lines.push({ label: 'You give', value: `${g.amount} of ${g.token}-${g.nonce.toString(16).padStart(2, '0')}` });
      }
      if (moved.next) act(moved.to, moved.next);
      else if (moved.to !== c.me) to.add(moved.to);
      continue;
    }
    if (isContract(t.receiver)) {
      act(t.receiver, t.data.split('@')[0] || 'send');
      continue;
    }
    if (t.receiver !== c.me) to.add(t.receiver);
    if (t.data) lines.push({ label: 'Note', value: shown(t.data, 300) });
    if (/^[A-Za-z]+@/.test(t.data) && t.receiver === c.me) warn('This changes something on your account that the wallet cannot explain.');
  }
  const moves: Moved[] = [];
  for (const [id, delta] of sums) if (delta !== 0n) moves.push({ asset: id ? await assetOf(c, id) : coinOf(c.net), delta });
  if (list.length > 1) lines.unshift({ label: 'Transactions', value: `${list.length} to sign` });
  return blank(c, 'tx', {
    moves,
    to: to.size === 1 ? [...to][0] : null,
    lines: lines.slice(0, 14),
    cautions,
    fee: cost > 0n ? feeOf(c.net, cost, true) : null,
    raw: list.map((t) => t.data || 'No data').join('\n').slice(0, 8000),
    go: (session) =>
      withKey(session, 'egld', (secret) => {
        if (mvxAddressOf(edPub(secret)) !== c.me) throw new SendError('FAILED', 'This wallet cannot sign for that address.');
        const signatures = list.map((t) => ({ signature: hex(edSign(t.bytes, secret)) }));
        return { result: many ? { signatures } : signatures[0], hash: null };
      }),
  });
}

export function mvxTextHash(text: Uint8Array): Bytes {
  return keccak_256(concat(utf8('\x17Elrond Signed Message:\n'), utf8(String(text.length)), text)) as Bytes;
}

export const speaker: Speaker = {
  read: async (method, params, c) => {
    const p = first(params);
    const text = (body: string, seen: string, lines: Line[] = []): OtherAsk =>
      blank(c, 'message', {
        text: shown(seen),
        lines,
        go: (session) => withKey(session, 'egld', (secret) => ({ result: { signature: hex(edSign(mvxTextHash(utf8(body)), secret)) }, hash: null })),
      });
    switch (method) {
      case 'mvx_signTransaction':
        return present([readTx(p.transaction, c)], c, false);
      case 'mvx_signTransactions': {
        const list = Array.isArray(p.transactions) ? p.transactions : [];
        if (!list.length || list.length > 50) throw bad('Send between 1 and 50 transactions.');
        return present(list.map((t) => readTx(t, c)), c, true);
      }
      case 'mvx_signMessage':
        mineOnly(p.address, c.me);
        if (typeof p.message !== 'string' || !p.message) throw bad('The message must be text.');
        return text(p.message, p.message);
      case 'mvx_signLoginToken':
      case 'mvx_signNativeAuthToken': {
        mineOnly(p.address, c.me);
        const token = str(p.token);
        if (!/^[\x21-\x7e]{1,2000}$/.test(token)) throw bad('The sign-in code is not valid.');
        return { ...text(`${c.me}${token}${method === 'mvx_signLoginToken' ? '{}' : ''}`, `Sign in with this wallet.\n\nCode: ${token}`), title: 'signIn' };
      }
      default:
        throw unknownMethod();
    }
  },
};

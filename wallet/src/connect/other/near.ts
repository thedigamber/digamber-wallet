import { base58 } from '@scure/base';
import { rpc } from '../../net/svc';
import { loadCatalog, type Asset } from '../../chain/assets';
import { formatAmount } from '../../chain/format';
import { Pack, b64, concat, utf8, type Bytes } from '../../chain/more/bin';
import { refused } from '../../chain/more/common';
import { edPub, edSign, sha256 } from '../../chain/more/crypt';
import { SendError } from '../../chain/types';
import { UNREADABLE, bad, blank, bytesOf, coinOf, feeOf, first, mineOnly, obj, shown, str, unknownMethod, whole, withKey } from './common';
import type { Caution, Ctx, Line, Moved, OtherAsk, Speaker } from './types';

type Action =
  | { kind: 'transfer'; amount: bigint }
  | { kind: 'call'; method: string; args: Uint8Array; gas: bigint; deposit: bigint }
  | { kind: 'addKey'; key: string; receiver: string | null; methods: string[]; allowance: bigint | null }
  | { kind: 'dropKey'; key: string }
  | { kind: 'other'; name: string };

interface Tx {
  raw: Bytes;
  signer: string;
  key: string;
  receiver: string;
  actions: Action[];
}

const NAMES = ['Create an account', 'Publish a contract', '', '', 'Stake', '', '', 'Close the account'];
const GAS_PRICE = 100_000_000n;
const ALLOWANCE = 250_000_000_000_000_000_000_000n;

class In {
  at = 0;
  constructor(readonly b: Uint8Array) {}
  take(n: number): Bytes {
    if (this.at + n > this.b.length) throw new Error('End of data');
    const v = this.b.slice(this.at, this.at + n) as Bytes;
    this.at += n;
    return v;
  }
  num(n: number): bigint {
    return this.take(n).reduceRight((s, x) => (s << 8n) | BigInt(x), 0n);
  }
  u8(): number {
    return this.take(1)[0];
  }
  blob(): Bytes {
    return this.take(Number(this.num(4)));
  }
  str(): string {
    return new TextDecoder().decode(this.blob());
  }
  key(): string {
    const kind = this.u8();
    if (kind > 1) throw new Error('Unknown key');
    return `${kind ? 'secp256k1' : 'ed25519'}:${base58.encode(this.take(kind ? 64 : 32))}`;
  }
}

export function readNear(raw: Uint8Array): Tx {
  const r = new In(raw);
  const signer = r.str();
  const key = r.key();
  r.num(8);
  const receiver = r.str();
  r.take(32);
  const n = Number(r.num(4));
  if (!n || n > 100) throw new Error('Unknown size');
  const actions: Action[] = [];
  for (let i = 0; i < n; i += 1) {
    const kind = r.u8();
    if (kind === 3) actions.push({ kind: 'transfer', amount: r.num(16) });
    else if (kind === 2) actions.push({ kind: 'call', method: r.str(), args: r.blob(), gas: r.num(8), deposit: r.num(16) });
    else if (kind === 5) {
      const added = r.key();
      r.num(8);
      const full = r.u8();
      if (full > 1) throw new Error('Unknown permission');
      if (full === 1) actions.push({ kind: 'addKey', key: added, receiver: null, methods: [], allowance: null });
      else {
        const allowance = r.u8() ? r.num(16) : null;
        const to = r.str();
        const methods = Array.from({ length: Number(r.num(4)) }, () => r.str());
        actions.push({ kind: 'addKey', key: added, receiver: to, methods, allowance });
      }
    } else if (kind === 6) actions.push({ kind: 'dropKey', key: r.key() });
    else {
      actions.push({ kind: 'other', name: NAMES[kind] || 'Unknown step' });
      return { raw: raw.slice() as Bytes, signer, key, receiver, actions };
    }
  }
  if (r.at !== raw.length) throw new Error('Too long');
  return { raw: raw.slice() as Bytes, signer, key, receiver, actions };
}

function keyBytes(text: string): Bytes {
  const [kind, body] = text.includes(':') ? text.split(':') : ['ed25519', text];
  const b = base58.decode(body ?? '');
  if ((kind !== 'ed25519' || b.length !== 32) && (kind !== 'secp256k1' || b.length !== 64)) throw new Error('Unknown key');
  return concat([kind === 'ed25519' ? 0 : 1], b);
}

function pack(p: Pack, t: string): Pack {
  const b = utf8(t);
  return p.u32(b.length).raw(b);
}

function encodeAction(v: unknown): Bytes {
  const o = obj(v);
  const pick = (name: string, old: string): Record<string, unknown> | null => (o.type === name ? obj(o.params) : o[old] !== undefined ? obj(o[old]) : null);
  const p = new Pack();
  const pay = pick('Transfer', 'transfer');
  if (pay) return p.u8(3).u128(whole(pay.deposit)).done();
  const call = pick('FunctionCall', 'functionCall');
  if (call) {
    const a = call.args;
    const raw = a instanceof Uint8Array || Array.isArray(a) || (obj(a).type === 'Buffer' && Array.isArray(obj(a).data)) ? bytesOf(a) : utf8(typeof a === 'string' ? a : JSON.stringify(a ?? {}));
    pack(p.u8(2), str(call.methodName)).u32(raw.length).raw(raw);
    return p.u64(whole(call.gas ?? '30000000000000', 'gas')).u128(whole(call.deposit ?? '0')).done();
  }
  const add = pick('AddKey', 'addKey');
  if (add) {
    const may = obj(add.accessKey).permission;
    const f = obj(obj(may).functionCall ?? may);
    if (typeof may === 'string' || !str(f.receiverId)) throw new Error('Full keys are not allowed');
    p.u8(5).raw(keyBytes(str(add.publicKey))).u64(0).u8(0);
    if (f.allowance === undefined || f.allowance === null) p.u8(1).u128(ALLOWANCE);
    else p.u8(1).u128(whole(f.allowance));
    pack(p, str(f.receiverId));
    const methods = (Array.isArray(f.methodNames) ? f.methodNames : []).map(str);
    p.u32(methods.length);
    methods.forEach((m) => pack(p, m));
    return p.done();
  }
  const drop = pick('DeleteKey', 'deleteKey');
  if (drop) return p.u8(6).raw(keyBytes(str(drop.publicKey))).done();
  throw new Error('Unknown step');
}

interface Now {
  nonce: bigint;
  block: Bytes;
}

async function nowOf(c: Ctx, pub: Uint8Array): Promise<Now> {
  const r = await rpc<{ nonce?: number; block_hash?: string }>('near', 'query', { request_type: 'view_access_key', finality: 'final', account_id: c.me, public_key: `ed25519:${base58.encode(pub)}` }).catch(() => null);
  if (typeof r?.nonce !== 'number' || !r.block_hash) throw bad('The account is not on the network yet.', `Send a little ${c.net.symbol} to this wallet first.`);
  return { nonce: BigInt(r.nonce), block: base58.decode(r.block_hash) as Bytes };
}

function build(c: Ctx, pub: Uint8Array, now: Now, step: number, receiver: string, actions: Bytes[]): Bytes {
  const p = pack(new Pack(), c.me).u8(0).raw(pub).u64(now.nonce + BigInt(step));
  pack(p, receiver).raw(now.block).u32(actions.length);
  actions.forEach((a) => p.raw(a));
  return p.done();
}

async function tokenOf(id: string): Promise<Asset | null> {
  const listed = (await loadCatalog('near')).find((a) => a.address === id);
  if (listed) return listed;
  const { readToken } = await import('../../chain/engine');
  return readToken('near', id).catch(() => null);
}

const QUIET = new Set(['storage_deposit', 'near_deposit', 'register', 'claim', 'vote']);

async function present(list: Tx[], c: Ctx, own: string, send: boolean, answer: (signed: Bytes[], hashes: string[]) => unknown): Promise<OtherAsk> {
  const sums = new Map<string, { asset: Asset; delta: bigint }>();
  const lines: Line[] = [];
  const cautions: Caution[] = [];
  let to: string | null = null;
  let gas = 0n;
  const move = (key: string, asset: Asset, delta: bigint) => sums.set(key, { asset, delta: (sums.get(key)?.delta ?? 0n) + delta });
  const warn = (x: Caution) => {
    if (!cautions.some((y) => y.text === x.text)) cautions.push(x);
  };
  const coin = coinOf(c.net);
  for (const t of list) {
    if (t.signer !== c.me || t.key !== own) throw bad('The transaction is for another account.', 'The app sent a transaction for another NEAR account.');
    gas += 450_000_000_000n;
    for (const a of t.actions) {
      if (a.kind === 'transfer') {
        if (t.receiver !== c.me) {
          move('', coin, -a.amount);
          to ??= t.receiver;
        }
      } else if (a.kind === 'call') {
        gas += a.gas;
        if (a.deposit > 1n) move('', coin, -a.deposit);
        let args: Record<string, unknown> = {};
        try {
          args = obj(JSON.parse(new TextDecoder().decode(a.args)));
        } catch {
          args = {};
        }
        if ((a.method === 'ft_transfer' || a.method === 'ft_transfer_call') && /^\d{1,50}$/.test(str(args.amount))) {
          const token = await tokenOf(t.receiver);
          if (token) move(t.receiver, token, -BigInt(str(args.amount)));
          else lines.push({ label: 'Sends', value: `${str(args.amount)} units of ${t.receiver}` });
          to ??= str(args.receiver_id) || null;
        } else if (/^nft_(transfer|transfer_call|approve)$/.test(a.method)) {
          lines.push({ label: a.method === 'nft_approve' ? 'Lets another account take' : 'Sends an NFT', value: shown(str(args.token_id) || 'NFT', 80) }, { label: 'To', value: shown(str(args.receiver_id ?? args.account_id), 80), mono: true });
          warn({ accept: a.method === 'nft_approve', text: a.method === 'nft_approve' ? 'This lets another account move this NFT.' : 'This gives away an NFT.' });
        } else {
          if (a.method === 'near_deposit' && t.receiver === 'wrap.near') {
            const w = await tokenOf('wrap.near');
            if (w) move('wrap.near', w, a.deposit);
          } else if (a.method === 'near_withdraw' && t.receiver === 'wrap.near' && /^\d{1,40}$/.test(str(args.amount))) {
            const w = await tokenOf('wrap.near');
            if (w) move('wrap.near', w, -BigInt(str(args.amount)));
            move('', coin, BigInt(str(args.amount)));
          } else if (!QUIET.has(a.method)) warn({ accept: false, text: 'The wallet cannot check what this contract does. Go on only if you trust this app.' });
          lines.push({ label: 'Action', value: shown(a.method.replace(/_/g, ' '), 80) }, { label: 'Contract', value: t.receiver, mono: true });
        }
      } else if (a.kind === 'addKey') {
        if (a.receiver === null) throw bad('Full access keys are not allowed.', 'This would give someone full control of your NEAR account, so it was refused.');
        lines.push({ label: 'New key for', value: a.receiver, mono: true });
        if (a.allowance !== null) lines.push({ label: 'It can use', value: `Up to ${formatAmount(a.allowance, c.net.decimals)} ${c.net.symbol} in fees` });
        warn({ accept: false, text: `This lets the app use ${a.receiver} without asking you each time. It cannot send your coins with this key.` });
      } else if (a.kind === 'dropKey') {
        if (a.key === own) throw bad('The main key cannot be removed.', 'This would lock you out of your NEAR account, so it was refused.');
        lines.push({ label: 'Removes a key', value: a.key, mono: true });
      } else {
        if (a.name === 'Close the account' || a.name === 'Publish a contract') throw bad('This step is not allowed.', 'This would hand over or close your NEAR account, so it was refused.');
        lines.push({ label: 'Action', value: a.name });
        warn(UNREADABLE);
      }
    }
  }
  const moves: Moved[] = [...sums.values()].filter((x) => x.delta !== 0n);
  return blank(c, 'tx', {
    send,
    moves,
    to: list.length === 1 ? to : null,
    lines: lines.slice(0, 14),
    fee: feeOf(c.net, gas * GAS_PRICE, true),
    cautions,
    raw: list.map((t) => b64(t.raw)).join('\n'),
    go: (session) =>
      withKey(session, 'near', async (secret) => {
        const pub = edPub(secret);
        if (`ed25519:${base58.encode(pub)}` !== own) throw new SendError('FAILED', 'This wallet cannot sign for that address.');
        const signed: Bytes[] = [];
        const hashes: string[] = [];
        const answers: unknown[] = [];
        for (const t of list) {
          const digest = sha256(t.raw);
          const s = concat(t.raw, [0], edSign(digest, secret));
          signed.push(s);
          hashes.push(base58.encode(digest));
          if (send) {
            try {
              answers.push(await rpc('near', 'send_tx', { signed_tx_base64: b64(s), wait_until: 'EXECUTED_OPTIMISTIC' }, '/', 40_000));
            } catch (err) {
              if (answers.length) throw new SendError('FAILED', 'Only some of the steps went through. Check your activity before you try again.');
              throw refused(err);
            }
          }
        }
        return { result: send ? answer(answers as never, hashes) : answer(signed, hashes), hash: hashes[hashes.length - 1] };
      }),
  });
}

function readAll(v: unknown[]): Tx[] {
  try {
    return v.map((x) => readNear(bytesOf(x)));
  } catch {
    throw bad('The transaction could not be read.', 'The app sent a NEAR transaction that could not be read.');
  }
}

function encoded(v: unknown): boolean {
  const o = obj(v);
  return Array.isArray(v) || v instanceof Uint8Array || typeof v === 'string' || Array.isArray(o.data) || (Object.keys(o).length > 0 && Object.keys(o).every((k) => /^\d+$/.test(k)));
}

async function made(list: unknown[], c: Ctx): Promise<Tx[]> {
  if (list.every(encoded)) return readAll(list);
  const pub = await c.pub();
  const now = await nowOf(c, pub);
  try {
    return list.map((x, i) => {
      const o = obj(x);
      mineOnly(o.signerId, c.me);
      return readNear(build(c, pub, now, i + 1, str(o.receiverId), (Array.isArray(o.actions) ? o.actions : []).map(encodeAction)));
    });
  } catch (e) {
    throw e instanceof Error && /Full keys/.test(e.message) ? bad('Full access keys are not allowed.', 'This would give someone full control of your NEAR account, so it was refused.') : bad('The transaction could not be read.', 'The app sent a NEAR transaction that could not be read.');
  }
}

export function nearTextHash(o: { message: string; nonce: Uint8Array; recipient: string; callbackUrl?: string | null }): Bytes {
  const p = pack(new Pack().u32(2_147_484_061), o.message).raw(o.nonce);
  pack(p, o.recipient);
  if (o.callbackUrl) pack(p.u8(1), o.callbackUrl);
  else p.u8(0);
  return sha256(p.done()) as Bytes;
}

export const speaker: Speaker = {
  quiet: (method, c) => (method === 'near_getAccounts' ? c.pub().then((pub) => [{ accountId: c.me, publicKey: `ed25519:${base58.encode(pub)}` }]) : null),
  read: async (method, params, c) => {
    const p = first(params);
    const pub = await c.pub();
    const own = `ed25519:${base58.encode(pub)}`;
    const one = (signed: Bytes[]) => Array.from(signed[0]);
    switch (method) {
      case 'near_signTransaction':
        return present(readAll([p.transaction]), c, own, false, one);
      case 'near_signTransactions': {
        const list = Array.isArray(p.transactions) ? p.transactions : [];
        if (!list.length || list.length > 10) throw bad('Send between 1 and 10 transactions.');
        return present(readAll(list), c, own, false, (signed) => signed.map((x) => Array.from(x)));
      }
      case 'near_signAndSendTransaction':
        return present(await made([p.transaction ?? p], c), c, own, true, (answers) => (answers as unknown[])[0]);
      case 'near_signAndSendTransactions': {
        const list = Array.isArray(p.transactions) ? p.transactions : [];
        if (!list.length || list.length > 10) throw bad('Send between 1 and 10 transactions.');
        return present(await made(list, c), c, own, true, (answers) => answers);
      }
      case 'near_signIn':
      case 'near_signOut': {
        const may = obj(p.permission);
        const keys = (Array.isArray(p.accounts) ? p.accounts : []).map(obj).filter((a) => a.accountId === c.me && str(a.publicKey) !== own);
        if (!keys.length || keys.length > 5) throw bad('This wallet does not hold the requested account.');
        const actions = keys.map((k) => (method === 'near_signIn' ? { type: 'AddKey', params: { publicKey: k.publicKey, accessKey: { permission: { receiverId: may.receiverId, methodNames: may.methodNames } } } } : { type: 'DeleteKey', params: { publicKey: k.publicKey } }));
        return present(await made([{ signerId: c.me, receiverId: c.me, actions }], c), c, own, true, () => null);
      }
      case 'near_signMessage': {
        mineOnly(p.accountId, c.me);
        const nonce = bytesOf(p.nonce);
        const recipient = str(p.recipient);
        if (typeof p.message !== 'string' || !p.message || nonce.length !== 32 || !recipient) throw bad('The message is not valid.');
        const digest = nearTextHash({ message: p.message, nonce, recipient, callbackUrl: str(p.callbackUrl) || null });
        return blank(c, 'message', {
          text: shown(p.message),
          lines: [{ label: 'For', value: shown(recipient, 120) }],
          go: (session) => withKey(session, 'near', (secret) => ({ result: { accountId: c.me, publicKey: own, signature: b64(edSign(digest, secret)), ...(typeof p.state === 'string' ? { state: p.state } : {}) }, hash: null })),
        });
      }
      default:
        throw unknownMethod();
    }
  },
};

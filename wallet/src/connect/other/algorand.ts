import { base32nopad } from '@scure/base';
import { loadCatalog, type Asset } from '../../chain/assets';
import { formatAmount } from '../../chain/format';
import { algoDecode, algoEncode } from '../../chain/more/addr';
import { concat, same, unb64, utf8, type Bytes } from '../../chain/more/bin';
import { edPub, edSign, sha512_256 } from '../../chain/more/crypt';
import { pack, unpack, type Packed } from '../../chain/more/msgpack';
import { SendError } from '../../chain/types';
import { b64Of, bad, blank, coinOf, feeOf, obj, plainText, shown, str, unknownMethod, withKey } from './common';
import type { Caution, Ctx, Line, Moved, OtherAsk, Speaker } from './types';

type Txn = { [k: string]: Packed };

interface Entry {
  raw: Bytes;
  txn: Txn;
  mine: boolean;
  signed: string | null;
}

const MAIN = unb64('wGHE2Pwdvd7S12BL5FaOP20EGYesN73ktiC1qzkkit8=');
const DOES = ['Use', 'Join', 'Leave', 'Leave', 'Update', 'Delete'];

const big = (v: Packed | undefined): bigint => (typeof v === 'bigint' ? v : 0n);
const who = (v: Packed | undefined): string | null => (v instanceof Uint8Array && v.length === 32 ? algoEncode(v) : null);

export function readAlgo(raw: Uint8Array): Txn {
  const t = unpack(raw);
  if (!t || typeof t !== 'object' || Array.isArray(t) || t instanceof Uint8Array || !same(pack(t), raw)) throw new Error('Not a plain transaction');
  return t;
}

export function algoGroupOk(list: Txn[]): boolean {
  const id = list[0]?.grp;
  if (list.length < 2) return id === undefined;
  if (!(id instanceof Uint8Array) || !list.every((t) => t.grp instanceof Uint8Array && same(t.grp, id))) return false;
  const hashes = list.map((t) => {
    const { grp: _, ...bare } = t;
    return sha512_256(concat(utf8('TX'), pack(bare))) as Bytes;
  });
  return same(sha512_256(concat(utf8('TG'), pack({ txlist: hashes }))), id);
}

async function assetOf(c: Ctx, id: bigint): Promise<Asset> {
  const at = id.toString();
  const known = (await loadCatalog('algo')).find((a) => a.address === at);
  if (known) return known;
  const { readToken } = await import('../../chain/engine');
  return readToken(c.net.id, at).catch(() => ({ net: 'algo', address: at, symbol: `#${at}`, name: `Asset ${at}`, decimals: 0 }));
}

async function read(params: unknown, c: Ctx): Promise<OtherAsk> {
  const outer = Array.isArray(params) ? params : [];
  const list = Array.isArray(outer[0]) ? outer[0] : outer;
  if (!list.length || list.length > 64) throw bad('Send between 1 and 64 transactions.');
  const own = algoDecode(c.me) as Bytes;
  let entries: Entry[];
  try {
    entries = list.map((v) => {
      const o = obj(v);
      const raw = unb64(str(o.txn));
      const txn = readAlgo(raw);
      const signers = Array.isArray(o.signers) ? o.signers.map(str) : null;
      if (o.msig !== undefined && o.msig !== null && signers?.length !== 0) throw new Error('Shared account');
      const auth = str(o.authAddr);
      const mine = signers === null ? txn.snd instanceof Uint8Array && same(txn.snd, own) : signers.length > 0;
      if (mine && ((auth && auth !== c.me) || (signers && signers.some((s) => s !== c.me)) || !(txn.snd instanceof Uint8Array) || !same(txn.snd, own))) throw new Error('Other account');
      if (!(txn.gh instanceof Uint8Array) || !same(txn.gh, MAIN)) throw new Error('Other network');
      return { raw, txn, mine, signed: signers?.length === 0 && typeof o.stxn === 'string' ? o.stxn : null };
    });
  } catch (e) {
    const m = e instanceof Error ? e.message : '';
    if (m === 'Other account') throw bad('This wallet does not hold the requested address.', 'The app asked for an address that is not in this wallet.');
    if (m === 'Other network') throw bad('The transaction is for another network.', 'The app sent a transaction for an Algorand test network.');
    if (m === 'Shared account') throw bad('Shared accounts are not supported.');
    throw bad('The transaction could not be read.', 'The app sent an Algorand transaction that could not be read.');
  }
  if (!entries.some((e) => e.mine)) throw bad('No transaction needs this wallet.', 'The app sent a request that does not need this wallet.');
  const sums = new Map<string, bigint>();
  const lines: Line[] = [];
  const cautions: Caution[] = [];
  const to = new Set<string>();
  let fee = 0n;
  const warn = (text: string, accept = true) => {
    if (!cautions.some((x) => x.text === text)) cautions.push({ accept, text });
  };
  const groups = new Map<string, Txn[]>();
  for (const e of entries) {
    const k = e.txn.grp instanceof Uint8Array ? b64Of(e.txn.grp) : `alone${groups.size}`;
    groups.set(k, [...(groups.get(k) ?? []), e.txn]);
  }
  const sure = new Set([...groups.values()].filter(algoGroupOk).flat());
  const add = (id: string, n: bigint) => sums.set(id, (sums.get(id) ?? 0n) + n);
  for (const e of entries) {
    const t = e.txn;
    const from = who(t.snd);
    const kind = t.type;
    if (!e.mine) {
      if (!sure.has(t) || from === c.me) continue;
      if (kind === 'pay' && who(t.rcv) === c.me) add('', big(t.amt));
      if (kind === 'axfer' && who(t.arcv) === c.me && t.asnd === undefined) add(big(t.xaid).toString(), big(t.aamt));
      continue;
    }
    fee += big(t.fee);
    if (t.rekey !== undefined) throw bad('Handing over the account is not allowed.', 'This would give someone else control of your Algorand account, so it was refused.');
    if (!sure.has(t)) warn('These transactions belong to a larger set that the app did not show. Something else could happen together with them.');
    if (kind === 'pay') {
      const rcv = who(t.rcv);
      if (rcv !== c.me) {
        add('', -big(t.amt));
        if (rcv) to.add(rcv);
      }
      if (t.close !== undefined) {
        lines.push({ label: 'Everything left goes to', value: who(t.close) ?? 'Unknown', mono: true });
        warn('This closes your Algorand account and sends all its ALGO to another address.');
      }
    } else if (kind === 'axfer') {
      const id = big(t.xaid);
      const rcv = who(t.arcv);
      if (t.asnd !== undefined) warn('This takes a coin back from another address.');
      else if (rcv === c.me && big(t.aamt) === 0n && t.aclose === undefined) lines.push({ label: 'Turns on', value: (await assetOf(c, id)).symbol });
      else if (rcv !== c.me) {
        add(id.toString(), -big(t.aamt));
        if (rcv) to.add(rcv);
      }
      if (t.aclose !== undefined) {
        lines.push({ label: `All your ${(await assetOf(c, id)).symbol} goes to`, value: who(t.aclose) ?? 'Unknown', mono: true });
        warn('This sends all you have of this coin to another address and turns the coin off.');
      }
    } else if (kind === 'appl') {
      const id = big(t.apid);
      lines.push({ label: id ? (DOES[Number(big(t.apan))] ?? 'Use') : 'Create', value: id ? `App ${id}` : 'A new app' });
      warn('The wallet cannot check what this app does. Go on only if you trust it.', false);
    } else if (kind === 'acfg') {
      lines.push({ label: 'Action', value: t.caid === undefined ? 'Create a coin' : t.apar === undefined ? 'Delete a coin' : 'Change a coin' });
      if (t.caid !== undefined) warn('This changes a coin that you manage.');
    } else throw bad('This kind of transaction is not supported.', 'The app asked for something this wallet does not do on Algorand.');
    const note = t.note instanceof Uint8Array ? plainText(t.note) : null;
    if (note && lines.length < 10) lines.push({ label: 'Note', value: shown(note, 200) });
  }
  const moves: Moved[] = [];
  for (const [id, delta] of sums) if (delta !== 0n) moves.push({ asset: id ? await assetOf(c, BigInt(id)) : coinOf(c.net), delta });
  if (fee > 1_000_000n) warn(`The network fees in this request are very high: ${formatAmount(fee, 6)} ALGO.`);
  const count = entries.filter((e) => e.mine).length;
  if (count > 1) lines.unshift({ label: 'Transactions', value: `${count} to sign` });
  return blank(c, 'tx', {
    moves,
    to: to.size === 1 ? [...to][0] : null,
    lines: lines.slice(0, 14),
    cautions,
    fee: feeOf(c.net, fee),
    raw: entries.map((e) => b64Of(e.raw)).join('\n').slice(0, 8000),
    go: (session) =>
      withKey(session, 'algo', (secret) => {
        if (!same(edPub(secret), own)) throw new SendError('FAILED', 'This wallet cannot sign for that address.');
        let hash: string | null = null;
        const result = entries.map((e) => {
          if (!e.mine) return e.signed;
          const bytes = concat(utf8('TX'), e.raw);
          hash ??= base32nopad.encode(sha512_256(bytes));
          return b64Of(concat([0x82, 0xa3], utf8('sig'), [0xc4, 64], edSign(bytes, secret), [0xa3], utf8('txn'), e.raw));
        });
        return { result, hash };
      }),
  });
}

export const speaker: Speaker = {
  read: async (method, params, c) => {
    if (method !== 'algo_signTxn') throw unknownMethod();
    return read(params, c);
  },
};

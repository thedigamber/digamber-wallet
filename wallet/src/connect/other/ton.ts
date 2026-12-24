import { svc } from '../../net/svc';
import { tonFriendly, tonPush, tonState } from '../../chain/more/ton';
import { tonInit, type TonMessage } from '../../chain/more/ton-tx';
import { Slice, mustTon, readBoc, writeBoc, type Cell } from '../../chain/more/cell';
import { edSign, sha256 } from '../../chain/more/crypt';
import { be, concat, same } from '../../chain/more/bin';
import type { Asset } from '../../chain/assets';
import { assetKey, loadCatalog } from '../../chain/assets';
import { UNREADABLE, b64Of, bad, blank, bytesOf, coinOf, feeOf, hexOf, obj, plainText, shown, str, unknownMethod, whole, withKey } from './common';
import type { Caution, Ctx, Line, Moved, OtherAsk, Speaker } from './types';

const JETTON_SEND = 0x0f8a7ea5;
const NFT_SEND = 0x5fcc3d14;

function sameAddress(a: string, b: string): boolean {
  const x = mustTon(a);
  const y = mustTon(b);
  return x.wc === y.wc && same(x.hash, y.hash);
}

async function jettonOf(c: Ctx, wallet: string): Promise<Asset | null> {
  const r = await svc<{ jetton_wallets?: Array<{ jetton?: string; owner?: string }> }>('ton', `/api/v3/jetton/wallets?address=${encodeURIComponent(wallet)}&limit=1`).catch(() => null);
  const w = r?.jetton_wallets?.[0];
  if (!w?.jetton || !w.owner || !sameAddress(w.owner, c.me)) return null;
  const master = tonFriendly(w.jetton, true);
  const known = (await loadCatalog('ton')).find((a) => assetKey(a) === assetKey({ net: 'ton', address: master }));
  if (known) return known;
  const { readToken } = await import('../../chain/engine');
  return readToken('ton', master).catch(() => null);
}

function comment(s: Slice): string | null {
  const bytes: number[] = [];
  let cur: Slice | null = s;
  while (cur) {
    while (cur.bitsLeft >= 8) bytes.push(Number(cur.uint(8)));
    cur = cur.refsLeft ? new Slice(cur.ref()) : null;
  }
  return bytes.length ? plainText(Uint8Array.from(bytes)) : null;
}

async function send(p: Record<string, unknown>, c: Ctx): Promise<OtherAsk> {
  if (p.from !== undefined && p.from !== null && p.from !== '') {
    let mine = false;
    try {
      mine = sameAddress(str(p.from), c.me);
    } catch {
      mine = false;
    }
    if (!mine) throw bad('This wallet does not hold the requested address.', 'The app asked for an address that is not in this wallet.');
  }
  if (p.network !== undefined && p.network !== null && str(p.network) !== '-239') throw bad('The transaction is for another network.', 'The app sent a transaction for the TON test network.');
  const list = Array.isArray(p.messages) ? p.messages : [];
  if (!list.length || list.length > 4) throw bad('Send between 1 and 4 messages.');
  const until = p.valid_until === undefined ? null : Number(p.valid_until);
  const now = Math.floor(Date.now() / 1000);
  if (until !== null && (!Number.isFinite(until) || until < now)) throw bad('This request has expired.', 'The request got too old. Start it again in the app.');
  const messages: TonMessage[] = [];
  const moves: Moved[] = [];
  const lines: Line[] = [];
  const cautions: Caution[] = [];
  let native = 0n;
  let to: string | null = null;
  for (const raw of list) {
    const m = obj(raw);
    if (Object.keys(obj(m.extra_currency ?? m.extraCurrency)).length) throw bad('Extra currencies are not supported.', 'The app asked to send a coin this wallet does not support on TON.');
    let at;
    let body: Cell | null = null;
    let init: Cell | null = null;
    try {
      at = mustTon(str(m.address));
      body = m.payload ? readBoc(str(m.payload)) : null;
      init = m.stateInit ? readBoc(str(m.stateInit)) : null;
    } catch {
      throw bad('A message could not be read.', 'The app sent a TON message that could not be read.');
    }
    const amount = whole(m.amount);
    const where = tonFriendly(str(m.address), at.bounce);
    native += amount;
    messages.push({ to: at, amount, bounce: at.bounce, body, init });
    let told = false;
    if (body) {
      const s = new Slice(body);
      const op = s.bitsLeft >= 32 ? Number(s.uint(32)) : -1;
      try {
        if (op === 0) {
          const t = comment(s);
          if (t) lines.push({ label: 'Comment', value: t });
          told = true;
        } else if (op === JETTON_SEND) {
          s.uint(64);
          const units = s.coins();
          const dest = s.address();
          const asset = await jettonOf(c, where);
          if (asset && dest) {
            moves.push({ asset, delta: -units });
            to = tonFriendly(`${dest.wc}:${hexOf(dest.hash)}`, true);
            told = true;
          }
        } else if (op === NFT_SEND) {
          s.uint(64);
          const dest = s.address();
          if (dest) {
            lines.push({ label: 'Sends an NFT to', value: tonFriendly(`${dest.wc}:${hexOf(dest.hash)}`, true), mono: true });
            cautions.push({ accept: false, text: 'This gives away an NFT.' });
            told = true;
          }
        }
      } catch {
        told = false;
      }
    } else told = !init;
    if (!told) {
      lines.push({ label: 'Calls', value: where, mono: true });
      if (!cautions.includes(UNREADABLE)) cautions.push(UNREADABLE);
    } else if (!body || lines[lines.length - 1]?.label === 'Comment') to ??= where;
  }
  if (native > 0n) moves.unshift({ asset: coinOf(c.net), delta: -native });
  return blank(c, 'tx', {
    send: true,
    moves,
    to: list.length === 1 || moves.length > 1 ? to : null,
    lines: lines.slice(0, 10),
    fee: feeOf(c.net, 15_000_000n),
    cautions,
    raw: JSON.stringify(list, null, 1).slice(0, 4000),
    go: (session) =>
      withKey(session, 'ton', async (secret) => {
        const state = await tonState(c.net, c.me);
        const r = await tonPush(c.net, secret, c.me, { seqno: state.seqno, deploy: !state.active, messages }, Math.min(until ?? Infinity, Math.floor(Date.now() / 1000) + 300));
        return { result: { boc: r.boc }, hash: r.hash };
      }),
  });
}

export function tonSignText(o: { wc: number; hash: Uint8Array; domain: string; at: number; kind: 'txt' | 'bin'; body: Uint8Array }): Uint8Array {
  const enc = new TextEncoder();
  const domain = enc.encode(o.domain);
  return sha256(concat([0xff, 0xff], enc.encode('ton-connect/sign-data/'), be(o.wc < 0 ? 4294967296 + o.wc : o.wc, 4), o.hash, be(domain.length, 4), domain, be(o.at, 8), enc.encode(o.kind), be(o.body.length, 4), o.body));
}

export const speaker: Speaker = {
  props: async (c) => ({ ton_getPublicKey: hexOf(await c.pub()), ton_getStateInit: writeBoc(tonInit(await c.pub())) }),
  read: async (method, params, c) => {
    const p = obj(Array.isArray(params) ? params[0] : params);
    if (method === 'ton_sendMessage') return send(p, c);
    if (method === 'ton_signData') {
      if (p.type !== 'text' && p.type !== 'binary') throw bad('Only text and binary data can be signed.', 'The app asked to sign data in a form the wallet cannot show.');
      const body = p.type === 'text' ? new TextEncoder().encode(str(p.text)) : bytesOf(p.bytes);
      if (!body.length) throw bad('There is nothing to sign.');
      const domain = c.host ?? '';
      if (!domain) throw bad('The app has no address.', 'The app did not say which site it is, so there is nothing safe to sign.');
      return blank(c, 'message', {
        text: p.type === 'text' ? shown(str(p.text)) : (plainText(body) ?? hexOf(body)),
        go: (session) =>
          withKey(session, 'ton', (secret) => {
            const at = Math.floor(Date.now() / 1000);
            const me = mustTon(c.me);
            const signature = b64Of(edSign(tonSignText({ wc: me.wc, hash: me.hash, domain, at, kind: p.type === 'text' ? 'txt' : 'bin', body }), secret));
            return { result: { signature, address: `${me.wc}:${hexOf(me.hash)}`, timestamp: at, domain, payload: p.type === 'text' ? { type: 'text', text: str(p.text) } : { type: 'binary', bytes: str(p.bytes) } }, hash: null };
          }),
      });
    }
    throw unknownMethod();
  },
};

import { TypedDataEncoder, getAddress, isAddress } from 'ethers';
import { svc } from '../../net/svc';
import type { Asset } from '../../chain/assets';
import { concat, hex, unhex, utf8 } from '../../chain/more/bin';
import { blake, ecPub, ecSignRecoverable } from '../../chain/more/crypt';
import { vetAccount, vetAddressOf, vetDeliver, vetPrice, type VetClause } from '../../chain/more/vechain';
import { SendError } from '../../chain/types';
import { readTyped } from '../asks';
import { decodeCall, type Permission } from '../decode';
import { tally, tokenAsset } from '../effects';
import { UNREADABLE, bad, blank, coinOf, first, obj, shown, str, unknownMethod, withKey } from './common';
import type { Caution, Ctx, Line, Moved, OtherAsk, Speaker } from './types';

interface Tried {
  data?: string;
  events?: Array<{ address?: string; topics?: string[]; data?: string }>;
  transfers?: Array<{ sender?: string; recipient?: string; amount?: string }>;
  gasUsed?: number;
  reverted?: boolean;
  vmError?: string;
}

function own(v: unknown, me: string): void {
  if (v === undefined || v === null || v === '') return;
  if (typeof v !== 'string' || !isAddress(v) || getAddress(v.toLowerCase()) !== getAddress(me)) throw bad('This wallet does not hold the requested address.', 'The app asked for an address that is not in this wallet.');
}

function clausesOf(v: unknown): VetClause[] {
  const list = Array.isArray(v) ? v : [];
  if (!list.length || list.length > 100) throw bad('Send between 1 and 100 steps.');
  return list.map((x) => {
    const o = obj(x);
    const to = o.to === null || o.to === undefined || o.to === '' ? null : str(o.to);
    const data = o.data === undefined || o.data === null || o.data === '' ? '0x' : str(o.data);
    if ((to && !/^0x[0-9a-f]{40}$/i.test(to)) || !/^0x([0-9a-f]{2})*$/i.test(data) || (!to && data === '0x')) throw bad('The transaction is not valid.', 'The app sent a VeChain transaction that could not be read.');
    let value: bigint;
    try {
      value = BigInt((o.value as string | number | undefined) || 0);
    } catch {
      throw bad('The amount is not valid.');
    }
    if (value < 0n) throw bad('The amount is not valid.');
    return { to: to ? getAddress(to.toLowerCase()) : null, value, data: data.toLowerCase() };
  });
}

async function send(params: unknown, c: Ctx): Promise<OtherAsk> {
  const p = first(params);
  const options = obj(p.options);
  own(options.signer, c.me);
  const clauses = clausesOf(p.message ?? p.clauses ?? (Array.isArray(params) && Array.isArray(params[0]) ? params[0] : null));
  const after = options.dependsOn ? str(options.dependsOn) : null;
  if (after && !/^0x[0-9a-f]{64}$/i.test(after)) throw bad('The transaction is not valid.');
  const body = { caller: c.me, clauses: clauses.map((x) => ({ to: x.to, value: `0x${x.value.toString(16)}`, data: x.data })) };
  const [tried, me, price] = await Promise.all([svc<Tried[]>(c.net.id, '/accounts/*', { json: body }).catch(() => null), vetAccount(c.net, c.me).catch(() => null), vetPrice(c.net)]);
  const coin = coinOf(c.net);
  const lines: Line[] = [];
  const cautions: Caution[] = [];
  const moves: Moved[] = [];
  const grants: Permission[] = [];
  const mine = getAddress(c.me);
  const same = (v: string | undefined) => typeof v === 'string' && isAddress(v) && getAddress(v.toLowerCase()) === mine;
  const tested = Array.isArray(tried) && tried.length > 0;
  const failed = tested && tried.some((x) => x.reverted || x.vmError);
  const actions = clauses.map((x) => decodeCall(x.to, x.value, x.data));
  if (tested && !failed) {
    const t = tally(tried.flatMap((x) => x.events ?? []), c.me);
    let native = 0n;
    for (const x of tried.flatMap((y) => y.transfers ?? [])) {
      if (same(x.sender)) native -= BigInt(x.amount ?? 0);
      if (same(x.recipient)) native += BigInt(x.amount ?? 0);
    }
    if (native !== 0n) moves.push({ asset: coin, delta: native });
    for (const [token, delta] of t.coins) {
      if (delta === 0n) continue;
      const asset: Asset = (await tokenAsset(c.net.id, token)) ?? { net: c.net.id, address: token, symbol: 'Token', name: token, decimals: 0 };
      moves.push({ asset, delta });
    }
    for (const i of t.items.values()) lines.push({ label: i.out ? 'You give' : 'You get', value: `${i.count === 1 ? '1 NFT' : `${i.count} NFTs`} from ${i.token.slice(0, 8)}...${i.token.slice(-6)}` });
    grants.push(...t.grants.values());
    if (t.everything.size) cautions.push({ accept: true, text: 'It could take every NFT you have in this collection, now and later.' });
  } else {
    for (const a of actions) {
      if (a.type === 'native') moves.push({ asset: coin, delta: -a.amount });
      else if (a.type === 'token') moves.push({ asset: (await tokenAsset(c.net.id, a.token)) ?? { net: c.net.id, address: a.token, symbol: 'Token', name: a.token, decimals: 0 }, delta: -a.amount });
      else if (a.type === 'approve' && a.amount > 0n) grants.push({ token: a.token, spender: a.spender, amount: a.unlimited ? null : a.amount, until: null });
      else if (!cautions.includes(UNREADABLE)) cautions.push(UNREADABLE);
    }
    cautions.push({ accept: true, text: failed ? 'This would fail right now, and the network fee is still lost.' : 'The network could not test this, so the wallet cannot show everything it does.' });
  }
  if (grants.some((g) => g.amount === null)) cautions.push({ accept: false, text: 'There is no limit on how much it can take. Allow this only for an app you trust.' });
  const one = actions.length === 1 ? actions[0] : null;
  for (const [i, x] of clauses.entries()) {
    const a = actions[i];
    if (a.type === 'call' && lines.length < 10) lines.push({ label: 'Action', value: a.name ?? 'Contract call' }, { label: 'Contract', value: x.to ?? '', mono: true });
    else if (a.type === 'deploy') lines.push({ label: 'Action', value: 'Create a contract' });
  }
  if (clauses.length > 1) lines.unshift({ label: 'Steps', value: String(clauses.length) });
  if (typeof options.comment === 'string' && options.comment) lines.push({ label: 'Note from the app', value: shown(options.comment, 200) });
  const size = clauses.reduce((s, x) => s + (x.to ? 16_000 : 48_000) + unhex(x.data.slice(2)).reduce((n, b) => n + (b ? 68 : 4), 0), 5_000);
  const run = tested ? tried.reduce((s, x) => s + Number(x.gasUsed ?? 0), 0) : 0;
  const asked = Number(options.gas ?? 0);
  const gas = Math.min(40_000_000, Math.max(run ? Math.ceil((size + run) * 1.2 + 15_000) : size, tested && !failed ? 0 : Number.isFinite(asked) ? asked : 0));
  const cost = BigInt(gas) * price;
  const poor = me ? me.vtho < cost : false;
  const need = `VeChain takes its network fee in VTHO. You need about ${(Number(cost) / 1e18).toFixed(2)} VTHO, and this wallet makes it over time while it holds VET.`;
  if (poor) cautions.push({ accept: false, text: need });
  return blank(c, 'tx', {
    send: true,
    moves,
    to: one && (one.type === 'native' || one.type === 'token') ? one.to : null,
    lines: lines.slice(0, 14),
    grants,
    cautions,
    fee: { amount: cost, symbol: 'VTHO', decimals: 18 },
    raw: JSON.stringify(body.clauses, null, 1).slice(0, 8000),
    go: (session) =>
      withKey(session, c.net.id, async (secret) => {
        if (vetAddressOf(ecPub(secret, false)) !== mine) throw new SendError('FAILED', 'This wallet cannot sign for that address.');
        if (poor) throw new SendError('NO_GAS', need);
        const txid = await vetDeliver(c.net, secret, clauses, gas, after);
        return { result: { txid, signer: c.me.toLowerCase() }, hash: txid };
      }),
  });
}

export function certificateText(o: { purpose: string; payload: { type: string; content: string }; domain: string; timestamp: number; signer: string }): string {
  return JSON.stringify({ domain: o.domain, payload: { content: o.payload.content, type: o.payload.type }, purpose: o.purpose, signer: o.signer.toLowerCase(), timestamp: o.timestamp });
}

function certificate(p: Record<string, unknown>, c: Ctx): OtherAsk {
  own(obj(p.options).signer, c.me);
  const m = obj(p.message ?? p);
  const payload = obj(m.payload);
  const purpose = str(m.purpose);
  const content = str(payload.content);
  const domain = c.host;
  if (!/^[a-z]{1,40}$/i.test(purpose) || payload.type !== 'text' || !content) throw bad('The message is not valid.');
  if (!domain) throw bad('The app has no address.', 'The app did not say which site it is, so there is nothing safe to sign.');
  return blank(c, 'message', {
    title: purpose === 'identification' ? 'signIn' : null,
    text: shown(content),
    lines: [{ label: 'Site', value: domain }],
    go: (session) =>
      withKey(session, c.net.id, (secret) => {
        const timestamp = Math.floor(Date.now() / 1000);
        const signer = c.me.toLowerCase();
        const { rs, v } = ecSignRecoverable(blake(utf8(certificateText({ purpose, payload: { type: 'text', content }, domain, timestamp, signer })), 32), secret);
        return { result: { annex: { domain, timestamp, signer }, signature: `0x${hex(concat(rs, [v]))}` }, hash: null };
      }),
  });
}

function typed(params: unknown, c: Ctx): OtherAsk {
  const p = first(params);
  const list = Array.isArray(params) ? params : [];
  const domain = obj(p.domain ?? list[0]);
  const types = obj(p.domain ? p.types : list[1]) as Record<string, Array<{ name: string; type: string }>>;
  const message = p.domain ? (p.message ?? p.value) : list[2];
  own(obj(p.domain ? p.options : list[3]).signer, c.me);
  let primaryType = str(p.primaryType);
  if (!primaryType) {
    const { EIP712Domain: _, ...rest } = types;
    try {
      primaryType = TypedDataEncoder.getPrimaryType(rest);
    } catch {
      throw bad('The data has no main type.');
    }
  }
  const t = readTyped(0, { domain, types, primaryType, message });
  const cautions: Caution[] = [];
  if (t.permissions.some((g) => g.amount === null || g.all)) cautions.push({ accept: true, text: 'There is no limit on how much it can take. Allow this only for an app you trust.' });
  else if (t.permissions.length) cautions.push({ accept: false, text: 'This signature lets someone take coins from your wallet later.' });
  else cautions.push({ accept: false, text: 'This signature can be used by the app later. Sign it only if you know what it is for.' });
  return blank(c, 'message', {
    title: t.app ?? null,
    text: t.rows.map((r) => `${'  '.repeat(Math.min(r.depth, 6))}${r.key}${r.value === null ? '' : `: ${r.value}`}`).join('\n'),
    lines: [{ label: 'Type', value: t.primaryType }, ...(t.contract ? [{ label: 'Contract', value: t.contract, mono: true }] : [])],
    grants: t.permissions,
    cautions,
    go: (session) =>
      withKey(session, c.net.id, (secret) => {
        const { rs, v } = ecSignRecoverable(unhex(t.digest.slice(2)), secret);
        return { result: `0x${hex(concat(rs, [v + 27]))}`, hash: null };
      }),
  });
}

export const speaker: Speaker = {
  read: async (method, params, c) => {
    if (method === 'thor_sendTransaction') return send(params, c);
    if (method === 'thor_signCertificate') return certificate(first(params), c);
    if (method === 'thor_signTypedData') return typed(params, c);
    throw unknownMethod();
  },
};

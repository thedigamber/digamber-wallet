import { loadCatalog, type Asset } from '../../chain/assets';
import { formatAmount } from '../../chain/format';
import { b64, unb64, utf8, type Bytes } from '../../chain/more/bin';
import { Proto } from '../../chain/more/bin';
import { cosmosAddress, cosmosDigest } from '../../chain/more/cosmos-tx';
import { bech } from '../../chain/more/addr';
import { ecPub, ecSign } from '../../chain/more/crypt';
import { mustNetwork, type CosmosNetwork } from '../../chain/networks';
import { SendError } from '../../chain/types';
import { UNREADABLE, bad, blank, bytesOf, coinOf, first, mineOnly, obj, plainText, shown, str, unknownMethod, withKey } from './common';
import type { Caution, Ctx, Line, Moved, OtherAsk, Speaker } from './types';

type Part = { n: number; v: bigint | Uint8Array };

function varint(b: Uint8Array, at: number): [bigint, number] {
  let v = 0n;
  for (let i = 0; i < 10; i += 1) {
    const x = b[at + i];
    if (x === undefined) throw new Error('End of data');
    v |= BigInt(x & 0x7f) << BigInt(7 * i);
    if (!(x & 0x80)) return [v, at + i + 1];
  }
  throw new Error('Bad number');
}

export function readProto(b: Uint8Array): Part[] {
  const out: Part[] = [];
  let at = 0;
  while (at < b.length) {
    const [key, next] = varint(b, at);
    at = next;
    const n = Number(key >> 3n);
    const kind = Number(key & 7n);
    if (kind === 0) {
      const [v, after] = varint(b, at);
      out.push({ n, v });
      at = after;
    } else {
      let size = kind === 1 ? 8 : kind === 5 ? 4 : -1;
      if (kind === 2) {
        const [len, after] = varint(b, at);
        size = Number(len);
        at = after;
      }
      if (size < 0 || at + size > b.length) throw new Error('Bad data');
      out.push({ n, v: b.subarray(at, at + size) });
      at += size;
    }
  }
  return out;
}

const text = (p: Part[], n: number): string => {
  const v = p.find((x) => x.n === n)?.v;
  return v instanceof Uint8Array ? new TextDecoder().decode(v) : '';
};
const blob = (p: Part[], n: number): Uint8Array => {
  const v = p.find((x) => x.n === n)?.v;
  return v instanceof Uint8Array ? v : new Uint8Array();
};
const many = (p: Part[], n: number): Uint8Array[] => p.flatMap((x) => (x.n === n && x.v instanceof Uint8Array ? [x.v] : []));
const int = (p: Part[], n: number): bigint => {
  const v = p.find((x) => x.n === n)?.v;
  return typeof v === 'bigint' ? v : 0n;
};

interface Coin {
  denom: string;
  amount: string;
}

type Step =
  | { kind: 'send'; from: string; to: string; coins: Coin[] }
  | { kind: 'bridge'; from: string; to: string; coin: Coin; channel: string }
  | { kind: 'call'; who: string; contract: string; msg: string; coins: Coin[] }
  | { kind: 'swap'; who: string; give: Coin; want: Coin | null }
  | { kind: 'stake'; label: string; who: string; coin: Coin }
  | { kind: 'plain'; label: string; value: string }
  | { kind: 'power'; text: string }
  | { kind: 'many'; steps: Step[] }
  | { kind: 'other'; type: string };

const coin = (b: Uint8Array): Coin => {
  const p = readProto(b);
  return { denom: text(p, 1), amount: text(p, 2) || '0' };
};
const jsonCoin = (v: unknown): Coin => ({ denom: str(obj(v).denom), amount: str(obj(v).amount) || '0' });
const jsonCoins = (v: unknown): Coin[] => (Array.isArray(v) ? v.map(jsonCoin) : []);
const VOTES = ['', 'Yes', 'Abstain', 'No', 'No with veto'];
const POWER = 'This lets another address act with your account later. It could move your coins.';
const FEES = 'This lets another address pay its network fees with your coins.';

function readAny(b: Uint8Array, n: CosmosNetwork, depth = 0): Step {
  const a = readProto(b);
  const type = text(a, 1);
  const p = readProto(blob(a, 2));
  const coins = (k: number) => many(p, k).map(coin);
  switch (type) {
    case '/cosmos.bank.v1beta1.MsgSend':
      return { kind: 'send', from: text(p, 1), to: text(p, 2), coins: coins(3) };
    case '/types.MsgSend':
      return { kind: 'send', from: bech(n.prefix, blob(p, 1)), to: bech(n.prefix, blob(p, 2)), coins: coins(3) };
    case '/types.MsgDeposit': {
      const c = readProto(blob(p, 1));
      const asset = readProto(blob(c, 1));
      const name = `${text(asset, 1)}.${text(asset, 2)}`;
      return { kind: 'many', steps: [{ kind: 'send', from: bech(n.prefix, blob(p, 3)), to: '', coins: [{ denom: name === `${n.id === 'rune' ? 'THOR' : 'MAYA'}.${n.symbol}` ? n.denom : name, amount: text(c, 2) || '0' }] }, { kind: 'plain', label: 'Memo', value: text(p, 2) }] };
    }
    case '/ibc.applications.transfer.v1.MsgTransfer':
      return { kind: 'bridge', from: text(p, 4), to: text(p, 5), coin: coin(blob(p, 3)), channel: text(p, 2) };
    case '/cosmwasm.wasm.v1.MsgExecuteContract':
      return { kind: 'call', who: text(p, 1), contract: text(p, 2), msg: plainText(blob(p, 3)) ?? '', coins: coins(5) };
    case '/injective.wasmx.v1.MsgExecuteContractCompat':
      return { kind: 'call', who: text(p, 1), contract: text(p, 2), msg: text(p, 3), coins: (text(p, 4).match(/\d+[^\d,][^,]*/g) ?? []).map((x) => ({ amount: /^\d+/.exec(x)?.[0] ?? '0', denom: x.replace(/^\d+/, '') })) };
    case '/osmosis.poolmanager.v1beta1.MsgSwapExactAmountIn':
    case '/osmosis.gamm.v1beta1.MsgSwapExactAmountIn': {
      const last = many(p, 2).at(-1);
      return { kind: 'swap', who: text(p, 1), give: coin(blob(p, 3)), want: last ? { denom: text(readProto(last), 2), amount: text(p, 4) || '0' } : null };
    }
    case '/osmosis.poolmanager.v1beta1.MsgSplitRouteSwapExactAmountIn': {
      const total = many(p, 2).reduce((s, r) => s + BigInt(text(readProto(r), 2) || '0'), 0n);
      const hop = many(readProto(many(p, 2)[0] ?? new Uint8Array()), 1).at(-1);
      return { kind: 'swap', who: text(p, 1), give: { denom: text(p, 3), amount: total.toString() }, want: hop ? { denom: text(readProto(hop), 2), amount: text(p, 4) || '0' } : null };
    }
    case '/cosmos.staking.v1beta1.MsgDelegate':
      return { kind: 'stake', label: 'Stake', who: text(p, 2), coin: coin(blob(p, 3)) };
    case '/cosmos.staking.v1beta1.MsgUndelegate':
      return { kind: 'stake', label: 'Unstake', who: text(p, 2), coin: coin(blob(p, 3)) };
    case '/cosmos.staking.v1beta1.MsgBeginRedelegate':
      return { kind: 'stake', label: 'Move stake', who: text(p, 3), coin: coin(blob(p, 4)) };
    case '/cosmos.staking.v1beta1.MsgCancelUnbondingDelegation':
      return { kind: 'stake', label: 'Keep staked', who: text(p, 2), coin: coin(blob(p, 3)) };
    case '/cosmos.distribution.v1beta1.MsgWithdrawDelegatorReward':
      return { kind: 'plain', label: 'Claim rewards', value: text(p, 2) };
    case '/cosmos.distribution.v1beta1.MsgSetWithdrawAddress':
      return { kind: 'power', text: `This sends all your later staking rewards to ${text(p, 2)}.` };
    case '/cosmos.gov.v1beta1.MsgVote':
    case '/cosmos.gov.v1.MsgVote':
      return { kind: 'plain', label: `Vote on ${int(p, 1)}`, value: VOTES[Number(int(p, 3))] || 'Unknown' };
    case '/cosmos.authz.v1beta1.MsgGrant':
      return { kind: 'power', text: POWER };
    case '/cosmos.authz.v1beta1.MsgRevoke':
      return { kind: 'plain', label: 'Takes back a permission', value: text(p, 3).split('.').pop() ?? '' };
    case '/cosmos.feegrant.v1beta1.MsgGrantAllowance':
      return { kind: 'power', text: FEES };
    case '/cosmos.authz.v1beta1.MsgExec':
      return depth < 3 ? { kind: 'many', steps: many(p, 2).map((x) => readAny(x, n, depth + 1)) } : { kind: 'other', type };
    default:
      return { kind: 'other', type };
  }
}

function readAmino(v: unknown): Step {
  const o = obj(v);
  const type = str(o.type);
  const p = obj(o.value);
  const one = () => jsonCoin(p.amount);
  switch (type) {
    case 'cosmos-sdk/MsgSend':
    case 'thorchain/MsgSend':
    case 'mayachain/MsgSend':
      return { kind: 'send', from: str(p.from_address), to: str(p.to_address), coins: jsonCoins(p.amount) };
    case 'cosmos-sdk/MsgTransfer':
      return { kind: 'bridge', from: str(p.sender), to: str(p.receiver), coin: jsonCoin(p.token), channel: str(p.source_channel) };
    case 'wasm/MsgExecuteContract':
      return { kind: 'call', who: str(p.sender), contract: str(p.contract), msg: JSON.stringify(p.msg ?? {}), coins: jsonCoins(p.funds ?? p.sent_funds) };
    case 'osmosis/poolmanager/swap-exact-amount-in':
    case 'osmosis/gamm/swap-exact-amount-in': {
      const last = Array.isArray(p.routes) ? obj(p.routes.at(-1)) : {};
      return { kind: 'swap', who: str(p.sender), give: jsonCoin(p.token_in), want: last.token_out_denom ? { denom: str(last.token_out_denom), amount: str(p.token_out_min_amount) || '0' } : null };
    }
    case 'cosmos-sdk/MsgDelegate':
      return { kind: 'stake', label: 'Stake', who: str(p.validator_address), coin: one() };
    case 'cosmos-sdk/MsgUndelegate':
      return { kind: 'stake', label: 'Unstake', who: str(p.validator_address), coin: one() };
    case 'cosmos-sdk/MsgBeginRedelegate':
      return { kind: 'stake', label: 'Move stake', who: str(p.validator_dst_address), coin: one() };
    case 'cosmos-sdk/MsgWithdrawDelegationReward':
    case 'cosmos-sdk/MsgWithdrawDelegatorReward':
      return { kind: 'plain', label: 'Claim rewards', value: str(p.validator_address) };
    case 'cosmos-sdk/MsgModifyWithdrawAddress':
      return { kind: 'power', text: `This sends all your later staking rewards to ${str(p.withdraw_address)}.` };
    case 'cosmos-sdk/MsgVote':
    case 'cosmos-sdk/v1/MsgVote':
      return { kind: 'plain', label: `Vote on ${str(p.proposal_id)}`, value: VOTES[Number(p.option)] || str(p.option) || 'Unknown' };
    case 'cosmos-sdk/MsgGrant':
      return { kind: 'power', text: POWER };
    case 'cosmos-sdk/MsgGrantAllowance':
      return { kind: 'power', text: FEES };
    case 'cosmos-sdk/MsgExec':
      return { kind: 'many', steps: (Array.isArray(p.msgs) ? p.msgs : []).map(readAmino) };
    default:
      return { kind: 'other', type };
  }
}

async function assetOf(n: CosmosNetwork, denom: string): Promise<Asset> {
  if (denom === n.denom) return coinOf(n);
  const listed = (await loadCatalog(n.id)).find((a) => a.address === denom);
  if (listed) return listed;
  const { readToken } = await import('../../chain/engine');
  return readToken(n.id, denom).catch(() => ({ net: n.id, address: denom, symbol: (denom.split('/').pop() ?? denom).slice(0, 12), name: denom, decimals: 0 }));
}

interface Shown {
  moves: Moved[];
  lines: Line[];
  cautions: Caution[];
  to: string | null;
}

async function present(steps: Step[], n: CosmosNetwork, me: string): Promise<Shown> {
  const sums = new Map<string, bigint>();
  const out: Shown = { moves: [], lines: [], cautions: [], to: null };
  const move = (denom: string, amount: string, sign: bigint) => {
    if (/^\d{1,60}$/.test(amount)) sums.set(denom, (sums.get(denom) ?? 0n) + sign * BigInt(amount));
  };
  const say = async (c: Coin): Promise<string> => {
    const a = await assetOf(n, c.denom);
    return `${formatAmount(BigInt(/^\d{1,60}$/.test(c.amount) ? c.amount : '0'), a.decimals)} ${a.symbol}`;
  };
  const go = async (s: Step): Promise<void> => {
    switch (s.kind) {
      case 'send':
        for (const c of s.coins) {
          if (s.from === me) move(c.denom, c.amount, -1n);
          if (s.to === me) move(c.denom, c.amount, 1n);
        }
        if (s.to && s.to !== me) out.to ??= s.to;
        return;
      case 'bridge':
        if (s.from === me) move(s.coin.denom, s.coin.amount, -1n);
        out.to ??= s.to;
        out.lines.push({ label: 'Leaves by', value: `IBC ${s.channel}` });
        return;
      case 'call': {
        if (s.who === me) for (const c of s.coins) move(c.denom, c.amount, -1n);
        let name = '';
        try {
          name = Object.keys(obj(JSON.parse(s.msg)))[0] ?? '';
        } catch {
          name = '';
        }
        if (name) out.lines.push({ label: 'Action', value: shown(name.replace(/_/g, ' '), 80) });
        out.lines.push({ label: 'Contract', value: s.contract, mono: true });
        const inner = obj(obj(safe(s.msg))[name]);
        if ((name === 'transfer' || name === 'send') && /^\d{1,40}$/.test(str(inner.amount))) {
          const { readToken } = await import('../../chain/engine');
          const token = (await loadCatalog(n.id)).find((a) => a.address === s.contract || a.address === `cw20:${s.contract}`) ?? (await readToken(n.id, s.contract).catch(() => null));
          if (token) out.moves.push({ asset: token, delta: -BigInt(str(inner.amount)) });
          else out.lines.push({ label: 'Token units', value: str(inner.amount) });
          out.to ??= str(inner.recipient ?? inner.contract) || null;
          return;
        }
        if (name === 'increase_allowance') out.cautions.push({ accept: true, text: 'This lets another address spend this token from your wallet.' });
        else if (name === 'approve_all') out.cautions.push({ accept: true, text: 'It could take every NFT you have in this collection, now and later.' });
        else if (name === 'transfer_nft' || name === 'send_nft') out.cautions.push({ accept: false, text: 'This gives away an NFT.' });
        return;
      }
      case 'swap':
        if (s.who === me) move(s.give.denom, s.give.amount, -1n);
        if (s.want) out.lines.push({ label: 'You get', value: `At least ${await say(s.want)}` });
        return;
      case 'stake':
        out.lines.push({ label: s.label, value: await say(s.coin) }, { label: 'Validator', value: s.who, mono: true });
        if (s.label === 'Stake') move(s.coin.denom, s.coin.amount, -1n);
        return;
      case 'plain':
        out.lines.push({ label: s.label, value: shown(s.value, 300), mono: s.value.length > 30 && !s.value.includes(' ') });
        return;
      case 'power':
        out.cautions.push({ accept: true, text: s.text });
        return;
      case 'many':
        for (const x of s.steps.slice(0, 30)) await go(x);
        if (s.steps.length > 30) out.cautions.push(UNREADABLE);
        return;
      case 'other':
        out.lines.push({ label: 'Action', value: shown(s.type.split(/[./]/).pop() || 'Unknown', 80) });
        if (!out.cautions.includes(UNREADABLE)) out.cautions.push(UNREADABLE);
    }
  };
  for (const s of steps) await go(s);
  const coins: Moved[] = [];
  for (const [denom, delta] of sums) if (delta !== 0n) coins.push({ asset: await assetOf(n, denom), delta });
  out.moves.unshift(...coins);
  out.lines = out.lines.slice(0, 16);
  return out;
}

function safe(t: string): unknown {
  try {
    return JSON.parse(t);
  } catch {
    return {};
  }
}

function sorted(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sorted);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])]));
  return v;
}

export function aminoBytes(doc: unknown): Bytes {
  return utf8(JSON.stringify(sorted(doc)).replace(/&/g, '\\u0026').replace(/</g, '\\u003c').replace(/>/g, '\\u003e'));
}

function answer(c: Ctx, n: CosmosNetwork, bytes: Uint8Array, signed: unknown): OtherAsk['go'] {
  return (session) =>
    withKey(session, n.id, (secret) => {
      const pub = ecPub(secret);
      if (cosmosAddress(n.prefix, pub, ecPub(secret, false), Boolean(n.keyKind)) !== c.me) throw new SendError('FAILED', 'This wallet cannot sign for that address.');
      return { result: { signature: { pub_key: { type: 'tendermint/PubKeySecp256k1', value: b64(pub) }, signature: b64(ecSign(cosmosDigest(bytes, Boolean(n.keyKind)), secret)) }, signed }, hash: null };
    });
}

function feeOfCoins(n: CosmosNetwork, coins: Coin[]): OtherAsk['fee'] {
  const own = coins.filter((x) => x.denom === n.denom && /^\d{1,40}$/.test(x.amount)).reduce((s, x) => s + BigInt(x.amount), 0n);
  return own > 0n ? { amount: own, symbol: n.symbol, decimals: n.decimals } : null;
}

async function direct(p: Record<string, unknown>, c: Ctx): Promise<OtherAsk> {
  const n = mustNetwork(c.net.id) as CosmosNetwork;
  const doc = obj(p.signDoc);
  if (str(doc.chainId) !== n.chain) throw bad('The transaction is for another network.', 'The app mixed up two networks in one request, so it was refused.');
  let body: Uint8Array;
  let auth: Uint8Array;
  let steps: Step[];
  let b: Part[];
  let fee: Part[];
  try {
    body = bytesOf(doc.bodyBytes);
    auth = bytesOf(doc.authInfoBytes);
    b = readProto(body);
    fee = readProto(blob(readProto(auth), 2));
    steps = many(b, 1).map((x) => readAny(x, n));
  } catch {
    throw bad('The transaction could not be read.', 'The app sent a transaction that could not be read.');
  }
  if (!steps.length) throw bad('The transaction is empty.');
  const number = str(doc.accountNumber);
  if (!/^\d{1,20}$/.test(number)) throw bad('The account number is not valid.');
  const s = await present(steps, n, c.me);
  if (b.some((x) => x.n === 1023)) s.cautions.push(UNREADABLE);
  const memo = text(b, 2);
  if (memo) s.lines.push({ label: 'Memo', value: shown(memo, 300) });
  const coins = many(fee, 1).map(coin);
  const payer = text(fee, 3);
  if (payer && payer !== c.me) s.lines.push({ label: 'Fee paid by', value: payer, mono: true });
  const other = coins.find((x) => x.denom !== n.denom);
  if (other) {
    const a = await assetOf(n, other.denom);
    s.lines.push({ label: 'Network fee', value: `${formatAmount(BigInt(/^\d{1,40}$/.test(other.amount) ? other.amount : '0'), a.decimals)} ${a.symbol}` });
  }
  const bytes = new Proto().bytes(1, body).bytes(2, auth).str(3, n.chain).int(4, BigInt(number)).done();
  return blank(c, 'tx', { moves: s.moves, to: s.to, lines: s.lines, cautions: [...new Set(s.cautions)], fee: payer && payer !== c.me ? null : feeOfCoins(n, coins), raw: b64(body), go: answer(c, n, bytes, doc) });
}

async function amino(p: Record<string, unknown>, c: Ctx): Promise<OtherAsk> {
  const n = mustNetwork(c.net.id) as CosmosNetwork;
  const doc = obj(p.signDoc);
  const msgs = Array.isArray(doc.msgs) ? doc.msgs : [];
  if (!msgs.length) throw bad('The transaction is empty.');
  const bytes = aminoBytes(doc);
  if (obj(msgs[0]).type === 'sign/MsgSignData') {
    const v = obj(obj(msgs[0]).value);
    const coins = jsonCoins(obj(doc.fee).amount);
    if (msgs.length !== 1 || str(doc.chain_id) !== '' || coins.length || v.signer !== c.me || typeof v.data !== 'string') throw bad('The message is not valid.', 'The app sent a message that does not add up, so there is nothing safe to sign.');
    let data: Uint8Array;
    try {
      data = unb64(v.data);
    } catch {
      throw bad('The message could not be read.');
    }
    return blank(c, 'message', { text: plainText(data) ?? v.data, go: answer(c, n, bytes, doc) });
  }
  if (str(doc.chain_id) !== n.chain) throw bad('The transaction is for another network.', 'The app mixed up two networks in one request, so it was refused.');
  const s = await present(msgs.map(readAmino), n, c.me);
  if (str(doc.memo)) s.lines.push({ label: 'Memo', value: shown(str(doc.memo), 300) });
  const fee = obj(doc.fee);
  const coins = jsonCoins(fee.amount);
  const payer = str(fee.payer);
  if (payer && payer !== c.me) s.lines.push({ label: 'Fee paid by', value: payer, mono: true });
  return blank(c, 'tx', { moves: s.moves, to: s.to, lines: s.lines, cautions: [...new Set(s.cautions)], fee: payer && payer !== c.me ? null : feeOfCoins(n, coins), raw: JSON.stringify(msgs, null, 1).slice(0, 6000), go: answer(c, n, bytes, doc) });
}

export const speaker: Speaker = {
  quiet: (method, c) => {
    if (method !== 'cosmos_getAccounts') return null;
    const n = mustNetwork(c.net.id) as CosmosNetwork;
    return c.pub().then((pub) => [{ algo: n.keyKind ? 'ethsecp256k1' : 'secp256k1', address: c.me, pubkey: b64(pub) }]);
  },
  read: async (method, params, c) => {
    const p = first(params);
    mineOnly(p.signerAddress, c.me);
    if (method === 'cosmos_signDirect') return direct(p, c);
    if (method === 'cosmos_signAmino') return amino(p, c);
    throw unknownMethod();
  },
};

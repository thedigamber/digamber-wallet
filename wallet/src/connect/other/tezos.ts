import { b58check } from '../../core/keys';
import { svc } from '../../net/svc';
import type { Asset } from '../../chain/assets';
import { formatAmount } from '../../chain/format';
import { tezosDecode } from '../../chain/more/addr';
import { concat, hex, unhex, type Bytes } from '../../chain/more/bin';
import { big } from '../../chain/more/common';
import { blake, edPub, edSign } from '../../chain/more/crypt';
import { forgeCall, pairOf, type Mich } from '../../chain/more/micheline';
import { HEAD, REVEAL_FEE, tezosAccount, tezosAddressOf, tezosDeliver, type TezosStep } from '../../chain/more/tezos';
import { SendError } from '../../chain/types';
import { bad, blank, coinOf, feeOf, first, mineOnly, obj, plainText, shown, str, unknownMethod, whole, withKey } from './common';
import type { Caution, Ctx, Line, Moved, OtherAsk, Speaker } from './types';

interface Result {
  status?: string;
  consumed_milligas?: string;
  paid_storage_size_diff?: string;
  allocated_destination_contract?: boolean;
}

interface Inner {
  kind?: string;
  source?: string;
  destination?: string;
  amount?: string;
  parameters?: { entrypoint?: string; value?: Mich };
  result?: Result;
}

interface Tried {
  contents?: Array<{ kind?: string; metadata?: { operation_result?: Result; internal_operation_results?: Inner[] } }>;
}

type Wanted = { kind: 'pay'; to: string; amount: bigint; point: string; value: Mich | null } | { kind: 'delegate'; to: string | null };

const CHAIN = 'NetXdQprcVkpaWU';
const NO_SIGNATURE = b58check.encode(concat([9, 245, 205, 134, 18], new Uint8Array(64)));

function edpk(pub: Uint8Array): string {
  return b58check.encode(concat([13, 15, 37, 217], pub));
}

function person(v: Mich | undefined): string {
  if (!v || Array.isArray(v)) return '';
  if (typeof v.string === 'string') return v.string.split('%')[0];
  const b = v.bytes ?? '';
  if (/^0000[0-9a-f]{40}/i.test(b)) return tezosEncodeHash(unhex(b.slice(4, 44).toLowerCase()));
  return b ? `0x${b}` : '';
}

function tezosEncodeHash(hash: Bytes): string {
  return b58check.encode(concat([6, 161, 159], hash));
}

const int = (v: Mich | undefined): bigint => (v && !Array.isArray(v) && typeof v.int === 'string' && /^-?\d{1,80}$/.test(v.int) ? BigInt(v.int) : 0n);

interface Moving {
  token: string;
  id: string | null;
  from: string;
  to: string;
  amount: bigint;
}

export function tokenMoves(contract: string, value: Mich): Moving[] {
  const three = pairOf(value, 3);
  if (three && !Array.isArray(three[2]) && three[2].int !== undefined) return [{ token: contract, id: null, from: person(three[0]), to: person(three[1]), amount: int(three[2]) }];
  if (!Array.isArray(value)) return [];
  return value.flatMap((batch) => {
    const p = pairOf(batch, 2);
    if (!p || !Array.isArray(p[1])) return [];
    return p[1].flatMap((t) => {
      const x = pairOf(t, 3);
      return x ? [{ token: contract, id: int(x[1]).toString(), from: person(p[0]), to: person(x[0]), amount: int(x[2]) }] : [];
    });
  });
}

async function tokenOf(token: string, id: string | null): Promise<Asset | null> {
  const r = await svc<Array<{ metadata?: { symbol?: string; name?: string; decimals?: string } }>>('tzkt', `/v1/tokens?contract=${token}&tokenId=${id ?? '0'}&limit=1`).catch(() => null);
  const m = Array.isArray(r) ? r[0]?.metadata : undefined;
  if (!m || (m.symbol === undefined && m.name === undefined)) return null;
  const decimals = Number(m.decimals ?? 0);
  return { net: 'xtz', address: id === null ? token : `${token}:${id}`, symbol: shown(String(m.symbol ?? m.name), 40).slice(0, 16), name: shown(String(m.name ?? m.symbol), 80), decimals: Number.isInteger(decimals) && decimals >= 0 && decimals <= 36 ? decimals : 0 };
}

function wantedOf(v: unknown, me: string): Wanted {
  const o = obj(v);
  mineOnly(o.source, me);
  if (o.kind === 'delegation') {
    const to = str(o.delegate);
    if (to && !tezosDecode(to)) throw bad('The baker address is not valid.');
    return { kind: 'delegate', to: to || null };
  }
  if (o.kind !== 'transaction') throw bad('This kind of operation is not supported.', 'The app asked for something this wallet does not do on Tezos.');
  const to = str(o.destination);
  if (!tezosDecode(to)) throw bad('The receiving address is not valid.', 'The app gave an address that is not a Tezos address.');
  const p = o.parameters === undefined || o.parameters === null ? null : obj(o.parameters);
  return { kind: 'pay', to, amount: whole(o.amount ?? '0'), point: p ? str(p.entrypoint) || 'default' : 'default', value: p ? (p.value as Mich) : null };
}

function contentOf(w: Wanted, me: string, counter: bigint, gas: bigint): Record<string, unknown> {
  const base = { source: me, fee: '0', counter: counter.toString(), gas_limit: gas.toString(), storage_limit: '60000' };
  if (w.kind === 'delegate') return { kind: 'delegation', ...base, ...(w.to ? { delegate: w.to } : {}) };
  return { kind: 'transaction', ...base, amount: w.amount.toString(), destination: w.to, ...(w.value ? { parameters: { entrypoint: w.point, value: w.value } } : {}) };
}

async function send(p: Record<string, unknown>, c: Ctx): Promise<OtherAsk> {
  const list = Array.isArray(p.operations) ? p.operations : [];
  if (!list.length || list.length > 50) throw bad('Send between 1 and 50 operations.');
  const wanted = list.map((v) => wantedOf(v, c.me));
  let calls: Array<Uint8Array | undefined>;
  try {
    calls = wanted.map((w) => (w.kind === 'pay' && w.value ? forgeCall(w.point, w.value) : undefined));
  } catch {
    throw bad('The contract call could not be read.', 'The app sent a Tezos contract call that could not be read.');
  }
  const silent = () => bad('The network did not answer.', 'Tezos did not answer. Start again in the app.');
  const [head, me] = await Promise.all([svc<{ hash?: string }>(c.net.id, `${HEAD}/header`), tezosAccount(c.net, c.me)]).catch(() => {
    throw silent();
  });
  if (!head.hash) throw silent();
  if (!me.balance || big(me.balance) === 0n) throw bad('The account is empty.', 'Send a little XTZ to this wallet first.');
  let counter = big(me.counter);
  const roof = BigInt(Math.min(1_040_000, Math.floor(1_300_000 / (wanted.length + 1))));
  const contents: Array<Record<string, unknown>> = [];
  if (!me.revealed) contents.push({ kind: 'reveal', source: c.me, fee: '0', counter: (counter += 1n).toString(), gas_limit: '1000', storage_limit: '0', public_key: edpk(await c.pub()) });
  for (const w of wanted) contents.push(contentOf(w, c.me, (counter += 1n), roof));
  const r = await svc<Tried>(c.net.id, `${HEAD}/helpers/scripts/simulate_operation`, { json: { chain_id: CHAIN, operation: { branch: head.hash, contents, signature: NO_SIGNATURE } } }).catch(() => null);
  const results = (r?.contents ?? []).filter((x) => x.kind !== 'reveal');
  const tested = results.length === wanted.length;
  const works = tested && results.every((x) => x.metadata?.operation_result?.status === 'applied');
  const coin = coinOf(c.net);
  const lines: Line[] = [];
  const cautions: Caution[] = [];
  const sums = new Map<string, { token: string | null; id: string | null; n: bigint }>();
  const add = (token: string | null, id: string | null, n: bigint) => {
    const k = `${token}:${id}`;
    sums.set(k, { token, id, n: (sums.get(k)?.n ?? 0n) + n });
  };
  const warn = (text: string, accept = true) => {
    if (!cautions.some((x) => x.text === text)) cautions.push({ accept, text });
  };
  const steps: TezosStep[] = [];
  const allowed = new Set<string>();
  let cost = me.revealed ? 0n : REVEAL_FEE;
  let to: string | null = null;
  wanted.forEach((w, i) => {
    const m = results[i]?.metadata;
    const all = [m?.operation_result, ...(m?.internal_operation_results ?? []).map((x) => x.result)];
    const used = all.reduce((s, x) => s + (big(x?.consumed_milligas) + 999n) / 1000n, 0n);
    const gas = works ? (used * 11n) / 10n + 200n : roof;
    const storage = works ? all.reduce((s, x) => s + big(x?.paid_storage_size_diff) + (x?.allocated_destination_contract ? 257n : 0n), 0n) + 20n * (w.kind === 'pay' && w.value ? 1n : 0n) : 10_000n;
    const fee = 150n + BigInt(120 + (calls[i]?.length ?? 0)) + (gas + 9n) / 10n;
    cost += fee + (works ? storage * 250n : 0n);
    if (w.kind === 'delegate') {
      lines.push({ label: w.to ? 'Bakes with' : 'Action', value: w.to ?? 'Stop baking', mono: Boolean(w.to) });
      steps.push({ fee, gas, storage: 0n, delegate: w.to });
      return;
    }
    steps.push({ fee, gas, storage, pay: { to: w.to, amount: w.amount, ...(calls[i] ? { call: calls[i] } : {}) } });
    if (w.to !== c.me && w.amount > 0n) add(null, null, -w.amount);
    if (!w.value && w.to !== c.me) to ??= w.to;
    if (w.value) {
      const moved = w.point === 'transfer' ? tokenMoves(w.to, w.value) : [];
      if (w.point === 'approve') {
        const a = pairOf(w.value, 2);
        if (a && int(a[1]) > 0n) allowed.add(`${w.to}|${person(a[0])}`);
        else if (a) allowed.delete(`${w.to}|${person(a[0])}`);
      } else if (w.point === 'update_operators' && Array.isArray(w.value)) {
        for (const u of w.value) {
          if (Array.isArray(u)) continue;
          const x = u.args?.[0] ? pairOf(u.args[0], 3) : null;
          const k = x ? `${w.to}|${person(x[1])}` : `${w.to}|?`;
          if (u.prim === 'Left') allowed.add(k);
          else allowed.delete(k);
        }
      } else if (!moved.length) lines.push({ label: 'Action', value: shown(w.point.replace(/_/g, ' '), 60) }, { label: 'Contract', value: w.to, mono: true });
      else if (moved.length === 1 && moved[0].from === c.me) to ??= moved[0].to;
      if (!works) for (const t of moved) if (t.from === c.me && t.to !== c.me) add(t.token, t.id, -t.amount);
    }
  });
  if (works) {
    results.forEach((x, i) => {
      const w = wanted[i];
      const every: Inner[] = [...(w.kind === 'pay' && w.value ? [{ kind: 'transaction', source: c.me, destination: w.to, parameters: { entrypoint: w.point, value: w.value } }] : []), ...(x.metadata?.internal_operation_results ?? [])];
      for (const t of every) {
        if (t.kind !== 'transaction') continue;
        if (t.destination === c.me && t.source !== c.me && big(t.amount) > 0n) add(null, null, big(t.amount));
        if (t.parameters?.entrypoint !== 'transfer' || !t.parameters.value || !t.destination) continue;
        for (const y of tokenMoves(t.destination, t.parameters.value)) {
          if (y.from === y.to) continue;
          if (y.from === c.me) add(y.token, y.id, -y.amount);
          if (y.to === c.me) add(y.token, y.id, y.amount);
        }
      }
    });
  } else if (tested) warn('This would fail right now, and the network fee is still lost.');
  else warn('The network could not test this, so the wallet cannot show everything it does.');
  for (const k of [...allowed].slice(0, 4)) {
    const [token, spender] = k.split('|');
    lines.push({ label: 'Can take coins', value: spender, mono: true }, { label: 'Coin contract', value: token, mono: true });
    warn('This lets another address take these coins from your wallet later.');
  }
  const moves: Moved[] = [];
  for (const s of sums.values()) {
    if (s.n === 0n) continue;
    if (s.token === null) moves.push({ asset: coin, delta: s.n });
    else {
      const asset = await tokenOf(s.token, s.id);
      if (asset) moves.push({ asset, delta: s.n });
      else lines.push({ label: s.n < 0n ? 'You give' : 'You get', value: `${s.n < 0n ? -s.n : s.n} units of ${s.token}` });
    }
  }
  if (cost > 5_000_000n) warn(`The network fee is high: ${formatAmount(cost, 6)} XTZ.`);
  return blank(c, 'tx', {
    send: true,
    moves,
    to,
    lines: lines.slice(0, 14),
    cautions,
    fee: feeOf(c.net, cost),
    raw: JSON.stringify(list, null, 1).slice(0, 8000),
    go: (session) =>
      withKey(session, c.net.id, async (secret) => {
        const hash = await tezosDeliver(c.net, secret, c.me, steps);
        return { result: { operationHash: hash }, hash };
      }),
  });
}

function textOf(b: Uint8Array): string | null {
  if (b[0] !== 5 || b[1] !== 1 || b.length < 6) return null;
  const n = (b[2] << 24) | (b[3] << 16) | (b[4] << 8) | b[5];
  return n === b.length - 6 ? plainText(b.slice(6)) : null;
}

async function accounts(c: Ctx): Promise<{ algo: string; address: string; pubkey: string }> {
  return { algo: 'ed25519', address: c.me, pubkey: edpk(await c.pub()) };
}

export const speaker: Speaker = {
  quiet: (method, c) => (method === 'tezos_getAccounts' ? accounts(c).then((a) => [a]) : null),
  props: accounts,
  read: async (method, params, c) => {
    const p = first(params);
    mineOnly(p.account, c.me);
    if (method === 'tezos_send') return send(p, c);
    if (method !== 'tezos_sign') throw unknownMethod();
    const text = str(p.payload).replace(/^0x/i, '');
    if (!text || text.length % 2 || !/^[0-9a-f]+$/i.test(text)) throw bad('The payload must be hex.');
    const bytes = unhex(text.toLowerCase());
    if ([1, 2, 3, 0x11, 0x12, 0x13].includes(bytes[0])) throw bad('An operation cannot be signed as a message.', 'The app hid an operation inside a message, so it was refused.');
    return blank(c, 'message', {
      text: textOf(bytes) ?? plainText(bytes) ?? hex(bytes),
      go: (session) =>
        withKey(session, c.net.id, (secret) => {
          if (tezosAddressOf(edPub(secret)) !== c.me) throw new SendError('FAILED', 'This wallet cannot sign for that address.');
          return { result: { signature: b58check.encode(concat([9, 245, 205, 134, 18], edSign(blake(bytes, 32), secret))) }, hash: null };
        }),
    });
  },
};

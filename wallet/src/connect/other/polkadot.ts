import { loadCatalog, type Asset } from '../../chain/assets';
import { formatAmount } from '../../chain/format';
import { ss58Encode } from '../../chain/more/addr';
import { concat, hex, same, unhex, utf8, type Bytes } from '../../chain/more/bin';
import { blake, edPub, edSign } from '../../chain/more/crypt';
import { dotCost, dotExtras, dotKey, dotMeta, dotNow, type DotAsked } from '../../chain/more/polkadot';
import { Scale, callType, compact, readValue, type Metadata, type Value } from '../../chain/more/scale';
import { mustNetwork, type PolkadotNetwork } from '../../chain/networks';
import { SendError } from '../../chain/types';
import { UNREADABLE, bad, blank, coinOf, feeOf, first, obj, plainText, shown, str, unknownMethod, withKey } from './common';
import type { Caution, Ctx, Line, Moved, OtherAsk, Speaker } from './types';

const HOMES: Record<string, { id: string; name: string; hub: boolean }> = {
  '0x91b171bb158e2d3848fa23a9f1c25182fb8e20313b2c1eb49219da7a70ce90c3': { id: 'dotrelay', name: 'Polkadot', hub: false },
  '0xb0a8d493285c2df73290dfb7e61f870f17b41801197a149ca93654499ea3dafe': { id: 'ksmrelay', name: 'Kusama', hub: false },
  '0x68d56f15f85d3136970ec16946040bc1752654e906147f7e43e9d539d7c3de2f': { id: 'dot', name: 'Polkadot Asset Hub', hub: true },
  '0x48239ef607d7928874027a43a67689209727dfb3d3dc5e5b03a39bdc2eda771a': { id: 'ksm', name: 'Kusama Asset Hub', hub: true },
};

function hexBytes(v: unknown, name: string): Bytes {
  const t = str(v);
  if (!/^0x([0-9a-f]{2})*$/i.test(t)) throw bad(`The ${name} is not valid.`);
  return unhex(t.slice(2).toLowerCase());
}

function number(v: unknown, name: string): bigint {
  const t = str(v);
  if (!/^(0x[0-9a-f]{1,32}|\d{1,38})$/i.test(t)) throw bad(`The ${name} is not valid.`);
  return BigInt(t);
}

const words = (t: string): string => t.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();

function inside(v: Value | undefined): { [k: string]: Value } {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

function account(v: Value | undefined, ss58: number): string | null {
  const raw = typeof v === 'string' ? v : inside(v).Id;
  return typeof raw === 'string' && /^0x[0-9a-f]{64}$/.test(raw) ? ss58Encode(ss58, unhex(raw.slice(2))) : null;
}

const amount = (v: Value | undefined): bigint => (typeof v === 'bigint' ? v : typeof v === 'number' ? BigInt(v) : 0n);

interface Told {
  moves: Array<{ asset: number | null; delta: bigint }>;
  lines: Line[];
  cautions: Caution[];
  to: string | null;
}

function hubAsset(v: Value | undefined): number | null | undefined {
  const at = inside(v);
  const where = at.interior;
  if (where === 'Here') return null;
  const steps = Object.values(inside(where))[0];
  const list = Array.isArray(steps) ? steps : steps === undefined ? [] : [steps];
  const id = list.map((x) => inside(x).GeneralIndex).find((x) => x !== undefined);
  return amount(at.parents) === 0n && id !== undefined ? Number(amount(id)) : undefined;
}

function tell(v: Value, me: string, ss58: number, out: Told, depth = 0): void {
  const pallet = Object.keys(inside(v))[0] ?? '';
  const call = inside(v)[pallet];
  const method = typeof call === 'string' ? call : (Object.keys(inside(call))[0] ?? '');
  const a = typeof call === 'string' ? {} : inside(inside(call)[method]);
  const name = `${pallet}.${method}`;
  const line = (label: string, value: string, mono = false): void => {
    out.lines.push({ label, value: shown(value, 300), mono });
  };
  const warn = (text: string, accept = true): void => {
    if (!out.cautions.some((c) => c.text === text)) out.cautions.push({ accept, text });
  };
  const pay = (asset: number | null, target: Value | undefined, n: bigint): void => {
    const to = account(target, ss58);
    if (to === me) return;
    out.moves.push({ asset, delta: -n });
    out.to ??= to;
    if (!to) warn('The wallet cannot show who gets this payment.');
  };
  if (/^Balances\.transfer(_keep_alive|_allow_death)?$/.test(name)) return pay(null, a.dest, amount(a.value));
  if (/^Assets\.transfer(_keep_alive)?$/.test(name)) return pay(Number(amount(a.id)), a.target, amount(a.amount));
  if (/^Utility\.(batch|batch_all|force_batch)$/.test(name) && Array.isArray(a.calls) && depth < 4) {
    a.calls.slice(0, 40).forEach((x) => tell(x, me, ss58, out, depth + 1));
    if (a.calls.length > 40) warn(UNREADABLE.text);
    return;
  }
  switch (name) {
    case 'Balances.transfer_all': {
      const to = account(a.dest, ss58);
      out.to ??= to;
      return warn('This sends everything you have on this network.');
    }
    case 'Assets.approve_transfer':
      line('Who can spend', account(a.delegate, ss58) ?? 'Unknown', true);
      return warn('This lets another address spend a coin from your wallet.');
    case 'Proxy.add_proxy':
      line('Who can act', account(a.delegate, ss58) ?? 'Unknown', true);
      return warn(a.proxy_type === 'Any' ? 'This gives another address full control of your account. It could take everything.' : 'This lets another address act for your account.');
    case 'Staking.bond':
      return line('Stake', `#${amount(a.value)}`);
    case 'Staking.bond_extra':
      return line('Stake more', `#${amount(a.max_additional)}`);
    case 'Staking.unbond':
      return line('Unstake', `#${amount(a.value)}`);
    case 'Staking.nominate':
      return line('Validators', String(Array.isArray(a.targets) ? a.targets.length : 0));
    case 'NominationPools.join':
      line('Joins pool', String(amount(a.pool_id)));
      out.moves.push({ asset: null, delta: -amount(a.amount) });
      return;
    case 'NominationPools.bond_extra':
      if (inside(a.extra).FreeBalance !== undefined) out.moves.push({ asset: null, delta: -amount(inside(a.extra).FreeBalance) });
      return line('Action', 'add to pool');
    case 'Staking.withdraw_unbonded':
    case 'Staking.payout_stakers':
    case 'Staking.payout_stakers_by_page':
    case 'Staking.chill':
    case 'NominationPools.claim_payout':
    case 'NominationPools.unbond':
    case 'NominationPools.withdraw_unbonded':
    case 'ConvictionVoting.vote':
    case 'ConvictionVoting.remove_vote':
    case 'ConvictionVoting.unlock':
    case 'Proxy.remove_proxy':
    case 'Proxy.remove_proxies':
      if (a.poll_index !== undefined) line('Vote on', String(amount(a.poll_index)));
      return line('Action', words(method));
    case 'System.remark':
    case 'System.remark_with_event': {
      const t = typeof a.remark === 'string' ? plainText(unhex(a.remark.slice(2))) : null;
      return line('Note', t ?? String(a.remark ?? ''));
    }
    case 'AssetConversion.swap_exact_tokens_for_tokens': {
      const path = Array.isArray(a.path) ? a.path : [];
      const give = hubAsset(path[0]);
      const want = hubAsset(path[path.length - 1]);
      if (give === undefined || want === undefined) break;
      out.moves.push({ asset: give, delta: -amount(a.amount_in) });
      line('You get at least', `#${amount(a.amount_out_min)}#${want ?? ''}`);
      const to = account(a.send_to, ss58);
      if (to !== me) {
        out.to ??= to;
        warn('What you get goes to another address.');
      }
      return;
    }
    default:
  }
  if (/^(XcmPallet|PolkadotXcm)\.(limited_reserve_transfer_assets|limited_teleport_assets|transfer_assets|teleport_assets|reserve_transfer_assets|transfer_assets_using_type_and_then)$/.test(name)) {
    const list = Object.values(inside(a.assets))[0];
    let clear = Array.isArray(list) && list.length > 0;
    for (const x of Array.isArray(list) ? list : []) {
      const one = inside(x);
      const id = inside(one.id).Concrete ?? one.id;
      const which = hubAsset(id);
      const n = inside(one.fun).Fungible;
      if (which === undefined || n === undefined) clear = false;
      else out.moves.push({ asset: which, delta: -amount(n) });
    }
    line('Action', 'send to another chain');
    return warn(clear ? 'This sends coins to another chain. The wallet cannot check who gets them there.' : UNREADABLE.text);
  }
  line('Action', `${words(pallet)}: ${words(method)}`);
  return warn(UNREADABLE.text);
}

function plain(v: Value): unknown {
  if (typeof v === 'bigint') return v.toString();
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
}

export function readDotCall(m: Metadata, method: Uint8Array, me: string, ss58: number): Told & { raw: string } {
  const type = callType(m);
  if (type === null) throw new Error('Unknown network');
  const s = new Scale(method);
  const v = readValue(m, type, s);
  if (s.at !== method.length) throw new Error('Too long');
  const out: Told = { moves: [], lines: [], cautions: [], to: null };
  tell(v, me, ss58, out);
  return { ...out, raw: JSON.stringify(plain(v), null, 1).slice(0, 8000) };
}

async function transaction(p: Record<string, unknown>, c: Ctx): Promise<OtherAsk> {
  const n = mustNetwork(c.net.id) as PolkadotNetwork;
  const t = obj(p.transactionPayload ?? p.payload);
  const own = dotKey(c.me) as Bytes;
  for (const at of [p.address, t.address]) {
    const k = typeof at === 'string' ? dotKey(at) : null;
    if (at !== undefined && (!k || !same(k, own))) throw bad('This wallet does not hold the requested address.', 'The app asked for an address that is not in this wallet.');
  }
  const genesis = str(t.genesisHash).toLowerCase();
  const home = HOMES[genesis];
  if (!home || !genesis.startsWith(`0x${c.chain.split(':')[1]}`)) throw bad('The transaction is for another network.', 'The app mixed up two networks in one request, so it was refused.');
  const method = hexBytes(t.method, 'transaction');
  const asked: DotAsked = {
    era: t.era === undefined || t.era === null ? new Uint8Array([0]) : hexBytes(t.era, 'lifetime'),
    block: hexBytes(t.blockHash ?? genesis, 'block'),
    tip: number(t.tip ?? '0', 'tip'),
    asset: t.assetId === undefined || t.assetId === null || t.assetId === '' || t.assetId === '0x' ? null : hexBytes(t.assetId, 'fee coin'),
    hash: Number(t.mode ?? 0) === 1 && t.metadataHash ? hexBytes(t.metadataHash, 'metadata') : null,
  };
  if (asked.block.length !== 32 || (asked.era.length !== 2 && !(asked.era.length === 1 && asked.era[0] === 0)) || (asked.hash && asked.hash.length !== 32) || (t.version !== undefined && Number(t.version) !== 4)) throw bad('The transaction is not valid.', 'The app sent a transaction in a form the wallet cannot read.');
  const now = await dotNow(home.id, genesis).catch(() => null);
  if (!now) throw bad('The network did not answer.', `${home.name} did not answer. Start again in the app.`);
  if (number(t.specVersion, 'version') !== BigInt(now.spec) || number(t.transactionVersion, 'version') !== BigInt(now.tx)) throw bad('The transaction was made for an older version of the network.', `${home.name} was just updated. Reload the app and start again.`);
  const m = await dotMeta(home.id, now.spec).catch(() => null);
  if (!m) throw bad('The network did not answer.', `${home.name} did not answer. Start again in the app.`);
  let told: ReturnType<typeof readDotCall>;
  let x: { extra: Bytes; more: Bytes };
  try {
    told = readDotCall(m, method, c.me, n.ss58);
  } catch {
    throw bad('The transaction could not be read.', 'The app sent a Polkadot transaction that could not be read.');
  }
  try {
    x = dotExtras(m, now, Number(number(t.nonce, 'nonce')), asked);
  } catch (e) {
    throw bad('This network was updated.', e instanceof SendError ? e.message : null);
  }
  const coin = coinOf(c.net);
  const list = await loadCatalog(n.id);
  const assetOf = async (id: number | null): Promise<Asset> => {
    if (id === null) return coin;
    const known = home.hub ? list.find((a) => a.address === String(id)) : undefined;
    if (known) return known;
    const { readToken } = await import('../../chain/engine');
    return readToken(n.id, String(id)).catch(() => ({ net: n.id, address: String(id), symbol: `#${id}`, name: `Asset ${id}`, decimals: 0 }));
  };
  const sums = new Map<number | null, bigint>();
  for (const x of told.moves) sums.set(x.asset, (sums.get(x.asset) ?? 0n) + x.delta);
  const moves: Moved[] = [];
  for (const [id, delta] of sums) if (delta !== 0n) moves.push({ asset: await assetOf(id), delta });
  const lines: Line[] = [];
  for (const l of told.lines) {
    const n2 = /^#(\d+)(?:#(\d*))?$/.exec(l.value);
    if (!n2) lines.push(l);
    else {
      const a = await assetOf(n2[2] ? Number(n2[2]) : null);
      lines.push({ ...l, value: `${formatAmount(BigInt(n2[1]), a.decimals)} ${a.symbol}` });
    }
  }
  lines.push({ label: 'Chain', value: home.name });
  if (asked.tip > 0n) lines.push({ label: 'Tip', value: `${formatAmount(asked.tip, n.decimals)} ${n.symbol}` });
  const cautions = [...told.cautions];
  if (asked.asset) cautions.push({ accept: false, text: 'The network fee is paid in another coin, not in the one shown here.' });
  if (asked.tip > 10n ** BigInt(n.decimals)) cautions.push({ accept: true, text: 'This transaction pays a high tip on top of the fee.' });
  const cost = await dotCost(home.id, own, method, x);
  return blank(c, 'tx', {
    moves,
    to: told.to,
    lines: lines.slice(0, 14),
    cautions,
    fee: cost && !asked.asset ? feeOf(c.net, cost + asked.tip) : null,
    raw: told.raw,
    go: (session) =>
      withKey(session, n.id, (secret) => {
        const pub = edPub(secret);
        if (!same(pub, own)) throw new SendError('FAILED', 'This wallet cannot sign for that address.');
        const whole = concat(method, x.extra, x.more);
        const signature = edSign(whole.length > 256 ? blake(whole, 32) : whole, secret);
        const body = concat([0x84, 0], pub, [0], signature, x.extra, method);
        const raw = concat(compact(body.length), body);
        return { result: { id: 1, signature: `0x00${hex(signature)}`, ...(t.withSignedTransaction === true ? { signedTransaction: `0x${hex(raw)}` } : {}) }, hash: `0x${hex(blake(raw, 32))}` };
      }),
  });
}

const OPEN = utf8('<Bytes>');
const SHUT = utf8('</Bytes>');

export function wrapBytes(b: Uint8Array): Bytes {
  const has = b.length >= 15 && same(b.subarray(0, 7), OPEN) && same(b.subarray(b.length - 8), SHUT);
  return has ? (b.slice() as Bytes) : concat(OPEN, b, SHUT);
}

export const speaker: Speaker = {
  read: async (method, params, c) => {
    const p = first(params);
    if (method === 'polkadot_signTransaction') return transaction(p, c);
    if (method !== 'polkadot_signMessage') throw unknownMethod();
    const own = dotKey(c.me) as Bytes;
    const k = typeof p.address === 'string' ? dotKey(p.address) : null;
    if (p.address !== undefined && (!k || !same(k, own))) throw bad('This wallet does not hold the requested address.', 'The app asked for an address that is not in this wallet.');
    const text = str(p.message ?? p.data);
    if (!text) throw bad('The message must be text.');
    const body = /^0x([0-9a-f]{2})*$/i.test(text) ? unhex(text.slice(2).toLowerCase()) : utf8(text);
    const bytes = wrapBytes(body);
    const seen = bytes.slice(7, bytes.length - 8);
    return blank(c, 'message', {
      text: plainText(seen) ?? hex(seen),
      go: (session) => withKey(session, c.net.id, (secret) => ({ result: { signature: `0x${hex(edSign(bytes, secret))}` }, hash: null })),
    });
  },
};

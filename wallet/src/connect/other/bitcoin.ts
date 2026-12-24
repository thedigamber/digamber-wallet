import { sha256 } from '@noble/hashes/sha2.js';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import type { Session } from '../../app/store';
import { SendError, type SendPlan } from '../../chain/types';
import { formatAmount } from '../../chain/format';
import { mustNetwork, type CoinNetwork, type UtxoNetwork } from '../../chain/networks';
import { utxoPlan, utxoPush, utxoSend } from '../../chain/utxo';
import { normalizeAddress } from '../../chain/uri';
import { ecPub } from '../../chain/more/crypt';
import { utxoKey } from '../../core/keys';
import { b64Of, bad, blank, bytesOf, coinOf, feeOf, first, hexOf, mineOnly, plainText, shown, str, unknownMethod, whole, withKey } from './common';
import type { Ctx, Line, OtherAsk, Speaker } from './types';

const MAGIC: Record<string, string> = { btc: 'Bitcoin Signed Message:\n', ltc: 'Litecoin Signed Message:\n', doge: 'Dogecoin Signed Message:\n', dash: 'DarkCoin Signed Message:\n' };

interface Kind {
  id: string;
  name: string;
  symbol: string;
  decimals: number;
  path: string;
  segwit: boolean;
  bech32?: string;
  pubKeyHash: number;
  scriptHash: number;
  wif: number;
}

function size(n: number): number[] {
  return n < 0xfd ? [n] : n <= 0xffff ? [0xfd, n & 255, n >> 8] : [0xfe, n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
}

function join(...parts: Array<Uint8Array | number[]>): Uint8Array {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export function btcMessageHash(net: string, message: Uint8Array): Uint8Array {
  const head = new TextEncoder().encode(MAGIC[net] ?? MAGIC.btc);
  return sha256(sha256(join([head.length], head, size(message.length), message)));
}

async function withBtcKey<T>(session: Session, n: Kind, work: (priv: Uint8Array, pub: Uint8Array) => T | Promise<T>): Promise<T> {
  const own = mustNetwork(n.id);
  if (own.family !== 'utxo') return withKey(session, n.id, (secret) => work(secret, ecPub(secret)));
  const k = utxoKey(session.phrase, own);
  try {
    return await work(k.priv, k.pub);
  } finally {
    k.priv.fill(0);
  }
}

function tagged(tag: string, message: Uint8Array): Uint8Array {
  const t = sha256(new TextEncoder().encode(tag));
  return sha256(join(t, t, message));
}

export async function bip322(n: Kind, message: Uint8Array, priv: Uint8Array, pub: Uint8Array): Promise<string> {
  const btc = await import('@scure/btc-signer');
  const pay = btc.p2wpkh(pub, { bech32: n.bech32 ?? 'bc', pubKeyHash: n.pubKeyHash, scriptHash: n.scriptHash, wif: n.wif });
  const loose = { allowUnknownOutputs: true, allowUnknownInputs: true, disableScriptCheck: true, version: 0, lockTime: 0 };
  const spend = btc.RawTx.encode({
    version: 0,
    segwitFlag: false,
    inputs: [{ txid: new Uint8Array(32), index: 0xffffffff, finalScriptSig: join([0x00, 0x20], tagged('BIP0322-signed-message', message)), sequence: 0 }],
    outputs: [{ amount: 0n, script: pay.script }],
    witnesses: undefined,
    lockTime: 0,
  } as never);
  const id = sha256(sha256(spend)).reverse();
  const tx = new btc.Transaction(loose as never);
  tx.addInput({ txid: hexOf(id), index: 0, sequence: 0, witnessUtxo: { script: pay.script, amount: 0n } });
  tx.addOutput({ script: new Uint8Array([0x6a]), amount: 0n });
  tx.sign(priv);
  tx.finalize();
  const w = tx.getInput(0).finalScriptWitness ?? [];
  return hexOf(join(size(w.length), ...w.map((x) => join(size(x.length), x))));
}

function account(c: Ctx): { net: Kind; own: UtxoNetwork | CoinNetwork } {
  const n = mustNetwork(c.net.id);
  if (n.family === 'coin') return { own: n, net: { id: n.id, name: n.name, symbol: n.symbol, decimals: n.decimals, path: n.path, segwit: false, pubKeyHash: 0x4c, scriptHash: 0x10, wif: 0xcc } };
  if (n.family !== 'utxo') throw bad('This network is not supported.');
  return { own: n, net: n };
}

async function transfer(p: Record<string, unknown>, c: Ctx): Promise<OtherAsk> {
  const { net, own } = account(c);
  mineOnly(p.changeAddress, c.me);
  const to = normalizeAddress(net.id, str(p.recipientAddress));
  if (!to) throw bad('The receiving address is not valid.', `The app gave an address that is not a ${net.name} address.`);
  const amount = whole(p.amount);
  const memo = str(p.memo).replace(/^0x/, '');
  if (memo && (!/^([0-9a-f]{2})+$/i.test(memo) || memo.length > 160)) throw bad('The memo is not valid.');
  const note = memo ? Uint8Array.from(memo.match(/../g) as string[], (x) => parseInt(x, 16)) : null;
  const coin = coinOf(own);
  let plan: SendPlan;
  let deliver: (session: Session) => Promise<string>;
  try {
    if (own.family === 'coin') {
      if (note) throw new SendError('FAILED', 'Notes are not supported here.');
      const { family } = await import('../../chain/more/coin');
      const ready = await family.plan({ net: own, asset: coin, from: c.me, to, amount, max: false });
      plan = ready;
      deliver = (session) => withKey(session, own.id, (secret) => family.send(secret, ready));
    } else {
      const ready = await utxoPlan({ asset: coin, from: c.me, to, amount, note });
      plan = ready;
      deliver = async (session) => {
        const k = utxoKey(session.phrase, own);
        try {
          return await utxoSend(k, ready);
        } finally {
          k.priv.fill(0);
        }
      };
    }
  } catch (e) {
    throw bad(e instanceof SendError ? e.message : 'The payment could not be prepared.', e instanceof SendError ? e.message : null);
  }
  const lines: Line[] = note ? [{ label: 'Note', value: plainText(note) ?? hexOf(note) }] : [];
  return blank(c, 'tx', {
    send: true,
    moves: [{ asset: coin, delta: -amount }],
    to,
    lines,
    fee: feeOf(own, plan.fee.typical),
    go: async (session) => {
      const txid = await deliver(session);
      return { result: { txid }, hash: txid };
    },
  });
}

async function psbt(p: Record<string, unknown>, c: Ctx): Promise<OtherAsk> {
  const { net, own: chain } = account(c);
  const btc = await import('@scure/btc-signer');
  const params = { bech32: net.bech32 ?? 'xx', pubKeyHash: net.pubKeyHash, scriptHash: net.scriptHash, wif: net.wif };
  const bytes = bytesOf(p.psbt);
  const make = () => btc.Transaction.fromPSBT(bytes, { allowUnknownOutputs: true, allowUnknownInputs: true });
  let tx: ReturnType<typeof make>;
  try {
    tx = make();
  } catch {
    throw bad('The transaction could not be read.', 'The app sent a transaction that could not be read.');
  }
  const mine = hexOf(btc.OutScript.encode(btc.Address(params).decode(c.me)));
  const given = Array.isArray(p.signInputs) ? (p.signInputs as Array<Record<string, unknown>>) : [];
  const asked = new Set<number>();
  for (const s of given) {
    mineOnly(s.address, c.me);
    const types = Array.isArray(s.sighashTypes) ? (s.sighashTypes as unknown[]).map(Number) : [1];
    if (types.some((t) => t !== 1 && t !== 0)) throw bad('Only full signatures are supported.', 'The app asked for a signature that could be reused for another payment, so it was refused.');
    asked.add(Number(s.index));
  }
  let ours = 0n;
  let others = 0n;
  let known = true;
  const own: number[] = [];
  for (let i = 0; i < tx.inputsLength; i += 1) {
    const x = tx.getInput(i);
    const prev = x.nonWitnessUtxo && x.index !== undefined ? x.nonWitnessUtxo.outputs[x.index] : undefined;
    const u = x.witnessUtxo ?? prev;
    if (!u?.script || u.amount === undefined) {
      known = false;
      continue;
    }
    if (hexOf(u.script) === mine) {
      if (x.sighashType !== undefined && x.sighashType !== 1 && x.sighashType !== 0) throw bad('Only full signatures are supported.', 'The app asked for a signature that could be reused for another payment, so it was refused.');
      if (!given.length || asked.has(i)) {
        own.push(i);
        ours += u.amount;
      }
    } else others += u.amount;
  }
  if (!own.length) throw bad('No input belongs to this wallet.', 'The app sent a transaction that does not spend from this wallet.');
  let back = 0n;
  let away = 0n;
  const lines: Line[] = [];
  const gets: Line[] = [];
  let to: string | null = null;
  for (let i = 0; i < tx.outputsLength; i += 1) {
    const o = tx.getOutput(i);
    if (!o.script || o.amount === undefined) throw bad('An output of the transaction could not be read.');
    if (hexOf(o.script) === mine) {
      back += o.amount;
      continue;
    }
    away += o.amount;
    let where = '';
    try {
      where = btc.Address(params).encode(btc.OutScript.decode(o.script));
    } catch {
      where = '';
    }
    if (o.script[0] === 0x6a) lines.push({ label: 'Note', value: plainText(o.script.slice(o.script[1] === 0x4c ? 3 : 2)) ?? hexOf(o.script) });
    else gets.push({ label: `${formatAmount(o.amount, net.decimals)} ${net.symbol} to`, value: where || 'Unknown script', mono: true });
    if (!to && where) to = where;
  }
  if (gets.length !== 1 || !to) {
    to = null;
    lines.unshift(...gets);
  }
  const cost = ours + others - back - away;
  if (known && cost < 0n) throw bad('The transaction spends more than it has.', 'The app sent a transaction that does not add up, so it was refused.');
  const send = p.broadcast === true;
  const alone = known && others === 0n;
  return blank(c, 'tx', {
    send,
    moves: [{ asset: coinOf(chain), delta: back - ours + (alone ? cost : 0n) }],
    to,
    lines: lines.slice(0, 12),
    fee: alone ? feeOf(chain, cost) : null,
    cautions: known ? (others === 0n && cost > 200_000n + ours / 10n ? [{ accept: true, text: 'The network fee in this transaction is very high.' }] : []) : [{ accept: true, text: 'Some coins in this transaction come from others and could not be checked.' }],
    raw: b64Of(bytes),
    go: async (session) => {
      const t = make();
      await withBtcKey(session, net, (priv) => own.forEach((i) => t.signIdx(priv, i, [1])));
      const signed = b64Of(t.toPSBT());
      if (!send) return { result: { psbt: signed }, hash: null };
      t.finalize();
      const txid = chain.family === 'coin' ? await (await import('../../chain/more/coin')).coinPush(chain, t.hex, t.id) : await utxoPush(net.id, t.hex, t.id);
      return { result: { psbt: signed, txid }, hash: txid };
    },
  });
}

async function message(p: Record<string, unknown>, c: Ctx): Promise<OtherAsk> {
  const { net } = account(c);
  mineOnly(p.address, c.me);
  if (typeof p.message !== 'string' || !p.message) throw bad('The message must be text.');
  const bytes = new TextEncoder().encode(p.message);
  const simple = p.protocol === 'bip322';
  if (simple && !net.segwit) throw bad('This kind of signature is not supported on this network.');
  return blank(c, 'message', {
    text: shown(p.message),
    go: async (session) => {
      const hash = btcMessageHash(net.id, bytes);
      if (simple) return withBtcKey(session, net, async (priv, pub) => ({ result: { address: c.me, signature: await bip322(net, bytes, priv, pub) }, hash: null }));
      const signature = await withBtcKey(session, net, (priv) => {
        const s = secp256k1.sign(hash, priv, { prehash: false, format: 'recovered' });
        return join([(net.segwit ? 39 : 31) + s[0]], s.slice(1));
      });
      return { result: { address: c.me, signature: hexOf(signature), messageHash: hexOf(hash) }, hash: null };
    },
  });
}

async function addresses(c: Ctx): Promise<unknown> {
  const { net } = account(c);
  return [{ address: c.me, publicKey: hexOf(await c.pub()), path: net.path, intention: 'payment' }];
}

export const speaker: Speaker = {
  quiet: (method, c) => (method === 'getAccountAddresses' ? addresses(c) : null),
  props: async (c) => ({ bip122_getAccountAddresses: JSON.stringify(await addresses(c)) }),
  read: async (method, params, c) => {
    const p = first(params);
    mineOnly(p.account, c.me);
    if (method === 'sendTransfer') return transfer(p, c);
    if (method === 'signPsbt') return psbt(p, c);
    if (method === 'signMessage') return message(p, c);
    throw unknownMethod();
  },
};

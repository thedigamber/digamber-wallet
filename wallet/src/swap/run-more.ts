import { hexlify, getBytes } from 'ethers';
import { nativeOf } from '../chain/assets';
import { mustNetwork } from '../chain/networks';
import { normalizeAddress } from '../chain/uri';
import { utxoKey } from '../core/keys';
import { SendError, type FeeQuote } from '../chain/types';
import type { UtxoNetwork } from '../chain/networks';
import type { Signer } from '../chain/engine';
import type { Offer, Ready, SwapAction, SwapAsk } from './types';
import { NoOffer } from './types';
import { RouteError, tronSecret, type Review } from './run';
import { whole } from './units';

type Draft = Omit<Review, 'offer' | 'ready'>;
type Act<K extends SwapAction['kind']> = Extract<SwapAction, { kind: K }>;

const FAILS = 'This route would fail right now. Pick another one.';
const UNSAFE = 'This route asks for more than it should, so it was stopped. Pick another one.';
const LESS = 'This route would give you less than it promises. Pick another one.';

const fee = (typical: bigint, max = typical): FeeQuote => ({ gasless: false, sponsor: null, typical, max });

function coinOf(net: string): { symbol: string; decimals: number } {
  const n = mustNetwork(net);
  return { symbol: n.symbol, decimals: n.decimals };
}

async function withKey<T>(signer: Signer, net: string, work: (secret: Uint8Array) => Promise<T>): Promise<T> {
  const { moreSecret } = await import('../core/more-keys');
  const secret = moreSecret(signer.phrase, net);
  try {
    return await work(secret);
  } finally {
    secret.fill(0);
  }
}

export async function depositDraft(ask: SwapAsk, balance: bigint, amount: bigint, memo: string): Promise<Draft> {
  const n = mustNetwork(ask.from.net);
  const { cosmosDeliver, cosmosNet, feeUnits, gasCoins } = await import('../chain/more/cosmos');
  const { bechBytes, thorDeposit } = await import('../chain/more/cosmos-tx');
  const c = cosmosNet(n);
  const gas = 50_000_000n;
  const coins = gasCoins(c, gas);
  const cost = feeUnits(c, coins);
  if (amount + cost > balance) throw new SendError('TOO_MUCH', `This amount and the network fee add up to more ${n.symbol} than you have.`);
  const chain = ask.from.net === 'rune' ? 'THOR' : 'MAYA';
  const message = thorDeposit(bechBytes(c.prefix, ask.sender), { chain, symbol: n.symbol, ticker: n.symbol }, amount.toString(), memo);
  return {
    fee: fee(cost),
    feeCoin: coinOf(ask.from.net),
    toll: 0n,
    allow: false,
    checked: true,
    note: null,
    go: async (signer, report) => {
      report('send');
      return withKey(signer, n.id, (secret) => cosmosDeliver(c, secret, ask.sender, { messages: [message], memo: '', fee: coins, gas }));
    },
  };
}

export async function tronDraft(ask: SwapAsk, balance: bigint, a: Act<'tron'> | Act<'tronCall'>, offer: Offer): Promise<Draft> {
  const { erc20 } = await import('../chain/evm');
  const { tronAllowance, tronBalances, tronCallRaw, tronHex, tronPush, tronStatus } = await import('../chain/tron');
  const { readTronTx } = await import('../connect/tron');
  if (ask.amount > balance) throw new SendError('TOO_MUCH', `You have less ${ask.from.symbol} than this amount.`);
  const token = ask.from.address;
  let contract: string;
  let limit: bigint;
  let value: bigint;
  let raw: Uint8Array | null = null;
  let data: Uint8Array | null = null;
  if (a.kind === 'tron') {
    const t = readTronTx(a.tx);
    if (t.owner !== ask.sender || t.action.type !== 'contract') throw new RouteError(UNSAFE);
    if (t.action.contract === token || ['approve', 'approveAll', 'token', 'pull', 'item'].includes(t.action.action.type)) throw new RouteError(UNSAFE);
    contract = t.action.contract;
    value = t.action.value;
    limit = t.feeLimit;
    raw = getBytes(`0x${t.rawHex}`);
  } else {
    const { tronFromEvm } = await import('../core/keys');
    contract = /^T/.test(a.to) ? a.to : tronFromEvm(a.to);
    if (contract === token) throw new RouteError(UNSAFE);
    value = a.value;
    limit = a.feeLimit;
    const body = getBytes(a.data.startsWith('0x') ? a.data : `0x${a.data}`);
    if (a.selector && body.length % 32 === 0) {
      const { id } = await import('ethers');
      data = getBytes(id(a.selector).slice(0, 10) + hexlify(body).slice(2));
    } else data = body;
  }
  if (value > (token ? 0n : ask.amount) + 60_000_000n) throw new RouteError(UNSAFE);
  const spender = a.spender ? (/^T/.test(a.spender) ? a.spender : (await import('../core/keys')).tronFromEvm(a.spender)) : null;
  const allowance = token && spender ? await tronAllowance(ask.sender, token, spender).catch(() => 0n) : ask.amount;
  const need = Boolean(token && spender && allowance < ask.amount);
  const native = (await tronBalances(ask.sender, [nativeOf('tron')])).balances.get('tron:native') ?? 0n;
  const typical = offer.gasUsd !== null && ask.nativeUsd ? BigInt(Math.ceil((offer.gasUsd / ask.nativeUsd) * 1e6)) : limit / 2n;
  const cost = fee(typical + (need ? 8_000_000n : 0n), limit + (need ? 30_000_000n : 0n));
  if (value + cost.typical > native) throw new SendError(token ? 'NO_GAS' : 'TOO_MUCH', 'You need more TRX for this swap and its network fee.');
  return {
    fee: cost,
    feeCoin: coinOf('tron'),
    toll: token ? value : value - ask.amount > 0n ? value - ask.amount : 0n,
    allow: need,
    checked: false,
    note: null,
    go: async (signer, report) => {
      const key = tronSecret(signer);
      if (need && token && spender) {
        report('allow');
        const call = getBytes(erc20.encodeFunctionData('approve', [`0x${hexlify(tronHex(spender)).slice(4)}`, ask.amount]));
        const hash = await tronPush(await tronCallRaw({ from: ask.sender, contract: token, data: call, value: 0n, feeLimit: 30_000_000n }), key);
        report('confirm');
        const until = Date.now() + 60_000;
        let state: string = 'pending';
        while (state === 'pending' && Date.now() < until) {
          await new Promise((done) => setTimeout(done, 2000));
          state = await tronStatus(hash).catch(() => 'pending');
        }
        if (state !== 'done') throw new SendError('FAILED', 'The permission did not go through, so nothing was swapped.');
      }
      report('send');
      const body = raw ?? (await tronCallRaw({ from: ask.sender, contract, data: data as Uint8Array, value, feeLimit: limit }));
      return tronPush(body, key);
    },
  };
}

export async function tonDraft(ask: SwapAsk, balance: bigint, a: Act<'ton'>): Promise<Draft> {
  const n = mustNetwork('ton');
  const { mustTon, readBoc, Slice } = await import('../chain/more/cell');
  const { tonDeliver, tonJetton, tonState } = await import('../chain/more/ton');
  if (ask.amount > balance) throw new SendError('TOO_MUCH', `You have less ${ask.from.symbol} than this amount.`);
  const wallet = ask.from.address ? await tonJetton(n, ask.sender, ask.from.address) : null;
  let tokens = 0n;
  let value = 0n;
  const messages = a.messages.map((m) => {
    const to = mustTon(m.address);
    const body = m.cell ? readBoc(m.cell) : null;
    if (wallet) {
      const mine = mustTon(wallet);
      if (hexlify(mine.hash) !== hexlify(to.hash) || !body) throw new RouteError(UNSAFE);
      const s = new Slice(body);
      if (Number(s.uint(32)) !== 0x0f8a7ea5) throw new RouteError(UNSAFE);
      s.uint(64);
      tokens += s.coins();
      s.address();
      const back = s.address();
      if (back && hexlify(back.hash) !== hexlify(mustTon(ask.sender).hash)) throw new RouteError(UNSAFE);
    }
    value += m.value;
    return { to, amount: m.value, bounce: true, body };
  });
  if (wallet && tokens !== ask.amount) throw new RouteError(UNSAFE);
  const room = 1_500_000_000n;
  if (value > (wallet ? 0n : ask.amount) + room) throw new RouteError(UNSAFE);
  const state = await tonState(n, ask.sender);
  const extra = wallet ? value : value - ask.amount;
  if (value + 30_000_000n > state.balance) throw new SendError(wallet ? 'NO_GAS' : 'TOO_MUCH', `Keep about ${Number(extra + 30_000_000n) / 1e9} ${n.symbol} for this swap's network fee. Most of it comes back.`);
  return {
    fee: fee(extra / 3n > 0n ? extra / 3n : 50_000_000n, extra + 30_000_000n),
    feeCoin: coinOf('ton'),
    toll: 0n,
    allow: false,
    checked: false,
    note: 'Most of this fee comes back to you after the swap.',
    go: async (signer, report) => {
      report('send');
      return withKey(signer, 'ton', (secret) => tonDeliver(n, secret, ask.sender, { seqno: state.seqno, deploy: !state.active, messages }));
    },
  };
}

export async function suiDraft(ask: SwapAsk, ready: Ready, a: Act<'sui'>): Promise<Draft> {
  const n = mustNetwork('sui');
  const { coinType, gql, suiExecute } = await import('../chain/more/sui');
  const { suiNorm, SUI_TYPE } = await import('../chain/more/sui-tx');
  const { unb64 } = await import('../chain/more/bin');
  const bytes = unb64(a.tx);
  const me = suiNorm(ask.sender);
  const owner = hexlify(bytes).includes(me.slice(2));
  if (!owner) throw new RouteError(UNSAFE);
  interface Change {
    address?: string;
    coinType?: string;
    amount?: string;
  }
  const r = await gql<{ simulateTransaction?: { effects?: { transaction?: { sender?: { address?: string }; effects?: { status?: string; balanceChangesJson?: Change[]; gasEffects?: { gasSummary?: { computationCost?: string; storageCost?: string; storageRebate?: string } } } } } } }>(
    n,
    'query($t:JSON!){simulateTransaction(transaction:$t,checksEnabled:true){effects{transaction{sender{address}effects{status balanceChangesJson gasEffects{gasSummary{computationCost storageCost storageRebate}}}}}}}',
    { t: { bcs: { value: a.tx } } },
  );
  const t = r.simulateTransaction?.effects?.transaction;
  if (!t || t.effects?.status !== 'SUCCESS') throw new RouteError(FAILS);
  if (suiNorm(String(t.sender?.address)) !== me) throw new RouteError(UNSAFE);
  const g = t.effects.gasEffects?.gasSummary;
  const used = whole(g?.computationCost) + whole(g?.storageCost) - whole(g?.storageRebate);
  const cost = used > 0n ? used : 5_000_000n;
  const mine = new Map<string, bigint>();
  for (const c of t.effects.balanceChangesJson ?? []) if (c.address && suiNorm(c.address) === me && c.coinType && c.amount) mine.set(coinType(c.coinType), (mine.get(coinType(c.coinType)) ?? 0n) + BigInt(c.amount));
  const paid = ask.from.address ? coinType(ask.from.address) : SUI_TYPE;
  for (const [type, delta] of mine) {
    const limit = (type === paid ? ask.amount : 0n) + (type === SUI_TYPE ? cost + 60_000_000n : 0n);
    if (-delta > limit) throw new RouteError(UNSAFE);
  }
  if (ask.to.net === 'sui' && (mine.get(ask.to.address ? coinType(ask.to.address) : SUI_TYPE) ?? 0n) + (ask.to.address ? 0n : cost) < ready.min) throw new RouteError(LESS);
  return {
    fee: fee(cost, cost * 2n),
    feeCoin: coinOf('sui'),
    toll: 0n,
    allow: false,
    checked: true,
    note: null,
    go: async (signer, report) => {
      report('send');
      return withKey(signer, 'sui', (secret) => suiExecute(n, secret, bytes));
    },
  };
}

export async function psbtDraft(ask: SwapAsk, a: Act<'psbt'>): Promise<Draft> {
  const n = mustNetwork(ask.from.net) as UtxoNetwork;
  const btc = await import('@scure/btc-signer');
  const { utxoPush } = await import('../chain/utxo');
  const network = { bech32: n.bech32 ?? 'xx', pubKeyHash: n.pubKeyHash, scriptHash: n.scriptHash, wif: n.wif };
  const make = () => btc.Transaction.fromPSBT(getBytes(`0x${a.psbt.replace(/^0x/, '')}`), { allowUnknownOutputs: true });
  const tx = make();
  const mine = btc.OutScript.encode(btc.Address(network).decode(ask.sender));
  let inSum = 0n;
  for (let i = 0; i < tx.inputsLength; i++) {
    const u = tx.getInput(i).witnessUtxo;
    if (!u || hexlify(u.script) !== hexlify(mine)) throw new RouteError(UNSAFE);
    inSum += u.amount;
  }
  let away = 0n;
  let back = 0n;
  for (let i = 0; i < tx.outputsLength; i++) {
    const o = tx.getOutput(i);
    if (!o.script || o.amount === undefined) throw new RouteError(UNSAFE);
    if (hexlify(o.script) === hexlify(mine)) back += o.amount;
    else away += o.amount;
  }
  const cost = inSum - away - back;
  if (away > ask.amount || cost < 0n || cost > 200_000n + ask.amount / 20n || !normalizeAddress(n.id, a.to)) throw new RouteError(UNSAFE);
  return {
    fee: fee(cost),
    feeCoin: coinOf(ask.from.net),
    toll: 0n,
    allow: false,
    checked: true,
    note: null,
    go: async (signer, report) => {
      report('sign');
      const keys = utxoKey(signer.phrase, n);
      const final = make();
      try {
        final.sign(keys.priv);
      } finally {
        keys.priv.fill(0);
      }
      final.finalize();
      report('send');
      return utxoPush(n.id, final.hex, final.id);
    },
  };
}

type Json = Record<string, unknown>;

export async function cosmosDraft(ask: SwapAsk, a: Act<'cosmos'>): Promise<Draft> {
  const n = mustNetwork(ask.from.net);
  const { cosmosCoins, cosmosDeliver, cosmosGas, cosmosNet, feeUnits, gasCoins } = await import('../chain/more/cosmos');
  const { burnMessage, executeContract, ibcTransfer, msgSend } = await import('../chain/more/cosmos-tx');
  const c = cosmosNet(n);
  const denom = ask.from.address ?? c.denom;
  if (a.chain !== c.chain || a.messages.length !== 1) throw new NoOffer('none');
  const m = a.messages[0];
  const j = JSON.parse(m.json) as Json;
  const spend = (coins: unknown) => {
    const list = (Array.isArray(coins) ? coins : [coins]) as Array<{ denom?: string; amount?: string }>;
    if (list.length !== 1 || list[0].denom !== denom || BigInt(list[0].amount ?? '0') > ask.amount) throw new RouteError(UNSAFE);
    return { denom, amount: String(list[0].amount) };
  };
  const own = (v: unknown) => {
    if (v !== ask.sender) throw new RouteError(UNSAFE);
    return ask.sender;
  };
  let message;
  if (/MsgTransfer$/.test(m.type)) {
    const h = (j.timeout_height ?? {}) as { revision_number?: string; revision_height?: string };
    message = ibcTransfer({ port: String(j.source_port), channel: String(j.source_channel), token: spend(j.token), sender: own(j.sender), receiver: String(j.receiver), timeoutNs: BigInt(String(j.timeout_timestamp ?? '0')), revision: h.revision_height && h.revision_height !== '0' ? { number: BigInt(h.revision_number ?? '0'), height: BigInt(h.revision_height) } : null, memo: String(j.memo ?? '') });
  } else if (m.type === '/cosmwasm.wasm.v1.MsgExecuteContract') {
    message = executeContract({ sender: own(j.sender), contract: String(j.contract), msg: j.msg, funds: [spend(j.funds)] });
  } else if (m.type === '/cosmos.bank.v1beta1.MsgSend') {
    message = msgSend(own(j.from_address), String(j.to_address), [spend(j.amount)]);
  } else if (/circle\.cctp\.v1\.MsgDepositForBurn(WithCaller)?$/.test(m.type)) {
    if (j.burn_token !== denom || BigInt(String(j.amount ?? '0')) > ask.amount) throw new RouteError(UNSAFE);
    message = burnMessage({ from: own(j.from), amount: String(j.amount), domain: Number(j.destination_domain ?? 0), recipient: String(j.mint_recipient), token: denom, caller: j.destination_caller ? String(j.destination_caller) : null });
  } else throw new NoOffer('none');
  const [gas, coins] = await Promise.all([cosmosGas(c, ask.sender, [message], '', 900_000n), cosmosCoins(c, ask.sender)]);
  const pay = gasCoins(c, gas);
  const cost = feeUnits(c, pay);
  const native = coins.get(c.denom) ?? 0n;
  if ((coins.get(denom) ?? 0n) < ask.amount) throw new SendError('TOO_MUCH', `You have less ${ask.from.symbol} than this amount.`);
  if (native < cost + (denom === c.denom ? ask.amount : 0n)) throw new SendError(denom === c.denom ? 'TOO_MUCH' : 'NO_GAS', `You need a little more ${n.symbol} on ${n.name} for the network fee.`);
  return {
    fee: fee(cost),
    feeCoin: coinOf(ask.from.net),
    toll: 0n,
    allow: false,
    checked: true,
    note: null,
    go: async (signer, report) => {
      report('send');
      return withKey(signer, n.id, (secret) => cosmosDeliver(c, secret, ask.sender, { messages: [message], memo: '', fee: pay, gas }));
    },
  };
}

export async function nearDraft(ask: SwapAsk, a: Act<'near'>): Promise<Draft> {
  const n = mustNetwork('near');
  const { family, nearDeliver } = await import('../chain/more/near');
  const { utf8 } = await import('../chain/more/bin');
  const contract = a.calls[0]?.contract;
  if (!contract || a.calls.some((c) => c.contract !== contract)) throw new RouteError(UNSAFE);
  const out = a.calls.reduce((s, c) => s + c.deposit, 0n);
  const have = (await family.balances(n, ask.sender, [])).balances.get('near:native') ?? 0n;
  const cost = 3_000_000_000_000_000_000_000n;
  if (out + cost > have) throw new SendError('TOO_MUCH', `This amount and the network fee add up to more ${n.symbol} than you have.`);
  return {
    fee: fee(cost + (out - ask.amount)),
    feeCoin: coinOf('near'),
    toll: 0n,
    allow: false,
    checked: true,
    note: null,
    go: async (signer, report) => {
      report('send');
      return withKey(signer, 'near', (secret) => nearDeliver(n, secret, ask.sender, { receiver: contract, actions: a.calls.map((c) => ({ call: { method: c.method, args: utf8(JSON.stringify(c.args)), gas: c.gas, deposit: c.deposit } })) }));
    },
  };
}

export async function pathDraft(ask: SwapAsk, a: Act<'path'>): Promise<Draft> {
  if (ask.from.net === 'xlm') {
    const n = mustNetwork('xlm');
    const { stellarAccount, stellarDeliver, stellarFee, stellarToken } = await import('../chain/more/stellar');
    const asset = (address: string | null) => (address === null || address === 'native' ? null : stellarToken(address));
    const me = await stellarAccount(n, ask.sender);
    if (!me) throw new SendError('TOO_MUCH', `You have no ${n.symbol} to swap yet.`);
    const to = asset(ask.to.address);
    const missing = to !== null && !me.balances.some((b) => b.asset_code === to.code && b.asset_issuer === to.issuer);
    const each = await stellarFee(n);
    const cost = BigInt(each) * (missing ? 2n : 1n);
    const pay = { path: { send: asset(ask.from.address), amount: a.send, to: ask.sender, dest: to, min: a.min, path: a.path.map(asset) } };
    return {
      fee: fee(cost),
      feeCoin: coinOf('xlm'),
      toll: 0n,
      allow: false,
      checked: true,
      note: missing ? `Stellar sets aside 0.5 XLM while this wallet holds ${ask.to.symbol}.` : null,
      go: async (signer, report) => {
        report('send');
        return withKey(signer, 'xlm', (secret) => stellarDeliver(n, secret, ask.sender, { ops: missing && to ? [{ trust: { asset: to, limit: 9_223_372_036_854_775_807n } }, pay] : [pay], fee: each, memo: null }));
      },
    };
  }
  const n = mustNetwork('xrp');
  const { xrpAmountOf, xrpDeliver, xrpLines, xrpNow, xrpToken, xrpCode, xrpText } = await import('../chain/more/xrp');
  const now = await xrpNow(n);
  const to = ask.to.address ? xrpToken(ask.to.address) : null;
  const missing = to !== null && !(await xrpLines(n, ask.sender, to.issuer)).some((l) => xrpCode(l.currency) === xrpCode(to.currency) && Number(l.limit) > 0);
  const paths = Array.isArray(a.paths) ? (a.paths as Array<Array<Record<string, string>>>).map((p) => p.map((s) => ({ ...(s.account ? { account: s.account } : {}), ...(s.currency ? { currency: s.currency } : {}), ...(s.issuer ? { issuer: s.issuer } : {}) }))) : [];
  return {
    fee: fee(now.fee * (missing ? 2n : 1n)),
    feeCoin: coinOf('xrp'),
    toll: 0n,
    allow: missing,
    checked: true,
    note: missing && to ? `The XRP Ledger sets aside ${Number(now.step) / 1e6} XRP while this wallet holds ${ask.to.symbol}.` : null,
    go: async (signer, report) =>
      withKey(signer, 'xrp', async (secret) => {
        if (missing && to) {
          report('allow');
          const hash = await xrpDeliver(n, secret, { type: 'TrustSet', account: ask.sender, limit: { ...to, value: '1000000000' }, flags: 0x00020000, fee: now.fee });
          report('confirm');
          const { family } = await import('../chain/more/xrp');
          const until = Date.now() + 40_000;
          let state: string = 'pending';
          while (state === 'pending' && Date.now() < until) {
            await new Promise((done) => setTimeout(done, 2000));
            state = await family.status(n, hash, ask.sender).catch(() => 'pending');
          }
          if (state !== 'done') throw new SendError('FAILED', 'This token could not be turned on, so nothing was swapped.');
        }
        report('send');
        const best = to ? { ...to, value: xrpText((a.min * 105n) / 100n) } : (a.min * 105n) / 100n;
        return xrpDeliver(n, secret, { type: 'Payment', account: ask.sender, destination: ask.sender, tag: null, amount: best, sendMax: xrpAmountOf(ask.from.address, a.send), deliverMin: xrpAmountOf(ask.to.address, a.min), flags: 0x00020000, paths, fee: now.fee });
      }),
  };
}

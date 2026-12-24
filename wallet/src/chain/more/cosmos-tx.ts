import { Proto, b64, be, concat, hex, unb64, utf8, type Bytes } from './bin';
import { bech, unbech } from './addr';
import { ecPub, ecSign, evmHash, hash160, keccak_256, sha256 } from './crypt';

export interface CosmosAny {
  type: string;
  value: Uint8Array;
}

export interface Coin {
  denom: string;
  amount: string;
}

export interface CosmosTx {
  chainId: string;
  account: bigint;
  sequence: bigint;
  messages: CosmosAny[];
  memo?: string;
  fee: Coin[];
  gas: bigint;
  pubType: string;
  evmKey: boolean;
}

export function coin(c: Coin): Bytes {
  return new Proto().str(1, c.denom).str(2, c.amount).done();
}

export function any(a: CosmosAny): Bytes {
  return new Proto().str(1, a.type).bytes(2, a.value).done();
}

function pubAny(type: string, pub: Uint8Array): Bytes {
  return any({ type, value: new Proto().bytes(1, pub).done() });
}

function parts(t: CosmosTx, pub: Uint8Array): { body: Bytes; auth: Bytes } {
  const body = new Proto();
  for (const m of t.messages) body.must(1, any(m));
  body.str(2, t.memo ?? '');
  const mode = new Proto().must(1, new Proto().int(1, 1).done()).done();
  const signer = new Proto().bytes(1, pubAny(t.pubType, pub)).bytes(2, mode).int(3, t.sequence).done();
  const fee = new Proto();
  for (const c of t.fee) fee.must(1, coin(c));
  fee.int(2, t.gas);
  return { body: body.done(), auth: new Proto().must(1, signer).must(2, fee.done()).done() };
}

export function cosmosAddress(prefix: string, pubCompressed: Uint8Array, pubFull: Uint8Array, evmKey: boolean): string {
  return bech(prefix, evmKey ? evmHash(pubFull) : hash160(pubCompressed));
}

export function cosmosDigest(bytes: Uint8Array, evmKey: boolean): Bytes {
  return (evmKey ? keccak_256(bytes) : sha256(bytes)) as Bytes;
}

export function cosmosSign(t: CosmosTx, secret: Uint8Array): { raw: string; hash: string } {
  const pub = ecPub(secret);
  const { body, auth } = parts(t, pub);
  const doc = new Proto().bytes(1, body).bytes(2, auth).str(3, t.chainId).int(4, t.account).done();
  const sig = ecSign(cosmosDigest(doc, t.evmKey), secret);
  const raw = new Proto().bytes(1, body).bytes(2, auth).must(3, sig).done();
  return { raw: b64(raw), hash: hex(sha256(raw)).toUpperCase() };
}

export function cosmosUnsigned(t: CosmosTx, pub: Uint8Array): string {
  const { body, auth } = parts(t, pub);
  return b64(new Proto().bytes(1, body).bytes(2, auth).must(3, new Uint8Array(64)).done());
}

export function msgSend(from: string, to: string, coins: Coin[]): CosmosAny {
  const p = new Proto().str(1, from).str(2, to);
  for (const c of coins) p.must(3, coin(c));
  return { type: '/cosmos.bank.v1beta1.MsgSend', value: p.done() };
}

export function thorSend(from: Uint8Array, to: Uint8Array, coins: Coin[]): CosmosAny {
  const p = new Proto().bytes(1, from).bytes(2, to);
  for (const c of coins) p.must(3, coin(c));
  return { type: '/types.MsgSend', value: p.done() };
}

export function thorDeposit(signer: Uint8Array, asset: { chain: string; symbol: string; ticker: string }, amount: string, memo: string): CosmosAny {
  const a = new Proto().str(1, asset.chain).str(2, asset.symbol).str(3, asset.ticker).done();
  const c = new Proto().must(1, a).str(2, amount).done();
  return { type: '/types.MsgDeposit', value: new Proto().must(1, c).str(2, memo).bytes(3, signer).done() };
}

export function ibcTransfer(o: { port: string; channel: string; token: Coin; sender: string; receiver: string; timeoutNs: bigint; revision?: { number: bigint; height: bigint } | null; memo?: string }): CosmosAny {
  const p = new Proto().str(1, o.port).str(2, o.channel).must(3, coin(o.token)).str(4, o.sender).str(5, o.receiver);
  p.must(6, o.revision ? new Proto().int(1, o.revision.number).int(2, o.revision.height).done() : new Uint8Array(0));
  p.int(7, o.timeoutNs).str(8, o.memo ?? '');
  return { type: '/ibc.applications.transfer.v1.MsgTransfer', value: p.done() };
}

export function executeContract(o: { sender: string; contract: string; msg: unknown; funds: Coin[] }): CosmosAny {
  const p = new Proto().str(1, o.sender).str(2, o.contract).bytes(3, utf8(typeof o.msg === 'string' ? o.msg : JSON.stringify(o.msg)));
  for (const c of o.funds) p.must(5, coin(c));
  return { type: '/cosmwasm.wasm.v1.MsgExecuteContract', value: p.done() };
}

export function burnMessage(o: { from: string; amount: string; domain: number; recipient: string; token: string; caller: string | null }): CosmosAny {
  const p = new Proto().str(1, o.from).str(2, o.amount).int(3, o.domain).bytes(4, unb64(o.recipient)).str(5, o.token);
  if (o.caller) p.bytes(6, unb64(o.caller));
  return { type: `/circle.cctp.v1.MsgDepositForBurn${o.caller ? 'WithCaller' : ''}`, value: p.done() };
}

export function bechBytes(prefix: string, address: string): Bytes {
  const b = unbech(prefix, address, [20, 32]);
  if (!b) throw new Error('This address is not valid.');
  return b;
}

export { be, concat };

import { be, concat, hex, unhex, type Bytes } from './bin';
import { ecPub, ecSignDer } from './crypt';
import { xrpDecode } from './addr';
import { xrpAddressOf, xrpAmountBytes, xrpCurrency, xrpHalf, xrpPaths, xrpVl, type XrpAmount, type XrpPathStep } from './xrp-tx';

export const XRP_TYPES: Record<string, number> = {
  Payment: 0,
  EscrowCreate: 1,
  EscrowFinish: 2,
  AccountSet: 3,
  EscrowCancel: 4,
  OfferCreate: 7,
  OfferCancel: 8,
  TicketCreate: 10,
  PaymentChannelCreate: 13,
  PaymentChannelFund: 14,
  PaymentChannelClaim: 15,
  CheckCreate: 16,
  CheckCash: 17,
  CheckCancel: 18,
  DepositPreauth: 19,
  TrustSet: 20,
  NFTokenMint: 25,
  NFTokenBurn: 26,
  NFTokenCreateOffer: 27,
  NFTokenCancelOffer: 28,
  NFTokenAcceptOffer: 29,
  AMMCreate: 35,
  AMMDeposit: 36,
  AMMWithdraw: 37,
  AMMVote: 38,
  AMMBid: 39,
  AMMDelete: 40,
};

const FIELDS = new Map<string, [number, number]>(
  'TransactionType:1:2 TransferFee:1:4 TradingFee:1:5 Flags:2:2 SourceTag:2:3 Sequence:2:4 Expiration:2:10 TransferRate:2:11 WalletSize:2:12 DestinationTag:2:14 QualityIn:2:20 QualityOut:2:21 OfferSequence:2:25 LastLedgerSequence:2:27 SetFlag:2:33 ClearFlag:2:34 CancelAfter:2:36 FinishAfter:2:37 SettleDelay:2:39 TicketCount:2:40 TicketSequence:2:41 NFTokenTaxon:2:42 EmailHash:4:1 WalletLocator:5:7 AccountTxnID:5:9 NFTokenID:5:10 InvoiceID:5:17 Channel:5:22 CheckID:5:24 NFTokenBuyOffer:5:28 NFTokenSellOffer:5:29 DomainID:5:34 Amount:6:1 Balance:6:2 LimitAmount:6:3 TakerPays:6:4 TakerGets:6:5 Fee:6:8 SendMax:6:9 DeliverMin:6:10 Amount2:6:11 BidMin:6:12 BidMax:6:13 NFTokenBrokerFee:6:19 LPTokenOut:6:25 LPTokenIn:6:26 EPrice:6:27 PublicKey:7:1 MessageKey:7:2 SigningPubKey:7:3 TxnSignature:7:4 URI:7:5 Signature:7:6 Domain:7:7 MemoType:7:12 MemoData:7:13 MemoFormat:7:14 Fulfillment:7:16 Condition:7:17 Account:8:1 Owner:8:2 Destination:8:3 Issuer:8:4 Authorize:8:5 Unauthorize:8:6 NFTokenMinter:8:9 Memo:14:10 AuthAccount:14:27 Memos:15:9 AuthAccounts:15:25 TickSize:16:16 Paths:18:1 NFTokenOffers:19:4 Asset:24:3 Asset2:24:4'
    .split(' ')
    .map((x) => {
      const [name, type, nth] = x.split(':');
      return [name, [Number(type), Number(nth)]];
    }),
);

function head(type: number, nth: number): number[] {
  if (type < 16 && nth < 16) return [(type << 4) | nth];
  if (type < 16) return [type << 4, nth];
  if (nth < 16) return [nth, type];
  return [0, type, nth];
}

type Obj = Record<string, unknown>;

function whole(v: unknown, size: number): Bytes {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d{1,20}$/.test(v) ? Number(v) : NaN;
  if (!Number.isInteger(n) || n < 0 || n >= 2 ** (size * 8)) throw new Error('Bad number');
  return be(n, size);
}

function hash(v: unknown, size: number): Bytes {
  if (typeof v !== 'string' || !new RegExp(`^[0-9A-Fa-f]{${size * 2}}$`).test(v)) throw new Error('Bad hash');
  return unhex(v.toLowerCase());
}

function person(v: unknown): Bytes {
  const b = typeof v === 'string' ? xrpDecode(v) : null;
  if (!b) throw new Error('Bad address');
  return b;
}

export function xrpAmountIn(v: unknown): XrpAmount {
  if (typeof v === 'string' && /^\d{1,18}$/.test(v)) return BigInt(v);
  const o = (v && typeof v === 'object' ? v : {}) as Obj;
  if (typeof o.currency !== 'string' || typeof o.issuer !== 'string' || (typeof o.value !== 'string' && typeof o.value !== 'number') || Object.keys(o).length !== 3) throw new Error('Bad amount');
  return { currency: o.currency, issuer: o.issuer, value: String(o.value) };
}

function valueOf(type: number, v: unknown): Bytes {
  switch (type) {
    case 1:
      return whole(v, 2);
    case 2:
      return whole(v, 4);
    case 16:
      return whole(v, 1);
    case 4:
      return hash(v, 16);
    case 5:
      return hash(v, 32);
    case 6:
      return xrpAmountBytes(xrpAmountIn(v));
    case 7: {
      if (typeof v !== 'string' || !/^([0-9A-Fa-f]{2})*$/.test(v)) throw new Error('Bad data');
      return xrpVl(unhex(v.toLowerCase()));
    }
    case 8:
      return xrpVl(person(v));
    case 14:
      return concat(encodeFields(v as Obj), [0xe1]);
    case 15: {
      if (!Array.isArray(v)) throw new Error('Bad list');
      return concat(
        ...v.map((x) => {
          const keys = Object.keys((x ?? {}) as Obj);
          if (keys.length !== 1) throw new Error('Bad list');
          return encodeFields(x as Obj);
        }),
        [0xf1],
      );
    }
    case 18: {
      if (!Array.isArray(v) || !v.length || v.length > 6) throw new Error('Bad path');
      const list = v.map((p) => {
        if (!Array.isArray(p) || !p.length || p.length > 8) throw new Error('Bad path');
        return p.map((s) => {
          const o = (s ?? {}) as Obj;
          const step: XrpPathStep = {};
          for (const k of ['account', 'currency', 'issuer'] as const) if (typeof o[k] === 'string') step[k] = o[k];
          if (!Object.keys(step).length) throw new Error('Bad path');
          return step;
        });
      });
      return xrpPaths(list);
    }
    case 19: {
      if (!Array.isArray(v)) throw new Error('Bad list');
      return xrpVl(concat(...v.map((x) => hash(x, 32))));
    }
    case 24: {
      const o = (v && typeof v === 'object' ? v : {}) as Obj;
      if (o.currency === 'XRP' && o.issuer === undefined) return new Uint8Array(20);
      if (typeof o.currency !== 'string') throw new Error('Bad asset');
      return concat(xrpCurrency(o.currency), person(o.issuer));
    }
    default:
      throw new Error('Unknown field');
  }
}

function encodeFields(o: Obj): Bytes {
  const list = Object.entries(o)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([name, v]) => {
      const f = FIELDS.get(name);
      if (!f) throw new Error(`Unknown field ${name}`);
      return { type: f[0], nth: f[1], v: name === 'TransactionType' ? XRP_TYPES[v as string] : v };
    })
    .sort((a, b) => a.type - b.type || a.nth - b.nth);
  return concat(...list.flatMap((f) => [head(f.type, f.nth), valueOf(f.type, f.v)]));
}

export function xrpEncodeAny(tx: Obj): Bytes {
  if (typeof tx.TransactionType !== 'string' || XRP_TYPES[tx.TransactionType] === undefined) throw new Error('Unknown transaction');
  return encodeFields(tx);
}

export function xrpSignAny(tx: Obj, secret: Uint8Array): { tx: Obj; blob: string; hash: string } {
  const pub = ecPub(secret);
  if (xrpAddressOf(pub) !== tx.Account) throw new Error('This wallet cannot sign for that address.');
  const ready: Obj = { ...tx, SigningPubKey: hex(pub).toUpperCase() };
  delete ready.TxnSignature;
  const signature = ecSignDer(xrpHalf(concat([0x53, 0x54, 0x58, 0x00], xrpEncodeAny(ready))), secret);
  const signed: Obj = { ...ready, TxnSignature: hex(signature).toUpperCase() };
  const blob = xrpEncodeAny(signed);
  return { tx: signed, blob: hex(blob).toUpperCase(), hash: hex(xrpHalf(concat([0x54, 0x58, 0x4e, 0x00], blob))).toUpperCase() };
}

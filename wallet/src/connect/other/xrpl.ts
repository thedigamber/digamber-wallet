import { loadCatalog, type Asset } from '../../chain/assets';
import { formatAmount } from '../../chain/format';
import { refused } from '../../chain/more/common';
import { XRP_TOKEN_DECIMALS, currencyLabel, xrpAccount, xrpCall, xrpCode, xrpNow, xrpUnits } from '../../chain/more/xrp';
import { XRP_TYPES, xrpAmountIn, xrpEncodeAny, xrpSignAny } from '../../chain/more/xrp-any';
import { UNREADABLE, bad, blank, coinOf, feeOf, first, obj, plainText, shown, str, unknownMethod, withKey } from './common';
import type { Caution, Ctx, Line, Moved, OtherAsk, Speaker } from './types';

type Obj = Record<string, unknown>;

const REFUSED: Record<string, string> = {
  SetRegularKey: 'This would let another key control your XRP account, so it was refused.',
  SignerListSet: 'This would let other people control your XRP account, so it was refused.',
  AccountDelete: 'This would delete your XRP account, so it was refused.',
};

const RIPPLE_EPOCH = 946_684_800;

async function assetOf(c: Ctx, v: unknown): Promise<{ asset: Asset; units: bigint }> {
  const a = xrpAmountIn(v);
  if (typeof a === 'bigint') return { asset: coinOf(c.net), units: a };
  const address = `${xrpCode(a.currency)}.${a.issuer}`;
  const known = (await loadCatalog('xrp')).find((x) => x.address === address);
  const symbol = currencyLabel(a.currency).slice(0, 20) || 'Token';
  return { asset: known ?? { net: 'xrp', address, symbol, name: symbol, decimals: XRP_TOKEN_DECIMALS }, units: xrpUnits(a.value) };
}

function hexText(v: unknown): string | null {
  const t = str(v);
  return /^([0-9A-Fa-f]{2})+$/.test(t) ? plainText(Uint8Array.from(t.match(/../g) as string[], (x) => parseInt(x, 16))) : null;
}

const day = (v: unknown): string => new Date((Number(v) + RIPPLE_EPOCH) * 1000).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });

async function tell(tx: Obj, c: Ctx): Promise<{ moves: Moved[]; lines: Line[]; cautions: Caution[]; to: string | null }> {
  const moves: Moved[] = [];
  const lines: Line[] = [];
  const cautions: Caution[] = [];
  let to: string | null = null;
  const flags = Number(tx.Flags ?? 0);
  const out = async (v: unknown, sign = -1n) => {
    const a = await assetOf(c, v);
    if (a.units > 0n) moves.push({ asset: a.asset, delta: sign * a.units });
  };
  const text = async (v: unknown): Promise<string> => {
    const a = await assetOf(c, v);
    return `${formatAmount(a.units, a.asset.decimals)} ${a.asset.symbol}`;
  };
  const warn = (t: string, accept = true) => cautions.push({ accept, text: t });
  const offer = async (id: unknown, selling: boolean) => {
    const r = await xrpCall<{ node?: { Amount?: unknown; NFTokenID?: string } }>(c.net, 'ledger_entry', { index: str(id), ledger_index: 'validated' }).catch(() => null);
    if (!r?.node?.Amount) return warn('The wallet could not look up this offer, so it cannot show the price.');
    await out(r.node.Amount, selling ? 1n : -1n);
    lines.push({ label: selling ? 'You give' : 'You get', value: '1 NFT' });
    if (r.node.NFTokenID) lines.push({ label: 'NFT', value: r.node.NFTokenID, mono: true });
    return undefined;
  };
  switch (tx.TransactionType) {
    case 'Payment': {
      const dest = str(tx.Destination);
      const partial = (flags & 0x20000) !== 0;
      if (dest === c.me) {
        await out(tx.SendMax ?? tx.Amount);
        if (partial) lines.push({ label: 'You get at least', value: tx.DeliverMin === undefined ? 'Nothing is promised' : await text(tx.DeliverMin) });
        else await out(tx.Amount, 1n);
        if (partial && tx.DeliverMin === undefined) warn('This swap does not promise you anything back.');
        break;
      }
      to = dest;
      await out(tx.SendMax ?? tx.Amount);
      if (tx.SendMax !== undefined) lines.push({ label: 'They get', value: partial ? `Up to ${await text(tx.Amount)}` : await text(tx.Amount) });
      if (tx.DestinationTag !== undefined && tx.DestinationTag !== null) lines.push({ label: 'Destination tag', value: str(tx.DestinationTag) });
      break;
    }
    case 'TrustSet': {
      const a = await assetOf(c, tx.LimitAmount);
      const issuer = str(obj(tx.LimitAmount).issuer);
      lines.push({ label: a.units === 0n ? 'Turns off' : 'Turns on', value: a.asset.symbol }, { label: 'Issuer', value: issuer, mono: true });
      if (tx.QualityIn || tx.QualityOut) warn('This changes how this coin is counted when it moves through your account.');
      break;
    }
    case 'OfferCreate':
      await out(tx.TakerGets);
      await out(tx.TakerPays, 1n);
      lines.push({ label: 'Order', value: flags & 0x60000 ? 'Filled now or not at all' : 'Stays open until it is filled' });
      if (tx.Expiration) lines.push({ label: 'Ends', value: day(tx.Expiration) });
      break;
    case 'OfferCancel':
      lines.push({ label: 'Cancels order', value: str(tx.OfferSequence) });
      break;
    case 'AccountSet':
      if (Number(tx.SetFlag) === 4) throw bad('The main key cannot be turned off.', 'This would lock you out of your XRP account, so it was refused.');
      lines.push({ label: 'Action', value: 'Change account settings' });
      if (tx.SetFlag !== undefined || tx.ClearFlag !== undefined || tx.NFTokenMinter !== undefined || tx.TransferRate !== undefined || flags) warn('This changes the settings of your XRP account. Payments may stop working the way they do now.');
      break;
    case 'EscrowCreate':
      await out(tx.Amount);
      to = str(tx.Destination);
      if (tx.FinishAfter) lines.push({ label: 'Locked until', value: day(tx.FinishAfter) });
      if (tx.CancelAfter) lines.push({ label: 'Can be cancelled after', value: day(tx.CancelAfter) });
      break;
    case 'PaymentChannelCreate':
      await out(tx.Amount);
      to = str(tx.Destination);
      lines.push({ label: 'Action', value: 'Open a payment channel' });
      break;
    case 'PaymentChannelFund':
      await out(tx.Amount);
      lines.push({ label: 'Action', value: 'Add to a payment channel' });
      break;
    case 'CheckCreate':
      to = str(tx.Destination);
      lines.push({ label: 'Can take', value: `Up to ${await text(tx.SendMax)}` });
      warn('This is a check. The receiver can take this amount from your wallet later.');
      break;
    case 'CheckCash':
      lines.push({ label: 'You get', value: tx.Amount !== undefined ? await text(tx.Amount) : `At least ${await text(tx.DeliverMin)}` });
      break;
    case 'NFTokenCreateOffer':
      if (flags & 1) {
        const a = await assetOf(c, tx.Amount);
        lines.push({ label: 'Sells your NFT for', value: a.units ? await text(tx.Amount) : 'Nothing' });
        if (!a.units) warn('This gives your NFT away for free.');
        if (tx.Destination) to = str(tx.Destination);
      } else {
        await out(tx.Amount);
        lines.push({ label: 'Action', value: 'Offer to buy an NFT' });
      }
      lines.push({ label: 'NFT', value: str(tx.NFTokenID), mono: true });
      break;
    case 'NFTokenAcceptOffer':
      if (tx.NFTokenBrokerFee !== undefined) lines.push({ label: 'Broker fee', value: await text(tx.NFTokenBrokerFee) });
      if (tx.NFTokenSellOffer) await offer(tx.NFTokenSellOffer, false);
      if (tx.NFTokenBuyOffer) await offer(tx.NFTokenBuyOffer, true);
      break;
    case 'NFTokenMint':
      lines.push({ label: 'Action', value: 'Create an NFT' });
      if (hexText(tx.URI)) lines.push({ label: 'Link', value: hexText(tx.URI) as string });
      break;
    case 'NFTokenBurn':
      lines.push({ label: 'NFT', value: str(tx.NFTokenID), mono: true });
      warn('This destroys an NFT.');
      break;
    case 'AMMDeposit':
    case 'AMMCreate':
      if (tx.Amount !== undefined) await out(tx.Amount);
      if (tx.Amount2 !== undefined) await out(tx.Amount2);
      lines.push({ label: 'Action', value: tx.TransactionType === 'AMMCreate' ? 'Create a pool' : 'Add to a pool' });
      break;
    case 'AMMWithdraw':
      if (tx.Amount !== undefined) await out(tx.Amount, 1n);
      if (tx.Amount2 !== undefined) await out(tx.Amount2, 1n);
      lines.push({ label: 'Action', value: 'Take from a pool' });
      break;
    case 'AMMBid':
      if (tx.BidMax !== undefined) await out(tx.BidMax);
      lines.push({ label: 'Action', value: 'Bid on a pool' });
      break;
    case 'DepositPreauth':
      lines.push({ label: tx.Authorize ? 'Lets this address pay you' : 'Stops payments from', value: str(tx.Authorize ?? tx.Unauthorize), mono: true });
      break;
    case 'TicketCreate':
      lines.push({ label: 'Reserves', value: `${str(tx.TicketCount)} tickets` });
      break;
    case 'EscrowFinish':
    case 'EscrowCancel':
    case 'CheckCancel':
    case 'NFTokenCancelOffer':
    case 'PaymentChannelClaim':
    case 'AMMVote':
    case 'AMMDelete':
      lines.push({ label: 'Action', value: str(tx.TransactionType).replace(/([a-z])([A-Z])/g, '$1 $2').replace('NFToken', 'NFT') });
      break;
    default:
      lines.push({ label: 'Action', value: str(tx.TransactionType) });
      cautions.push(UNREADABLE);
  }
  for (const m of Array.isArray(tx.Memos) ? tx.Memos.slice(0, 3) : []) {
    const t = hexText(obj(obj(m).Memo).MemoData);
    if (t) lines.push({ label: 'Memo', value: shown(t, 300) });
  }
  return { moves, lines, cautions, to };
}

export const speaker: Speaker = {
  read: async (method, params, c): Promise<OtherAsk> => {
    if (method !== 'xrpl_signTransaction') throw unknownMethod();
    const p = first(params);
    const given = { ...obj(p.tx_json) } as Obj;
    const type = str(given.TransactionType);
    if (given.Account !== c.me) throw bad('The transaction is for another address.', 'The app sent a transaction for another XRP address.');
    if (REFUSED[type]) throw bad('This kind of transaction is not allowed.', REFUSED[type]);
    if (XRP_TYPES[type] === undefined) throw bad('This kind of transaction is not supported.', 'The app asked for something this wallet does not do on the XRP Ledger.');
    if (Array.isArray(given.Signers) && given.Signers.length) throw bad('Shared accounts are not supported.');
    if (given.NetworkID !== undefined && Number(given.NetworkID) !== 0) throw bad('The transaction is for another network.', 'The app mixed up two networks in one request, so it was refused.');
    for (const k of ['NetworkID', 'Signers', 'hash', 'TxnSignature', 'SigningPubKey', 'date', 'ledger_index', 'ctid']) delete given[k];
    const fill = p.autofill !== false;
    const send = p.submit !== false;
    const tx: Obj = { ...given };
    if (tx.Fee === undefined || tx.Sequence === undefined || tx.LastLedgerSequence === undefined) {
      if (!fill && (tx.Fee === undefined || tx.Sequence === undefined)) throw bad('The transaction is not complete.');
      const [me, now] = await Promise.all([xrpAccount(c.net, c.me), xrpNow(c.net)]).catch(() => {
        throw bad('The network did not answer.', 'The XRP Ledger did not answer. Start again in the app.');
      });
      if (!me.exists) throw bad('The account is not active yet.', 'Send a little XRP to this wallet first.');
      if (tx.Fee === undefined) tx.Fee = (type === 'AMMCreate' ? now.step : now.fee).toString();
      if (tx.Sequence === undefined) tx.Sequence = tx.TicketSequence !== undefined ? 0 : me.sequence;
      if (tx.LastLedgerSequence === undefined && fill) tx.LastLedgerSequence = now.ledger + 150;
    }
    let told: Awaited<ReturnType<typeof tell>>;
    let fee: bigint;
    try {
      xrpEncodeAny({ ...tx, SigningPubKey: '' });
      fee = BigInt(str(tx.Fee));
      told = await tell(tx, c);
    } catch (e) {
      if (e instanceof Error && e.name === 'AskError') throw e;
      throw bad('The transaction could not be read.', 'The app sent an XRP transaction that could not be read.');
    }
    if (fee > 2_000_000n) told.cautions.push({ accept: true, text: 'The network fee in this transaction is very high.' });
    return blank(c, 'tx', {
      send,
      ...told,
      lines: told.lines.slice(0, 14),
      fee: feeOf(c.net, fee),
      raw: JSON.stringify(tx, null, 1).slice(0, 6000),
      go: (session) =>
        withKey(session, 'xrp', async (secret) => {
          const s = xrpSignAny(tx, secret);
          if (send) {
            const r = await xrpCall<{ engine_result?: string; engine_result_message?: string }>(c.net, 'submit', { tx_blob: s.blob }).catch(() => null);
            const code = str(r?.engine_result);
            if (code && !/^(tes|ter|tec)/.test(code) && code !== 'tefALREADY') throw refused(r);
          }
          return { result: { tx_json: { ...s.tx, hash: s.hash } }, hash: s.hash };
        }),
    });
  },
};

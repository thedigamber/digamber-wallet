import { ed25519 } from '@noble/curves/ed25519.js';
import { base58 } from '@scure/base';
import type { Session } from '../app/store';
import { evmDeliver, evmSignOnly, type EvmQuote } from '../chain/evm';
import { SendError } from '../chain/types';
import { solSecret, tronKey } from '../core/keys';
import type { Ask } from './asks';
import { firstSignature, sendSolTx, signSolTx } from './solana';
import { signTronText, signTronTx } from './tron';

export interface Answer {
  result: unknown;
  hash: string | null;
}

function withSolKey<T>(session: Session, work: (secret: Uint8Array) => T): T {
  const secret = solSecret(session.phrase, session.solPath);
  try {
    return work(secret);
  } finally {
    secret.fill(0);
  }
}

function solTrouble(e: unknown): SendError {
  const m = e instanceof Error ? e.message : '';
  if (/blockhash not found|block height exceeded/i.test(m)) return new SendError('FAILED', 'This request got too old for Solana. Start it again in the app.');
  if (/insufficient (funds|lamports)|debit an account but found no record/i.test(m)) return new SendError('NO_GAS', 'There is not enough SOL for this.');
  return new SendError('FAILED', 'Solana did not accept this transaction. Nothing was sent.');
}

export async function signAsk(ask: Ask, session: Session, quote: EvmQuote | null): Promise<Answer> {
  switch (ask.kind) {
    case 'message': {
      if (ask.way === 'evm') return { result: await session.wallet.signMessage(ask.bytes), hash: null };
      if (ask.way === 'tron') return { result: { signature: signTronText(new TextDecoder().decode(ask.bytes), tronKey(session.phrase)) }, hash: null };
      return { result: { signature: base58.encode(withSolKey(session, (k) => ed25519.sign(ask.bytes, k))) }, hash: null };
    }
    case 'typed':
      return { result: session.wallet.signingKey.sign(ask.digest).serialized, hash: null };
    case 'evm': {
      if (!quote) throw new SendError('FAILED', 'The network fee is not ready yet. Try again in a moment.');
      if (!ask.send) return { result: await evmSignOnly(session.wallet, quote.request), hash: null };
      const hash = await evmDeliver(session.wallet, ask.call.chainId, quote.request);
      return { result: hash, hash };
    }
    case 'sol': {
      const signed = withSolKey(session, (k) => ask.txs.map((t) => signSolTx(t, k)));
      if (ask.send) {
        try {
          const signature = await sendSolTx(signed[0].transaction, ask.options);
          return { result: { signature }, hash: signature };
        } catch (e) {
          throw solTrouble(e);
        }
      }
      const last = signed[signed.length - 1];
      const hash = last.complete ? firstSignature(last.transaction) : null;
      if (ask.many) return { result: { transactions: signed.map((s) => s.transaction) }, hash };
      return { result: { signature: signed[0].signature, transaction: signed[0].transaction }, hash };
    }
    case 'tron':
      return { result: signTronTx(ask.tx, tronKey(session.phrase)), hash: ask.tx.id };
    case 'other':
      return ask.go(session);
  }
}

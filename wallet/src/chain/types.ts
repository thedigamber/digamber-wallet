import type { Asset } from './assets';

export type SendCode = 'NO_GAS' | 'TOO_MUCH' | 'BAD_ADDRESS' | 'FAILED' | 'DUST' | 'TOO_SMALL';

export class SendError extends Error {
  code: SendCode;
  constructor(code: SendCode, message: string) {
    super(message);
    this.code = code;
    this.name = 'SendError';
  }
}

const SENTENCE = /^[A-Z][^{}<>=\n]{3,200}\.$/;

export function inWords(e: unknown, other: string): string {
  if (!(e instanceof Error)) return other;
  return e.name === 'ApiError' || e.name === 'SendError' || SENTENCE.test(e.message) ? e.message : other;
}

export interface FeeQuote {
  gasless: boolean;
  sponsor: string | null;
  typical: bigint;
  max: bigint;
}

export interface SendPlan {
  asset: Asset;
  from: string;
  to: string;
  amount: bigint;
  fee: FeeQuote;
  nativeBalance: bigint;
  note: string | null;
  memo?: string | null;
  feeAsset?: { symbol: string; decimals: number; balance: bigint } | null;
  data: unknown;
}

export type TxState = 'pending' | 'done' | 'failed';
export type TxSight = TxState | 'missing';

export interface RemoteTx {
  hash: string;
  at: number;
  asset: string;
  symbol: string;
  decimals: number;
  amount: string;
  out: boolean;
  counterparty: string | null;
  status: TxState;
  fee?: string | null;
}

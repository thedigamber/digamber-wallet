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
  data: unknown;
}

export type TxState = 'pending' | 'done' | 'failed';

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

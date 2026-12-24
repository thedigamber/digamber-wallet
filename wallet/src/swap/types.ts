import type { Asset } from '../chain/assets';
import type { Addresses } from '../core/keys';

export interface SwapAsk {
  from: Asset;
  to: Asset;
  amount: bigint;
  sender: string;
  recipient: string;
  recipientMemo: string | null;
  addresses: Addresses;
  slippage: number;
  fromUsd: number | null;
  toUsd: number | null;
  nativeUsd: number | null;
  signal: AbortSignal;
}

export interface TonMessage {
  address: string;
  value: bigint;
  cell: string | null;
}

export interface CosmosMessage {
  type: string;
  json: string;
}

export interface NearCall {
  contract: string;
  method: string;
  args: Record<string, unknown>;
  gas: bigint;
  deposit: bigint;
}

export type SwapAction =
  | { kind: 'pay'; to: string; amount: bigint; memo: string | null }
  | { kind: 'memo'; to: string | null; amount: bigint; memo: string }
  | { kind: 'evm'; to: string; data: string; value: bigint; spender: string | null; gas: bigint | null }
  | { kind: 'sol'; tx: string; submit?: (signed: string) => Promise<string> }
  | { kind: 'tron'; tx: unknown; spender: string | null; value: bigint }
  | { kind: 'tronCall'; to: string; data: string; selector: string | null; value: bigint; feeLimit: bigint; spender: string | null }
  | { kind: 'ton'; messages: TonMessage[]; until: number }
  | { kind: 'sui'; tx: string }
  | { kind: 'psbt'; psbt: string; to: string }
  | { kind: 'cosmos'; chain: string; messages: CosmosMessage[] }
  | { kind: 'cardano'; cbor: string }
  | { kind: 'near'; calls: NearCall[] }
  | { kind: 'path'; send: bigint; min: bigint; path: string[]; paths?: unknown }
  | { kind: 'order'; domain: Record<string, unknown>; types: Record<string, Array<{ name: string; type: string }>>; message: Record<string, unknown>; spender: string; value: bigint; submit: (signature: string) => Promise<string> };

export interface Track {
  service: string;
  id?: string;
  deposit?: string;
  memo?: string;
  extra?: Record<string, string>;
}

export interface Ready {
  out: bigint;
  min: bigint;
  action: SwapAction;
  track: Track;
  until: number;
  sent?: (hash: string) => Promise<void>;
}

export interface Offer {
  id: string;
  service: string;
  name: string;
  via: string | null;
  icon: string;
  out: bigint;
  min: bigint;
  seconds: number | null;
  gasUsd: number | null;
  toll: bigint;
  floating: boolean;
  route: 'contract' | 'deposit' | 'order';
  until: number;
  prepare: () => Promise<Ready>;
}

export type SwapPhase = 'waiting' | 'moving' | 'done' | 'failed' | 'refunded' | 'action';

export interface SwapState {
  phase: SwapPhase;
  outHash?: string | null;
  received?: string | null;
  link?: string | null;
}

export interface Followed {
  track: Track;
  from: Asset;
  to: Asset;
  hash: string;
  sender: string;
  recipient: string;
}

export interface SwapService {
  id: string;
  name: string;
  site: string;
  fits: (ask: Pick<SwapAsk, 'from' | 'to'>) => boolean;
  offers: (ask: SwapAsk) => Promise<Offer[]>;
  state?: (f: Followed) => Promise<SwapState>;
}

export class NoOffer extends Error {
  code: 'small' | 'large' | 'none';
  least: string | null;
  constructor(code: 'small' | 'large' | 'none', least: string | null = null) {
    super(code);
    this.name = 'NoOffer';
    this.code = code;
    this.least = least;
  }
}

import type { Session } from '../../app/store';
import type { Asset } from '../../chain/assets';
import type { Network } from '../../chain/networks';
import type { Permission } from '../decode';

export interface Line {
  label: string;
  value: string;
  mono?: boolean;
}

export interface Moved {
  asset: Asset;
  delta: bigint;
}

export interface Caution {
  text: string;
  accept: boolean;
}

export interface OtherAnswer {
  result: unknown;
  hash: string | null;
}

export interface OtherAsk {
  kind: 'other';
  net: string;
  what: 'message' | 'tx';
  send: boolean;
  title: string | null;
  text: string | null;
  moves: Moved[];
  to: string | null;
  lines: Line[];
  grants: Permission[];
  fee: { amount: bigint; symbol: string; decimals: number; most?: boolean } | null;
  cautions: Caution[];
  raw: string | null;
  go: (session: Session) => Promise<OtherAnswer>;
}

export interface Ctx {
  chain: string;
  net: Network;
  me: string;
  host: string | null;
  pub: () => Promise<Uint8Array>;
}

export interface Speaker {
  quiet?: (method: string, c: Ctx) => Promise<unknown> | null;
  props?: (c: Ctx) => Promise<Record<string, string>>;
  read: (method: string, params: unknown, c: Ctx) => Promise<OtherAsk>;
}

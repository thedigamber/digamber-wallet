import { apiFetch } from '../net/api';
import { rememberFiat } from '../net/memo';

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function call<T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await apiFetch(path, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: body === undefined ? { Accept: 'application/json' } : { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError('Could not reach Digamber. Check your internet connection and try again.', 0, 'NETWORK');
  }
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = (data as { error?: { message?: string; code?: string } } | null)?.error;
    throw new ApiError(err?.message || 'Something went wrong. Try again in a moment.', res.status, err?.code || 'ERROR');
  }
  return data as T;
}

export interface WalletConfig {
  gasless: boolean;
  vaultUrl: string;
  signInUrl: string;
  version: string;
  filmSong?: boolean;
  swaps?: string[];
  nets?: Record<string, unknown>;
}

export interface RampAnswer {
  country: string | null;
  markets: unknown;
}

export interface Prices {
  usd: Record<string, number>;
  fiat: Record<string, number>;
}

export interface TokenPrice {
  usd: number;
  chg24: number | null;
}

export type ChartRange = '1D' | '1W' | '1M' | '1Y';

export interface Me {
  signedIn: boolean;
  uid: string | null;
  name: string | null;
  links: string[];
}

export interface VaultInfo {
  balance: string;
  depositAddress: string;
  minDeposit: string;
  minMove: string;
  needsEmailCode: boolean;
  needsTotp: boolean;
  needs2faSetup: boolean;
  email: string | null;
}

export interface VaultMove {
  id: string;
  direction: 'in' | 'out';
  amount: string;
  status: 'pending' | 'done' | 'failed';
  hash: string | null;
  address: string;
  at: string;
}

export const api = {
  config: () => call<WalletConfig>('GET', '/api/config'),
  ramp: () => call<RampAnswer>('GET', '/api/ramp?v=2'),
  prices: () =>
    call<Prices>('GET', '/api/prices').then((p) => {
      rememberFiat(p.fiat);
      return p;
    }),
  tokenPrices: (ids: string[]) => call<{ prices: Record<string, TokenPrice> }>('POST', '/api/prices/tokens', { ids }),
  chart: (id: string, range: ChartRange) => call<{ points: Array<[number, number]> }>('GET', `/api/prices/chart?id=${encodeURIComponent(id)}&range=${range}`),
  me: () => call<Me>('GET', '/api/me'),
  linkChallenge: (address: string) => call<{ message: string }>('POST', '/api/link/challenge', { address }),
  link: (address: string, message: string, signature: string) => call<{ linked: boolean }>('POST', '/api/link', { address, message, signature }),
  unlink: (address: string) => call<{ linked: boolean }>('POST', '/api/link/remove', { address }),
  vault: () => call<VaultInfo>('GET', '/api/vault'),
  vaultCode: () => call<{ sent: boolean; email: string | null }>('POST', '/api/vault/code', {}),
  vaultMove: (body: { amount: string; address: string; emailCode?: string; totp?: string; key: string }) => call<{ move: VaultMove }>('POST', '/api/vault/move', body),
  vaultMoves: (address: string) => call<{ moves: VaultMove[] }>('GET', `/api/vault/moves?address=${encodeURIComponent(address)}`),
};

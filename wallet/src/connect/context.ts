import { createContext, useContext } from 'react';
import type { ConnectState, Connector } from './connector';

export interface ConnectApi {
  state: ConnectState;
  connector: Connector;
}

export const ConnectCtx = createContext<ConnectApi | null>(null);

export function useConnect(): ConnectApi {
  const c = useContext(ConnectCtx);
  if (!c) throw new Error('Connection context is missing');
  return c;
}

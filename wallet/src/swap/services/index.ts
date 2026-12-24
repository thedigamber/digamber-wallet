import type { SwapService } from '../types';
import { cow } from './cow';
import { across, debridge, relay } from './cross';
import { kyber, openocean, velora, zerox } from './evm-dex';
import { changenow, stealthex } from './exchangers';
import { exolix } from './exolix';
import { flip } from './flip';
import { intents } from './intents';
import { lifi } from './lifi';
import { stellarDex, xrplDex } from './native';
import { skip } from './skip';
import { jupiter, raydium } from './solana';
import { symbiosis } from './symbiosis';
import { maya, thor } from './thor';
import { coffee, ston } from './ton';

export const SERVICES: SwapService[] = [lifi, intents, thor, flip, symbiosis, debridge, across, kyber, velora, openocean, cow, jupiter, raydium, skip, coffee, ston, stellarDex, xrplDex, exolix, maya, relay, zerox, changenow, stealthex];

export const KEYED: ReadonlySet<string> = new Set(['relay', 'zerox', 'changenow', 'stealthex']);

export function serviceOf(id: string): SwapService | null {
  return SERVICES.find((s) => s.id === id) ?? null;
}

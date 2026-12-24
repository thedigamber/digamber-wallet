import { Mnemonic, getBytes } from 'ethers';
import { NETWORKS, mustNetwork, type Network } from '../chain/networks';
import { aptosAddressOf } from '../chain/more/aptos';
import { algoAddressOf } from '../chain/more/algorand';
import { cardanoAddressOf, cardanoKeys } from '../chain/more/cardano-tx';
import { coinAddressOf } from '../chain/more/coin-tx';
import { cosmosAddress } from '../chain/more/cosmos-tx';
import { ecKey, ecPub, edKey, edPub } from '../chain/more/crypt';
import { filAddressOf } from '../chain/more/filecoin';
import { mvxAddressOf } from '../chain/more/mvx';
import { nearAddressOf } from '../chain/more/near';
import { dotAddressOf } from '../chain/more/polkadot';
import { stxAddressOf } from '../chain/more/stacks';
import { stellarAddressOf } from '../chain/more/stellar';
import { suiAddressOf } from '../chain/more/sui-tx';
import { tezosAddressOf } from '../chain/more/tezos';
import { tonAddressOf } from '../chain/more/ton-tx';
import { vetAddressOf } from '../chain/more/vechain';
import { xrpAddressOf } from '../chain/more/xrp-tx';
import { seedOf } from './keys';

const PATHS: Partial<Record<Network['family'], string>> = {
  ton: "m/44'/607'/0'",
  xrp: "m/44'/144'/0'/0/0",
  sui: "m/44'/784'/0'/0'/0'",
  aptos: "m/44'/637'/0'/0'/0'",
  near: "m/44'/397'/0'",
  stellar: "m/44'/148'/0'",
  algorand: "m/44'/283'/0'/0'/0'",
  tezos: "m/44'/1729'/0'/0'",
  mvx: "m/44'/508'/0'/0'/0'",
  vechain: "m/44'/818'/0'/0/0",
  filecoin: "m/44'/461'/0'/0/0",
  stacks: "m/44'/5757'/0'/0/0",
};

const ED: ReadonlySet<Network['family']> = new Set(['ton', 'sui', 'aptos', 'near', 'stellar', 'algorand', 'tezos', 'mvx', 'polkadot']);
const OLD: ReadonlySet<Network['family']> = new Set(['evm', 'utxo', 'sol', 'tron']);

export function pathOf(n: Network): string {
  if (n.family === 'coin' || n.family === 'cosmos' || n.family === 'polkadot' || n.family === 'utxo') return n.path;
  const p = PATHS[n.family];
  if (!p) throw new Error('No path for this network');
  return p;
}

function entropyOf(phrase: string): Uint8Array {
  return getBytes(Mnemonic.fromPhrase(phrase).entropy);
}

function keyFrom(seed: Uint8Array, n: Network): Uint8Array {
  return ED.has(n.family) ? edKey(seed, pathOf(n)) : ecKey(seed, pathOf(n));
}

function addressFrom(n: Network, secret: Uint8Array): string {
  switch (n.family) {
    case 'ton':
      return tonAddressOf(edPub(secret));
    case 'xrp':
      return xrpAddressOf(ecPub(secret));
    case 'sui':
      return suiAddressOf(edPub(secret));
    case 'aptos':
      return aptosAddressOf(edPub(secret));
    case 'near':
      return nearAddressOf(edPub(secret));
    case 'stellar':
      return stellarAddressOf(edPub(secret));
    case 'algorand':
      return algoAddressOf(edPub(secret));
    case 'tezos':
      return tezosAddressOf(edPub(secret));
    case 'mvx':
      return mvxAddressOf(edPub(secret));
    case 'polkadot':
      return dotAddressOf(n, edPub(secret));
    case 'vechain':
      return vetAddressOf(ecPub(secret, false));
    case 'filecoin':
      return filAddressOf(ecPub(secret, false));
    case 'stacks':
      return stxAddressOf(ecPub(secret));
    case 'coin':
      return coinAddressOf(n.kind, ecPub(secret));
    case 'cosmos':
      return cosmosAddress(n.prefix, ecPub(secret), ecPub(secret, false), Boolean(n.keyKind));
    default:
      throw new Error('Not one of these networks');
  }
}

export function moreAddresses(phrase: string): Record<string, string> {
  const seed = seedOf(phrase);
  const out: Record<string, string> = {};
  const keys = new Map<string, Uint8Array>();
  try {
    for (const n of NETWORKS) {
      if (OLD.has(n.family)) continue;
      if (n.family === 'cardano') {
        const entropy = entropyOf(phrase);
        out[n.id] = cardanoAddressOf(cardanoKeys(entropy));
        entropy.fill(0);
        continue;
      }
      const k = `${ED.has(n.family) ? 'e' : 's'}${pathOf(n)}`;
      let secret = keys.get(k);
      if (!secret) {
        secret = keyFrom(seed, n);
        keys.set(k, secret);
      }
      out[n.id] = addressFrom(n, secret);
    }
    return out;
  } finally {
    seed.fill(0);
    keys.forEach((k) => k.fill(0));
  }
}

export function moreSecret(phrase: string, net: string): Uint8Array {
  const n = mustNetwork(net);
  if (n.family === 'cardano') return entropyOf(phrase);
  const seed = seedOf(phrase);
  try {
    return keyFrom(seed, n);
  } finally {
    seed.fill(0);
  }
}

import type { Addresses } from '../core/keys';
import { ownerOf } from '../chain/engine';
import { mustNetwork } from '../chain/networks';
import { EVM_EVENTS, EVM_METHODS, SOL_CHAIN, SOL_CHAIN_OLD, SOL_METHODS, TRON_CHAIN, TRON_METHODS, evmChains, isEvmChain, netOfChain } from './config';
import { EVENTS, METHODS, SPACES, otherChains, otherNet } from './other/chains';

export interface Namespace {
  chains: string[];
  methods: string[];
  events: string[];
  accounts: string[];
}

export type Namespaces = Record<string, Namespace>;

interface Wanted {
  chains?: unknown;
  methods?: unknown;
  events?: unknown;
}

export interface Proposal {
  requiredNamespaces?: Record<string, Wanted> | null;
  optionalNamespaces?: Record<string, Wanted> | null;
}

interface Want {
  chains: Set<string>;
  methods: Set<string>;
  events: Set<string>;
}

export type Fit = { ok: true; namespaces: Namespaces; nets: string[] } | { ok: false; reason: 'chains' | 'methods' | 'nothing'; missing: string[] };

const BLIND = new Set(['eth_sign']);
const CHAIN = /^[-a-z0-9]{3,8}:[-_a-zA-Z0-9]{1,64}$/;

function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

function gather(list: Proposal['requiredNamespaces']): Map<string, Want> {
  const out = new Map<string, Want>();
  for (const [key, raw] of Object.entries(list ?? {})) {
    const name = key.split(':')[0];
    const want = out.get(name) ?? { chains: new Set<string>(), methods: new Set<string>(), events: new Set<string>() };
    const chains = key.includes(':') ? [key] : strings(raw?.chains);
    chains.filter((c) => CHAIN.test(c) && c.startsWith(`${name}:`)).forEach((c) => want.chains.add(c));
    strings(raw?.methods).forEach((m) => want.methods.add(m));
    strings(raw?.events).forEach((e) => want.events.add(e));
    out.set(name, want);
  }
  return out;
}

export function ownerOn(addresses: Addresses, chain: string): string | null {
  const net = netOfChain(chain);
  if (!net) return null;
  try {
    return ownerOf(addresses, net);
  } catch {
    return null;
  }
}

function supported(addresses: Addresses, asked: Iterable<string>): Namespaces {
  const sol = [SOL_CHAIN, SOL_CHAIN_OLD];
  const evm = evmChains(asked);
  const out: Namespaces = {
    eip155: { chains: evm, methods: EVM_METHODS, events: EVM_EVENTS, accounts: evm.map((c) => `${c}:${addresses.evm}`) },
    solana: { chains: sol, methods: SOL_METHODS, events: [], accounts: sol.map((c) => `${c}:${addresses.sol}`) },
    tron: { chains: [TRON_CHAIN], methods: TRON_METHODS, events: [], accounts: [`${TRON_CHAIN}:${addresses.tron}`] },
  };
  for (const space of SPACES) {
    const rows = otherChains(space).flatMap((c) => {
      const at = ownerOn(addresses, c);
      return at ? [{ chain: c, account: `${c}:${at}` }] : [];
    });
    if (rows.length) out[space] = { chains: rows.map((r) => r.chain), methods: METHODS[space], events: EVENTS[space], accounts: rows.map((r) => r.account) };
  }
  return out;
}

export function askedEvm(p: Proposal): number[] {
  const all = [...gather(p.requiredNamespaces).values(), ...gather(p.optionalNamespaces).values()].flatMap((w) => [...w.chains]);
  return [...new Set(all.flatMap((c) => (/^eip155:\d{1,15}$/.test(c) && !isEvmChain(c) ? [Number(c.slice(7))] : [])))];
}

export function netsOf(namespaces: Record<string, { chains?: string[]; accounts?: string[] }>): string[] {
  const seen = new Set<string>();
  for (const ns of Object.values(namespaces)) {
    const chains = ns.chains?.length ? ns.chains : (ns.accounts ?? []).map((a) => a.split(':').slice(0, 2).join(':'));
    for (const c of chains) {
      const net = netOfChain(c);
      if (net) seen.add(net);
    }
  }
  return [...seen].sort((a, b) => mustNetwork(a).rank - mustNetwork(b).rank);
}

export function chainLabel(chain: string): string {
  const [ns, ref = ''] = chain.split(':');
  const test: Record<string, string> = { bip122: 'a Bitcoin test network', cosmos: `the ${ref} network`, polkadot: 'another Polkadot network', near: 'the NEAR test network', sui: 'a Sui test network', ton: 'the TON test network', stacks: 'the Stacks test network', xrpl: 'an XRP test network', algorand: 'an Algorand test network', stellar: 'the Stellar test network', tezos: 'a Tezos test network', mvx: 'a MultiversX test network', vechain: 'the VeChain test network' };
  const known: Record<string, string> = { tvm: 'Everscale', hedera: 'Hedera', canton: 'Canton', aptos: 'Aptos', cardano: 'Cardano', fil: 'Filecoin', casper: 'Casper', waves: 'Waves', neo3: 'Neo', flow: 'Flow', mina: 'Mina', antelope: 'WAX', alephium: 'Alephium' };
  if (known[ns]) return known[ns];
  if (test[ns] && !otherNet(chain)) return test[ns];
  if (ns === 'solana') return 'Solana test network';
  if (ns === 'tron') return 'TRON test network';
  return ns === 'eip155' ? `network ${ref}` : ns;
}

export function fitProposal(p: Proposal, addresses: Addresses): Fit {
  const required = gather(p.requiredNamespaces);
  const optional = gather(p.optionalNamespaces);
  const own = supported(addresses, [...required.values(), ...optional.values()].flatMap((w) => [...w.chains]));
  const missingChains: string[] = [];
  const missingMethods: string[] = [];
  for (const [name, want] of required) {
    if (!own[name]) {
      missingChains.push(...(want.chains.size ? want.chains : [name]));
      continue;
    }
    want.chains.forEach((c) => !own[name].chains.includes(c) && missingChains.push(c));
    want.methods.forEach((m) => !own[name].methods.includes(m) && !BLIND.has(m) && missingMethods.push(m));
  }
  if (missingChains.length) return { ok: false, reason: 'chains', missing: missingChains };
  if (missingMethods.length) return { ok: false, reason: 'methods', missing: missingMethods };

  if (!required.size && !optional.size) {
    const main = { eip155: own.eip155, solana: own.solana, tron: own.tron };
    return { ok: true, namespaces: main, nets: netsOf(main) };
  }

  const namespaces: Namespaces = {};
  for (const name of new Set([...required.keys(), ...optional.keys()])) {
    const has = own[name];
    if (!has) continue;
    const req = required.get(name);
    const opt = optional.get(name);
    const chains = has.chains.filter((c) => req?.chains.has(c) || opt?.chains.has(c));
    if (!chains.length) continue;
    const forced = [...(req?.methods ?? [])].filter((m) => BLIND.has(m));
    namespaces[name] = {
      chains,
      methods: [...has.methods.filter((m) => req?.methods.has(m) || opt?.methods.has(m)), ...forced],
      events: [...new Set([...has.events.filter((e) => req?.events.has(e) || opt?.events.has(e)), ...(req?.events ?? [])])],
      accounts: has.accounts.filter((a) => chains.some((c) => a.startsWith(`${c}:`))),
    };
  }
  if (!Object.keys(namespaces).length) {
    const asked = [...optional.values()].flatMap((w) => [...w.chains]);
    return { ok: false, reason: 'nothing', missing: asked };
  }
  return { ok: true, namespaces, nets: netsOf(namespaces) };
}

export function withChain(current: Namespaces, chainId: number, address: string): Namespaces | null {
  const chain = `eip155:${chainId}`;
  const ns = current.eip155;
  if (!ns || !isEvmChain(chain)) return null;
  if (ns.accounts.some((a) => a.startsWith(`${chain}:`))) return current;
  return { ...current, eip155: { ...ns, chains: [...new Set([...(ns.chains ?? []), chain])], accounts: [...ns.accounts, `${chain}:${address}`] } };
}

export function withAddresses(current: Namespaces, addresses: Addresses): Namespaces | null {
  let changed = false;
  const out: Namespaces = {};
  for (const [name, ns] of Object.entries(current)) {
    const accounts = ns.accounts.map((a) => {
      const [n, ref] = a.split(':');
      const mine = name === 'eip155' ? addresses.evm : ownerOn(addresses, `${n}:${ref}`);
      return mine ? `${n}:${ref}:${mine}` : a;
    });
    if (accounts.some((a, i) => a !== ns.accounts[i])) changed = true;
    out[name] = { ...ns, accounts };
  }
  return changed ? out : null;
}

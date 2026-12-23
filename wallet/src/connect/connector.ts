import type SignClient from '@walletconnect/sign-client';
import { getAddress, isAddress } from 'ethers';
import type { Addresses } from '../core/keys';
import { AskError, REJECTED, readAsk, type Ask } from './asks';
import { EVM_CHAINS, PROJECT_ID, RELAY_URL, SELF, TRON_CHAIN } from './config';
import { pairingUri, uriProblem, uriTopic } from './link';
import { fitProposal, netsOf, withAddresses, withChain, type Fit, type Namespaces } from './namespaces';
import { readOrigin, readPeer, type Origin, type Peer } from './peer';
import { SealedStore, dropSavedApps } from './store';

export type Phase = 'off' | 'starting' | 'ready' | 'elsewhere' | 'failed';

export interface ConnectedApp {
  topic: string;
  peer: Peer;
  nets: string[];
  expires: number;
}

export interface Offer {
  id: number;
  peer: Peer;
  origin: Origin;
  fit: Fit;
  here: boolean;
}

export type JobAsk = Ask | { kind: 'watch'; net: string; address: string };

export interface Job {
  id: number;
  topic: string;
  peer: Peer;
  origin: Origin;
  ask: JobAsk;
  here: boolean;
}

export interface Pairing {
  state: 'waiting' | 'slow' | 'failed';
  text: string | null;
}

export interface ConnectState {
  phase: Phase;
  online: boolean;
  apps: ConnectedApp[];
  offer: Offer | null;
  job: Job | null;
  pairing: Pairing | null;
  note: { n: number; text: string } | null;
}

const EMPTY: ConnectState = { phase: 'off', online: false, apps: [], offer: null, job: null, pairing: null, note: null };
const LOCK = 'digamber-wallet-apps';
const HERE = 'own:here';
const DAY = 86_400;
const SLOW_MS = 12_000;
const LOST_MS = 45_000;
const PROBLEM: Record<'old' | 'expired' | 'broken', string> = {
  old: 'This app uses the first version of WalletConnect, which no longer works anywhere. Ask the app to update.',
  expired: 'This code has expired. Make a new one in the app and scan it again.',
  broken: 'This is not a WalletConnect code. Open the app, choose WalletConnect and copy or scan the code it shows.',
};

interface ProposalEvent {
  id: number;
  params: { id: number; pairingTopic: string; proposer: { metadata: unknown }; requiredNamespaces?: never; optionalNamespaces?: never; expiryTimestamp?: number };
  verifyContext?: unknown;
}

interface RequestEvent {
  id: number;
  topic: string;
  params: { chainId: string; request: { method: string; params: unknown } };
  verifyContext?: unknown;
}

type Reply = { result: unknown } | { error: { code: number; message: string } };

function hexChain(v: unknown): number | null {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  try {
    const n = Number(BigInt(v));
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

function forgetGlobals(): void {
  const g = globalThis as unknown as Record<string, unknown>;
  delete g._walletConnectCore_;
  delete g._walletConnectCore__count;
}

interface Emitter {
  on: (name: string, fn: (e: never) => void) => void;
  removeAllListeners: () => void;
}

function eventsOf(client: SignClient): Emitter {
  return client.events as unknown as Emitter;
}

function tearDown(client: SignClient): void {
  const core = client.core;
  const relayer = core.relayer as unknown as { transportOpen: () => Promise<void>; restartTransport: () => Promise<void>; transportClose: () => Promise<void>; events: Emitter };
  const none = () => Promise.resolve();
  eventsOf(client).removeAllListeners();
  relayer.transportOpen = none;
  relayer.restartTransport = none;
  try {
    core.heartbeat.stop();
  } catch {
    core.heartbeat.events.removeAllListeners();
  }
  relayer
    .transportClose()
    .catch(() => undefined)
    .finally(() => {
      relayer.events.removeAllListeners();
      (core.crypto.keychain as unknown as { keychain: Map<string, string> }).keychain.clear();
    });
  forgetGlobals();
}

export class Connector {
  private state: ConnectState = EMPTY;
  private listeners = new Set<() => void>();
  private client: SignClient | null = null;
  private store: SealedStore | null = null;
  private booting: Promise<boolean> | null = null;
  private free: (() => void) | null = null;
  private run = 0;
  private offers: Offer[] = [];
  private jobs: Job[] = [];
  private here = new Set<string>();
  private timers: number[] = [];
  private notes = 0;

  constructor(
    private dek: Uint8Array,
    private addresses: Addresses,
  ) {}

  getState = (): ConnectState => this.state;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  private set(patch: Partial<ConnectState>): void {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }

  private say(text: string): void {
    this.notes += 1;
    this.set({ note: { n: this.notes, text } });
  }

  start(): Promise<boolean> {
    if (this.client) return Promise.resolve(true);
    if (!this.booting) {
      this.booting = this.boot(++this.run).finally(() => {
        this.booting = null;
      });
    }
    return this.booting;
  }

  private async claim(): Promise<void> {
    const locks = navigator.locks as LockManager | undefined;
    if (!locks) return;
    const taken = await locks
      .query()
      .then((q) => (q.held ?? []).some((l) => l.name === LOCK))
      .catch(() => false);
    await new Promise<void>((resolve) => {
      let mine: (() => void) | null = null;
      locks
        .request(LOCK, { steal: true }, () => {
          const held = new Promise<void>((free) => {
            mine = free;
          });
          this.free = mine;
          resolve();
          return held;
        })
        .catch(() => {
          if (mine && this.free === mine) {
            this.free = null;
            this.halt('elsewhere');
          }
          resolve();
        });
    });
    if (taken) await new Promise((r) => window.setTimeout(r, 300));
  }

  private async boot(run: number): Promise<boolean> {
    this.set({ phase: 'starting' });
    try {
      const loading = import('@walletconnect/sign-client');
      await this.claim();
      const store = await SealedStore.open(this.dek);
      const { default: Sign } = await loading;
      if (run !== this.run) return false;
      this.store = store;
      this.here = new Set((await store.getItem<string[]>(HERE)) ?? []);
      forgetGlobals();
      const client = await Sign.init({ projectId: PROJECT_ID, relayUrl: RELAY_URL, metadata: SELF, storage: store as never, telemetryEnabled: false, logger: 'silent' });
      if (run !== this.run) {
        tearDown(client);
        return false;
      }
      this.client = client;
      this.listen(client);
      this.set({ phase: 'ready', online: client.core.relayer.connected });
      this.refresh();
      this.settle(client);
      return true;
    } catch {
      if (run === this.run) this.halt('failed');
      return false;
    }
  }

  private listen(client: SignClient): void {
    const on: Emitter['on'] = (name, fn) => eventsOf(client).on(name, fn);
    on('session_proposal', (e: ProposalEvent) => this.offered(e));
    on('proposal_expire', (e: { id: number }) => {
      const gone = this.offers.find((o) => o.id === e.id);
      this.dropOffer(e.id);
      if (gone) this.say(`The request from ${gone.peer.name} ran out of time. Start again in the app.`);
    });
    on('session_request', (e: RequestEvent) => {
      this.asked(e).catch(() => undefined);
    });
    on('session_request_expire', (e: { id: number }) => {
      const gone = this.jobs.find((j) => j.id === e.id);
      this.dropJob(e.id);
      if (gone) this.say(`The request from ${gone.peer.name} ran out of time.`);
    });
    on('session_delete', (e: { topic: string }) => {
      const app = this.state.apps.find((a) => a.topic === e.topic);
      this.jobs = this.jobs.filter((j) => j.topic !== e.topic);
      this.refresh();
      if (app) this.say(`${app.peer.name} disconnected.`);
    });
    for (const name of ['session_expire', 'session_update', 'session_extend']) on(name, () => this.refresh());
    client.core.relayer.on('relayer_connect', () => this.set({ online: true }));
    client.core.relayer.on('relayer_disconnect', () => this.set({ online: false }));
  }

  private settle(client: SignClient): void {
    const soon = Date.now() / 1000 + 6 * DAY;
    for (const s of client.session.getAll()) {
      if (s.expiry < soon) client.extend({ topic: s.topic }).catch(() => undefined);
      const next = withAddresses(s.namespaces as unknown as Namespaces, this.addresses);
      if (next) client.update({ topic: s.topic, namespaces: next as never }).catch(() => undefined);
    }
  }

  private refresh(): void {
    const client = this.client;
    if (!client) return;
    const apps = client.session
      .getAll()
      .filter((s) => s.expiry * 1000 > Date.now())
      .map((s) => ({ topic: s.topic, peer: readPeer(s.peer.metadata), nets: netsOf(s.namespaces), expires: s.expiry * 1000 }))
      .sort((a, b) => b.expires - a.expires);
    this.set({ apps, offer: this.offers[0] ?? null, job: this.jobs[0] ?? null });
  }

  private halt(phase: Phase): void {
    this.run += 1;
    this.clearTimers();
    const client = this.client;
    this.client = null;
    this.store?.close();
    this.store = null;
    this.free?.();
    this.free = null;
    this.offers = [];
    this.jobs = [];
    if (client) tearDown(client);
    this.set({ ...EMPTY, phase, note: this.state.note });
  }

  stop(): void {
    this.halt('off');
    this.listeners.clear();
    this.dek.fill(0);
  }

  wake(hiddenFor: number): void {
    const client = this.client;
    if (!client) {
      if (this.state.phase === 'elsewhere') this.start().catch(() => undefined);
      return;
    }
    if (!client.session.length && !this.state.pairing) return;
    if (!client.core.relayer.connected || hiddenFor > 20_000) client.core.relayer.restartTransport().catch(() => undefined);
  }

  setAddresses(next: Addresses): void {
    if (next.evm === this.addresses.evm && next.sol === this.addresses.sol && next.tron === this.addresses.tron) return;
    this.addresses = next;
    if (this.client) this.settle(this.client);
  }

  private clearTimers(): void {
    this.timers.forEach((t) => window.clearTimeout(t));
    this.timers = [];
  }

  private pairFailed(text: string): void {
    this.clearTimers();
    this.set({ pairing: { state: 'failed', text } });
  }

  clearPairing(): void {
    this.clearTimers();
    this.set({ pairing: null });
  }

  async pair(text: string, here: boolean): Promise<void> {
    const uri = pairingUri(text);
    const problem = uri ? uriProblem(uri) : 'broken';
    if (!uri || problem) return this.pairFailed(PROBLEM[problem ?? 'broken']);
    this.clearTimers();
    this.set({ pairing: { state: 'waiting', text: null } });
    if (!(await this.start()) || !this.client) return this.pairFailed('The connection could not be opened. Check your internet and try again.');
    const client = this.client;
    const topic = uriTopic(uri);
    if (here) this.remember(topic);
    const open = this.offers.find((o) => o.here === here && this.topics.get(o.id) === topic);
    if (open) {
      this.offers = [open, ...this.offers.filter((o) => o !== open)];
      this.set({ pairing: null, offer: open });
      return undefined;
    }
    this.timers = [
      window.setTimeout(() => {
        if (this.state.pairing?.state === 'waiting') this.set({ pairing: { state: 'slow', text: 'Still waiting for the app. Keep its page open.' } });
      }, SLOW_MS),
      window.setTimeout(() => {
        if (this.state.pairing && this.state.pairing.state !== 'failed') this.pairFailed('The app did not answer. Make a new code in the app and try again.');
      }, LOST_MS),
    ];
    try {
      await client.pair({ uri });
    } catch (e) {
      const m = e instanceof Error ? e.message : '';
      if (/already exists/i.test(m)) this.pairFailed('This code was already used. Make a new one in the app.');
      else if (/expired/i.test(m)) this.pairFailed(PROBLEM.expired);
      else this.pairFailed('The connection could not be opened. Check your internet and try again.');
    }
    return undefined;
  }

  private topics = new Map<number, string>();

  private remember(topic: string): void {
    this.here.add(topic);
    this.store?.setItem(HERE, [...this.here].slice(-60)).catch(() => undefined);
  }

  private offered(e: ProposalEvent): void {
    const p = e.params;
    this.clearTimers();
    this.topics.set(e.id, p.pairingTopic);
    const offer: Offer = { id: e.id, peer: readPeer(p.proposer.metadata), origin: readOrigin(e.verifyContext), fit: fitProposal(p, this.addresses), here: this.here.has(p.pairingTopic) };
    if (offer.origin.trust === 'match' && offer.origin.host) offer.peer.host = offer.origin.host;
    this.offers = [...this.offers.filter((o) => o.id !== e.id), offer].slice(-5);
    this.set({ pairing: null, offer: this.offers[0] });
  }

  private dropOffer(id: number): void {
    this.offers = this.offers.filter((o) => o.id !== id);
    this.set({ offer: this.offers[0] ?? null });
  }

  private dropJob(id: number): void {
    this.jobs = this.jobs.filter((j) => j.id !== id);
    this.set({ job: this.jobs[0] ?? null });
  }

  async approve(offer: Offer): Promise<void> {
    const client = this.client;
    if (!client || !offer.fit.ok) throw new Error('The connection is closed.');
    const tron = Boolean(offer.fit.namespaces.tron?.chains.includes(TRON_CHAIN));
    const done = await client.approve({ id: offer.id, namespaces: offer.fit.namespaces as never, ...(tron ? { sessionProperties: { tron_method_version: 'v1' } } : {}) });
    if (offer.here) this.remember(done.topic);
    await Promise.race([done.acknowledged(), new Promise((r) => window.setTimeout(r, 12_000))]).catch(() => undefined);
    this.refresh();
  }

  finishOffer(offer: Offer): void {
    this.topics.delete(offer.id);
    this.dropOffer(offer.id);
  }

  async refuse(offer: Offer): Promise<void> {
    const client = this.client;
    this.topics.delete(offer.id);
    this.dropOffer(offer.id);
    const code = offer.fit.ok ? { code: 5000, message: 'User rejected.' } : offer.fit.reason === 'methods' ? { code: 5101, message: 'Unsupported methods.' } : { code: 5100, message: 'Unsupported chains.' };
    await client?.reject({ id: offer.id, reason: code }).catch(() => undefined);
  }

  private async send(topic: string, id: number, reply: Reply): Promise<void> {
    let last: unknown = null;
    for (let i = 0; i < 3; i += 1) {
      const client = this.client;
      if (!client) throw new Error('The connection is closed.');
      try {
        await client.respond({ topic, response: { id, jsonrpc: '2.0', ...reply } as never });
        return;
      } catch (e) {
        last = e;
        if (/deleted|no matching|expired|missing/i.test(e instanceof Error ? e.message : '')) throw e;
        await new Promise((r) => window.setTimeout(r, 1500 * (i + 1)));
      }
    }
    throw last instanceof Error ? last : new Error('The answer did not reach the app.');
  }

  answer(job: Job, result: unknown): Promise<boolean> {
    return this.send(job.topic, job.id, { result }).then(
      () => true,
      () => false,
    );
  }

  finishJob(job: Job): void {
    this.dropJob(job.id);
  }

  async decline(job: Job, error: { code: number; message: string } = REJECTED): Promise<void> {
    this.dropJob(job.id);
    await this.send(job.topic, job.id, { error }).catch(() => undefined);
  }

  private async asked(e: RequestEvent): Promise<void> {
    const client = this.client;
    if (!client) return;
    const { id, topic } = e;
    const { chainId, request } = e.params;
    let peer: Peer;
    try {
      peer = readPeer(client.session.get(topic).peer.metadata);
    } catch {
      return;
    }
    const origin = readOrigin(e.verifyContext);
    if (origin.trust === 'match' && origin.host) peer.host = origin.host;
    try {
      const own = await this.quiet(client, topic, chainId, request);
      if (own) {
        await this.send(topic, id, { result: own.value });
        own.after?.();
        return;
      }
      const ask = request.method === 'wallet_watchAsset' ? this.watched(chainId, request.params) : readAsk({ chainId, method: request.method, params: request.params }, this.addresses);
      const here = this.here.has(topic);
      this.jobs = [...this.jobs.filter((j) => j.id !== id), { id, topic, peer, origin, ask, here }];
      this.set({ job: this.jobs[0] });
    } catch (err) {
      const problem = err instanceof AskError ? err : new AskError(-32603, 'The wallet could not read this request.');
      await this.send(topic, id, { error: { code: problem.code, message: problem.message } }).catch(() => undefined);
      if (problem.shown) this.say(`${peer.name}: ${problem.shown}`);
    }
  }

  private watched(chainId: string, params: unknown): JobAsk {
    const p = (Array.isArray(params) ? params[0] : params) as { type?: unknown; options?: { address?: unknown } } | null;
    const address = p?.options?.address;
    if (!EVM_CHAINS.includes(chainId) || (p?.type !== undefined && p.type !== 'ERC20') || typeof address !== 'string' || !isAddress(address)) throw new AskError(-32602, 'Only ERC-20 tokens can be added.');
    return { kind: 'watch', net: chainId.slice(7), address: getAddress(address) };
  }

  private async quiet(client: SignClient, topic: string, chainId: string, request: { method: string; params: unknown }): Promise<{ value: unknown; after?: () => void } | null> {
    switch (request.method) {
      case 'eth_accounts':
      case 'eth_requestAccounts':
        return { value: [this.addresses.evm] };
      case 'eth_chainId':
        return { value: `0x${Number(chainId.slice(chainId.indexOf(':') + 1)).toString(16)}` };
      case 'wallet_getCapabilities':
        return { value: {} };
      case 'solana_getAccounts':
      case 'solana_requestAccounts':
        return { value: [{ pubkey: this.addresses.sol }] };
      case 'wallet_switchEthereumChain':
      case 'wallet_addEthereumChain': {
        const p = (Array.isArray(request.params) ? request.params[0] : null) as { chainId?: unknown } | null;
        const id = hexChain(p?.chainId);
        if (id === null) throw new AskError(-32602, 'The network number is missing.');
        const current = client.session.get(topic).namespaces as unknown as Namespaces;
        const next = withChain(current, id, this.addresses.evm);
        if (!next) throw new AskError(4902, 'This network is not supported.', 'It asked for a network this wallet does not support.');
        if (next !== current) await client.update({ topic, namespaces: next as never });
        const events = next.eip155.events.includes('chainChanged');
        return {
          value: null,
          after: () => {
            this.refresh();
            if (events) client.emit({ topic, event: { name: 'chainChanged', data: id }, chainId: `eip155:${id}` }).catch(() => undefined);
          },
        };
      }
      default:
        return null;
    }
  }

  async disconnect(topic: string): Promise<void> {
    const client = this.client;
    if (!client) return;
    this.jobs = this.jobs.filter((j) => j.topic !== topic);
    await client.disconnect({ topic, reason: { code: 6000, message: 'User disconnected.' } }).catch(() => undefined);
    this.refresh();
  }

  async leaveAll(): Promise<void> {
    const client = this.client ?? ((await this.start()) ? this.client : null);
    if (client) {
      const all = client.session.getAll().map((s) => client.disconnect({ topic: s.topic, reason: { code: 6000, message: 'User disconnected.' } }).catch(() => undefined));
      await Promise.race([Promise.all(all), new Promise((r) => window.setTimeout(r, 4000))]);
    }
    this.halt('off');
    await dropSavedApps();
  }
}

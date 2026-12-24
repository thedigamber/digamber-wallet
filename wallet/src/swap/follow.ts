import { givenUp, txSight } from '../chain/engine';
import type { Asset } from '../chain/assets';
import type { SwapPhase, Track } from './types';

export interface SwapNote {
  name: string;
  track: Track;
  from: Asset;
  to: Asset;
  out: string;
  min: string;
  sender: string;
  recipient: string;
  phase: SwapPhase;
  outHash: string | null;
  received: string | null;
  link: string | null;
  vault?: boolean;
}

export interface SwapStep {
  status: 'pending' | 'done' | 'failed';
  note: SwapNote;
}

const OFF_CHAIN: ReadonlySet<string> = new Set(['cow']);
const GIVE_UP_MS = 72 * 3600_000;

export async function followSwap(note: SwapNote, hash: string, at: number): Promise<SwapStep> {
  const { serviceOf } = await import('./services');
  const service = serviceOf(note.track.service);
  const own = OFF_CHAIN.has(note.track.service);
  const sent = own ? 'done' : await txSight(note.from.net, hash, note.sender).catch(() => 'pending' as const);
  if (sent === 'failed') return { status: 'failed', note: { ...note, phase: 'failed' } };
  if (!service?.state) {
    if (sent === 'done') return { status: 'done', note: { ...note, phase: 'done', outHash: hash } };
    return { status: givenUp(note.from.net, sent, Date.now() - at) ? 'failed' : 'pending', note };
  }
  const s = await service.state({ track: note.track, from: note.from, to: note.to, hash, sender: note.sender, recipient: note.recipient }).catch(() => null);
  const late = Date.now() - at > GIVE_UP_MS;
  if (!s) return { status: late ? 'failed' : 'pending', note: { ...note, phase: late ? 'action' : sent === 'done' && note.phase === 'waiting' ? 'moving' : note.phase } };
  const phase: SwapPhase = s.phase === 'waiting' && sent === 'done' ? 'moving' : s.phase;
  const next: SwapNote = { ...note, phase, outHash: s.outHash ?? note.outHash, received: s.received ?? note.received, link: s.link ?? note.link };
  if (phase === 'done') return { status: 'done', note: next };
  if (phase === 'failed' || phase === 'refunded') return { status: 'failed', note: next };
  return { status: late ? 'failed' : 'pending', note: next };
}

type Ctx = AudioContext;

const NOTE = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);
const PING = [74, 76, 78, 81, 83, 86, 88, 90, 93, 95];

type Event = { at: number; pad?: number[]; bell?: number; drone?: boolean; dur: number; level: number };

const SHORT: { length: number; events: Event[]; lift: Array<[number, number]> } = {
  length: 7.6,
  events: [
    { at: 0, drone: true, dur: 7.4, level: 0.16 },
    { at: 0.2, pad: [50, 57, 62, 64, 66, 69], dur: 2.4, level: 0.5 },
    { at: 2.6, pad: [43, 50, 55, 59, 62, 66], dur: 2.0, level: 0.55 },
    { at: 4.6, pad: [50, 57, 62, 66, 69, 74], dur: 2.2, level: 0.62 },
    { at: 4.7, bell: 86, dur: 2.6, level: 0.2 },
    { at: 5.0, bell: 90, dur: 2.6, level: 0.16 },
    { at: 5.3, bell: 93, dur: 2.6, level: 0.14 },
  ],
  lift: [
    [0, 0.12],
    [1.4, 0.3],
    [4.6, 0.95],
    [6.4, 0.6],
  ],
};

const VIDEO: { length: number; events: Event[]; lift: Array<[number, number]> } = {
  length: 53.5,
  events: [
    { at: 0, drone: true, dur: 53, level: 0.15 },
    { at: 0.45, bell: 74, dur: 2.6, level: 0.22 },
    { at: 0.95, bell: 78, dur: 2.6, level: 0.2 },
    { at: 1.5, bell: 81, dur: 2.6, level: 0.19 },
    { at: 2.1, bell: 86, dur: 2.6, level: 0.18 },
    { at: 2.9, bell: 83, dur: 2.6, level: 0.12 },
    { at: 3.7, bell: 88, dur: 2.6, level: 0.11 },
    { at: 4.6, bell: 90, dur: 2.6, level: 0.1 },
    { at: 2.5, pad: [50, 57, 62, 66, 69, 73], dur: 6.5, level: 0.42 },
    { at: 9.0, pad: [47, 54, 59, 62, 66, 69], dur: 6.5, level: 0.46 },
    { at: 16.0, bell: 74, dur: 2.6, level: 0.18 },
    { at: 16.5, pad: [43, 50, 55, 59, 62, 66, 73], dur: 10.5, level: 0.48 },
    { at: 17.2, bell: 81, dur: 2.6, level: 0.13 },
    { at: 17.6, bell: 83, dur: 2.6, level: 0.13 },
    { at: 18.0, bell: 86, dur: 2.6, level: 0.12 },
    { at: 18.4, bell: 88, dur: 2.6, level: 0.12 },
    { at: 18.8, bell: 90, dur: 2.6, level: 0.11 },
    { at: 19.3, bell: 93, dur: 2.6, level: 0.1 },
    { at: 19.8, bell: 95, dur: 2.6, level: 0.09 },
    { at: 27.0, pad: [45, 52, 57, 59, 64, 69], dur: 5.2, level: 0.4 },
    { at: 32.0, pad: [47, 54, 59, 61, 62, 66], dur: 7.5, level: 0.5 },
    { at: 39.5, pad: [38, 50, 57, 62, 66, 69, 73, 78], dur: 6.0, level: 0.62 },
    { at: 40.0, bell: 90, dur: 2.6, level: 0.12 },
    { at: 40.6, bell: 93, dur: 2.6, level: 0.11 },
    { at: 41.2, bell: 95, dur: 2.6, level: 0.1 },
    { at: 41.9, bell: 88, dur: 2.6, level: 0.1 },
    { at: 42.7, bell: 90, dur: 2.6, level: 0.09 },
    { at: 43.6, bell: 86, dur: 2.6, level: 0.09 },
    { at: 45.5, pad: [50, 57, 62, 64, 66, 69, 74], dur: 5.5, level: 0.55 },
    { at: 46.0, bell: 86, dur: 2.6, level: 0.12 },
    { at: 47.5, bell: 90, dur: 2.6, level: 0.1 },
    { at: 49.0, bell: 93, dur: 2.6, level: 0.09 },
  ],
  lift: [
    [0, 0.15],
    [8, 0.3],
    [15, 0.25],
    [20, 0.38],
    [28, 0.2],
    [34, 0.55],
    [39.5, 0.95],
    [45, 0.7],
    [51, 0.4],
  ],
};

export interface Score {
  start(offset?: number): void;
  ping(index: number): void;
  suspend(): void;
  resume(): void;
  stop(fadeSeconds?: number): void;
}

function impulse(ctx: Ctx, seconds: number, decay: number): AudioBuffer {
  const rate = ctx.sampleRate;
  const len = Math.floor(rate * seconds);
  const buf = ctx.createBuffer(2, len, rate);
  let seed = 1234567;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let ch = 0; ch < 2; ch += 1) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i += 1) d[i] = (rnd() * 2 - 1) * Math.pow(1 - i / len, decay);
  }
  return buf;
}

function ambientSession(): void {
  const session = (navigator as unknown as { audioSession?: { type: string } }).audioSession;
  if (!session) return;
  try {
    session.type = 'ambient';
  } catch {
    return;
  }
}

function liftAt(points: Array<[number, number]>, t: number): number {
  let v = points[0][1];
  for (const [at, x] of points) if (at <= t) v = x;
  return v;
}

export function createScore(kind: 'short' | 'video'): Score | null {
  const AC = (window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext) as typeof AudioContext | undefined;
  if (!AC) return null;
  ambientSession();
  let ctx: Ctx;
  try {
    ctx = new AC({ latencyHint: 'playback' });
  } catch {
    return null;
  }
  const plan = kind === 'short' ? SHORT : VIDEO;
  const master = ctx.createGain();
  master.gain.value = 0;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -18;
  comp.ratio.value = 3;
  master.connect(comp).connect(ctx.destination);
  const verb = ctx.createConvolver();
  verb.buffer = impulse(ctx, 3.6, 2.6);
  const wet = ctx.createGain();
  wet.gain.value = 0.55;
  verb.connect(wet).connect(master);
  const padFilter = ctx.createBiquadFilter();
  padFilter.type = 'lowpass';
  padFilter.frequency.value = 420;
  padFilter.Q.value = 0.6;
  const padBus = ctx.createGain();
  padBus.gain.value = 0.9;
  padFilter.connect(padBus);
  padBus.connect(master);
  padBus.connect(verb);
  const bellBus = ctx.createGain();
  bellBus.gain.value = 0.55;
  bellBus.connect(master);
  bellBus.connect(verb);
  let lastPing = 0;
  let stopped = false;
  const voices: AudioScheduledSourceNode[] = [];
  const track = <T extends AudioScheduledSourceNode>(n: T) => {
    voices.push(n);
    n.onended = () => {
      const i = voices.indexOf(n);
      if (i >= 0) voices.splice(i, 1);
    };
    return n;
  };
  const lift = (x: number) => 380 + x * x * 2800;

  const pad = (notes: number[], at: number, dur: number, level: number, attack: number) => {
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(level, at + attack);
    env.gain.setValueAtTime(level, at + Math.max(attack, dur - 0.2));
    env.gain.linearRampToValueAtTime(0, at + dur + 2.8);
    env.connect(padFilter);
    for (const m of notes) {
      for (const cents of [-6, 6]) {
        const o = track(ctx.createOscillator());
        o.type = m < 52 ? 'triangle' : 'sawtooth';
        o.frequency.value = NOTE(m);
        o.detune.value = cents;
        const g = ctx.createGain();
        g.gain.value = m < 52 ? 0.11 : 0.045;
        o.connect(g).connect(env);
        o.start(at);
        o.stop(at + dur + 3);
      }
    }
  };

  const bell = (midi: number, at: number, level: number) => {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(level, at + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0008, at + 2.6);
    g.connect(bellBus);
    for (const [ratio, amp] of [
      [1, 1],
      [2.756, 0.22],
      [5.4, 0.06],
    ] as const) {
      const o = track(ctx.createOscillator());
      o.type = 'sine';
      o.frequency.value = NOTE(midi) * ratio;
      const og = ctx.createGain();
      og.gain.value = amp;
      o.connect(og).connect(g);
      o.start(at);
      o.stop(at + 2.7);
    }
  };

  const drone = (at: number, dur: number, level: number, attack: number) => {
    const o = track(ctx.createOscillator());
    o.type = 'sine';
    o.frequency.value = NOTE(38);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(level, at + attack);
    g.gain.setValueAtTime(level, at + Math.max(attack, dur - 3));
    g.gain.linearRampToValueAtTime(0, at + dur);
    const lfo = track(ctx.createOscillator());
    lfo.frequency.value = 0.11;
    const lg = ctx.createGain();
    lg.gain.value = level * 0.3;
    lfo.connect(lg).connect(g.gain);
    o.connect(g).connect(master);
    o.start(at);
    o.stop(at + dur + 0.1);
    lfo.start(at);
    lfo.stop(at + dur + 0.1);
  };

  return {
    start(offset = 0) {
      if (stopped) return;
      ctx.resume().catch(() => undefined);
      const now = ctx.currentTime + 0.05;
      const t0 = now - offset;
      master.gain.setValueAtTime(0, now);
      master.gain.linearRampToValueAtTime(0.5, now + (offset > 0 ? 0.8 : 1.2));
      if (plan === VIDEO) {
        master.gain.setValueAtTime(0.5, t0 + 50.5);
        master.gain.linearRampToValueAtTime(0, t0 + 53.2);
      }
      padFilter.frequency.setValueAtTime(lift(liftAt(plan.lift, offset)), now);
      for (const [at, x] of plan.lift) if (at > offset) padFilter.frequency.setTargetAtTime(lift(x), t0 + at, 1.2);
      for (const e of plan.events) {
        const end = e.at + e.dur;
        if (end <= offset + 0.4) continue;
        const late = e.at < offset;
        if (e.bell !== undefined) {
          if (!late) bell(e.bell, t0 + e.at, e.level);
          continue;
        }
        const at = late ? now : t0 + e.at;
        const dur = late ? end - offset : e.dur;
        if (e.drone) drone(at, dur, e.level, late ? 1.2 : 3);
        else if (e.pad) pad(e.pad, at, dur, e.level, late ? 0.9 : Math.min(2.2, e.dur * 0.4));
      }
    },
    ping(index: number) {
      if (stopped) return;
      const now = ctx.currentTime;
      if (now - lastPing < 0.07) return;
      lastPing = now;
      const m = PING[(index * 3) % PING.length] - (index < 4 ? 12 : 0);
      bell(m, now + 0.01, Math.max(0.08, 0.26 - index * 0.004));
    },
    suspend() {
      if (!stopped) ctx.suspend().catch(() => undefined);
    },
    resume() {
      if (!stopped) ctx.resume().catch(() => undefined);
    },
    stop(fade = 1.6) {
      if (stopped) return;
      stopped = true;
      ctx.resume().catch(() => undefined);
      const t = ctx.currentTime;
      master.gain.cancelScheduledValues(t);
      master.gain.setValueAtTime(master.gain.value, t);
      master.gain.linearRampToValueAtTime(0, t + fade);
      window.setTimeout(() => {
        for (const v of [...voices]) {
          try {
            v.stop();
          } catch {
            continue;
          }
        }
        ctx.close().catch(() => undefined);
      }, fade * 1000 + 200);
    },
  };
}

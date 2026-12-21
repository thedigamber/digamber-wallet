import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useNav } from '../app/nav';
import { useWallet } from '../app/store';
import { IconBack, IconPause, IconPlay, IconVolume, IconVolumeOff } from '../ui/icons';
import { IconButton } from '../ui/kit';
import { haptic, spring } from '../ui/motion';
import { createScore, type Score } from '../ui/score';

type State = 'idle' | 'playing' | 'paused' | 'ended';

const CAPTIONS: Array<{ from: number; to: number; text: string }> = [
  { from: 0.3, to: 4.4, text: 'Primes are random… right?' },
  { from: 16.8, to: 21.2, text: 'Each prime sits p steps out, turned p radians.' },
  { from: 32, to: 36.6, text: 'Step back, and spirals appear.' },
  { from: 40, to: 44.6, text: 'Further out, they line up into rays.' },
];

function Power({ base, exp }: { base: string; exp: string }) {
  return (
    <span className="whitespace-nowrap">
      {base}
      <sup className="text-[0.62em]">{exp}</sup>
    </span>
  );
}

export function Primes() {
  const { back } = useNav();
  const { prefs, setPrefs } = useWallet();
  const video = useRef<HTMLVideoElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const score = useRef<Score | null>(null);
  const [state, setState] = useState<State>('idle');
  const [caption, setCaption] = useState<string | null>(null);
  const sound = prefs.sounds !== false;

  const stopScore = (fade: number) => {
    score.current?.stop(fade);
    score.current = null;
  };

  const startScore = (offset: number) => {
    stopScore(0.3);
    const s = createScore('video');
    if (!s) return;
    s.start(offset);
    score.current = s;
  };

  const play = () => {
    const v = video.current;
    if (!v) return;
    haptic('tick');
    if (state === 'idle' || state === 'ended') {
      v.currentTime = 0;
      if (sound) startScore(0);
    } else if (sound && !score.current) startScore(v.currentTime);
    else score.current?.resume();
    v.play().then(
      () => setState('playing'),
      () => {
        stopScore(0.2);
        setState('idle');
      },
    );
  };

  const pause = () => {
    const v = video.current;
    if (!v) return;
    v.pause();
    score.current?.suspend();
    setState('paused');
  };

  const toggleSound = () => {
    haptic('tick');
    const next = !sound;
    setPrefs({ sounds: next }).catch(() => undefined);
    if (!next) stopScore(0.5);
    else if (state === 'playing' && video.current) startScore(video.current.currentTime);
  };

  useEffect(() => {
    const v = video.current;
    if (!v) return;
    let raf = 0;
    const tick = () => {
      const t = v.currentTime;
      const d = v.duration || 51.6;
      if (bar.current) bar.current.style.transform = `scaleX(${Math.min(1, t / d)})`;
      const c = CAPTIONS.find((x) => t >= x.from && t < x.to);
      setCaption(c ? c.text : null);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const onEnded = () => {
      stopScore(2.4);
      setState('ended');
    };
    const onWaiting = () => score.current?.suspend();
    const onPlaying = () => score.current?.resume();
    const onHide = () => {
      if (document.visibilityState === 'hidden' && !v.paused) {
        v.pause();
        score.current?.suspend();
        setState('paused');
      }
    };
    v.addEventListener('ended', onEnded);
    v.addEventListener('waiting', onWaiting);
    v.addEventListener('playing', onPlaying);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      cancelAnimationFrame(raf);
      v.removeEventListener('ended', onEnded);
      v.removeEventListener('waiting', onWaiting);
      v.removeEventListener('playing', onPlaying);
      document.removeEventListener('visibilitychange', onHide);
      v.pause();
      stopScore(0.4);
    };
  }, []);

  return (
    <div className="page absolute inset-0 flex flex-col bg-[#04060c] text-white">
      <div className="relative z-10 flex items-center justify-between px-4 pt-[calc(env(safe-area-inset-top)+10px)]">
        <IconButton label="Back" icon={IconBack} kind="sky" onClick={back} />
        <p className="text-[15px] font-semibold tracking-[-0.01em] text-white/85">The math behind your keys</p>
        <IconButton label={sound ? 'Turn sound off' : 'Turn sound on'} icon={sound ? IconVolume : IconVolumeOff} kind="sky" onClick={toggleSound} />
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-4 pb-[calc(env(safe-area-inset-bottom)+16px)] pt-3">
        <div className="relative aspect-[9/16] h-full max-h-full max-w-full overflow-hidden rounded-[26px] bg-black ring-1 ring-white/10">
          <video
            ref={video}
            src="/media/primes.mp4"
            poster="/media/primes-poster.jpg"
            playsInline
            muted
            preload="metadata"
            className="absolute inset-0 h-full w-full object-cover"
            onClick={() => (state === 'playing' ? pause() : play())}
          />
          <AnimatePresence>
            {caption && state === 'playing' && (
              <motion.div
                key="scrim"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.6 }}
                className="pointer-events-none absolute inset-x-0 bottom-0 h-[36%] bg-gradient-to-t from-black/75 via-black/35 to-transparent"
              />
            )}
          </AnimatePresence>
          <AnimatePresence>
            {caption && state === 'playing' && (
              <motion.p
                key={caption}
                initial={{ opacity: 0, y: 8, filter: 'blur(6px)' }}
                animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                exit={{ opacity: 0, y: -6, filter: 'blur(6px)' }}
                transition={{ duration: 0.6 }}
                className="pointer-events-none absolute inset-x-8 bottom-[76px] text-center text-[19px] font-semibold leading-[1.3] tracking-[-0.015em] text-white [text-shadow:0_2px_14px_rgb(0_0_0/0.7)]"
              >
                {caption}
              </motion.p>
            )}
          </AnimatePresence>
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px] bg-white/10">
            <div ref={bar} className="h-full origin-left scale-x-0 bg-white/80" />
          </div>
          <AnimatePresence>
            {state === 'idle' && (
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="absolute inset-0 flex flex-col items-center justify-end bg-gradient-to-t from-black/85 via-black/35 to-black/10 px-7 pb-10 text-center">
                <motion.h2 initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 }} className="text-[27px] font-semibold leading-[1.15] tracking-[-0.025em]">
                  Primes are random… right?
                </motion.h2>
                <p className="mt-2 max-w-[280px] text-[15px] leading-[1.5] text-white/65">{sound ? 'A short film about prime numbers, with music.' : 'A short film about prime numbers. Sound is off.'}</p>
                <motion.button type="button" onClick={play} whileTap={{ scale: 0.94 }} transition={spring.tap} className="mt-6 flex h-[56px] items-center gap-2.5 rounded-full bg-white pl-6 pr-7 text-[16.5px] font-semibold text-[#0a0e17]">
                  <IconPlay size={20} />
                  Play
                </motion.button>
              </motion.div>
            )}
            {state === 'paused' && (
              <motion.button
                type="button"
                aria-label="Play"
                initial={{ opacity: 0, scale: 0.8 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.8 }}
                transition={spring.ui}
                onClick={play}
                className="absolute left-1/2 top-1/2 flex h-[72px] w-[72px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-[#0a0e17]"
              >
                <IconPlay size={28} />
              </motion.button>
            )}
            {state === 'ended' && (
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.8 }} className="absolute inset-0 flex flex-col justify-end bg-gradient-to-t from-black/92 via-black/70 to-black/25 px-7 pb-9">
                <motion.h2 initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.3, duration: 0.6 }} className="text-[27px] font-semibold tracking-[-0.025em]">
                  Not so random.
                </motion.h2>
                <motion.p initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.5, duration: 0.6 }} className="mt-3 text-[15.5px] leading-[1.55] text-white/75">
                  Every dot is a prime. Up close they look scattered. From far away they line up into spirals and rays.
                </motion.p>
                <motion.p initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.7, duration: 0.6 }} className="mt-3 text-[15.5px] leading-[1.55] text-white/75">
                  Your keys come from the same kind of math. Bitcoin, Ethereum and TRON keys use a curve built on one huge prime,{' '}
                  <span className="whitespace-nowrap">
                    <Power base="2" exp="256" /> − <Power base="2" exp="32" /> − 977
                  </span>
                  . Solana uses{' '}
                  <span className="whitespace-nowrap">
                    <Power base="2" exp="255" /> − 19
                  </span>
                  .
                </motion.p>
                <motion.button type="button" onClick={play} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.9 }} whileTap={{ scale: 0.96 }} className="mt-6 flex h-[52px] items-center justify-center gap-2 rounded-full bg-white text-[16px] font-semibold text-[#0a0e17]">
                  <IconPlay size={18} />
                  Watch again
                </motion.button>
              </motion.div>
            )}
          </AnimatePresence>
          {state === 'playing' && (
            <button type="button" aria-label="Pause" onClick={pause} className="absolute bottom-4 right-4 flex h-10 w-10 items-center justify-center rounded-full bg-black/35 text-white/90 backdrop-blur-md">
              <IconPause size={18} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

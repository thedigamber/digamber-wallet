import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useWallet } from '../app/store';
import { IconCheck } from './icons';
import { cx } from './kit';
import { haptic } from './motion';

const CAPTION = { from: 0.4, to: 4.4, text: 'Primes are random… right?' };
const STALL_MS = 15000;
const DRIFT = 0.35;
const RING = 2 * Math.PI * 9.25;

export interface GenesisHandle {
  play(): void;
  cancel(): void;
}

interface Props {
  ref?: Ref<GenesisHandle>;
  imported: boolean;
  ready: boolean;
  onDone: () => void;
}

function stillMode(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

function ambientAudio(): void {
  const session = (navigator as unknown as { audioSession?: { type: string } }).audioSession;
  if (!session) return;
  try {
    session.type = 'ambient';
  } catch {
    return;
  }
}

export function Genesis({ ref, imported, ready, onDone }: Props) {
  const { config } = useWallet();
  const video = useRef<HTMLVideoElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const ring = useRef<SVGCircleElement>(null);
  const sounding = useRef(false);
  const leavingRef = useRef(false);
  const doneRef = useRef(onDone);
  const [on, setOn] = useState(false);
  const [still, setStill] = useState(false);
  const [rolling, setRolling] = useState(false);
  const [want, setWant] = useState(false);
  const [finished, setFinished] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [caption, setCaption] = useState(false);

  useEffect(() => {
    doneRef.current = onDone;
  }, [onDone]);

  useImperativeHandle(
    ref,
    () => ({
      play() {
        const s = stillMode();
        setStill(s);
        setOn(true);
        setWant(false);
        if (s) {
          setCaption(true);
          return;
        }
        const v = video.current;
        if (!v) {
          setWant(true);
          return;
        }
        ambientAudio();
        try {
          v.currentTime = 0;
        } catch {
          setWant(true);
          return;
        }
        v.play().catch(() => setWant(true));
        const a = audio.current;
        if (a && !a.error) {
          sounding.current = true;
          try {
            a.currentTime = 0;
          } catch {
            sounding.current = false;
          }
          a.play().catch((e: unknown) => {
            if (!(e instanceof DOMException && e.name === 'AbortError')) sounding.current = false;
          });
        }
      },
      cancel() {
        sounding.current = false;
        audio.current?.pause();
        video.current?.pause();
        setOn(false);
        setRolling(false);
        setCaption(false);
      },
    }),
    [],
  );

  useEffect(() => {
    const v = video.current;
    if (!v) return;
    const onPlaying = () => {
      setRolling(true);
      const a = audio.current;
      if (!a || !sounding.current || leavingRef.current || a.ended) return;
      if (Math.abs(a.currentTime - v.currentTime) > DRIFT) {
        try {
          a.currentTime = v.currentTime;
        } catch {
          return;
        }
      }
      if (a.paused) a.play().catch(() => undefined);
    };
    const onPause = () => {
      if (!v.ended) audio.current?.pause();
    };
    const onEnded = () => setWant(true);
    const onError = () => setWant(true);
    v.addEventListener('playing', onPlaying);
    v.addEventListener('waiting', onPause);
    v.addEventListener('pause', onPause);
    v.addEventListener('ended', onEnded);
    v.addEventListener('error', onError);
    return () => {
      v.removeEventListener('playing', onPlaying);
      v.removeEventListener('waiting', onPause);
      v.removeEventListener('pause', onPause);
      v.removeEventListener('ended', onEnded);
      v.removeEventListener('error', onError);
      v.pause();
      audio.current?.pause();
    };
  }, []);

  useEffect(() => {
    if (!on || still) return;
    const v = video.current;
    if (!v) return;
    let raf = 0;
    let last = -1;
    let movedAt = performance.now();
    const tick = () => {
      const t = v.currentTime;
      const d = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 51.5;
      if (ring.current && !leavingRef.current) ring.current.style.strokeDashoffset = String(RING * (1 - Math.min(1, t / d)));
      setCaption(!leavingRef.current && t >= CAPTION.from && t < CAPTION.to);
      const a = audio.current;
      if (a && sounding.current && !leavingRef.current && !a.paused && !a.ended && Math.abs(a.currentTime - t) > DRIFT) {
        try {
          a.currentTime = t;
        } catch {
          sounding.current = false;
        }
      }
      const now = performance.now();
      if (t !== last || v.paused) {
        last = t;
        movedAt = now;
      } else if (now - movedAt > STALL_MS) setWant(true);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const onVisibility = () => {
      if (leavingRef.current) return;
      if (document.visibilityState === 'hidden') v.pause();
      else if (!v.ended) v.play().catch(() => undefined);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [on, still]);

  useEffect(() => {
    if (!on || !still || !ready) return;
    const t = window.setTimeout(() => setWant(true), 2600);
    return () => window.clearTimeout(t);
  }, [on, still, ready]);

  useEffect(() => {
    if (!on || !want || !ready || leavingRef.current) return;
    leavingRef.current = true;
    setFinished(true);
    setCaption(false);
    if (ring.current) ring.current.style.strokeDashoffset = '0';
    haptic('success');
    const a = audio.current;
    const from = a ? a.volume : 1;
    let fade = 0;
    const out = window.setTimeout(() => {
      setLeaving(true);
      const began = performance.now();
      const step = () => {
        if (!a) return;
        const k = Math.min(1, (performance.now() - began) / 900);
        a.volume = Math.max(0, from * (1 - k));
        if (k < 1) fade = requestAnimationFrame(step);
      };
      if (a && !a.paused) fade = requestAnimationFrame(step);
    }, still ? 1100 : 1400);
    window.setTimeout(() => {
      window.clearTimeout(out);
      cancelAnimationFrame(fade);
      audio.current?.pause();
      video.current?.pause();
      doneRef.current();
    }, still ? 1600 : 2400);
  }, [on, want, ready, still]);

  const label = finished ? (imported ? 'Your wallet is restored' : 'Your wallet is ready') : imported ? 'Restoring your wallet' : 'Creating your wallet';

  return (
    <motion.div
      className={cx('absolute inset-0 z-[70] overflow-hidden bg-black text-white', !on && 'pointer-events-none invisible')}
      initial={false}
      animate={{ opacity: on ? 1 : 0 }}
      transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
      aria-hidden={!on}
    >
      {still && (
        <motion.img
          src="/media/primes-poster.jpg"
          alt=""
          className="absolute inset-0 h-full w-full object-cover"
          initial={false}
          animate={{ opacity: on && !leaving ? 1 : 0 }}
          transition={{ duration: 0.6 }}
        />
      )}
      {config?.filmSong && <audio ref={audio} src="/media/intro-music" preload="auto" className="hidden" />}
      <motion.video
        ref={video}
        src="/media/primes.mp4"
        muted
        playsInline
        preload="auto"
        disablePictureInPicture
        disableRemotePlayback
        className={cx('absolute inset-0 h-full w-full object-cover', still && 'hidden')}
        initial={false}
        animate={leaving ? { opacity: 0, scale: 1.16 } : rolling ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 1.06 }}
        transition={leaving ? { duration: 1, ease: [0.64, 0, 0.78, 0] } : { duration: 1.8, ease: [0.16, 1, 0.3, 1] }}
      />
      <motion.div
        className="pointer-events-none absolute inset-x-0 top-0 flex justify-center px-4 pt-[calc(env(safe-area-inset-top)+16px)]"
        initial={false}
        animate={on && !leaving ? { opacity: 1, y: 0 } : { opacity: 0, y: -8 }}
        transition={{ duration: 0.6, delay: on && !leaving ? 0.3 : 0, ease: [0.22, 1, 0.36, 1] }}
      >
        <div role="status" aria-live="polite" className="flex h-10 items-center gap-2.5 rounded-full bg-black/55 pl-2.5 pr-4 ring-1 ring-white/15 backdrop-blur-xl">
          <span className="relative grid size-[22px] place-items-center">
            <svg viewBox="0 0 24 24" className={cx('size-[22px]', !rolling && !finished && !still && 'spin')} aria-hidden="true">
              <circle cx="12" cy="12" r="9.25" fill="none" stroke="rgb(255 255 255 / 0.2)" strokeWidth="2.2" />
              <circle
                ref={ring}
                cx="12"
                cy="12"
                r="9.25"
                fill="none"
                stroke="white"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeDasharray={RING}
                strokeDashoffset={rolling || finished || still ? RING : RING * 0.72}
                transform="rotate(-90 12 12)"
                className="transition-[stroke-dashoffset] duration-200 ease-linear"
              />
            </svg>
            <AnimatePresence>
              {finished && (
                <motion.span
                  key="done"
                  className="absolute inset-0 grid place-items-center rounded-full bg-white text-black"
                  initial={{ scale: 0.4, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ type: 'spring', stiffness: 520, damping: 26 }}
                >
                  <IconCheck size={13} />
                </motion.span>
              )}
            </AnimatePresence>
          </span>
          <AnimatePresence mode="wait" initial={false}>
            <motion.span
              key={label}
              className="whitespace-nowrap text-[14px] font-medium tracking-[-0.01em] text-white/95"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
            >
              {label}
            </motion.span>
          </AnimatePresence>
        </div>
      </motion.div>
      <AnimatePresence>
        {caption && (
          <motion.div
            key="caption"
            className="pointer-events-none absolute inset-x-0 bottom-0"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.7 }}
          >
            <div className="h-[38vh] max-h-[340px] bg-gradient-to-t from-black/80 via-black/35 to-transparent" />
            <motion.p
              initial={{ y: 10, filter: 'blur(8px)' }}
              animate={{ y: 0, filter: 'blur(0px)' }}
              exit={{ y: -6, filter: 'blur(8px)' }}
              transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
              className="absolute inset-x-8 bottom-[calc(env(safe-area-inset-bottom)+64px)] text-balance text-center text-[21px] font-semibold leading-[1.3] tracking-[-0.02em] text-white [text-shadow:0_2px_16px_rgb(0_0_0/0.75)]"
            >
              {CAPTION.text}
            </motion.p>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

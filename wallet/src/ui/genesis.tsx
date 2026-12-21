import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useWallet } from '../app/store';
import { cx } from './kit';

const CAPTION = { from: 0.4, to: 4.4, text: 'Primes are random… right?' };
const STALL_MS = 15000;
const DRIFT = 0.35;

export interface GenesisHandle {
  play(): void;
  cancel(): void;
}

interface Props {
  ref?: Ref<GenesisHandle>;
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

export function Genesis({ ref, ready, onDone }: Props) {
  const { config } = useWallet();
  const video = useRef<HTMLVideoElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const sounding = useRef(false);
  const leavingRef = useRef(false);
  const doneRef = useRef(onDone);
  const [on, setOn] = useState(false);
  const [still, setStill] = useState(false);
  const [rolling, setRolling] = useState(false);
  const [want, setWant] = useState(false);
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
    setLeaving(true);
    setCaption(false);
    const a = audio.current;
    const from = a ? a.volume : 1;
    const began = performance.now();
    let fade = 0;
    const step = () => {
      if (!a) return;
      const k = Math.min(1, (performance.now() - began) / 900);
      a.volume = Math.max(0, from * (1 - k));
      if (k < 1) fade = requestAnimationFrame(step);
    };
    if (a && !a.paused) fade = requestAnimationFrame(step);
    window.setTimeout(() => {
      cancelAnimationFrame(fade);
      audio.current?.pause();
      video.current?.pause();
      doneRef.current();
    }, still ? 500 : 1000);
  }, [on, want, ready, still]);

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

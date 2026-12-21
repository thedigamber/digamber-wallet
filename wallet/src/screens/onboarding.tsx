import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, animate, motion, useMotionValue, useMotionValueEvent } from 'motion/react';
import { newPhrase, normalizePhrase, phraseProblem, quizFor, suggest } from '../core/phrase';
import { NETWORKS, coinIcon } from '../chain/networks';
import { useNav } from '../app/nav';
import { useWallet } from '../app/store';
import { HexMark, ModeSwitch, VAULT_FALLBACK } from '../ui/brand';
import { IconCheck, IconEye, IconEyeOff, IconPaste } from '../ui/icons';
import { Button, Check, Field, Notice, Page, cx } from '../ui/kit';
import { haptic, spring } from '../ui/motion';
import { PhraseGrid, StrengthBar } from '../ui/phrase';
import { SkyLayers } from '../ui/sky';
import { skyAt } from '../ui/skymodel';
import { readClipboard } from '../app/clipboard';
import { GalaxyBirth } from '../ui/galaxy';
import { createScore, type Score } from '../ui/score';

interface Draft {
  phrase: string;
  setPhrase: (p: string) => void;
}

const DraftCtx = createContext<Draft>({ phrase: '', setPhrase: () => undefined });

export function DraftProvider({ children }: { children: React.ReactNode }) {
  const [phrase, setPhrase] = useState('');
  const value = useMemo(() => ({ phrase, setPhrase }), [phrase]);
  return <DraftCtx.Provider value={value}>{children}</DraftCtx.Provider>;
}

let introPlayed = false;

const MARQUEE = ['btc', '1', 'sol', 'tron', '56', 'ltc', 'doge', '137', '43114', '5000', '42220', '146', '25', '999', '80094', '1329'];

function Marquee() {
  const icons = MARQUEE.map((id) => NETWORKS.find((n) => n.id === id)).filter(Boolean);
  const row = [...icons, ...icons];
  return (
    <div className="relative h-14 overflow-hidden [mask-image:linear-gradient(90deg,transparent,black_18%,black_82%,transparent)]">
      <motion.div className="absolute left-0 top-0 flex gap-3" animate={{ x: ['0%', '-50%'] }} transition={{ duration: 28, ease: 'linear', repeat: Infinity }}>
        {row.map((n, i) => (
          <img key={i} src={coinIcon(n!)} alt="" width={48} height={48} draggable={false} className="h-12 w-12 shrink-0 rounded-full shadow-[0_6px_18px_-6px_rgb(0_0_0/0.45)] ring-1 ring-white/25" />
        ))}
      </motion.div>
    </div>
  );
}

export function Intro() {
  const { push } = useNav();
  const { setPhrase } = useContext(DraftCtx);
  const { config } = useWallet();
  const first = !introPlayed;
  const hour = useMotionValue(first ? 4.4 : 7.1);
  const [h, setH] = useState(hour.get());
  useMotionValueEvent(hour, 'change', (v) => setH(v));
  useEffect(() => {
    introPlayed = true;
    if (!first) return;
    const c = animate(hour, 7.1, { duration: 3.4, ease: [0.45, 0, 0.2, 1], delay: 0.15 });
    return () => c.stop();
  }, []);
  const state = useMemo(() => skyAt(h), [h]);
  const d = first ? 1 : 0;
  return (
    <div className="page overflow-hidden text-white">
      <SkyLayers state={state} />
      <div className="relative z-10 flex h-full flex-col pt-safe">
        <header className="flex h-14 items-center justify-center">
          <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 1.6 * d, duration: 0.5 }}>
            <ModeSwitch vaultUrl={config?.vaultUrl || VAULT_FALLBACK} />
          </motion.div>
        </header>
        <div className="flex flex-1 flex-col justify-center px-7">
          <motion.div initial={{ opacity: 0, scale: 0.6, y: 24 }} animate={{ opacity: 1, scale: 1, y: 0 }} transition={{ ...spring.soft, delay: 0.5 * d }} className="relative w-fit">
            <span className="absolute inset-[-28px] rounded-full bg-[radial-gradient(closest-side,rgb(255_214_150/0.55),transparent)]" aria-hidden="true" />
            <HexMark size={58} className="relative drop-shadow-[0_8px_24px_rgb(0_0_0/0.25)]" />
          </motion.div>
          <h1 className="mt-7 text-[46px] font-semibold leading-[1.02] tracking-[-0.045em] [text-shadow:0_2px_30px_rgb(0_0_0/0.18)]">
            {['Every coin,', 'one wallet.'].map((line, i) => (
              <span key={line} className="block overflow-hidden pb-1">
                <motion.span className="block" initial={{ y: '105%' }} animate={{ y: 0 }} transition={{ ...spring.soft, delay: (0.9 + i * 0.12) * d }}>
                  {line}
                </motion.span>
              </span>
            ))}
          </h1>
          <motion.p initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 1.35 * d, duration: 0.6 }} className="mt-4 max-w-[34ch] text-[16.5px] leading-[1.5] text-white/80">
            Bitcoin, Ethereum, Solana, TRON, BNB Chain and {NETWORKS.length - 5} more networks. Your keys never leave this device.
          </motion.p>
        </div>
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1.7 * d, duration: 0.8 }} className="pb-6">
          <Marquee />
        </motion.div>
        <motion.div initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring.soft, delay: 1.9 * d }} className="space-y-2.5 px-5 pb-[calc(env(safe-area-inset-bottom)+20px)]">
          <motion.button
            type="button"
            whileTap={{ scale: 0.97 }}
            onClick={() => {
              haptic('tick');
              setPhrase(newPhrase());
              push({ name: 'newPhrase' });
            }}
            className="flex h-[56px] w-full items-center justify-center rounded-full bg-white text-[16.5px] font-semibold text-[#0a0e17] shadow-[0_12px_32px_-12px_rgb(0_0_0/0.5)]"
          >
            Create a new wallet
          </motion.button>
          <motion.button type="button" whileTap={{ scale: 0.97 }} onClick={() => push({ name: 'import' })} className="flex h-[56px] w-full items-center justify-center rounded-full bg-[#0a0e17]/30 text-[16.5px] font-semibold text-white ring-1 ring-white/20 backdrop-blur-xl">
            I already have a wallet
          </motion.button>
        </motion.div>
      </div>
    </div>
  );
}

function Steps({ at, of }: { at: number; of: number }) {
  return (
    <div className="flex gap-1.5 px-5 pb-5 pt-1" aria-label={`Step ${at} of ${of}`}>
      {Array.from({ length: of }, (_, i) => (
        <span key={i} className="relative h-1 flex-1 overflow-hidden rounded-full bg-sunken">
          <motion.span className="absolute inset-0 origin-left rounded-full bg-cta" initial={{ scaleX: i < at - 1 ? 1 : 0 }} animate={{ scaleX: i < at ? 1 : 0 }} transition={{ ...spring.soft, delay: 0.15 }} />
        </span>
      ))}
    </div>
  );
}

export function NewPhrase() {
  const { back, push } = useNav();
  const { phrase } = useContext(DraftCtx);
  const [shown, setShown] = useState(false);
  const [veiled, setVeiled] = useState(true);
  const [done, setDone] = useState(false);
  return (
    <Page
      title="Recovery phrase"
      onBack={back}
      large
      footer={
        <Button disabled={!done} onClick={() => push({ name: 'checkPhrase' })}>
          Continue
        </Button>
      }
    >
      <Steps at={1} of={3} />
      <div className="px-5">
        <p className="text-[15.5px] leading-[1.55] text-ink-2">Write these words on paper, in order. Anyone with them can take your coins. Never share them or type them anywhere else.</p>
        <div className="mt-5">
          <PhraseGrid
            phrase={phrase}
            veiled={veiled}
            onReveal={() => {
              setVeiled(false);
              setShown(true);
            }}
          />
        </div>
        {shown && (
          <div className="mt-2 flex justify-end">
            <button type="button" onClick={() => setVeiled((v) => !v)} className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[14px] font-medium text-ink-2 hover:bg-raised">
              {veiled ? <IconEye size={18} /> : <IconEyeOff size={18} />}
              {veiled ? 'Show words' : 'Hide words'}
            </button>
          </div>
        )}
        <div className="mt-5">
          <Check checked={done} onChange={setDone} disabled={!shown}>
            I wrote down all {phrase.split(' ').length} words on paper and kept them somewhere safe.
          </Check>
        </div>
      </div>
    </Page>
  );
}

export function CheckPhrase() {
  const { back, push } = useNav();
  const { phrase } = useContext(DraftCtx);
  const quiz = useMemo(() => quizFor(phrase, 3), [phrase]);
  const [picks, setPicks] = useState<Record<number, string>>({});
  const words = phrase.split(' ');
  const allRight = quiz.every((q) => picks[q.index] === words[q.index]);
  return (
    <Page
      title="Check your phrase"
      onBack={back}
      large
      footer={
        <Button disabled={!allRight} onClick={() => push({ name: 'setPassword', imported: false })}>
          Continue
        </Button>
      }
    >
      <Steps at={2} of={3} />
      <div className="px-5">
        <p className="text-[15.5px] leading-[1.55] text-ink-2">Pick the right word for each number, from your paper.</p>
        <div className="mt-6 space-y-7">
          {quiz.map((q) => {
            const pick = picks[q.index];
            const wrong = pick && pick !== words[q.index];
            return (
              <fieldset key={q.index}>
                <legend className="text-[15px] font-semibold">
                  Word <span className="tnum">{q.index + 1}</span>
                </legend>
                <div className="mt-3 grid grid-cols-3 gap-2">
                  {q.options.map((o) => {
                    const on = pick === o;
                    const right = on && o === words[q.index];
                    return (
                      <motion.button
                        key={o}
                        type="button"
                        aria-pressed={on}
                        whileTap={{ scale: 0.95 }}
                        animate={on && !right ? { x: [0, -7, 6, -4, 0] } : { x: 0 }}
                        transition={{ duration: 0.35 }}
                        onClick={() => {
                          haptic(o === words[q.index] ? 'tick' : 'error');
                          setPicks((p) => ({ ...p, [q.index]: o }));
                        }}
                        className={cx(
                          'inline-flex h-12 items-center justify-center gap-1.5 rounded-2xl text-[15.5px] font-semibold transition-colors',
                          right && 'bg-up/12 text-up ring-1 ring-up/50',
                          on && !right && 'bg-down/10 text-down ring-1 ring-down/50',
                          !on && 'bg-sheet text-ink ring-1 ring-line hover:ring-line-strong',
                        )}
                      >
                        {right && <IconCheck size={15} strokeWidth={2.6} />}
                        {o}
                      </motion.button>
                    );
                  })}
                </div>
                <AnimatePresence>
                  {wrong && (
                    <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="mt-2 text-[13.5px] text-down" role="alert">
                      That is not word {q.index + 1}. Check your paper and pick again.
                    </motion.p>
                  )}
                </AnimatePresence>
              </fieldset>
            );
          })}
        </div>
      </div>
    </Page>
  );
}

export function SetPassword({ imported }: { imported: boolean }) {
  const { back } = useNav();
  const { phrase, setPhrase } = useContext(DraftCtx);
  const { createWallet, prefs } = useWallet();
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [score, setScore] = useState<Score | null>(null);
  const release = useRef<() => void>(() => undefined);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const short = pw.length > 0 && pw.length < 8;
  const mismatch = touched && pw2.length > 0 && pw !== pw2;
  const ready = pw.length >= 8 && pw === pw2;
  const submit = async () => {
    setTouched(true);
    if (!ready || busy) return;
    const s = prefs.sounds !== false ? createScore('short') : null;
    setScore(s);
    setBusy(true);
    setError(null);
    const hold = new Promise<void>((resolve) => {
      release.current = resolve;
    });
    try {
      await new Promise((r) => window.setTimeout(r, 60));
      await createWallet(phrase, pw, imported, hold);
      setPhrase('');
    } catch {
      s?.stop(0.4);
      setScore(null);
      setError('Your wallet could not be saved on this device. Make sure the browser is not in private mode and try again.');
      setBusy(false);
    }
  };
  return (
    <>
      <Page
        title="Set a password"
        onBack={busy ? undefined : back}
        large
        footer={
          <Button loading={busy} disabled={!ready} onClick={submit}>
            {imported ? 'Restore wallet' : 'Create wallet'}
          </Button>
        }
      >
        <Steps at={imported ? 2 : 3} of={imported ? 2 : 3} />
        <form
          className="space-y-5 px-5"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <p className="text-[15.5px] leading-[1.55] text-ink-2">It unlocks the wallet on this device. If you forget it, restore the wallet with your recovery phrase.</p>
          <div>
            <Field label="Password" type="password" value={pw} onChange={setPw} autoComplete="new-password" autoFocus error={short ? 'Use at least 8 characters.' : null} />
            <StrengthBar password={pw} />
          </div>
          <Field label="Type it again" type="password" value={pw2} onChange={(v) => setPw2(v)} autoComplete="new-password" error={mismatch ? 'The two passwords are not the same.' : null} onEnter={submit} />
          {error && <Notice tone="bad">{error}</Notice>}
          <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
        </form>
      </Page>
      <AnimatePresence>{busy && <GalaxyBirth imported={imported} score={score} onDone={() => release.current()} />}</AnimatePresence>
    </>
  );
}

export function ImportPhrase() {
  const { back, push } = useNav();
  const { setPhrase } = useContext(DraftCtx);
  const [text, setText] = useState('');
  const [tried, setTried] = useState(false);
  const words = normalizePhrase(text).split(' ').filter(Boolean);
  const { problem, badWords } = phraseProblem(text);
  const last = text.endsWith(' ') ? '' : (text.trim().split(/\s+/).pop() ?? '');
  const hints = last.length >= 2 ? suggest(last, 4).filter((w) => w !== last) : [];
  const message =
    problem === 'word'
      ? `These words are not in the recovery word list: ${badWords.slice(0, 4).join(', ')}. Check the spelling.`
      : problem === 'count'
        ? `A recovery phrase has 12, 15, 18, 21 or 24 words. You typed ${words.length}.`
        : problem === 'checksum'
          ? 'These words are not a valid recovery phrase. Check the order and the spelling of each word.'
          : null;
  const go = () => {
    setTried(true);
    if (problem) return;
    setPhrase(normalizePhrase(text));
    push({ name: 'setPassword', imported: true });
  };
  return (
    <Page
      title="Restore a wallet"
      onBack={back}
      large
      footer={
        <Button disabled={words.length < 12} onClick={go}>
          Continue
        </Button>
      }
    >
      <Steps at={1} of={2} />
      <div className="px-5">
        <p className="text-[15.5px] leading-[1.55] text-ink-2">Enter your recovery phrase from Trust Wallet, MetaMask, Phantom or any other wallet. It stays on this device.</p>
        <div className="mt-5 flex items-center justify-between px-1">
          <label htmlFor="phrase" className="text-[14px] font-medium text-ink-2">
            Recovery phrase
          </label>
          <button
            type="button"
            onClick={async () => {
              const t = await readClipboard();
              if (t) setText(normalizePhrase(t));
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-[13.5px] font-semibold text-ink-2 hover:bg-raised"
          >
            <IconPaste size={16} />
            Paste
          </button>
        </div>
        <textarea
          id="phrase"
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={5}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={tried && Boolean(message)}
          className={cx('mt-2 w-full resize-none rounded-2xl bg-sheet p-4 text-[16.5px] leading-[1.6] text-ink outline-none ring-1 placeholder:text-ink-3', tried && message ? 'ring-down/70' : 'ring-line focus:ring-2 focus:ring-focus')}
          placeholder="word word word ..."
        />
        <div className="mt-2 flex min-h-9 flex-wrap gap-2">
          {hints.map((w) => (
            <motion.button
              key={w}
              type="button"
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              onClick={() => setText((t) => `${t.replace(/\S+$/, '')}${w} `)}
              className="inline-flex h-9 items-center rounded-full bg-raised px-3.5 text-[14.5px] font-semibold hover:bg-sunken"
            >
              {w}
            </motion.button>
          ))}
        </div>
        <div className="mt-1 flex justify-between px-1 text-[13.5px]">
          <span className={cx(tried && message ? 'text-down' : 'text-ink-3')} role={tried && message ? 'alert' : undefined}>
            {tried && message ? message : 'Words are checked on this device only.'}
          </span>
          <span className="tnum shrink-0 pl-3 text-ink-3">{words.length} words</span>
        </div>
      </div>
    </Page>
  );
}

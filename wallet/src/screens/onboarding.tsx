import React, { createContext, useContext, useMemo, useState } from 'react';
import { newPhrase, normalizePhrase, phraseProblem, quizFor } from '../core/phrase';
import { useNav } from '../app/nav';
import { useWallet } from '../app/store';
import { HexMark, ModeSwitch } from '../ui/brand';
import { IconCheck, IconEye, IconEyeOff } from '../ui/icons';
import { Btn, Check, Field, Notice, Screen, TopBar, cx } from '../ui/kit';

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

export const VAULT_FALLBACK = 'https://www.digamber.in/';

export function Intro() {
  const { push } = useNav();
  const { setPhrase } = useContext(DraftCtx);
  const { config } = useWallet();
  return (
    <Screen
      footer={
        <div className="space-y-2">
          <Btn
            onClick={() => {
              setPhrase(newPhrase());
              push({ name: 'newPhrase' });
            }}
          >
            Create a new wallet
          </Btn>
          <Btn kind="line" onClick={() => push({ name: 'import' })}>
            I already have a wallet
          </Btn>
        </div>
      }
    >
      <header className="flex h-14 items-center justify-center pt-safe">
        <ModeSwitch vaultUrl={config?.vaultUrl || VAULT_FALLBACK} />
      </header>
      <div className="px-5 pt-10">
        <HexMark size={44} />
        <h1 className="mt-5 text-[26px] font-semibold leading-tight tracking-[-0.01em]">Digamber Wallet</h1>
        <p className="mt-2 text-[15px] leading-[1.55] text-muted">A wallet that only you control. Hold USDT, BNB, ETH and other coins on seven networks.</p>
        <dl className="mt-8 divide-y divide-line border-y border-line">
          {[
            ['Your keys', 'Stay on this device. We cannot open the wallet or move its money.'],
            ['Backup', 'A 12-word recovery phrase restores the wallet on any phone.'],
            ['With your Vault', 'Move USDT between Vault and Wallet on BNB Chain without fees.'],
          ].map(([t, d]) => (
            <div key={t} className="py-3.5">
              <dt className="text-[14.5px] font-semibold">{t}</dt>
              <dd className="mt-0.5 text-[14px] leading-[1.5] text-muted">{d}</dd>
            </div>
          ))}
        </dl>
      </div>
    </Screen>
  );
}

export function PhraseGrid({ phrase, veiled, onReveal }: { phrase: string; veiled: boolean; onReveal?: () => void }) {
  const words = phrase.split(' ');
  return (
    <div className="relative">
      <ol className={cx('grid grid-cols-2 gap-2', veiled && 'veil')} aria-hidden={veiled || undefined}>
        {words.map((w, i) => (
          <li key={`${i}-${w}`} className="flex h-11 items-center gap-2 rounded-lg bg-surface-2 px-3">
            <span className="tnum w-5 text-[13px] text-subtle">{i + 1}</span>
            <span className="text-[15.5px] font-medium">{w}</span>
          </li>
        ))}
      </ol>
      {veiled && onReveal && (
        <div className="absolute inset-0 flex items-center justify-center">
          <button type="button" onClick={onReveal} className="inline-flex h-10 items-center gap-2 rounded-lg bg-surface-3 px-4 text-[14.5px] font-semibold text-fg shadow-lg">
            <IconEye size={18} />
            Show my 12 words
          </button>
        </div>
      )}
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
    <Screen
      footer={
        <Btn disabled={!done} onClick={() => push({ name: 'checkPhrase' })}>
          Continue
        </Btn>
      }
    >
      <TopBar title="Recovery phrase" step="Step 1 of 3" onBack={back} />
      <div className="px-5 pt-2 pb-4">
        <p className="text-[15px] leading-[1.55] text-muted">Write these words on paper, in order. Anyone with them can take your money. Never share them or type them anywhere else.</p>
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
            <button type="button" onClick={() => setVeiled((v) => !v)} className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-[14px] font-medium text-muted hover:bg-surface-2 hover:text-fg">
              {veiled ? <IconEye size={18} /> : <IconEyeOff size={18} />}
              {veiled ? 'Show words' : 'Hide words'}
            </button>
          </div>
        )}
        <div className="mt-4">
          <Check checked={done} onChange={setDone} disabled={!shown}>
            I wrote down all {phrase.split(' ').length} words on paper and kept them somewhere safe.
          </Check>
        </div>
      </div>
    </Screen>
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
    <Screen
      footer={
        <Btn disabled={!allRight} onClick={() => push({ name: 'setPassword', imported: false })}>
          Continue
        </Btn>
      }
    >
      <TopBar title="Check your phrase" step="Step 2 of 3" onBack={back} />
      <div className="px-5 pt-2 pb-4">
        <p className="text-[15px] leading-[1.55] text-muted">Pick the word for each number from your paper.</p>
        <div className="mt-6 space-y-6">
          {quiz.map((q) => {
            const pick = picks[q.index];
            const wrong = pick && pick !== words[q.index];
            return (
              <fieldset key={q.index}>
                <legend className="text-[14.5px] font-semibold">
                  Word <span className="tnum">{q.index + 1}</span>
                </legend>
                <div className="mt-2.5 grid grid-cols-3 gap-2">
                  {q.options.map((o) => {
                    const on = pick === o;
                    const right = on && o === words[q.index];
                    return (
                      <button
                        key={o}
                        type="button"
                        aria-pressed={on}
                        onClick={() => setPicks((p) => ({ ...p, [q.index]: o }))}
                        className={cx(
                          'inline-flex h-11 items-center justify-center gap-1.5 rounded-lg text-[15px] font-medium',
                          right && 'bg-ok/12 text-ok ring-1 ring-ok/50',
                          on && !right && 'bg-bad/10 text-bad ring-1 ring-bad/50',
                          !on && 'bg-surface-2 text-fg hover:bg-surface-3',
                        )}
                      >
                        {right && <IconCheck size={15} strokeWidth={2.6} />}
                        {o}
                      </button>
                    );
                  })}
                </div>
                {wrong && (
                  <p className="mt-2 text-[13.5px] text-bad" role="alert">
                    That is not word {q.index + 1}. Check your paper and pick again.
                  </p>
                )}
              </fieldset>
            );
          })}
        </div>
      </div>
    </Screen>
  );
}

export function strength(pw: string): { score: number; label: string } {
  let score = 0;
  if (pw.length >= 8) score += 1;
  if (pw.length >= 12) score += 1;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score += 1;
  if (/\d/.test(pw)) score += 1;
  if (/[^A-Za-z0-9]/.test(pw)) score += 1;
  const label = pw.length < 8 ? 'Too short' : score <= 2 ? 'Okay' : score <= 3 ? 'Good' : 'Strong';
  return { score: Math.min(score, 5), label };
}

export function StrengthBar({ password }: { password: string }) {
  const s = strength(password);
  if (!password) return null;
  return (
    <div className="mt-2 flex items-center gap-3 px-1" aria-live="polite">
      <div className="flex flex-1 gap-1" aria-hidden="true">
        {[1, 2, 3, 4].map((i) => (
          <span key={i} className={cx('h-1 flex-1 rounded-full', password.length >= 8 && s.score >= i ? (s.score >= 4 ? 'bg-ok' : 'bg-brass') : 'bg-surface-3')} />
        ))}
      </div>
      <span className="text-[13px] text-subtle">{s.label}</span>
    </div>
  );
}

export function SetPassword({ imported }: { imported: boolean }) {
  const { back } = useNav();
  const { phrase, setPhrase } = useContext(DraftCtx);
  const { createWallet } = useWallet();
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const short = pw.length > 0 && pw.length < 8;
  const mismatch = touched && pw2.length > 0 && pw !== pw2;
  const ready = pw.length >= 8 && pw === pw2;
  const submit = async () => {
    setTouched(true);
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      await createWallet(phrase, pw, imported);
      setPhrase('');
    } catch {
      setError('Your wallet could not be saved on this device. Make sure the browser is not in private mode and try again.');
      setBusy(false);
    }
  };
  return (
    <Screen
      footer={
        <Btn loading={busy} disabled={!ready} onClick={submit}>
          {busy ? 'Securing your wallet' : imported ? 'Restore wallet' : 'Create wallet'}
        </Btn>
      }
    >
      <TopBar title="Set a password" step={imported ? 'Step 2 of 2' : 'Step 3 of 3'} onBack={busy ? undefined : back} />
      <form
        className="space-y-5 px-5 pt-2 pb-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <p className="text-[15px] leading-[1.55] text-muted">It unlocks the wallet on this device. If you forget it, restore the wallet with your 12 words.</p>
        <div>
          <Field label="Password" type="password" value={pw} onChange={setPw} autoComplete="new-password" autoFocus error={short ? 'Use at least 8 characters.' : null} />
          <StrengthBar password={pw} />
        </div>
        <Field label="Type it again" type="password" value={pw2} onChange={(v) => setPw2(v)} autoComplete="new-password" error={mismatch ? 'The two passwords are not the same.' : null} onEnter={submit} />
        {error && <Notice tone="bad">{error}</Notice>}
        <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
      </form>
    </Screen>
  );
}

export function ImportPhrase() {
  const { back, push } = useNav();
  const { setPhrase } = useContext(DraftCtx);
  const [text, setText] = useState('');
  const [tried, setTried] = useState(false);
  const words = normalizePhrase(text).split(' ').filter(Boolean);
  const { problem, badWords } = phraseProblem(text);
  const message =
    problem === 'word'
      ? `These words are not in the recovery word list: ${badWords.slice(0, 4).join(', ')}. Check the spelling.`
      : problem === 'count'
        ? `A recovery phrase has 12 or 24 words. You typed ${words.length}.`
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
    <Screen
      footer={
        <Btn disabled={words.length < 12} onClick={go}>
          Continue
        </Btn>
      }
    >
      <TopBar title="Restore a wallet" step="Step 1 of 2" onBack={back} />
      <div className="px-5 pt-2 pb-4">
        <p className="text-[15px] leading-[1.55] text-muted">Enter your 12 or 24 word recovery phrase. It stays on this device.</p>
        <label htmlFor="phrase" className="mt-5 mb-1.5 block text-[14px] font-medium text-muted">
          Recovery phrase
        </label>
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
          className={cx('w-full resize-none rounded-xl bg-surface-2 p-3.5 text-[16px] leading-[1.6] text-fg outline-none ring-1 placeholder:text-subtle', tried && message ? 'ring-bad/70' : 'ring-transparent focus:ring-brass/60')}
          placeholder="word word word ..."
        />
        <div className="mt-1.5 flex justify-between px-1 text-[13.5px]">
          <span className={cx(tried && message ? 'text-bad' : 'text-subtle')} role={tried && message ? 'alert' : undefined}>
            {tried && message ? message : 'Words are checked on this device only.'}
          </span>
          <span className="tnum shrink-0 pl-3 text-subtle">{words.length} words</span>
        </div>
      </div>
    </Screen>
  );
}

import React, { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { Icon, IconBack, IconClose, IconInfo, IconWarn } from './icons';

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

export function Spinner({ size = 20, className = '' }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={cx('animate-spin', className)} aria-hidden="true">
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2.5" />
      <path d="M21 12a9 9 0 0 0-9-9" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

type BtnKind = 'brass' | 'line' | 'ghost' | 'danger';

export function Btn({
  children,
  kind = 'brass',
  className = '',
  onClick,
  disabled,
  loading,
  type = 'button',
  small,
}: {
  children: React.ReactNode;
  kind?: BtnKind;
  className?: string;
  onClick?: () => void;
  disabled?: boolean;
  loading?: boolean;
  type?: 'button' | 'submit';
  small?: boolean;
}) {
  const look =
    kind === 'brass'
      ? 'accent-fill disabled:bg-surface-3 disabled:text-subtle'
      : kind === 'line'
        ? 'bg-surface-2 text-fg hover:bg-surface-3'
        : kind === 'danger'
          ? 'bg-bad/10 text-bad hover:bg-bad/15'
          : 'text-brass hover:bg-surface-2';
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cx(
        'inline-flex w-full items-center justify-center gap-2 rounded-xl font-semibold transition-[opacity,background-color] disabled:cursor-not-allowed',
        kind === 'brass' ? '' : 'disabled:opacity-40',
        small ? 'h-10 text-[14.5px]' : 'h-12 text-[16px]',
        look,
        className,
      )}
    >
      {loading ? <Spinner size={18} /> : null}
      {children}
    </button>
  );
}

const HOLD_MS = 1100;

export function HoldBtn({ children, busyText, onDone, disabled, loading, className = '' }: { children: React.ReactNode; busyText: string; onDone: () => void; disabled?: boolean; loading?: boolean; className?: string }) {
  const [progress, setProgress] = useState(0);
  const [hint, setHint] = useState(false);
  const value = useRef(0);
  const frame = useRef(0);
  const retry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const holding = useRef(false);
  const fired = useRef(false);
  const lastInput = useRef(0);
  const latest = useRef({ onDone, loading: Boolean(loading) });
  const hintId = useId();
  const locked = Boolean(disabled || loading);

  useEffect(() => {
    latest.current = { onDone, loading: Boolean(loading) };
  });

  useEffect(() => {
    const f = frame;
    const r = retry;
    return () => {
      cancelAnimationFrame(f.current);
      clearTimeout(r.current);
    };
  }, []);

  const run = (dir: 1 | -1) => {
    cancelAnimationFrame(frame.current);
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(64, now - last);
      last = now;
      const next = dir === 1 ? Math.min(1, value.current + dt / HOLD_MS) : Math.max(0, value.current - dt / (HOLD_MS * 0.35));
      value.current = next;
      setProgress(next);
      if (dir === 1 && next >= 1) {
        holding.current = false;
        fire();
        return;
      }
      if (dir === -1 && next <= 0) return;
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  };

  const fire = () => {
    fired.current = true;
    latest.current.onDone();
    clearTimeout(retry.current);
    retry.current = setTimeout(function rearm() {
      if (latest.current.loading) {
        retry.current = setTimeout(rearm, 400);
        return;
      }
      fired.current = false;
      run(-1);
    }, 600);
  };

  const begin = () => {
    lastInput.current = Date.now();
    if (locked || fired.current || holding.current) return;
    holding.current = true;
    setHint(false);
    run(1);
  };

  const end = () => {
    lastInput.current = Date.now();
    if (!holding.current) return;
    holding.current = false;
    if (value.current < 1) {
      setHint(true);
      run(-1);
    }
  };

  const isHoldKey = (key: string) => key === ' ' || key === 'Enter';

  return (
    <div className={className}>
      <button
        type="button"
        disabled={locked}
        aria-busy={loading || undefined}
        aria-describedby={hint ? hintId : undefined}
        onPointerDown={(e) => {
          if (e.pointerType === 'mouse' && e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          begin();
        }}
        onPointerUp={end}
        onPointerCancel={end}
        onLostPointerCapture={end}
        onKeyDown={(e) => {
          if (!isHoldKey(e.key)) return;
          e.preventDefault();
          if (!e.repeat) begin();
        }}
        onKeyUp={(e) => {
          if (!isHoldKey(e.key)) return;
          e.preventDefault();
          end();
        }}
        onBlur={end}
        onContextMenu={(e) => e.preventDefault()}
        onClick={(e) => {
          if (e.detail !== 0 || Date.now() - lastInput.current < 800 || locked || fired.current || holding.current) return;
          value.current = 1;
          setProgress(1);
          fire();
        }}
        className="relative isolate inline-flex h-12 w-full touch-manipulation select-none items-center justify-center gap-2 overflow-hidden rounded-xl text-[16px] font-semibold transition-transform duration-150 [-webkit-touch-callout:none] active:scale-[0.985] accent-fill disabled:cursor-not-allowed disabled:bg-surface-3 disabled:text-subtle"
      >
        <span aria-hidden="true" className="absolute inset-y-0 left-0 -z-10 w-full origin-left bg-white/30" style={{ transform: `scaleX(${progress})` }} />
        {loading ? <Spinner size={18} /> : null}
        {loading ? busyText : children}
      </button>
      <p id={hintId} aria-live="polite" className={cx('mt-2 text-center text-[13.5px] text-subtle', hint && !loading ? '' : 'invisible')}>
        Keep holding until the bar fills.
      </p>
    </div>
  );
}

export function IconBtn({ label, icon: I, onClick, className = '' }: { label: string; icon: Icon; onClick?: () => void; className?: string }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} className={cx('inline-flex h-11 w-11 items-center justify-center rounded-full text-fg hover:bg-surface-2', className)}>
      <I size={22} />
    </button>
  );
}

export function TopBar({ title, step, onBack, right }: { title: string; step?: string; onBack?: () => void; right?: React.ReactNode }) {
  return (
    <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center bg-bg px-2 pt-safe">
      {onBack ? <IconBtn label="Back" icon={IconBack} onClick={onBack} /> : <span className="w-11" />}
      <div className="flex min-w-0 flex-1 flex-col items-center">
        <h1 className="truncate text-[16px] font-semibold leading-tight">{title}</h1>
        {step && <span className="text-[12px] leading-tight text-subtle">{step}</span>}
      </div>
      <span className="inline-flex w-11 justify-end">{right}</span>
    </header>
  );
}

export function Screen({ children, className = '', footer }: { children: React.ReactNode; className?: string; footer?: React.ReactNode }) {
  return (
    <div className="flex min-h-[100dvh] flex-col">
      <div className={cx('flex flex-1 flex-col', className)}>{children}</div>
      {footer && <div className="sticky bottom-0 z-10 border-t border-line bg-bg px-5 pb-safe-6 pt-3">{footer}</div>}
    </div>
  );
}

export function Notice({ tone = 'info', children, className = '' }: { tone?: 'info' | 'warn' | 'bad'; children: React.ReactNode; className?: string }) {
  const I = tone === 'info' ? IconInfo : IconWarn;
  return (
    <div
      className={cx(
        'flex gap-2.5 rounded-xl px-3.5 py-3 text-[14px] leading-[1.5]',
        tone === 'info' && 'bg-surface-2 text-muted',
        tone === 'warn' && 'bg-[#2a2213] text-[#ecd9ad]',
        tone === 'bad' && 'bg-bad/10 text-[#fecaca]',
        className,
      )}
      role={tone === 'info' ? undefined : 'alert'}
    >
      <I size={18} className={cx('mt-[2px] shrink-0', tone === 'info' ? 'text-subtle' : tone === 'warn' ? 'text-brass' : 'text-bad')} />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function Row({ label, children, className = '' }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cx('flex items-start justify-between gap-4 py-3', className)}>
      <span className="shrink-0 text-[14.5px] text-muted">{label}</span>
      <span className="min-w-0 text-right text-[14.5px] font-medium">{children}</span>
    </div>
  );
}

export function Field({
  label,
  value,
  onChange,
  type = 'text',
  placeholder,
  error,
  hint,
  autoFocus,
  inputMode,
  autoComplete = 'off',
  trailing,
  mono,
  name,
  onEnter,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: 'text' | 'password';
  placeholder?: string;
  error?: string | null;
  hint?: string;
  autoFocus?: boolean;
  inputMode?: React.HTMLAttributes<HTMLInputElement>['inputMode'];
  autoComplete?: string;
  trailing?: React.ReactNode;
  mono?: boolean;
  name?: string;
  onEnter?: () => void;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-[14px] font-medium text-muted">
        {label}
      </label>
      <div className={cx('flex h-12 items-center gap-2 rounded-xl bg-surface-2 px-3.5 ring-1 transition-shadow', error ? 'ring-bad/70' : 'ring-transparent focus-within:ring-brass/60')}>
        <input
          id={id}
          name={name}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && onEnter) {
              e.preventDefault();
              onEnter();
            }
          }}
          type={type}
          placeholder={placeholder}
          autoFocus={autoFocus}
          inputMode={inputMode}
          autoComplete={autoComplete}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || hint ? `${id}-note` : undefined}
          className={cx('h-full min-w-0 flex-1 bg-transparent text-[16px] text-fg outline-none placeholder:text-subtle', mono && 'font-mono text-[15px]')}
        />
        {trailing}
      </div>
      {(error || hint) && (
        <p id={`${id}-note`} className={cx('mt-1.5 px-1 text-[13.5px] leading-[1.45]', error ? 'text-bad' : 'text-subtle')}>
          {error || hint}
        </p>
      )}
    </div>
  );
}

export function Toggle({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  const [armed, setArmed] = useState(false);
  const [seen, setSeen] = useState({ on, flips: 0 });
  if (seen.on !== on) {
    setSeen({ on, flips: armed ? seen.flips + 1 : seen.flips });
    if (armed) setArmed(false);
  }
  const flips = seen.flips;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => {
        setArmed(true);
        onChange(!on);
      }}
      className={cx('relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors duration-200 disabled:opacity-40', on ? 'bg-brass' : 'bg-surface-3')}
    >
      <span className={cx('knob-slide absolute h-[22px] w-[22px]', on ? 'translate-x-[23px]' : 'translate-x-[3px]')}>
        <span key={flips} className={cx('block h-full w-full rounded-full bg-white shadow', flips > 0 && 'knob-squash')} />
      </span>
    </button>
  );
}

export function Check({ checked, onChange, children, disabled }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode; disabled?: boolean }) {
  return (
    <label className={cx('flex cursor-pointer items-start gap-3', disabled && 'pointer-events-none opacity-40')}>
      <input type="checkbox" className="peer sr-only" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className={cx('mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border peer-focus-visible:ring-2 peer-focus-visible:ring-brass', checked ? 'accent-fill border-transparent' : 'border-line-strong')}>
        {checked && (
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m5 12.5 4.5 4.5L19 7.5" />
          </svg>
        )}
      </span>
      <span className="text-[15px] leading-[1.45]">{children}</span>
    </label>
  );
}

export function Sheet({ open, onClose, title, children, busy }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; busy?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    const node = ref.current;
    const first = node?.querySelector<HTMLElement>('input, button:not([data-close]), [href]');
    (first || node)?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
      if (e.key === 'Tab' && node) {
        const items = [...node.querySelectorAll<HTMLElement>('button, [href], input, select, textarea')].filter((el) => !el.hasAttribute('disabled'));
        if (!items.length) return;
        const a = items[0];
        const z = items[items.length - 1];
        if (e.shiftKey && document.activeElement === a) {
          e.preventDefault();
          z.focus();
        } else if (!e.shiftKey && document.activeElement === z) {
          e.preventDefault();
          a.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
      before?.focus?.();
    };
  }, [open, onClose, busy]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6">
      <div className="sheet-fade absolute inset-0 bg-black/60" onClick={() => !busy && onClose()} aria-hidden="true" />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="sheet-rise relative max-h-[92dvh] w-full max-w-[480px] overflow-y-auto rounded-t-2xl bg-surface px-5 pb-safe-6 pt-2 outline-none sm:rounded-2xl sm:pt-4"
      >
        <span className="mx-auto block h-1 w-9 rounded-full bg-line-strong sm:hidden" aria-hidden="true" />
        <div className="mt-2 flex items-center">
          <span className="w-10" />
          <h2 id={titleId} className="flex-1 text-center text-[16px] font-semibold">
            {title}
          </h2>
          <button type="button" data-close onClick={() => !busy && onClose()} aria-label="Close" className="inline-flex h-10 w-10 items-center justify-center rounded-full text-muted hover:bg-surface-2">
            <IconClose size={20} />
          </button>
        </div>
        <div className="mt-3">{children}</div>
      </div>
    </div>
  );
}

interface ToastApi {
  show: (message: string) => void;
}

const ToastCtx = createContext<ToastApi>({ show: () => undefined });

export function useToast(): ToastApi {
  return useContext(ToastCtx);
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [msg, setMsg] = useState<{ text: string; n: number } | null>(null);
  const timer = useRef<number | null>(null);
  const show = useCallback((text: string) => {
    if (timer.current) window.clearTimeout(timer.current);
    setMsg((m) => ({ text, n: (m?.n || 0) + 1 }));
    timer.current = window.setTimeout(() => setMsg(null), 2600);
  }, []);
  return (
    <ToastCtx.Provider value={{ show }}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-24 z-[60] flex justify-center px-6">
        {msg && (
          <span key={msg.n} className="toast-in rounded-lg bg-surface-3 px-4 py-2.5 text-[14px] font-medium text-fg shadow-lg">
            {msg.text}
          </span>
        )}
      </div>
    </ToastCtx.Provider>
  );
}

export function CircleAction({ label, icon: I, onClick, primary, disabled }: { label: string; icon: Icon; onClick?: () => void; primary?: boolean; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className="group flex w-[72px] flex-col items-center gap-1.5 disabled:opacity-40">
      <span className={cx('inline-flex h-12 w-12 items-center justify-center rounded-full transition-colors', primary ? 'accent-fill' : 'bg-surface-2 text-fg group-hover:bg-surface-3')}>
        <I size={22} strokeWidth={1.9} />
      </span>
      <span className="text-[13px] font-medium text-muted group-hover:text-fg">{label}</span>
    </button>
  );
}

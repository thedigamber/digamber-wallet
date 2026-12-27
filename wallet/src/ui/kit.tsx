import React, { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useDragControls, useMotionValue, useTransform, animate } from 'motion/react';
import { IconBack, IconCheck, IconClose, IconCopy, IconInfo, IconWarn, type Icon } from './icons';
import { haptic, spring } from './motion';

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

export function appRoot(): HTMLElement {
  return document.getElementById('root') ?? document.body;
}

export function Spinner({ size = 20, className = '' }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={cx('spin', className)} aria-hidden="true">
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeOpacity="0.22" strokeWidth="2.4" />
      <path d="M21 12a9 9 0 0 0-9-9" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

type Kind = 'primary' | 'secondary' | 'ghost' | 'danger' | 'glass';
type Size = 'lg' | 'md' | 'sm';

const KIND: Record<Kind, string> = {
  primary: 'bg-cta text-cta-ink disabled:bg-off disabled:text-off-ink',
  secondary: 'bg-raised text-ink hover:bg-sunken disabled:opacity-45',
  ghost: 'text-ink hover:bg-raised disabled:opacity-45',
  danger: 'bg-down/10 text-down hover:bg-down/15 disabled:opacity-45',
  glass: 'glass-sky text-white disabled:opacity-50',
};

const SIZE: Record<Size, string> = {
  lg: 'h-[54px] px-6 text-[16.5px]',
  md: 'h-12 px-5 text-[15.5px]',
  sm: 'h-9 px-3.5 text-[14px]',
};

export function Button({
  children,
  kind = 'primary',
  size = 'lg',
  className = '',
  onClick,
  disabled,
  loading,
  type = 'button',
  full = true,
  icon: I,
  label,
}: {
  children: React.ReactNode;
  kind?: Kind;
  size?: Size;
  className?: string;
  onClick?: () => void;
  disabled?: boolean;
  loading?: boolean;
  type?: 'button' | 'submit';
  full?: boolean;
  icon?: Icon;
  label?: string;
}) {
  return (
    <motion.button
      type={type}
      onClick={onClick}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      whileTap={disabled || loading ? undefined : { scale: 0.97 }}
      transition={spring.tap}
      aria-label={label}
      className={cx(
        'relative inline-flex select-none items-center justify-center gap-2 rounded-full font-semibold tracking-[-0.005em] transition-[background-color,color,opacity] duration-200 disabled:cursor-not-allowed',
        full && 'w-full',
        SIZE[size],
        KIND[kind],
        className,
      )}
    >
      <AnimatePresence initial={false} mode="wait">
        {loading ? (
          <motion.span key="l" className="inline-flex items-center gap-2" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.16 }}>
            <Spinner size={18} />
          </motion.span>
        ) : (
          <motion.span key="c" className="inline-flex items-center gap-2" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.16 }}>
            {I ? <I size={size === 'sm' ? 17 : 20} strokeWidth={2} /> : null}
            {children}
          </motion.span>
        )}
      </AnimatePresence>
    </motion.button>
  );
}

const HOLD_MS = 1100;

export function HoldButton({ children, busyText, onDone, disabled, loading, className = '' }: { children: React.ReactNode; busyText: string; onDone: () => void; disabled?: boolean; loading?: boolean; className?: string }) {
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
    haptic('success');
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
    haptic('tick');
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
  const scale = 1 - Math.sin(Math.min(1, progress) * Math.PI) * 0.025;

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
        style={{ transform: `scale(${scale})` }}
        className="relative isolate inline-flex h-[56px] w-full touch-manipulation select-none items-center justify-center gap-2 overflow-hidden rounded-full bg-cta text-[16.5px] font-semibold text-cta-ink [-webkit-touch-callout:none] disabled:cursor-not-allowed disabled:bg-off disabled:text-off-ink"
      >
        <span aria-hidden="true" className="absolute inset-y-0 left-0 -z-10 w-full origin-left bg-[color-mix(in_srgb,var(--cta-ink)_22%,transparent)]" style={{ transform: `scaleX(${progress})` }} />
        <AnimatePresence initial={false} mode="wait">
          <motion.span key={loading ? 'b' : 'i'} className="inline-flex items-center gap-2" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.16 }}>
            {loading ? <Spinner size={18} /> : null}
            {loading ? busyText : children}
          </motion.span>
        </AnimatePresence>
      </button>
      <p id={hintId} aria-live="polite" className={cx('mt-2.5 text-center text-[13.5px] text-ink-3 transition-opacity', hint && !loading ? 'opacity-100' : 'opacity-0')}>
        Keep holding until the bar fills.
      </p>
    </div>
  );
}

export function IconButton({ label, icon: I, onClick, className = '', kind = 'plain', size = 44, disabled }: { label: string; icon: Icon; onClick?: () => void; className?: string; kind?: 'plain' | 'raised' | 'glass' | 'sky'; size?: number; disabled?: boolean }) {
  const look = kind === 'raised' ? 'bg-raised text-ink hover:bg-sunken' : kind === 'glass' ? 'glass text-ink' : kind === 'sky' ? 'glass-sky text-white' : 'text-ink hover:bg-raised';
  return (
    <motion.button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      disabled={disabled}
      whileTap={{ scale: 0.9 }}
      transition={spring.tap}
      style={{ width: size, height: size }}
      className={cx('inline-flex shrink-0 items-center justify-center rounded-full transition-colors disabled:opacity-40', look, className)}
    >
      <I size={Math.round(size * 0.5)} strokeWidth={1.9} />
    </motion.button>
  );
}

export function Page({
  title,
  onBack,
  right,
  children,
  footer,
  large = false,
  surface = 'canvas',
  className = '',
  scrollRef,
  onScroll,
  hideTitle,
  revealTitle,
}: {
  title: string;
  onBack?: () => void;
  right?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  large?: boolean;
  surface?: 'canvas' | 'sheet';
  className?: string;
  scrollRef?: React.RefObject<HTMLDivElement | null>;
  onScroll?: (top: number) => void;
  hideTitle?: boolean;
  revealTitle?: boolean;
}) {
  const own = useRef<HTMLDivElement>(null);
  const ref = scrollRef ?? own;
  const [scrolled, setScrolled] = useState(false);
  const showSmall = !hideTitle && (revealTitle ? scrolled : !large || scrolled);
  return (
    <div className={cx('page', surface === 'sheet' ? 'bg-sheet' : 'bg-canvas')}>
      <header className={cx('absolute inset-x-0 top-0 z-20 pt-safe transition-[background-color,box-shadow,backdrop-filter] duration-200', scrolled ? 'glass' : '')}>
        <div className="flex h-14 items-center gap-1 px-2">
          <div className="flex w-12 justify-start">{onBack ? <IconButton label="Back" icon={IconBack} onClick={onBack} /> : null}</div>
          <div className="min-w-0 flex-1 text-center">
            <motion.h1 initial={false} animate={{ opacity: showSmall ? 1 : 0, y: showSmall ? 0 : 6 }} transition={{ duration: 0.18 }} className="truncate text-[16.5px] font-semibold tracking-[-0.01em]">
              {title}
            </motion.h1>
          </div>
          <div className="flex min-w-12 justify-end">{right}</div>
        </div>
      </header>
      <div
        ref={ref}
        onScroll={(e) => {
          const top = e.currentTarget.scrollTop;
          const next = top > (large ? 40 : revealTitle ? 64 : 2);
          if (next !== scrolled) setScrolled(next);
          onScroll?.(top);
        }}
        className={cx('scroll', className)}
      >
        <div className="pt-safe">
          <div className="h-14" />
        </div>
        {large && !hideTitle && <h1 className="px-5 pb-3 pt-1 text-[32px] font-semibold leading-[1.1] tracking-[-0.025em]">{title}</h1>}
        {children}
        {footer ? <div className="h-28" /> : <div className="pb-safe h-10" />}
      </div>
      {footer && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10">
          <div className={cx('h-8 bg-linear-to-t to-transparent', surface === 'sheet' ? 'from-sheet' : 'from-canvas')} />
          <div className={cx('pointer-events-auto px-5 pb-[calc(env(safe-area-inset-bottom)+16px)] pt-1', surface === 'sheet' ? 'bg-sheet' : 'bg-canvas')}>{footer}</div>
        </div>
      )}
    </div>
  );
}

export function Notice({ tone = 'info', children, className = '' }: { tone?: 'info' | 'warn' | 'bad'; children: React.ReactNode; className?: string }) {
  const I = tone === 'info' ? IconInfo : IconWarn;
  return (
    <div
      className={cx(
        'flex gap-3 rounded-2xl px-4 py-3.5 text-[14.5px] leading-[1.5]',
        tone === 'info' && 'bg-raised text-ink-2',
        tone === 'warn' && 'bg-warn/10 text-ink',
        tone === 'bad' && 'bg-down/10 text-ink',
        className,
      )}
      role={tone === 'info' ? undefined : 'alert'}
    >
      <I size={19} className={cx('mt-[1px] shrink-0', tone === 'info' ? 'text-ink-3' : tone === 'warn' ? 'text-warn' : 'text-down')} />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function Detail({ label, children, className = '' }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cx('flex items-start justify-between gap-4 py-3.5', className)}>
      <span className="shrink-0 text-[15px] text-ink-2">{label}</span>
      <span className="min-w-0 text-right text-[15px] font-medium">{children}</span>
    </div>
  );
}

const LINK_LINES = '[&>a]:relative [&>a+*]:before:absolute [&>a+*]:before:left-4 [&>a+*]:before:right-0 [&>a+*]:before:top-0 [&>a+*]:before:h-px [&>a+*]:before:bg-line [&>*+a]:before:absolute [&>*+a]:before:left-4 [&>*+a]:before:right-0 [&>*+a]:before:top-0 [&>*+a]:before:h-px [&>*+a]:before:bg-line';

export function Group({ title, children, className = '', note }: { title?: string; children: React.ReactNode; className?: string; note?: React.ReactNode }) {
  return (
    <section className={cx('mx-4 mt-7', className)}>
      {title && <h2 className="px-2 pb-2 text-[13.5px] font-medium text-ink-3">{title}</h2>}
      <div className={cx('overflow-hidden rounded-[22px] bg-sheet', LINK_LINES)}>{children}</div>
      {note && <p className="px-2 pt-2 text-[13px] leading-[1.5] text-ink-3">{note}</p>}
    </section>
  );
}

export function Row({
  leading,
  title,
  sub,
  trailing,
  onClick,
  chevron,
  className = '',
  danger,
  disabled,
  label,
}: {
  leading?: React.ReactNode;
  title: React.ReactNode;
  sub?: React.ReactNode;
  trailing?: React.ReactNode;
  onClick?: () => void;
  chevron?: boolean;
  className?: string;
  danger?: boolean;
  disabled?: boolean;
  label?: string;
}) {
  const body = (
    <>
      {leading ? <span className="shrink-0">{leading}</span> : null}
      <span className="min-w-0 flex-1 text-left">
        <span className={cx('block truncate text-[16px] font-medium tracking-[-0.01em]', danger && 'text-down')}>{title}</span>
        {sub ? <span className="mt-0.5 block truncate text-[13.5px] text-ink-3">{sub}</span> : null}
      </span>
      {trailing ? <span className="shrink-0 text-right">{trailing}</span> : null}
      {chevron ? (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-ink-3" aria-hidden="true">
          <path d="m9.5 5 7 7-7 7" />
        </svg>
      ) : null}
    </>
  );
  const cls = cx('relative flex w-full items-center gap-3.5 px-4 py-3.5 [&+&]:before:absolute [&+&]:before:left-4 [&+&]:before:right-0 [&+&]:before:top-0 [&+&]:before:h-px [&+&]:before:bg-line', className);
  if (!onClick) return <div className={cls}>{body}</div>;
  return (
    <motion.button type="button" onClick={onClick} disabled={disabled} aria-label={label} whileTap={{ scale: 0.985 }} transition={spring.tap} className={cx(cls, 'transition-colors hover:bg-raised/60 active:bg-raised disabled:opacity-45')}>
      {body}
    </motion.button>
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
  shake,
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
  shake?: number;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-2 block px-1 text-[14px] font-medium text-ink-2">
        {label}
      </label>
      <motion.div
        key={shake ?? 0}
        initial={shake ? { x: 0 } : false}
        animate={shake ? { x: [0, -10, 9, -6, 4, -2, 0] } : undefined}
        transition={{ duration: 0.42 }}
        className={cx('flex h-[54px] items-center gap-2 rounded-2xl bg-sheet px-4 ring-1 transition-shadow', error ? 'ring-down/70' : 'ring-line focus-within:ring-2 focus-within:ring-focus')}
      >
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
          className={cx('h-full min-w-0 flex-1 bg-transparent text-[16.5px] text-ink outline-none placeholder:text-ink-3', mono && 'font-mono text-[15px]')}
        />
        {trailing}
      </motion.div>
      <AnimatePresence initial={false}>
        {(error || hint) && (
          <motion.p
            key={error ? 'e' : 'h'}
            id={`${id}-note`}
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className={cx('mt-2 px-1 text-[13.5px] leading-[1.45]', error ? 'text-down' : 'text-ink-3')}
          >
            {error || hint}
          </motion.p>
        )}
      </AnimatePresence>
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
      onClick={(e) => {
        e.stopPropagation();
        setArmed(true);
        haptic('tick');
        onChange(!on);
      }}
      className={cx('relative inline-flex h-[30px] w-[50px] shrink-0 items-center rounded-full align-middle transition-colors duration-200 disabled:opacity-40', on ? 'bg-up' : 'bg-line-strong')}
    >
      <span className={cx('knob-slide absolute h-[26px] w-[26px]', on ? 'translate-x-[22px]' : 'translate-x-[2px]')}>
        <span key={flips} className={cx('block h-full w-full rounded-full bg-white shadow-[0_2px_6px_rgb(0_0_0/0.2)]', flips > 0 && 'knob-squash')} />
      </span>
    </button>
  );
}

export function Check({ checked, onChange, children, disabled }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode; disabled?: boolean }) {
  return (
    <label className={cx('flex cursor-pointer items-start gap-3', disabled && 'pointer-events-none opacity-40')}>
      <input type="checkbox" className="peer sr-only" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <motion.span
        animate={{ scale: checked ? [1, 0.86, 1.06, 1] : 1 }}
        transition={{ duration: 0.32 }}
        className={cx('mt-0.5 inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[7px] border-[1.5px] transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-focus', checked ? 'border-transparent bg-cta text-cta-ink' : 'border-line-strong')}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <motion.path d="m5 12.5 4.5 4.5L19 7.5" initial={false} animate={{ pathLength: checked ? 1 : 0, opacity: checked ? 1 : 0 }} transition={{ duration: 0.24 }} />
        </svg>
      </motion.span>
      <span className="text-[15px] leading-[1.5]">{children}</span>
    </label>
  );
}

export function Segmented<T extends string>({ value, onChange, options, id, className = '', small }: { value: T; onChange: (v: T) => void; options: Array<{ value: T; label: string }>; id: string; className?: string; small?: boolean }) {
  return (
    <div role="tablist" className={cx('inline-flex rounded-full bg-sunken p-1', className)}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => {
              if (!active) haptic('tick');
              onChange(o.value);
            }}
            className={cx('relative flex-1 rounded-full font-semibold transition-colors', small ? 'h-8 px-3 text-[13.5px]' : 'h-9 px-4 text-[14.5px]', active ? 'text-ink' : 'text-ink-3 hover:text-ink-2')}
          >
            {active && <motion.span layoutId={`seg-${id}`} transition={spring.ui} className="absolute inset-0 rounded-full bg-pill shadow-[0_1px_2px_rgb(0_0_0/0.08),0_2px_8px_rgb(0_0_0/0.06)]" />}
            <span className="relative">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <span aria-hidden="true" className={cx('shimmer block rounded-lg', className)} />;
}

export function Tag({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <span className={cx('inline-flex h-[20px] items-center rounded-md bg-sunken px-1.5 text-[11.5px] font-semibold leading-none tracking-[0.01em] text-ink-2', className)}>{children}</span>;
}

interface SheetDepthApi {
  depth: number;
  push: () => void;
  pop: () => void;
}

const SheetDepth = createContext<SheetDepthApi>({ depth: 0, push: () => undefined, pop: () => undefined });

export function SheetDepthProvider({ children }: { children: React.ReactNode }) {
  const [depth, setDepth] = useState(0);
  const push = useCallback(() => setDepth((d) => d + 1), []);
  const pop = useCallback(() => setDepth((d) => Math.max(0, d - 1)), []);
  return <SheetDepth.Provider value={{ depth, push, pop }}>{children}</SheetDepth.Provider>;
}

export function useSheetDepth(): number {
  return useContext(SheetDepth).depth;
}

export function Sheet({ open, onClose, title, children, busy, hideTitle, flush }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; busy?: boolean; hideTitle?: boolean; flush?: boolean }) {
  return createPortal(<AnimatePresence>{open && <SheetBody key="sheet" onClose={onClose} title={title} busy={busy} hideTitle={hideTitle} flush={flush}>{children}</SheetBody>}</AnimatePresence>, appRoot());
}

function SheetBody({ onClose, title, children, busy, hideTitle, flush }: { onClose: () => void; title: string; children: React.ReactNode; busy?: boolean; hideTitle?: boolean; flush?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const controls = useDragControls();
  const pull = useMotionValue(0);
  const scrim = useTransform(pull, [0, 320], [1, 0.25]);
  const depth = useContext(SheetDepth);
  const latest = useRef({ onClose, busy });
  latest.current = { onClose, busy };

  useEffect(() => {
    depth.push();
    return () => depth.pop();
  }, []);

  useLayoutEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const node = ref.current;
    const first = node?.querySelector<HTMLElement>('[data-autofocus], input, textarea');
    (first || node)?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !latest.current.busy) latest.current.onClose();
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
    return () => {
      document.removeEventListener('keydown', onKey);
      before?.focus?.({ preventScroll: true });
    };
  }, []);

  const close = () => {
    if (!latest.current.busy) latest.current.onClose();
  };

  return (
    <div className="absolute inset-0 z-50 flex items-end">
      <motion.div aria-hidden="true" className="absolute inset-0 bg-scrim" style={{ opacity: scrim }} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.24 }} onClick={close} />
      <motion.div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        initial={{ y: '105%' }}
        animate={{ y: 0 }}
        exit={{ y: '105%' }}
        transition={spring.sheet}
        drag={busy ? false : 'y'}
        dragControls={controls}
        dragListener={false}
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0.04, bottom: 0.85 }}
        onDrag={(_, info) => pull.set(Math.max(0, info.offset.y))}
        onDragEnd={(_, info) => {
          if (info.offset.y > 110 || info.velocity.y > 650) {
            close();
          } else {
            animate(pull, 0, { duration: 0.2 });
          }
        }}
        className="relative flex max-h-[92%] w-full flex-col rounded-t-[30px] bg-sheet outline-none sheet-shadow"
      >
        <div onPointerDown={(e) => !busy && controls.start(e)} className="shrink-0 touch-none cursor-grab px-5 pb-1 pt-2.5 active:cursor-grabbing">
          <span className="mx-auto block h-[5px] w-10 rounded-full bg-line-strong" aria-hidden="true" />
          <div className={cx('mt-2.5 flex items-center', hideTitle && 'sr-only')}>
            <span className="w-10" />
            <h2 id={titleId} className="flex-1 text-center text-[17px] font-semibold tracking-[-0.01em]">
              {title}
            </h2>
            <button type="button" onClick={close} aria-label="Close" className="inline-flex h-10 w-10 items-center justify-center rounded-full text-ink-2 hover:bg-raised">
              <IconClose size={20} />
            </button>
          </div>
        </div>
        <div className={cx('scroll px-5 pt-2', flush ? 'scroll-pb-[152px]' : 'pb-[calc(env(safe-area-inset-bottom)+20px)]')}>{children}</div>
      </motion.div>
    </div>
  );
}

const FOOT = '[@media(min-height:520px)]:sticky bottom-0 before:pointer-events-none before:absolute before:inset-x-0 before:-top-6 before:h-6 before:bg-linear-to-t before:from-sheet before:to-transparent';

export function SheetFoot({ children, stay = true }: { children: React.ReactNode; stay?: boolean }) {
  return <div data-foot className={cx('relative -mx-5 mt-2 bg-sheet px-5 pb-[calc(env(safe-area-inset-bottom)+20px)] pt-3', stay && FOOT)}>{children}</div>;
}

type ToastTone = 'default' | 'success' | 'error';
interface ToastApi {
  show: (message: string, tone?: ToastTone) => void;
}

const ToastCtx = createContext<ToastApi>({ show: () => undefined });

export function useToast(): ToastApi {
  return useContext(ToastCtx);
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [msg, setMsg] = useState<{ text: string; n: number; tone: ToastTone } | null>(null);
  const timer = useRef<number | null>(null);
  const show = useCallback((text: string, tone: ToastTone = 'default') => {
    if (timer.current) window.clearTimeout(timer.current);
    if (tone === 'error') haptic('error');
    setMsg((m) => ({ text, n: (m?.n || 0) + 1, tone }));
    timer.current = window.setTimeout(() => setMsg(null), 2600 + Math.max(0, text.length - 44) * 55);
  }, []);
  return (
    <ToastCtx.Provider value={{ show }}>
      {children}
      {createPortal(
        <div aria-live="polite" className="pointer-events-none absolute inset-x-0 top-0 z-[70] flex justify-center px-6 pt-[calc(env(safe-area-inset-top)+10px)]">
          <AnimatePresence>
            {msg && (
              <motion.span
                key={msg.n}
                initial={{ opacity: 0, y: -28, scale: 0.92 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -18, scale: 0.96 }}
                transition={spring.bouncy}
                className="inline-flex max-w-full items-center gap-2 rounded-[22px] bg-[#0b0e15] px-4 py-2.5 text-[14.5px] font-medium leading-[1.4] text-white shadow-[0_12px_32px_-8px_rgb(0_0_0/0.5)]"
              >
                {msg.tone === 'success' && <IconCheck size={17} strokeWidth={2.6} className="shrink-0 text-[#3ddc97]" />}
                {msg.tone === 'error' && <IconWarn size={17} className="shrink-0 text-[#ff6b6f]" />}
                <span className="line-clamp-4 min-w-0">{msg.text}</span>
              </motion.span>
            )}
          </AnimatePresence>
        </div>,
        appRoot(),
      )}
    </ToastCtx.Provider>
  );
}

export function CopyButton({ onCopy, label = 'Copy', className = '', kind = 'raised' }: { onCopy: () => Promise<boolean> | boolean; label?: string; className?: string; kind?: 'raised' | 'plain' }) {
  const [done, setDone] = useState(false);
  const t = useRef<number | null>(null);
  useEffect(() => () => {
    if (t.current) window.clearTimeout(t.current);
  }, []);
  return (
    <motion.button
      type="button"
      aria-label={done ? 'Copied' : label}
      whileTap={{ scale: 0.9 }}
      transition={spring.tap}
      onClick={async () => {
        const ok = await onCopy();
        if (!ok) return;
        haptic('tick');
        setDone(true);
        if (t.current) window.clearTimeout(t.current);
        t.current = window.setTimeout(() => setDone(false), 1600);
      }}
      className={cx('inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full', kind === 'raised' ? 'bg-raised text-ink hover:bg-sunken' : 'text-ink-2 hover:bg-raised', className)}
    >
      <AnimatePresence initial={false} mode="wait">
        {done ? (
          <motion.span key="d" initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.4, opacity: 0 }} transition={spring.bouncy}>
            <IconCheck size={19} strokeWidth={2.4} className="text-up" />
          </motion.span>
        ) : (
          <motion.span key="c" initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.4, opacity: 0 }} transition={spring.bouncy}>
            <IconCopy size={18} />
          </motion.span>
        )}
      </AnimatePresence>
    </motion.button>
  );
}

export function Empty({ icon: I, title, children, action }: { icon: Icon; title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={spring.soft} className="flex flex-col items-center px-8 py-14 text-center">
      <span className="inline-flex h-14 w-14 items-center justify-center rounded-full bg-raised text-ink-2">
        <I size={26} />
      </span>
      <h3 className="mt-4 text-[17px] font-semibold">{title}</h3>
      {children && <p className="mt-1.5 max-w-[30ch] text-[14.5px] leading-[1.5] text-ink-3">{children}</p>}
      {action && <div className="mt-5">{action}</div>}
    </motion.div>
  );
}

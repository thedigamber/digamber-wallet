import { useEffect, useRef, useState, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { VAULT_COIN } from '../chain/assets';
import { formatAmount, parseAmount, toDecimal, trimDecimal } from '../chain/format';
import { SendError, checkPlan, planSend, sendPlan, type SendPlan } from '../chain/engine';
import { inWords } from '../chain/types';
import { itemFor } from '../app/activity';
import { ApiError, VaultInfo, api } from '../app/api';
import { useHoldings } from '../app/holdings';
import { isLinked, linkWallet } from '../app/link';
import { useNav } from '../app/nav';
import { useWallet } from '../app/store';
import { toB64 } from '../core/bytes';
import { AssetIcon } from '../ui/asset-icon';
import { VAULT_FALLBACK, VaultMark } from '../ui/brand';
import { CodeField, CodeGroup, aboutCode, sealPause, type SealState } from '../ui/code-seal';
import { IconChevron, IconFlip, IconSwap } from '../ui/icons';
import { Button, Detail, Field, HoldButton, Notice, Page, Sheet, SheetFoot, Spinner } from '../ui/kit';
import { haptic, spring } from '../ui/motion';
import { FeeText, Sent, useSettleRefresh } from './send';

function newKey(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return toB64(b).replace(/[^A-Za-z0-9]/g, '').slice(0, 20);
}

function Side({ label, name, amount, vault }: { label: string; name: string; amount: string | null; vault?: boolean }) {
  return (
    <motion.div layout transition={spring.ui} className="flex items-center gap-3.5 px-4 py-4">
      {vault ? (
        <span className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-raised">
          <VaultMark size={26} />
        </span>
      ) : (
        <AssetIcon asset={VAULT_COIN} size={44} />
      )}
      <div className="min-w-0 flex-1">
        <span className="block text-[13px] font-medium text-ink-3">{label}</span>
        <span className="block truncate text-[16px] font-semibold">{name}</span>
      </div>
      <span className="shrink-0 text-right text-[15.5px] font-semibold tnum">{amount === null ? <Spinner size={16} className="text-ink-3" /> : `${amount} USDT`}</span>
    </motion.div>
  );
}

function Shell({ children, onBack }: { children: ReactNode; onBack: () => void }) {
  return (
    <Page title="Vault and Wallet" onBack={onBack} large>
      <div className="px-5">{children}</div>
    </Page>
  );
}

export function Transfer({ initial }: { initial?: 'in' | 'out' }) {
  const { back, reset, push } = useNav();
  const { session, me, config, refreshMe } = useWallet();
  const { balanceOf, addActivity } = useHoldings();
  const settle = useSettleRefresh();
  const [dir, setDir] = useState<'in' | 'out'>(initial || 'in');
  const [vault, setVault] = useState<VaultInfo | null>(null);
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [linking, setLinking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [plan, setPlan] = useState<SendPlan | null>(null);
  const [emailCode, setEmailCode] = useState('');
  const [totp, setTotp] = useState('');
  const [codeSent, setCodeSent] = useState<string | null>(null);
  const [sendingCode, setSendingCode] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [spin, setSpin] = useState(0);
  const [done, setDone] = useState<{ amount: bigint; hash: string | null; title: string; to: string; note: string } | null>(null);
  const key = useRef(newKey());
  const address = session?.address || '';
  const linked = isLinked(me?.links, address);
  const walletBalance = balanceOf(VAULT_COIN);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') refreshMe();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [refreshMe]);

  const loadVault = async () => {
    setVaultError(null);
    try {
      setVault(await api.vault());
    } catch (e) {
      setVaultError(e instanceof ApiError ? e.message : 'Your Vault could not be loaded.');
    }
  };

  useEffect(() => {
    if (me?.signedIn && linked) loadVault();
  }, [me?.signedIn, linked]);

  if (done) {
    return (
      <div className="page bg-sheet pt-safe">
        <Sent asset={VAULT_COIN} amount={done.amount} to={done.to} hash={done.hash} title={done.title} note={done.note} onDone={() => reset({ name: 'tabs' })} />
      </div>
    );
  }

  if (!me) {
    return (
      <Shell onBack={back}>
        <div className="flex justify-center pt-16 text-ink-3">
          <Spinner size={24} />
        </div>
      </Shell>
    );
  }

  if (!me.signedIn) {
    return (
      <Shell onBack={back}>
        <div className="rounded-[24px] bg-sheet p-5">
          <VaultMark size={42} />
          <h2 className="mt-4 text-[21px] font-semibold tracking-[-0.015em]">Sign in to your Vault</h2>
          <p className="mt-1.5 text-[15px] leading-[1.55] text-ink-2">Move USDT between your Vault and this wallet on BNB Smart Chain without fees. Sign in, then come back here.</p>
          <a href={config?.signInUrl || config?.vaultUrl || VAULT_FALLBACK} className="mt-6 inline-flex h-[54px] w-full items-center justify-center rounded-full bg-cta text-[16.5px] font-semibold text-cta-ink">
            Sign in to Vault
          </a>
          <Button kind="ghost" className="mt-2" onClick={() => refreshMe()}>
            I have signed in
          </Button>
        </div>
      </Shell>
    );
  }

  if (!linked) {
    return (
      <Shell onBack={back}>
        <div className="rounded-[24px] bg-sheet p-5">
          <h2 className="text-[21px] font-semibold tracking-[-0.015em]">Connect this wallet</h2>
          <p className="mt-1.5 text-[15px] leading-[1.55] text-ink-2">
            Your Vault account {me.uid ? <span className="font-semibold text-ink tnum">{me.uid}</span> : null} needs to know this wallet before USDT can move between them. Connecting signs a message. It does not move any money.
          </p>
          {error && (
            <Notice tone="bad" className="mt-4">
              {error}
            </Notice>
          )}
          <Button
            className="mt-6"
            loading={linking}
            onClick={async () => {
              if (!session) return;
              setLinking(true);
              setError(null);
              try {
                await linkWallet(session.wallet);
                await refreshMe();
              } catch (e) {
                setError(inWords(e, 'Could not connect. Try again.'));
              } finally {
                setLinking(false);
              }
            }}
          >
            Connect wallet
          </Button>
        </div>
      </Shell>
    );
  }

  const vaultRaw = vault ? (parseAmount(vault.balance, VAULT_COIN.decimals) ?? 0n) : null;
  const source = dir === 'in' ? vaultRaw : walletBalance;
  const raw = parseAmount(amount, VAULT_COIN.decimals);
  const min = vault ? parseAmount(dir === 'in' ? vault.minMove : vault.minDeposit, VAULT_COIN.decimals) : null;
  const amountError =
    amount && raw === null
      ? 'Enter a number with up to 18 decimals.'
      : raw !== null && source !== null && raw > source
        ? `${dir === 'in' ? 'Your Vault has' : 'This wallet has'} ${formatAmount(source, 18, { stable: true })} USDT.`
        : raw !== null && raw > 0n && min !== null && raw < min
          ? `The smallest amount is ${dir === 'in' ? vault?.minMove : vault?.minDeposit} USDT.`
          : null;
  const ready = Boolean(vault && raw && raw > 0n && !amountError);
  const show = (v: bigint | null) => (v === null ? null : formatAmount(v, 18, { stable: true }));

  const review = async () => {
    if (!ready || !raw || !vault || !session) return;
    setError(null);
    if (dir === 'in') {
      setEmailCode('');
      setTotp('');
      setConfirmOpen(true);
      return;
    }
    setBusy(true);
    try {
      const p = await planSend({ asset: VAULT_COIN, from: address, to: vault.depositAddress, amount: raw, allowGasless: Boolean(config?.gasless) });
      checkPlan(p, walletBalance);
      setPlan(p);
      setConfirmOpen(true);
    } catch (e) {
      setError(e instanceof SendError ? e.message : 'This move could not be prepared. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  const sealState: SealState = accepted ? 'ok' : busy && dir === 'in' ? 'checking' : aboutCode(error) ? 'bad' : 'idle';
  const sendCode = async () => {
    setSendingCode(true);
    setError(null);
    try {
      const r = await api.vaultCode();
      setCodeSent(r.email || 'your email');
      setEmailCode('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'The code could not be sent. Try again.');
    } finally {
      setSendingCode(false);
    }
  };

  const moveIn = async () => {
    if (!raw || !vault) return;
    setBusy(true);
    setError(null);
    try {
      const { move } = await api.vaultMove({
        amount: trimDecimal(toDecimal(raw, 18), 18),
        address,
        emailCode: vault.needsEmailCode ? emailCode.trim() : undefined,
        totp: vault.needsTotp ? totp.trim() : undefined,
        key: key.current,
      });
      key.current = newKey();
      await addActivity(itemFor('fromVault', VAULT_COIN, raw, { id: `vault:${move.id}`, hash: move.hash, status: move.status, counterparty: null }));
      settle();
      if (vault.needsEmailCode || vault.needsTotp) {
        setAccepted(true);
        await sealPause();
        setAccepted(false);
      }
      setConfirmOpen(false);
      setDone({ amount: raw, hash: move.hash, title: 'Moving to your wallet', to: 'this wallet', note: 'It reaches this wallet in about a minute.' });
    } catch (e) {
      const text = e instanceof ApiError ? e.message : 'The move could not be started. Try again.';
      setError(text);
      if (aboutCode(text)) {
        if (/email/i.test(text)) setEmailCode('');
        else setTotp('');
      }
    } finally {
      setBusy(false);
    }
  };

  const moveOut = async () => {
    if (!plan || !session) return;
    setBusy(true);
    setError(null);
    try {
      const hash = await sendPlan(session, plan);
      await addActivity(itemFor('toVault', VAULT_COIN, plan.amount, { id: `56:${hash}`, hash, counterparty: plan.to, gasless: plan.fee.gasless, status: 'pending' }));
      settle();
      setConfirmOpen(false);
      setPlan(null);
      setDone({ amount: plan.amount, hash, title: 'Moving to your Vault', to: 'your Vault', note: 'Your Vault adds it to your balance after the network confirms it.' });
    } catch (e) {
      setError(e instanceof SendError ? e.message : 'The move could not be sent. Nothing left your wallet. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const codesReady = dir === 'out' || ((!vault?.needsEmailCode || /^\d{6}$/.test(emailCode.trim())) && (!vault?.needsTotp || /^\d{6}$/.test(totp.trim())));

  return (
    <Page
      title="Vault and Wallet"
      onBack={back}
      large
      footer={
        <Button loading={busy && !confirmOpen} disabled={!ready || Boolean(vault?.needs2faSetup && dir === 'in')} onClick={review}>
          Review
        </Button>
      }
    >
      <div className="space-y-5 px-5">
        {vaultError && (
          <Notice tone="bad">
            {vaultError}{' '}
            <button type="button" className="font-semibold underline" onClick={loadVault}>
              Try again
            </button>
          </Notice>
        )}
        <div className="relative rounded-[24px] bg-sheet">
          <Side label="From" name={dir === 'in' ? 'Vault' : 'This wallet'} amount={show(dir === 'in' ? vaultRaw : walletBalance)} vault={dir === 'in'} />
          <div className="relative mx-4 h-px bg-line">
            <motion.button
              type="button"
              aria-label="Switch direction"
              whileTap={{ scale: 0.9 }}
              animate={{ rotate: spin * 180 }}
              transition={spring.bouncy}
              onClick={() => {
                haptic('tick');
                setSpin((s) => s + 1);
                setDir((d) => (d === 'in' ? 'out' : 'in'));
                setAmount('');
                setError(null);
              }}
              className="absolute left-1/2 top-1/2 -ml-5 -mt-5 inline-flex h-10 w-10 items-center justify-center rounded-full bg-cta text-cta-ink shadow-[0_6px_16px_-6px_rgb(0_0_0/0.4)]"
            >
              <IconFlip size={18} />
            </motion.button>
          </div>
          <Side label="To" name={dir === 'in' ? 'This wallet' : 'Vault'} amount={show(dir === 'in' ? walletBalance : vaultRaw)} vault={dir === 'out'} />
        </div>
        <Field
          label="Amount"
          value={amount}
          onChange={(v) => {
            setAmount(v.replace(',', '.'));
            setError(null);
          }}
          placeholder="0.00"
          inputMode="decimal"
          error={amountError}
          trailing={
            <span className="flex shrink-0 items-center gap-2">
              <span className="text-[15px] font-medium text-ink-3">USDT</span>
              <button
                type="button"
                disabled={source === null}
                onClick={() => source !== null && setAmount(trimDecimal(toDecimal(source, 18), 18))}
                className="inline-flex h-8 items-center rounded-full bg-raised px-3 text-[13.5px] font-semibold text-ink hover:bg-sunken disabled:opacity-40"
              >
                Max
              </button>
            </span>
          }
        />
        <div className="divide-y divide-line rounded-[22px] bg-sheet px-4">
          <Detail label="Fee">
            <span className="text-up">Free</span>
          </Detail>
          <Detail label="Network">BNB Smart Chain</Detail>
        </div>
        {dir === 'out' && (
          <motion.button type="button" whileTap={{ scale: 0.985 }} onClick={() => push({ name: 'swap', toVault: true })} className="flex w-full items-center gap-3.5 rounded-[22px] bg-sheet px-4 py-4 text-left">
            <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-raised">
              <IconSwap size={20} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[16px] font-semibold tracking-[-0.01em]">Pay with any other coin</span>
              <span className="mt-0.5 block text-[14px] leading-[1.45] text-ink-3">USDT on TRON, BTC, ETH and more. It is swapped and arrives in your Vault as USDT.</span>
            </span>
            <IconChevron size={18} className="shrink-0 text-ink-3" />
          </motion.button>
        )}
        {dir === 'in' && vault?.needs2faSetup && (
          <Notice tone="warn">
            Turn on two-factor sign-in in your Vault security settings to move money out of your Vault.{' '}
            <a className="font-semibold underline" href={config?.vaultUrl || VAULT_FALLBACK}>
              Open Vault
            </a>
          </Notice>
        )}
        {error && !confirmOpen && <Notice tone="bad">{error}</Notice>}
      </div>

      <Sheet
        open={confirmOpen}
        onClose={() => {
          setConfirmOpen(false);
          setPlan(null);
          setError(null);
        }}
        title={dir === 'in' ? 'Move to your wallet' : 'Move to your Vault'}
        busy={busy}
        flush
      >
        <p className="pt-1 text-center text-[32px] font-semibold tracking-[-0.03em] tnum">
          {raw ? formatAmount(raw, 18, { stable: true }) : '0.00'} <span className="text-[20px] font-medium text-ink-3">USDT</span>
        </p>
        <div className="mt-4 divide-y divide-line rounded-2xl bg-raised px-4">
          <Detail label="From">{dir === 'in' ? 'Vault' : 'This wallet'}</Detail>
          <Detail label="To">{dir === 'in' ? 'This wallet' : 'Vault'}</Detail>
          <Detail label="Fee">
            <span className="text-up">Free</span>
          </Detail>
          {plan && (
            <Detail label="Network fee">
              <FeeText plan={plan} />
            </Detail>
          )}
        </div>
        {dir === 'in' && (vault?.needsEmailCode || vault?.needsTotp) && (
          <CodeGroup state={sealState} size={112} className="mt-4">
            {vault?.needsEmailCode && (
              <CodeField
                label="Email code"
                value={emailCode}
                onChange={setEmailCode}
                action={
                  <button type="button" onClick={sendCode} disabled={sendingCode} className="-my-2 py-2 text-[14px] font-semibold text-focus disabled:text-ink-3">
                    {sendingCode ? 'Sending' : codeSent ? 'Send a new code' : 'Send code to my email'}
                  </button>
                }
                note={codeSent ? `We sent a code to ${codeSent}.` : 'Tap Send code and type the 6 digits from the email.'}
              />
            )}
            {vault?.needsTotp && <CodeField label="Two-factor code" value={totp} onChange={setTotp} note="From your authenticator app." />}
          </CodeGroup>
        )}
        {error && (
          <Notice tone="bad" className="mt-4">
            {error}
          </Notice>
        )}
        <SheetFoot>
          <HoldButton loading={busy} disabled={!codesReady} busyText="Moving" onDone={dir === 'in' ? moveIn : moveOut}>
            Hold to move
          </HoldButton>
        </SheetFoot>
      </Sheet>
    </Page>
  );
}

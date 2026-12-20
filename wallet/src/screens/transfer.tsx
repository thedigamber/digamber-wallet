import { useEffect, useRef, useState } from 'react';
import { USDT_BSC } from '../chain/chains';
import { formatAmount, parseAmount, toDecimal, trimDecimal } from '../chain/format';
import { SendError, SendPlan, checkPlan, planSend, sendPlan } from '../chain/send';
import { itemFor } from '../app/activity';
import { ApiError, VaultInfo, api } from '../app/api';
import { useHoldings } from '../app/holdings';
import { isLinked, linkWallet } from '../app/link';
import { useNav } from '../app/nav';
import { useWallet } from '../app/store';
import { toB64 } from '../core/bytes';
import { HexMark } from '../ui/brand';
import { IconFlip } from '../ui/icons';
import { Btn, Field, HoldBtn, Notice, Row, Screen, Sheet, Spinner, TopBar } from '../ui/kit';
import { FeeText, Sent, useSettleRefresh } from './send';

function newKey(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return toB64(b).replace(/[^A-Za-z0-9]/g, '').slice(0, 20);
}

function Side({ label, name, amount, vault }: { label: string; name: string; amount: string | null; vault?: boolean }) {
  return (
    <div className="flex items-center gap-3 px-4 py-4">
      <HexMark size={32} tone={vault ? 'vault' : 'brass'} />
      <div className="min-w-0 flex-1">
        <span className="block text-[12.5px] font-medium text-subtle">{label}</span>
        <span className="block truncate text-[15.5px] font-semibold">{name}</span>
      </div>
      <span className="tnum shrink-0 text-right text-[15px] font-medium">{amount === null ? <Spinner size={16} className="text-subtle" /> : `${amount} USDT`}</span>
    </div>
  );
}

export function Transfer({ initial }: { initial?: 'in' | 'out' }) {
  const { back, reset } = useNav();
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
  const [done, setDone] = useState<{ amount: bigint; hash: string | null; title: string; to: string } | null>(null);
  const key = useRef(newKey());
  const address = session?.address || '';
  const linked = isLinked(me?.links, address);
  const walletBalance = balanceOf(USDT_BSC);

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

  if (done) return <Sent amount={done.amount} token={USDT_BSC} to={done.to} hash={done.hash} title={done.title} onDone={() => reset({ name: 'tabs' })} />;

  if (!me) {
    return (
      <Screen>
        <TopBar title="Vault and Wallet" onBack={back} />
        <div className="flex justify-center pt-16 text-subtle">
          <Spinner size={24} />
        </div>
      </Screen>
    );
  }

  if (!me.signedIn) {
    return (
      <Screen>
        <TopBar title="Vault and Wallet" onBack={back} />
        <div className="px-5 pt-6">
          <HexMark size={40} tone="vault" />
          <h2 className="mt-4 text-[20px] font-semibold">Sign in to your Vault</h2>
          <p className="mt-1.5 text-[15px] leading-[1.55] text-muted">Move USDT between your Digamber Vault and this wallet on BNB Chain without fees. Sign in on this browser, then come back here.</p>
          <a href={config?.signInUrl || config?.vaultUrl || 'https://www.digamber.in/'} className="accent-fill mt-6 inline-flex h-12 w-full items-center justify-center rounded-xl text-[16px] font-semibold">
            Sign in to Vault
          </a>
          <Btn kind="ghost" className="mt-2" onClick={() => refreshMe()}>
            I have signed in
          </Btn>
        </div>
      </Screen>
    );
  }

  if (!linked) {
    return (
      <Screen>
        <TopBar title="Vault and Wallet" onBack={back} />
        <div className="px-5 pt-6">
          <h2 className="text-[20px] font-semibold">Connect this wallet</h2>
          <p className="mt-1.5 text-[15px] leading-[1.55] text-muted">
            Your Vault account {me.uid ? <span className="tnum text-fg">{me.uid}</span> : null} needs to know this wallet before USDT can move between them. Connecting signs a message. It does not move any money.
          </p>
          {error && (
            <Notice tone="bad" className="mt-4">
              {error}
            </Notice>
          )}
          <Btn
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
                setError(e instanceof Error ? e.message : 'Could not connect. Try again.');
              } finally {
                setLinking(false);
              }
            }}
          >
            Connect wallet
          </Btn>
        </div>
      </Screen>
    );
  }

  const vaultRaw = vault ? parseAmount(vault.balance, USDT_BSC.decimals) ?? 0n : null;
  const source = dir === 'in' ? vaultRaw : walletBalance;
  const raw = parseAmount(amount, USDT_BSC.decimals);
  const min = vault ? parseAmount(dir === 'in' ? vault.minMove : vault.minDeposit, USDT_BSC.decimals) : null;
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
      const p = await planSend({ token: USDT_BSC, from: address, to: vault.depositAddress, amount: raw, allowGasless: Boolean(config?.gasless) });
      checkPlan(p, walletBalance);
      setPlan(p);
      setConfirmOpen(true);
    } catch (e) {
      setError(e instanceof SendError ? e.message : 'This move could not be prepared. Check your connection and try again.');
    } finally {
      setBusy(false);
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
      await addActivity(itemFor('fromVault', USDT_BSC, raw, { id: `vault:${move.id}`, hash: move.hash, status: move.status, counterparty: null }));
      settle();
      setConfirmOpen(false);
      setDone({ amount: raw, hash: move.hash, title: 'Moving to your wallet', to: 'this wallet' });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'The move could not be started. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const moveOut = async () => {
    if (!plan || !session) return;
    setBusy(true);
    setError(null);
    try {
      const hash = await sendPlan(session.wallet, plan);
      await addActivity(itemFor('toVault', USDT_BSC, plan.amount, { id: hash, hash, counterparty: plan.to, gasless: plan.fee.gasless, status: 'pending' }));
      settle();
      setConfirmOpen(false);
      setPlan(null);
      setDone({ amount: plan.amount, hash, title: 'Moving to your Vault', to: 'your Vault' });
    } catch (e) {
      setError(e instanceof SendError ? e.message : 'The move could not be sent. Nothing left your wallet. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const codesReady = dir === 'out' || ((!vault?.needsEmailCode || /^\d{6}$/.test(emailCode.trim())) && (!vault?.needsTotp || /^\d{6}$/.test(totp.trim())));

  return (
    <Screen
      footer={
        <Btn loading={busy && !confirmOpen} disabled={!ready || Boolean(vault?.needs2faSetup && dir === 'in')} onClick={review}>
          Review
        </Btn>
      }
    >
      <TopBar title="Vault and Wallet" onBack={back} />
      <div className="space-y-5 px-5 pt-2 pb-4">
        {vaultError && (
          <Notice tone="bad">
            {vaultError}{' '}
            <button type="button" className="font-semibold underline" onClick={loadVault}>
              Try again
            </button>
          </Notice>
        )}
        <div className="relative rounded-xl bg-surface">
          <Side label="From" name={dir === 'in' ? 'Vault' : 'Main wallet'} amount={show(dir === 'in' ? vaultRaw : walletBalance)} vault={dir === 'in'} />
          <div className="relative h-px bg-line">
            <button
              type="button"
              aria-label="Switch direction"
              onClick={() => {
                setDir((d) => (d === 'in' ? 'out' : 'in'));
                setAmount('');
                setError(null);
              }}
              className="absolute top-1/2 left-1/2 inline-flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-line bg-surface-2 text-fg hover:bg-surface-3"
            >
              <IconFlip size={18} />
            </button>
          </div>
          <Side label="To" name={dir === 'in' ? 'Main wallet' : 'Vault'} amount={show(dir === 'in' ? walletBalance : vaultRaw)} vault={dir === 'out'} />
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
              <span className="text-[15px] font-medium text-subtle">USDT</span>
              <button
                type="button"
                disabled={source === null}
                onClick={() => source !== null && setAmount(trimDecimal(toDecimal(source, 18), 18))}
                className="inline-flex h-8 items-center rounded-lg bg-surface-3 px-2.5 text-[13px] font-semibold text-brass hover:text-brass-hi disabled:opacity-40"
              >
                Max
              </button>
            </span>
          }
        />
        <div className="divide-y divide-line border-y border-line">
          <Row label="Fee">
            <span className="text-ok">Free</span>
          </Row>
          <Row label="Network">BNB Chain</Row>
        </div>
        {dir === 'in' && vault?.needs2faSetup && (
          <Notice tone="warn">
            Turn on two-factor sign-in in your Vault security settings to move money out of your Vault.{' '}
            <a className="font-semibold underline" href={config?.vaultUrl || 'https://www.digamber.in/'}>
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
      >
        <p className="tnum text-center text-[28px] font-semibold tracking-[-0.01em]">
          {raw ? formatAmount(raw, 18, { stable: true }) : '0.00'} <span className="text-[18px] font-medium text-muted">USDT</span>
        </p>
        <div className="mt-4 divide-y divide-line border-y border-line">
          <Row label="From">{dir === 'in' ? 'Vault' : 'Main wallet'}</Row>
          <Row label="To">{dir === 'in' ? 'Main wallet' : 'Vault'}</Row>
          <Row label="Fee">
            <span className="text-ok">Free</span>
          </Row>
          {plan && (
            <Row label="Network fee">
              <FeeText plan={plan} />
            </Row>
          )}
        </div>
        {dir === 'in' && vault?.needsEmailCode && (
          <div className="mt-5 space-y-2">
            <Field label="Email code" value={emailCode} onChange={(v) => setEmailCode(v.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" placeholder="6 digits" />
            <Btn
              kind="line"
              small
              loading={sendingCode}
              onClick={async () => {
                setSendingCode(true);
                setError(null);
                try {
                  const r = await api.vaultCode();
                  setCodeSent(r.email || 'your email');
                } catch (e) {
                  setError(e instanceof ApiError ? e.message : 'The code could not be sent. Try again.');
                } finally {
                  setSendingCode(false);
                }
              }}
            >
              {codeSent ? 'Send a new code' : 'Send code to my email'}
            </Btn>
            {codeSent && <p className="px-1 text-[13.5px] text-subtle">We sent a code to {codeSent}.</p>}
          </div>
        )}
        {dir === 'in' && vault?.needsTotp && (
          <div className="mt-4">
            <Field label="Two-factor code" value={totp} onChange={(v) => setTotp(v.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" placeholder="6 digits" />
          </div>
        )}
        {error && (
          <Notice tone="bad" className="mt-4">
            {error}
          </Notice>
        )}
        <HoldBtn className="mt-5" loading={busy} disabled={!codesReady} busyText="Moving" onDone={dir === 'in' ? moveIn : moveOut}>
          Hold to move
        </HoldBtn>
      </Sheet>
    </Screen>
  );
}


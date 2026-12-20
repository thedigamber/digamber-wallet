import React, { useState } from 'react';
import { CHAINS } from '../chain/chains';
import { shortAddress } from '../chain/format';
import { api } from '../app/api';
import { copyText } from '../app/clipboard';
import { useHoldings } from '../app/holdings';
import { isLinked, linkWallet } from '../app/link';
import { useNav } from '../app/nav';
import { AUTO_LOCK_CHOICES, useWallet } from '../app/store';
import { ChainIcon } from '../ui/coin';
import { IconChevron, IconCopy, IconExternal } from '../ui/icons';
import { Btn, Field, Notice, Screen, Sheet, Toggle, TopBar, cx, useToast } from '../ui/kit';
import { PlainHeader } from './home';
import { PhraseGrid, StrengthBar, VAULT_FALLBACK } from './onboarding';

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-6">
      <h2 className="px-5 text-[13.5px] font-semibold text-subtle">{title}</h2>
      <div className="mt-1.5 divide-y divide-line border-y border-line bg-surface">{children}</div>
    </section>
  );
}

function Item({ label, value, onClick, href, danger, children }: { label: string; value?: React.ReactNode; onClick?: () => void; href?: string; danger?: boolean; children?: React.ReactNode }) {
  const body = (
    <>
      <span className={cx('min-w-0 flex-1 truncate text-[15.5px]', danger ? 'font-semibold text-bad' : 'font-medium')}>{label}</span>
      {value !== undefined && <span className="shrink-0 text-[14.5px] text-muted">{value}</span>}
      {children}
      {(onClick || href) && !children && (href ? <IconExternal size={17} className="shrink-0 text-subtle" /> : <IconChevron size={18} className="shrink-0 text-subtle" />)}
    </>
  );
  const cls = 'flex min-h-[52px] w-full items-center gap-3 px-5 py-2 text-left';
  if (href)
    return (
      <a href={href} className={cx(cls, 'hover:bg-surface-2')}>
        {body}
      </a>
    );
  if (onClick)
    return (
      <button type="button" onClick={onClick} className={cx(cls, 'hover:bg-surface-2')}>
        {body}
      </button>
    );
  return <div className={cls}>{body}</div>;
}

const CURRENCY_NAMES: Record<string, string> = {
  USD: 'US dollar',
  INR: 'Indian rupee',
  EUR: 'Euro',
  GBP: 'British pound',
  AED: 'UAE dirham',
  SGD: 'Singapore dollar',
  JPY: 'Japanese yen',
  PKR: 'Pakistani rupee',
  BDT: 'Bangladeshi taka',
  NPR: 'Nepalese rupee',
};

export function SettingsTab() {
  const { push } = useNav();
  const { session, me, config, prefs, fingerprint, stored, setFingerprint, setPrefs, lock, removeWallet, refreshMe } = useWallet();
  const { prices } = useHoldings();
  const toast = useToast();
  const [lockSheet, setLockSheet] = useState(false);
  const [currencySheet, setCurrencySheet] = useState(false);
  const [removeSheet, setRemoveSheet] = useState(false);
  const [networksSheet, setNetworksSheet] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [fpBusy, setFpBusy] = useState(false);
  const [linkBusy, setLinkBusy] = useState(false);
  const address = session?.address || '';
  const linked = isLinked(me?.links, address);
  const currencies = ['USD', ...Object.keys(prices?.fiat || {}).filter((c) => c !== 'USD' && CURRENCY_NAMES[c])];
  const fpOn = Boolean(stored?.box.deviceKey) && fingerprint.saved;

  return (
    <div className="flex-1 pb-6">
      <PlainHeader title="Settings" />

      <Group title="Security">
        <Item label="Recovery phrase" onClick={() => push({ name: 'showPhrase' })} />
        <Item label="Change password" onClick={() => push({ name: 'password' })} />
        {fingerprint.available && (
          <Item label="Unlock with fingerprint">
            <Toggle
              label="Unlock with fingerprint"
              on={fpOn}
              disabled={fpBusy}
              onChange={async (on) => {
                setFpBusy(true);
                const ok = await setFingerprint(on);
                setFpBusy(false);
                if (!ok) toast.show('Fingerprint could not be set up on this phone.');
              }}
            />
          </Item>
        )}
        <Item label="Lock after" value={`${prefs.autoLockMin} min`} onClick={() => setLockSheet(true)} />
        <Item label="Lock now" onClick={lock} />
      </Group>

      <Group title="Vault">
        {me?.signedIn ? (
          <>
            <Item label="Account" value={me.uid ? <span className="tnum">{me.uid}</span> : me.name || 'Signed in'} />
            {linked ? (
              <Item
                label="Disconnect this wallet"
                onClick={async () => {
                  setLinkBusy(true);
                  try {
                    await api.unlink(address);
                    await refreshMe();
                    toast.show('Wallet disconnected from your Vault');
                  } catch {
                    toast.show('Could not disconnect. Try again.');
                  } finally {
                    setLinkBusy(false);
                  }
                }}
              >
                {linkBusy ? <span className="text-[14px] text-subtle">Working</span> : <IconChevron size={18} className="shrink-0 text-subtle" />}
              </Item>
            ) : (
              <Item
                label="Connect this wallet"
                onClick={async () => {
                  if (!session) return;
                  setLinkBusy(true);
                  try {
                    await linkWallet(session.wallet);
                    await refreshMe();
                    toast.show('Wallet connected to your Vault');
                  } catch (e) {
                    toast.show(e instanceof Error ? e.message : 'Could not connect. Try again.');
                  } finally {
                    setLinkBusy(false);
                  }
                }}
              >
                {linkBusy ? <span className="text-[14px] text-subtle">Working</span> : <IconChevron size={18} className="shrink-0 text-subtle" />}
              </Item>
            )}
          </>
        ) : (
          <Item label="Sign in to Vault" href={config?.signInUrl || config?.vaultUrl || VAULT_FALLBACK} />
        )}
        <Item label="Open Vault" href={config?.vaultUrl || VAULT_FALLBACK} />
      </Group>

      <Group title="Wallet">
        <Item label="Wallet address" onClick={async () => toast.show((await copyText(address)) ? 'Address copied' : 'Copy failed')}>
          <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[13.5px] text-muted">
            {shortAddress(address)}
            <IconCopy size={15} />
          </span>
        </Item>
        <Item label="Show values in" value={prefs.currency} onClick={() => setCurrencySheet(true)} />
        <Item label="Networks" value={String(CHAINS.length)} onClick={() => setNetworksSheet(true)} />
        <Item label="Remove wallet from this device" danger onClick={() => setRemoveSheet(true)} />
      </Group>

      {config?.version && <p className="mt-6 px-5 text-[13px] text-subtle">Digamber Wallet {config.version}</p>}

      <Sheet open={lockSheet} onClose={() => setLockSheet(false)} title="Lock after">
        <ul className="divide-y divide-line">
          {AUTO_LOCK_CHOICES.map((m) => (
            <li key={m}>
              <button
                type="button"
                aria-pressed={prefs.autoLockMin === m}
                onClick={async () => {
                  await setPrefs({ autoLockMin: m });
                  setLockSheet(false);
                }}
                className="flex h-12 w-full items-center justify-between text-left text-[15.5px]"
              >
                {m === 1 ? '1 minute' : `${m} minutes`} without use
                {prefs.autoLockMin === m && <span className="h-2 w-2 rounded-full bg-brass" aria-hidden="true" />}
              </button>
            </li>
          ))}
        </ul>
      </Sheet>

      <Sheet open={currencySheet} onClose={() => setCurrencySheet(false)} title="Show values in">
        <ul className="divide-y divide-line">
          {currencies.map((c) => (
            <li key={c}>
              <button
                type="button"
                aria-pressed={prefs.currency === c}
                onClick={async () => {
                  await setPrefs({ currency: c });
                  setCurrencySheet(false);
                }}
                className="flex h-12 w-full items-center justify-between text-left text-[15.5px]"
              >
                <span>
                  {CURRENCY_NAMES[c] || c} <span className="text-subtle">{c}</span>
                </span>
                {prefs.currency === c && <span className="h-2 w-2 rounded-full bg-brass" aria-hidden="true" />}
              </button>
            </li>
          ))}
        </ul>
      </Sheet>

      <Sheet open={networksSheet} onClose={() => setNetworksSheet(false)} title="Networks">
        <p className="text-[14.5px] leading-[1.5] text-muted">Your address is the same on every network below.</p>
        <ul className="mt-3 divide-y divide-line">
          {CHAINS.map((c) => (
            <li key={c.id} className="flex h-12 items-center gap-3">
              <ChainIcon chainId={c.id} size={24} />
              <span className="flex-1 text-[15.5px] font-medium">{c.name}</span>
              <span className="text-[13.5px] text-subtle">{c.native.symbol}</span>
            </li>
          ))}
        </ul>
      </Sheet>

      <Sheet
        open={removeSheet}
        onClose={() => {
          setRemoveSheet(false);
          setConfirmText('');
        }}
        title="Remove wallet"
        busy={removing}
      >
        <p className="text-[15px] leading-[1.55] text-muted">The wallet is deleted from this device. Your coins stay on the blockchain and come back when you restore the wallet with your 12 words.</p>
        <Notice tone="warn" className="mt-4">
          Without the recovery phrase, nobody can get this wallet back. Not even Digamber.
        </Notice>
        <div className="mt-4">
          <Field label='Type "remove" to confirm' value={confirmText} onChange={setConfirmText} />
        </div>
        <Btn
          kind="danger"
          className="mt-5"
          loading={removing}
          disabled={confirmText.trim().toLowerCase() !== 'remove'}
          onClick={async () => {
            setRemoving(true);
            await removeWallet();
          }}
        >
          Remove wallet
        </Btn>
      </Sheet>
    </div>
  );
}

export function ShowPhrase() {
  const { back } = useNav();
  const { session, checkPassword } = useWallet();
  const [pw, setPw] = useState('');
  const [ok, setOk] = useState(false);
  const [veiled, setVeiled] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const check = async () => {
    if (!pw || busy) return;
    setBusy(true);
    setError(null);
    const good = await checkPassword(pw);
    setBusy(false);
    setPw('');
    if (good) setOk(true);
    else setError('That password is not right.');
  };
  return (
    <Screen
      footer={
        ok ? (
          <Btn kind="line" onClick={back}>
            Done
          </Btn>
        ) : (
          <Btn loading={busy} disabled={!pw} onClick={check}>
            Continue
          </Btn>
        )
      }
    >
      <TopBar title="Recovery phrase" onBack={back} />
      <div className="px-5 pt-2 pb-4">
        {ok && session ? (
          <>
            <Notice tone="warn">Anyone who sees these words can take everything in this wallet. Digamber will never ask for them.</Notice>
            <div className="mt-5">
              <PhraseGrid phrase={session.phrase} veiled={veiled} onReveal={() => setVeiled(false)} />
            </div>
          </>
        ) : (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              check();
            }}
          >
            <p className="text-[15px] leading-[1.55] text-muted">Enter your password to see the 12 words.</p>
            <Field label="Password" type="password" value={pw} onChange={setPw} autoComplete="current-password" autoFocus error={error} onEnter={check} />
          </form>
        )}
      </div>
    </Screen>
  );
}

export function ChangePassword() {
  const { back } = useNav();
  const { changePassword } = useWallet();
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = current.length > 0 && next.length >= 8 && next === again;
  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      await changePassword(current, next);
      toast.show('Password changed');
      back();
    } catch {
      setError('Your current password is not right.');
      setBusy(false);
    }
  };
  return (
    <Screen
      footer={
        <Btn loading={busy} disabled={!ready} onClick={submit}>
          {busy ? 'Saving' : 'Change password'}
        </Btn>
      }
    >
      <TopBar title="Change password" onBack={back} />
      <form
        className="space-y-5 px-5 pt-2 pb-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Field label="Current password" type="password" value={current} onChange={setCurrent} autoComplete="current-password" autoFocus error={error} />
        <div>
          <Field label="New password" type="password" value={next} onChange={setNext} autoComplete="new-password" error={next && next.length < 8 ? 'Use at least 8 characters.' : null} />
          <StrengthBar password={next} />
        </div>
        <Field label="Type it again" type="password" value={again} onChange={setAgain} autoComplete="new-password" error={again && next !== again ? 'The two passwords are not the same.' : null} onEnter={submit} />
        <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
      </form>
    </Screen>
  );
}

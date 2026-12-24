import React, { useState } from 'react';
import { WALLET_VERSION } from '../app/version';
import { motion } from 'motion/react';
import { shortAddress } from '../chain/format';
import { allNetworks, netMatches } from '../chain/networks';
import { inWords } from '../chain/types';
import { api } from '../app/api';
import { copyText } from '../app/clipboard';
import { useHoldings } from '../app/holdings';
import { isLinked, linkWallet } from '../app/link';
import { useNav } from '../app/nav';
import { useConnect } from '../connect/context';
import { AUTO_LOCK_CHOICES, addressFor, useWallet, type Appearance } from '../app/store';
import { NetBadge } from '../ui/asset-icon';
import { HexMark, VAULT_FALLBACK, VaultMark } from '../ui/brand';
import { IconCheck, IconClock, IconCode, IconCoins, IconExternal, IconEyeOff, IconFingerprint, IconGlobe, IconKey, IconLayers, IconLink, IconLock, IconMoon, IconMove, IconPaper, IconPlus, IconSearch, IconTrash, IconWallet, IconWords, type Icon } from '../ui/icons';
import { Button, CopyButton, Field, Group, Notice, Page, Row, Segmented, Sheet, Spinner, Toggle, useToast } from '../ui/kit';
import { PhraseGrid, StrengthBar } from '../ui/phrase';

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

function Glyph({ icon: I, tone = 'bg-raised text-ink' }: { icon: Icon; tone?: string }) {
  return (
    <span className={`inline-flex h-9 w-9 items-center justify-center rounded-[11px] ${tone}`}>
      <I size={19} strokeWidth={1.9} />
    </span>
  );
}

function Value({ children }: { children: React.ReactNode }) {
  return <span className="text-[15px] text-ink-3">{children}</span>;
}

function Choice({ label, sub, selected, onClick }: { label: string; sub?: string; selected: boolean; onClick: () => void }) {
  return (
    <motion.button type="button" whileTap={{ scale: 0.985 }} aria-pressed={selected} onClick={onClick} className="flex h-[54px] w-full items-center justify-between gap-3 rounded-2xl px-4 text-left hover:bg-raised">
      <span className="text-[16px] font-medium">
        {label} {sub && <span className="text-ink-3">{sub}</span>}
      </span>
      {selected && (
        <motion.span initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-cta text-cta-ink">
          <IconCheck size={14} strokeWidth={3} />
        </motion.span>
      )}
    </motion.button>
  );
}

export function SettingsTab() {
  const { push } = useNav();
  const { session, me, config, prefs, fingerprint, stored, setFingerprint, setPrefs, lock, removeWallet, refreshMe } = useWallet();
  const h = useHoldings();
  const { state, connector } = useConnect();
  const toast = useToast();
  const [sheet, setSheet] = useState<null | 'lock' | 'currency' | 'remove' | 'appearance'>(null);
  const [removing, setRemoving] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [fpBusy, setFpBusy] = useState(false);
  const [linkBusy, setLinkBusy] = useState(false);
  const address = session?.address || '';
  const linked = isLinked(me?.links, address);
  const currencies = h.currencies.filter((c) => c === 'USD' || CURRENCY_NAMES[c]);
  const fpOn = Boolean(stored?.box.deviceKey) && fingerprint.saved;
  const close = () => setSheet(null);
  const appearanceLabel: Record<Appearance, string> = { system: 'Match device', light: 'Light', dark: 'Dark' };

  return (
    <div className="page bg-canvas">
      <div className="scroll">
        <div className="pt-safe">
          <div className="h-3" />
        </div>
        <h1 className="px-5 pb-1 pt-6 text-[32px] font-semibold leading-none tracking-[-0.03em]">Settings</h1>

        <Group title="Security">
          <Row leading={<Glyph icon={IconWords} />} title="Recovery phrase" chevron onClick={() => push({ name: 'showPhrase' })} />
          <Row leading={<Glyph icon={IconKey} />} title="Change password" chevron onClick={() => push({ name: 'password' })} />
          {fingerprint.available && (
            <Row
              leading={<Glyph icon={IconFingerprint} />}
              title="Unlock with fingerprint"
              trailing={
                <Toggle
                  label="Unlock with fingerprint"
                  on={fpOn}
                  disabled={fpBusy}
                  onChange={async (on) => {
                    setFpBusy(true);
                    const ok = await setFingerprint(on);
                    setFpBusy(false);
                    if (!ok) toast.show('Fingerprint could not be set up on this phone.', 'error');
                  }}
                />
              }
            />
          )}
          <Row leading={<Glyph icon={IconClock} />} title="Lock after" trailing={<Value>{prefs.autoLockMin} min</Value>} chevron onClick={() => setSheet('lock')} />
          <Row leading={<Glyph icon={IconLock} />} title="Lock now" onClick={lock} />
        </Group>

        <Group title="Coins">
          <Row leading={<Glyph icon={IconCoins} />} title="Manage coins" trailing={<Value>{h.holdings.length}</Value>} chevron onClick={() => push({ name: 'manage' })} />
          <Row leading={<Glyph icon={IconPlus} />} title="Add a custom token" chevron onClick={() => push({ name: 'addToken' })} />
          <Row leading={<Glyph icon={IconLink} />} title="Connected apps" sub="Use this wallet on other crypto sites" trailing={state.apps.length ? <Value>{state.apps.length}</Value> : undefined} chevron onClick={() => push({ name: 'apps' })} />
          <Row leading={<Glyph icon={IconLayers} />} title="Networks" sub="See them all, or add your own" trailing={<Value>{allNetworks().length}</Value>} chevron onClick={() => push({ name: 'networks' })} />
          <Row leading={<Glyph icon={IconWallet} />} title="Your addresses" chevron onClick={() => push({ name: 'addresses' })} />
        </Group>

        <Group title="Display">
          <Row leading={<Glyph icon={IconGlobe} />} title="Show values in" trailing={<Value>{prefs.currency}</Value>} chevron onClick={() => setSheet('currency')} />
          <Row leading={<Glyph icon={IconMoon} />} title="Appearance" trailing={<Value>{appearanceLabel[prefs.appearance]}</Value>} chevron onClick={() => setSheet('appearance')} />
          <Row title="Hide balances" leading={<Glyph icon={IconEyeOff} />} trailing={<Toggle label="Hide balances" on={prefs.hideBalance} onChange={(on) => setPrefs({ hideBalance: on })} />} />
        </Group>

        <Group title="Vault">
          <Row leading={<Glyph icon={IconMove} />} title="Move USDT" sub="Between your Vault and this wallet" chevron onClick={() => push({ name: 'transfer' })} />
          {me?.signedIn ? (
            <>
              <Row leading={<VaultMark size={36} />} title={me.name || 'Signed in'} sub={me.uid ? `Account ${me.uid}` : undefined} />
              <Row
                leading={<Glyph icon={IconLink} />}
                title={linked ? 'Disconnect this wallet' : 'Connect this wallet'}
                sub={linked ? 'Vault can send to this wallet in one step' : 'Lets you move coins with your Vault in one step'}
                trailing={linkBusy ? <Spinner size={18} className="text-ink-3" /> : undefined}
                chevron={!linkBusy}
                onClick={async () => {
                  if (!session || linkBusy) return;
                  setLinkBusy(true);
                  try {
                    if (linked) {
                      await api.unlink(address);
                      await refreshMe();
                      toast.show('Wallet disconnected from your Vault', 'success');
                    } else {
                      await linkWallet(session.wallet);
                      await refreshMe();
                      toast.show('Wallet connected to your Vault', 'success');
                    }
                  } catch (e) {
                    toast.show(linked ? 'That did not work. Try again.' : inWords(e, 'That did not work. Try again.'), 'error');
                  } finally {
                    setLinkBusy(false);
                  }
                }}
              />
            </>
          ) : (
            <a href={config?.signInUrl || config?.vaultUrl || VAULT_FALLBACK} className="block">
              <Row leading={<VaultMark size={36} />} title="Sign in to Vault" trailing={<IconExternal size={17} className="text-ink-3" />} />
            </a>
          )}
          <a href={config?.vaultUrl || VAULT_FALLBACK} className="block">
            <Row leading={<Glyph icon={IconExternal} />} title="Open Vault" />
          </a>
        </Group>

        <Group title="About">
          <a href="https://github.com/thedigamber/digamber-wallet" target="_blank" rel="noopener noreferrer" className="block">
            <Row leading={<Glyph icon={IconCode} />} title="Source code" sub="Check that this wallet does what it says" trailing={<IconExternal size={17} className="text-ink-3" />} />
          </a>
          <Row leading={<Glyph icon={IconPaper} />} title="Licenses" chevron onClick={() => push({ name: 'licenses' })} />
          <Row leading={<HexMark size={36} />} title="Wallet version" trailing={<Value>{WALLET_VERSION}</Value>} />
        </Group>

        <Group>
          <Row leading={<Glyph icon={IconTrash} tone="bg-down/10 text-down" />} title="Remove wallet from this device" danger onClick={() => setSheet('remove')} />
        </Group>
        <div className="h-36" />
      </div>

      <Sheet open={sheet === 'lock'} onClose={close} title="Lock after">
        <div className="space-y-1">
          {AUTO_LOCK_CHOICES.map((m) => (
            <Choice
              key={m}
              label={m === 1 ? '1 minute' : `${m} minutes`}
              sub="without use"
              selected={prefs.autoLockMin === m}
              onClick={async () => {
                await setPrefs({ autoLockMin: m });
                close();
              }}
            />
          ))}
        </div>
      </Sheet>

      <Sheet open={sheet === 'currency'} onClose={close} title="Show values in">
        <div className="space-y-1">
          {currencies.map((c) => (
            <Choice
              key={c}
              label={CURRENCY_NAMES[c] || c}
              sub={c}
              selected={prefs.currency === c}
              onClick={async () => {
                await setPrefs({ currency: c });
                close();
              }}
            />
          ))}
        </div>
      </Sheet>

      <Sheet open={sheet === 'appearance'} onClose={close} title="Appearance">
        <div className="space-y-1">
          {(['system', 'light', 'dark'] as Appearance[]).map((a) => (
            <Choice
              key={a}
              label={appearanceLabel[a]}
              selected={prefs.appearance === a}
              onClick={async () => {
                await setPrefs({ appearance: a });
                close();
              }}
            />
          ))}
        </div>
      </Sheet>

      <Sheet
        open={sheet === 'remove'}
        onClose={() => {
          close();
          setConfirmText('');
        }}
        title="Remove wallet"
        busy={removing}
      >
        <p className="text-[15px] leading-[1.55] text-ink-2">The wallet is deleted from this device. Your coins stay on the blockchain and come back when you restore the wallet with your recovery phrase.</p>
        <Notice tone="warn" className="mt-4">
          Without the recovery phrase, nobody can get this wallet back. Not even Digamber.
        </Notice>
        <div className="mt-4">
          <Field label='Type "remove" to confirm' value={confirmText} onChange={setConfirmText} />
        </div>
        <Button
          kind="danger"
          className="mt-5"
          loading={removing}
          disabled={confirmText.trim().toLowerCase() !== 'remove'}
          onClick={async () => {
            setRemoving(true);
            if (state.apps.length) await connector.leaveAll();
            await removeWallet();
          }}
        >
          Remove wallet
        </Button>
      </Sheet>
    </div>
  );
}

export function Addresses() {
  const { back } = useNav();
  const { session, prefs, setSolPath } = useWallet();
  const toast = useToast();
  const [solBusy, setSolBusy] = useState(false);
  const [q, setQ] = useState('');
  const t = q.trim().toLowerCase();
  const all = allNetworks();
  const evm = all.filter((n) => n.family === 'evm');
  const rest = all.filter((n) => n.family !== 'evm' && netMatches(n, t));
  const evmHit = evm.filter((n) => netMatches(n, t));
  const rows: Array<{ net: string; title: string }> = [
    ...(evmHit.length ? [{ net: '1', title: t && evmHit.length < 4 ? evmHit.map((n) => n.name).join(', ') : `All ${evm.length} EVM networks` }] : []),
    ...rest.map((n) => ({ net: n.id, title: n.name })),
  ];
  return (
    <Page title="Your addresses" onBack={back} large>
      <p className="px-5 text-[15px] leading-[1.55] text-ink-2">One recovery phrase, an address for each kind of network. Tap to copy.</p>
      <label className="mx-5 mt-4 flex h-12 items-center gap-2.5 rounded-2xl bg-sheet px-4 ring-1 ring-line">
        <IconSearch size={19} className="text-ink-3" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search networks" aria-label="Search networks" autoComplete="off" className="h-full min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-ink-3" />
      </label>
      {rows.length > 0 ? (
        <Group>
          {rows.map((g) => {
            const a = addressFor(session?.addresses, g.net) || '';
            return (
              <Row
                key={g.net}
                leading={<NetBadge net={g.net} size={36} className="ring-0" />}
                title={g.title}
                sub={<span className="mono-addr text-[12.5px]">{shortAddress(a, 10, 8)}</span>}
                trailing={<CopyButton onCopy={() => copyText(a)} label={`Copy ${g.title} address`} />}
              />
            );
          })}
        </Group>
      ) : (
        <p className="px-8 py-10 text-center text-[15px] text-ink-3">No network matches this name.</p>
      )}
      {!t && (
        <Group title="Solana address type" note="Pick Phantom style if you first made this wallet in Phantom or Solflare and your Solana coins do not show.">
          <div className="p-3">
            <Segmented
              id="sol-path"
              value={prefs.solPath}
              className="w-full"
              onChange={async (v) => {
                if (solBusy) return;
                setSolBusy(true);
                await setSolPath(v);
                setSolBusy(false);
                toast.show('Solana address changed', 'success');
              }}
              options={[
                { value: 'tw', label: 'Standard' },
                { value: 'phantom', label: 'Phantom style' },
              ]}
            />
          </div>
        </Group>
      )}
    </Page>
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
  const [shake, setShake] = useState(0);
  const check = async () => {
    if (!pw || busy) return;
    setBusy(true);
    setError(null);
    const good = await checkPassword(pw);
    setBusy(false);
    setPw('');
    if (good) setOk(true);
    else {
      setError('That password is not right.');
      setShake((s) => s + 1);
    }
  };
  return (
    <Page
      title="Recovery phrase"
      onBack={back}
      large
      footer={
        ok ? (
          <Button kind="secondary" onClick={back}>
            Done
          </Button>
        ) : (
          <Button loading={busy} disabled={!pw} onClick={check}>
            Continue
          </Button>
        )
      }
    >
      <div className="px-5">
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
            <p className="text-[15px] leading-[1.55] text-ink-2">Enter your password to see your recovery phrase.</p>
            <Field label="Password" type="password" value={pw} onChange={setPw} autoComplete="current-password" autoFocus error={error} onEnter={check} shake={shake} />
          </form>
        )}
      </div>
    </Page>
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
  const [shake, setShake] = useState(0);
  const ready = current.length > 0 && next.length >= 8 && next === again;
  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      await changePassword(current, next);
      toast.show('Password changed', 'success');
      back();
    } catch {
      setError('Your current password is not right.');
      setShake((s) => s + 1);
      setBusy(false);
    }
  };
  return (
    <Page
      title="Change password"
      onBack={back}
      large
      footer={
        <Button loading={busy} disabled={!ready} onClick={submit}>
          Change password
        </Button>
      }
    >
      <form
        className="space-y-5 px-5"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Field label="Current password" type="password" value={current} onChange={setCurrent} autoComplete="current-password" autoFocus error={error} shake={shake} />
        <div>
          <Field label="New password" type="password" value={next} onChange={setNext} autoComplete="new-password" error={next && next.length < 8 ? 'Use at least 8 characters.' : null} />
          <StrengthBar password={next} />
        </div>
        <Field label="Type it again" type="password" value={again} onChange={setAgain} autoComplete="new-password" error={again && next !== again ? 'The two passwords are not the same.' : null} onEnter={submit} />
        <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
      </form>
    </Page>
  );
}

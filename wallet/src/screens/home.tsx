import { useState } from 'react';
import { CHAINS, chainById, explorerTx, isSupportedChain, tokenKey } from '../chain/chains';
import { formatAmount, formatFiat, shortAddress } from '../chain/format';
import { readRecipient } from '../chain/send';
import { ActivityItem } from '../app/activity';
import { copyText } from '../app/clipboard';
import { Holding, useHoldings, useMoney } from '../app/holdings';
import { isLinked, linkWallet } from '../app/link';
import { Tab, useNav } from '../app/nav';
import { useWallet } from '../app/store';
import { HexMark, ModeSwitch } from '../ui/brand';
import { CoinIcon } from '../ui/coin';
import { IconClock, IconCopy, IconExternal, IconGear, IconHome, IconMove, IconPlus, IconReceive, IconRefresh, IconScan, IconSend } from '../ui/icons';
import { Btn, CircleAction, IconBtn, Notice, Row, Screen, Spinner, TopBar, cx, useToast } from '../ui/kit';
import { VAULT_FALLBACK } from './onboarding';
import { ScanSheet } from './scan';

const TABS: { id: Tab; label: string; icon: typeof IconHome }[] = [
  { id: 'home', label: 'Home', icon: IconHome },
  { id: 'activity', label: 'Activity', icon: IconClock },
  { id: 'settings', label: 'Settings', icon: IconGear },
];

function useGlide(index: number) {
  const [state, setState] = useState({ index, prev: index });
  if (state.index !== index) setState({ index, prev: state.index });
  const forward = index >= state.prev;
  const edge = (n: number) => `calc(${n} * 100% / ${TABS.length} + (100% / ${TABS.length} - 32px) / 2)`;
  return {
    left: edge(index),
    right: edge(TABS.length - 1 - index),
    transitionDuration: forward ? '360ms, 220ms' : '220ms, 360ms',
  };
}

export function BottomNav() {
  const { tab, setTab } = useNav();
  const glide = useGlide(Math.max(0, TABS.findIndex((t) => t.id === tab)));
  return (
    <nav aria-label="Main" className="sticky bottom-0 z-20 border-t border-line bg-bg pb-safe">
      <span aria-hidden="true" className="nav-glide absolute -top-px h-0.5 rounded-full bg-brass" style={glide} />
      <ul className="flex">
        {TABS.map((t) => {
          const on = tab === t.id;
          const I = t.icon;
          return (
            <li key={t.id} className="flex-1">
              <button
                type="button"
                onClick={() => setTab(t.id)}
                aria-current={on ? 'page' : undefined}
                className={cx('flex h-16 w-full flex-col items-center justify-center gap-1 text-[12px] font-medium', on ? 'text-fg' : 'text-subtle hover:text-muted')}
              >
                <I size={22} strokeWidth={on ? 2.1 : 1.8} />
                {t.label}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export function PlainHeader({ title }: { title: string }) {
  return (
    <header className="sticky top-0 z-20 flex h-14 items-center bg-bg px-5 pt-safe">
      <h1 className="text-[20px] font-semibold tracking-[-0.01em]">{title}</h1>
    </header>
  );
}

function when(at: number): string {
  const d = new Date(at);
  const today = new Date();
  const time = d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === today.toDateString()) return `Today, ${time}`;
  const y = new Date(today);
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `Yesterday, ${time}`;
  return `${d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' })}, ${time}`;
}

export function itemTitle(i: ActivityItem): string {
  if (i.kind === 'toVault') return 'Moved to Vault';
  if (i.kind === 'fromVault') return 'Moved from Vault';
  return `${i.kind === 'sent' ? 'Sent' : 'Received'} ${i.symbol}`;
}

function itemSign(i: ActivityItem): string {
  return i.kind === 'sent' || i.kind === 'toVault' ? '-' : '+';
}

export function ActivityRow({ item, onOpen }: { item: ActivityItem; onOpen: () => void }) {
  const out = item.kind === 'sent' || item.kind === 'toVault';
  const vault = item.kind === 'toVault' || item.kind === 'fromVault';
  const I = vault ? IconMove : out ? IconSend : IconReceive;
  const amount = formatAmount(BigInt(item.amount), item.decimals, { stable: item.symbol === 'USDT' || item.symbol === 'USDC' });
  return (
    <li>
      <button type="button" onClick={onOpen} className="flex w-full items-center gap-3 px-5 py-3 text-left hover:bg-surface">
        <span className={cx('inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full', vault ? 'bg-vault/12 text-vault-fg' : 'bg-surface-2 text-muted')}>
          <I size={19} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-semibold">{itemTitle(item)}</span>
          <span className="flex items-center gap-2 text-[13px] text-subtle">
            {item.status === 'pending' && <span className="font-medium text-brass">Pending</span>}
            {item.status === 'failed' && <span className="font-medium text-bad">Failed</span>}
            <span className="truncate">{when(item.at)}</span>
          </span>
        </span>
        <span className={cx('tnum shrink-0 text-right text-[15px] font-semibold', item.status === 'failed' ? 'text-subtle line-through' : out ? 'text-fg' : 'text-ok')}>
          {itemSign(item)}
          {amount} <span className="font-medium text-muted">{item.symbol}</span>
        </span>
      </button>
    </li>
  );
}

export function ItemScreen({ id }: { id: string }) {
  const { back } = useNav();
  const { activity } = useHoldings();
  const toast = useToast();
  const item = activity.find((i) => i.id === id);
  if (!item) {
    return (
      <Screen>
        <TopBar title="Details" onBack={back} />
        <p className="px-5 pt-8 text-center text-[15px] text-muted">This item is no longer in your activity.</p>
      </Screen>
    );
  }
  const chain = chainById(item.chainId);
  const amount = formatAmount(BigInt(item.amount), item.decimals, { stable: item.symbol === 'USDT' || item.symbol === 'USDC', max: 8 });
  const status = item.status === 'pending' ? 'Pending' : item.status === 'failed' ? 'Failed' : 'Completed';
  const partyLabel = item.kind === 'sent' ? 'To' : item.kind === 'received' ? 'From' : null;
  return (
    <Screen>
      <TopBar title={itemTitle(item)} onBack={back} />
      <div className="px-5 pt-4 pb-6">
        <p className={cx('tnum text-[30px] font-semibold tracking-[-0.01em]', item.status === 'failed' && 'text-subtle line-through')}>
          {itemSign(item)}
          {amount} <span className="text-[20px] font-medium text-muted">{item.symbol}</span>
        </p>
        <div className="mt-5 divide-y divide-line border-y border-line">
          <Row label="Status">
            <span className={cx(item.status === 'pending' && 'text-brass', item.status === 'failed' && 'text-bad', item.status === 'done' && 'text-ok')}>{status}</span>
          </Row>
          <Row label="Network">{chain.name}</Row>
          <Row label="Date">{when(item.at)}</Row>
          {partyLabel && item.counterparty && (
            <Row label={partyLabel}>
              <button
                type="button"
                className="inline-flex items-center gap-1.5 font-mono text-[14px] hover:text-brass"
                onClick={async () => toast.show((await copyText(item.counterparty || '')) ? 'Address copied' : 'Copy failed')}
              >
                {shortAddress(item.counterparty, 8, 6)}
                <IconCopy size={15} />
              </button>
            </Row>
          )}
          {(item.kind === 'sent' || item.kind === 'toVault') && <Row label="Network fee">{item.gasless ? 'Free' : 'Paid in ' + chain.native.symbol}</Row>}
        </div>
        {item.hash && (
          <a href={explorerTx(item.chainId, item.hash)} target="_blank" rel="noopener noreferrer" className="mt-5 inline-flex h-11 items-center gap-2 rounded-xl bg-surface-2 px-4 text-[15px] font-semibold hover:bg-surface-3">
            View on {new URL(chain.explorer).hostname.replace(/^www\./, '')}
            <IconExternal size={17} />
          </a>
        )}
      </div>
    </Screen>
  );
}

function CoinRow({ h, onOpen }: { h: Holding; onOpen: () => void }) {
  const { fiat } = useHoldings();
  const { currency } = useMoney();
  const stable = h.token.symbol === 'USDT' || h.token.symbol === 'USDC';
  return (
    <li>
      <button type="button" onClick={onOpen} className="flex w-full items-center gap-3 px-5 py-3 text-left hover:bg-surface">
        <CoinIcon token={h.token} size={40} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15.5px] font-semibold">{h.token.symbol}</span>
          <span className="block truncate text-[13px] text-subtle">{chainById(h.token.chainId).name}</span>
        </span>
        <span className="shrink-0 text-right">
          <span className="tnum block text-[15.5px] font-semibold">{formatAmount(h.raw, h.token.decimals, { stable })}</span>
          <span className="tnum block text-[13px] text-subtle">{h.usd === null ? '' : formatFiat(fiat(h.usd), currency)}</span>
        </span>
      </button>
    </li>
  );
}

function LinkCard() {
  const { session, refreshMe } = useWallet();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <section className="mx-5 mt-6 rounded-xl bg-surface p-4">
      <h2 className="text-[15px] font-semibold">Connect this wallet to your Vault</h2>
      <p className="mt-1 text-[14px] leading-[1.5] text-muted">Then USDT moves between your Vault and this wallet on BNB Chain without fees.</p>
      <Btn
        small
        kind="line"
        className="mt-3 w-auto px-4"
        loading={busy}
        onClick={async () => {
          if (!session) return;
          setBusy(true);
          try {
            await linkWallet(session.wallet);
            await refreshMe();
            toast.show('Wallet connected to your Vault');
          } catch (e) {
            toast.show(e instanceof Error ? e.message : 'Could not connect. Try again.');
          } finally {
            setBusy(false);
          }
        }}
      >
        Connect wallet
      </Btn>
    </section>
  );
}

function HomeTab() {
  const { session, me, config } = useWallet();
  const { push } = useNav();
  const toast = useToast();
  const { ready, loading, visible, totalUsd, networksUsed, failedChains, fiat, refresh } = useHoldings();
  const { currency } = useMoney();
  const [scanning, setScanning] = useState(false);
  const address = session?.address || '';
  const linked = isLinked(me?.links, address);
  return (
    <div className="flex-1">
      <header className="sticky top-0 z-20 grid h-14 grid-cols-[44px_1fr_44px] items-center bg-bg px-3 pt-safe">
        <HexMark size={28} />
        <div className="flex justify-center">
          <ModeSwitch vaultUrl={config?.vaultUrl || VAULT_FALLBACK} />
        </div>
        <IconBtn label="Scan a QR code" icon={IconScan} onClick={() => setScanning(true)} />
      </header>

      <section className="px-5 pt-5" aria-label="Balance">
        <div className="flex items-center gap-2 text-[14px] text-muted">
          <span>Main wallet</span>
          <button
            type="button"
            onClick={async () => toast.show((await copyText(address)) ? 'Address copied' : 'Copy failed')}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 font-mono text-[13px] text-subtle hover:bg-surface-2 hover:text-fg"
            aria-label={`Copy wallet address ${address}`}
          >
            {shortAddress(address)}
            <IconCopy size={15} />
          </button>
        </div>
        <p className="tnum mt-1 text-[36px] font-semibold leading-tight tracking-[-0.02em]" aria-live="polite">
          {ready ? formatFiat(fiat(totalUsd), currency) : <span className="inline-block h-9 w-40 animate-pulse rounded-lg bg-surface-2 align-middle" aria-label="Loading balance" />}
        </p>
        <p className="mt-1 text-[13.5px] text-subtle">{ready && networksUsed > 0 ? `Across ${networksUsed} of ${CHAINS.length} networks` : `${CHAINS.length} networks, one address`}</p>
        <div className="mt-6 flex justify-between px-2">
          <CircleAction label="Receive" icon={IconReceive} primary onClick={() => push({ name: 'receive' })} />
          <CircleAction label="Send" icon={IconSend} onClick={() => push({ name: 'send' })} />
          <CircleAction label="Vault" icon={IconMove} onClick={() => push({ name: 'transfer' })} />
        </div>
      </section>

      {me?.signedIn && !linked && <LinkCard />}

      <section className="mt-7" aria-labelledby="coins-title">
        <div className="flex items-center justify-between px-5">
          <h2 id="coins-title" className="text-[16px] font-semibold">
            Coins
          </h2>
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => refresh()} aria-label="Refresh balances" className="inline-flex h-10 w-10 items-center justify-center rounded-full text-subtle hover:bg-surface-2 hover:text-fg">
              {loading ? <Spinner size={17} /> : <IconRefresh size={18} />}
            </button>
            <button type="button" onClick={() => push({ name: 'addToken' })} className="inline-flex h-10 items-center gap-1 rounded-lg px-2.5 text-[14px] font-semibold text-brass hover:bg-surface-2">
              <IconPlus size={17} strokeWidth={2.2} />
              Add token
            </button>
          </div>
        </div>
        {failedChains.length > 0 && (
          <div className="px-5 pt-2">
            <Notice tone="warn">Balances on {failedChains.map((id) => chainById(id).name).join(', ')} could not load. They will try again shortly.</Notice>
          </div>
        )}
        <ul className="mt-1 pb-4">
          {visible.map((h) => (
            <CoinRow key={tokenKey(h.token)} h={h} onOpen={() => push({ name: 'coin', key: tokenKey(h.token) })} />
          ))}
        </ul>
      </section>

      <ScanSheet
        open={scanning}
        onClose={() => setScanning(false)}
        onText={(text) => {
          setScanning(false);
          const r = readRecipient(text);
          if (!r) {
            toast.show('This QR code is not a wallet address.');
            return;
          }
          push({ name: 'send', to: r.address, key: r.chainId && isSupportedChain(r.chainId) ? tokenKey(chainById(r.chainId).native) : undefined });
        }}
      />
    </div>
  );
}

function ActivityTab() {
  const { activity } = useHoldings();
  const { push } = useNav();
  return (
    <div className="flex-1">
      <PlainHeader title="Activity" />
      {activity.length ? (
        <ul className="pb-4">
          {activity.map((i) => (
            <ActivityRow key={i.id} item={i} onOpen={() => push({ name: 'item', id: i.id })} />
          ))}
        </ul>
      ) : (
        <div className="px-5 pt-16 text-center">
          <p className="text-[16px] font-semibold">No activity yet.</p>
          <p className="mt-1 text-[14.5px] text-muted">Coins you send and receive show up here.</p>
        </div>
      )}
    </div>
  );
}

export function Tabs({ settings }: { settings: React.ReactNode }) {
  const { tab } = useNav();
  return (
    <div className="flex min-h-[100dvh] flex-col">
      {tab === 'home' && <HomeTab />}
      {tab === 'activity' && <ActivityTab />}
      {tab === 'settings' && settings}
      <BottomNav />
    </div>
  );
}

import { HexMark } from '../ui/brand';
import { Spinner, ToastProvider } from '../ui/kit';
import { AddToken, Coin } from '../screens/coin';
import { ItemScreen, Tabs } from '../screens/home';
import { CheckPhrase, DraftProvider, ImportPhrase, Intro, NewPhrase, SetPassword } from '../screens/onboarding';
import { Receive } from '../screens/receive';
import { Send } from '../screens/send';
import { ChangePassword, SettingsTab, ShowPhrase } from '../screens/settings';
import { Transfer } from '../screens/transfer';
import { Unlock } from '../screens/unlock';
import { HoldingsProvider } from './holdings';
import { NavProvider, useNav } from './nav';
import { WalletProvider, useWallet } from './store';

function Boot() {
  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-5" aria-busy="true">
      <HexMark size={44} />
      <Spinner size={20} className="text-subtle" />
    </div>
  );
}

function NoSecureContext() {
  return (
    <div className="flex min-h-[100dvh] flex-col justify-center px-6">
      <HexMark size={40} />
      <h1 className="mt-5 text-[22px] font-semibold">This browser cannot open the wallet</h1>
      <p className="mt-2 text-[15px] leading-[1.55] text-muted">The wallet needs a secure connection and local storage. Open wallet.digamber.in in Chrome, Safari or Firefox, and do not use a private window.</p>
    </div>
  );
}

function OnboardingRouter() {
  const { top, depth } = useNav();
  const screen = (() => {
    switch (top.name) {
      case 'newPhrase':
        return <NewPhrase />;
      case 'checkPhrase':
        return <CheckPhrase />;
      case 'setPassword':
        return <SetPassword imported={top.imported} />;
      case 'import':
        return <ImportPhrase />;
      default:
        return <Intro />;
    }
  })();
  return <div key={depth}>{screen}</div>;
}

function MainRouter() {
  const { top, depth } = useNav();
  const screen = (() => {
    switch (top.name) {
      case 'coin':
        return <Coin k={top.key} />;
      case 'receive':
        return <Receive initial={top.key} />;
      case 'send':
        return <Send initialKey={top.key} initialTo={top.to} />;
      case 'transfer':
        return <Transfer initial={top.dir} />;
      case 'addToken':
        return <AddToken />;
      case 'showPhrase':
        return <ShowPhrase />;
      case 'password':
        return <ChangePassword />;
      case 'item':
        return <ItemScreen id={top.id} />;
      default:
        return <Tabs settings={<SettingsTab />} />;
    }
  })();
  return <div key={depth}>{screen}</div>;
}

function Phases() {
  const { phase } = useWallet();
  if (phase === 'boot') return <Boot />;
  if (phase === 'new')
    return (
      <NavProvider key="new" root={{ name: 'intro' }}>
        <DraftProvider>
          <OnboardingRouter />
        </DraftProvider>
      </NavProvider>
    );
  if (phase === 'locked') return <Unlock />;
  return (
    <HoldingsProvider>
      <NavProvider key="open" root={{ name: 'tabs' }}>
        <MainRouter />
      </NavProvider>
    </HoldingsProvider>
  );
}

export function App() {
  const secure = typeof window !== 'undefined' && window.isSecureContext && Boolean(window.crypto?.subtle) && typeof indexedDB !== 'undefined';
  if (!secure) return <NoSecureContext />;
  return (
    <ToastProvider>
      <WalletProvider>
        <Phases />
      </WalletProvider>
    </ToastProvider>
  );
}

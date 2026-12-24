import { useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { spring } from '../ui/motion';
import { Apps } from '../screens/apps';
import { Buy, BuyCoinPage } from '../screens/buy';
import { Coin } from '../screens/coin';
import { Tabs } from '../screens/home';
import { AddToken, Manage } from '../screens/manage';
import { CheckPhrase, ImportPhrase, Intro, NewPhrase, SetPassword } from '../screens/onboarding';
import { License, Licenses } from '../screens/licenses';
import { Receive } from '../screens/receive';
import { Sell, SellCoinPage } from '../screens/sell';
import { Send } from '../screens/send';
import { Addresses, ChangePassword, ShowPhrase } from '../screens/settings';
import { AddNetwork, Networks } from '../screens/networks';
import { SwapPage } from '../screens/swap';
import { Transfer } from '../screens/transfer';
import { useNav, type Route } from './nav';

const pageMotion = {
  enter: (d: number) => (d > 0 ? { x: '100%', opacity: 1, zIndex: 2 } : { x: '-22%', opacity: 0.6, zIndex: 1 }),
  center: { x: 0, opacity: 1, transitionEnd: { zIndex: 1 } },
  exit: (d: number) => (d > 0 ? { x: '-22%', opacity: 0.6, zIndex: 1 } : { x: '100%', opacity: 1, zIndex: 2 }),
};

export function Stack({ render }: { render: (r: Route) => ReactNode }) {
  const { top, depth, dir } = useNav();
  const [rootDepth] = useState(depth);
  const [moved, setMoved] = useState(false);
  if (!moved && depth !== rootDepth) setMoved(true);
  return (
    <AnimatePresence custom={dir}>
      <motion.div key={depth} custom={dir} variants={pageMotion} initial={moved || depth !== rootDepth ? 'enter' : false} animate="center" exit="exit" transition={spring.page} className="absolute inset-0 bg-canvas shadow-[-16px_0_40px_rgb(0_0_0/0.12)]">
        {render(top)}
      </motion.div>
    </AnimatePresence>
  );
}

export function onboardingScreen(r: Route) {
  switch (r.name) {
    case 'newPhrase':
      return <NewPhrase />;
    case 'checkPhrase':
      return <CheckPhrase />;
    case 'setPassword':
      return <SetPassword imported={r.imported} />;
    case 'import':
      return <ImportPhrase />;
    default:
      return <Intro />;
  }
}

export function mainScreen(r: Route) {
  switch (r.name) {
    case 'coin':
      return <Coin asset={r.asset} />;
    case 'receive':
      return <Receive asset={r.asset} />;
    case 'send':
      return <Send asset={r.asset} to={r.to} amount={r.amount} />;
    case 'transfer':
      return <Transfer initial={r.dir} />;
    case 'networks':
      return <Networks />;
    case 'addNetwork':
      return <AddNetwork />;
    case 'swap':
      return <SwapPage start={{ from: r.from, to: r.to, toVault: r.toVault }} />;
    case 'ramp':
      return r.side === 'buy' ? <Buy /> : <Sell />;
    case 'buy':
      return <BuyCoinPage coin={r.coin} />;
    case 'sell':
      return <SellCoinPage coin={r.coin} />;
    case 'manage':
      return <Manage />;
    case 'addToken':
      return <AddToken net={r.net} address={r.address} />;
    case 'addresses':
      return <Addresses />;
    case 'licenses':
      return <Licenses />;
    case 'license':
      return <License paper={r.paper} />;
    case 'apps':
      return <Apps />;
    case 'showPhrase':
      return <ShowPhrase />;
    case 'password':
      return <ChangePassword />;
    default:
      return <Tabs />;
  }
}

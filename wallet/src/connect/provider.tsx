import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useWallet, type Session } from '../app/store';
import { AskSheets } from '../screens/asks';
import { useToast } from '../ui/kit';
import { Connector } from './connector';
import { ConnectCtx } from './context';
import { onLink, peekLink, takeLink } from './link';
import { publicKey } from './other/pub';
import { hasSavedApps } from './store';

const SETTLE_MS = 900;

function Live({ session, children }: { session: Session; children: ReactNode }) {
  const phrase = useRef(session.phrase);
  phrase.current = session.phrase;
  const [connector] = useState(() => new Connector(session.dek.slice(), session.addresses, (net) => publicKey(phrase.current, net)));
  const state = useSyncExternalStore(connector.subscribe, connector.getState);
  const toast = useToast();
  const said = useRef(0);

  useEffect(() => {
    connector.setAddresses(session.addresses);
  }, [connector, session.addresses]);

  useEffect(() => {
    let alive = true;
    let hiddenAt = 0;
    const follow = () => {
      if (!peekLink()) return;
      const link = takeLink();
      if (link?.uri) connector.pair(link.uri, true).catch(() => undefined);
      else connector.start().catch(() => false);
    };
    follow();
    const timer = window.setTimeout(() => {
      hasSavedApps()
        .then((has) => (has && alive ? connector.start() : false))
        .catch(() => false);
    }, SETTLE_MS);
    const off = onLink(follow);
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') hiddenAt = Date.now();
      else connector.wake(hiddenAt ? Date.now() - hiddenAt : 0);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      off();
      document.removeEventListener('visibilitychange', onVisibility);
      connector.stop();
    };
  }, [connector]);

  useEffect(() => {
    if (!state.note || state.note.n === said.current) return;
    said.current = state.note.n;
    toast.show(state.note.text, 'error');
  }, [state.note, toast]);

  const value = useMemo(() => ({ state, connector }), [state, connector]);
  return (
    <ConnectCtx.Provider value={value}>
      {children}
      <AskSheets session={session} />
    </ConnectCtx.Provider>
  );
}

export function ConnectProvider({ children }: { children: ReactNode }) {
  const { session } = useWallet();
  const kept = useRef(session);
  if (session) kept.current = session;
  if (!kept.current) return children;
  return <Live session={kept.current}>{children}</Live>;
}

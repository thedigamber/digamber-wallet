import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { readClipboard } from '../app/clipboard';
import { useNav } from '../app/nav';
import { network } from '../chain/networks';
import { useConnect } from '../connect/context';
import type { ConnectedApp } from '../connect/connector';
import { pairingUri } from '../connect/link';
import { Monogram, NetBadge } from '../ui/asset-icon';
import { IconLink, IconPaste, IconRefresh, IconScan } from '../ui/icons';
import { Button, Detail, Empty, Field, Group, Page, Row, Sheet, Spinner } from '../ui/kit';
import { ScanSheet } from './scan';

type Panel = null | 'scan' | 'paste' | 'leaveAll';

function AppSheet({ app, onClose }: { app: ConnectedApp | null; onClose: () => void }) {
  const { connector } = useConnect();
  const [busy, setBusy] = useState(false);
  return (
    <Sheet open={app !== null} onClose={onClose} title={app?.peer.name ?? ''} busy={busy}>
      {app && (
        <div>
          <div className="flex flex-col items-center pb-5 pt-1 text-center">
            <Monogram text={app.peer.name} size={56} />
            <p className="mt-3 text-[15px] text-ink-2">{app.peer.host}</p>
          </div>
          <div className="divide-y divide-line rounded-2xl bg-raised px-4">
            <Detail label="Can use" className="items-center">
              <span className="flex flex-wrap items-center justify-end gap-y-1.5" title={app.nets.map((n) => network(n)?.name).join(', ')}>
                {app.nets.slice(0, 6).map((n) => (
                  <NetBadge key={n} net={n} size={22} className="-ml-1.5 ring-2 ring-raised" />
                ))}
                {app.nets.length > 6 && <span className="ml-2 text-[14px] text-ink-2">+{app.nets.length - 6}</span>}
              </span>
            </Detail>
            <Detail label="Connected until">{new Date(app.expires).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}</Detail>
          </div>
          <p className="mt-3 px-1 text-[13.5px] leading-[1.5] text-ink-3">It can see your addresses. Every payment still needs your approval.</p>
          <Button
            kind="danger"
            className="mt-5"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              await connector.disconnect(app.topic);
              setBusy(false);
              onClose();
            }}
          >
            Disconnect
          </Button>
        </div>
      )}
    </Sheet>
  );
}

export function Apps() {
  const { back } = useNav();
  const { state, connector } = useConnect();
  const [panel, setPanel] = useState<Panel>(null);
  const [text, setText] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const { phase, apps } = state;
  const close = () => setPanel(null);

  useEffect(() => {
    connector.start().catch(() => false);
  }, [connector]);

  const connect = (code: string) => {
    close();
    setText('');
    connector.pair(code, false).catch(() => undefined);
  };
  const paste = async () => {
    const got = await readClipboard();
    if (got && pairingUri(got)) connect(got);
    else setPanel('paste');
  };

  return (
    <Page
      title="Connected apps"
      onBack={back}
      large
      footer={
        <div className="flex gap-2.5">
          <Button icon={IconScan} className="px-4!" onClick={() => setPanel('scan')}>
            Scan code
          </Button>
          <Button kind="secondary" icon={IconPaste} className="bg-pill! px-4!" onClick={paste}>
            Paste link
          </Button>
        </div>
      }
    >
      <p className="px-5 text-[15px] leading-[1.55] text-ink-2">Use this wallet on exchanges, games and other crypto sites. Choose WalletConnect there, then scan its code or paste its link here.</p>
      <AnimatePresence mode="wait" initial={false}>
        {phase === 'starting' ? (
          <motion.div key="wait" exit={{ opacity: 0 }} transition={{ duration: 0.12 }} className="flex justify-center py-14 text-ink-3" aria-busy="true">
            <Spinner size={26} />
          </motion.div>
        ) : phase === 'failed' || phase === 'elsewhere' ? (
          <motion.div key="off" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <Empty
              icon={IconLink}
              title={phase === 'failed' ? 'No connection' : 'Open in another tab'}
              action={
                <Button kind="secondary" size="md" full={false} icon={IconRefresh} onClick={() => connector.start()}>
                  {phase === 'failed' ? 'Try again' : 'Use it here'}
                </Button>
              }
            >
              {phase === 'failed' ? 'Your apps could not be loaded. Check your internet connection.' : 'Another tab with this wallet is answering your apps right now.'}
            </Empty>
          </motion.div>
        ) : apps.length === 0 ? (
          <motion.div key="empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <Empty icon={IconLink} title="No apps connected">
              Apps you connect show up here. You can disconnect them at any time.
            </Empty>
          </motion.div>
        ) : (
          <motion.div key="list" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <Group>
              {apps.map((a) => (
                <Row key={a.topic} leading={<Monogram text={a.peer.name} size={40} />} title={a.peer.name} sub={a.peer.host} chevron onClick={() => setOpen(a.topic)} />
              ))}
            </Group>
            {apps.length > 1 && (
              <Group>
                <Row title="Disconnect all" danger onClick={() => setPanel('leaveAll')} />
              </Group>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      <ScanSheet open={panel === 'scan'} onClose={close} onText={connect} />
      <Sheet open={panel === 'paste'} onClose={close} title="Paste the link">
        <Field label="WalletConnect link" value={text} onChange={setText} placeholder="wc:" mono autoFocus onEnter={() => text.trim() && connect(text)} hint="On the app's page, choose WalletConnect and tap Copy link." />
        <Button className="mt-5" disabled={!text.trim()} onClick={() => connect(text)}>
          Connect
        </Button>
      </Sheet>
      <Sheet open={panel === 'leaveAll'} onClose={close} title="Disconnect all apps?" busy={leaving}>
        <p className="text-[15px] leading-[1.55] text-ink-2">All {apps.length} apps lose the connection to this wallet. Limits you allowed on the blockchain stay until you change them.</p>
        <Button
          kind="danger"
          className="mt-5"
          loading={leaving}
          onClick={async () => {
            setLeaving(true);
            await Promise.all(apps.map((a) => connector.disconnect(a.topic)));
            setLeaving(false);
            close();
          }}
        >
          Disconnect all
        </Button>
      </Sheet>
      <AppSheet app={apps.find((a) => a.topic === open) ?? null} onClose={() => setOpen(null)} />
    </Page>
  );
}

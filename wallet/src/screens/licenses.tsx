import { useEffect, useState } from 'react';
import { useNav, type Paper } from '../app/nav';
import { Button, Group, Page, Row, Skeleton } from '../ui/kit';
import { IconRefresh } from '../ui/icons';

const PAPERS: Record<Paper, string> = { walletconnect: 'WalletConnect', libraries: 'Open-source libraries', 'fonts-and-icons': 'Fonts, icons and network lists' };

export function Licenses() {
  const { back, push } = useNav();
  return (
    <Page title="Licenses" onBack={back} large>
      <Group className="mt-2" note="Portions © 2025 Reown, Inc. All Rights Reserved">
        <Row title={PAPERS.walletconnect} chevron onClick={() => push({ name: 'license', paper: 'walletconnect' })} />
      </Group>
      <Group note="Digamber Wallet itself is free software under the GNU General Public License, version 3.">
        <Row title={PAPERS.libraries} chevron onClick={() => push({ name: 'license', paper: 'libraries' })} />
        <Row title={PAPERS['fonts-and-icons']} chevron onClick={() => push({ name: 'license', paper: 'fonts-and-icons' })} />
      </Group>
    </Page>
  );
}

export function License({ paper }: { paper: Paper }) {
  const { back } = useNav();
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let alive = true;
    setFailed(false);
    fetch(`/licenses/${paper}.txt`, { credentials: 'omit' })
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error('missing'))))
      .then(
        (t) => alive && setText(t),
        () => alive && setFailed(true),
      );
    return () => {
      alive = false;
    };
  }, [paper, tries]);
  return (
    <Page title={PAPERS[paper]} onBack={back} surface="sheet">
      {text !== null ? (
        <div className="whitespace-pre-wrap break-words px-5 pt-2 text-[14px] leading-[1.6] text-ink-2">{text.trim()}</div>
      ) : failed ? (
        <div className="mt-14 px-8 text-center">
          <p className="text-[15px] leading-[1.55] text-ink-2">This text could not be loaded. Check your internet connection.</p>
          <Button kind="secondary" size="md" full={false} icon={IconRefresh} className="mt-4" onClick={() => setTries((n) => n + 1)}>
            Try again
          </Button>
        </div>
      ) : (
        <div className="space-y-3 px-5 pt-3" aria-busy="true">
          {['w-3/4', 'w-full', 'w-11/12', 'w-2/3', 'w-full', 'w-4/5'].map((w, i) => (
            <Skeleton key={i} className={`h-4 ${w}`} />
          ))}
        </div>
      )}
    </Page>
  );
}

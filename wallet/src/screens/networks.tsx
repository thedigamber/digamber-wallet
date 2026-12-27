import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { allNetworks, isBuiltIn, netMatches, network, tokenStandard, type AddedNetwork } from '../chain/networks';
import { askChainId, cleanRpc, cleanSite, goodUrls, hostOf, loadRegistry, registryNetwork, tidyNetwork } from '../chain/registry';
import { readClipboard } from '../app/clipboard';
import { useNav } from '../app/nav';
import { useOwnNets } from '../app/own-nets';
import { Monogram, NetBadge } from '../ui/asset-icon';
import { EndTag } from '../ui/ending';
import { IconPaste, IconPlus, IconSearch, IconTrash } from '../ui/icons';
import { Button, Detail, Field, IconButton, Notice, Page, Sheet, Spinner, Tag, Toggle, cx, useToast } from '../ui/kit';
import { spring } from '../ui/motion';

export function NetworkFacts({ n }: { n: AddedNetwork }) {
  return (
    <div className="divide-y divide-line rounded-2xl bg-raised px-4">
      <Detail label="Chain ID">
        <span className="tnum">{n.chainId}</span>
      </Detail>
      <Detail label="Coin">
        {n.coinName === n.symbol ? n.symbol : `${n.coinName} (${n.symbol})`}
      </Detail>
      <Detail label="Connects through">
        <span className="break-all">{hostOf(n.rpc[0])}</span>
      </Detail>
      {n.explorer && (
        <Detail label="Explorer">
          <span className="break-all">{hostOf(n.explorer)}</span>
        </Detail>
      )}
    </div>
  );
}

function AddSheet({ n, onClose, onDone }: { n: AddedNetwork | null; onClose: () => void; onDone: (n: AddedNetwork) => void }) {
  const own = useOwnNets();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown = useRef<AddedNetwork | null>(n);
  if (n) shown.current = n;
  const x = shown.current;
  useEffect(() => {
    setError(null);
  }, [n]);
  const add = async () => {
    if (!x) return;
    setBusy(true);
    setError(null);
    try {
      const rpc = await goodUrls(x.chainId, x.rpc);
      if (!rpc.length) {
        setError(`${x.name} does not answer right now, so it was not added. Try again later, or add it by hand with another RPC address.`);
        return;
      }
      await own.add({ ...x, rpc });
      onDone(x);
    } catch {
      setError('That did not save. Try again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open={n !== null} onClose={onClose} title={x ? `Add ${x.name}` : ''} busy={busy}>
      {x && (
        <div>
          <div className="flex flex-col items-center pb-4 pt-1">
            <Monogram text={x.name} size={56} />
            {x.test && <Tag className="mt-3">Test network, its coins have no value</Tag>}
          </div>
          <NetworkFacts n={x} />
          {error && (
            <Notice tone="bad" className="mt-3">
              {error}
            </Notice>
          )}
          <Button className="mt-5" loading={busy} onClick={add}>
            Add network
          </Button>
        </div>
      )}
    </Sheet>
  );
}

export function Networks() {
  const nav = useNav();
  const toast = useToast();
  const own = useOwnNets();
  const [q, setQ] = useState('');
  const [tests, setTests] = useState(false);
  const [limit, setLimit] = useState(40);
  const [more, setMore] = useState<AddedNetwork[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [adding, setAdding] = useState<AddedNetwork | null>(null);
  const [removing, setRemoving] = useState<AddedNetwork | null>(null);
  const t = q.trim().toLowerCase();

  useEffect(() => {
    if (!t || more) return;
    let alive = true;
    loadRegistry()
      .then((l) => alive && (setMore(l), setFailed(false)))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [t, more]);
  useEffect(() => setLimit(40), [t, tests]);

  const added = useMemo(() => new Set(own.list.map((x) => x.chainId)), [own.list]);
  const inside = allNetworks().filter((n) => isBuiltIn(n.id) && netMatches(n, t));
  const mine = own.list.filter((n) => !t || `${n.name} ${n.symbol}`.toLowerCase().includes(t) || String(n.chainId) === t);
  const found = useMemo(() => {
    if (!t || !more) return [];
    const score = (n: AddedNetwork) => {
      const name = n.name.toLowerCase();
      return String(n.chainId) === t ? 0 : name === t ? 1 : name.startsWith(t) ? 2 : n.symbol.toLowerCase() === t ? 3 : name.includes(t) ? 4 : n.symbol.toLowerCase().includes(t) ? 5 : 9;
    };
    return more
      .filter((n) => (tests || !n.test || String(n.chainId) === t) && !added.has(n.chainId))
      .map((n) => ({ n, s: score(n) }))
      .filter((x) => x.s < 9)
      .sort((a, b) => a.s - b.s || (b.n.price ? 1 : 0) - (a.n.price ? 1 : 0) || a.n.name.localeCompare(b.n.name))
      .map((x) => x.n);
  }, [t, more, tests, added]);

  const shownInside = t ? inside : inside.slice(0, limit);

  return (
    <Page title="Networks" onBack={nav.back} large surface="sheet">
      <div className="sticky top-[calc(env(safe-area-inset-top)+3.5rem)] z-10 bg-sheet px-5 pb-2.5 pt-1">
        <label className="flex h-12 items-center gap-2.5 rounded-2xl bg-raised px-4">
          <IconSearch size={19} className="text-ink-3" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, coin or chain ID" aria-label="Search networks" autoComplete="off" spellCheck={false} className="h-full min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-ink-3" />
          {q && (
            <button type="button" onClick={() => setQ('')} className="text-[14px] font-semibold text-ink-2">
              Clear
            </button>
          )}
        </label>
      </div>

      {!t && (
        <div className="mx-5 mt-3 rounded-[22px] bg-raised p-4">
          <p className="text-[15.5px] font-semibold tracking-[-0.01em]">Missing a network?</p>
          <p className="mt-1 text-[14px] leading-[1.5] text-ink-2">Search for it above. Thousands of EVM networks can be added with one tap, and any other one by hand.</p>
          <Button size="md" kind="secondary" icon={IconPlus} className="mt-3 bg-sheet" onClick={() => nav.push({ name: 'addNetwork' })}>
            Add by hand
          </Button>
        </div>
      )}

      {mine.length > 0 && (
        <section>
          <h2 className="px-5 pb-1 pt-5 text-[13.5px] font-medium text-ink-3">Added by you</h2>
          {mine.map((n) => (
            <div key={n.chainId} className="flex items-center gap-3.5 py-2 pl-5 pr-3">
              <NetBadge net={String(n.chainId)} size={36} className="ring-0" />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <span className="truncate text-[16px] font-semibold tracking-[-0.01em]">{n.name}</span>
                  {n.test && <Tag>Test</Tag>}
                </span>
                <span className="block text-[13.5px] text-ink-3 tnum">
                  Chain ID {n.chainId}, {n.symbol}
                </span>
              </span>
              <IconButton label={`Remove ${n.name}`} icon={IconTrash} size={42} onClick={() => setRemoving(n)} />
            </div>
          ))}
        </section>
      )}

      {inside.length > 0 && (
        <section>
          <h2 className="px-5 pb-1 pt-5 text-[13.5px] font-medium text-ink-3">{t ? 'In the wallet' : `In the wallet, ${inside.length} networks`}</h2>
          {shownInside.map((n) => (
            <div key={n.id} className="flex items-center gap-3.5 px-5 py-2">
              <NetBadge net={n.id} size={36} className="ring-0" />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <span className="truncate text-[16px] font-semibold tracking-[-0.01em]">{n.name}</span>
                  <EndTag net={n.id} />
                </span>
                <span className="block text-[13.5px] text-ink-3 tnum">{n.family === 'evm' ? `Chain ID ${n.chainId}, ${n.symbol}` : n.coinName === n.name || n.coinName === n.symbol ? n.symbol : `${n.coinName}, ${n.symbol}`}</span>
              </span>
              {tokenStandard(n) && <span className="text-[12.5px] text-ink-3">{tokenStandard(n)}</span>}
            </div>
          ))}
          {shownInside.length < inside.length && (
            <div className="flex justify-center py-3">
              <Button size="sm" kind="secondary" full={false} onClick={() => setLimit((l) => l + 200)}>
                Show all
              </Button>
            </div>
          )}
        </section>
      )}

      {t && (
        <section>
          <div className="flex items-center justify-between gap-3 px-5 pb-1 pt-5">
            <h2 className="flex items-center gap-2 text-[13.5px] font-medium text-ink-3">
              You can add
              {!more && !failed && <Spinner size={13} />}
            </h2>
            <span className="flex items-center gap-2 text-[13px] text-ink-3">
              Test networks
              <Toggle label="Show test networks" on={tests} onChange={setTests} />
            </span>
          </div>
          {found.slice(0, limit).map((n, i) => (
            <motion.div key={n.chainId} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring.soft, delay: Math.min(i, 12) * 0.015 }} className="flex items-center gap-3.5 px-5 py-2">
              <Monogram text={n.name} size={36} />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <span className="truncate text-[16px] font-semibold tracking-[-0.01em]">{n.name}</span>
                  {n.test && <Tag>Test</Tag>}
                </span>
                <span className="block truncate text-[13.5px] text-ink-3 tnum">
                  Chain ID {n.chainId}, {n.symbol}
                </span>
              </span>
              <Button size="sm" kind="secondary" full={false} onClick={() => setAdding(n)} label={`Add ${n.name}`}>
                Add
              </Button>
            </motion.div>
          ))}
          {found.length > limit && (
            <div className="flex justify-center py-3">
              <Button size="sm" kind="secondary" full={false} onClick={() => setLimit((l) => l + 80)}>
                Show more
              </Button>
            </div>
          )}
          {failed && <p className="px-8 py-6 text-center text-[14.5px] text-ink-3">The list of networks did not load. Check your connection.</p>}
          {more && !found.length && (
            <div className="px-8 py-8 text-center">
              <p className="text-[15px] text-ink-3">{inside.length || mine.length ? 'No other network matches.' : `No network matches “${q.trim()}”.`}</p>
              <Button size="sm" kind="secondary" full={false} className="mt-3" onClick={() => nav.push({ name: 'addNetwork' })}>
                Add by hand
              </Button>
            </div>
          )}
        </section>
      )}
      <div className="h-8" />

      <AddSheet
        n={adding}
        onClose={() => setAdding(null)}
        onDone={(n) => {
          setAdding(null);
          toast.show(`${n.name} added`, 'success');
        }}
      />
      <Sheet open={removing !== null} onClose={() => setRemoving(null)} title={removing ? `Remove ${removing.name}?` : ''}>
        <p className="text-[15px] leading-[1.55] text-ink-2">Its coins leave your list. Nothing changes on the network, and you see them again if you add it back.</p>
        <div className="mt-5 space-y-2.5">
          <Button
            kind="danger"
            onClick={async () => {
              const n = removing;
              setRemoving(null);
              if (!n) return;
              await own.remove(n.chainId);
              toast.show(`${n.name} removed`, 'success');
            }}
          >
            Remove
          </Button>
          <Button kind="secondary" onClick={() => setRemoving(null)}>
            Keep it
          </Button>
        </div>
      </Sheet>
    </Page>
  );
}

export function AddNetwork() {
  const nav = useNav();
  const toast = useToast();
  const own = useOwnNets();
  const [rpc, setRpc] = useState('');
  const [name, setName] = useState('');
  const [symbol, setSymbol] = useState('');
  const [explorer, setExplorer] = useState('');
  const [decimals, setDecimals] = useState('18');
  const [chainId, setChainId] = useState<number | null>(null);
  const [asking, setAsking] = useState(false);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const url = cleanRpc(rpc);
  const site = cleanSite(explorer);

  useEffect(() => {
    setChainId(null);
    setTrouble(null);
    if (!url) return;
    let alive = true;
    setAsking(true);
    const timer = window.setTimeout(async () => {
      try {
        const id = await askChainId([url]);
        if (!alive) return;
        setChainId(id);
        if (isBuiltIn(String(id))) {
          setTrouble(`This is ${network(String(id))?.name}, which is already in the wallet.`);
          return;
        }
        const known = await registryNetwork(id);
        if (!alive || !known) return;
        setName((v) => v || known.name);
        setSymbol((v) => v || known.symbol);
        setExplorer((v) => v || known.explorer);
        setDecimals(String(known.decimals));
      } catch {
        if (alive) setTrouble('This address did not answer like a network. Check it and try again.');
      } finally {
        if (alive) setAsking(false);
      }
    }, 450);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      setAsking(false);
    };
  }, [url]);

  const made = url && chainId !== null && !isBuiltIn(String(chainId)) ? tidyNetwork({ chainId, name, symbol, decimals: Number(decimals), explorer: site ?? '', rpc: [url] }) : null;
  const ready = Boolean(made && name.trim() && !trouble && site !== null);

  const save = async () => {
    if (!made || chainId === null) return;
    setSaving(true);
    try {
      const known = await registryNetwork(chainId);
      const test = known?.test ?? /test|devnet|sepolia/i.test(made.name);
      await own.add({ ...made, ...(test ? { test: true } : {}), ...(known?.price && known.symbol === made.symbol ? { price: known.price } : {}) });
      toast.show(`${made.name} added`, 'success');
      nav.back();
    } catch {
      setTrouble('That did not save. Try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Page
      title="Add a network"
      onBack={nav.back}
      large
      footer={
        <Button disabled={!ready} loading={saving} onClick={save}>
          Add network
        </Button>
      }
    >
      <div className="space-y-5 px-5">
        <Field
          label="RPC address"
          value={rpc}
          onChange={(v) => setRpc(v.trim())}
          mono
          placeholder="https://rpc.network.org"
          error={rpc && !url ? 'Use a full address that starts with https.' : trouble}
          hint="The network’s own site lists it."
          trailing={
            asking ? (
              <Spinner size={18} className="text-ink-3" />
            ) : (
              <IconButton
                label="Paste"
                icon={IconPaste}
                size={38}
                onClick={async () => {
                  const t = await readClipboard();
                  if (t) setRpc(t.trim());
                }}
              />
            )
          }
        />
        <div className={cx('flex h-[54px] items-center justify-between rounded-2xl bg-sheet px-4 ring-1 ring-line', chainId === null && 'text-ink-3')}>
          <span className="text-[15.5px] text-ink-2">Chain ID</span>
          <span className="text-[16px] font-semibold tnum">{chainId ?? 'Read from the network'}</span>
        </div>
        <Field label="Network name" value={name} onChange={setName} placeholder="Name" />
        <div className="grid grid-cols-[minmax(0,1fr)_112px] gap-3 [&>div]:min-w-0">
          <Field label="Coin symbol" value={symbol} onChange={(v) => setSymbol(v.slice(0, 12))} placeholder="ETH" />
          <Field label="Decimals" value={decimals} onChange={(v) => setDecimals(v.replace(/\D/g, '').slice(0, 2))} inputMode="numeric" error={decimals && (Number(decimals) < 1 || Number(decimals) > 36) ? '1 to 36' : null} />
        </div>
        <Field label="Explorer (optional)" value={explorer} onChange={setExplorer} mono placeholder="https://scan.network.org" error={site === null ? 'Use an address that starts with https.' : null} />
        <Notice tone="warn">Add only networks you trust. A bad one can show wrong balances. It can never take coins from your other networks without your approval.</Notice>
      </div>
    </Page>
  );
}

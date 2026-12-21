import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { allNatives, assetKey, cleanAsset, isPopular, loadCatalog, type Asset } from '../chain/assets';
import { NETWORKS, network, standardOf } from '../chain/networks';
import { readToken } from '../chain/engine';
import { familiesFor, normalizeAddress } from '../chain/uri';
import { readClipboard } from '../app/clipboard';
import { useHoldings } from '../app/holdings';
import { useNav } from '../app/nav';
import { AssetIcon, NetBadge, needsBadge } from '../ui/asset-icon';
import { IconCheck, IconPaste, IconPlus, IconSearch } from '../ui/icons';
import { Button, Field, IconButton, Notice, Page, Sheet, Spinner, Tag, Toggle, cx, useToast } from '../ui/kit';
import { spring } from '../ui/motion';

const CHIPS = ['all', 'btc', '1', '56', 'sol', 'tron', '137', '8453', '42161', '10', '43114', 'ltc', 'doge'];
const TOKEN_NETS = NETWORKS.filter((n) => n.family !== 'utxo').map((n) => n.id);

function rankOf(a: Asset, q: string): number {
  const s = a.symbol.toLowerCase();
  const n = a.name.toLowerCase();
  let r = s === q ? 0 : s.startsWith(q) ? 1 : n.startsWith(q) ? 2 : s.includes(q) ? 3 : n.includes(q) ? 4 : 9;
  if (r === 9) return 9;
  if (!a.address) r -= 0.5;
  if (isPopular(a)) r -= 0.25;
  return r;
}

function useCatalogs(nets: string[], active: boolean): { assets: Asset[]; loading: boolean } {
  const [state, setState] = useState<{ key: string; assets: Asset[]; loading: boolean }>({ key: '', assets: [], loading: false });
  const key = nets.join(',');
  useEffect(() => {
    if (!active) return;
    let alive = true;
    setState((s) => ({ key, assets: s.key === key ? s.assets : [], loading: true }));
    Promise.all(nets.map((n) => loadCatalog(n))).then((lists) => {
      if (alive) setState({ key, assets: lists.flat(), loading: false });
    });
    return () => {
      alive = false;
    };
  }, [key, active]);
  return state.key === key ? { assets: state.assets, loading: state.loading } : { assets: [], loading: active };
}

function AssetToggleRow({ a, on, onToggle, index }: { a: Asset; on: boolean; onToggle: (on: boolean) => void; index: number }) {
  const n = network(a.net);
  return (
    <motion.div layout="position" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring.soft, delay: Math.min(index, 16) * 0.015 }} className="flex items-center gap-3.5 px-5 py-2.5">
      <AssetIcon asset={a} size={40} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-[16px] font-semibold tracking-[-0.01em]">{a.symbol}</span>
          {n && needsBadge(a) && <Tag>{n.name}</Tag>}
        </span>
        <span className="block truncate text-[13.5px] text-ink-3">{a.name}</span>
      </span>
      <Toggle label={`Show ${a.symbol} on ${n?.name ?? ''}`} on={on} onChange={onToggle} />
    </motion.div>
  );
}

export function Manage() {
  const nav = useNav();
  const h = useHoldings();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [chip, setChip] = useState('all');
  const [limit, setLimit] = useState(60);
  const query = q.trim().toLowerCase();
  const contract = useMemo(() => {
    const t = q.trim();
    const fams = familiesFor(t).filter((f) => f === 'evm' || f === 'sol' || f === 'tron');
    return fams.length ? { text: t, fams } : null;
  }, [q]);
  const nets = chip === 'all' ? TOKEN_NETS : TOKEN_NETS.includes(chip) ? [chip] : [];
  const wantCatalog = Boolean(query) || chip !== 'all';
  const { assets: catalog, loading } = useCatalogs(nets, wantCatalog);
  const enabled = useMemo(() => h.holdings.map((x) => x.asset), [h.holdings]);
  const enabledKeys = useMemo(() => new Set(enabled.map(assetKey)), [enabled]);
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const isOn = (a: Asset) => overrides[assetKey(a)] ?? enabledKeys.has(assetKey(a));
  const toggle = async (a: Asset, on: boolean) => {
    const k = assetKey(a);
    setOverrides((o) => ({ ...o, [k]: on }));
    try {
      await h.setEnabled(cleanAsset(a), on);
    } catch {
      setOverrides((o) => {
        const next = { ...o };
        delete next[k];
        return next;
      });
      toast.show('That did not save. Try again.', 'error');
    }
  };

  const natives = useMemo(() => allNatives(), []);
  const inChip = (a: Asset) => chip === 'all' || a.net === chip;
  const yours = enabled.filter(inChip).filter((a) => !query || rankOf(a, query) < 9);
  const yoursKey = yours.map(assetKey).join('|');

  const results = useMemo(() => {
    const pool = [...natives.filter(inChip), ...catalog];
    const seen = new Set(yours.map(assetKey));
    const out: Asset[] = [];
    if (query) {
      const scored = pool.map((a) => ({ a, r: rankOf(a, query) })).filter((x) => x.r < 9);
      scored.sort((x, y) => x.r - y.r || (network(x.a.net)?.rank ?? 99) - (network(y.a.net)?.rank ?? 99));
      for (const { a } of scored) {
        const k = assetKey(a);
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(a);
        if (out.length >= 120) break;
      }
      return out;
    }
    const list = chip === 'all' ? natives.filter((a) => !seen.has(assetKey(a))) : pool.filter((a) => !seen.has(assetKey(a)));
    if (chip === 'all') return list;
    return list.filter((a) => {
      const k = assetKey(a);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [query, chip, catalog, natives, yoursKey]);

  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setLimit(60);
  }, [query, chip]);

  return (
    <Page title="Manage coins" onBack={nav.back} large surface="sheet" scrollRef={scrollRef}>
      <div className="sticky top-[calc(env(safe-area-inset-top)+3.5rem)] z-10 bg-sheet pb-2 pt-1">
        <div className="px-5">
          <label className="flex h-12 items-center gap-2.5 rounded-2xl bg-raised px-4">
            <IconSearch size={19} className="text-ink-3" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, symbol or contract" aria-label="Search coins" className="h-full min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-ink-3" />
            {q ? (
              <button type="button" onClick={() => setQ('')} className="text-[14px] font-semibold text-ink-2">
                Clear
              </button>
            ) : (
              <IconButton
                label="Paste"
                icon={IconPaste}
                size={36}
                onClick={async () => {
                  const t = await readClipboard();
                  if (t) setQ(t.trim());
                }}
              />
            )}
          </label>
        </div>
        <div className="no-scrollbar mt-2.5 flex gap-2 overflow-x-auto px-5">
          {CHIPS.map((id) => {
            const active = chip === id;
            const n = network(id);
            return (
              <button key={id} type="button" onClick={() => setChip(id)} aria-pressed={active} className={cx('relative inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[14px] font-semibold transition-colors', active ? 'text-cta-ink' : 'bg-raised text-ink-2 hover:bg-sunken')}>
                {active && <motion.span layoutId="chip-pill" transition={spring.ui} className="absolute inset-0 rounded-full bg-cta" />}
                {n && <NetBadge net={id} size={18} className="relative ring-0" />}
                <span className="relative">{id === 'all' ? 'All' : n?.name}</span>
              </button>
            );
          })}
        </div>
      </div>

      {contract && (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="mx-5 mt-3 rounded-2xl bg-raised p-4">
          <p className="text-[14.5px] leading-[1.5] text-ink-2">This looks like a token contract address.</p>
          <Button size="md" kind="primary" className="mt-3" icon={IconPlus} onClick={() => nav.push({ name: 'addToken', net: contract.fams[0] === 'evm' ? (chip !== 'all' && network(chip)?.family === 'evm' ? chip : '1') : contract.fams[0] })}>
            Add it as a custom token
          </Button>
        </motion.div>
      )}

      {yours.length > 0 && (
        <section>
          <h2 className="px-5 pb-1 pt-4 text-[13.5px] font-medium text-ink-3">On your list</h2>
          {yours.map((a, i) => (
            <AssetToggleRow key={assetKey(a)} a={a} index={i} on={isOn(a)} onToggle={(on) => toggle(a, on)} />
          ))}
        </section>
      )}

      <section>
        <h2 className="flex items-center gap-2 px-5 pb-1 pt-5 text-[13.5px] font-medium text-ink-3">
          {query ? 'Results' : chip === 'all' ? 'More networks' : `All ${network(chip)?.name ?? ''} coins`}
          {loading && <Spinner size={13} />}
        </h2>
        {results.slice(0, limit).map((a, i) => (
          <AssetToggleRow key={assetKey(a)} a={a} index={i} on={isOn(a)} onToggle={(on) => toggle(a, on)} />
        ))}
        {results.length > limit && (
          <div className="flex justify-center py-3">
            <Button size="sm" kind="secondary" full={false} onClick={() => setLimit((l) => l + 120)}>
              Show more
            </Button>
          </div>
        )}
        {!loading && query && results.length === 0 && yours.length === 0 && <p className="px-8 py-10 text-center text-[15px] text-ink-3">No coins match “{q.trim()}”.</p>}
      </section>

      <div className="mx-5 mt-6 rounded-[22px] bg-raised p-4">
        <p className="text-[15px] font-semibold">Can’t find a token?</p>
        <p className="mt-1 text-[14px] leading-[1.5] text-ink-3">Add it with its contract address. It works for EVM networks, Solana and TRON.</p>
        <Button size="md" kind="secondary" className="mt-3 bg-sheet" icon={IconPlus} onClick={() => nav.push({ name: 'addToken' })}>
          Add a custom token
        </Button>
      </div>
    </Page>
  );
}

export function AddToken({ net: initialNet }: { net?: string }) {
  const nav = useNav();
  const h = useHoldings();
  const toast = useToast();
  const [net, setNet] = useState(initialNet && TOKEN_NETS.includes(initialNet) ? initialNet : '1');
  const [picker, setPicker] = useState(false);
  const [addr, setAddr] = useState('');
  const [found, setFound] = useState<Asset | null>(null);
  const [symbol, setSymbol] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const n = network(net);
  const valid = normalizeAddress(net, addr);

  useEffect(() => {
    setFound(null);
    setError(null);
    if (!valid) return;
    let alive = true;
    setBusy(true);
    const t = window.setTimeout(async () => {
      try {
        const cat = (await loadCatalog(net)).find((a) => assetKey(a) === assetKey({ net, address: valid }));
        const a = cat ? { ...cat } : await readToken(net, valid);
        if (!alive) return;
        setFound(a);
        setSymbol(a.symbol);
        setName(a.name);
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : 'This token could not be read.');
      } finally {
        if (alive) setBusy(false);
      }
    }, 350);
    return () => {
      alive = false;
      window.clearTimeout(t);
      setBusy(false);
    };
  }, [valid, net]);

  const already = found ? h.isEnabled(found) : false;
  const add = async () => {
    if (!found) return;
    const sym = symbol.replace(/[^\p{L}\p{N} ._$-]/gu, '').trim().slice(0, 16);
    if (!sym) {
      setError('Enter a symbol for this token.');
      return;
    }
    await h.setEnabled(cleanAsset({ ...found, symbol: sym, name: name.trim().slice(0, 48) || sym }), true);
    toast.show(`${sym} added`, 'success');
    nav.back();
  };

  return (
    <Page
      title="Add a custom token"
      onBack={nav.back}
      large
      footer={
        <Button disabled={!found || already} onClick={add}>
          {already ? 'Already on your list' : 'Add token'}
        </Button>
      }
    >
      <div className="space-y-5 px-5">
        <div>
          <p className="mb-2 px-1 text-[14px] font-medium text-ink-2">Network</p>
          <button type="button" onClick={() => setPicker(true)} className="flex h-[54px] w-full items-center gap-3 rounded-2xl bg-sheet px-4 text-left ring-1 ring-line hover:ring-line-strong">
            <NetBadge net={net} size={26} className="ring-0" />
            <span className="flex-1 text-[16px] font-medium">{n?.name}</span>
            <span className="text-[13px] text-ink-3">{n ? standardOf(n) : ''}</span>
          </button>
        </div>
        <Field
          label="Contract address"
          value={addr}
          onChange={(v) => setAddr(v.trim())}
          mono
          placeholder={n?.family === 'sol' ? 'Mint address' : n?.family === 'tron' ? 'T...' : '0x...'}
          error={addr && !valid ? `This is not a ${n?.name} contract address.` : error}
          trailing={
            <IconButton
              label="Paste"
              icon={IconPaste}
              size={38}
              onClick={async () => {
                const t = await readClipboard();
                if (t) setAddr(t.trim());
              }}
            />
          }
        />
        <AnimatePresence mode="wait">
          {busy && (
            <motion.div key="b" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex items-center gap-2 px-1 text-[14px] text-ink-3">
              <Spinner size={16} />
              Reading the token
            </motion.div>
          )}
          {found && !busy && (
            <motion.div key="f" initial={{ opacity: 0, y: 10, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0 }} transition={spring.soft} className="rounded-[22px] bg-sheet p-4 ring-1 ring-line">
              <div className="flex items-center gap-3">
                <AssetIcon asset={{ ...found, symbol: symbol || found.symbol }} size={44} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[17px] font-semibold">{symbol || found.symbol}</p>
                  <p className="truncate text-[13.5px] text-ink-3">
                    {found.decimals} decimals on {n?.name}
                  </p>
                </div>
                {already && <IconCheck size={20} className="text-up" />}
              </div>
              {found.custom && (
                <div className="mt-4 grid grid-cols-2 gap-3">
                  <Field label="Symbol" value={symbol} onChange={setSymbol} />
                  <Field label="Name" value={name} onChange={setName} />
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
        <Notice tone="warn">Anyone can create a token and give it any name, including fake copies of real coins. Add only tokens you trust.</Notice>
      </div>
      <Sheet open={picker} onClose={() => setPicker(false)} title="Network">
        <div className="space-y-0.5">
          {TOKEN_NETS.map((id) => {
            const x = network(id);
            if (!x) return null;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setNet(id);
                  setPicker(false);
                }}
                className="flex h-[52px] w-full items-center gap-3 rounded-2xl px-3 text-left hover:bg-raised"
              >
                <NetBadge net={id} size={28} className="ring-0" />
                <span className="flex-1 text-[16px] font-medium">{x.name}</span>
                {id === net && <IconCheck size={18} className="text-up" />}
              </button>
            );
          })}
        </div>
      </Sheet>
    </Page>
  );
}


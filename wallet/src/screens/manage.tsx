import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { CATALOG_NETS, allNatives, assetKey, cleanAsset, loadCatalog, type Asset } from '../chain/assets';
import { isClosed } from '../chain/ending';
import { network, tokenStandard } from '../chain/networks';
import { readToken } from '../chain/engine';
import { canAddTokens, netsForToken, tokenIdOf, tokenWords } from '../chain/token-id';
import { inWords } from '../chain/types';
import { readClipboard } from '../app/clipboard';
import { useHoldings } from '../app/holdings';
import { useNav } from '../app/nav';
import { useWallet } from '../app/store';
import { AssetIcon, NetBadge, needsBadge } from '../ui/asset-icon';
import { rankCoin, useCatalogs } from '../ui/coin-find';
import { EndTag } from '../ui/ending';
import { IconCheck, IconChevron, IconDown, IconLayers, IconPaste, IconPlus, IconSearch } from '../ui/icons';
import { Button, Field, IconButton, Notice, Page, Spinner, Tag, Toggle, cx, useToast } from '../ui/kit';
import { spring } from '../ui/motion';
import { NetworkSheet, TOP_NETS } from './coin-picker';

function AssetToggleRow({ a, on, onToggle, index }: { a: Asset; on: boolean; onToggle: (on: boolean) => void; index: number }) {
  const n = network(a.net);
  return (
    <motion.div layout="position" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring.soft, delay: Math.min(index, 16) * 0.015 }} className="flex items-center gap-3.5 px-5 py-2.5">
      <AssetIcon asset={a} size={40} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-[16px] font-semibold tracking-[-0.01em]">{a.symbol}</span>
          {n && needsBadge(a) && <Tag>{n.name}</Tag>}
          <EndTag net={a.net} short />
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
  const [sheet, setSheet] = useState(false);
  const contract = useMemo(() => netsForToken(q, chip === 'all' ? null : chip)[0] ?? null, [q, chip]);
  const nets = useMemo(() => (chip === 'all' ? [...CATALOG_NETS].filter((n) => !isClosed(n)) : CATALOG_NETS.has(chip) ? [chip] : []), [chip]);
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

  const { prefs, config } = useWallet();
  const natives = useMemo(() => allNatives(), [prefs.ownNets, config]);
  const chips = chip !== 'all' && !TOP_NETS.includes(chip) ? [chip, ...TOP_NETS] : TOP_NETS;
  const inChip = (a: Asset) => chip === 'all' || a.net === chip;
  const yours = enabled.filter(inChip).filter((a) => !query || rankCoin(a, query) < 9);
  const yoursKey = yours.map(assetKey).join('|');

  const results = useMemo(() => {
    const pool = [...natives.filter(inChip), ...catalog];
    const seen = new Set(yours.map(assetKey));
    const out: Asset[] = [];
    if (query) {
      const scored = pool.map((a) => ({ a, r: rankCoin(a, query) })).filter((x) => x.r < 9);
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
          <button type="button" onClick={() => setChip('all')} aria-pressed={chip === 'all'} className={cx('inline-flex h-9 shrink-0 items-center rounded-full px-3.5 text-[14px] font-semibold transition-colors', chip === 'all' ? 'bg-cta text-cta-ink' : 'bg-raised text-ink-2 hover:bg-sunken')}>
            All
          </button>
          <button type="button" onClick={() => setSheet(true)} className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full bg-raised px-3.5 text-[14px] font-semibold text-ink-2 hover:bg-sunken">
            Networks
            <IconDown size={15} strokeWidth={2.2} />
          </button>
          {chips.map((id) => {
            const active = chip === id;
            return (
              <button key={id} type="button" onClick={() => setChip(active ? 'all' : id)} aria-pressed={active} aria-label={network(id)?.name} className={cx('inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-[14px] font-semibold transition-colors', active ? 'bg-cta text-cta-ink' : 'bg-raised text-ink-2 hover:bg-sunken')}>
                <NetBadge net={id} size={19} className="ring-0" />
                {active && <span>{network(id)?.name}</span>}
              </button>
            );
          })}
        </div>
      </div>

      {contract && (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="mx-5 mt-3 rounded-2xl bg-raised p-4">
          <p className="text-[14.5px] leading-[1.5] text-ink-2">This looks like a token contract address.</p>
          <Button size="md" kind="primary" className="mt-3" icon={IconPlus} onClick={() => nav.push({ name: 'addToken', net: contract, address: q.trim() })}>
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
        {!loading && query && !contract && results.length === 0 && yours.length === 0 && <p className="break-words px-8 py-10 text-center text-[15px] text-ink-3">No coins match “{q.trim().slice(0, 60)}”.</p>}
      </section>

      <div className="mx-5 mt-6 rounded-[22px] bg-raised p-4">
        <p className="text-[15px] font-semibold">Can’t find a token?</p>
        <p className="mt-1 text-[14px] leading-[1.5] text-ink-3">Add it with its contract address, on any network that has tokens.</p>
        <Button size="md" kind="secondary" className="mt-3 bg-sheet" icon={IconPlus} onClick={() => nav.push({ name: 'addToken' })}>
          Add a custom token
        </Button>
      </div>
      <button type="button" onClick={() => nav.push({ name: 'networks' })} className="mx-5 mt-3 flex w-[calc(100%-2.5rem)] items-center gap-3.5 rounded-[22px] bg-raised p-4 text-left">
        <IconLayers size={21} className="shrink-0 text-ink-2" />
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold">Networks</span>
          <span className="mt-0.5 block text-[14px] text-ink-3">See all networks or add a new one</span>
        </span>
        <IconChevron size={18} className="shrink-0 text-ink-3" />
      </button>
      <NetworkSheet
        open={sheet}
        onClose={() => setSheet(false)}
        value={chip === 'all' ? null : chip}
        all
        onPick={(id) => {
          setSheet(false);
          setChip(id ?? 'all');
        }}
      />
    </Page>
  );
}

export function AddToken({ net: initialNet, address: initialAddress }: { net?: string; address?: string }) {
  const nav = useNav();
  const h = useHoldings();
  const toast = useToast();
  const [net, setNet] = useState(initialNet && canAddTokens(initialNet) ? initialNet : '1');
  const [picker, setPicker] = useState(false);
  const [addr, setAddr] = useState(initialAddress ?? '');
  const [found, setFound] = useState<Asset | null>(null);
  const [symbol, setSymbol] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const n = network(net);
  const valid = tokenIdOf(net, addr);
  const words = tokenWords(net);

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
        if (alive) setError(inWords(e, 'This token could not be read.'));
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
            <span className="text-[13px] text-ink-3">{n ? tokenStandard(n) : ''}</span>
          </button>
        </div>
        <Field
          label={words.label}
          value={addr}
          onChange={(v) => setAddr(v.trim())}
          mono
          placeholder={words.sample}
          error={addr && !valid ? `This is not how a token is written on ${n?.name}.` : error}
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
      <NetworkSheet
        open={picker}
        onClose={() => setPicker(false)}
        value={net}
        only={canAddTokens}
        onPick={(id) => {
          if (id) setNet(id);
          setPicker(false);
        }}
      />
    </Page>
  );
}


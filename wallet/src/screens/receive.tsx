import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { allNatives, assetKey, logoPath, type Asset } from '../chain/assets';
import { network, standardOf } from '../chain/networks';
import { copyText } from '../app/clipboard';
import { useHoldings } from '../app/holdings';
import { useNav } from '../app/nav';
import { useWallet } from '../app/store';
import { AssetIcon, NetBadge, needsBadge } from '../ui/asset-icon';
import { IconCopy, IconSearch, IconShare } from '../ui/icons';
import { Button, Notice, Page, Tag, useToast } from '../ui/kit';
import { haptic, spring } from '../ui/motion';
import { Qr } from '../ui/qr';

function matches(a: Asset, q: string): boolean {
  const t = q.trim().toLowerCase();
  if (!t) return true;
  return a.symbol.toLowerCase().includes(t) || a.name.toLowerCase().includes(t) || (network(a.net)?.name.toLowerCase().includes(t) ?? false);
}

function PickRow({ a, i, onPick }: { a: Asset; i: number; onPick: (a: Asset) => void }) {
  const n = network(a.net);
  return (
    <motion.button
      type="button"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...spring.soft, delay: Math.min(i, 14) * 0.02 }}
      whileTap={{ scale: 0.985 }}
      onClick={() => onPick(a)}
      className="flex w-full items-center gap-3.5 px-5 py-3 text-left active:bg-raised"
    >
      <AssetIcon asset={a} size={40} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-[16px] font-semibold">{a.symbol}</span>
          {n && needsBadge(a) && <Tag>{n.name}</Tag>}
        </span>
        <span className="block truncate text-[13.5px] text-ink-3">{a.address ? a.name : n?.name}</span>
      </span>
    </motion.button>
  );
}

function PickList({ onPick }: { onPick: (a: Asset) => void }) {
  const h = useHoldings();
  const [q, setQ] = useState('');
  const mine = h.holdings.map((x) => x.asset).filter((a) => matches(a, q));
  const keys = new Set(h.holdings.map((x) => x.key));
  const rest = allNatives()
    .filter((a) => !keys.has(assetKey(a)))
    .filter((a) => matches(a, q));
  return (
    <>
      <div className="sticky top-[calc(env(safe-area-inset-top)+3.5rem)] z-10 bg-sheet px-5 pb-2 pt-1">
        <label className="flex h-12 items-center gap-2.5 rounded-2xl bg-raised px-4">
          <IconSearch size={19} className="text-ink-3" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search coins and networks" aria-label="Search coins and networks" className="h-full flex-1 bg-transparent text-[16px] outline-none placeholder:text-ink-3" />
        </label>
      </div>
      {mine.length > 0 && <h2 className="px-5 pb-1 pt-3 text-[13.5px] font-medium text-ink-3">Your coins</h2>}
      {mine.map((a, i) => (
        <PickRow key={assetKey(a)} a={a} i={i} onPick={onPick} />
      ))}
      {rest.length > 0 && <h2 className="px-5 pb-1 pt-5 text-[13.5px] font-medium text-ink-3">More networks</h2>}
      {rest.map((a, i) => (
        <PickRow key={assetKey(a)} a={a} i={i + mine.length} onPick={onPick} />
      ))}
    </>
  );
}

function Card({ asset, address }: { asset: Asset; address: string }) {
  const n = network(asset.net);
  const logo = logoPath(asset);
  return (
    <motion.div
      key={assetKey(asset)}
      initial={{ opacity: 0, rotateY: -24, scale: 0.94, y: 18 }}
      animate={{ opacity: 1, rotateY: 0, scale: 1, y: 0 }}
      exit={{ opacity: 0, rotateY: 24, scale: 0.94 }}
      transition={spring.soft}
      style={{ transformPerspective: 900 }}
      className="mx-auto w-full max-w-[340px] rounded-[30px] bg-white p-5 text-[#0a0e17] shadow-[0_1px_2px_rgb(0_0_0/0.06),0_24px_60px_-20px_rgb(0_0_0/0.35)] ring-1 ring-black/5"
    >
      <div className="flex items-center gap-3">
        <AssetIcon asset={asset} size={38} />
        <div className="min-w-0">
          <p className="truncate text-[16px] font-semibold">{asset.symbol}</p>
          <p className="truncate text-[13px] text-[#6b7280]">{n ? `${n.name}${asset.address ? ` ${standardOf(n)}` : ''}` : ''}</p>
        </div>
      </div>
      <div className="mt-4 flex justify-center">
        <Qr text={address} size={248} label={`QR code of your ${asset.symbol} address`} logo={logo} />
      </div>
      <p className="mono-addr mt-4 text-center text-[14px] leading-[1.55] text-[#0a0e17]">{address}</p>
    </motion.div>
  );
}

export function Receive({ asset: initial }: { asset?: Asset }) {
  const nav = useNav();
  const { addressOf } = useWallet();
  const toast = useToast();
  const [asset, setAsset] = useState<Asset | null>(initial ?? null);
  const address = asset ? addressOf(asset.net) : null;
  const n = asset ? network(asset.net) : null;
  const evmCount = useMemo(() => allNatives().filter((a) => network(a.net)?.family === 'evm').length, []);

  if (!asset || !address || !n) {
    return (
      <Page title="Receive" onBack={nav.back} large surface="sheet">
        <PickList onPick={setAsset} />
      </Page>
    );
  }

  const copy = async () => {
    const ok = await copyText(address);
    haptic(ok ? 'tick' : 'error');
    toast.show(ok ? 'Address copied' : 'Copy failed', ok ? 'success' : 'error');
  };
  const share = async () => {
    try {
      if (navigator.share) {
        await navigator.share({ text: address });
        return;
      }
    } catch {
      return;
    }
    copy();
  };

  return (
    <Page title={`Receive ${asset.symbol}`} onBack={initial ? nav.back : () => setAsset(null)} surface="canvas">
      <div className="px-5 pt-2">
        <AnimatePresence mode="wait">
          <Card key={assetKey(asset)} asset={asset} address={address} />
        </AnimatePresence>
        <div className="mx-auto mt-5 grid max-w-[340px] grid-cols-2 gap-2.5">
          <Button icon={IconCopy} size="md" onClick={copy}>
            Copy
          </Button>
          <Button icon={IconShare} size="md" kind="secondary" className="bg-sheet" onClick={share}>
            Share
          </Button>
        </div>
        <div className="mx-auto mt-5 max-w-[340px]">
          <Notice>
            Send only {asset.symbol} on {n.name} to this address.
            {n.family === 'evm' && ` The same address also works on the other ${evmCount - 1} EVM networks in this wallet.`}
          </Notice>
        </div>
        {!initial && (
          <div className="mt-4 flex justify-center">
            <button type="button" onClick={() => setAsset(null)} className="inline-flex h-11 items-center gap-2 rounded-full px-4 text-[15px] font-semibold text-ink-2 hover:bg-raised">
              <NetBadge net={asset.net} size={20} className="ring-0" />
              Pick another coin
            </button>
          </div>
        )}
      </div>
    </Page>
  );
}

import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { allNatives, assetKey, logoPath, type Asset } from '../chain/assets';
import { network, standardOf } from '../chain/networks';
import { copyText } from '../app/clipboard';
import { useHoldings } from '../app/holdings';
import { useNav } from '../app/nav';
import { useWallet } from '../app/store';
import { AssetIcon, NetBadge } from '../ui/asset-icon';
import { CoinRow, CoinSearch, ListTitle, coinMatches } from '../ui/coin-row';
import { IconCopy, IconShare } from '../ui/icons';
import { Button, Notice, Page, useToast } from '../ui/kit';
import { haptic, spring } from '../ui/motion';
import { Qr } from '../ui/qr';

function PickList({ onPick }: { onPick: (a: Asset) => void }) {
  const h = useHoldings();
  const [q, setQ] = useState('');
  const mine = h.holdings.map((x) => x.asset).filter((a) => coinMatches(a, q));
  const keys = new Set(h.holdings.map((x) => x.key));
  const rest = allNatives().filter((a) => !keys.has(assetKey(a)) && coinMatches(a, q));
  return (
    <>
      <CoinSearch value={q} onChange={setQ} />
      {mine.length > 0 && <ListTitle>Your coins</ListTitle>}
      {mine.map((a, i) => (
        <CoinRow key={assetKey(a)} asset={a} i={i} onPick={onPick} />
      ))}
      {rest.length > 0 && <ListTitle>More networks</ListTitle>}
      {rest.map((a, i) => (
        <CoinRow key={assetKey(a)} asset={a} i={i + mine.length} onPick={onPick} />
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

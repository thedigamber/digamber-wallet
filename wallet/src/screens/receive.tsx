import { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { allNatives, assetKey, logoPath, nativeOf, type Asset } from '../chain/assets';
import { isClosed, mayGrow } from '../chain/ending';
import { formatAmount } from '../chain/format';
import { needsOpening, openToken, openingOf, type Opening } from '../chain/more/open';
import { fullName, isAdded, netIcon, network, type Network } from '../chain/networks';
import { inWords } from '../chain/types';
import { copyText } from '../app/clipboard';
import { useHoldings } from '../app/holdings';
import { useNav } from '../app/nav';
import { useWallet } from '../app/store';
import { AssetIcon, NetBadge } from '../ui/asset-icon';
import { CoinRow, CoinSearch, ListTitle, coinMatches } from '../ui/coin-row';
import { EndingNote } from '../ui/ending';
import { IconCopy, IconShare } from '../ui/icons';
import { Button, HoldButton, Notice, Page, Spinner, useToast } from '../ui/kit';
import { haptic, spring } from '../ui/motion';
import { Qr } from '../ui/qr';

function PickList({ onPick }: { onPick: (a: Asset) => void }) {
  const h = useHoldings();
  const [q, setQ] = useState('');
  const mine = h.holdings.map((x) => x.asset).filter((a) => !isClosed(a.net) && coinMatches(a, q));
  const keys = new Set(h.holdings.map((x) => x.key));
  const rest = allNatives().filter((a) => mayGrow(a.net) && !keys.has(assetKey(a)) && coinMatches(a, q));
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
  const logo = logoPath(asset) ?? (isAdded(asset.net) ? null : netIcon(asset.net));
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
          <p className="truncate text-[13px] text-[#6b7280]">{n ? (asset.address ? fullName(n) : n.name) : ''}</p>
        </div>
      </div>
      <div className="mt-4 flex justify-center">
        <Qr text={address} size={248} label={`QR code of your ${asset.symbol} address`} logo={logo} />
      </div>
      <p className="mono-addr mt-4 text-balance text-center text-[14px] leading-[1.55] text-[#0a0e17]">{address}</p>
    </motion.div>
  );
}

function firstPayment(n: Network, a: Asset): string | null {
  if (a.address) return null;
  if (n.id === 'xrp') return 'The XRP Ledger opens a new address with its first 1 XRP and keeps that 1 XRP there. Send at least 1 XRP the first time.';
  if (n.id === 'xlm') return 'Stellar opens a new address with its first 1 XLM and keeps that 1 XLM there. Send at least 1 XLM the first time.';
  if (n.id === 'algo') return 'Algorand keeps 0.1 ALGO in every wallet, so send more than that the first time.';
  if (n.family === 'polkadot') return `Send at least ${formatAmount(n.least, n.decimals, { max: 8 })} ${n.symbol}. The network drops smaller balances.`;
  return null;
}

function TurnOn({ asset, state, onDone }: { asset: Asset; state: Opening; onDone: () => void }) {
  const { session, addressOf } = useWallet();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const n = network(asset.net);
  const coin = nativeOf(asset.net);
  const holds = `${formatAmount(state.holds, coin.decimals, { max: 4 })} ${coin.symbol}`;
  const go = async () => {
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      await openToken(session, asset, addressOf(asset.net) ?? '');
      haptic('success');
      onDone();
    } catch (e) {
      setError(inWords(e, 'That did not go through. Try again.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mx-auto w-full max-w-[340px] rounded-[28px] bg-sheet p-5">
      <AssetIcon asset={asset} size={46} />
      <h2 className="mt-4 text-[20px] font-semibold tracking-[-0.015em]">Turn on {asset.symbol} first</h2>
      <p className="mt-1.5 text-[15px] leading-[1.55] text-ink-2">
        {n?.name} asks every wallet to accept a token before it can receive it. This costs a tiny network fee once, and {holds} is set aside while you hold {asset.symbol}.
      </p>
      {!state.ready && (
        <Notice tone="warn" className="mt-4">
          You need a little more {coin.symbol} for this. Receive some {coin.symbol} first.
        </Notice>
      )}
      {error && (
        <Notice tone="bad" className="mt-4">
          {error}
        </Notice>
      )}
      <HoldButton className="mt-5" disabled={!state.ready} loading={busy} busyText="Turning on" onDone={go}>
        Hold to turn on
      </HoldButton>
    </div>
  );
}

export function Receive({ asset: initial }: { asset?: Asset }) {
  const nav = useNav();
  const { addressOf, config } = useWallet();
  const toast = useToast();
  const [asset, setAsset] = useState<Asset | null>(initial ?? null);
  const address = asset ? addressOf(asset.net) : null;
  const n = asset ? network(asset.net) : null;
  const evmCount = useMemo(() => allNatives().filter((a) => network(a.net)?.family === 'evm').length, [config]);
  const [opening, setOpening] = useState<Opening | null>(null);
  const [unknown, setUnknown] = useState(false);
  const gated = asset !== null && needsOpening(asset);
  const look = useCallback(() => {
    if (!asset || !address || !needsOpening(asset)) return;
    setUnknown(false);
    openingOf(asset, address)
      .then(setOpening)
      .catch(() => setUnknown(true));
  }, [asset, address]);
  useEffect(() => {
    setOpening(null);
    look();
  }, [look]);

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
        {gated && !opening && !unknown && (
          <div className="flex h-72 items-center justify-center text-ink-3">
            <Spinner size={24} />
          </div>
        )}
        {gated && opening && !opening.open && <TurnOn asset={asset} state={opening} onDone={() => setOpening({ ...opening, open: true })} />}
        {gated && unknown && (
          <div className="mx-auto mb-4 max-w-[340px]">
            <Notice tone="warn">
              The network did not answer, so the wallet could not check if {asset.symbol} is turned on here.
              <button type="button" onClick={look} className="mt-1 block font-semibold underline">
                Check again
              </button>
            </Notice>
          </div>
        )}
        <EndingNote net={asset.net} className="mx-auto mb-4 max-w-[340px]" />
        {!isClosed(asset.net) && (!gated || opening?.open || unknown) && (
          <>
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
                {n.memo && ` If an exchange asks for a ${n.memo === 'tag' ? 'destination tag' : n.memo}, leave it empty. This wallet does not need one.`}
              </Notice>
              {firstPayment(n, asset) && (
                <Notice tone="warn" className="mt-2.5">
                  {firstPayment(n, asset)}
                </Notice>
              )}
            </div>
          </>
        )}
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

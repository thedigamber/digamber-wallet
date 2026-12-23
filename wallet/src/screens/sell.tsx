import { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { networkOf, sameAsset, type Asset } from '../chain/assets';
import { formatAmount } from '../chain/format';
import { useHoldings } from '../app/holdings';
import { useNav } from '../app/nav';
import { useWallet } from '../app/store';
import { countryName, type Market, type Speed } from '../ramp/market';
import { openBeside, payInside, paysInside } from '../ramp/open';
import { sellChoices, sellable, type SellChoice } from '../ramp/sell';
import { inSentence, listed } from '../ramp/text';
import { useRamp } from '../ramp/use';
import { AssetIcon, CompanyMark, NetBadge } from '../ui/asset-icon';
import { CoinRow, CoinSearch, ListTitle, coinMatches } from '../ui/coin-row';
import { IconExternal, IconSend } from '../ui/icons';
import { Button, Notice, Page, Sheet, Skeleton } from '../ui/kit';
import { haptic, spring } from '../ui/motion';
import { ListSkeleton, RampClosed, RampTrouble } from './buy';

const SPEED: Record<Speed, string> = { 1: 'In minutes', 2: 'Same day', 3: '1 to 3 days' };

export function Sell() {
  const { back, push } = useNav();
  const { prefs } = useWallet();
  const h = useHoldings();
  const { info, failed, retry } = useRamp();
  const [q, setQ] = useState('');
  const coins = useMemo(() => (info?.market ? sellable(info.market) : []), [info]);
  const open = (a: Asset) => {
    haptic('tick');
    push({ name: 'sell', coin: a });
  };
  const held = new Map(h.holdings.filter((x) => x.raw > 0n).map((x) => [x.key, x]));
  const match = coins.filter((c) => coinMatches(c.asset, q));
  const mine = match.filter((c) => held.has(c.key)).sort((a, b) => (held.get(b.key)?.usd ?? 0) - (held.get(a.key)?.usd ?? 0));
  const rest = match.filter((c) => !held.has(c.key));
  return (
    <Page title="Sell" onBack={back} large surface="sheet">
      {failed && !info ? (
        <RampTrouble onRetry={retry} />
      ) : !info ? (
        <ListSkeleton />
      ) : !coins.length ? (
        <RampClosed country={info.country} side="sell" />
      ) : (
        <>
          <CoinSearch value={q} onChange={setQ} />
          {mine.length > 0 && <ListTitle>Your coins</ListTitle>}
          {mine.map((c, i) => (
            <CoinRow
              key={c.key}
              asset={c.asset}
              i={i}
              onPick={open}
              trailing={<span className="shrink-0 text-right text-[15px] font-semibold tnum">{prefs.hideBalance ? '••••' : formatAmount(held.get(c.key)?.raw ?? 0n, c.asset.decimals, { max: 6 })}</span>}
            />
          ))}
          {rest.length > 0 && <ListTitle>{mine.length > 0 ? 'Other coins' : 'Coins you can sell'}</ListTitle>}
          {rest.map((c, i) => (
            <CoinRow key={c.key} asset={c.asset} i={i + mine.length} onPick={open} />
          ))}
          {!match.length && <p className="px-8 py-12 text-center text-[15px] leading-[1.55] text-ink-3">No coin called “{q.trim()}” can be sold here.</p>}
        </>
      )}
    </Page>
  );
}

function SellSheet({ choice, asset, onSend }: { choice: SellChoice; asset: Asset; onSend: () => void }) {
  const net = networkOf(asset);
  const inside = paysInside();
  const [stage, setStage] = useState<'review' | 'open'>('review');
  const steps = [
    choice.pick ? `Choose ${asset.symbol} on ${net.name} on their page.` : null,
    `Enter how much ${asset.symbol} to sell, and where the money should go.`,
    `${choice.name} gives you an address. Come back here and send the ${asset.symbol} to it.`,
  ].filter((x): x is string => x !== null);
  const go = async () => {
    haptic('tick');
    setStage('open');
    const end = await payInside({ url: choice.url, name: choice.name, address: '', fill: null });
    if (end === 'failed') window.open(choice.url, '_blank', 'noopener,noreferrer');
  };
  return (
    <div>
      <div className="flex items-center gap-3 rounded-2xl bg-raised p-4">
        <AssetIcon asset={asset} size={40} />
        <div className="min-w-0 flex-1">
          <p className="text-[16px] font-semibold">{asset.symbol}</p>
          <p className="mt-0.5 flex items-center gap-1.5 text-[13.5px] text-ink-3">
            <NetBadge net={net.id} size={15} className="ring-0" />
            {net.name}
          </p>
        </div>
      </div>
      <ol className="mt-5 space-y-3.5">
        {steps.map((x, i) => (
          <li key={x} className="flex gap-3.5">
            <span className="mt-px inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-raised text-[13px] font-semibold tnum">{i + 1}</span>
            <span className="min-w-0 flex-1 text-[15px] leading-[1.55] text-ink-2">{x}</span>
          </li>
        ))}
      </ol>
      {inside ? (
        <Button className="mt-6" kind={stage === 'open' ? 'secondary' : undefined} onClick={go}>
          {stage === 'open' ? `Open ${choice.name} again` : `Continue to ${choice.name}`}
        </Button>
      ) : (
        <motion.a
          href={choice.url}
          target="_blank"
          rel="noopener noreferrer"
          whileTap={{ scale: 0.97 }}
          transition={spring.tap}
          onClick={(e) => {
            haptic('tick');
            if (openBeside(choice.url)) e.preventDefault();
            setStage('open');
          }}
          className={`mt-6 inline-flex h-[54px] w-full items-center justify-center gap-2 whitespace-nowrap rounded-full px-4 text-[16.5px] font-semibold tracking-[-0.005em] max-[350px]:text-[15.5px] ${stage === 'open' ? 'bg-raised text-ink' : 'bg-cta text-cta-ink'}`}
        >
          {stage === 'open' ? `Open ${choice.name} again` : `Continue to ${choice.name}`}
          <IconExternal size={18} strokeWidth={2} />
        </motion.a>
      )}
      <Button kind={stage === 'open' ? undefined : 'secondary'} className="mt-2.5" icon={IconSend} onClick={onSend}>
        Send {asset.symbol}
      </Button>
      <p className="mx-auto mt-4 max-w-[42ch] text-center text-[13px] leading-[1.5] text-ink-3">The money comes from {choice.name}. The first time, they check your ID.</p>
    </div>
  );
}

function Choices({ market, asset, id }: { market: Market; asset: Asset; id: string }) {
  const { push } = useNav();
  const h = useHoldings();
  const { prefs } = useWallet();
  const choices = useMemo(() => sellChoices(market, id), [market, id]);
  const [chosen, setChosen] = useState<SellChoice | null>(null);
  const [opened, setOpened] = useState(false);
  return (
    <div className="px-5">
      <div className="flex items-center gap-4 rounded-[24px] bg-sheet p-4">
        <AssetIcon asset={asset} size={46} />
        <div className="min-w-0 flex-1">
          <p className="text-[17px] font-semibold">{asset.symbol}</p>
          <p className="truncate text-[13.5px] text-ink-3">on {networkOf(asset).name}</p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-[13px] text-ink-3">In this wallet</p>
          <p className="mt-0.5 text-[16px] font-semibold tnum">{prefs.hideBalance ? '••••' : h.ready ? formatAmount(h.balanceOf(asset), asset.decimals, { max: 6 }) : '...'}</p>
        </div>
      </div>
      <h2 className="mt-7 pb-2.5 text-[13.5px] font-medium text-ink-3">Get your money by</h2>
      <div className="overflow-hidden rounded-[24px] bg-sheet">
        {choices.map((c, i) => (
          <motion.button
            key={c.id}
            type="button"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ ...spring.soft, delay: i * 0.03 }}
            whileTap={{ scale: 0.985 }}
            onClick={() => {
              haptic('tick');
              setChosen(c);
              setOpened(true);
            }}
            aria-label={`Sell with ${c.name}. ${c.methods.join(', ')}. ${SPEED[c.speed]}`}
            className="flex w-full items-center gap-3.5 px-4 py-3.5 text-left transition-colors hover:bg-raised/60 [&+&]:border-t [&+&]:border-line"
          >
            <CompanyMark name={c.name} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[16px] font-semibold tracking-[-0.01em]">{c.name}</span>
              <span className="mt-0.5 block truncate text-[13.5px] text-ink-3">{listed(c.methods.map((m, k) => (k === 0 ? m : inSentence(m))), 'or')}</span>
            </span>
            <span className="shrink-0 text-[13px] text-ink-3">{SPEED[c.speed]}</span>
          </motion.button>
        ))}
      </div>
      {market.strict && (
        <Notice tone="warn" className="mt-5">
          {countryName(market.code)} limits crypto by law. Check the rules before you go on.
        </Notice>
      )}
      <p className="mt-5 text-[13px] leading-[1.55] text-ink-3">These companies are separate from Digamber and have their own prices and terms. Compare the final amount before you sell.</p>
      <Sheet open={opened} onClose={() => setOpened(false)} title={chosen ? `Sell with ${chosen.name}` : ''}>
        {chosen && (
          <SellSheet
            key={chosen.id}
            choice={chosen}
            asset={asset}
            onSend={() => {
              setOpened(false);
              push({ name: 'send', asset });
            }}
          />
        )}
      </Sheet>
    </div>
  );
}

export function SellCoinPage({ coin: asset }: { coin: Asset }) {
  const { back } = useNav();
  const { info, failed, retry } = useRamp();
  const market = info?.market ?? null;
  const coin = market ? sellable(market).find((c) => sameAsset(c.asset, asset)) : undefined;
  return (
    <Page title={`Sell ${asset.symbol}`} onBack={back}>
      {failed && !info ? (
        <RampTrouble onRetry={retry} />
      ) : !info ? (
        <div className="px-5 pt-2" aria-busy="true">
          <Skeleton className="h-[78px] w-full rounded-[24px]" />
          <Skeleton className="mt-14 h-[136px] w-full rounded-[24px]" />
        </div>
      ) : market && coin ? (
        <Choices market={market} asset={asset} id={coin.id} />
      ) : (
        <RampClosed country={info.country} side="sell" />
      )}
    </Page>
  );
}

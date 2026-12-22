import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { assetKey, networkOf } from '../chain/assets';
import { formatAmount } from '../chain/format';
import { copyNow, copyText } from '../app/clipboard';
import { useHoldings } from '../app/holdings';
import { useNav, type Route } from '../app/nav';
import { useWallet } from '../app/store';
import { chooseCountry, countryName, inText, loadRamp, otherCountry, type CountryOffers, type Offer, type RampInfo, type Speed } from '../ramp/data';
import { COINS, SERVICES, coinFor, coinOf, fillsAddress, firstCoin, fitOf, serviceLink, symbolOf, type Fit, type Side } from '../ramp/links';
import { AssetIcon, NetBadge } from '../ui/asset-icon';
import { IconCard, IconCheck, IconClock, IconDown, IconExternal, IconGlobe, IconQr, IconReceive, IconRefresh, IconSearch, IconSell, IconSend, type Icon } from '../ui/icons';
import { Button, CopyButton, Notice, Page, Row, Segmented, Sheet, Skeleton, useToast } from '../ui/kit';
import { haptic, spring } from '../ui/motion';

type RampRoute = Extract<Route, { name: 'ramp' }>;
type Panel = null | 'coin' | 'country' | 'offer';

interface Choice extends Offer {
  coin: string;
  fit: Fit;
}

const memory = new WeakMap<RampRoute, { side: Side; coin: string | null }>();

const SPEED: Record<Speed, string> = { 1: 'Usually minutes', 2: 'Usually the same day', 3: '1 to 3 days' };
const SPEED_SHORT: Record<Speed, string> = { 1: 'Minutes', 2: 'Same day', 3: '1 to 3 days' };
const QR_METHODS = new Set(['UPI', 'Pix', 'VietQR', 'QRIS', 'QR Ph', 'QR code']);
const BANK_METHODS = /bank|IMPS|SEPA|SPEI|PSE|Khipu|InstaPay|Interac|ACH|Wire|iDEAL|EPS|BLIK|Multibanco/i;
const FROM_NOTE = { saved: 'Chosen by you', seen: 'Found from your connection', guess: 'Found from your time zone' };

const PLAIN_WORDS = new Set(['Card', 'Bank transfer', 'Instant bank transfer', 'Mobile money', 'E-wallet']);

function inSentence(method: string): string {
  if (method === 'Visa card') return 'a Visa card';
  return PLAIN_WORDS.has(method) ? method.charAt(0).toLowerCase() + method.slice(1) : method;
}

function glyphFor(method: string): Icon {
  if (QR_METHODS.has(method)) return IconQr;
  return BANK_METHODS.test(method) ? IconSell : IconCard;
}

function listed(items: string[], word: string): string {
  if (items.length < 2) return items.join('');
  return `${items.slice(0, -1).join(', ')} ${word} ${items[items.length - 1]}`;
}

function coinLabel(id: string): string {
  const { asset } = coinOf(id);
  return `${asset.symbol} on ${networkOf(asset).name}`;
}

function choicesFor(offers: CountryOffers | undefined, side: Side, coin: string, country: string): Choice[] {
  if (!offers) return [];
  const blocked = offers.blocked[side];
  const list: Choice[] = [];
  for (const o of offers[side]) {
    const use = coinFor(o.id, side, coin, country, blocked);
    if (use) list.push({ ...o, coin: use.coin, fit: use.fit });
  }
  return [...list.filter((c) => c.coin === coin), ...list.filter((c) => c.coin !== coin)];
}

function coinsFor(offers: CountryOffers | undefined, side: Side, country: string): string[] {
  if (!offers) return [];
  return COINS.map((c) => c.id).filter((id) => !offers.blocked[side].includes(symbolOf(id)) && offers[side].some((o) => fitOf(o.id, side, id, country)));
}

function PickRow({ leading, title, sub, trailing, label, onClick }: { leading: ReactNode; title: string; sub: string; trailing?: ReactNode; label: string; onClick: () => void }) {
  return (
    <motion.button type="button" onClick={onClick} whileTap={{ scale: 0.985 }} transition={spring.tap} aria-label={label} className="flex w-full items-center gap-3.5 p-4 text-left transition-colors hover:bg-raised/60 [&+&]:border-t [&+&]:border-line">
      {leading}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-[16px] font-semibold">
          <span className="truncate">{title}</span>
          <IconDown size={16} strokeWidth={2.2} className="shrink-0 text-ink-3" />
        </span>
        <span className="mt-0.5 block truncate text-[13.5px] text-ink-3">{sub}</span>
      </span>
      {trailing}
    </motion.button>
  );
}

function Methods({ items }: { items: string[] }) {
  return (
    <ul className="flex flex-wrap gap-2">
      {items.map((m) => (
        <li key={m} className="inline-flex h-8 items-center rounded-full bg-raised px-3 text-[13.5px] font-medium text-ink">
          {m}
        </li>
      ))}
    </ul>
  );
}

function BestCard({ choice, side, wanted, onOpen }: { choice: Choice; side: Side; wanted: string; onOpen: () => void }) {
  const buy = side === 'buy';
  return (
    <section aria-label={SERVICES[choice.id].name} className="mt-3 rounded-[24px] bg-sheet p-5">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 className="text-[19px] font-semibold tracking-[-0.02em]">{SERVICES[choice.id].name}</h3>
        <span className="inline-flex shrink-0 items-center gap-1.5 text-[13.5px] font-medium text-ink-2">
          <IconClock size={15} strokeWidth={2} />
          {SPEED[choice.speed]}
        </span>
      </div>
      <p className="mb-2.5 mt-3.5 text-[13.5px] text-ink-3">{buy ? 'Pay with' : 'Money arrives by'}</p>
      <Methods items={choice.methods} />
      {choice.coin !== wanted && (
        <p className="mt-3.5 text-[14px] leading-[1.5] text-ink-2">
          {buy ? 'Sells' : 'Buys'} {coinLabel(choice.coin)} here.
        </p>
      )}
      <Button className="mt-5" onClick={onOpen}>
        {buy ? 'Buy' : 'Sell'} {symbolOf(choice.coin)}
      </Button>
    </section>
  );
}

function OtherRow({ choice, side, wanted, onOpen }: { choice: Choice; side: Side; wanted: string; onOpen: () => void }) {
  const I = glyphFor(choice.methods[0]);
  const name = SERVICES[choice.id].name;
  const methods = choice.methods.join(', ');
  return (
    <motion.button type="button" onClick={onOpen} whileTap={{ scale: 0.985 }} transition={spring.tap} aria-label={`${side === 'buy' ? 'Buy with' : 'Sell with'} ${name}. ${methods}. ${SPEED[choice.speed]}`} className="flex w-full items-center gap-3.5 px-4 py-3.5 text-left transition-colors hover:bg-raised/60 [&+&]:border-t [&+&]:border-line">
      <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-raised text-ink">
        <I size={19} strokeWidth={1.9} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-3">
          <span className="truncate text-[16px] font-semibold tracking-[-0.01em]">{name}</span>
          <span className="shrink-0 text-[13px] text-ink-3">{SPEED_SHORT[choice.speed]}</span>
        </span>
        <span className="mt-0.5 block truncate text-[13.5px] text-ink-3">{methods}</span>
        {choice.coin !== wanted && <span className="mt-0.5 block truncate text-[13.5px] text-ink-2">{coinLabel(choice.coin)}</span>}
      </span>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-ink-3" aria-hidden="true">
        <path d="m9.5 5 7 7-7 7" />
      </svg>
    </motion.button>
  );
}

function Steps({ items }: { items: ReactNode[] }) {
  return (
    <ol className="mt-5 space-y-3.5">
      {items.map((x, i) => (
        <li key={i} className="flex gap-3.5">
          <span className="mt-px inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-raised text-[13px] font-semibold tnum">{i + 1}</span>
          <span className="min-w-0 flex-1 text-[15px] leading-[1.55] text-ink-2">{x}</span>
        </li>
      ))}
    </ol>
  );
}

function OfferSheet({ choice, side, country, currency, address, onSend }: { choice: Choice; side: Side; country: string; currency?: string; address: string; onSend: () => void }) {
  const toast = useToast();
  const { name, site } = SERVICES[choice.id];
  const { asset } = coinOf(choice.coin);
  const net = networkOf(asset);
  const buy = side === 'buy';
  const filled = fillsAddress(choice.id, side);
  const href = serviceLink(choice.id, { side, coin: choice.coin, country, currency, address });
  const paste = buy && !filled;
  const pick = choice.fit === 'pick' ? `Choose ${asset.symbol} on ${net.name} on their page.` : null;
  const steps = buy
    ? [
        pick,
        filled ? 'Enter an amount. Your address is filled in, so just check that it matches the one above.' : `Enter an amount, and paste your address when ${name} asks for it. It is copied when you continue.`,
        `Pay with ${listed(choice.methods.slice(0, 3).map(inSentence), 'or')}. The ${asset.symbol} comes straight to this wallet.`,
      ]
    : [pick, `Enter how much ${asset.symbol} to sell and where the money should go.`, `Come back here and send the ${asset.symbol} to the address ${name} gives you.`];

  return (
    <div>
      {buy ? (
        <div className="flex items-center gap-3 rounded-2xl bg-raised p-4">
          <AssetIcon asset={asset} size={40} />
          <div className="min-w-0 flex-1">
            <p className="text-[13.5px] text-ink-3">Your {net.name} address</p>
            <p className="mono-addr mt-0.5 text-[13.5px] leading-[1.5]">{address}</p>
          </div>
          <CopyButton kind="plain" onCopy={() => copyText(address)} label="Copy your address" />
        </div>
      ) : (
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
      )}
      <Steps items={steps.filter(Boolean)} />
      <motion.a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        whileTap={{ scale: 0.97 }}
        transition={spring.tap}
        onClick={() => {
          haptic('tick');
          if (paste && copyNow(address)) toast.show('Address copied', 'success');
        }}
        className="mt-6 inline-flex h-[54px] w-full items-center justify-center gap-2 whitespace-nowrap rounded-full bg-cta px-4 text-[16.5px] font-semibold tracking-[-0.005em] text-cta-ink max-[350px]:text-[15.5px]"
      >
        {paste ? 'Copy address and continue' : `Continue to ${name}`}
        <IconExternal size={18} strokeWidth={2} />
      </motion.a>
      {!buy && (
        <Button kind="secondary" className="mt-2.5" icon={IconSend} onClick={onSend}>
          Send {asset.symbol}
        </Button>
      )}
      <p className="mt-4 text-center text-[13px] leading-[1.5] text-ink-3">Opens {site} in your browser. The first time, they check your ID.</p>
    </div>
  );
}

function CountrySheet({ info, code, saved, onPick }: { info: RampInfo; code: string | null; saved: boolean; onPick: (code: string | undefined) => void }) {
  const [q, setQ] = useState('');
  const all = useMemo(() => [...info.directory.keys()].map((c) => ({ code: c, name: countryName(c) })).sort((a, b) => a.name.localeCompare(b.name)), [info]);
  const found = chooseCountry(info, undefined);
  const t = q.trim().toLowerCase();
  const shown = t ? all.filter((c) => c.name.toLowerCase().includes(t) || c.code.toLowerCase() === t) : all;
  return (
    <div data-autofocus tabIndex={-1} className="outline-none">
      <label className="flex h-12 items-center gap-2.5 rounded-2xl bg-raised px-4">
        <IconSearch size={19} className="text-ink-3" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search countries" aria-label="Search countries" autoComplete="off" className="h-full min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-ink-3" />
      </label>
      <div className="-mx-1 mt-2 min-h-[46vh] pb-2">
        {!t && found.code && (
          <Row
            leading={
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-raised">
                <IconGlobe size={19} />
              </span>
            }
            title="Automatic"
            sub={countryName(found.code)}
            trailing={saved ? null : <IconCheck size={20} strokeWidth={2.2} className="text-ink" />}
            onClick={() => onPick(undefined)}
          />
        )}
        {shown.map((c) => (
          <Row key={c.code} title={c.name} trailing={saved && c.code === code ? <IconCheck size={20} strokeWidth={2.2} className="text-ink" /> : null} onClick={() => onPick(c.code)} />
        ))}
        {!shown.length && <p className="px-4 py-8 text-center text-[14.5px] leading-[1.55] text-ink-3">No service covers that country yet. You can still receive crypto from anyone.</p>}
      </div>
    </div>
  );
}

export function Ramp({ route }: { route: RampRoute }) {
  const { back, push } = useNav();
  const { prefs, setPrefs, addressOf } = useWallet();
  const h = useHoldings();
  const [side, setSide] = useState<Side>(() => memory.get(route)?.side ?? route.side);
  const [picked, setPicked] = useState<string | null>(() => memory.get(route)?.coin ?? null);
  const [info, setInfo] = useState<RampInfo | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const [panel, setPanel] = useState<Panel>(null);
  const [opened, setOpened] = useState<Choice | null>(null);
  const buy = side === 'buy';

  useEffect(() => {
    let alive = true;
    setFailed(false);
    loadRamp().then(
      (r) => alive && setInfo(r),
      () => alive && setFailed(true),
    );
    return () => {
      alive = false;
    };
  }, [tries]);

  useEffect(() => {
    memory.set(route, { side, coin: picked });
  }, [route, side, picked]);

  const where = info ? chooseCountry(info, prefs.country) : { code: null, from: null };
  const code = where.code;
  const offers = info && code ? info.directory.get(code) : undefined;
  const coins = useMemo(() => (code ? coinsFor(offers, side, code) : []), [offers, side, code]);
  const starting = useMemo(() => {
    if (!offers || !code) return COINS[0].id;
    if (side === 'sell') {
      const byKey = new Map(coins.map((id) => [assetKey(coinOf(id).asset), id]));
      const mine = h.holdings.filter((x) => x.raw > 0n && byKey.has(x.key)).sort((a, b) => (b.usd ?? 0) - (a.usd ?? 0))[0];
      if (mine) return byKey.get(mine.key) as string;
    }
    const lead = offers[side][0] ?? offers[side === 'buy' ? 'sell' : 'buy'][0];
    return (lead && firstCoin(lead.id, side, code, offers.blocked[side])) || coins[0] || COINS[0].id;
  }, [offers, code, side, coins, h.holdings]);
  const coin = picked && coins.includes(picked) ? picked : starting;
  const { asset } = coinOf(coin);
  const net = networkOf(asset);
  const choices = useMemo(() => (code ? choicesFor(offers, side, coin, code) : []), [offers, side, coin, code]);
  const [best, ...others] = choices;
  const name = code ? countryName(code) : '';
  const close = () => setPanel(null);
  const other = info ? otherCountry(info, code, where.from) : null;
  const pickCountry = (c: string | undefined) => {
    setPrefs({ country: c });
    setPicked(null);
  };
  const openOffer = (c: Choice) => {
    haptic('tick');
    setOpened(c);
    setPanel('offer');
  };

  return (
    <Page title="Buy and sell" onBack={back} large>
      <div className="px-5">
        <Segmented<Side> id="ramp-side" value={side} onChange={setSide} className="w-full" options={[{ value: 'buy', label: 'Buy' }, { value: 'sell', label: 'Sell' }]} />

        <div className="mt-5 overflow-hidden rounded-[24px] bg-sheet">
          <PickRow
            label={`Coin: ${asset.symbol} on ${net.name}. Change coin`}
            leading={<AssetIcon asset={asset} size={44} />}
            title={asset.symbol}
            sub={`on ${net.name}`}
            onClick={() => coins.length && setPanel('coin')}
            trailing={
              <span className="shrink-0 text-right">
                <span className="block text-[13px] text-ink-3">In this wallet</span>
                <span className="mt-0.5 block text-[15.5px] font-semibold tnum">{h.ready ? formatAmount(h.balanceOf(asset), asset.decimals, { max: 6 }) : '...'}</span>
              </span>
            }
          />
          <PickRow
            label={code ? `Country: ${name}. Change country` : 'Choose your country'}
            leading={
              <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-raised">
                <IconGlobe size={22} />
              </span>
            }
            title={code ? name : info ? 'Choose your country' : failed ? 'Your country' : 'Finding your country'}
            sub={where.from ? FROM_NOTE[where.from] : 'Shows the services that work there'}
            onClick={() => info && setPanel('country')}
          />
        </div>
        {other && (
          <p className="mt-1.5 text-center text-[14px] leading-[1.5] text-ink-3">
            Not in {inText(name)}?{' '}
            <button type="button" onClick={() => pickCountry(other)} className="inline-flex h-11 items-center px-1 font-semibold text-ink underline-offset-4 hover:underline">
              Switch to {inText(countryName(other))}
            </button>
          </p>
        )}

        <AnimatePresence mode="wait" initial={false}>
          {failed ? (
            <motion.div key="failed" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="mt-8 text-center">
              <p className="text-[15px] leading-[1.55] text-ink-2">The list of services could not be loaded. Check your internet connection.</p>
              <Button kind="secondary" size="md" full={false} icon={IconRefresh} className="mt-4" onClick={() => setTries((n) => n + 1)}>
                Try again
              </Button>
            </motion.div>
          ) : !info ? (
            <motion.div key="loading" exit={{ opacity: 0 }} transition={{ duration: 0.12 }} className="mt-7" aria-busy="true">
              <Skeleton className="h-6 w-40" />
              <Skeleton className="mt-3 h-[212px] w-full rounded-[24px]" />
              <Skeleton className="mt-7 h-[132px] w-full rounded-[22px]" />
            </motion.div>
          ) : (
            <motion.div key={`${code}:${side}`} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.18 }}>
              {!code ? (
                <div className="mt-8 text-center">
                  <p className="text-[15px] leading-[1.55] text-ink-2">Pick your country to see who can {buy ? 'sell you crypto' : 'buy your crypto'} there.</p>
                  <Button size="md" full={false} className="mt-4" onClick={() => setPanel('country')}>
                    Choose country
                  </Button>
                </div>
              ) : !best ? (
                <div className="mt-8 rounded-[24px] bg-sheet p-5">
                  <h2 className="text-[19px] font-semibold tracking-[-0.02em]">
                    No {buy ? 'buying' : 'selling'} in {inText(name)} yet
                  </h2>
                  <p className="mt-2 text-[15px] leading-[1.55] text-ink-2">None of the services in this wallet work there. You can still receive crypto from anyone and send it anywhere.</p>
                  <Button kind="secondary" size="md" icon={IconReceive} className="mt-5" onClick={() => push({ name: 'receive', asset })}>
                    Receive {asset.symbol}
                  </Button>
                </div>
              ) : (
                <>
                  <h2 className="mt-7 text-[20px] font-semibold tracking-[-0.02em]">Best for {inText(name)}</h2>
                  <BestCard choice={best} side={side} wanted={coin} onOpen={() => openOffer(best)} />
                  {offers?.strict && (
                    <Notice tone="warn" className="mt-4">
                      {name} limits crypto by law. Check the rules before you go on.
                    </Notice>
                  )}
                  {others.length > 0 && (
                    <>
                      <h2 className="mt-7 text-[17px] font-semibold tracking-[-0.01em]">Other ways</h2>
                      <div className="mt-3 overflow-hidden rounded-[22px] bg-sheet">
                        {others.map((c) => (
                          <OtherRow key={c.id} choice={c} side={side} wanted={coin} onOpen={() => openOffer(c)} />
                        ))}
                      </div>
                    </>
                  )}
                  <p className="mt-6 text-[13.5px] leading-[1.55] text-ink-3">
                    Prices and fees differ, so compare the final amount before you {buy ? 'pay' : 'sell'}. These companies are separate from Digamber and have their own terms.
                  </p>
                </>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <Sheet open={panel === 'coin'} onClose={close} title="Choose a coin">
        <div className="-mx-1 pb-2">
          {coins.map((id) => {
            const a = coinOf(id).asset;
            return (
              <Row
                key={id}
                leading={<AssetIcon asset={a} size={36} />}
                title={a.symbol}
                sub={networkOf(a).name}
                trailing={id === coin ? <IconCheck size={20} strokeWidth={2.2} className="text-ink" /> : null}
                onClick={() => {
                  setPicked(id);
                  close();
                }}
              />
            );
          })}
        </div>
      </Sheet>

      <Sheet open={panel === 'country' && info !== null} onClose={close} title="Your country">
        {info && (
          <CountrySheet
            info={info}
            code={code}
            saved={where.from === 'saved'}
            onPick={(c) => {
              pickCountry(c);
              close();
            }}
          />
        )}
      </Sheet>

      <Sheet open={panel === 'offer' && opened !== null} onClose={close} title={opened ? `${buy ? 'Buy with' : 'Sell with'} ${SERVICES[opened.id].name}` : ''}>
        {opened && code && (
          <OfferSheet
            choice={opened}
            side={side}
            country={code}
            currency={offers?.currency}
            address={addressOf(coinOf(opened.coin).asset.net) || ''}
            onSend={() => {
              close();
              push({ name: 'send', asset: coinOf(opened.coin).asset });
            }}
          />
        )}
      </Sheet>
    </Page>
  );
}

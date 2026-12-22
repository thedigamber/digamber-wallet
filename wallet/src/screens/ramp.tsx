import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { encodeBase64, getBytes, type HDNodeWallet } from 'ethers';
import { STABLES, nativeOf, networkOf, sameAsset, type Asset } from '../chain/assets';
import { formatAmount } from '../chain/format';
import { useHoldings } from '../app/holdings';
import { useNav, type Route } from '../app/nav';
import { useWallet } from '../app/store';
import { AssetIcon } from '../ui/asset-icon';
import { IconCard, IconCheck, IconDown, IconExternal, IconSell, IconSend, type Icon } from '../ui/icons';
import { Button, Page, Row, Segmented, Sheet, cx } from '../ui/kit';
import { haptic, spring } from '../ui/motion';

type Side = 'buy' | 'sell';

interface Pair {
  asset: Asset;
  code: string;
  net: string;
}

interface Proof {
  code: number;
  hash: string;
}

const WIDGET = 'https://widget.mtpelerin.com/';
const WIDGET_KEY = '954139b2-ef3e-4914-82ea-33192d3f43d3';

const NETS: Record<string, string> = {
  '1': 'mainnet',
  '10': 'optimism_mainnet',
  '56': 'bsc_mainnet',
  '137': 'matic_mainnet',
  '8453': 'base_mainnet',
  '42161': 'arbitrum_mainnet',
  '43114': 'avalanche_mainnet',
};

type RampRoute = Extract<Route, { name: 'ramp' }>;

const proofs = new WeakMap<HDNodeWallet, Proof>();
const memory = new WeakMap<RampRoute, { side: Side; pair: Pair }>();

function stable(net: string, symbol: 'USDT' | 'USDC'): Asset {
  const a = STABLES.find((x) => x.net === net && x.symbol === symbol);
  if (!a) throw new Error('Missing stablecoin');
  return a;
}

function pair(asset: Asset): Pair {
  return { asset, code: asset.symbol, net: NETS[asset.net] };
}

const RAMP_PAIRS: Pair[] = [
  pair(stable('56', 'USDT')),
  pair(stable('1', 'USDT')),
  pair(stable('137', 'USDT')),
  pair(stable('42161', 'USDT')),
  pair(stable('10', 'USDT')),
  pair(stable('56', 'USDC')),
  pair(stable('1', 'USDC')),
  pair(stable('137', 'USDC')),
  pair(stable('42161', 'USDC')),
  pair(stable('8453', 'USDC')),
  pair(stable('10', 'USDC')),
  pair(stable('43114', 'USDC')),
  pair(nativeOf('56')),
  pair(nativeOf('1')),
  pair(nativeOf('42161')),
  pair(nativeOf('8453')),
  pair(nativeOf('10')),
  pair(nativeOf('137')),
  pair(nativeOf('43114')),
];

function darkMode(): boolean {
  const theme = document.documentElement.dataset.theme;
  if (theme === 'dark') return true;
  if (theme === 'light') return false;
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function rampUrl(side: Side, p: Pair, address: string, proof: Proof | null, ref: string | undefined, dark: boolean): string {
  const q = new URLSearchParams({
    _ctkn: WIDGET_KEY,
    type: 'direct-link',
    lang: 'en',
    tabs: 'buy,sell',
    tab: side,
    net: p.net,
    nets: p.net,
    crys: p.code,
    bdc: p.code,
    dnet: p.net,
    ssc: p.code,
    snet: p.net,
  });
  if (proof) {
    q.set('addr', address);
    q.set('code', String(proof.code));
    q.set('hash', proof.hash);
  }
  if (ref && /^[A-Za-z0-9_-]{1,64}$/.test(ref)) q.set('rfr', ref);
  if (dark) q.set('mode', 'dark');
  return `${WIDGET}?${q.toString()}`;
}

function Feature({ icon: I, title, children }: { icon: Icon; title: string; children: ReactNode }) {
  return (
    <div className="flex gap-3.5 px-4 py-3.5 [&+&]:border-t [&+&]:border-line">
      <span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-raised text-ink">
        <I size={19} strokeWidth={1.9} />
      </span>
      <div className="min-w-0 flex-1">
        <span className="block text-[15.5px] font-semibold tracking-[-0.01em]">{title}</span>
        <span className="mt-0.5 block text-[14px] leading-[1.5] text-ink-2">{children}</span>
      </div>
    </div>
  );
}

function Step({ n, title, children, action, last }: { n: number; title: string; children: ReactNode; action: ReactNode; last?: boolean }) {
  return (
    <li className="relative flex gap-4 pb-7 last:pb-0">
      {!last && <span aria-hidden="true" className="absolute bottom-0 left-[15px] top-9 w-px bg-line" />}
      <span className="relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-raised text-[14px] font-semibold text-ink tnum">{n}</span>
      <div className="min-w-0 flex-1 pt-1">
        <h3 className="text-[16.5px] font-semibold tracking-[-0.01em]">{title}</h3>
        <p className="mt-1 text-[14.5px] leading-[1.55] text-ink-2">{children}</p>
        <div className="mt-3.5">{action}</div>
      </div>
    </li>
  );
}

function Continue({ href, primary = true }: { href: string | null; primary?: boolean }) {
  const cls = cx(
    'inline-flex h-12 items-center justify-center gap-2 rounded-full px-5 text-[15.5px] font-semibold tracking-[-0.005em] transition-colors duration-200',
    primary ? 'bg-cta text-cta-ink' : 'bg-raised text-ink hover:bg-sunken',
  );
  if (!href) {
    return (
      <span className={cx(cls, 'opacity-50')} aria-disabled="true">
        Continue to Mt Pelerin
        <IconExternal size={17} strokeWidth={2} />
      </span>
    );
  }
  return (
    <motion.a href={href} target="_blank" rel="noopener noreferrer" whileTap={{ scale: 0.97 }} transition={spring.tap} onClick={() => haptic('tick')} className={cls}>
      Continue to Mt Pelerin
      <IconExternal size={17} strokeWidth={2} />
    </motion.a>
  );
}

function useProof(wallet: HDNodeWallet | undefined): Proof | false | null {
  const [proof, setProof] = useState<Proof | false | null>(() => (wallet && proofs.get(wallet)) || null);
  useEffect(() => {
    if (!wallet) return;
    const known = proofs.get(wallet);
    if (known) {
      setProof(known);
      return;
    }
    let live = true;
    const code = 1000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 9000);
    wallet.signMessage(`MtPelerin-${code}`).then(
      (signature) => {
        const made = { code, hash: encodeBase64(getBytes(signature)) };
        proofs.set(wallet, made);
        if (live) setProof(made);
      },
      () => {
        if (live) setProof(false);
      },
    );
    return () => {
      live = false;
    };
  }, [wallet]);
  return proof;
}

export function Ramp({ route }: { route: RampRoute }) {
  const { back, push } = useNav();
  const { session, config } = useWallet();
  const { balanceOf, ready } = useHoldings();
  const [side, setSide] = useState<Side>(() => memory.get(route)?.side ?? route.side);
  const [choice, setChoice] = useState<Pair>(() => memory.get(route)?.pair ?? RAMP_PAIRS[0]);
  const [picking, setPicking] = useState(false);
  const wallet = session?.wallet;
  const proof = useProof(wallet);
  const buy = side === 'buy';

  useEffect(() => {
    memory.set(route, { side, pair: choice });
  }, [route, side, choice]);

  const href = useMemo(
    () => (wallet && proof !== null ? rampUrl(side, choice, wallet.address, proof || null, config?.rampRef, darkMode()) : null),
    [wallet, proof, side, choice, config?.rampRef],
  );
  const held = balanceOf(choice.asset);
  const net = networkOf(choice.asset);

  return (
    <Page title="Buy and sell" onBack={back} large>
      <div className="px-5">
        <Segmented<Side> id="ramp-side" value={side} onChange={setSide} className="w-full" options={[{ value: 'buy', label: 'Buy' }, { value: 'sell', label: 'Sell' }]} />
        <motion.button
          type="button"
          onClick={() => setPicking(true)}
          whileTap={{ scale: 0.985 }}
          transition={spring.tap}
          aria-label={`Coin: ${choice.asset.symbol} on ${net.name}. Change coin`}
          className="mt-5 flex w-full items-center gap-3.5 rounded-[24px] bg-sheet p-4 text-left transition-colors hover:bg-raised/60"
        >
          <AssetIcon asset={choice.asset} size={44} />
          <div className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5 text-[16px] font-semibold">
              {choice.asset.symbol}
              <IconDown size={16} strokeWidth={2.2} className="text-ink-3" />
            </span>
            <span className="block truncate text-[13.5px] text-ink-3">on {net.name}</span>
          </div>
          <div className="shrink-0 text-right">
            <span className="block text-[13px] text-ink-3">In this wallet</span>
            <span className="block text-[15.5px] font-semibold tnum">{ready ? formatAmount(held, choice.asset.decimals, { max: 6 }) : '...'}</span>
          </div>
        </motion.button>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={side} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.18 }}>
            {buy ? (
              <>
                <h2 className="mt-7 text-[22px] font-semibold leading-[1.25] tracking-[-0.02em]">Buy crypto by card or bank transfer</h2>
                <p className="mt-2 text-[15px] leading-[1.55] text-ink-2">Mt Pelerin, a Swiss exchange service, sells you the coins and sends them straight to this wallet. You pay and verify on their site.</p>
                <div className="mt-5 overflow-hidden rounded-[22px] bg-sheet">
                  <Feature icon={IconCard} title="Card">
                    Visa or Mastercard, paid in USD, EUR, GBP or CHF. Card payments need a one-time ID check.
                  </Feature>
                  <Feature icon={IconSell} title="Bank transfer">
                    SEPA, Swiss or SWIFT transfer. Without an ID check you can buy up to CHF 999 in 30 days, and those coins arrive after 7 days.
                  </Feature>
                </div>
                <div className="mt-6">
                  <Continue href={href} />
                </div>
              </>
            ) : (
              <>
                <h2 className="mt-7 text-[22px] font-semibold leading-[1.25] tracking-[-0.02em]">Sell crypto to your bank account</h2>
                <p className="mt-2 text-[15px] leading-[1.55] text-ink-2">Mt Pelerin buys your coins and pays you by bank transfer: SEPA in euros, a Swiss transfer in francs or SWIFT for other currencies.</p>
                <ol className="mt-7">
                  <Step n={1} title="Start on Mt Pelerin" action={<Continue href={href} />}>
                    Enter the amount and the bank account that should receive the money.
                  </Step>
                  <Step
                    n={2}
                    title="Send the coins"
                    last
                    action={
                      <Button kind="secondary" size="md" full={false} icon={IconSend} onClick={() => push({ name: 'send', asset: choice.asset })}>
                        Send {choice.asset.symbol}
                      </Button>
                    }
                  >
                    Send them from this wallet to the address Mt Pelerin shows you. Without an ID check you can sell up to CHF 999 in 30 days.
                  </Step>
                </ol>
              </>
            )}
            <p className="mt-8 text-[13.5px] leading-[1.5] text-ink-3">This wallet signs a short message so Mt Pelerin knows the address is yours. The signature cannot move your coins.</p>
          </motion.div>
        </AnimatePresence>
      </div>
      <Sheet open={picking} onClose={() => setPicking(false)} title="Choose a coin">
        <div className="-mx-1 pb-2">
          {RAMP_PAIRS.map((p) => {
            const selected = sameAsset(p.asset, choice.asset);
            return (
              <Row
                key={`${p.asset.net}:${p.asset.address || 'native'}`}
                leading={<AssetIcon asset={p.asset} size={36} />}
                title={p.asset.symbol}
                sub={networkOf(p.asset).name}
                trailing={selected ? <IconCheck size={20} strokeWidth={2.2} className="text-ink" /> : null}
                onClick={() => {
                  setChoice(p);
                  setPicking(false);
                }}
              />
            );
          })}
        </div>
      </Sheet>
    </Page>
  );
}

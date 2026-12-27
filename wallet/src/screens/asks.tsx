import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { itemFor } from '../app/activity';
import { copyText } from '../app/clipboard';
import { canLeave, leaveToApp } from '../app/leave';
import { useHoldings } from '../app/holdings';
import { useOwnNets } from '../app/own-nets';
import type { Session } from '../app/store';
import { nativeOf, type Asset } from '../chain/assets';
import { evmQuote, type EvmQuote } from '../chain/evm';
import { formatAmount, parseAmount, shortAddress, toDecimal, toNumber, trimDecimal } from '../chain/format';
import { mustNetwork, network } from '../chain/networks';
import { goodUrls, hostOf } from '../chain/registry';
import { provider } from '../chain/rpc';
import { SendError, inWords } from '../chain/types';
import { signAsk } from '../connect/answer';
import { hexOf, readSignIn } from '../connect/asks';
import { useConnect } from '../connect/context';
import type { Job, Offer, Pairing } from '../connect/connector';
import { MANY_STEPS, approveData, laterUse, sureMoves, type Action, type Later, type Move, type Permission } from '../connect/decode';
import { previewEvm, tokenAsset, type CoinChange, type Effects, type Preview } from '../connect/effects';
import { chainLabel } from '../connect/namespaces';
import type { Origin, Peer } from '../connect/peer';
import { previewSol, solRisks, type SolPreview } from '../connect/solana';
import type { TronAction } from '../connect/tron';
import { AssetIcon, Monogram, NetBadge } from '../ui/asset-icon';
import { IconCheck, IconDown, IconWarn } from '../ui/icons';
import { Button, Check, CopyButton, Detail, HoldButton, Notice, Segmented, Sheet, Skeleton, Spinner, Tag, cx, useSheetDepth } from '../ui/kit';
import { haptic, spring } from '../ui/motion';

type JobOf<K extends Job['ask']['kind']> = Job & { ask: Extract<Job['ask'], { kind: K }> };

interface Finished {
  title: string;
  text: string;
  peer: Peer;
  here: boolean;
}

interface Risk {
  text: ReactNode;
  accept: boolean;
}

const QUOTE_FRESH_MS = 25_000;
const ARM_MS = 600;

function PeerHead({ peer, origin, title }: { peer: Peer; origin: Origin; title: string }) {
  const good = origin.trust === 'match';
  return (
    <div className="flex flex-col items-center pb-4 pt-1 text-center">
      <Monogram text={peer.name} size={56} />
      <h3 className="mt-3.5 max-w-full text-balance text-[21px] font-semibold leading-[1.25] tracking-[-0.02em]">{title}</h3>
      {peer.host && (
        <p className={cx('mt-1.5 flex max-w-full items-center gap-1.5 text-[14.5px]', good ? 'text-ink-2' : 'text-ink-3')}>
          {good && (
            <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-up text-white">
              <IconCheck size={11} strokeWidth={3.4} />
            </span>
          )}
          {!good && origin.trust !== 'unknown' && <IconWarn size={16} className="shrink-0 text-down" />}
          <span className="truncate">{peer.host}</span>
          {origin.trust === 'unknown' && <Tag className="shrink-0">Not verified</Tag>}
        </p>
      )}
    </div>
  );
}

function originRisk(peer: Peer, origin: Origin, first = false): Risk | null {
  if (origin.trust === 'scam') return { accept: true, text: 'This site is on a list of known scams. It can empty your wallet. Close this and leave the site.' };
  if (origin.trust === 'mismatch') return { accept: true, text: origin.host ? `This request comes from ${origin.host}, not from ${peer.host || peer.name}. Someone may be pretending to be ${peer.name}.` : `This request does not come from ${peer.host || peer.name}. Someone may be pretending to be ${peer.name}.` };
  if (origin.trust === 'unknown' && first) return { accept: false, text: 'This site could not be checked. Go on only if you opened it yourself.' };
  return null;
}

function Risks({ list, accepted, onAccept }: { list: Risk[]; accepted: boolean; onAccept: (v: boolean) => void }) {
  if (!list.length) return null;
  const strong = list.filter((r) => r.accept);
  return (
    <div className="mt-3 space-y-2.5">
      {strong.map((r, i) => (
        <Notice key={`s${i}`} tone="bad">
          {r.text}
        </Notice>
      ))}
      {list
        .filter((r) => !r.accept)
        .map((r, i) => (
          <Notice key={`w${i}`} tone="warn">
            {r.text}
          </Notice>
        ))}
      {strong.length > 0 && (
        <div className="px-1 pt-1.5">
          <Check checked={accepted} onChange={onAccept}>
            I understand the risk and want to go on
          </Check>
        </div>
      )}
    </div>
  );
}

function NetName({ net }: { net: string }) {
  const n = network(net);
  return (
    <span className="inline-flex items-center gap-2">
      <NetBadge net={net} size={18} className="ring-0" />
      {n?.name}
    </span>
  );
}

function Address({ value }: { value: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span className="mono-addr whitespace-nowrap text-[13.5px]">{shortAddress(value, 8, 6)}</span>
      <CopyButton kind="plain" className="-my-2.5 -mr-2.5" onCopy={() => copyText(value)} label="Copy address" />
    </span>
  );
}

function Changes({ list }: { list: CoinChange[] }) {
  const h = useHoldings();
  return (
    <ul className="divide-y divide-line rounded-2xl bg-raised px-4">
      {list.map((c, i) => {
        const out = c.delta < 0n;
        const size = out ? -c.delta : c.delta;
        const price = c.asset ? h.priceOf(c.asset) : null;
        return (
          <li key={i} className="flex items-center gap-3 py-3">
            {c.asset ? <AssetIcon asset={c.asset} size={34} /> : <Monogram text="?" size={34} />}
            <span className="min-w-0 flex-1 truncate text-[15px] text-ink-2">{out ? 'You pay' : 'You get'}</span>
            <span className="min-w-0 text-right">
              <span className={cx('block truncate text-[16px] font-semibold tnum', !out && 'text-up')}>
                {c.asset ? `${out ? '−' : '+'}${formatAmount(size, c.asset.decimals)} ${c.asset.symbol}` : 'An unknown token'}
              </span>
              {c.asset && price !== null && <span className="block text-[13px] text-ink-3 tnum">{h.money(toNumber(size, c.asset.decimals) * price)}</span>}
              {!c.asset && c.token && <span className="mono-addr block text-[12.5px] text-ink-3">{shortAddress(c.token, 8, 6)}</span>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function Outcome({ effects, busy, empty }: { effects: Effects | null; busy: boolean; empty: string }) {
  if (busy) {
    return (
      <div aria-busy="true" className="rounded-2xl bg-raised px-4 py-3.5">
        <Skeleton className="h-5 w-2/3" />
        <Skeleton className="mt-3 h-5 w-1/2" />
      </div>
    );
  }
  if (!effects) return null;
  return (
    <div className="space-y-2.5">
      {effects.coins.length > 0 && <Changes list={effects.coins} />}
      {effects.items.map((i) => (
        <p key={`${i.token}${i.out}`} className="rounded-2xl bg-raised px-4 py-3.5 text-[15px]">
          {i.out ? 'You give' : 'You get'} <span className="font-semibold">{i.count === 1 ? '1 NFT' : `${i.count} NFTs`}</span> from <span className="mono-addr text-[13.5px]">{shortAddress(i.token, 8, 6)}</span>
        </p>
      ))}
      {!effects.coins.length && !effects.items.length && <p className="rounded-2xl bg-raised px-4 py-3.5 text-[14.5px] leading-[1.5] text-ink-2">{empty}</p>}
    </div>
  );
}

function useArmed(): (fn: () => void) => () => void {
  const since = useRef(0);
  useEffect(() => {
    since.current = performance.now();
  }, []);
  return (fn) => () => {
    if (since.current && performance.now() - since.current >= ARM_MS) fn();
  };
}

function useAsset(net: string, token: string | null): { asset: Asset | null; ready: boolean } {
  const [state, setState] = useState<{ key: string; asset: Asset | null } | null>(null);
  const key = `${net}:${token}`;
  useEffect(() => {
    let alive = true;
    tokenAsset(net, token).then((asset) => alive && setState({ key, asset }));
    return () => {
      alive = false;
    };
  }, [net, token, key]);
  return { asset: state?.key === key ? state.asset : null, ready: state?.key === key };
}

function limitText(amount: bigint | null, asset: Asset | null): string {
  if (amount === null) return 'No limit';
  return asset ? `${formatAmount(amount, asset.decimals, { max: 6 })} ${asset.symbol}` : 'A set amount';
}

function useIsPerson(net: string, address: string | null): boolean {
  const [bare, setBare] = useState(false);
  useEffect(() => {
    let alive = true;
    setBare(false);
    const n = network(net);
    if (!address || n?.family !== 'evm') return;
    provider(n.chainId)
      .getCode(address)
      .then((code) => alive && setBare(code === '0x' || /^0xef0100/i.test(code)))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [net, address]);
  return bare;
}

function PermissionCard({ net, permission, more = false }: { net: string; permission: Permission; more?: boolean }) {
  const { asset } = useAsset(net, permission.token);
  return (
    <div className="divide-y divide-line rounded-2xl bg-raised px-4">
      <Detail label={permission.pays ? 'You pay' : permission.all ? 'Can take' : 'Can spend'}>
        <span className={cx(permission.amount === null && 'text-down')}>{permission.all ? 'Every NFT of this collection' : `${limitText(permission.amount, asset)}${more && permission.amount !== null ? ' more' : ''}`}</span>
      </Detail>
      <Detail label={permission.all ? 'Collection' : 'Token'}>{asset && !permission.all ? asset.name : <Address value={permission.token} />}</Detail>
      <Detail label={permission.pays ? 'To' : 'Who'}>
        <Address value={permission.spender} />
      </Detail>
      {permission.until !== null && <Detail label="Until">{permission.until * 1000 > Date.now() + 5 * 365 * 86_400_000 ? 'No end date' : new Date(permission.until * 1000).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}</Detail>}
    </div>
  );
}

function PermissionList({ net, list, most }: { net: string; list: Permission[]; most: number }) {
  const more = list.length - most;
  return (
    <div className="space-y-2.5">
      {list.slice(0, most).map((g, i) => (
        <PermissionCard key={i} net={net} permission={g} />
      ))}
      {more > 0 && <Notice tone="bad">{`It asks for ${more} more ${more === 1 ? 'permission' : 'permissions'} like these.`}</Notice>}
    </div>
  );
}

function More({ label, start = false, children }: { label: string; start?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(start);
  return (
    <div className="mt-3">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="inline-flex h-10 items-center gap-1.5 rounded-full px-2 text-[14.5px] font-semibold text-ink-2 hover:text-ink">
        {label}
        <IconDown size={16} strokeWidth={2.2} className={cx('transition-transform', open && 'rotate-180')} />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={spring.ui} className="overflow-hidden">
            {children}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Actions({ label, busyText, hold, busy, disabled, error, onGo, onNo }: { label: string; busyText: string; hold: boolean; busy: boolean; disabled: boolean; error: string | null; onGo: () => void; onNo: () => void }) {
  const armed = useArmed();
  return (
    <div className="mt-5">
      {error && (
        <Notice tone="bad" className="mb-3">
          {error}
        </Notice>
      )}
      {hold ? (
        <HoldButton loading={busy} busyText={busyText} disabled={disabled} onDone={onGo}>
          {label}
        </HoldButton>
      ) : (
        <Button loading={busy} disabled={disabled} onClick={armed(onGo)}>
          {label}
        </Button>
      )}
      <Button kind="ghost" size="md" className={hold ? 'mt-0.5' : 'mt-2'} disabled={busy} onClick={onNo}>
        Reject
      </Button>
    </div>
  );
}

function listNames(names: string[]): string {
  if (names.length < 2) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function OfferBody({ offer, onDone, setBusy }: { offer: Offer; onDone: (f: Finished) => void; setBusy: (v: boolean) => void }) {
  const { connector } = useConnect();
  const [accepted, setAccepted] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const armed = useArmed();
  const { peer, origin, fit } = offer;
  const risk = originRisk(peer, origin, true);
  if (!fit.ok) {
    const names = [...new Set(fit.missing.map((m) => (fit.reason === 'methods' ? 'features' : chainLabel(m))))].slice(0, 4);
    return (
      <div>
        <PeerHead peer={peer} origin={origin} title={`${peer.name} cannot connect`} />
        <p className="px-1 text-center text-[15px] leading-[1.55] text-ink-2">
          {fit.reason === 'methods' || !names.length ? 'It needs something this wallet does not do yet.' : `It needs ${listNames(names)}, which this wallet does not support.`}
        </p>
        <Button kind="secondary" className="mt-6" onClick={() => connector.refuse(offer)}>
          Close
        </Button>
      </div>
    );
  }
  const go = async () => {
    setWorking(true);
    setBusy(true);
    setError(null);
    try {
      await connector.approve(offer);
      haptic('success');
      onDone({ peer, here: offer.here, title: `Connected to ${peer.name}`, text: offer.here ? 'You can go back to the app now.' : `Go back to where you opened ${peer.name}.` });
      connector.finishOffer(offer);
    } catch {
      setError('The connection did not go through. Check your internet and try again.');
    } finally {
      setWorking(false);
      setBusy(false);
    }
  };
  const nets = fit.nets;
  return (
    <div>
      <PeerHead peer={peer} origin={origin} title={`Connect to ${peer.name}?`} />
      <ul className="space-y-2.5 rounded-2xl bg-raised px-4 py-4 text-[15px] leading-[1.45]">
        <li className="flex gap-3">
          <IconCheck size={19} strokeWidth={2.4} className="mt-px shrink-0 text-up" />
          It can see your addresses and balances
        </li>
        <li className="flex gap-3">
          <IconCheck size={19} strokeWidth={2.4} className="mt-px shrink-0 text-up" />
          It can ask you to approve payments
        </li>
        <li className="flex gap-3 text-ink-2">
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" className="mt-px shrink-0 text-ink-3" aria-hidden="true">
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
          It can never move your coins without you
        </li>
      </ul>
      <div className="mt-3 flex items-center justify-between gap-3 rounded-2xl bg-raised px-4 py-3.5">
        <span className="text-[15px] text-ink-2">{nets.length === 1 ? 'Network' : 'Networks'}</span>
        {nets.length === 1 ? (
          <span className="text-[15px] font-medium">
            <NetName net={nets[0]} />
          </span>
        ) : (
          <span className="flex items-center" title={nets.map((n) => network(n)?.name).join(', ')}>
            {nets.slice(0, 5).map((n) => (
              <NetBadge key={n} net={n} size={24} className="-ml-1.5 ring-2 ring-raised" />
            ))}
            {nets.length > 5 && <span className="ml-2 text-[14px] font-semibold text-ink-2">+{nets.length - 5}</span>}
          </span>
        )}
      </div>
      <Risks list={risk ? [risk] : []} accepted={accepted} onAccept={setAccepted} />
      <div className="mt-5">
        {error && (
          <Notice tone="bad" className="mb-3">
            {error}
          </Notice>
        )}
        <Button loading={working} disabled={Boolean(risk?.accept) && !accepted} onClick={armed(go)}>
          Connect
        </Button>
        <Button kind="ghost" size="md" className="mt-2" disabled={working} onClick={() => connector.refuse(offer)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function useAnswer(job: Job, session: Session, onDone: (f: Finished) => void, setBusy: (v: boolean) => void) {
  const { connector } = useConnect();
  const h = useHoldings();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async (opts: { quote?: EvmQuote | null; title: string; record?: { net: string; change: CoinChange | null; fee?: bigint | null } }) => {
    if (job.ask.kind === 'watch' || job.ask.kind === 'network') return;
    setWorking(true);
    setBusy(true);
    setError(null);
    try {
      const { result, hash } = await signAsk(job.ask, session, opts.quote ?? null);
      if (hash && opts.record) {
        const { net, change, fee } = opts.record;
        const asset = change?.asset ?? nativeOf(net);
        const amount = change?.asset ? (change.delta < 0n ? -change.delta : change.delta) : 0n;
        await h.addActivity(itemFor('app', asset, amount, { id: `${net}:${hash}`, hash, status: 'pending', app: job.peer.name, fee: fee ? fee.toString() : null }));
        window.setTimeout(() => h.refresh(), 6000);
      }
      const told = await connector.answer(job, result);
      haptic('success');
      const back = job.here ? 'You can go back to the app now.' : `Go back to ${job.peer.name} to continue.`;
      onDone({ peer: job.peer, here: job.here, title: opts.title, text: told ? back : `It was signed, but ${job.peer.name} could not be told. Check the app before you try again.` });
      connector.finishJob(job);
    } catch (e) {
      setError(e instanceof SendError ? e.message : 'This could not be signed. Try again.');
    } finally {
      setWorking(false);
      setBusy(false);
    }
  };
  return { go, no: () => connector.decline(job), working, error, setError };
}

type BodyProps<K extends Job['ask']['kind']> = { job: JobOf<K>; session: Session; onDone: (f: Finished) => void; setBusy: (v: boolean) => void };

function MessageBody({ job, session, onDone, setBusy }: BodyProps<'message'>) {
  const { ask, peer, origin } = job;
  const [accepted, setAccepted] = useState(false);
  const act = useAnswer(job, session, onDone, setBusy);
  const risks: Risk[] = [];
  const base = originRisk(peer, origin);
  if (base) risks.push(base);
  const seen = origin.host ?? peer.host;
  const other = ask.signIn && seen && ask.signIn.domain !== seen && !ask.signIn.domain.endsWith(`.${seen}`) && !seen.endsWith(`.${ask.signIn.domain}`);
  if (other) risks.push({ accept: true, text: `This signs you in to ${ask.signIn?.domain}, but it was sent by ${seen}. Someone may be trying to use your account.` });
  if (ask.text === null) risks.push({ accept: true, text: 'This message is not readable text. If the app did not explain it, reject it.' });
  const strong = risks.some((r) => r.accept);
  return (
    <div>
      <PeerHead peer={peer} origin={origin} title={ask.signIn ? `Sign in to ${peer.name}?` : `Sign a message for ${peer.name}?`} />
      {ask.signIn && !other ? (
        <p className="rounded-2xl bg-raised px-4 py-3.5 text-[15px] leading-[1.5]">{ask.signIn.statement ?? `This proves the wallet is yours. It costs nothing and moves no coins.`}</p>
      ) : (
        <pre className="scroll-area max-h-[34vh] overflow-y-auto whitespace-pre-wrap break-words rounded-2xl bg-raised px-4 py-3.5 font-sans text-[15px] leading-[1.5] text-ink">{ask.text ?? hexOf(ask.bytes)}</pre>
      )}
      {ask.signIn && !other && (
        <More label="Full message">
          <pre className="max-h-[30vh] overflow-y-auto whitespace-pre-wrap break-words rounded-2xl bg-raised px-4 py-3.5 font-sans text-[14px] leading-[1.5] text-ink-2">{ask.text}</pre>
        </More>
      )}
      <Risks list={risks} accepted={accepted} onAccept={setAccepted} />
      <Actions label={ask.signIn ? 'Sign in' : 'Sign'} busyText="Signing" hold={strong} busy={act.working} disabled={strong && !accepted} error={act.error} onGo={() => act.go({ title: ask.signIn ? 'Signed in' : 'Message signed' })} onNo={act.no} />
    </div>
  );
}

function laterRisk(kind: Later, ask: Extract<Job['ask'], { kind: 'typed' }>): Risk | null {
  switch (kind) {
    case 'borrows':
      return { accept: true, text: 'This lets another address borrow in your name. You would have to pay it back.' };
    case 'acts':
      return { accept: true, text: 'This lets the app act with your account later, and the wallet could not check what it would do.' };
    case 'shared': {
      const whole = ask.rows.some((r) => r.depth === 0 && r.key === 'operation' && r.value !== '0');
      return whole
        ? { accept: true, text: 'This can change or empty the shared wallet (Safe) it belongs to. Check it with the other owners first.' }
        : { accept: false, text: 'This approves a payment from a shared wallet (Safe). Check the amount and the address above.' };
    }
    case 'sells':
      return { accept: false, text: 'This signature can sell or swap coins and NFTs that you allowed this app to use. Check above what you give and what you get.' };
    case 'moves':
      return { accept: false, text: 'This signature can move coins or let someone else act for you. Check the amount and the address above.' };
    default:
      return null;
  }
}

function TypedBody({ job, session, onDone, setBusy }: BodyProps<'typed'>) {
  const { ask, peer, origin } = job;
  const [accepted, setAccepted] = useState(false);
  const act = useAnswer(job, session, onDone, setBusy);
  const net = String(ask.chainId);
  const known = network(net);
  const grants = ask.permissions;
  const pays = grants.some((g) => g.pays);
  const person = useIsPerson(net, pays ? null : (grants[0]?.spender ?? null));
  const risks: Risk[] = [];
  const base = originRisk(peer, origin);
  if (base) risks.push(base);
  if (person) risks.push({ accept: true, text: 'This gives your coins to a personal address, not to an app. Scams work this way.' });
  if (grants.some((g) => g.all)) risks.push({ accept: true, text: 'It could take every NFT you have in this collection, now and later.' });
  else if (grants.some((g) => g.amount === null)) risks.push({ accept: false, text: 'There is no limit on how much it can take. Allow this only for an app you trust.' });
  if (pays) risks.push({ accept: false, text: 'This signature is a payment. The coins leave your wallet as soon as the app uses it.' });
  const later = grants.length ? null : laterRisk(laterUse(ask.primaryType), ask);
  if (later) risks.push(later);
  if (ask.cut) risks.push({ accept: true, text: 'This is too long to show in full. Reject it if you do not know what it is.' });
  if (ask.otherChain !== null) risks.push({ accept: false, text: known ? `This signature is for ${known.name}.` : 'This signature is for a network that is not in this wallet.' });
  const strong = risks.some((r) => r.accept);
  return (
    <div>
      <PeerHead peer={peer} origin={origin} title={pays ? `Pay with ${peer.name}?` : grants.some((g) => g.all) ? `Let ${peer.name} move all these NFTs?` : grants.length ? `Let ${peer.name} spend your coins?` : `Sign for ${ask.app ?? peer.name}?`} />
      {grants.length > 0 && <PermissionList net={net} list={grants} most={6} />}
      {(grants.length === 0 || known) && (
        <div className={cx('divide-y divide-line rounded-2xl bg-raised px-4', grants.length > 0 && 'mt-2.5')}>
          {grants.length === 0 && <Detail label="Type">{ask.primaryType}</Detail>}
          {known && (
            <Detail label="Network">
              <NetName net={net} />
            </Detail>
          )}
          {grants.length === 0 && ask.contract && (
            <Detail label="Contract">
              <Address value={ask.contract} />
            </Detail>
          )}
        </div>
      )}
      <More label="Everything you sign" start={grants.length === 0}>
        <dl className="max-h-[34vh] space-y-2 overflow-y-auto rounded-2xl bg-raised px-4 py-3.5 text-[13.5px] leading-[1.45]">
          {ask.rows.map((r, i) => (
            <div key={i} style={{ paddingLeft: Math.min(r.depth, 6) * 12 }} className={r.value === null ? 'font-semibold' : ''}>
              <dt className={r.value === null ? 'text-ink' : 'text-ink-3'}>{r.key}</dt>
              {r.value !== null && <dd className={cx('break-words text-ink', /^0x[0-9a-f]{40}$/i.test(r.value) && 'text-[12px] leading-[19px]')}>{r.value}</dd>}
            </div>
          ))}
        </dl>
      </More>
      <Risks list={risks} accepted={accepted} onAccept={setAccepted} />
      <Actions label={pays ? 'Hold to pay' : grants.length ? 'Hold to allow' : later ? 'Hold to sign' : 'Sign'} busyText="Signing" hold={grants.length > 0 || later !== null || strong} busy={act.working} disabled={strong && !accepted} error={act.error} onGo={() => act.go({ title: grants.length && !pays ? 'Allowed' : 'Signed' })} onNo={act.no} />
    </div>
  );
}

function actionTitle(action: Action, peer: Peer, asset: Asset | null): string {
  switch (action.type) {
    case 'native':
    case 'token':
      return asset && action.amount > 0n ? `Send ${formatAmount(action.amount, asset.decimals, { max: 6 })} ${asset.symbol}?` : `Confirm for ${peer.name}?`;
    case 'approve':
      return action.amount === 0n ? `Stop ${peer.name} from spending ${asset?.symbol ?? 'this token'}?` : `Let ${peer.name} spend ${asset?.symbol ?? 'a token'}?`;
    case 'approveAll':
      return action.on ? `Let ${peer.name} move all these NFTs?` : `Stop ${peer.name} from moving your NFTs?`;
    case 'deploy':
      return 'Create a contract?';
    case 'item':
      return 'Send an NFT?';
    case 'pull':
      return `Confirm for ${peer.name}?`;
    case 'call':
      if (action.name === MANY_STEPS) return `Confirm several steps for ${peer.name}?`;
      return action.name ? `${action.name} with ${peer.name}?` : `Confirm for ${peer.name}?`;
  }
}

function tokenIn(action: Action): string | null | undefined {
  if (action.type === 'native') return null;
  if (action.type === 'token' || action.type === 'pull' || action.type === 'approve') return action.token;
  return undefined;
}

function spenderIn(action: Action): string | null {
  return (action.type === 'approve' && action.amount > 0n) || (action.type === 'approveAll' && action.on) ? action.spender : null;
}

function movesOf(list: Move[], coin: Asset, asset: Asset | null): CoinChange[] {
  return list.map((m) => ({ token: m.token, asset: m.token === null ? coin : asset, delta: -m.amount }));
}

function EvmBody({ job, session, onDone, setBusy }: BodyProps<'evm'>) {
  const { ask, peer, origin } = job;
  const h = useHoldings();
  const net = String(ask.call.chainId);
  const n = mustNetwork(net);
  const coin = nativeOf(net);
  const [accepted, setAccepted] = useState(false);
  const [quote, setQuote] = useState<EvmQuote | null>(null);
  const [quotedAt, setQuotedAt] = useState(0);
  const [preview, setPreview] = useState<Preview | null | undefined>(undefined);
  const [failed, setFailed] = useState<string | null>(null);
  const [limit, setLimit] = useState<'asked' | 'own'>('asked');
  const [own, setOwn] = useState('');
  const act = useAnswer(job, session, onDone, setBusy);
  const { action } = ask;
  const token = tokenIn(action);
  const found = useAsset(net, token === undefined ? null : token);
  const asset = token === undefined ? null : found.asset;
  const spender = spenderIn(action);
  const person = useIsPerson(net, spender);
  const editable = action.type === 'approve' && action.amount > 0n && !action.fixed && asset !== null;
  const ownRaw = editable && limit === 'own' && asset ? parseAmount(own, asset.decimals) : null;
  const call = useMemo(() => (editable && limit === 'own' && ownRaw !== null && spender ? { ...ask.call, data: approveData(spender, ownRaw) } : ask.call), [ask.call, editable, limit, ownRaw, spender]);
  const latest = useRef(call);
  latest.current = call;

  useEffect(() => {
    let alive = true;
    const load = () =>
      evmQuote(call).then(
        (q) => {
          if (!alive) return;
          setQuote(q);
          setQuotedAt(Date.now());
          setFailed(null);
        },
        (e: unknown) => alive && setFailed(inWords(e, 'The network did not answer. Check your connection and try again.')),
      );
    setQuote(null);
    load();
    const timer = window.setInterval(() => document.visibilityState === 'visible' && load(), 15_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [call]);

  useEffect(() => {
    let alive = true;
    setPreview(undefined);
    previewEvm({ chainId: call.chainId, from: call.from, to: call.to, value: call.value, data: call.data }).then((p) => alive && setPreview(p));
    return () => {
      alive = false;
    };
  }, [call]);

  const short = quote ? call.value + quote.fee.max > quote.nativeBalance : false;
  const trouble = quote?.trouble ?? (preview?.reverted ? 'The contract does not accept it right now.' : null);
  const risks: Risk[] = [];
  const base = originRisk(peer, origin);
  if (base) risks.push(base);
  if (person) risks.push({ accept: true, text: 'This gives your coins to a personal address, not to an app. Scams work this way.' });
  if ((action.type === 'approveAll' && action.on) || preview?.effects.everything.length) risks.push({ accept: true, text: 'It could take every NFT you have in this collection, now and later.' });
  if (action.type === 'approve' && action.unlimited && limit === 'asked') risks.push({ accept: false, text: `There is no limit on how much ${asset?.symbol ?? 'of this token'} it can take. Set your own limit if you are not sure.` });
  if (trouble && !short) risks.push({ accept: true, text: `This will probably fail, and the network fee is still lost. ${trouble}` });
  const sure = movesOf(sureMoves(action, call.value, call.from), coin, asset);
  const unseen = preview === null && !trouble && (action.type === 'call' || action.type === 'deploy');
  if (unseen) risks.push({ accept: action.type === 'call' && action.name === null, text: `The wallet could not check what ${sure.length ? 'else this' : 'this'} does. Go on only if you trust this app.` });
  const strong = risks.some((r) => r.accept);
  const price = h.priceOf(coin);
  const wait = !quote || (editable && limit === 'own' && ownRaw === null);
  const grantOnly = action.type === 'approve' || action.type === 'approveAll';
  const total = action.type === 'approve' ? preview?.effects.grants.find((g) => g.token === action.token && g.spender === action.spender) : undefined;
  const asked: Permission | null = action.type === 'approve' && action.amount > 0n && !editable && found.ready ? (total ?? { token: action.token, spender: action.spender, amount: action.unlimited ? null : action.amount, until: null }) : null;
  const adds = action.type === 'approve' && action.fixed && action.token === call.to && !total;
  const others = preview?.effects.grants.filter((g) => !(action.type === 'approve' && g.token === action.token && g.spender === action.spender)) ?? [];
  const moves = preview ? Boolean(preview.effects.coins.length || preview.effects.items.length) : sure.length > 0;
  const to = action.type === 'native' || action.type === 'token' || action.type === 'pull' || action.type === 'item' ? action.to : null;

  const go = async () => {
    let q = quote;
    if (!q || Date.now() - quotedAt > QUOTE_FRESH_MS) {
      setBusy(true);
      try {
        q = await evmQuote(latest.current);
        setQuote(q);
        setQuotedAt(Date.now());
      } catch {
        act.setError('The network did not answer. Check your connection and try again.');
        return;
      } finally {
        setBusy(false);
      }
    }
    const seen = preview?.effects.coins ?? sure;
    const paid = seen.find((c) => c.delta < 0n && c.asset) ?? seen.find((c) => c.asset) ?? null;
    await act.go({ quote: q, title: ask.send ? (grantOnly ? 'Allowed' : 'Sent') : 'Signed', record: ask.send ? { net, change: paid, fee: q.fee.typical } : undefined });
  };

  return (
    <div>
      <PeerHead peer={peer} origin={origin} title={actionTitle(action, peer, asset)} />
      {editable && asset && (
        <div className="mb-2.5 rounded-2xl bg-raised p-3">
          <Segmented
            id="spend-limit"
            small
            className="w-full"
            value={limit}
            onChange={(v) => {
              setLimit(v);
              if (v === 'own' && !own && action.type === 'approve' && !action.unlimited) setOwn(trimDecimal(toDecimal(action.amount, asset.decimals), asset.decimals));
            }}
            options={[
              { value: 'asked', label: action.type === 'approve' && action.unlimited ? 'No limit' : 'As asked' },
              { value: 'own', label: 'My limit' },
            ]}
          />
          <div className="flex h-[52px] items-center justify-between gap-3 px-2">
            <span className="shrink-0 text-[15px] text-ink-2">Can spend up to</span>
            {limit === 'asked' ? (
              <span className="text-[16px] font-semibold tnum">{action.type === 'approve' && !action.unlimited ? limitText(action.amount, asset) : `All your ${asset.symbol}`}</span>
            ) : (
              <label className="flex min-w-0 flex-1 items-center justify-end gap-2">
                <input value={own} onChange={(e) => setOwn(e.target.value.replace(',', '.'))} inputMode="decimal" autoComplete="off" placeholder="0" aria-label={`Spending limit in ${asset.symbol}`} className={cx('h-10 w-full min-w-0 max-w-[132px] rounded-xl bg-sheet px-3 text-right text-[16px] font-semibold tnum outline-none ring-1 ring-line focus:ring-2 focus:ring-focus', own !== '' && ownRaw === null && 'ring-down')} />
                <span className="text-[15px] font-semibold">{asset.symbol}</span>
              </label>
            )}
          </div>
        </div>
      )}
      {asked && (
        <div className="mb-2.5">
          <PermissionCard net={net} permission={asked} more={adds} />
        </div>
      )}
      {!trouble && (preview === undefined || (preview === null && !found.ready)) && !grantOnly && <Outcome effects={null} busy empty="" />}
      {!trouble && preview && (moves || !grantOnly) && <Outcome effects={preview.effects} busy={false} empty="No coins move in this step." />}
      {!trouble && preview === null && found.ready && moves && <Changes list={sure} />}
      {others.length > 0 && (
        <div className="mt-2.5">
          <PermissionList net={net} list={others} most={4} />
        </div>
      )}
      <div className="mt-2.5 divide-y divide-line rounded-2xl bg-raised px-4">
        {spender && !asked && (
          <Detail label="Who">
            <Address value={spender} />
          </Detail>
        )}
        {to && (
          <Detail label="To">
            <Address value={to} />
          </Detail>
        )}
        <Detail label="Network">
          <NetName net={net} />
        </Detail>
        <Detail label="Network fee">
          {quote ? (
            <span className="block text-right tnum">
              <span className="block">
                {formatAmount(quote.fee.typical, n.decimals, { max: 6 })} {n.symbol}
              </span>
              {price !== null && <span className="block text-[13px] font-normal text-ink-3">{h.money(toNumber(quote.fee.typical, n.decimals) * price)}</span>}
            </span>
          ) : failed ? (
            <span className="text-down">Not available</span>
          ) : (
            <Skeleton className="h-5 w-24" />
          )}
        </Detail>
      </div>
      {call.to && action.type !== 'native' && (
        <More label="Contract and data">
          <div className="rounded-2xl bg-raised px-4 pb-3.5">
            <Detail label="Contract">
              <Address value={call.to} />
            </Detail>
            <p className="mono-addr max-h-[22vh] overflow-y-auto break-all text-[12px] leading-[1.6] text-ink-3">{call.data}</p>
          </div>
        </More>
      )}
      <Risks list={risks} accepted={accepted} onAccept={setAccepted} />
      {short && quote && (
        <Notice tone="warn" className="mt-3">
          You need {formatAmount(call.value + quote.fee.max, n.decimals, { max: 6 })} {n.symbol} on {n.name} for this, and you have {formatAmount(quote.nativeBalance, n.decimals, { max: 6 })}.
        </Notice>
      )}
      <Actions label={ask.send ? (grantOnly ? 'Hold to allow' : 'Hold to confirm') : 'Hold to sign'} busyText={ask.send ? 'Sending' : 'Signing'} hold busy={act.working} disabled={wait || short || (strong && !accepted)} error={act.error ?? failed} onGo={go} onNo={act.no} />
    </div>
  );
}

const MOST_PREVIEWS = 10;

function SolBody({ job, session, onDone, setBusy }: BodyProps<'sol'>) {
  const { ask, peer, origin } = job;
  const h = useHoldings();
  const me = session.addresses.sol;
  const [accepted, setAccepted] = useState(false);
  const [previews, setPreviews] = useState<SolPreview[] | null>(null);
  const act = useAnswer(job, session, onDone, setBusy);
  const n = mustNetwork('sol');

  useEffect(() => {
    let alive = true;
    const blank: SolPreview = { effects: null, risks: [], failed: false, fee: null, balance: null };
    Promise.all(ask.txs.slice(0, MOST_PREVIEWS).map((t) => previewSol(t, me).catch(() => blank))).then((p) => alive && setPreviews(p));
    return () => {
      alive = false;
    };
  }, [ask.txs, me]);

  const single = ask.txs.length === 1;
  const first = previews?.[0] ?? null;
  const fee = previews?.reduce((s, p) => s + (p.fee ?? 0n), 0n) ?? null;
  const coins = previews?.flatMap((p) => p.effects?.coins ?? []) ?? [];
  const sums = new Map<string, CoinChange>();
  for (const c of coins) {
    const k = c.token ?? 'native';
    const prev = sums.get(k);
    sums.set(k, prev ? { ...prev, delta: prev.delta + c.delta } : c);
  }
  const net = [...sums.values()].filter((c) => c.delta !== 0n);
  const whole = previews !== null && previews.length === ask.txs.length && previews.every((p) => p.effects !== null);
  const effects: Effects | null = whole || (net.length && !single) ? { coins: net, items: [], grants: [], everything: [] } : null;
  const risks: Risk[] = [];
  const base = originRisk(peer, origin);
  if (base) risks.push(base);
  const kinds = new Set([...ask.txs.flatMap((t) => solRisks(t, me)), ...(previews?.flatMap((p) => p.risks) ?? [])].map((r) => r.kind));
  if (kinds.has('account')) risks.push({ accept: true, text: 'This hands your whole Solana account to someone else. You would lose everything in it.' });
  if (kinds.has('owner')) risks.push({ accept: true, text: 'This hands one of your token accounts to someone else. You would lose the coins in it.' });
  if (kinds.has('allow')) risks.push({ accept: true, text: 'This lets another address take coins from you later, without asking again.' });
  if (kinds.has('later')) risks.push({ accept: false, text: 'This can be sent at any time later, not only now.' });
  if (single && first?.failed) risks.push({ accept: true, text: 'This will probably fail, and the network fee is still lost.' });
  else if (previews !== null && !whole) risks.push({ accept: true, text: single ? 'The wallet could not check what this does. Go on only if you trust this app.' : 'The wallet could not check all of these transactions. Go on only if you trust this app.' });
  const strong = risks.some((r) => r.accept);
  const price = h.priceOf(nativeOf('sol'));
  const paid = net.find((c) => c.delta < 0n && c.asset) ?? net.find((c) => c.asset) ?? null;
  return (
    <div>
      <PeerHead peer={peer} origin={origin} title={single ? `Confirm for ${peer.name}?` : `Confirm ${ask.txs.length} transactions?`} />
      {(previews === null || effects) && <Outcome effects={effects} busy={previews === null} empty="No coins move in this step." />}
      <div className="mt-2.5 divide-y divide-line rounded-2xl bg-raised px-4">
        <Detail label="Network">
          <NetName net="sol" />
        </Detail>
        <Detail label="Network fee">
          {fee === null ? (
            <Skeleton className="h-5 w-24" />
          ) : (
            <span className="block text-right tnum">
              <span className="block">{fee === 0n ? 'Paid by the app' : `${formatAmount(fee, n.decimals, { max: 9 })} SOL`}</span>
              {fee > 0n && price !== null && <span className="block text-[13px] font-normal text-ink-3">{h.money(toNumber(fee, n.decimals) * price)}</span>}
            </span>
          )}
        </Detail>
      </div>
      <Risks list={risks} accepted={accepted} onAccept={setAccepted} />
      <Actions label="Hold to confirm" busyText={ask.send ? 'Sending' : 'Signing'} hold busy={act.working} disabled={previews === null || (strong && !accepted)} error={act.error} onGo={() => act.go({ title: ask.send ? 'Sent' : 'Signed', record: { net: 'sol', change: paid, fee } })} onNo={act.no} />
    </div>
  );
}

function tronTitle(action: TronAction, peer: Peer, asset: Asset | null): string {
  switch (action.type) {
    case 'send':
      return `Send ${formatAmount(action.amount, 6, { max: 6 })} TRX?`;
    case 'asset':
      return 'Send a TRC-10 token?';
    case 'stake':
      return action.on ? `Stake ${formatAmount(action.amount, 6, { max: 6 })} TRX?` : `Unstake ${formatAmount(action.amount, 6, { max: 6 })} TRX?`;
    case 'lend':
      return action.on ? 'Lend your energy or bandwidth?' : 'Take back your energy or bandwidth?';
    case 'vote':
      return 'Vote with your staked TRX?';
    case 'collect':
      return 'Collect your TRX?';
    case 'contract':
      return actionTitle(action.action, peer, asset);
  }
}

function TronBody({ job, session, onDone, setBusy }: BodyProps<'tron'>) {
  const { ask, peer, origin } = job;
  const { tx } = ask;
  const [accepted, setAccepted] = useState(false);
  const act = useAnswer(job, session, onDone, setBusy);
  const inner = tx.action.type === 'contract' ? tx.action.action : null;
  const token = inner ? tokenIn(inner) : undefined;
  const found = useAsset('tron', token === undefined ? null : token);
  const asset = token === undefined ? null : found.asset;
  const spender = inner ? spenderIn(inner) : null;
  const trx = nativeOf('tron');
  const moved: CoinChange[] = [];
  if (tx.action.type === 'send') moved.push({ token: null, asset: trx, delta: -tx.action.amount });
  if (tx.action.type === 'contract' && inner) moved.push(...movesOf(sureMoves(inner, tx.action.value, tx.owner), trx, asset));
  const risks: Risk[] = [];
  const base = originRisk(peer, origin);
  if (base) risks.push(base);
  if (inner?.type === 'approve' && inner.unlimited) risks.push({ accept: true, text: `There is no limit on how much ${asset?.symbol ?? 'of this token'} it can take, now and later.` });
  if (inner?.type === 'approveAll' && inner.on) risks.push({ accept: true, text: 'It could take every NFT you have in this collection, now and later.' });
  if (tx.action.type === 'lend' && tx.action.on) risks.push({ accept: false, text: 'Another address will use this energy or bandwidth until you take it back.' });
  if (inner?.type === 'call') risks.push({ accept: inner.name === null, text: `The wallet could not check what ${moved.length ? 'else this' : 'this'} does. Go on only if you trust this app.` });
  const strong = risks.some((r) => r.accept);
  const to = tx.action.type === 'send' || tx.action.type === 'asset' || tx.action.type === 'lend' ? tx.action.to : inner?.type === 'token' || inner?.type === 'pull' || inner?.type === 'item' ? inner.to : null;
  return (
    <div>
      <PeerHead peer={peer} origin={origin} title={tronTitle(tx.action, peer, asset)} />
      {moved.length > 0 && <Changes list={moved} />}
      <div className={cx('divide-y divide-line rounded-2xl bg-raised px-4', moved.length > 0 && 'mt-2.5')}>
        {inner?.type === 'approve' && inner.amount > 0n && (
          <Detail label="Can spend">
            <span className={cx(inner.unlimited && 'text-down')}>{inner.unlimited ? 'No limit' : limitText(inner.amount, asset)}</span>
          </Detail>
        )}
        {tx.action.type === 'asset' && <Detail label="Amount">{`${tx.action.amount} of token ${tx.action.id}`}</Detail>}
        {spender && (
          <Detail label="Who">
            <Address value={spender} />
          </Detail>
        )}
        {to && (
          <Detail label="To">
            <Address value={to} />
          </Detail>
        )}
        {tx.action.type === 'contract' && (
          <Detail label="Contract">
            <Address value={tx.action.contract} />
          </Detail>
        )}
        <Detail label="Network">
          <NetName net="tron" />
        </Detail>
        {tx.feeLimit > 0n && <Detail label="Highest fee">{formatAmount(tx.feeLimit, 6, { max: 6 })} TRX</Detail>}
      </div>
      <Risks list={risks} accepted={accepted} onAccept={setAccepted} />
      <Actions label={spender ? 'Hold to allow' : 'Hold to confirm'} busyText="Signing" hold busy={act.working} disabled={strong && !accepted} error={act.error} onGo={() => act.go({ title: 'Signed', record: { net: 'tron', change: moved.find((m) => m.asset) ?? null } })} onNo={act.no} />
    </div>
  );
}

function LineValue({ value, mono }: { value: string; mono?: boolean }) {
  if (mono && value.length > 24) return <Address value={value} />;
  return <span className={cx('block whitespace-pre-wrap break-words', value.length > 60 && 'text-[13.5px] leading-[1.45]')}>{value}</span>;
}

function OtherBody({ job, session, onDone, setBusy }: BodyProps<'other'>) {
  const { ask, peer, origin } = job;
  const h = useHoldings();
  const [accepted, setAccepted] = useState(false);
  const act = useAnswer(job, session, onDone, setBusy);
  const coin = nativeOf(ask.net);
  const risks: Risk[] = [];
  const base = originRisk(peer, origin);
  if (base) risks.push(base);
  const entry = ask.what === 'message' ? readSignIn(ask.text) : null;
  const seen = origin.host ?? peer.host;
  if (entry && seen && entry.domain !== seen && !entry.domain.endsWith(`.${seen}`) && !seen.endsWith(`.${entry.domain}`)) risks.push({ accept: true, text: `This signs you in to ${entry.domain}, but it was sent by ${seen}. Someone may be trying to use your account.` });
  risks.push(...ask.cautions);
  const strong = risks.some((r) => r.accept);
  const moves: CoinChange[] = ask.moves.map((m) => ({ token: m.asset.address, asset: m.asset, delta: m.delta }));
  const out = moves.filter((m) => m.delta < 0n);
  const paid = out[0] ?? moves[0] ?? null;
  const pay = ask.to && out.length === 1 && moves.length === 1 && out[0].asset ? out[0].asset : null;
  const signIn = ask.title === 'signIn' || entry !== null;
  const title = ask.what === 'message' ? (signIn ? `Sign in to ${peer.name}?` : ask.title ? `Sign for ${ask.title}?` : `Sign a message for ${peer.name}?`) : pay ? `Send ${formatAmount(-out[0].delta, pay.decimals, { max: 6 })} ${pay.symbol}?` : `Confirm for ${peer.name}?`;
  const { fee } = ask;
  const price = fee && fee.symbol === coin.symbol ? h.priceOf(coin) : null;
  const firm = ask.what === 'tx' || ask.grants.length > 0 || strong;
  return (
    <div>
      <PeerHead peer={peer} origin={origin} title={title} />
      {ask.text !== null && <pre className="scroll-area max-h-[34vh] overflow-y-auto whitespace-pre-wrap break-words rounded-2xl bg-raised px-4 py-3.5 font-sans text-[15px] leading-[1.5] text-ink">{ask.text}</pre>}
      {moves.length > 0 && <Changes list={moves} />}
      {ask.what === 'tx' && !moves.length && !ask.lines.length && !ask.grants.length && <p className="rounded-2xl bg-raised px-4 py-3.5 text-[14.5px] leading-[1.5] text-ink-2">No coins move in this step.</p>}
      {ask.grants.length > 0 && (
        <div className={cx(moves.length > 0 && 'mt-2.5')}>
          <PermissionList net={ask.net} list={ask.grants} most={4} />
        </div>
      )}
      <div className={cx('divide-y divide-line rounded-2xl bg-raised px-4', (moves.length > 0 || ask.text !== null || ask.grants.length > 0 || (ask.what === 'tx' && !ask.lines.length)) && 'mt-2.5')}>
        {ask.to && (
          <Detail label="To">
            <Address value={ask.to} />
          </Detail>
        )}
        {ask.lines.map((l, i) => (
          <Detail key={i} label={l.label}>
            <LineValue value={l.label === 'Action' ? l.value.charAt(0).toUpperCase() + l.value.slice(1) : l.value} mono={l.mono} />
          </Detail>
        ))}
        <Detail label="Network">
          <NetName net={ask.net} />
        </Detail>
        {fee && (
          <Detail label="Network fee">
            <span className="block text-right tnum">
              <span className="block">{`${fee.most ? 'Up to ' : ''}${formatAmount(fee.amount, fee.decimals, { max: 8 })} ${fee.symbol}`}</span>
              {price !== null && fee.amount > 0n && <span className="block text-[13px] font-normal text-ink-3">{h.money(toNumber(fee.amount, fee.decimals) * price)}</span>}
            </span>
          </Detail>
        )}
      </div>
      {ask.raw && (
        <More label="Full details">
          <pre className="max-h-[30vh] overflow-y-auto whitespace-pre-wrap break-all rounded-2xl bg-raised px-4 py-3.5 font-mono text-[12.5px] leading-[1.5] text-ink-2">{ask.raw}</pre>
        </More>
      )}
      <Risks list={risks} accepted={accepted} onAccept={setAccepted} />
      <Actions
        label={ask.what === 'message' && !firm ? (signIn ? 'Sign in' : 'Sign') : ask.what === 'message' ? 'Hold to sign' : 'Hold to confirm'}
        busyText={ask.send ? 'Sending' : 'Signing'}
        hold={firm}
        busy={act.working}
        disabled={strong && !accepted}
        error={act.error}
        onGo={() => act.go({ title: ask.what === 'message' ? (signIn ? 'Signed in' : 'Message signed') : ask.send ? 'Sent' : 'Signed', record: ask.what === 'tx' ? { net: ask.net, change: paid, fee: fee && fee.symbol === coin.symbol ? fee.amount : null } : undefined })}
        onNo={act.no}
      />
    </div>
  );
}

function NetworkBody({ job, onDone, setBusy }: Omit<BodyProps<'network'>, 'session'>) {
  const { connector } = useConnect();
  const own = useOwnNets();
  const { ask, peer, origin } = job;
  const { net } = ask;
  const [accepted, setAccepted] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const risks: Risk[] = [];
  const base = originRisk(peer, origin);
  if (base) risks.push(base);
  risks.push(ask.listed ? { accept: false, text: 'This is a public network. Its coins and apps are separate from the ones you have now.' } : { accept: true, text: 'This network is not on the public list. A bad one can show wrong balances. Add it only if you trust this app.' });
  const strong = risks.some((r) => r.accept);
  const go = async () => {
    setWorking(true);
    setBusy(true);
    setError(null);
    try {
      const rpc = await goodUrls(net.chainId, net.rpc);
      if (!rpc.length) {
        setError('This network did not answer. Try again, or reject it.');
        return;
      }
      await own.add({ ...net, rpc: [...rpc, ...net.rpc.filter((u) => ask.listed && !rpc.includes(u))] });
      const told = await connector.answerNetwork(job, net.chainId);
      haptic('success');
      onDone({ peer, here: job.here, title: `${net.name} added`, text: told ? (job.here ? 'You can go back to the app now.' : `Go back to ${peer.name} to continue.`) : `It is in your wallet now, but ${peer.name} could not be told. Try again in the app.` });
      connector.finishJob(job);
    } catch {
      setError('That did not save. Try again.');
    } finally {
      setWorking(false);
      setBusy(false);
    }
  };
  return (
    <div>
      <PeerHead peer={peer} origin={origin} title={`Add ${net.name}?`} />
      <div className="divide-y divide-line rounded-2xl bg-raised px-4">
        <Detail label="Coin">{net.symbol}</Detail>
        <Detail label="Chain ID">{net.chainId}</Detail>
        <Detail label="RPC address">
          <span className="break-all">{hostOf(net.rpc[0])}</span>
        </Detail>
        {net.explorer && (
          <Detail label="Explorer">
            <span className="break-all">{hostOf(net.explorer)}</span>
          </Detail>
        )}
      </div>
      <Risks list={risks} accepted={accepted} onAccept={setAccepted} />
      <Actions label="Add network" busyText="Checking" hold={false} busy={working} disabled={strong && !accepted} error={error} onGo={go} onNo={() => connector.decline(job)} />
    </div>
  );
}

function ReadingBody({ peer }: { peer: Peer }) {
  return (
    <div className="flex flex-col items-center pb-6 pt-4 text-center">
      <span className="inline-flex h-14 w-14 items-center justify-center text-ink">
        <Spinner size={34} />
      </span>
      <h3 className="mt-4 text-[20px] font-semibold tracking-[-0.02em]">Checking the request</h3>
      <p className="mt-1.5 max-w-[34ch] text-[15px] leading-[1.5] text-ink-2">{peer.name} asked for something. The wallet is reading what it does.</p>
    </div>
  );
}

function WatchBody({ job, onDone, setBusy }: Omit<BodyProps<'watch'>, 'session'>) {
  const { connector } = useConnect();
  const h = useHoldings();
  const { ask, peer, origin } = job;
  const { asset, ready } = useAsset(ask.net, ask.address);
  const base = originRisk(peer, origin);
  const [accepted, setAccepted] = useState(false);
  return (
    <div>
      <PeerHead peer={peer} origin={origin} title={asset ? `Show ${asset.symbol} in this wallet?` : 'Show a token in this wallet?'} />
      <div className="divide-y divide-line rounded-2xl bg-raised px-4">
        <Detail label="Token">{ready ? asset ? asset.name : <span className="text-down">Not found</span> : <Skeleton className="h-5 w-24" />}</Detail>
        <Detail label="Contract">
          <Address value={ask.address} />
        </Detail>
        <Detail label="Network">
          <NetName net={ask.net} />
        </Detail>
      </div>
      <Risks list={[...(base ? [base] : []), { accept: false, text: 'Anyone can make a token with any name. Seeing it here does not mean it has value.' }]} accepted={accepted} onAccept={setAccepted} />
      <Actions
        label="Add to my coins"
        busyText=""
        hold={false}
        busy={false}
        disabled={!asset || (Boolean(base?.accept) && !accepted)}
        error={null}
        onGo={async () => {
          if (!asset) return;
          setBusy(true);
          await h.setEnabled(asset, true);
          await connector.answer(job, true);
          setBusy(false);
          onDone({ peer, here: job.here, title: `${asset.symbol} added`, text: 'You see it in your list of coins now.' });
          connector.finishJob(job);
        }}
        onNo={() => connector.decline(job)}
      />
    </div>
  );
}

function PairingBody({ pairing, onClose }: { pairing: Pairing; onClose: () => void }) {
  const failed = pairing.state === 'failed';
  return (
    <div className="flex flex-col items-center pb-2 pt-4 text-center">
      {failed ? (
        <span className="inline-flex h-14 w-14 items-center justify-center rounded-full bg-down/10 text-down">
          <IconWarn size={26} />
        </span>
      ) : (
        <span className="inline-flex h-14 w-14 items-center justify-center text-ink">
          <Spinner size={34} />
        </span>
      )}
      <h3 className="mt-4 text-[20px] font-semibold tracking-[-0.02em]">{failed ? 'Could not connect' : 'Connecting to the app'}</h3>
      <p className="mt-1.5 max-w-[34ch] text-[15px] leading-[1.5] text-ink-2">{pairing.text ?? 'This takes a few seconds.'}</p>
      <Button kind="secondary" className="mt-6" onClick={onClose}>
        {failed ? 'Close' : 'Cancel'}
      </Button>
    </div>
  );
}

function FinishedBody({ finished, onClose }: { finished: Finished; onClose: () => void }) {
  const leave = finished.here && canLeave(finished.peer.back);
  return (
    <div className="flex flex-col items-center pb-2 pt-4 text-center">
      <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={spring.bouncy} className="inline-flex h-16 w-16 items-center justify-center rounded-full bg-up text-white">
        <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <motion.path d="m5 12.5 4.5 4.5L19 7.5" initial={{ pathLength: 0.02, pathSpacing: 3, opacity: 0 }} animate={{ pathLength: 1, pathSpacing: 3, opacity: 1 }} transition={{ duration: 0.4, delay: 0.15, ease: [0.22, 1, 0.36, 1], opacity: { duration: 0.01, delay: 0.15 } }} />
        </svg>
      </motion.span>
      <h3 className="mt-4 text-balance text-[21px] font-semibold tracking-[-0.02em]">{finished.title}</h3>
      <p className="mt-1.5 max-w-[34ch] text-[15px] leading-[1.5] text-ink-2">{finished.text}</p>
      <Button
        className="mt-6"
        onClick={() => {
          onClose();
          if (leave) leaveToApp(finished.peer.back);
        }}
      >
        {leave ? 'Back to the app' : 'Done'}
      </Button>
      {leave && (
        <Button kind="ghost" size="md" className="mt-2" onClick={onClose}>
          Stay here
        </Button>
      )}
    </div>
  );
}

function JobBody({ job, ...rest }: { job: Job; session: Session; onDone: (f: Finished) => void; setBusy: (v: boolean) => void }) {
  switch (job.ask.kind) {
    case 'message':
      return <MessageBody job={job as JobOf<'message'>} {...rest} />;
    case 'typed':
      return <TypedBody job={job as JobOf<'typed'>} {...rest} />;
    case 'evm':
      return <EvmBody job={job as JobOf<'evm'>} {...rest} />;
    case 'sol':
      return <SolBody job={job as JobOf<'sol'>} {...rest} />;
    case 'tron':
      return <TronBody job={job as JobOf<'tron'>} {...rest} />;
    case 'other':
      return <OtherBody job={job as JobOf<'other'>} {...rest} />;
    case 'network':
      return <NetworkBody job={job as JobOf<'network'>} onDone={rest.onDone} setBusy={rest.setBusy} />;
    case 'watch':
      return <WatchBody job={job as JobOf<'watch'>} onDone={rest.onDone} setBusy={rest.setBusy} />;
  }
}

type View = { key: string; title: string; body: ReactNode; close: () => void };

export function AskSheets({ session }: { session: Session }) {
  const { state, connector } = useConnect();
  const depth = useSheetDepth();
  const [busy, setBusy] = useState(false);
  const [finished, setFinished] = useState<Finished | null>(null);
  const shown = useRef(false);
  const kept = useRef<View | null>(null);
  const { offer, job, pairing, reading } = state;

  let view: View | null = null;
  if (finished) view = { key: 'done', title: finished.title, body: <FinishedBody finished={finished} onClose={() => setFinished(null)} />, close: () => setFinished(null) };
  else if (offer) view = { key: `offer:${offer.id}`, title: 'Connection request', body: <OfferBody offer={offer} onDone={setFinished} setBusy={setBusy} />, close: () => connector.refuse(offer) };
  else if (job) view = { key: `job:${job.id}`, title: 'Request', body: <JobBody job={job} session={session} onDone={setFinished} setBusy={setBusy} />, close: () => connector.decline(job) };
  else if (reading) view = { key: 'reading', title: 'Request', body: <ReadingBody peer={reading} />, close: () => undefined };
  else if (pairing) view = { key: 'pairing', title: 'Connect an app', body: <PairingBody pairing={pairing} onClose={() => connector.clearPairing()} />, close: () => connector.clearPairing() };

  const open = view !== null && (depth === 0 || shown.current);
  shown.current = open;
  if (view) kept.current = view;
  const now = view ?? kept.current;

  return (
    <Sheet open={open} onClose={() => view?.close()} title={now?.title ?? ''} busy={busy} hideTitle>
      {now && (
        <motion.div key={now.key} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}>
          {now.body}
        </motion.div>
      )}
    </Sheet>
  );
}

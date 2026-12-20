import { getAddress } from 'ethers';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Token, USDT_BSC, chainById, explorerTx, tokenKey } from '../chain/chains';
import { formatAmount, formatFiat, parseAmount, shortAddress, toDecimal, trimDecimal } from '../chain/format';
import { SendError, SendPlan, checkPlan, maxSendable, planSend, readRecipient, sendPlan } from '../chain/send';
import { itemFor } from '../app/activity';
import { VaultInfo, api } from '../app/api';
import { readClipboard } from '../app/clipboard';
import { useHoldings, useMoney } from '../app/holdings';
import { useNav } from '../app/nav';
import { useWallet } from '../app/store';
import { IconCheck, IconExternal, IconPaste, IconScan } from '../ui/icons';
import { Btn, Field, HoldBtn, Notice, Row, Screen, Sheet, TopBar, cx } from '../ui/kit';
import { TokenButton, TokenSheet } from './pickers';
import { ScanSheet } from './scan';

export function FeeText({ plan }: { plan: SendPlan }) {
  const chain = chainById(plan.token.chainId);
  if (plan.fee.gasless) {
    return (
      <span className="text-right">
        <span className="block text-ok">Free</span>
        <span className="block text-[12.5px] font-normal text-subtle">Digamber pays it on BNB Chain</span>
      </span>
    );
  }
  return (
    <span className="tnum">
      About {formatAmount(plan.fee.typical, 18, { max: 6 })} {chain.native.symbol}
    </span>
  );
}

export function useSettleRefresh() {
  const { refresh } = useHoldings();
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);
  return () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [0, 4000, 12000].map((ms) => window.setTimeout(() => refresh(), ms));
  };
}

export function Sent({ amount, token, to, hash, title = 'On its way', onDone }: { amount: bigint; token: Token; to: string; hash: string | null; title?: string; onDone: () => void }) {
  const chain = chainById(token.chainId);
  const stable = token.symbol === 'USDT' || token.symbol === 'USDC';
  return (
    <Screen footer={<Btn onClick={onDone}>Done</Btn>}>
      <div className="flex flex-1 flex-col items-center justify-center px-6 pt-safe text-center">
        <span className="inline-flex h-14 w-14 items-center justify-center rounded-full bg-ok/12 text-ok">
          <IconCheck size={28} strokeWidth={2.4} />
        </span>
        <h1 className="mt-5 text-[24px] font-semibold">{title}</h1>
        <p className="tnum mt-2 text-[15.5px] text-muted">
          {formatAmount(amount, token.decimals, { stable, max: 8 })} {token.symbol} to {to}
        </p>
        <p className="mt-1 text-[14px] text-subtle">It usually arrives within a minute on {chain.name}.</p>
        {hash && (
          <a href={explorerTx(token.chainId, hash)} target="_blank" rel="noopener noreferrer" className="mt-6 inline-flex h-11 items-center gap-2 rounded-xl bg-surface-2 px-4 text-[15px] font-semibold hover:bg-surface-3">
            View transaction
            <IconExternal size={17} />
          </a>
        )}
      </div>
    </Screen>
  );
}

export function Send({ initialKey, initialTo }: { initialKey?: string; initialTo?: string }) {
  const { back, reset } = useNav();
  const { session, me, config } = useWallet();
  const { holdings, balanceOf, usdOf, fiat, addActivity } = useHoldings();
  const { currency } = useMoney();
  const settle = useSettleRefresh();
  const start = holdings.find((h) => tokenKey(h.token) === initialKey)?.token || USDT_BSC;
  const [token, setToken] = useState<Token>(start);
  const [to, setTo] = useState(initialTo || '');
  const [amount, setAmount] = useState('');
  const [picking, setPicking] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [plan, setPlan] = useState<SendPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [vault, setVault] = useState<VaultInfo | null>(null);
  const [done, setDone] = useState<{ hash: string; amount: bigint; to: string } | null>(null);
  const from = session?.address || '';
  const balance = balanceOf(token);
  const stable = token.symbol === 'USDT' || token.symbol === 'USDC';

  useEffect(() => {
    if (!me?.signedIn) return;
    api
      .vault()
      .then(setVault)
      .catch(() => setVault(null));
  }, [me?.signedIn]);

  const recipient = useMemo(() => readRecipient(to), [to]);
  const raw = parseAmount(amount, token.decimals);
  const toVault = Boolean(recipient && vault?.depositAddress && getAddress(vault.depositAddress) === recipient.address);
  const minDeposit = vault ? parseAmount(vault.minDeposit, USDT_BSC.decimals) : null;

  const toError = !to.trim()
    ? null
    : !recipient
      ? 'This is not a wallet address. Check it and try again.'
      : from && recipient.address === getAddress(from)
        ? 'This is the address of this wallet.'
        : toVault && tokenKey(token) !== tokenKey(USDT_BSC)
          ? 'Your Vault takes only USDT on BNB Chain. Other coins sent to this address can be lost.'
          : null;
  const amountError =
    amount && raw === null
      ? `Enter a number with up to ${token.decimals} decimals.`
      : raw !== null && raw > balance
        ? `You have ${formatAmount(balance, token.decimals, { stable, max: 8 })} ${token.symbol}.`
        : toVault && raw !== null && minDeposit !== null && raw < minDeposit
          ? `Your Vault credits deposits of at least ${vault?.minDeposit} USDT.`
          : null;
  const ready = Boolean(recipient && !toError && raw && raw > 0n && !amountError);
  const usd = raw ? usdOf(token, raw) : null;

  const review = async () => {
    if (!ready || !recipient || !raw) return;
    setBusy(true);
    setError(null);
    try {
      const p = await planSend({ token, from, to: recipient.address, amount: raw, allowGasless: Boolean(config?.gasless) });
      checkPlan(p, balance);
      setPlan(p);
    } catch (e) {
      setError(e instanceof SendError ? e.message : 'This payment could not be prepared. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (!plan || !session || sending) return;
    setSending(true);
    setError(null);
    try {
      const hash = await sendPlan(session.wallet, plan);
      await addActivity(itemFor(toVault ? 'toVault' : 'sent', plan.token, plan.amount, { id: hash, hash, counterparty: plan.to, gasless: plan.fee.gasless, status: 'pending' }));
      settle();
      setPlan(null);
      setDone({ hash, amount: plan.amount, to: toVault ? 'your Vault' : shortAddress(plan.to) });
    } catch (e) {
      setError(e instanceof SendError ? e.message : 'The payment could not be sent. Nothing left your wallet. Try again.');
      setPlan(null);
    } finally {
      setSending(false);
    }
  };

  if (done) return <Sent amount={done.amount} token={token} to={done.to} hash={done.hash} onDone={() => reset({ name: 'tabs' })} />;

  return (
    <Screen
      footer={
        <Btn loading={busy} disabled={!ready} onClick={review}>
          {busy ? 'Checking' : 'Review'}
        </Btn>
      }
    >
      <TopBar title="Send" onBack={back} />
      <div className="space-y-5 px-5 pt-2 pb-4">
        <TokenButton token={token} onClick={() => setPicking(true)} />
        <Field
          label="To"
          value={to}
          onChange={(v) => {
            setTo(v.trim());
            setError(null);
          }}
          placeholder="0x... address"
          mono
          error={toError}
          hint={toVault && !toError ? 'This is your Vault deposit address.' : undefined}
          trailing={
            <span className="flex shrink-0">
              <button
                type="button"
                aria-label="Paste address"
                onClick={async () => {
                  const text = await readClipboard();
                  if (text) setTo(text.trim());
                }}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-subtle hover:bg-surface-3 hover:text-fg"
              >
                <IconPaste size={19} />
              </button>
              <button type="button" aria-label="Scan a QR code" onClick={() => setScanning(true)} className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-subtle hover:bg-surface-3 hover:text-fg">
                <IconScan size={19} />
              </button>
            </span>
          }
        />
        <div>
          <Field
            label="Amount"
            value={amount}
            onChange={(v) => {
              setAmount(v.replace(',', '.'));
              setError(null);
            }}
            placeholder="0"
            inputMode="decimal"
            error={amountError}
            trailing={
              <span className="flex shrink-0 items-center gap-2">
                <span className="text-[15px] font-medium text-subtle">{token.symbol}</span>
                <button
                  type="button"
                  onClick={async () => {
                    const max = await maxSendable({ token, from, to: recipient?.address || from, balance, allowGasless: Boolean(config?.gasless) }).catch(() => 0n);
                    setAmount(max > 0n ? trimDecimal(toDecimal(max, token.decimals), token.decimals) : '0');
                  }}
                  className="inline-flex h-8 items-center rounded-lg bg-surface-3 px-2.5 text-[13px] font-semibold text-brass hover:text-brass-hi"
                >
                  Max
                </button>
              </span>
            }
          />
          <div className="mt-1.5 flex justify-between px-1 text-[13.5px] text-subtle">
            <span className="tnum">
              Available: {formatAmount(balance, token.decimals, { stable, max: 8 })} {token.symbol}
            </span>
            {usd !== null && <span className="tnum">{formatFiat(fiat(usd), currency)}</span>}
          </div>
        </div>
        {error && <Notice tone="bad">{error}</Notice>}
      </div>

      <TokenSheet
        open={picking}
        onClose={() => setPicking(false)}
        title="Coin to send"
        current={token}
        onPick={(t) => {
          setToken(t);
          setAmount('');
          setPicking(false);
        }}
      />
      <ScanSheet
        open={scanning}
        onClose={() => setScanning(false)}
        onText={(text) => {
          setScanning(false);
          const r = readRecipient(text);
          setTo(r ? r.address : text.trim());
        }}
      />
      <Sheet open={Boolean(plan)} onClose={() => setPlan(null)} title="Check and send" busy={sending}>
        {plan && (
          <>
            <p className="tnum text-center text-[28px] font-semibold tracking-[-0.01em]">
              {formatAmount(plan.amount, plan.token.decimals, { stable, max: 8 })} <span className="text-[18px] font-medium text-muted">{plan.token.symbol}</span>
            </p>
            <div className="mt-4 divide-y divide-line border-y border-line">
              <Row label="To">
                <span className={cx('font-mono text-[14px]', toVault && 'font-sans')}>{toVault ? 'Your Vault' : shortAddress(plan.to, 8, 6)}</span>
              </Row>
              <Row label="Network">{chainById(plan.token.chainId).name}</Row>
              <Row label="Network fee">
                <FeeText plan={plan} />
              </Row>
            </div>
            {!toVault && <p className="mt-3 text-[13.5px] leading-[1.5] text-subtle">Payments on a blockchain cannot be reversed. Check the address before you send.</p>}
            <HoldBtn className="mt-5" loading={sending} busyText="Sending" onDone={confirm}>
              Hold to send
            </HoldBtn>
          </>
        )}
      </Sheet>
    </Screen>
  );
}

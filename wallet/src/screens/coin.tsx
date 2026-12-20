import { useState } from 'react';
import { CHAINS, Token, USDT_BSC, allTokens, chainById, explorerAddress, tokenKey } from '../chain/chains';
import { readToken } from '../chain/balances';
import { formatAmount, formatFiat, shortAddress } from '../chain/format';
import { readClipboard } from '../app/clipboard';
import { useHoldings, useMoney } from '../app/holdings';
import { useNav } from '../app/nav';
import { useWallet } from '../app/store';
import { ChainIcon, CoinIcon } from '../ui/coin';
import { IconExternal, IconMove, IconPaste, IconReceive, IconSend, IconTrash } from '../ui/icons';
import { Btn, CircleAction, Field, Notice, Row, Screen, TopBar, cx, useToast } from '../ui/kit';
import { ActivityRow } from './home';

export function Coin({ k }: { k: string }) {
  const { back, push } = useNav();
  const { prefs, setPrefs } = useWallet();
  const { holdings, activity, fiat } = useHoldings();
  const { currency } = useMoney();
  const toast = useToast();
  const h = holdings.find((x) => tokenKey(x.token) === k);
  if (!h) {
    return (
      <Screen>
        <TopBar title="Coin" onBack={back} />
        <p className="px-5 pt-8 text-center text-[15px] text-muted">This coin is no longer in your list.</p>
      </Screen>
    );
  }
  const t = h.token;
  const chain = chainById(t.chainId);
  const stable = t.symbol === 'USDT' || t.symbol === 'USDC';
  const isVaultCoin = tokenKey(t) === tokenKey(USDT_BSC);
  const items = activity.filter((i) => i.token === k);
  return (
    <Screen>
      <TopBar title={`${t.symbol} on ${chain.name}`} onBack={back} />
      <section className="px-5 pt-4">
        <div className="flex items-center gap-3">
          <CoinIcon token={t} size={44} />
          <div className="min-w-0">
            <p className="tnum truncate text-[28px] font-semibold leading-tight tracking-[-0.01em]">
              {formatAmount(h.raw, t.decimals, { stable, max: stable ? 2 : 8 })} <span className="text-[18px] font-medium text-muted">{t.symbol}</span>
            </p>
            <p className="tnum text-[14px] text-subtle">{h.usd === null ? t.name : formatFiat(fiat(h.usd), currency)}</p>
          </div>
        </div>
        <div className="mt-6 flex justify-around">
          <CircleAction label="Receive" icon={IconReceive} primary onClick={() => push({ name: 'receive', key: k })} />
          <CircleAction label="Send" icon={IconSend} onClick={() => push({ name: 'send', key: k })} />
          {isVaultCoin && <CircleAction label="Vault" icon={IconMove} onClick={() => push({ name: 'transfer' })} />}
        </div>
      </section>

      <section className="mt-7 px-5">
        <h2 className="text-[16px] font-semibold">About</h2>
        <div className="mt-1 divide-y divide-line border-y border-line">
          <Row label="Name">{t.name}</Row>
          <Row label="Network">
            <span className="inline-flex items-center gap-2">
              <ChainIcon chainId={t.chainId} size={18} />
              {chain.name}
            </span>
          </Row>
          <Row label="Contract">
            {t.address ? (
              <a href={explorerAddress(t.chainId, t.address)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 font-mono text-[14px] hover:text-brass">
                {shortAddress(t.address, 8, 6)}
                <IconExternal size={15} />
              </a>
            ) : (
              <span className="text-muted">Network coin</span>
            )}
          </Row>
        </div>
      </section>

      <section className="mt-7 pb-6">
        <h2 className="px-5 text-[16px] font-semibold">Activity</h2>
        {items.length ? (
          <ul className="mt-1">
            {items.slice(0, 50).map((i) => (
              <ActivityRow key={i.id} item={i} onOpen={() => push({ name: 'item', id: i.id })} />
            ))}
          </ul>
        ) : (
          <p className="px-5 pt-2 text-[14.5px] text-subtle">No {t.symbol} activity on {chain.name} yet.</p>
        )}
        {t.custom && (
          <div className="px-5 pt-6">
            <Btn
              kind="danger"
              small
              onClick={async () => {
                await setPrefs({ custom: prefs.custom.filter((c) => tokenKey(c) !== k) });
                toast.show(`${t.symbol} removed from your list`);
                back();
              }}
            >
              <IconTrash size={18} />
              Remove from my list
            </Btn>
          </div>
        )}
      </section>
    </Screen>
  );
}

export function AddToken() {
  const { back } = useNav();
  const { prefs, setPrefs } = useWallet();
  const toast = useToast();
  const [chainId, setChainId] = useState(56);
  const [address, setAddress] = useState('');
  const [found, setFound] = useState<Token | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const known = found ? allTokens(prefs.custom).some((x) => tokenKey(x) === tokenKey(found)) : false;

  const look = async (chain = chainId, text = address) => {
    setFound(null);
    setError(null);
    if (!text.trim()) return;
    setBusy(true);
    try {
      setFound(await readToken(chain, text.trim()));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'This token could not be read.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen
      footer={
        found && !known ? (
          <Btn
            onClick={async () => {
              await setPrefs({ custom: [...prefs.custom, found] });
              toast.show(`${found.symbol} added`);
              back();
            }}
          >
            Add {found.symbol}
          </Btn>
        ) : (
          <Btn loading={busy} disabled={!address.trim() || known} onClick={() => look()}>
            Find token
          </Btn>
        )
      }
    >
      <TopBar title="Add a token" onBack={back} />
      <div className="space-y-5 px-5 pt-2 pb-4">
        <fieldset>
          <legend className="mb-1.5 text-[14px] font-medium text-muted">Network</legend>
          <div className="grid grid-cols-2 gap-2">
            {CHAINS.map((c) => {
              const on = c.id === chainId;
              return (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    setChainId(c.id);
                    if (address.trim()) look(c.id, address);
                  }}
                  className={cx('flex h-11 items-center gap-2 rounded-xl px-3 text-[14.5px] font-medium', on ? 'bg-surface-3 text-fg ring-1 ring-brass/60' : 'bg-surface-2 text-muted hover:text-fg')}
                >
                  <ChainIcon chainId={c.id} size={20} />
                  {c.name}
                </button>
              );
            })}
          </div>
        </fieldset>
        <Field
          label="Token contract address"
          value={address}
          onChange={(v) => {
            setAddress(v);
            setFound(null);
            setError(null);
          }}
          placeholder="0x..."
          mono
          error={error}
          onEnter={() => look()}
          trailing={
            <button
              type="button"
              onClick={async () => {
                const text = await readClipboard();
                if (text) {
                  setAddress(text.trim());
                  look(chainId, text.trim());
                }
              }}
              aria-label="Paste address"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-subtle hover:bg-surface-3 hover:text-fg"
            >
              <IconPaste size={19} />
            </button>
          }
        />
        {found && (
          <div className="flex items-center gap-3 rounded-xl bg-surface p-4">
            <CoinIcon token={found} size={40} />
            <div className="min-w-0">
              <p className="truncate text-[15.5px] font-semibold">{found.symbol}</p>
              <p className="truncate text-[13.5px] text-subtle">
                {found.name}, {found.decimals} decimals
              </p>
            </div>
          </div>
        )}
        {found && known && <Notice tone="info">{found.symbol} on {chainById(found.chainId).name} is already in your list.</Notice>}
        {found && !known && <Notice tone="warn">Anyone can create a token with any name. Add only tokens you trust, and check the contract address with its official source.</Notice>}
      </div>
    </Screen>
  );
}

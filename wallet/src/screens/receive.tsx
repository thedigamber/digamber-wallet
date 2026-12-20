import { useState } from 'react';
import { CHAINS, Token, USDT_BSC, chainById, tokenKey } from '../chain/chains';
import { copyText } from '../app/clipboard';
import { useHoldings } from '../app/holdings';
import { useNav } from '../app/nav';
import { useWallet } from '../app/store';
import { Qr } from '../ui/coin';
import { IconCopy, IconShare } from '../ui/icons';
import { Btn, Notice, Screen, TopBar, useToast } from '../ui/kit';
import { TokenButton, TokenSheet } from './pickers';

export function AddressBlock({ address }: { address: string }) {
  const groups = address.slice(2).match(/.{1,4}/g) || [];
  return (
    <p className="font-mono text-[15px] leading-[1.7] break-all text-fg" aria-label={address}>
      <span className="text-subtle">0x</span>
      {groups.map((g, i) => (
        <span key={i} className={i % 2 ? 'text-muted' : 'text-fg'}>
          {g}
        </span>
      ))}
    </p>
  );
}

export function Receive({ initial }: { initial?: string }) {
  const { back } = useNav();
  const { session } = useWallet();
  const { holdings } = useHoldings();
  const toast = useToast();
  const start = holdings.find((h) => tokenKey(h.token) === initial)?.token || USDT_BSC;
  const [token, setToken] = useState<Token>(start);
  const [picking, setPicking] = useState(false);
  const address = session?.address || '';
  const chain = chainById(token.chainId);
  const canShare = typeof navigator.share === 'function';
  return (
    <Screen
      footer={
        <div className="flex gap-2">
          <Btn
            onClick={async () => {
              toast.show((await copyText(address)) ? 'Address copied' : 'Copy failed. Select the address and copy it.');
            }}
          >
            <IconCopy size={19} />
            Copy address
          </Btn>
          {canShare && (
            <Btn
              kind="line"
              className="max-w-[132px]"
              onClick={() => {
                navigator.share({ text: address }).catch(() => undefined);
              }}
            >
              <IconShare size={19} />
              Share
            </Btn>
          )}
        </div>
      }
    >
      <TopBar title="Receive" onBack={back} />
      <div className="space-y-5 px-5 pt-2 pb-4">
        <TokenButton token={token} onClick={() => setPicking(true)} label="Coin to receive" />
        <div className="rounded-2xl bg-surface p-5">
          <div className="mx-auto w-fit overflow-hidden rounded-xl">
            <Qr text={address} size={216} label={`QR code of your wallet address ${address}`} />
          </div>
          <div className="mt-5">
            <span className="block text-[13px] font-medium text-subtle">Your address on {chain.name}</span>
            <div className="mt-1">
              <AddressBlock address={address} />
            </div>
          </div>
        </div>
        <Notice tone="info">
          Ask the sender to choose <span className="font-semibold text-fg">{chain.name}</span> when sending {token.symbol}. This same address works on all {CHAINS.length} networks in the wallet.
        </Notice>
      </div>
      <TokenSheet
        open={picking}
        onClose={() => setPicking(false)}
        title="Coin to receive"
        current={token}
        onPick={(t) => {
          setToken(t);
          setPicking(false);
        }}
      />
    </Screen>
  );
}

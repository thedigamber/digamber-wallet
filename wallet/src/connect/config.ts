import { EVM_NETWORKS } from '../chain/networks';

export const PROJECT_ID = 'fe22ac6fea20d3a20040e6a19472747f';
export const RELAY_URL = 'wss://relay.walletconnect.org';

export const SELF = {
  name: 'Digamber Wallet',
  description: 'A wallet only you control, for Bitcoin, Ethereum, Solana, TRON and many more networks.',
  url: 'https://wallet.digamber.in',
  icons: ['https://wallet.digamber.in/icon-512.png'],
  redirect: { native: 'digamberwallet://', universal: 'https://wallet.digamber.in' },
};

export const SOL_CHAIN = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
export const SOL_CHAIN_OLD = 'solana:4sGjMW1sUnHzSxGspuhpqLDx6wiyjNtZ';
export const TRON_CHAIN = 'tron:0x2b6653dc';

export const EVM_METHODS = [
  'eth_accounts',
  'eth_requestAccounts',
  'eth_chainId',
  'eth_sendTransaction',
  'eth_signTransaction',
  'personal_sign',
  'eth_signTypedData',
  'eth_signTypedData_v3',
  'eth_signTypedData_v4',
  'wallet_switchEthereumChain',
  'wallet_addEthereumChain',
  'wallet_watchAsset',
  'wallet_getCapabilities',
];
export const EVM_EVENTS = ['chainChanged', 'accountsChanged', 'message', 'disconnect', 'connect'];
export const SOL_METHODS = ['solana_getAccounts', 'solana_requestAccounts', 'solana_signMessage', 'solana_signTransaction', 'solana_signAllTransactions', 'solana_signAndSendTransaction'];
export const TRON_METHODS = ['tron_signTransaction', 'tron_signMessage'];

export const EVM_CHAINS = EVM_NETWORKS.map((n) => `eip155:${n.chainId}`);

export function netOfChain(chain: string): string | null {
  if (chain.startsWith('eip155:')) return EVM_CHAINS.includes(chain) ? chain.slice(7) : null;
  if (chain === SOL_CHAIN || chain === SOL_CHAIN_OLD) return 'sol';
  if (chain === TRON_CHAIN) return 'tron';
  return null;
}

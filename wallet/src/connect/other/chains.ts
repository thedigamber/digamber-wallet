import { NETWORKS } from '../../chain/networks';

const CHAINS: Record<string, string> = {
  'bip122:000000000019d6689c085ae165831e93': 'btc',
  'bip122:12a765e31ffd4059bada1e25190f6e98': 'ltc',
  'bip122:1a91e3dace36e2be3bf030a65679fe82': 'doge',
  'bip122:00000ffd590b1485b3caadc19b22e637': 'dash',
  'sui:mainnet': 'sui',
  'ton:-239': 'ton',
  'stellar:pubnet': 'xlm',
  'stacks:1': 'stx',
  'near:mainnet': 'near',
  'polkadot:91b171bb158e2d3848fa23a9f1c25182': 'dot',
  'polkadot:b0a8d493285c2df73290dfb7e61f870f': 'ksm',
  'polkadot:68d56f15f85d3136970ec16946040bc1': 'dot',
  'xrpl:0': 'xrp',
  'algorand:wGHE2Pwdvd7S12BL5FaOP20EGYesN73k': 'algo',
  'tezos:mainnet': 'xtz',
  'mvx:1': 'egld',
  'vechain:b1ac3413d346d43539627e6be7ec1b4a': 'vet',
  'cosmos:thorchain-mainnet-v1': 'rune',
  'cosmos:hashed-51f160d71ca1f6d9': 'ctk',
};
for (const n of NETWORKS) if (n.family === 'cosmos' && /^[-_a-zA-Z0-9]{1,32}$/.test(n.chain ?? '')) CHAINS[`cosmos:${n.chain}`] = n.id;

export function otherNet(chain: string): string | null {
  return Object.hasOwn(CHAINS, chain) ? CHAINS[chain] : null;
}

export function otherChains(space: string): string[] {
  return Object.keys(CHAINS).filter((c) => c.startsWith(`${space}:`));
}

export const SPACES = ['bip122', 'cosmos', 'sui', 'ton', 'stellar', 'stacks', 'near', 'polkadot', 'xrpl', 'algorand', 'tezos', 'mvx', 'vechain'] as const;
export type Space = (typeof SPACES)[number];

export const METHODS: Record<Space, string[]> = {
  bip122: ['sendTransfer', 'getAccountAddresses', 'signPsbt', 'signMessage'],
  cosmos: ['cosmos_getAccounts', 'cosmos_signDirect', 'cosmos_signAmino'],
  sui: ['sui_getAccounts', 'sui_signTransaction', 'sui_signAndExecuteTransaction', 'sui_signPersonalMessage'],
  ton: ['ton_sendMessage', 'ton_signData'],
  stellar: ['stellar_signXDR', 'stellar_signAndSubmitXDR', 'stellar_signMessage', 'stellar_signAuthEntry'],
  stacks: ['stx_getAddresses', 'stx_transferStx', 'stx_signTransaction', 'stx_signMessage', 'stx_signStructuredMessage', 'stx_callContract'],
  near: ['near_getAccounts', 'near_signIn', 'near_signOut', 'near_signTransaction', 'near_signTransactions', 'near_signAndSendTransaction', 'near_signAndSendTransactions', 'near_signMessage'],
  polkadot: ['polkadot_signTransaction', 'polkadot_signMessage'],
  xrpl: ['xrpl_signTransaction'],
  algorand: ['algo_signTxn'],
  tezos: ['tezos_getAccounts', 'tezos_send', 'tezos_sign'],
  mvx: ['mvx_signTransaction', 'mvx_signTransactions', 'mvx_signMessage', 'mvx_signLoginToken', 'mvx_signNativeAuthToken'],
  vechain: ['thor_sendTransaction', 'thor_signCertificate', 'thor_signTypedData'],
};

export const EVENTS: Record<Space, string[]> = {
  bip122: ['bip122_addressesChanged', 'accountsChanged', 'chainChanged'],
  cosmos: ['accountsChanged', 'chainChanged'],
  sui: ['accountsChanged', 'chainChanged'],
  ton: ['accountsChanged', 'chainChanged'],
  stellar: ['accountsChanged', 'chainChanged'],
  stacks: ['stx_chainChanged', 'accountsChanged', 'chainChanged'],
  near: ['accountsChanged', 'chainChanged'],
  polkadot: ['accountsChanged', 'chainChanged'],
  xrpl: ['accountsChanged', 'chainChanged'],
  algorand: ['accountsChanged', 'chainChanged'],
  tezos: ['accountsChanged', 'chainChanged'],
  mvx: ['accountsChanged', 'chainChanged'],
  vechain: ['accountsChanged', 'chainChanged'],
};

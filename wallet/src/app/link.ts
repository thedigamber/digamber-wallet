import { HDNodeWallet, getAddress } from 'ethers';
import { api } from './api';

export function isLinked(links: string[] | undefined, address: string | undefined): boolean {
  if (!links || !address) return false;
  const a = address.toLowerCase();
  return links.some((l) => l.toLowerCase() === a);
}

export async function linkWallet(wallet: HDNodeWallet): Promise<void> {
  const { message } = await api.linkChallenge(wallet.address);
  const lines = String(message || '').split('\n');
  const named = lines.find((l) => l.startsWith('Wallet: '));
  if (!lines[0]?.startsWith('Digamber Vault') || !named || getAddress(named.slice(8).trim()) !== getAddress(wallet.address)) {
    throw new Error('The link request did not match this wallet. Nothing was signed.');
  }
  const signature = await wallet.signMessage(message);
  await api.link(wallet.address, message, signature);
}

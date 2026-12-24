import { mustNetwork, type Network } from '../../chain/networks';
import { utxoKey } from '../../core/keys';

const ED: ReadonlySet<Network['family']> = new Set(['ton', 'sui', 'aptos', 'near', 'stellar', 'algorand', 'tezos', 'mvx', 'polkadot']);

export async function publicKey(phrase: string, net: string): Promise<Uint8Array> {
  const n = mustNetwork(net);
  if (n.family === 'utxo') {
    const k = utxoKey(phrase, n);
    k.priv.fill(0);
    return k.pub;
  }
  const [{ moreSecret }, { edPub, ecPub }] = await Promise.all([import('../../core/more-keys'), import('../../chain/more/crypt')]);
  const secret = moreSecret(phrase, net);
  try {
    return ED.has(n.family) ? edPub(secret) : ecPub(secret);
  } finally {
    secret.fill(0);
  }
}

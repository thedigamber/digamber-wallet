import { loadCatalog } from '../../chain/assets';

const maps = new Map<string, Promise<Map<string, string>>>();

export async function symbolOf(net: string, address: string): Promise<string | null> {
  let p = maps.get(net);
  if (!p) {
    p = loadCatalog(net)
      .then((list) => new Map(list.filter((a) => a.address).map((a) => [String(a.address), a.symbol.slice(0, 24)])))
      .catch(() => new Map<string, string>());
    maps.set(net, p);
  }
  return (await p).get(address) || null;
}

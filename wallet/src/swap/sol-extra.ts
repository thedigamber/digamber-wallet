import { solRpc, TOKEN, TOKEN22 } from '../chain/sol';

const known = new Map<string, string>();

export async function solProgramOf(mint: string): Promise<string | null> {
  const have = known.get(mint);
  if (have) return have;
  const r = await solRpc<{ value: { owner?: string } | null }>('getAccountInfo', [mint, { encoding: 'base64', dataSlice: { offset: 0, length: 0 } }]).catch(() => null);
  const owner = r?.value?.owner;
  if (owner !== TOKEN && owner !== TOKEN22) return null;
  known.set(mint, owner);
  return owner;
}

import { network, type MemoKind } from './networks';

const WORDS: Record<MemoKind, { label: string; sample: string }> = {
  tag: { label: 'Destination tag', sample: 'Numbers only' },
  memo: { label: 'Memo', sample: 'Text or numbers' },
  comment: { label: 'Comment', sample: 'Text or numbers' },
};

const MAX_BYTES: Record<string, number> = { xlm: 28, ton: 120, stx: 34 };

export function memoKind(net: string): MemoKind | null {
  return network(net)?.memo ?? null;
}

export function memoWords(net: string): { label: string; sample: string } {
  return WORDS[memoKind(net) ?? 'memo'];
}

export function memoProblem(net: string, text: string): string | null {
  const t = text.trim();
  if (!t) return null;
  if (memoKind(net) === 'tag') return /^\d{1,10}$/.test(t) && Number(t) <= 4294967295 ? null : 'A destination tag is a number up to 4294967295.';
  const max = MAX_BYTES[net] ?? 256;
  return new TextEncoder().encode(t).length <= max ? null : `This is too long. ${network(net)?.name ?? 'This network'} takes up to ${max} characters.`;
}

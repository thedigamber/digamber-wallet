import { HDNodeWallet, LangEn, Mnemonic } from 'ethers';
import { randomBytes } from './bytes';

export const EVM_PATH = "m/44'/60'/0'/0/0";

const english = LangEn.wordlist();
let wordCache: string[] | null = null;

export function allWords(): string[] {
  if (!wordCache) {
    const out: string[] = [];
    for (let i = 0; i < 2048; i += 1) out.push(english.getWord(i));
    wordCache = out;
  }
  return wordCache;
}

export function normalizePhrase(text: string): string {
  return String(text || '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .join(' ');
}

export function newPhrase(): string {
  return Mnemonic.fromEntropy(randomBytes(16), null, english).phrase;
}

export function isKnownWord(word: string): boolean {
  return english.getWordIndex(word) >= 0;
}

export type PhraseProblem = 'count' | 'word' | 'checksum' | null;

export function phraseProblem(text: string): { problem: PhraseProblem; badWords: string[] } {
  const words = normalizePhrase(text).split(' ').filter(Boolean);
  const badWords = words.filter((w) => !isKnownWord(w));
  if (badWords.length) return { problem: 'word', badWords };
  if (![12, 15, 18, 21, 24].includes(words.length)) return { problem: 'count', badWords: [] };
  if (!Mnemonic.isValidMnemonic(words.join(' '), english)) return { problem: 'checksum', badWords: [] };
  return { problem: null, badWords: [] };
}

export function evmAccount(phrase: string): HDNodeWallet {
  return HDNodeWallet.fromPhrase(normalizePhrase(phrase), undefined, EVM_PATH, english);
}

export function suggest(prefix: string, limit = 4): string[] {
  const p = prefix.trim().toLowerCase();
  if (!p) return [];
  const out: string[] = [];
  for (const w of allWords()) {
    if (w.startsWith(p)) {
      out.push(w);
      if (out.length >= limit) break;
    }
  }
  return out;
}

export function quizFor(phrase: string, count = 3): { index: number; options: string[] }[] {
  const words = normalizePhrase(phrase).split(' ');
  const picks = new Set<number>();
  const rnd = () => {
    const b = randomBytes(4);
    return ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0;
  };
  while (picks.size < Math.min(count, words.length)) picks.add(rnd() % words.length);
  const pool = allWords();
  return [...picks]
    .sort((a, b) => a - b)
    .map((index) => {
      const right = words[index];
      const options = new Set<string>([right]);
      while (options.size < 3) {
        const w = pool[rnd() % pool.length];
        if (!words.includes(w)) options.add(w);
      }
      const list = [...options];
      for (let i = list.length - 1; i > 0; i -= 1) {
        const j = rnd() % (i + 1);
        [list[i], list[j]] = [list[j], list[i]];
      }
      return { index, options: list };
    });
}

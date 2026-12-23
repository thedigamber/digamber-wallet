import { idbDel, idbGet, idbKeys, idbSet } from '../core/idb';
import { openLocker, type Locker, type Sealed } from '../core/seal';

const PREFIX = 'wc:';

function pack(value: unknown): string {
  return JSON.stringify(value, (_, v: unknown) => (typeof v === 'bigint' ? v.toString() : v)) ?? 'null';
}

export async function hasSavedApps(): Promise<boolean> {
  return (await idbKeys()).some((k) => k.startsWith(PREFIX));
}

export async function dropSavedApps(): Promise<void> {
  for (const k of await idbKeys()) if (k.startsWith(PREFIX)) await idbDel(k);
}

export class SealedStore {
  private values = new Map<string, string>();
  private tail: Promise<void> = Promise.resolve();
  private closed = false;

  private constructor(private locker: Locker) {}

  static async open(dek: Uint8Array): Promise<SealedStore> {
    const store = new SealedStore(await openLocker(dek, 'apps'));
    for (const k of await idbKeys()) {
      if (!k.startsWith(PREFIX)) continue;
      const name = k.slice(PREFIX.length);
      try {
        const box = await idbGet<Sealed>(k);
        if (box) store.values.set(name, await store.locker.open(box, name));
      } catch {
        await idbDel(k);
      }
    }
    return store;
  }

  close(): void {
    this.closed = true;
  }

  settled(): Promise<void> {
    return this.tail;
  }

  async getKeys(): Promise<string[]> {
    return [...this.values.keys()];
  }

  async getEntries<T = unknown>(): Promise<[string, T][]> {
    return [...this.values.entries()].map(([k, v]) => [k, JSON.parse(v) as T]);
  }

  async getItem<T = unknown>(key: string): Promise<T | undefined> {
    const text = this.values.get(key);
    return text === undefined ? undefined : (JSON.parse(text) as T);
  }

  setItem<T = unknown>(key: string, value: T): Promise<void> {
    if (this.closed) return Promise.resolve();
    const text = pack(value);
    this.values.set(key, text);
    return this.write(async () => {
      if (this.values.get(key) !== text) return;
      await idbSet(PREFIX + key, await this.locker.seal(text, key));
    });
  }

  removeItem(key: string): Promise<void> {
    if (this.closed) return Promise.resolve();
    this.values.delete(key);
    return this.write(async () => {
      if (!this.values.has(key)) await idbDel(PREFIX + key);
    });
  }

  private write(work: () => Promise<void>): Promise<void> {
    const next = this.tail.then(work);
    this.tail = next.catch(() => undefined);
    return next;
  }
}

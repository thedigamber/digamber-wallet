const DB_NAME = 'digamber-wallet';
const STORE = 'kv';

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (!opening) {
    opening = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('This browser could not open its storage.'));
      req.onblocked = () => reject(new Error('Close other Digamber Wallet tabs and try again.'));
    });
    opening.catch(() => {
      opening = null;
    });
  }
  return opening;
}

function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return open().then(
    (db) =>
      new Promise<T | undefined>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const store = tx.objectStore(STORE);
        const req = work(store);
        let value: T | undefined;
        if (req) req.onsuccess = () => (value = req.result);
        tx.oncomplete = () => resolve(value);
        tx.onabort = () => reject(tx.error || new Error('Saving on this device failed.'));
        tx.onerror = () => reject(tx.error || new Error('Saving on this device failed.'));
      }),
  );
}

export function idbGet<T>(key: string): Promise<T | undefined> {
  return run<T>('readonly', (s) => s.get(key) as IDBRequest<T>);
}

export function idbSet<T>(key: string, value: T): Promise<void> {
  return run('readwrite', (s) => {
    s.put(value, key);
  }).then(() => undefined);
}

export function idbDel(key: string): Promise<void> {
  return run('readwrite', (s) => {
    s.delete(key);
  }).then(() => undefined);
}

export function idbKeys(): Promise<string[]> {
  return run<IDBValidKey[]>('readonly', (s) => s.getAllKeys()).then((list) => (list ?? []).map(String));
}

export function idbClear(): Promise<void> {
  return run('readwrite', (s) => {
    s.clear();
  }).then(() => undefined);
}

export async function askToKeepStorage(): Promise<boolean> {
  try {
    if (navigator.storage && navigator.storage.persist) {
      if (await navigator.storage.persisted()) return true;
      return await navigator.storage.persist();
    }
  } catch {
    return false;
  }
  return false;
}

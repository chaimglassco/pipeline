import { useEffect, useState } from "react";

// What the tools keep in this browser and localStorage has no room for: that holds about 5 MB for all tools together.
const DB = "glassco-campaign-form",
  STORE = "saved";

async function run<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const request = action(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = transaction.onabort = () => reject(transaction.error ?? request.error);
    });
  } finally {
    db.close();
  }
}
const under = (prefix: string) => IDBKeyRange.bound(prefix, `${prefix}\uffff`);

/** Everything saved under a key that starts with `prefix`; nothing when the browser keeps nothing. */
export async function readSaved<T>(prefix: string): Promise<T[]> {
  try {
    return await run<T[]>("readonly", (store) => store.getAll(under(prefix)));
  } catch {
    return [];
  }
}

/** Resolves false when the browser could not save it. */
export async function writeSaved(key: string, value: unknown): Promise<boolean> {
  try {
    await run("readwrite", (store) => store.put(value, key));
  } catch {
    return false;
  }
  return true;
}

/** Removes everything saved under a key that starts with `prefix`. */
export async function deleteSaved(prefix: string) {
  try {
    await run("readwrite", (store) => store.delete(under(prefix)));
  } catch {
    /* Nothing saved. */
  }
}

/**
 * What a tool worked out from an uploaded file, there again on the next visit. `isValid` turns down anything else saved under `key`.
 * `save(null)` removes it. The third value is true when the last one could not be saved.
 */
export function useSavedResult<T>(key: string, isValid: (value: T | null) => boolean) {
  const [result, setResult] = useState<T | null>(null);
  const [unsaved, setUnsaved] = useState(false);
  useEffect(() => {
    let shown = true;
    void (async () => {
      let [kept] = await readSaved<T>(key);
      if (!kept) {
        // Saved in localStorage before: it moves over, which leaves room there for the other tools.
        try {
          const old = JSON.parse(localStorage.getItem(key) || "null") as T | null;
          if (!old || !isValid(old)) return;
          kept = old;
          if (await writeSaved(key, old)) localStorage.removeItem(key);
        } catch {
          return;
        }
      }
      // A file read meanwhile is newer.
      if (shown && isValid(kept)) setResult((now) => now ?? kept);
    })();
    return () => {
      shown = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `isValid` is the same check on every render
  }, [key]);
  const save = (next: T | null) => {
    setResult(next);
    setUnsaved(false);
    void (next ? writeSaved(key, next) : deleteSaved(key).then(() => true)).then((saved) =>
      setUnsaved(!saved),
    );
  };
  return [result, save, unsaved] as const;
}
export const RESULT_UNSAVED =
  "This browser could not save this result. It is lost when you leave or refresh this page.";

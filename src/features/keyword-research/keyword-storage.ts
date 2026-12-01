// Keyword lists can pass localStorage's ~5 MB quota, which the dashboard on the same site already fills, so they
// live in IndexedDB. localStorage is only the fallback where IndexedDB is missing (old browsers, tests) and the
// place lists were saved before; those load once and then move over.
export const KEYWORD_STORAGE_KEY = "glassco.keywordResearch.v1";
const DB = "glassco-keyword-research", STORE = "lists", RECORD = "current";

async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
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
  } finally { db.close(); }
}

/** Saves the lists (as JSON text); resolves false when no browser storage could hold them. */
export async function saveKeywordState(json: string): Promise<boolean> {
  if (typeof indexedDB !== "undefined") {
    try {
      await run("readwrite", store => store.put(json, RECORD));
      try { localStorage.removeItem(KEYWORD_STORAGE_KEY); } catch { /* Storage may be disabled. */ }
      return true;
    } catch { return false; }
  }
  try { localStorage.setItem(KEYWORD_STORAGE_KEY, json); return true; } catch { return false; }
}

/** Loads the saved lists as JSON text, or null when nothing is saved. */
export async function loadKeywordState(): Promise<string | null> {
  if (typeof indexedDB !== "undefined") {
    try {
      const stored = await run<unknown>("readonly", store => store.get(RECORD));
      if (typeof stored === "string") return stored;
    } catch { /* Fall through to lists saved by an older version. */ }
  }
  try { return localStorage.getItem(KEYWORD_STORAGE_KEY); } catch { return null; }
}

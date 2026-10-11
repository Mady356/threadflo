"use client";

/**
 * Stale-while-revalidate cache for screen reads. Screens render the last known
 * response for the same account immediately, then replace it with a fresh one.
 *
 * Keys must include the user and business IDs so one account never sees
 * another's data. The cache is a rendering aid only: every API request still
 * authorizes independently, and sign-out or an account change clears it.
 */
const PREFIX = "threadflo:cache:v1:";
const MAX_ENTRIES = 60;
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
type Entry = { at: number; data: unknown };
const memory = new Map<string, Entry>();

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readCache<T>(key: string): T | null {
  if (!key) return null;
  let entry = memory.get(key);
  if (!entry) {
    try {
      const raw = storage()?.getItem(PREFIX + key);
      if (raw) {
        entry = JSON.parse(raw) as Entry;
        memory.set(key, entry);
      }
    } catch {
      return null;
    }
  }
  if (!entry || Date.now() - entry.at > MAX_AGE_MS) return null;
  return entry.data as T;
}

export function writeCache(key: string, data: unknown) {
  if (!key) return;
  const entry = { at: Date.now(), data };
  memory.set(key, entry);
  const store = storage();
  if (!store) return;
  try {
    store.setItem(PREFIX + key, JSON.stringify(entry));
  } catch {
    // Quota exceeded: drop persisted entries; the in-memory copy still serves this tab.
    clearPersisted(store);
    return;
  }
  prune(store);
}

function prune(store: Storage) {
  const keys = Object.keys(store).filter((key) => key.startsWith(PREFIX));
  if (keys.length <= MAX_ENTRIES) return;
  const aged = keys.map((key) => {
    try {
      return { key, at: (JSON.parse(store.getItem(key) || "null") as Entry | null)?.at ?? 0 };
    } catch {
      return { key, at: 0 };
    }
  }).sort((a, b) => a.at - b.at);
  for (const { key } of aged.slice(0, keys.length - MAX_ENTRIES)) store.removeItem(key);
}

function clearPersisted(store: Storage) {
  for (const key of Object.keys(store)) if (key.startsWith(PREFIX)) store.removeItem(key);
}

export function clearClientCache() {
  memory.clear();
  const store = storage();
  if (store) clearPersisted(store);
  clearLargeCache();
}

/**
 * IndexedDB store for payloads too large for localStorage (the operational
 * snapshot). Same rules: account-scoped keys, cleared with clearClientCache().
 */
const DB_NAME = "threadflo-cache";
const DB_STORE = "entries";

function openDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(DB_STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function readLargeCache<T>(key: string): Promise<T | null> {
  if (!key) return null;
  const db = await openDatabase();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const request = db.transaction(DB_STORE, "readonly").objectStore(DB_STORE).get(key);
      request.onsuccess = () => {
        const entry = request.result as Entry | undefined;
        resolve(entry && Date.now() - entry.at <= MAX_AGE_MS ? entry.data as T : null);
      };
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    } finally {
      db.close();
    }
  });
}

export async function writeLargeCache(key: string, data: unknown) {
  if (!key) return;
  const db = await openDatabase();
  if (!db) return;
  try {
    const store = db.transaction(DB_STORE, "readwrite").objectStore(DB_STORE);
    // One snapshot per device: replace any other account's entry.
    store.clear();
    store.put({ at: Date.now(), data }, key);
  } catch {
    // Caching is optional.
  } finally {
    db.close();
  }
}

function clearLargeCache() {
  if (typeof indexedDB === "undefined") return;
  try {
    indexedDB.deleteDatabase(DB_NAME);
  } catch {
    // Nothing cached.
  }
}

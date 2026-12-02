"use client";

/** Short-lived rendering aid for the current tab. Keys must include account scope. */
const MAX_ENTRIES = 60;
const MAX_AGE_MS = 5 * 60 * 1000;
type Entry = { at: number; data: unknown };
const memory = new Map<string, Entry>();
const snapshots = new Map<string, Entry>();

function read<T>(entries: Map<string, Entry>, key: string): T | null {
  const entry = entries.get(key);
  if (!entry) return null;
  if (Date.now() - entry.at > MAX_AGE_MS) {
    entries.delete(key);
    return null;
  }
  return entry.data as T;
}

export function readCache<T>(key: string) {
  return read<T>(memory, key);
}

export function writeCache(key: string, data: unknown) {
  if (!key) return;
  memory.delete(key);
  memory.set(key, { at: Date.now(), data });
  if (memory.size > MAX_ENTRIES) {
    const oldest = memory.keys().next().value;
    if (oldest !== undefined) memory.delete(oldest);
  }
}

export async function readLargeCache<T>(key: string) {
  return read<T>(snapshots, key);
}

export async function writeLargeCache(key: string, data: unknown) {
  if (!key) return;
  snapshots.clear();
  snapshots.set(key, { at: Date.now(), data });
}

export function clearClientCache() {
  memory.clear();
  snapshots.clear();
}

/** Remove the previous release's persisted read cache. Workflow drafts live elsewhere. */
export function purgeLegacyClientCache() {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("threadflo:cache:v1:") || key === "threadflo:last-account") localStorage.removeItem(key);
    }
  } catch { /* Storage may be disabled. */ }
  try { indexedDB.deleteDatabase("threadflo-cache"); } catch { /* Storage may be disabled. */ }

  if ("caches" in window) {
    void caches.delete("satvaseekr-static-v1").catch(() => undefined);
  }
}

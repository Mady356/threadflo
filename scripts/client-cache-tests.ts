import assert from "node:assert/strict";
import {
  clearClientCache, purgeLegacyClientCache, readCache, readLargeCache, writeCache, writeLargeCache,
} from "../lib/client-cache";

async function main() {
  const prefix = "threadflo:cache:v1:";
  const stored: Record<string, string> = {
    [prefix + "old"]: JSON.stringify({ at: Date.now(), data: "old private payload" }),
    "threadflo:last-account": "previous@example.invalid",
    "threadflo:draft:v1:keep": "scoped draft",
    "unrelated": "keep",
  };
  const deletedDatabases: string[] = [];
  const deletedCaches: string[] = [];
  const storage = Object.create(null);
  Object.defineProperty(storage, "removeItem", { value: (key: string) => { delete storage[key]; } });
  Object.assign(storage, stored);
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
  Object.defineProperty(globalThis, "indexedDB", {
    configurable: true,
    value: { deleteDatabase: (name: string) => { deletedDatabases.push(name); } },
  });
  Object.defineProperty(globalThis, "window", { configurable: true, value: { caches: {} } });
  Object.defineProperty(globalThis, "caches", {
    configurable: true,
    value: { delete: async (name: string) => { deletedCaches.push(name); } },
  });

  const firstAccount = "sales-home:biz-a:user-a:entity-a";
  writeCache(firstAccount, { rows: [1, 2] });
  assert.deepEqual(readCache(firstAccount), { rows: [1, 2] });
  assert.equal(readCache("sales-home:biz-b:user-b:entity-a"), null);
  assert.equal(readCache("sales-home:biz-a:user-a:entity-b"), null);
  assert.equal(readCache("old"), null, "legacy data is never rehydrated");
  assert.deepEqual({ ...storage }, stored, "read caching never writes browser storage");

  const realNow = Date.now;
  Date.now = () => realNow() + 5 * 60_000 + 200;
  try { assert.equal(readCache(firstAccount), null, "expired memory entry"); }
  finally { Date.now = realNow; }

  for (let index = 0; index < 65; index++) writeCache(`entry-${index}`, index);
  assert.equal(readCache("entry-0"), null);
  assert.equal(readCache("entry-4"), null);
  assert.equal(readCache("entry-5"), 5);
  assert.equal(readCache("entry-64"), 64);

  await writeLargeCache("snapshot:a", { private: "a" });
  assert.deepEqual(await readLargeCache("snapshot:a"), { private: "a" });
  assert.equal(await readLargeCache("snapshot:b"), null);
  await writeLargeCache("snapshot:b", { private: "b" });
  assert.equal(await readLargeCache("snapshot:a"), null);
  clearClientCache();
  assert.equal(await readLargeCache("snapshot:b"), null);
  assert.equal(readCache("entry-64"), null);

  purgeLegacyClientCache();
  assert.deepEqual({ ...storage }, { "threadflo:draft:v1:keep": "scoped draft", unrelated: "keep" });
  assert.deepEqual(deletedDatabases, ["threadflo-cache"]);
  assert.deepEqual(deletedCaches, ["satvaseekr-static-v1"]);
  console.log("PASS tab-local cache scope, expiry, eviction, clearing and targeted legacy migration.");
}

main().catch(error => { console.error(error); process.exitCode = 1; });

import assert from "node:assert/strict";
import { applyFullChain } from "./full-chain-schema.mjs";
import { Client } from "pg";

/** Rehearse this branch's entire migration chain on a NEW explicitly named
 * loopback database. No reset, drop, hosted connection, or other branch SQL.
 * Auth/storage are platform scaffolding. pgvector is represented by real[];
 * this is operational SQL evidence, never Vision/model acceptance. */
async function main() {
  const configured = process.env.THREADFLO_PRODUCTION_TEST_DATABASE_URL || "",
    url = new URL(configured);
  assert(
    ["127.0.0.1", "localhost"].includes(url.hostname) &&
      /^\/threadflo_production_isolated_[a-z0-9_]+$/.test(url.pathname),
    "Explicit isolated Production database required",
  );
  const db = new Client({ connectionString: configured });
  await db.connect();
  try {
    assert.equal(
      (
        await db.query(
          "select count(*)::int n from pg_tables where schemaname='public'",
        )
      ).rows[0].n,
      0,
      "Refusing a nonempty database",
    );
    const files = await applyFullChain(db, { log: console.log });
    console.log(
      `PASS ${files.length} actual branch migrations on a fresh local PostgreSQL database. Platform auth/storage scaffolding; vector substitute excluded from acceptance.`,
    );
  } finally {
    await db.end();
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

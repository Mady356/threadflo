/**
 * Seed the loopback External Intelligence fixture with the three synthetic cases.
 * Refuses anything but the isolated loopback database (see intelligence-database.ts).
 *   THREADFLO_INTELLIGENCE_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55441/threadflo_intelligence_20261001 \
 *     node --import tsx scripts/external-intelligence-seed.ts
 */
import { readFileSync } from "node:fs";
import { closeIntelligenceDB, intelligenceLocalDB } from "../lib/server/intelligence-database";
import { createInvestigation, importRun } from "../lib/server/external-intelligence/store";
import { LOCAL_USERS } from "../lib/server/external-intelligence/access";

export const MERCHANTS = {
  demo: { id: "30000000-0000-4000-8000-0000000000c1", name: "Demo Caps (synthetic)" },
  other: { id: "30000000-0000-4000-8000-0000000000c2", name: "Second Merchant (synthetic)" },
};
export const CASES = [
  { file: "fit-question-worth-testing", decision: "Which buyer question, if any, should Demo Caps answer better on a cap product page?", products: [{ label: "Classic cotton cap", url: "https://example.com/synthetic/shop/classic-cotton-cap" }, { label: "Washed denim cap", url: "https://example.com/synthetic/shop/washed-denim-cap" }] },
  { file: "dismissed-after-dedup", decision: "Should Demo Caps say more about colour fastness on the cotton cap page?", products: [{ label: "Classic cotton cap", url: "https://example.com/synthetic/shop/classic-cotton-cap" }] },
  { file: "too-little-evidence", decision: "Which buyer question, if any, should Demo Caps answer better on a cap product page? (thin run)", products: [{ label: "Classic cotton cap" }] },
] as const;
export const fixture = (name: string) => JSON.parse(readFileSync(`fixtures/external-intelligence/${name}.json`, "utf8"));
const operator = { userId: LOCAL_USERS.operator };

export async function applySchema() {
  const db = intelligenceLocalDB();
  if (!db) throw new Error("Set THREADFLO_INTELLIGENCE_TEST_DATABASE_URL to the loopback fixture database");
  // Minimal stand-ins for tables and roles the hosted schema already has.
  await db.query(`
    do $$ begin
      if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
      if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    end $$;
    create table if not exists businesses (id uuid primary key, name text not null);`);
  await db.query(readFileSync("supabase/migrations/20261211080000_external_intelligence_review.sql", "utf8"));
  for (const m of Object.values(MERCHANTS)) await db.query("insert into businesses(id, name) values ($1, $2) on conflict (id) do update set name = excluded.name", [m.id, m.name]);
}

export async function resetFixture() {
  const db = intelligenceLocalDB()!;
  await db.query("delete from external_intelligence_investigations where business_id = any($1)", [Object.values(MERCHANTS).map((m) => m.id)]);
}

export async function seedDemo() {
  await applySchema();
  await resetFixture();
  const ids: Record<string, string> = {};
  for (const c of CASES) {
    const inv = await createInvestigation(operator, { business_id: MERCHANTS.demo.id, decision: c.decision, product_scope: c.products, evidence_class: "synthetic_demo" });
    await importRun(operator, inv.id, fixture(c.file));
    ids[c.file] = inv.id;
  }
  return ids;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  seedDemo()
    .then((ids) => {
      console.log("Seeded synthetic External Intelligence cases:");
      for (const [k, v] of Object.entries(ids)) console.log(`  ${k}: /internal/intelligence/external/${v}`);
    })
    .finally(closeIntelligenceDB);
}

/**
 * Same Sales catalogue answers from two builds over real PostgREST: the candidate
 * and the parallel-read fix, on the seeded cap catalogue. Compares default pages,
 * the next cursor, a search, filters and exact lookups, ignoring nothing.
 * Usage: node scripts/perf/sales-catalogue-parity.cjs <supabase-status.json> <before-base> <after-base>
 */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { randomUUID, randomBytes } = require("node:crypto");
const { Client } = require("pg");
const { request } = require("@playwright/test");
const { createClient } = require("@supabase/supabase-js");
const { createServerClient } = require("@supabase/ssr");
const { seedShopkeeper } = require("./shopkeeper-fixture.cjs");

const data = (r) => { if (r.error) throw Error(r.error.message); return r.data; };

async function main() {
  const [statusFile, beforeBase, afterBase] = process.argv.slice(2);
  const config = JSON.parse(await fs.readFile(statusFile, "utf8"));
  for (const u of [config.API_URL, config.DB_URL, beforeBase, afterBase]) assert.equal(new URL(u).hostname, "127.0.0.1");
  const db = new Client({ connectionString: config.DB_URL });
  await db.connect();
  const admin = createClient(config.API_URL, config.SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const email = `catalogue-${randomUUID()}@caps.threadflo.test`, password = randomBytes(24).toString("base64url");
  const user = data(await admin.auth.admin.createUser({ email, password, email_confirm: true })).user;
  const ws = data(await admin.rpc("create_owner_workspace", { p_user_id: user.id, p_full_name: "Fictional Cap Owner", p_business_name: "Fictional Cap House catalogue", p_business_types: ["retail"], p_city: "Main Godown", p_language: "en" }));
  const branch = (await db.query("select e.id,e.business_group_id from company_entities e join business_groups g on g.id=e.business_group_id where g.auth_business_id=$1 order by e.created_at limit 1", [ws.business_id])).rows[0];
  const location = (await db.query("select id from inventory_locations where company_entity_id=$1 order by created_at limit 1", [branch.id])).rows[0].id;
  await seedShopkeeper(db, { group: branch.business_group_id, branch: branch.id, location, owner: user.id });
  const ids = (await db.query("select id from products where business_group_id=$1 order by sku limit 12", [branch.business_group_id])).rows.map((r) => r.id);

  const cookies = [];
  const auth = createServerClient(config.API_URL, config.ANON_KEY, { cookies: { getAll: async () => cookies, setAll: async (rows) => { cookies.splice(0, cookies.length, ...rows.map(({ name, value }) => ({ name, value }))); } } });
  data(await auth.auth.signInWithPassword({ email, password }));
  const header = { cookie: cookies.map((c) => `${c.name}=${c.value}`).join("; ") };
  const queries = [
    {}, { cursor: "40" }, { cursor: "1960" }, { q: "cap 037" }, { q: "olive" }, { sort: "price-desc" },
    { availability: "here" }, { colours: "Navy" }, { minPrice: "500", maxPrice: "800" },
    { code: "CAP120-RED" }, { ids: ids.join(",") },
  ];
  const ctx = await request.newContext();
  let compared = 0;
  for (const q of queries) {
    const params = new URLSearchParams({ entity: branch.id, location, ...q }).toString();
    const [a, b] = await Promise.all([beforeBase, afterBase].map(async (base) => {
      const r = await ctx.get(`${base}/api/sales/catalogue?${params}`, { headers: header });
      assert.equal(r.status(), 200, `${base} ${params}`);
      return r.json();
    }));
    assert.deepEqual(b, a, `Catalogue differs for ${JSON.stringify(q)}`);
    compared++;
    console.log("same", JSON.stringify(q), "items", (a.items || []).length, "total", a.total ?? "-");
  }
  console.log(`PASS ${compared} catalogue responses identical between builds`);
  await ctx.dispose();
  await db.end();
}
main().catch((e) => { console.error(e); process.exit(1); });

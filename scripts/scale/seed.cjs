/**
 * Seed (or clean up) one synthetic business for the scale tests.
 * Usage: node scripts/scale/seed.cjs <supabase-status.json> <small|medium|large> <out.json>
 *        node scripts/scale/seed.cjs <supabase-status.json> cleanup <out.json>
 * Loopback only. Writes owner credentials for the fictional business to <out.json>.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { randomUUID, randomBytes } = require("node:crypto");
const { Client } = require("pg");
const { createClient } = require("@supabase/supabase-js");
const { seedScale, cleanupBusiness } = require("./scale-fixture.cjs");

const [statusFile, size, outFile] = process.argv.slice(2);
const config = JSON.parse(fs.readFileSync(statusFile, "utf8"));
for (const u of [config.API_URL, config.DB_URL]) assert.equal(new URL(u).hostname, "127.0.0.1", "loopback Supabase only");
const data = (r) => { if (r.error) throw Error(r.error.message); return r.data; };

(async () => {
  const db = new Client({ connectionString: config.DB_URL });
  await db.connect();
  if (size === "cleanup") {
    const fx = JSON.parse(fs.readFileSync(outFile, "utf8"));
    const t = Date.now();
    await cleanupBusiness(db, fx.group);
    const left = (await db.query(`select (select count(*) from products where business_group_id=$1)::int p,(select count(*) from inventory_units where company_entity_id=$2)::int u,(select count(*) from inventory_movements where business_group_id=$1)::int m`, [fx.group, fx.branch])).rows[0];
    const admin = createClient(config.API_URL, config.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
    await admin.auth.admin.deleteUser(fx.user).catch(() => {});
    console.log(JSON.stringify({ cleaned: fx.group, remaining: left, ms: Date.now() - t }));
    await db.end();
    return;
  }
  const admin = createClient(config.API_URL, config.SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const email = `scale-${randomUUID()}@caps.threadflo.test`, password = randomBytes(24).toString("base64url");
  const user = data(await admin.auth.admin.createUser({ email, password, email_confirm: true })).user;
  const ws = data(await admin.rpc("create_owner_workspace", {
    p_user_id: user.id, p_full_name: "Fictional Scale Owner", p_business_name: `Fictional Scale Caps ${size} ${user.id.slice(0, 6)}`,
    p_business_types: ["retail"], p_city: "Main Godown", p_language: "en",
  }));
  const branchRow = (await db.query("select e.id,e.business_group_id from company_entities e join business_groups g on g.id=e.business_group_id where g.auth_business_id=$1 order by e.created_at limit 1", [ws.business_id])).rows[0];
  const branch = branchRow.id, group = branchRow.business_group_id;
  const location = (await db.query("select id from inventory_locations where company_entity_id=$1 order by created_at limit 1", [branch])).rows[0].id;
  const t = Date.now();
  const fx = await seedScale(db, { group, branch, location, owner: user.id }, size);
  const out = { size, email, password, user: user.id, businessId: ws.business_id, group, branch, location, run: fx.run, counts: fx.counts, seedMs: Date.now() - t };
  fs.writeFileSync(outFile, JSON.stringify(out, null, 2));
  console.log(JSON.stringify({ ...out, password: undefined }));
  await db.end();
})().catch((e) => { console.error(e); process.exit(1); });

/**
 * Paging under concurrent writes. While one employee scrolls the Item Master and a
 * godown's stock, others add products and archive ones that were already scrolled
 * past. Every product that existed before the walk and stayed active must be shown
 * exactly once. Runs the same churn against offset paging (old clients) and keyset
 * paging, so the report can show the difference. Loopback only; writes only to the
 * synthetic business in <fixture.json> and restores what it archives.
 * Usage: NODE_PATH=$PWD/node_modules node scripts/scale/concurrency.cjs <status.json> <fixture.json> <out.json>
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { Client } = require("pg");
const { signedIn } = require("./client.cjs");

const [statusFile, fixtureFile, outFile, base = "http://127.0.0.1:3291"] = process.argv.slice(2);
const config = JSON.parse(fs.readFileSync(statusFile, "utf8"));
const fx = JSON.parse(fs.readFileSync(fixtureFile, "utf8"));
for (const u of [config.API_URL, config.DB_URL, base]) assert.equal(new URL(u).hostname, "127.0.0.1");

(async () => {
  const db = new Client({ connectionString: config.DB_URL });
  await db.connect();
  const c = await signedIn(config, base, fx.email, fx.password);
  const E = fx.branch, L = fx.location, G = fx.group;
  const out = [];

  async function churn(seenIds, round) {
    // Archive three products the walker has already passed, and add one new one.
    const passed = [...seenIds].slice(0, 3);
    if (passed.length) await db.query(`update products set status='archived' where id = any($1::uuid[]) and business_group_id=$2`, [passed, G]);
    await db.query(
      `insert into products(title,sku,business_group_id,current_entity_id,current_location_id,status,category,price,metadata,created_at)
       select 'Aaa concurrent cap '||$3::text||'-'||n, 'CONC-'||$3::text||'-'||n||'-'||gen_random_uuid(), $1,$2,$4,'active','Caps',499,
         jsonb_build_object('business_product_code','CONC'||$3::text||n,'perfFixture','concurrency'), now()
       from generate_series(1,1) n`,
      [G, E, `${round}`, L],
    );
    const added = (await db.query(`select id from products where business_group_id=$1 and metadata->>'perfFixture'='concurrency' and title like 'Aaa concurrent cap ${round}-%'`, [G])).rows.map((r) => r.id);
    // New products get a stock row at the godown so they belong in the godown list too.
    await db.query(`insert into inventory_units(product_id,company_entity_id,location_id,status,quantity,metadata) select unnest($1::uuid[]),$2,$3,'in_stock',1,'{}'::jsonb`, [added, E, L]);
    return passed;
  }

  async function walk(label, pathFor, rowsOf, mode) {
    const before = new Set((await db.query(
      label === "item master"
        ? `select id from products where business_group_id=$1 and current_entity_id=$2 and status<>'archived' and parent_product_id is null`
        : `select distinct p.id from products p join inventory_units u on u.product_id=p.id and u.location_id=$3 where p.business_group_id=$1 and p.current_entity_id=$2 and p.status<>'archived'`,
      label === "item master" ? [G, E] : [G, E, L],
    )).rows.map((r) => r.id));
    const counts = new Map();
    const archived = new Set();
    let after = null, offset = 0, pages = 0;
    for (;;) {
      const r = await c.get(pathFor({ offset, after }));
      if (r.status !== 200) throw Error(`${label} ${mode}: ${r.status} ${JSON.stringify(r.body)}`);
      pages++;
      const rows = rowsOf(r.body);
      for (const row of rows) counts.set(row.id, (counts.get(row.id) || 0) + 1);
      if (pages % 3 === 1) for (const id of await churn(rows.map((x) => x.id), `${mode}${pages}`)) archived.add(id);
      if (r.body.next == null) break;
      offset = r.body.next;
      after = r.body.after || null;
    }
    const stable = [...before].filter((id) => !archived.has(id));
    const missing = stable.filter((id) => !counts.has(id)).length;
    const duplicated = [...counts.values()].filter((n) => n > 1).length;
    // Restore: un-archive, remove the concurrent products.
    await db.query(`update products set status='active' where id = any($1::uuid[])`, [[...archived]]);
    await db.query(`delete from inventory_units where product_id in (select id from products where business_group_id=$1 and metadata->>'perfFixture'='concurrency')`, [G]);
    await db.query(`delete from products where business_group_id=$1 and metadata->>'perfFixture'='concurrency'`, [G]);
    const result = { list: label, paging: mode, pages, expected: stable.length, missing, duplicated, archivedDuringWalk: archived.size };
    console.log(JSON.stringify(result));
    out.push(result);
  }

  const designs = ({ offset, after }, keyset) => `/api/item-master?entity=${E}&q=&category=&view=designs&offset=${offset}${keyset ? `&keyset=1${after ? `&after=${after}` : ""}` : ""}`;
  const godown = ({ offset, after }, keyset) => `/api/workspace/stock?view=location&entity=${E}&location=${L}&q=&offset=${offset}${keyset ? `&keyset=1${after ? `&after=${after}` : ""}` : ""}`;
  await walk("item master", (p) => designs(p, false), (b) => b.rows || [], "offset");
  await walk("item master", (p) => designs(p, true), (b) => b.rows || [], "keyset");
  await walk("godown stock", (p) => godown(p, false), (b) => b.rows || [], "offset");
  await walk("godown stock", (p) => godown(p, true), (b) => b.rows || [], "keyset");
  fs.writeFileSync(outFile, JSON.stringify(out, null, 2));
  await db.end();
})().catch((e) => { console.error(e); process.exit(1); });

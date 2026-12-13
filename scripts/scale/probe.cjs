/**
 * Scale probe: proves that the first, middle and final records of a synthetic
 * business stay discoverable through the merchant screens' server reads, and
 * that totals reconcile with the database. Loopback only; reads only.
 * Usage: NODE_PATH=$PWD/node_modules node scripts/scale/probe.cjs <supabase-status.json> <fixture.json> <out.json> [base]
 * Set SCALE_WALK=0 to skip full page walks (they make thousands of requests at 50k products).
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { Client } = require("pg");
const { signedIn } = require("./client.cjs");

const [statusFile, fixtureFile, outFile, base = "http://127.0.0.1:3291"] = process.argv.slice(2);
const WALK = process.env.SCALE_WALK !== "0";
const config = JSON.parse(fs.readFileSync(statusFile, "utf8"));
const fx = JSON.parse(fs.readFileSync(fixtureFile, "utf8"));
for (const u of [config.API_URL, config.DB_URL, base]) assert.equal(new URL(u).hostname, "127.0.0.1");

const results = [];
const timings = {};
function record(area, check, pass, detail = {}) {
  results.push({ area, check, pass: Boolean(pass), ...detail });
  console.log(`${pass ? "PASS" : "FAIL"} ${area} · ${check}${Object.keys(detail).length ? " " + JSON.stringify(detail) : ""}`);
}
function time(area, ms) {
  (timings[area] ||= []).push(ms);
}
const pct = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor((s.length - 1) * p))] : null; };
const pick3 = (rows) => [["first", rows[0]], ["middle", rows[Math.floor(rows.length / 2)]], ["last", rows[rows.length - 1]]];

(async () => {
  const db = new Client({ connectionString: config.DB_URL });
  await db.connect();
  const c = await signedIn(config, base, fx.email, fx.password);
  const q = async (sql, params) => (await db.query(sql, params)).rows;
  const E = fx.branch, L = fx.location, G = fx.group;
  const get = async (area, path) => { const r = await c.get(path); time(area, r.ms); return r; };
  const post = async (area, path, body) => { const r = await c.post(path, body); time(area, r.ms); return r; };
  async function walk(area, pathFor, rowsOf, nextOf, max = 100000) {
    const seen = new Map();
    let dupes = 0, pages = 0, cursor = 0, after = null;
    for (;;) {
      const r = await get(area + " (walk)", pathFor(cursor, after));
      after = r.body?.after || null;
      if (r.status !== 200) return { error: r.status, seen, dupes, pages };
      pages++;
      for (const row of rowsOf(r.body)) { if (seen.has(row.id)) dupes++; seen.set(row.id, row); }
      const next = nextOf(r.body);
      if (next == null || pages > max) break;
      cursor = next;
    }
    return { seen, dupes, pages };
  }

  // Ground truth, in a stable order.
  const products = await q(`select id, metadata->>'business_product_code' code, title, supplier_id from products where business_group_id=$1 order by metadata->>'business_product_code', id`, [G]);
  const stockByProduct = new Map((await q(`select product_id, sum(quantity)::numeric q from inventory_units where company_entity_id=$1 and status='in_stock' group by 1`, [E])).map((r) => [r.product_id, Number(r.q)]));
  const totalAvailable = [...stockByProduct.values()].reduce((a, b) => a + b, 0);

  // 1. Device snapshot: a working set, honest about what it leaves out.
  {
    const r = await get("snapshot", "/api/operational/query");
    record("snapshot", "answers with an exact truncation report", r.status === 200 && Array.isArray(r.body.limitsHit), { ms: r.ms, mb: +(r.bytes / 1e6).toFixed(2), complete: r.body.complete, limitsHit: r.body.limitsHit, products: r.body.data?.products?.length, units: r.body.data?.inventoryUnits?.length, jobs: r.body.data?.jobs?.length, sales: r.body.data?.saleEntries?.length });
    if (r.status === 200 && r.body.data?.saleEntries?.length) {
      const newest = (await q(`select id from sale_entries where business_group_id=$1 order by created_at desc, id limit 1`, [G]))[0];
      record("snapshot", "working set holds the newest sale", r.body.data.saleEntries.some((s) => s.id === newest.id));
    }
  }

  // 2. Record links (/r/<id>) for sales and purchases anywhere in history.
  for (const [table, key, lines, lineKey, area] of [["sale_entries", "saleEntries", "sale_line_items", "sale_entry_id", "record: sale"], ["purchase_entries", "purchases", "purchase_line_items", "purchase_entry_id", "record: purchase"]]) {
    const rows = await q(`select id from ${table} where business_group_id=$1 order by created_at, id`, [G]);
    for (const [label, row] of pick3(rows)) {
      const expected = Number((await q(`select count(*) n from ${lines} where ${lineKey}=$1`, [row.id]))[0].n);
      const r = await get(area, `/api/operational/record?id=${row.id}`);
      const data = r.body?.data || {};
      const got = (data[key] || []).some((x) => x.id === row.id);
      const gotLines = (data[key === "saleEntries" ? "saleLines" : "purchaseLines"] || []).filter((l) => l[lineKey] === row.id).length;
      const linesHaveProducts = (data[key === "saleEntries" ? "saleLines" : "purchaseLines"] || []).filter((l) => l[lineKey] === row.id).every((l) => (data.products || []).some((p) => p.id === l.product_id));
      record(area, `${label} record opens with every line and product`, r.status === 200 && got && gotLines === expected && linesHaveProducts, { ms: r.ms, lines: gotLines, expected });
    }
  }
  {
    const other = await get("record: sale", `/api/operational/record?id=00000000-0000-4000-8000-000000000000`);
    record("record: sale", "unknown id answers 404", other.status === 404);
  }

  // 3. Purchase source: supplier list, codes in use, and the largest supplier's items.
  {
    const r = await get("purchase source", `/api/purchase-invoices/source?view=suppliers&entity=${E}`);
    const suppliers = Number((await q(`select count(*) n from external_parties where business_group_id=$1 and party_type in ('supplier','manufacturer')`, [G]))[0].n);
    record("purchase source", "every supplier listed and every product code known", r.status === 200 && r.body.suppliers?.length === suppliers && r.body.codes?.length === products.length && r.body.complete === true, { ms: r.ms, suppliers: r.body.suppliers?.length, codes: r.body.codes?.length, expectedCodes: products.length });
    const bySupplier = await q(`select supplier_id, count(*)::int n from products where business_group_id=$1 and supplier_id is not null group by 1 order by 2 desc, 1`, [G]);
    for (const [label, s] of pick3(bySupplier)) {
      const sr = await get("purchase source", `/api/purchase-invoices/source?entity=${E}&supplier=${s.supplier_id}`);
      const ids = new Set((sr.body.slice?.products || []).map((p) => p.id));
      const theirs = products.filter((p) => p.supplier_id === s.supplier_id);
      const ends = [theirs[0], theirs[theirs.length - 1]].every((p) => ids.has(p.id));
      record("purchase source", `${label} supplier slice has all ${s.n} items with lines`, sr.status === 200 && ids.size >= s.n && ends && Object.keys(sr.body.slice?.lines || {}).length >= s.n, { ms: sr.ms, items: ids.size, kb: Math.round(sr.bytes / 1024) });
    }
  }

  // 4. Item Master: search finds first/middle/last; stock agrees with the database.
  for (const [label, p] of pick3(products)) {
    const r = await get("item master search", `/api/item-master?entity=${E}&q=${encodeURIComponent(p.code)}&category=&offset=0&view=inventory`);
    const row = (r.body.rows || []).find((x) => x.id === p.id);
    record("item master", `${label} product found by code with correct stock`, row && Number(row.available ?? 0) === (stockByProduct.get(p.id) || 0), { ms: r.ms, code: p.code, available: row?.available, expected: stockByProduct.get(p.id) || 0 });
  }
  if (WALK) {
    const w = await walk("item master", (o, a) => `/api/item-master?entity=${E}&q=&category=&offset=${o}&view=designs&keyset=1${a ? `&after=${a}` : ""}`, (b) => b.rows || [], (b) => b.next);
    record("item master", "full directory walk returns every product once", w.seen.size === products.length && w.dupes === 0, { pages: w.pages, unique: w.seen.size, expected: products.length, dupes: w.dupes });
  }

  // 5. Stock at the godown: every page summed equals the database.
  if (WALK) {
    const w = await walk("location stock", (o, a) => `/api/workspace/stock?view=location&entity=${E}&location=${L}&q=&offset=${o}&keyset=1${a ? `&after=${a}` : ""}`, (b) => b.rows || [], (b) => b.next);
    const sum = [...w.seen.values()].reduce((a, r) => a + Number(r.available || 0), 0);
    record("inventory", "godown stock pages sum to the database total", sum === totalAvailable && w.dupes === 0, { pages: w.pages, rows: w.seen.size, sum, expected: totalAvailable });
  }
  for (const [label, p] of pick3(products)) {
    const r = await get("location stock search", `/api/workspace/stock?view=location&entity=${E}&location=${L}&q=${encodeURIComponent(p.code)}&offset=0`);
    const row = (r.body.rows || []).find((x) => x.id === p.id);
    const expected = stockByProduct.get(p.id) || 0;
    record("inventory", `${label} product's godown stock found and correct`, expected === 0 ? !row || Number(row.available) === 0 : row && Number(row.available) === expected, { ms: r.ms, available: row?.available, expected });
  }

  // 6. Stock movement history for a product.
  for (const [label, p] of pick3(products)) {
    const expected = Number((await q(`select count(*) n from inventory_movements where business_group_id=$1 and product_id=$2`, [G, p.id]))[0].n);
    const w = await walk("movements", (o, a) => `/api/workspace/stock?view=movements&entity=${E}&product=${p.id}&q=&offset=${o}&keyset=1${a ? `&after=${a}` : ""}`, (b) => b.rows || [], (b) => b.next);
    record("transaction history", `${label} product's full movement history`, w.seen.size === expected && w.dupes === 0, { pages: w.pages, rows: w.seen.size, expected });
  }

  {
    const r = await get("movements (all, first page)", `/api/workspace/stock?view=movements&entity=${E}&q=&offset=0&keyset=1`);
    const newest = (await q(`select id from inventory_movements where business_group_id=$1 order by created_at desc, id desc limit 1`, [G]))[0];
    record("transaction history", "stock movements screen opens on the newest movement", r.status === 200 && r.body.rows?.[0]?.id === newest.id, { ms: r.ms });
    if (r.body.after) {
      const r2 = await get("movements (all, next page)", `/api/workspace/stock?view=movements&entity=${E}&q=&offset=40&after=${r.body.after}`);
      const overlap = (r2.body.rows || []).filter((x) => (r.body.rows || []).some((y) => y.id === x.id)).length;
      record("transaction history", "next movements page continues without overlap", r2.status === 200 && r2.body.rows?.length && !overlap, { ms: r2.ms });
    }
  }

  // 7. Customers and suppliers.
  {
    const customers = await q(`select id, name, metadata->>'businessCode' code from customers where business_group_id=$1 order by lower(name), id`, [G]);
    for (const [label, cu] of pick3(customers)) {
      const r = await get("customers search", `/api/workspace/customers?entity=${E}&q=${encodeURIComponent(cu.code)}&offset=0`);
      record("customers", `${label} customer found by code`, (r.body.customers || []).some((x) => x.id === cu.id), { ms: r.ms });
    }
    if (WALK) {
      const w = await walk("customers", (o) => `/api/workspace/customers?entity=${E}&q=&offset=${o}`, (b) => b.customers || [], (b) => b.next);
      record("customers", "full customer directory walk", w.seen.size === customers.length && w.dupes === 0, { pages: w.pages, unique: w.seen.size, expected: customers.length });
    }
    const suppliers = await q(`select id, name from external_parties where business_group_id=$1 and party_type='supplier' order by name, id`, [G]);
    for (const [label, s] of pick3(suppliers)) {
      const r = await get("suppliers search", `/api/workspace/contacts?entity=${E}&kind=suppliers&q=${encodeURIComponent(s.name)}&offset=0`);
      record("suppliers", `${label} supplier found by name`, (r.body.rows || []).some((x) => x.id === s.id), { ms: r.ms });
    }
  }

  // 8. Sales invoices: search and totals.
  {
    const sales = await q(`select id, invoice_number, total from sale_entries where business_group_id=$1 and company_entity_id=$2 order by created_at, id`, [G, E]);
    for (const [label, s] of pick3(sales)) {
      const r = await get("sales invoices search", `/api/sales/invoices?entity=${E}&q=${encodeURIComponent(s.invoice_number)}&offset=0`);
      record("sales", `${label} invoice found by number`, (r.body.rows || []).some((x) => x.id === s.id), { ms: r.ms });
    }
    if (WALK) {
      const w = await walk("sales invoices", (o) => `/api/sales/invoices?entity=${E}&q=&offset=${o}`, (b) => b.rows || [], (b) => b.next);
      const sum = [...w.seen.values()].reduce((a, r) => a + Number(r.total || 0), 0);
      const expected = sales.reduce((a, s) => a + Number(s.total), 0);
      record("sales", "invoice pages cover every sale and totals reconcile", w.seen.size === sales.length && w.dupes === 0 && Math.abs(sum - expected) < 0.01, { pages: w.pages, unique: w.seen.size, expected: sales.length, sum, expectedSum: expected });
    }
  }

  // 9. Sales catalogue and barcode scanning.
  {
    const r = await get("sales catalogue", `/api/sales/catalogue?entity=${E}&location=${L}`);
    record("sales", "catalogue counts every product", r.body.catalogueSize === products.length, { ms: r.ms, catalogueSize: r.body.catalogueSize, total: r.body.total, expected: products.length });
    for (const [label, p] of pick3(products)) {
      const lr = await get("sales catalogue lookup", `/api/sales/catalogue?entity=${E}&location=${L}&code=${encodeURIComponent(p.code)}`);
      record("sales", `${label} product added by code`, (lr.body.items || []).some((i) => i.product?.id === p.id), { ms: lr.ms });
    }
    const pieces = await q(`select barcode, product_id from inventory_units where company_entity_id=$1 and status='in_stock' and quantity=1 and barcode like 'PC%' order by barcode`, [E]);
    for (const [label, piece] of pick3(pieces)) {
      const sr = await get("barcode scan", `/api/scanner/resolve?workflow=find&entity=${E}&code=${encodeURIComponent(piece.barcode)}`);
      record("barcode", `${label} piece label resolves`, sr.body.kind === "match" && sr.body.record?.productId === piece.product_id, { ms: sr.ms });
      const sale = await get("barcode scan", `/api/scanner/resolve?workflow=sales&entity=${E}&location=${L}&code=${encodeURIComponent(piece.barcode)}`);
      record("barcode", `${label} piece resolves at the sales counter`, sale.status === 200 && sale.body.kind === "match", { ms: sale.ms, kind: sale.body.kind });
    }
  }

  // 10. Production: worker directory and every worker's job count.
  {
    const workers = await q(`select assigned_party_id id, count(*) filter (where status='active')::int active from production_jobs where business_group_id=$1 group by 1`, [G]);
    const w = await walk("production workers", (o) => `/api/production/home?entity=${E}&view=workers${o ? `&cursor=${o}` : ""}`, (b) => b.workers || [], (b) => (b.nextCursor ? Number(b.nextCursor) : null));
    const wrong = workers.filter((x) => w.seen.get(x.id)?.activeCount !== x.active);
    record("production", "every worker listed with the right active job count", w.seen.size === workers.length && !wrong.length, { workers: w.seen.size, expected: workers.length, wrong: wrong.length });
    const jobs = Number((await q(`select count(*) n from production_jobs where business_group_id=$1`, [G]))[0].n);
    const last = workers[workers.length - 1];
    const wr = await get("worker records", `/api/workspace/worker-records?entity=${E}&worker=${last.id}&offset=0`);
    record("production", "worker history opens for a worker with a long record", wr.status === 200, { ms: wr.ms, jobsInBusiness: jobs, status: wr.status });
  }

  const summary = Object.fromEntries(Object.entries(timings).map(([k, v]) => [k, { n: v.length, p50: pct(v, 0.5), p95: pct(v, 0.95) }]));
  const out = { size: fx.size, counts: fx.counts, at: new Date().toISOString(), passed: results.filter((r) => r.pass).length, failed: results.filter((r) => !r.pass).length, results, timings: summary };
  fs.writeFileSync(outFile, JSON.stringify(out, null, 2));
  console.log(JSON.stringify({ passed: out.passed, failed: out.failed }));
  await db.end();
})().catch((e) => { console.error(e); process.exit(1); });

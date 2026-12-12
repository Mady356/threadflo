/**
 * Migration safety for colourway stock ownership, on a disposable database only.
 *
 *   node --import tsx scripts/integration/colourway-migration-safety.ts <disposable database url> [evidence.json]
 *
 * The database must be a throwaway copy whose name starts with "threadflo_" and that is not "postgres" (for example a
 * pg_dump of the local stack restored into threadflo_colourway_safety). The script:
 *   1. rolls the copy back to the state before the migrations (scripts/inventory/colourway-rollback.sql),
 *   2. adds a fictional business holding stock the way the old receipt recorded it (all on the design),
 *   3. runs the read-only preview, applies both migrations, and checks the result matches the preview exactly,
 *   4. applies both migrations again (nothing changes), rolls back (everything returns), and applies again.
 * After every stage it checks that every unit keeps its id and barcode, that on-hand stock still equals the signed
 * movements for the fictional business, and that no other business's reconciliation changed.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import pg from "pg";
import { preview } from "../inventory/colourway-reassignment-preview";

const url = process.argv[2];
const out = process.argv[3] ? resolve(process.argv[3]) : null;
assert(url, "usage: colourway-migration-safety.ts <disposable database url> [evidence.json]");
const parsed = new URL(url);
const dbName = parsed.pathname.slice(1);
assert.equal(parsed.hostname, "127.0.0.1", "loopback only");
assert(dbName.startsWith("threadflo_") && dbName !== "postgres", "refusing to run on a database that is not a disposable threadflo_ copy");

const MIGRATIONS = ["supabase/migrations/20261211100000_colourway_stock_ownership.sql", "supabase/migrations/20261212090000_variant_inventory_reconciliation.sql"];
const ROLLBACK = "scripts/inventory/colourway-rollback.sql";
type Row = Record<string, any>;
const results: { name: string; ok: boolean; detail?: unknown; error?: string }[] = [];
const id = () => randomUUID();
const psql = (file: string) => execFileSync("psql", [url, "-q", "-v", "ON_ERROR_STOP=1", "-f", file], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

async function main() {
  const pool = new pg.Pool({ connectionString: url, max: 2 });
  const q = async (sql: string, values: unknown[] = []) => (await pool.query(sql, values)).rows as Row[];
  const exists = async (fn: string) => (await q("select to_regprocedure($1) is not null ok", [fn]))[0].ok as boolean;

  async function stage(name: string, fn: () => Promise<unknown>) {
    try {
      const detail = await fn();
      results.push({ name, ok: true, ...(detail ? { detail } : {}) });
      console.log("PASS " + name);
    } catch (error) {
      results.push({ name, ok: false, error: (error as Error).message });
      console.log("FAIL " + name + "\n" + (error as Error).message);
      throw error;
    }
  }

  // Every unit in the database: id -> barcode, product, quantity, status.
  const units = async () => new Map((await q("select id, barcode, product_id, quantity::float8 q, status from inventory_units")).map(r => [r.id, r]));
  // Per product and location: on-hand units minus signed movements, for every business; only non-zero entries.
  const drift = async (group: string | null) => (await q(`
    with onhand as (select u.product_id, u.location_id, sum(u.quantity) q from inventory_units u join products p on p.id=u.product_id
        where u.status in ('in_stock','damaged','reserved') and ($1::uuid is null or p.business_group_id=$1) group by 1,2),
      moved as (select product_id, location_id, sum(q) q from (
        select product_id, to_location_id location_id, quantity q from inventory_movements where to_location_id is not null and movement_type<>'job_issue' and ($1::uuid is null or business_group_id=$1)
        union all select product_id, from_location_id, -quantity from inventory_movements where from_location_id is not null and ($1::uuid is null or business_group_id=$1)) m group by 1,2)
    select coalesce(o.product_id,m.product_id) product_id, coalesce(o.location_id,m.location_id) location_id, coalesce(o.q,0)-coalesce(m.q,0) diff
    from onhand o full join moved m on m.product_id=o.product_id and m.location_id=o.location_id
    where coalesce(o.q,0)<>coalesce(m.q,0) order by 1,2`, [group])).map(r => `${r.product_id}@${r.location_id}:${Number(r.diff)}`);
  // Drift summed per design family, so a unit moving between a design and its colourway with its movements is neutral.
  const familyDrift = async () => (await q(`
    with d as (select coalesce(p.parent_product_id, p.id) family, x.diff from (
      select product_id, sum(q) diff from (
        select product_id, quantity q from inventory_units where status in ('in_stock','damaged','reserved')
        union all select product_id, -quantity from inventory_movements where to_location_id is not null and movement_type<>'job_issue'
        union all select product_id, quantity from inventory_movements where from_location_id is not null) z group by 1) x
      join products p on p.id=x.product_id)
    select family, sum(diff)::float8 diff from d group by 1 having sum(diff)<>0 order by 1`)).map(r => `${r.family}:${r.diff}`);
  const sameIdentity = (a: Map<string, Row>, b: Map<string, Row>) => {
    for (const [unit, row] of a) {
      const now = b.get(unit);
      assert(now, `unit ${unit} disappeared`);
      assert.equal(now.barcode, row.barcode, `unit ${unit} changed barcode`);
      assert.equal(now.q, row.q, `unit ${unit} changed quantity`);
      assert.equal(now.status, row.status, `unit ${unit} changed status`);
    }
    assert.equal(b.size, a.size, "no units are added or removed");
  };

  // ------------------------------------------------------------------ 1. back to the state before the migrations
  let baseline = new Map<string, Row>();
  await stage("roll the copy back to before the migrations", async () => {
    if (await exists("public.revert_colourway_reassignment(uuid,boolean)")) psql(ROLLBACK);
    assert.equal(await exists("public.colourway_variant_for(uuid,text,text)"), false);
    baseline = await units();
    return { units: baseline.size };
  });

  // ------------------------------------------------------------------ 2. a fictional business with old-style stock
  const B = id(), G = id(), E = id(), SHOP = id(), OWNER = id();
  await q("insert into auth.users(id,email) values($1,$2)", [OWNER, `colourway-safety-${OWNER.slice(0, 8)}@threadflo.test`]);
  await q("insert into businesses(id,name) values($1,'Colourway safety (synthetic)')", [B]);
  await q("insert into business_groups(id,name,auth_business_id,is_demo) values($1,'Colourway safety (synthetic)',$2,true)", [G, B]);
  await q("insert into company_entities(id,name,business_group_id,is_active) values($1,'Synthetic branch',$2,true)", [E, G]);
  await q("insert into inventory_locations(id,company_entity_id,business_group_id,name,location_type,is_active) values($1,$2,$3,'Shop floor','store',true)", [SHOP, E, G]);
  const product = async (title: string, parent: string | null, meta: Row = {}, status = "active") => {
    const pid = id();
    await q("insert into products(id,title,status,business_group_id,parent_product_id,current_entity_id,metadata,internal_code) values($1,$2,$3,$4,$5,$6,$7,$8)",
      [pid, title, status, G, parent, E, { unit: "pcs", ...meta }, title.toUpperCase().replace(/\W+/g, "-") + "-" + pid.slice(0, 4)]);
    return pid;
  };
  const cap = await product("Safety Cap", null);
  const olive = await product("Safety Cap Olive", cap, { colour: "Olive" });
  const rust = await product("Safety Cap Rust", cap, { colour: "Rust" });
  const navyM = await product("Safety Cap Navy M", cap, { colour: "Navy", size: "M" });
  await product("Safety Cap Navy L", cap, { colour: "Navy", size: "L" });
  await product("Safety Cap Sand", cap, { colour: "Sand" }, "archived");
  const dup = await product("Duplicate Cap", null);
  await product("Duplicate Cap Teal", dup, { colour: "Teal" });
  await product("Duplicate Cap teal (second record)", dup, { colour: " teal " });
  const unit = async (design: string, qty: number, meta: Row, opts: { status?: string; piece?: boolean; cost?: number } = {}) => {
    const uid = id();
    await q("insert into inventory_units(id,product_id,location_id,company_entity_id,barcode,quantity,status,cost_price,metadata) values($1,$2,$3,$4,$5,$6,$7,$8,$9)",
      [uid, design, SHOP, E, opts.piece ? "UF-" + uid : null, qty, opts.status || "in_stock", opts.cost ?? 200, opts.piece ? { physicalIdentityVersion: 1, pieceRevision: 1, ...meta } : meta]);
    await q("insert into inventory_movements(business_group_id,product_id,to_entity_id,to_location_id,movement_type,quantity,reason) values($1,$2,$3,$4,'inward',$5,'Synthetic old receipt')", [G, design, E, SHOP, qty]);
    return uid;
  };
  const expected: Record<string, string> = {};
  expected[await unit(cap, 1, { pieceColour: "Olive" }, { piece: true })] = olive;
  expected[await unit(cap, 1, { pieceColour: "olive" }, { piece: true, status: "damaged" })] = olive;
  expected[await unit(cap, 5, { pieceColour: "Rust" }, { cost: 180 })] = rust;
  expected[await unit(cap, 2, { pieceColour: "Navy", pieceSize: "M" })] = navyM;
  const review = [
    await unit(cap, 2, {}),                                        // no colour
    await unit(cap, 1, { pieceColour: "Blue" }),                   // no colourway
    await unit(cap, 1, { pieceColour: "Navy" }),                   // two sized colourways, no size given
    await unit(cap, 1, { pieceColour: "Sand" }),                   // archived colourway
    await unit(dup, 3, { pieceColour: "Teal" }),                   // duplicate colour labels
  ];
  const reserved = await unit(cap, 1, { pieceColour: "Olive", reservation: "SO:synthetic" }, { piece: true, status: "reserved" });
  const before = await units();
  const otherDrift = await familyDrift();

  // ------------------------------------------------------------------ 3. preview, then apply
  let plan: Awaited<ReturnType<typeof preview>>;
  await stage("read-only preview lists exactly the stock that will move, the records for review, and value before and after", async () => {
    plan = await preview(url, G);
    assert.deepEqual(Object.fromEntries(plan.moves.map(m => [m.unitId, m.to])), Object.fromEntries(Object.entries(expected).map(([u, p]) => [u, p === olive ? "Safety Cap Olive" : p === rust ? "Safety Cap Rust" : "Safety Cap Navy M"])));
    assert.deepEqual(plan.review.map(r => r.unitId).sort(), [...review].sort());
    assert.deepEqual(plan.review.map(r => r.reason).sort(), ["matches more than one colourway", "no colour", "no matching colourway", "no matching colourway", "no matching colourway"].sort());
    assert.equal(plan.totals.quantityToReassign, 9);
    assert.equal(plan.totals.valueToReassign, 1 * 200 + 1 * 200 + 5 * 180 + 2 * 200);
    assert.equal(plan.totals.barcodedPiecesKeepingTheirBarcode, 2);
    assert.equal(plan.totals.quantityBefore, plan.totals.quantityAfter, "reassignment moves stock, it never adds or removes it");
    assert.equal(plan.totals.valueBefore, plan.totals.valueAfter);
    assert.deepEqual(await units(), before, "the preview wrote nothing");
    return plan;
  });

  const checkApplied = async (label: string) => {
    const now = await units();
    sameIdentity(before, now);
    for (const [u, p] of Object.entries(expected)) assert.equal(now.get(u)!.product_id, p, `${label}: unit ${u} on its colourway`);
    for (const u of [...review, reserved]) assert.equal(now.get(u)!.product_id, before.get(u)!.product_id, `${label}: unit ${u} stays on its design`);
    const notes = await q("select id, metadata->>'colourwayReview' note from inventory_units where id = any($1)", [review]);
    assert(notes.every(n => n.note), `${label}: review records are marked`);
    assert.deepEqual(await drift(G), [], `${label}: on-hand equals movements for the fictional business`);
    assert.deepEqual(await familyDrift(), otherDrift, `${label}: no other business's reconciliation changed`);
    return now;
  };

  let applied = new Map<string, Row>();
  let movementCount = 0;
  await stage("apply both migrations: the result matches the preview, barcodes and quantities unchanged", async () => {
    for (const m of MIGRATIONS) psql(m);
    applied = await checkApplied("first apply");
    movementCount = Number((await q("select count(*) n from inventory_movements"))[0].n);
    const after = await preview(url, G);
    assert.equal(after.totals.rowsToReassign, 0, "a second preview finds nothing left to move");
    assert.equal(after.totals.rowsForReview, review.length, "records for review are still listed");
    return { previewAfter: after.totals };
  });

  await stage("apply both migrations again: nothing changes", async () => {
    for (const m of MIGRATIONS) psql(m);
    const again = await checkApplied("repeat apply");
    for (const [u, row] of applied) assert.equal(again.get(u)!.product_id, row.product_id, `unit ${u} did not move again`);
    assert.equal(Number((await q("select count(*) n from inventory_movements"))[0].n), movementCount, "no movements added");
  });

  await stage("roll back: every unit returns to where it was, with the same barcode, and the old functions are back", async () => {
    psql(ROLLBACK);
    const back = await units();
    sameIdentity(before, back);
    for (const [u, row] of before) assert.equal(back.get(u)!.product_id, row.product_id, `unit ${u} back on its original product`);
    for (const fn of ["public.colourway_variant_for(uuid,text,text)", "public.revert_colourway_reassignment(uuid,boolean)", "public.route_colourway_movement()"])
      assert.equal(await exists(fn), false, `${fn} removed`);
    assert.deepEqual(await drift(G), [], "on-hand equals movements after rollback");
    assert.deepEqual(await familyDrift(), otherDrift, "no other business's reconciliation changed");
    for (const [u, row] of baseline) assert.equal(back.get(u)!.barcode, row.barcode);
  });

  await stage("apply once more after rollback: the same units move to the same colourways", async () => {
    for (const m of MIGRATIONS) psql(m);
    const again = await checkApplied("re-apply");
    for (const [u, row] of applied) assert.equal(again.get(u)!.product_id, row.product_id, `unit ${u} on the same product as the first apply`);
  });

  await pool.end();
}

main().then(() => {
  if (out) writeFileSync(out, JSON.stringify({ ranAt: new Date().toISOString(), results }, null, 2) + "\n");
  console.log(`${results.filter(r => r.ok).length}/${results.length} migration safety stages passed`);
}).catch(error => {
  if (out) writeFileSync(out, JSON.stringify({ ranAt: new Date().toISOString(), results, error: String(error.message) }, null, 2) + "\n");
  console.error(error.message);
  process.exitCode = 1;
});

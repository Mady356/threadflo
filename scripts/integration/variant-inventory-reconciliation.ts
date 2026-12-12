/* Variant inventory reconciliation on a disposable local database (never a hosted one).
 *
 *   node --import tsx scripts/integration/variant-inventory-reconciliation.ts <local-status.json> [evidence.json]
 *
 * Each run creates a new fictional business with one design ("Trail Cap") and colourways Olive, Rust and an Olive /
 * Large size combination ("Ridge Cap"). It calls the same database commands the app's screens call and, after every
 * step, checks three things for every product and location:
 *   1. On-hand units (in stock, damaged or reserved) equal the signed sum of recorded movements.
 *      A job issue consumes stock into production (the units become 'sold' and the receipt books the
 *      finished pieces back in), so only its outflow side counts here.
 *   2. No sellable stock is left on a design that has colourways (it would be counted twice or sold as no colour),
 *      except pieces the receipt could not place, which stay on the design marked colourwayReview for the owner.
 *   3. The expected per-colourway quantities, worked out by hand for the step.
 * Steps that go through the signed-in UI are covered by scripts/integration/palitu-merchant-day.cjs.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import pg from "pg";

const status = JSON.parse(readFileSync(resolve(process.argv[2]), "utf8"));
const out = process.argv[3] ? resolve(process.argv[3]) : null;
const url = new URL(status.DB_URL);
assert.equal(url.hostname, "127.0.0.1", "loopback only");

type Row = Record<string, any>;
const results: { name: string; ok: boolean; detail?: unknown; error?: string }[] = [];
const id = () => randomUUID();

async function main() {
  const pool = new pg.Pool({ connectionString: status.DB_URL, max: 4 });
  const q = async (sql: string, values: unknown[] = []) => (await pool.query(sql, values)).rows as Row[];
  const one = async (sql: string, values: unknown[] = []) => (await q(sql, values))[0];
  const rpc = async (name: string, values: unknown[]) =>
    (await one(`select public.${name}(${values.map((_, i) => `$${i + 1}`).join(",")}) as r`, values)).r;

  // ------------------------------------------------------------------ a fictional business
  const B = id(), G = id(), E = id(), SHOP = id(), GODOWN = id(), OWNER = id(), SUPPLIER = id(), WORKER = id();
  await q("insert into auth.users(id,email) values($1,$2)", [OWNER, `variant-recon-${OWNER.slice(0, 8)}@threadflo.test`]);
  await q("insert into businesses(id,name) values($1,'Variant reconciliation (synthetic)')", [B]);
  await q("insert into business_groups(id,name,auth_business_id,is_demo) values($1,'Variant reconciliation (synthetic)',$2,true)", [G, B]);
  await q("insert into company_entities(id,name,business_group_id,is_active) values($1,'Synthetic branch',$2,true)", [E, G]);
  await q("insert into inventory_locations(id,company_entity_id,business_group_id,name,location_type,is_active) values($1,$3,$4,'Shop floor','store',true),($2,$3,$4,'Back godown','godown',true)", [SHOP, GODOWN, E, G]);
  await q("insert into user_profiles(user_id,business_id,full_name,role) values($1,$2,'Synthetic owner','owner')", [OWNER, B]);
  await q("insert into external_parties(id,name,party_type,business_group_id) values($1,'Synthetic Headwear Mill','supplier',$3),($2,'Synthetic karigar','karigar',$3)", [SUPPLIER, WORKER, G]);
  const product = async (title: string, parent: string | null, colour?: string, size?: string, price = 499) => {
    const pid = id();
    await q("insert into products(id,title,status,business_group_id,parent_product_id,current_entity_id,metadata,internal_code) values($1,$2,'active',$3,$4,$5,$6,$7)",
      [pid, title, G, parent, E, { ...(colour ? { colour } : {}), ...(size ? { size } : {}), gst_inclusive_retail_rate: price, unit: "pcs" }, title.toUpperCase().replace(/\W+/g, "-")]);
    return pid;
  };
  const trail = await product("Trail Cap", null);
  const olive = await product("Trail Cap Olive", trail, "Olive");
  const rust = await product("Trail Cap Rust", trail, "Rust");
  const ridge = await product("Ridge Cap", null);
  const ridgeOliveM = await product("Ridge Cap Olive M", ridge, "Olive", "M");
  const ridgeOliveL = await product("Ridge Cap Olive L", ridge, "Olive", "L");
  const archived = await product("Trail Cap Sand (archived)", trail, "Sand");
  await q("update products set status='archived' where id=$1", [archived]);
  const names: Record<string, string> = { [trail]: "Trail Cap", [olive]: "Olive", [rust]: "Rust", [ridge]: "Ridge Cap", [ridgeOliveM]: "Ridge Olive M", [ridgeOliveL]: "Ridge Olive L", [archived]: "Sand (archived)" };

  // ------------------------------------------------------------------ the checks run after every step
  async function ledger() {
    const onHand = await q(`select product_id, location_id, sum(quantity)::numeric q from inventory_units u
      where product_id = any($1) and status in ('in_stock','damaged','reserved') group by 1,2`, [Object.keys(names)]);
    const moves = await q(`select product_id, location_id, sum(q)::numeric q from (
        select product_id, to_location_id location_id, quantity q from inventory_movements where business_group_id=$1 and to_location_id is not null and movement_type<>'job_issue'
        union all select product_id, from_location_id, -quantity from inventory_movements where business_group_id=$1 and from_location_id is not null) m
      group by 1,2`, [G]);
    const key = (r: Row) => names[r.product_id] + " @ " + (r.location_id === SHOP ? "shop" : r.location_id === GODOWN ? "godown" : r.location_id);
    const table: Record<string, { onHand: number; movements: number }> = {};
    for (const r of onHand) (table[key(r)] ||= { onHand: 0, movements: 0 }).onHand += Number(r.q);
    for (const r of moves) (table[key(r)] ||= { onHand: 0, movements: 0 }).movements += Number(r.q);
    const sellable = await q(`select product_id, sum(quantity)::numeric q from inventory_units where product_id = any($1)
      and status='in_stock' and quantity>0 and not metadata ? 'reservation' and nullif(metadata->>'condition','') is null
      and not metadata ? 'colourwayReview' group by 1`, [Object.keys(names)]);
    const byName = Object.fromEntries(sellable.map(r => [names[r.product_id], Number(r.q)]));
    return { table, sellable: byName };
  }
  async function step(name: string, expected: Record<string, number>, fn: () => Promise<unknown>) {
    try {
      const detail = await fn();
      const l = await ledger();
      const broken = Object.entries(l.table).filter(([, v]) => v.onHand !== v.movements);
      assert.deepEqual(broken, [], "on-hand units must equal the signed movements: " + JSON.stringify(broken));
      assert(!l.sellable["Trail Cap"] && !l.sellable["Ridge Cap"], "no sellable stock may stay on a design with colourways: " + JSON.stringify(l.sellable));
      const got = Object.fromEntries(Object.keys(expected).map(k => [k, l.sellable[k] || 0]));
      assert.deepEqual(got, expected);
      results.push({ name, ok: true, detail: { sellable: l.sellable, ledger: l.table, ...(detail ? { detail } : {}) } });
      console.log("PASS " + name + " " + JSON.stringify(l.sellable));
    } catch (error) {
      results.push({ name, ok: false, error: (error as Error).message });
      console.log("FAIL " + name + "\n" + (error as Error).message);
      throw error;
    }
  }

  // ------------------------------------------------------------------ the scenarios
  const line = (pid: string, qty: number, received: number, parts: { colour: string; size?: string; quantity: number; location?: string }[], extra: Row = {}) => ({
    product_id: pid, location_id: SHOP, quantity: qty, rate: 200, unit: "pcs", hsn_code: "65050090", gst_rate: 5, line_total: qty * 200,
    raw_description: "Synthetic cap", received_quantity: received, physical_identity: true,
    receipt_partitions: parts.map((p, i) => ({ id: "p" + i, colour: p.colour, size: p.size, quantity: p.quantity, location: p.location || SHOP })), ...extra,
  });
  let purchase: Row = {};
  await step("first receipt: 6 of 10 Olive and all 6 Rust arrive; each colourway owns its stock", { Olive: 6, Rust: 6 }, async () => {
    purchase = await rpc("commit_purchase_inward", [G, OWNER, E, SUPPLIER, "SYN-0001", "2026-12-01", 3200, 160, 3360, true,
      JSON.stringify([line(trail, 16, 12, [{ colour: "Olive", quantity: 6 }, { colour: "Rust", quantity: 6 }])])]);
    const units = await q("select product_id, quantity, barcode from inventory_units where metadata->>'purchaseId'=$1", [purchase.purchaseId]);
    assert(units.every(u => u.product_id !== trail), "nothing received on the design");
    assert(units.every(u => u.barcode === null), "a family without barcoded history is received as quantity rows");
    return { purchaseId: purchase.purchaseId, rows: units.length };
  });

  await step("later receipt on another date: the remaining 4 Olive land on Olive, with their movement", { Olive: 10, Rust: 6 }, async () => {
    // The posted receipt document the Purchase screen keeps for this purchase (one line, 12 of 16 received so far).
    const lineIds = (await q("select id from purchase_line_items where purchase_entry_id=$1", [purchase.purchaseId])).map(r => r.id);
    const doc = { h: { purchase_receiving_version: "1", receipt_revision: 0 }, lines: [{ id: "L1", pid: trail, qty: 16, receivedQty: 12, unit: "pcs",
      receiptPartitions: JSON.stringify([{ id: "p0", colour: "Olive", quantity: 6, location: SHOP }, { id: "p1", colour: "Rust", quantity: 6, location: SHOP }]) }] };
    await q("update purchase_entries set status='confirmed' where id=$1", [purchase.purchaseId]);
    await q("insert into purchase_invoice_receipts(business_id,draft_id,business_group_id,purchase_id,document,line_ids,stage,received_by) values($1,$2,$3,$4,$5,$6,'posted',$7)",
      [B, id(), G, purchase.purchaseId, doc, JSON.stringify(lineIds), OWNER]);
    const r = await rpc("purchase_receive_remaining", [B, G, OWNER, purchase.purchaseId, id(), 0, JSON.stringify([{ id: "L1", receivedQty: 16,
      partitions: [{ id: "p0", colour: "Olive", quantity: 10, location: SHOP }, { id: "p1", colour: "Rust", quantity: 6, location: SHOP }] }])]);
    const moves = await q("select product_id, quantity from inventory_movements where related_entity_id=$1 and movement_type='inward' order by created_at", [purchase.purchaseId]);
    assert.deepEqual(moves.map(m => [names[m.product_id], Number(m.quantity)]).filter(([n]) => n === "Trail Cap"), [], "no inward movement left on the design");
    return { revision: r.revision, inward: moves.map(m => [names[m.product_id], Number(m.quantity)]) };
  });

  // The app always sends a reviewed basis (line, colour, size) through purchase_return_batch; do the same here.
  await step("supplier return of 2 Rust (reviewed basis: line, colour) takes Rust stock and records the movement on Rust", { Olive: 10, Rust: 4 }, async () => {
    const client = await pool.connect();
    try {
      await client.query("begin");
      const lineId = (await client.query("select id from purchase_line_items where purchase_entry_id=$1", [purchase.purchaseId])).rows[0].id;
      await client.query("select set_config('threadflo.purchase_return_basis',$1,true)", [JSON.stringify({ sourceLine: lineId, colour: "Rust", size: "", total: 420, source: { sourceLine: lineId } })]);
      const r = (await client.query("select public.commit_safe_purchase_return($1,$2,$3,$4,$5,2,$6,$7,'Synthetic return',420,true) r", [G, OWNER, trail, SHOP, E, purchase.purchaseId, SUPPLIER])).rows[0].r;
      await client.query("commit");
      const moved = await one("select count(*) n from inventory_movements where product_id=$1 and movement_type='return' and related_entity_type='purchase_return'", [rust]);
      assert.equal(Number(moved.n), 1, "the return movement is recorded on the Rust colourway");
      return r;
    } catch (e) { await client.query("rollback"); throw e; } finally { client.release(); }
  });

  await step("transfer 3 Olive from the shop to the back godown", { Olive: 10, Rust: 4 }, async () => {
    await rpc("commit_godown_transfer", [G, OWNER, olive, SHOP, GODOWN, E, 3, "Synthetic transfer"]);
    const at = await q("select location_id, sum(quantity) q from inventory_units where product_id=$1 and status='in_stock' group by 1", [olive]);
    assert.deepEqual(Object.fromEntries(at.map(r => [r.location_id === SHOP ? "shop" : "godown", Number(r.q)])), { shop: 7, godown: 3 });
  });

  let sale: Row = {};
  await step("sell 2 Olive from the shop", { Olive: 8, Rust: 4 }, async () => {
    sale = await rpc("commit_sale", [G, OWNER, E, "Walk-in", "SYN-S-1", "2026-12-03", 998, true, JSON.stringify([{ product_id: olive, location_id: SHOP, quantity: 2, rate: 499, line_total: 998 }])]);
    return sale;
  });
  await step("customer returns 1 Olive as damaged: held out of sellable stock, still on hand", { Olive: 8, Rust: 4 }, async () => {
    await rpc("commit_sales_return", [G, OWNER, olive, SHOP, E, 1, sale.saleId, "Stitching loose", "damaged", 499, true]);
    const held = await one("select sum(quantity) q from inventory_units where product_id=$1 and status='damaged'", [olive]);
    assert.equal(Number(held.q), 1);
  });
  await step("customer returns the other Olive as resellable", { Olive: 9, Rust: 4 }, async () => {
    await rpc("commit_sales_return", [G, OWNER, olive, SHOP, E, 1, sale.saleId, "Changed mind", "resellable", 499, true]);
  });
  await step("exchange: the customer brings back a Rust and takes an Olive instead", { Olive: 8, Rust: 4 }, async () => {
    const ex = await rpc("commit_sale", [G, OWNER, E, "Walk-in", "SYN-S-2", "2026-12-04", 499, true, JSON.stringify([{ product_id: rust, location_id: SHOP, quantity: 1, rate: 499, line_total: 499 }])]);
    await rpc("commit_sales_return", [G, OWNER, rust, SHOP, E, 1, ex.saleId, "Exchange for Olive", "resellable", 499, true]);
    await rpc("commit_sale", [G, OWNER, E, "Walk-in", "SYN-S-3", "2026-12-04", 499, true, JSON.stringify([{ product_id: olive, location_id: SHOP, quantity: 1, rate: 499, line_total: 499 }])]);
  });
  await step("issue 2 Olive to a karigar and receive them back", { Olive: 8, Rust: 4 }, async () => {
    const job = await rpc("commit_job_issue", [G, OWNER, olive, GODOWN, GODOWN, E, 2, "finishing", WORKER, "SYN-J-" + G.slice(0, 8), "Add patch", "2026-12-06", "Synthetic", null, null, 20]);
    const out = await ledger();
    assert.equal(out.sellable.Olive, 6, "issued caps are not sellable while with the karigar");
    await rpc("commit_job_receive", [G, OWNER, olive, GODOWN, GODOWN, E, 2, job.jobId, "2026-12-06", 0, "passed", 20, 20, "Synthetic"]);
    return job;
  });

  // A customer order reserves one exact Olive piece, then the order line is cancelled and the piece released.
  const CUSTOMER = id();
  await q("insert into customers(id,business_group_id,name,phone) values($1,$2,'Synthetic customer','')", [CUSTOMER, G]);
  let order: Row = {};
  const fulfil = async (request: Row) => {
    const state = await rpc("sales_v2_order_fulfilment", [B, G, E, OWNER, order.id]);
    order = state.order;
    return rpc("sales_v2_fulfilment_command", [B, G, E, OWNER, order.id, id(), { orderRevision: order.revision, revision: state.revision, ...request }]);
  };
  await step("reserve one Olive for a customer order: it stays on hand but is no longer sellable", { Olive: 7, Rust: 4 }, async () => {
    const lineId = id();
    order = (await rpc("sales_order_command", [B, G, OWNER, E, id(), "save", { id: id(), entity: E, revision: 0, customer: { id: CUSTOMER }, neededBy: "",
      lines: [{ id: lineId, kind: "ready", productId: olive, name: "Trail Cap Olive", code: "TRAIL-CAP-OLIVE", colour: "Olive", quantity: 1, unit: "pcs", estimatedRate: 499, fulfilment: "Ready", instructions: "" }] }])).order;
    const piece = await one("select id, barcode, quantity, coalesce((metadata->>'pieceRevision')::int,0) revision from inventory_units where product_id=$1 and location_id=$2 and status='in_stock' and quantity=1 and coalesce(metadata->>'condition','')='' order by created_at limit 1", [olive, SHOP]);
    await fulfil({ action: "reserve", pieces: [{ lineId, stockId: piece.id, quantity: 1, barcode: piece.barcode, revision: piece.revision }] });
    const held = await one("select status, product_id from inventory_units where id=$1", [piece.id]);
    assert.deepEqual([held.status, names[held.product_id]], ["reserved", "Olive"], "the reservation holds the colourway piece itself");
    return { reservedPiece: piece.barcode };
  });
  await step("cancel the order's reservation: the same piece is sellable again", { Olive: 8, Rust: 4 }, async () => {
    await fulfil({ action: "release" });
  });

  await step("two counters sell the last Rust at the same moment: exactly one succeeds", { Olive: 8, Rust: 0 }, async () => {
    await rpc("commit_sale", [G, OWNER, E, "Walk-in", "SYN-S-4", "2026-12-07", 1497, true, JSON.stringify([{ product_id: rust, location_id: SHOP, quantity: 3, rate: 499, line_total: 1497 }])]);
    const tries = await Promise.allSettled(["SYN-S-5", "SYN-S-6"].map(n => rpc("commit_sale", [G, OWNER, E, "Walk-in", n, "2026-12-07", 499, true,
      JSON.stringify([{ product_id: rust, location_id: SHOP, quantity: 1, rate: 499, line_total: 499 }])])));
    const won = tries.filter(t => t.status === "fulfilled").length;
    assert.equal(won, 1, "one sale of the last unit, one refusal: " + JSON.stringify(tries.map(t => t.status === "rejected" ? String(t.reason.message) : "ok")));
    return { refused: tries.filter(t => t.status === "rejected").map(t => String((t as PromiseRejectedResult).reason.message)) };
  });

  await step("size combinations: Olive M and Olive L receive separately; an Olive with no size stays on the design for review", { "Ridge Olive M": 2, "Ridge Olive L": 3 }, async () => {
    await rpc("commit_purchase_inward", [G, OWNER, E, SUPPLIER, "SYN-0002", "2026-12-08", 1200, 60, 1260, true,
      JSON.stringify([line(ridge, 6, 6, [{ colour: "Olive", size: "M", quantity: 2 }, { colour: "olive ", size: "l", quantity: 3 }, { colour: "Olive", quantity: 1 }])])]);
    // "Olive" with no size matches two colourways, so the piece is not guessed onto either.
    const review = await q("select quantity, metadata->>'colourwayReview' reason from inventory_units where product_id=$1 and status='in_stock'", [ridge]);
    assert.deepEqual(review.map(r => [Number(r.quantity), r.reason]), [[1, "ambiguous_or_unmatched"]]);
    // The owner reviews it and removes it from stock, with its movement.
    await q("update inventory_units set status='archived', quantity=0 where product_id=$1 and status='in_stock'", [ridge]);
    await q("insert into inventory_movements(business_group_id,product_id,from_entity_id,from_location_id,movement_type,quantity,reason) values($1,$2,$3,$4,'write_off',1,'Synthetic: reviewed and removed')", [G, ridge, E, SHOP]);
    return { heldOnDesignForReview: review };
  });

  await step("archived and renamed colourways: a receipt naming an archived colour stays for review; a rename keeps existing stock", { Olive: 8, Rust: 0 }, async () => {
    await q("update products set metadata = metadata || '{\"colour\":\"Olive Green\"}', title='Trail Cap Olive Green' where id=$1", [olive]);
    const stock = await ledger();
    assert.equal(stock.sellable.Olive, 8, "renaming a colourway does not move or hide its stock (it is keyed by the colourway id)");
    await q("update products set metadata = metadata || '{\"colour\":\"Olive\"}', title='Trail Cap Olive' where id=$1", [olive]);
    const r = await rpc("commit_purchase_inward", [G, OWNER, E, SUPPLIER, "SYN-0003", "2026-12-09", 200, 10, 210, true, JSON.stringify([line(trail, 1, 1, [{ colour: "Sand", quantity: 1 }])])]);
    const sand = await q("select product_id, metadata->>'colourwayReview' reason from inventory_units where metadata->>'purchaseId'=$1", [r.purchaseId]);
    assert.deepEqual(sand.map(u => [names[u.product_id], u.reason]), [["Trail Cap", "ambiguous_or_unmatched"]]);
    await q("update inventory_units set status='archived', quantity=0 where metadata->>'purchaseId'=$1", [r.purchaseId]);
    await q("insert into inventory_movements(business_group_id,product_id,from_entity_id,from_location_id,movement_type,quantity,reason) values($1,$2,$3,$4,'write_off',1,'Synthetic: reviewed and removed')", [G, trail, E, SHOP]);
    return { archivedColourReceipt: sand };
  });

  await step("a barcoded piece sold before the fix and returned after it lands on its colourway with its movement", { Olive: 9, Rust: 0 }, async () => {
    // Recreate a pre-fix sold UF- piece on the design, as the old receipt recorded it.
    const piece = id();
    await q("insert into inventory_units(id,product_id,location_id,company_entity_id,barcode,quantity,status,metadata) values($1,$2,$3,$4,$5,0,'sold',$6)",
      [piece, trail, SHOP, E, "UF-" + piece, { physicalIdentityVersion: 1, pieceColour: "Olive", pieceRevision: 1 }]);
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query("update inventory_units set status='in_stock', quantity=1 where id=$1", [piece]);
      await client.query("insert into inventory_movements(business_group_id,product_id,to_entity_id,to_location_id,movement_type,quantity,reason,related_entity_type) values($1,$2,$3,$4,'return',1,'Synthetic legacy return','sales_return')", [G, trail, E, SHOP]);
      await client.query("commit");
    } catch (e) { await client.query("rollback"); throw e; } finally { client.release(); }
    const u = await one("select product_id, barcode from inventory_units where id=$1", [piece]);
    assert.deepEqual([names[u.product_id], u.barcode], ["Olive", "UF-" + piece]);
  });

  await pool.end();
}

main().then(() => {
  if (out) writeFileSync(out, JSON.stringify({ ranAt: new Date().toISOString(), results }, null, 2) + "\n");
  console.log(`${results.filter(r => r.ok).length}/${results.length} reconciliation steps passed`);
}).catch(error => {
  if (out) writeFileSync(out, JSON.stringify({ ranAt: new Date().toISOString(), results, error: String(error.message) }, null, 2) + "\n");
  console.error(error.message);
  process.exitCode = 1;
});

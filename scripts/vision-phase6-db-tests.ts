import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { STUB_GRANTS, STUB_SCHEMA, id, migrationSql, seedReference } from "./vision-motif-identity-fixture.mjs";
import { productLinks, summarizeCommerce, type ProductLinks } from "../lib/vision/motif-commerce";
import type { IdentityCatalogue } from "../lib/vision/motif-identities";

// Synthetic fixture on a disposable PGlite database. Phase 4/6 migrations plus the real intelligence_report_source from migration 035.
const db = new PGlite({ extensions: { pgcrypto } });
const business = id(1);
const group = id(3);
const otherGroup = id(4);
const manager = id(10);
const purchaser = id(11);
const entity = id(20);
const otherEntity = id(21);
const P1 = id(301), P2 = id(302), P3 = id(303), FOREIGN = id(309);
const refs = { A1: id(70), A2: id(71), B1: id(72), E1: id(73), F1: id(74), D1: id(75), K1: id(76), K2: id(77) };
let keyCounter = 0;

const q = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows as Record<string, any>[];
async function decide(action: string, input: Record<string, unknown>, role = "manager", actor = manager) {
  return (await q("select public.decide_motif_identity($1,$2,$3,$4,$5,$6,$7::jsonb) as row", [business, actor, role, entity, `p6-identity-${++keyCounter}`, action, JSON.stringify(input)]))[0].row;
}
async function link(input: Record<string, unknown>, { role = "manager", actor = manager, key = `p6-link-${++keyCounter}`, ent = entity, grp = group } = {}) {
  return (await q("select public.decide_product_motif_link($1,$2,$3,$4,$5,$6,$7::jsonb) as row", [business, grp, actor, role, ent, key, JSON.stringify(input)]))[0].row;
}
async function current(identityId: string, referenceId: string) {
  return (await q("select * from vision_motif_identity_associations where identity_id=$1 and reference_id=$2 and superseded_at is null", [identityId, referenceId]))[0];
}
async function revision(identityId: string) {
  return (await q("select revision from vision_motif_identities where id=$1", [identityId]))[0].revision as number;
}
async function confirmedFrom(referenceId: string, name: string) {
  const made = (await decide("propose", { referenceId, name })).identity.id as string;
  await decide("confirm", { identityId: made, expectedRevision: 1 });
  await decide("associate", { identityId: made, referenceId, state: "accepted", expectedAssociationId: (await current(made, referenceId)).id });
  return made;
}
async function views(identityId: string, from = "2026-01-01", to = "2026-03-31") {
  const catalogue = (await q("select public.read_motif_identities($1,$2,'manager',$3) as c", [business, manager, entity]))[0].c as IdentityCatalogue;
  const links = (await q("select public.read_product_motif_links($1,$2,$3,'manager',$4) as l", [business, group, manager, entity]))[0].l as ProductLinks;
  const joined = productLinks(catalogue, links, identityId, entity);
  const effective = joined.rows.filter(row => row.status === "effective").map(row => row.productId);
  const sales = (await q("select public.intelligence_report_source($1,$2,$3,'sales',$4,$5) as s", [business, group, entity, from, to]))[0].s;
  const stock = (await q("select public.intelligence_report_source($1,$2,$3,'stock',$4,$5) as s", [business, group, entity, from, to]))[0].s;
  return { joined, links, commerce: summarizeCommerce(effective, sales, stock.rows) };
}
const COMMERCIAL = ["products", "sale_entries", "sales_visits", "sales_visit_lines", "inventory_units", "sales_orders", "sales_returns", "sales_receipts"];
async function commercialSnapshot() {
  const out: Record<string, unknown> = {};
  for (const table of COMMERCIAL) out[table] = (await q(`select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) as rows from ${table} t`))[0].rows;
  return JSON.stringify(out);
}

async function main() {
  await db.waitReady;
  const source035 = await readFile(new URL("../supabase/migrations/035_intelligence_ask_reports.sql", import.meta.url), "utf8");
  const reportSource = source035.slice(source035.indexOf("create or replace function intelligence_report_source"), source035.indexOf("end $$;", source035.indexOf("create or replace function intelligence_report_source")) + "end $$;".length);
  assert.ok(reportSource.includes("status in ('confirmed','returned')"));
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    ${STUB_SCHEMA.replace(/create table public\.products\([^;]*\);/, "create table public.products(id uuid primary key,business_group_id uuid,title text,internal_code text,barcode text,category text,current_entity_id uuid,metadata jsonb default '{}'::jsonb);")}
    create table public.company_entities(id uuid primary key,business_group_id uuid,name text);
    create table public.sale_entries(id uuid primary key,business_group_id uuid,company_entity_id uuid,status text,sale_date date,total numeric,invoice_number text,sales_visit_id uuid,customer_name text);
    create table public.sales_visits(id uuid primary key,business_id uuid,company_entity_id uuid,status text,location_id uuid);
    create table public.sales_visit_lines(id uuid primary key,visit_id uuid,product_id uuid,snapshot jsonb,quantity numeric,total numeric,handed numeric default 0,returned numeric default 0);
    create table public.inventory_units(id uuid primary key,product_id uuid,company_entity_id uuid,location_id uuid,status text,quantity numeric,metadata jsonb default '{}'::jsonb);
    create table public.sales_orders(id uuid primary key,business_id uuid,company_entity_id uuid,status text,document jsonb);
    create table public.sales_returns(id uuid primary key,sale_id uuid,product_id uuid,quantity numeric,status text);
    create table public.sales_receipts(id uuid primary key,visit_id uuid,amount numeric,mode text,status text);
    ${reportSource}
    insert into company_entities values ('${entity}','${group}','Shop'),('${otherEntity}','${group}','Second shop');
    insert into products values ('${P1}','${group}','Synthetic saree one','SYN-1',null,'Saree','${entity}','{}'),('${P2}','${group}','Synthetic saree two','SYN-2',null,'Saree','${entity}','{}'),
     ('${P3}','${group}','Synthetic saree three','SYN-3',null,'Saree','${entity}','{}'),('${FOREIGN}','${otherGroup}','Other business saree','OTH-1',null,'Saree','${entity}','{}');`);
  for (const sql of await migrationSql()) await db.exec(sql);
  await db.exec(await readFile(new URL("../supabase/migrations/111_vision_product_motif_links.sql", import.meta.url), "utf8"));
  const targets: Record<string, string> = { A1: P1, A2: P1, B1: P2, E1: P3, F1: P1, D1: FOREIGN, K1: P1, K2: P1 };
  let base = 2000;
  for (const [name, ref] of Object.entries(refs)) { await seedReference((sql: string, params: unknown[]) => db.query(sql, params), { ref, base, business, entity, owner: purchaser, targetId: targets[name] }); base += 10; }
  // Commercial fixture: one confirmed (unpaid) invoice with two motif products, a returned invoice, a cancelled one, a legacy imported one,
  // another branch's invoice, an open sales order, moved and reserved stock, and a unit held by another branch. Coverage gaps: a visit with
  // no lines, a line without a product, and line totals that do not reconcile. P1 is sold and stocked in pieces, P2 in metres, and one
  // P1 stock unit has no recorded unit.
  await db.exec(`
    insert into sales_visits values ('${id(401)}','${business}','${entity}','confirmed',null),('${id(402)}','${business}','${entity}','confirmed',null),('${id(403)}','${business}','${entity}','cancelled',null),('${id(405)}','${business}','${otherEntity}','confirmed',null),
     ('${id(406)}','${business}','${entity}','confirmed',null),('${id(407)}','${business}','${entity}','confirmed',null),('${id(408)}','${business}','${entity}','confirmed',null),('${id(409)}','${business}','${entity}','confirmed',null);
    insert into sale_entries values ('${id(501)}','${group}','${entity}','confirmed','2026-01-05',8000,'SI-1','${id(401)}','A'),('${id(502)}','${group}','${entity}','returned','2026-01-06',2500,'SI-2','${id(402)}','B'),
     ('${id(503)}','${group}','${entity}','cancelled','2026-01-07',9000,'SI-3','${id(403)}','C'),('${id(504)}','${group}','${entity}','confirmed','2026-01-08',1200,'TALLY-9',null,'D'),
     ('${id(505)}','${group}','${otherEntity}','confirmed','2026-01-09',4000,'SI-5','${id(405)}','E'),('${id(506)}','${group}','${entity}','confirmed','2025-11-01',4000,'SI-OLD','${id(401)}','F'),
     ('${id(507)}','${group}','${entity}','confirmed','2026-01-10',700,'SI-7','${id(406)}','G'),('${id(508)}','${group}','${entity}','confirmed','2026-01-11',1000,'SI-8','${id(407)}','H'),
     ('${id(509)}','${group}','${entity}','confirmed','2026-01-12',2000,'SI-9','${id(408)}','I'),
     ('${id(510)}','${group}','${entity}','confirmed','2026-01-13',1000,'SI-10','${id(409)}','J');
    insert into sales_visit_lines values ('${id(601)}','${id(401)}','${P1}','{"unit":"pcs"}',2,5000,2,0),('${id(602)}','${id(401)}','${P2}','{"unit":"m"}',1,3000,1,0),('${id(603)}','${id(402)}','${P1}','{"unit":"pcs"}',1,2500,1,1),
     ('${id(604)}','${id(403)}','${P2}','{"unit":"m"}',5,9000,0,0),('${id(605)}','${id(405)}','${P1}','{"unit":"pcs"}',4,4000,4,0),
     ('${id(611)}','${id(407)}','${P1}','{"unit":"pcs"}',1,500,1,0),('${id(612)}','${id(407)}',null,'{"unit":"pcs"}',1,500,1,0),('${id(613)}','${id(408)}','${P1}','{"unit":"pcs"}',9,1500,9,0),
     ('${id(614)}','${id(409)}','${P1}','{}',2,600,2,0),('${id(615)}','${id(409)}','${P2}','{"category":"Fabric"}',4.5,400,4.5,0);
    insert into sales_returns values ('${id(701)}','${id(502)}','${P1}',1,'posted');
    insert into sales_orders values ('${id(801)}','${business}','${entity}','open','{"lines":[{"productId":"${P1}","quantity":10}]}');
    insert into inventory_units values ('${id(901)}','${P1}','${entity}','${id(950)}','in_stock',3,'{}'),('${id(902)}','${P1}','${entity}','${id(951)}','in_stock',1,'{"reservation":{"order":"x"}}'),
     ('${id(903)}','${P2}','${entity}','${id(950)}','sold',1,'{}'),('${id(904)}','${P2}','${otherEntity}','${id(952)}','in_stock',2,'{}'),('${id(905)}','${P1}','${entity}','${id(950)}','in_stock',1,'{"condition":"damaged"}'),
     ('${id(906)}','${P2}','${entity}','${id(950)}','in_stock',7.5,'{"unit":"m"}'),('${id(907)}','${P1}','${entity}','${id(950)}','in_stock',2,'{}'),('${id(908)}','${P2}','${entity}','${id(950)}','in_stock',10,'{"reservation":{"order":"y"}}');
    update inventory_units set metadata=metadata||'{"unit":"pcs"}' where id in ('${id(901)}','${id(902)}','${id(905)}');
    update inventory_units set metadata=metadata||'{"unit":"m"}' where id in ('${id(903)}','${id(904)}');`);
  await db.exec(`${STUB_GRANTS} grant all on public.company_entities, public.sale_entries, public.sales_visits, public.sales_visit_lines, public.inventory_units, public.sales_orders, public.sales_returns, public.sales_receipts to service_role; set role service_role;`);
  const before = await commercialSnapshot();

  // 1. Human-confirmed identity with two crops of P1 and one of P2.
  const Y = await confirmedFrom(refs.A1, "Synthetic peacock");
  await decide("associate", { identityId: Y, referenceId: refs.A2, state: "accepted" });
  await decide("associate", { identityId: Y, referenceId: refs.B1, state: "accepted" });
  await decide("associate", { identityId: Y, referenceId: refs.D1, state: "accepted" });
  const a1 = (await current(Y, refs.A1)).id;
  let view = await views(Y);
  assert.deepEqual(view.joined.rows.map(row => [row.productId, row.status, row.evidence.length]).sort(), [[P1, "unconfirmed", 2], [P2, "unconfirmed", 1]].sort());
  assert.equal(view.joined.unlinked.length, 1, "a crop captured for another business's product does not bind");
  assert.equal(view.links.products.some(product => product.id === FOREIGN), false);
  assert.equal(view.commerce.totals.productCount, 0, "no approval yet, so nothing joins commercial records");
  console.log("PASS photographed products are bound only through their capture target and stay unconfirmed until a person decides");

  // 2. Product-level decisions: propose, approve, idempotent replay, authority and wrong-product refusals.
  const proposed = await link({ state: "proposed", productId: P1, identityId: Y, associationId: a1 }, { role: "purchase", actor: purchaser, key: "p6-propose-p1" });
  assert.equal(proposed.state, "proposed");
  assert.equal(proposed.operational_write, false);
  assert.equal(proposed.product_version_id, null);
  assert.equal((await link({ state: "proposed", productId: P1, identityId: Y, associationId: a1 }, { role: "purchase", actor: purchaser, key: "p6-propose-p1" })).replayed, true);
  await assert.rejects(link({ state: "approved", productId: P1, identityId: Y, associationId: a1, expectedDecisionId: proposed.id }, { role: "purchase", actor: purchaser }), /link_denied/);
  await assert.rejects(link({ state: "approved", productId: P2, identityId: Y, associationId: a1 }), /link_unbound/);
  await assert.rejects(link({ state: "approved", productId: FOREIGN, identityId: Y, associationId: (await current(Y, refs.D1)).id }), /link_unbound/);
  await assert.rejects(link({ state: "approved", productId: P1, identityId: Y, associationId: a1 }), /link_conflict/, "stale expected decision is refused");
  await assert.rejects(link({ state: "rejected", productId: P1, identityId: Y, associationId: a1, expectedDecisionId: proposed.id }), /rationale_required/);
  await assert.rejects(link({ state: "approved", productId: P1, identityId: Y, associationId: a1, expectedDecisionId: proposed.id }, { ent: otherEntity }), /link_evidence/);
  await assert.rejects(link({ state: "approved", productId: P1, identityId: Y, associationId: a1, expectedDecisionId: proposed.id }, { grp: otherGroup }), /link_unbound/);
  const approved = await link({ state: "approved", productId: P1, identityId: Y, associationId: a1, expectedDecisionId: proposed.id });
  await link({ state: "approved", productId: P2, identityId: Y, associationId: (await current(Y, refs.B1)).id });
  console.log("PASS product links need human approval with authority, are idempotent, and refuse wrong products, branches and businesses");

  // 3. Commercial join with duplicate prevention, returns, cancellations, legacy coverage, orders and stock rules.
  view = await views(Y);
  assert.deepEqual(view.joined.rows.filter(row => row.status === "effective").map(row => row.productId).sort(), [P1, P2].sort());
  const totals = view.commerce.totals;
  assert.equal(totals.invoices, 3, "SI-1 carries two motif products and is one invoice; SI-10 counts though its lines have no unit");
  assert.equal(totals.grossLineValue, 11500);
  assert.deepEqual(totals.quantities, [
    { unit: "m", sold: 1, returned: 0, net: 1, available: 7.5, held: 0 },
    // Cancelled SI-3, other-branch SI-5, out-of-period SI-OLD, the open sales order and the unreconciled SI-8/SI-9 lines are excluded.
    { unit: "pcs", sold: 3, returned: 1, net: 2, available: 3, held: 2 },
  ], "pieces and metres stay separate; reserved and damaged pieces are held; nothing without a unit enters these rows");
  assert.equal(totals.recordedUnits, 2);
  assert.deepEqual([totals.unitNotRecorded.saleLines, totals.unitNotRecorded.stockUnits], [2, 2]);
  assert.deepEqual(totals.unitNotRecorded.records.map(item => [item.source, item.id, item.productId, item.quantity]).sort(), [
    ["sale_line", id(614), P1, 2], ["sale_line", id(615), P2, 4.5], ["stock_unit", id(907), P1, 2], ["stock_unit", id(908), P2, 10],
  ].sort(), "unknown-unit sales and stock of both products are listed one by one, not summed (6.5) or compared");
  assert.equal((totals.unitNotRecorded.records.find(item => item.id === id(614)) as { invoiceNumber?: string }).invoiceNumber, "SI-10", "provenance keeps the invoice");
  assert.deepEqual(view.commerce.coverage, { status: "incomplete", reasons: { legacyWithoutVisit: 1, noProductLines: 1, lineWithoutProduct: 1, linesDoNotReconcile: 1 }, unattributedInvoices: 4, reconciledInvoices: 3 },
    "imported, lineless, unnamed-line and unreconciled invoices are missing coverage, not zero sales");
  assert.equal(view.commerce.products[P1].invoices, 3);
  assert.equal(view.commerce.products[P1].quantities.find(row => row.unit === "pcs")!.sold, 3, "two crops of P1 do not double its sales");
  console.log("PASS recorded sales, returns, legacy coverage and stock are counted once per invoice, line and unit");

  // 4. Location moves and branch transfer: same unit counted once; a product held by another branch is flagged, not re-counted.
  await db.query("reset role");
  await db.query(`update inventory_units set location_id='${id(951)}' where id='${id(901)}'`);
  await db.query(`update products set current_entity_id='${otherEntity}' where id='${P2}'`);
  await db.query("set role service_role");
  view = await views(Y);
  assert.equal(view.commerce.totals.quantities.find(row => row.unit === "pcs")!.available, 3);
  assert.equal(view.joined.rows.find(row => row.productId === P2)!.movedFromBranch, true);
  assert.equal(view.commerce.products[P2].quantities.find(row => row.unit === "m")!.available, 7.5, "the 2 m held by the other branch are not counted here");
  await db.query("reset role");
  await db.query(`update inventory_units set location_id='${id(950)}' where id='${id(901)}'`);
  await db.query(`update products set current_entity_id='${entity}' where id='${P2}'`);
  await db.query("set role service_role");
  console.log("PASS a stock move between locations counts once and a product moved to another branch only shows this branch's records");

  // 5. Multiple motifs on one product: a second identity on P1 has its own decision and the same unduplicated figures.
  const W = await confirmedFrom(refs.F1, "Synthetic lotus");
  await link({ state: "approved", productId: P1, identityId: W, associationId: (await current(W, refs.F1)).id });
  const lotus = await views(W);
  assert.deepEqual(lotus.joined.rows.map(row => row.productId), [P1]);
  assert.deepEqual(lotus.commerce.totals.quantities.map(row => [row.unit, row.sold]), [["pcs", 3]]);
  assert.deepEqual((await views(Y)).commerce.totals.quantities.map(row => [row.unit, row.sold]), [["m", 1], ["pcs", 3]]);
  console.log("PASS two motifs on one product keep separate decisions and identical, uninflated product figures");

  // 6. Merge and its reversal move product links with the identity; split and revocation make a pinned decision stale.
  const Z = await confirmedFrom(refs.E1, "Synthetic peacock, alt");
  await link({ state: "approved", productId: P3, identityId: Z, associationId: (await current(Z, refs.E1)).id });
  await decide("merge", { identityId: Z, targetIdentityId: Y, expectedRevision: await revision(Z), targetExpectedRevision: await revision(Y), rationale: "Same drawing" });
  view = await views(Z);
  assert.equal(view.joined.canonicalId, Y, "a merged UUID resolves to the survivor");
  assert.ok(view.joined.rows.some(row => row.productId === P3 && row.status === "effective"));
  await decide("unmerge", { identityId: Z, expectedRevision: await revision(Z), rationale: "Different after all" });
  assert.equal((await views(Y)).joined.rows.some(row => row.productId === P3), false);
  assert.ok((await views(Z)).joined.rows.some(row => row.productId === P3 && row.status === "effective"));

  const split = await decide("split", { identityId: Y, expectedRevision: await revision(Y), associationIds: [(await current(Y, refs.A2)).id], name: "Synthetic peacock, crop two", rationale: "Different crop" });
  assert.equal((await views(Y)).joined.rows.find(row => row.productId === P1)!.status, "effective", "the approval cites A1, which did not move");
  await decide("unsplit", { identityId: Y, splitEventId: split.eventId, expectedRevision: await revision(Y), rationale: "Undo" });
  await decide("split", { identityId: Y, expectedRevision: await revision(Y), associationIds: [(await current(Y, refs.A1)).id, (await current(Y, refs.A2)).id], name: "Synthetic peacock, P1 only", rationale: "P1 crops differ" });
  view = await views(Y);
  assert.equal(view.joined.rows.find(row => row.productId === P1)!.status, "stale");
  assert.equal(view.commerce.products[P1], undefined);
  await db.query("select public.revoke_motif_reference($1,$2,'manager',$3)", [business, manager, refs.B1]);
  view = await views(Y);
  assert.equal(view.joined.rows.find(row => row.productId === P2)!.status, "stale");
  assert.equal(view.commerce.totals.productCount, 0);
  await assert.rejects(link({ state: "approved", productId: P1, identityId: Y, associationId: approved.evidence_association_id, expectedDecisionId: approved.id }), /link_evidence/);
  // Rejected evidence never supports a product link.
  await decide("associate", { identityId: W, referenceId: refs.A2, state: "rejected", rationale: "Not the lotus" });
  await assert.rejects(link({ state: "proposed", productId: P1, identityId: W, associationId: (await current(W, refs.A2)).id }), /link_evidence|link_identity/);
  console.log("PASS merge and unmerge carry links with the identity; split and revoked evidence make pinned approvals stale");

  // 7. Two separately confirmed identities with disagreeing decisions on P1 are merged: the product needs review, stays out of figures,
  // and only a governor with a reason resolves it through the same ledger.
  const K = await confirmedFrom(refs.K1, "Synthetic paisley");
  const L = await confirmedFrom(refs.K2, "Synthetic paisley, second shop");
  const kApproved = await link({ state: "approved", productId: P1, identityId: K, associationId: (await current(K, refs.K1)).id });
  const lRejected = await link({ state: "rejected", productId: P1, identityId: L, associationId: (await current(L, refs.K2)).id, rationale: "Different border" }, { role: "purchase", actor: purchaser });
  assert.equal((await views(K)).joined.rows.find(row => row.productId === P1)!.status, "effective", "before the merge each identity has its own answer");
  await decide("merge", { identityId: L, targetIdentityId: K, expectedRevision: await revision(L), targetExpectedRevision: await revision(K), rationale: "Same paisley" });
  view = await views(K);
  const conflicted = view.joined.rows.find(row => row.productId === P1)!;
  assert.equal(conflicted.status, "needs_review");
  assert.deepEqual(conflicted.conflicts.map(item => item.id).sort(), [kApproved.id, lRejected.id].sort());
  assert.deepEqual([view.commerce.totals.productCount, view.commerce.products[P1]], [0, undefined], "an unresolved conflict contributes nothing");
  const resolveInput = { state: "approved", productId: P1, identityId: K, associationId: (await current(K, refs.K1)).id, expectedDecisionId: conflicted.decision!.id };
  await assert.rejects(link({ ...resolveInput, state: "proposed", rationale: "Looks same" }, { role: "purchase", actor: purchaser }), /link_denied/, "purchase staff cannot settle a disagreement");
  await assert.rejects(link(resolveInput), /rationale_required/);
  const settled = await link({ ...resolveInput, rationale: "Checked both shops: same paisley" });
  assert.deepEqual([...settled.previous_ids].sort(), [kApproved.id, lRejected.id].sort());
  const originals = await q("select id, state, superseded_by from vision_product_motif_decisions where id = any($1::uuid[]) order by state", [[kApproved.id, lRejected.id]]);
  assert.deepEqual(originals.map(row => [row.state, row.superseded_by]), [["approved", settled.id], ["rejected", settled.id]], "both originals stay in history");
  view = await views(K);
  assert.equal(view.joined.rows.find(row => row.productId === P1)!.status, "effective");
  assert.deepEqual(view.commerce.totals.quantities.map(row => [row.unit, row.sold]), [["pcs", 3]], "resolved once, counted once");
  await assert.rejects(link({ ...resolveInput, expectedDecisionId: kApproved.id, rationale: "again" }), /link_conflict/, "a reviewer acting on the old conflict is refused");
  console.log("PASS conflicting decisions from merged identities need review, stay out of figures, and are settled by one authorized decision");

  // 8. History, isolation, permissions and zero operational mutation.
  const history = await q("select state, superseded_at is not null as closed from vision_product_motif_decisions where product_id=$1 and identity_id=$2 order by decided_at", [P1, Y]);
  assert.deepEqual(history.map(row => [row.state, row.closed]), [["proposed", true], ["approved", false]]);
  await db.query("reset role");
  await assert.rejects(db.query("update vision_product_motif_decisions set state='approved' where superseded_at is not null"), /history_immutable/);
  await assert.rejects(db.query("update vision_product_motif_decisions set operational_write=true"), /history_immutable|check constraint/);
  const grants = await q("select has_function_privilege('authenticated', 'public.read_product_motif_links(uuid,uuid,uuid,text,uuid)', 'execute') as a, has_function_privilege('anon', 'public.decide_product_motif_link(uuid,uuid,uuid,text,uuid,text,jsonb)', 'execute') as b, has_table_privilege('authenticated','public.vision_product_motif_decisions','select') as c");
  assert.deepEqual(grants[0], { a: false, b: false, c: false });
  await db.query("set role service_role");
  await assert.rejects(q("select public.read_product_motif_links($1,$2,$3,'viewer',$4)", [business, group, manager, entity]), /link_denied/);
  const otherBranch = (await q("select public.read_product_motif_links($1,$2,$3,'manager',$4) as l", [business, group, manager, otherEntity]))[0].l;
  assert.deepEqual([otherBranch.decisions.length, otherBranch.evidence.length, otherBranch.products.length], [0, 0, 0]);
  const otherBusiness = (await q("select public.read_product_motif_links($1,$2,$3,'manager',$4) as l", [id(2), group, manager, entity]))[0].l;
  assert.deepEqual([otherBusiness.decisions.length, otherBusiness.evidence.length], [0, 0]);
  assert.equal(await commercialSnapshot(), before, "no product, invoice, line, stock, order, return or receipt row changed");
  const sql = (await readFile(new URL("../supabase/migrations/111_vision_product_motif_links.sql", import.meta.url), "utf8")).replace(/^\s*--.*$/gm, "");
  assert.equal(/\b(insert into|update|delete from)\s+(public\.)?(products|sale_entries|sales_\w+|inventory_\w+|purchase_\w+|tally\w*)\b/i.test(sql), false);
  console.log("PASS decisions are append-only, branch and business scoped, permissioned, and nothing operational changed");
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});

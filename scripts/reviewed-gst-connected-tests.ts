import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { PGlite } from "@electric-sql/pglite";
import { addRetailSalesFixture, id, retailPurchaseFixture } from "./retail-test-fixture";
import { closeSalesDB, salesLocalDB } from "../lib/server/sales-database";
import { salesCommand } from "../lib/server/sales-workspace";
import { salesCatalogueLookup } from "../lib/server/sales-catalogue";
import type { OperationalActor } from "../lib/server/operational/authz";
import type { SalesVisit } from "../lib/threadflo/sales-visit";
import type { TaxProfile } from "../lib/tax/classification";

async function main() {
  const db = salesLocalDB();
  assert(db, "Set THREADFLO_SALES_TEST_DATABASE_URL to a new isolated database");
  // Setup is intentionally creation-only. Existing schemas are never overwritten.
  const sql = { exec: (statement: string) => db.query(statement) } as unknown as PGlite;
  await retailPurchaseFixture(sql);
  await addRetailSalesFixture(sql);
  await db.query(`
    alter table company_entities add column gstin text, add column legal_name text, add column address text;
    alter table inventory_locations add column name text;
    alter table customers add column metadata jsonb not null default '{}';
    alter table products add column price numeric, add column color text;
    create table media_assets(id uuid primary key, product_id uuid, business_group_id uuid);
    update company_entities set gstin='27AAACF1234A1Z3',address='1 Fixture Road';
  `);
  await db.query(await readFile("supabase/migrations/087_reviewed_gst.sql", "utf8"));
  const actor: OperationalActor = { businessId: id(1), businessGroupId: id(2), userId: id(9), role: "owner", isDemo: true };
  const product = id(6), entity = id(3), location = id(5), customer = id(90);
  await db.query("insert into inventory_units(product_id,company_entity_id,location_id,quantity,status,selling_price) values($1,$2,$3,8,'in_stock',4500)", [product, entity, location]);
  await db.query("insert into customers(id,business_group_id,name,phone,metadata) values($1,$2,'Fixture buyer','9999999000',$3)", [customer, id(2), { gstin: "27AAACB9876C1Z3" }]);
  const profile: TaxProfile = { id: randomUUID(), effectiveFrom: "2025-09-22", status: "approved", hsn: "620442", description: "Woven cotton dress",
    category: "dress", form: "finished garment", construction: "woven", fibre: "cotton", rule: "apparel", treatment: "standard", source: "manual",
    reference: "09/2025-Central Tax (Rate)", evidence: "Isolated test classification.", reviewedBy: actor.userId, reviewedAt: "2026-09-01T00:00:00Z" };
  const make = (b2b = false) => {
    const visitId = randomUUID();
    return {
      id: visitId, revision: 0, status: "active", createdAt: "2026-10-01T10:00:00Z", updatedAt: "2026-10-01T10:00:00Z", operator: "Test",
      context: { buyingFor: "", occasion: "", age: "", budget: "" }, reactions: {}, requests: [],
      filters: { query: "", category: "", occasion: "", liked: false, maxPrice: "" }, view: "bill", scroll: 0,
      payments: [{ id: randomUUID(), mode: "Cash", amount: 4500 }], noPurchaseReason: "",
      document: { id: visitId, form: "si", h: { company_entity_id: entity, godown: location, date: "2026-10-01", tax_inclusive: true,
        supply_mode: "pickup", irp_status: "registered", ...(b2b ? { party: customer, mobile: "9999999000", recipient_state: "27", recipient_address: "2 Fixture Road" } : {}) },
        lines: [{ id: randomUUID(), pid: product, code: "TEST-CODE", name: "Supplier name says unstitched", rate: 4500, qty: 1, unit: "pcs", gst: 5, hsn: "5208", handover: "Take now" }], conf: {}, history: [] },
    } as SalesVisit;
  };
  const confirm = (visit: SalesVisit, eventId = randomUUID()) => salesCommand(actor, { id: visit.id, revision: visit.revision, eventId, action: "confirm", document: visit });
  const count = async (table: "sale_entries" | "inventory_movements") => Number((await db.query(`select count(*) n from ${table}`)).rows[0].n);
  const registration = { gstin: "27AAACF1234A1Z3", kind: "regular", reviewedOn: "2026-09-01", turnoverByYear: {} };
  await assert.rejects(confirm(make()), /regular GST registration/);
  for (const invalid of [
    { ...registration, kind: "composition" },
    { ...registration, gstin: "29AAACF1234A1Z3" },
    { ...registration, reviewedOn: "not-a-date" },
    { ...registration, reviewedOn: "2099-01-01" },
  ]) {
    await db.query("update company_entities set gst_registration_review=$1 where id=$2", [invalid,entity]);
    await assert.rejects(confirm(make()), /regular GST registration/);
  }
  await db.query("update company_entities set gst_registration_review=$1 where id=$2", [registration,entity]);
  await assert.rejects(confirm(make()), /review its tax classification/);
  assert.equal(await count("sale_entries"), 0);
  await db.query("select append_item_tax_profile($1,$2,$3,null)", [id(2), product, profile]);
  const catalogue = await salesCatalogueLookup(actor, { entity, location, ids: [product] });
  assert.equal(catalogue.items[0].line.hsn, "620442");
  assert.equal(catalogue.items[0].line.gst, undefined);

  const missingPos = make();
  missingPos.document.h.supply_mode = "delivery";
  await assert.rejects(confirm(missingPos), /delivery address and state/);
  const visit = make(), event = randomUUID();
  const recorded = await confirm(visit, event);
  assert.equal(recorded.status, "confirmed");
  assert.equal(recorded.invoice_number, "TF/2627/0000001");
  const snapshot = recorded.document.document.taxSnapshot;
  assert.deepEqual([snapshot.lines[0].hsn, snapshot.lines[0].rate, snapshot.totals.taxable, snapshot.totals.payable], ["620442", 18, 381356, 450000]);
  assert.equal((await confirm(visit, event)).sale_id, recorded.sale_id);
  assert.equal(await count("inventory_movements"), 1);

  const pending = make(true);
  const held = await confirm(pending);
  assert.equal(held.status, "active");
  assert.equal(held.document.document.h.irp_status, "review");
  assert.equal(held.sale_id, null);
  assert.equal(await count("sale_entries"), 1);
  const history = Object.fromEntries(Array.from({ length: 9 }, (_, index) => [2017 + index, index === 0 ? 5.1 : 1]));
  await db.query("update company_entities set gst_registration_review=$1 where id=$2", [{
    gstin: "27AAACF1234A1Z3", kind: "regular", reviewedOn: "2026-10-01", reportingAatoCrore: 8, turnoverByYear: history,
  }, entity]);
  const eligible = await confirm(make(true));
  assert.equal(eligible.status, "active");
  assert.equal(eligible.document.document.h.irp_status, "pending");
  assert.equal(eligible.document.document.h.irn, undefined);
  assert.equal(await count("sale_entries"), 1);
  assert.equal(await count("inventory_movements"), 1);
  console.log("PASS connected Sales with real PostgreSQL: review gates, live catalogue profile, server tax, invoice serial, retry, IRP pending, and no duplicate stock movement");
}
void main().catch(error => { console.error(error); process.exitCode = 1; }).finally(closeSalesDB);

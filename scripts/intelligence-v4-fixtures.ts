/**
 * Fictional Intelligence v4 fixtures for the isolated loopback database only.
 * Shared by the integration suite and the browser seed.
 */
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { dateAdd } from "../lib/intelligence/reports";
import type { OperationalActor } from "../lib/server/operational/authz";

export type V4Fixture = {
  owner: OperationalActor;
  manager: OperationalActor;
  productionClerk: OperationalActor;
  foreign: OperationalActor;
  entity: string;
  location: string;
  karigar: string;
  id: (n: number) => string;
  today: string;
};
/** Remove only this fixture branch's mutable state so seeding can be repeated. */
async function reset(db: Pool, f: V4Fixture) {
  const { owner, manager, productionClerk, entity } = f;
  const b = owner.businessId;
  await db.query("delete from intelligence_insight_states where insight_id in (select id from intelligence_insights where business_id=$1 and entity_id=$2)", [b, entity]);
  await db.query("delete from intelligence_insights where business_id=$1 and entity_id=$2", [b, entity]);
  await db.query("delete from intelligence_insight_evaluations where business_id=$1 and entity_id=$2", [b, entity]);
  await db.query("delete from intelligence_audit where business_id=$1 and entity_id=$2", [b, entity]);
  await db.query("delete from intelligence_proposals where business_id=$1 and entity_id=$2", [b, entity]);
  await db.query("delete from intelligence_runs where thread_id in (select id from intelligence_threads where business_id=$1 and entity_id=$2)", [b, entity]);
  await db.query("delete from intelligence_threads where business_id=$1 and entity_id=$2", [b, entity]);
  await db.query("delete from intelligence_report_runs where business_id=$1 and entity_id=$2", [b, entity]);
  await db.query("delete from intelligence_reports where business_id=$1 and entity_id=$2", [b, entity]);
  await db.query("delete from production_job_events where production_job_id in (select id from production_jobs where company_entity_id=$1)", [entity]);
  await db.query("delete from production_jobs where company_entity_id=$1", [entity]);
  await db.query("delete from operational_idempotency_keys where business_id=$1 and response_snapshot->>'entity'=$2", [b, entity]);
  await db.query("delete from entity_access where company_entity_id=$1 and user_id=any($2::uuid[])", [entity, [manager.userId, productionClerk.userId]]);
}
export async function seedV4(db: Pool, f: V4Fixture) {
  const { owner, manager, productionClerk, foreign, entity, location, karigar, id, today } = f;
  const day = (n: number) => dateAdd(today, n);
  await reset(db, f);
  await db.query("insert into businesses(id,name) values($1,'V4 fixture shop'),($2,'Other shop') on conflict do nothing", [owner.businessId, foreign.businessId]);
  await db.query("insert into auth.users(id,email) values($1,'v4-owner@example.invalid'),($2,'v4-manager@example.invalid'),($3,'v4-production@example.invalid'),($4,'v4-foreign@example.invalid') on conflict do nothing", [owner.userId, manager.userId, productionClerk.userId, foreign.userId]);
  await db.query("insert into user_profiles(user_id,business_id,role,full_name) values($1,$2,'owner','Fixture owner'),($3,$2,'manager','Fixture manager'),($4,$2,'production','Fixture production'),($5,$6,'owner','Foreign owner') on conflict(user_id) do nothing", [owner.userId, owner.businessId, manager.userId, productionClerk.userId, foreign.userId, foreign.businessId]);
  await db.query("insert into business_groups(id,name,auth_business_id,is_demo) values($1,'V4 fixture',$2,true),($3,'Other',$4,true) on conflict do nothing", [owner.businessGroupId, owner.businessId, foreign.businessGroupId, foreign.businessId]);
  await db.query("insert into company_entities(id,business_group_id,name,reporting_timezone) values($1,$2,'Main shop','Asia/Kolkata') on conflict do nothing", [entity, owner.businessGroupId]);
  await db.query("insert into company_entities(id,business_group_id,name,reporting_timezone) values($1,$2,'Other branch','Asia/Kolkata') on conflict do nothing", [id(94), foreign.businessGroupId]);
  await db.query("insert into inventory_locations(id,name,company_entity_id,business_group_id) values($1,'Shop floor',$2,$3) on conflict do nothing", [location, entity, owner.businessGroupId]);
  await db.query("insert into entity_access(user_id,company_entity_id,permissions) select $1,$2,'{\"view\":true}' where not exists(select 1 from entity_access where user_id=$1 and company_entity_id=$2)", [productionClerk.userId, entity]);
  await db.query("insert into external_parties(id,business_group_id,name,party_type) values($1,$2,'Rafiq (karigar)','karigar') on conflict do nothing", [karigar, owner.businessGroupId]);
  // Products: aged unsold, newly arrived unsold, sold, slow, fast, mixed-unit, reserved.
  const products: [number, string, string][] = [
    [101, "Aged Banarasi saree", "Sarees"], [102, "New arrival saree", "Sarees"], [103, "Sold saree", "Sarees"],
    [104, "Slow cotton kurta", "Kurtas"], [105, "Fast kurta", "Kurtas"], [106, "Kurta fabric", "Kurtas"], [107, "Reserved saree", "Sarees"],
    [108, "Lehenga A", "Lehengas"], [109, "Suit A", "Suit"], [110, "Suit B", "Suits"],
  ];
  for (const [n, title, category] of products)
    await db.query("insert into products(id,title,status,category,business_group_id,current_entity_id) values($1,$2,'active',$3,$4,$5) on conflict do nothing", [id(n), title, category, owner.businessGroupId, entity]);
  const stock: [number, string, string, number, string][] = [
    [101, "in_stock", "pcs", 3, day(-100)], [102, "in_stock", "pcs", 2, day(-1)], [103, "in_stock", "pcs", 1, day(-100)],
    [104, "in_stock", "pcs", 15, day(-120)], [105, "in_stock", "pcs", 15, day(-120)], [106, "in_stock", "metres", 15, day(-120)],
    [107, "reserved", "pcs", 4, day(-100)],
  ];
  for (const [n, status, unit, quantity, received] of stock)
    await db.query("insert into inventory_units(id,product_id,company_entity_id,location_id,status,quantity,received_date,metadata) values($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing", [id(200 + n), id(n), entity, location, status, quantity, received, JSON.stringify({ unit })]);
  // Sales visits: [n, date, status, paid, dueDate, lines[[product, category, qty, unit, total]]]
  const visits: [number, string, string, number, string | null, [number, string, number, string, number][]][] = [
    [301, day(-2), "confirmed", 5000, null, [[103, "Sarees", 1, "pcs", 5000]]],
    [302, day(-5), "confirmed", 500, day(-3), [[104, "Kurtas", 1, "pcs", 2000]]],
    [303, day(-10), "confirmed", 0, null, [[105, "Kurtas", 5, "pcs", 10000]]],
    [304, day(-20), "confirmed", 1000, null, [[106, "Kurtas", 1, "pcs", 1000]]],
    // Fixed-date fixtures for calendar comparisons (independent of today).
    [311, "2026-10-02", "confirmed", 4000, null, [[108, "Lehengas", 1, "pcs", 4000]]],
    [312, "2026-10-08", "returned", 3000, null, [[108, "Lehengas", 1, "pcs", 3000]]],
    [313, "2026-10-09", "cancelled", 999, null, [[108, "Lehengas", 1, "pcs", 999]]],
    [314, "2026-09-05", "confirmed", 5000, null, [[108, "Lehengas", 1, "pcs", 5000]]],
    [315, "2026-10-03", "confirmed", 700, null, [[109, "Suit", 1, "pcs", 300], [110, "Suits", 1, "pcs", 400]]],
  ];
  for (const [n, date, status, paid, due, lines] of visits) {
    const total = lines.reduce((s, l) => s + l[4], 0);
    await db.query(
      "insert into sales_visits(id,business_id,business_group_id,company_entity_id,location_id,created_by,document,status,total,paid,returned,created_at) values($1,$2,$3,$4,$5,$6,$7,'confirmed',$8,$9,0,$10) on conflict do nothing",
      [id(n), owner.businessId, owner.businessGroupId, entity, location, owner.userId, { document: { h: { customer_name: `Customer ${n}`, ...(due ? { due_date: due } : {}) } } }, total, paid, date + "T10:00:00Z"],
    );
    await db.query("insert into sale_entries(id,business_group_id,company_entity_id,sales_visit_id,invoice_number,sale_date,total,status,customer_name) values($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict do nothing", [id(n + 100), owner.businessGroupId, entity, id(n), `INV-${n}`, date, total, status, `Customer ${n}`]);
    let i = 0;
    for (const [product, category, qty, unit, lineTotal] of lines)
      await db.query("insert into sales_visit_lines(id,visit_id,product_id,snapshot,quantity,total) values($1,$2,$3,$4,$5,$6) on conflict do nothing", [id(n * 10 + 5000 + i++), id(n), id(product), { name: `Line ${product}`, category, unit }, qty, lineTotal]);
  }
  // Production: overdue (pending), overdue but complete, draft past due, no due date, future due.
  const job = (n: number, status: string, due: string, quantity: number, returned: number) => ({
    id: id(n), revision: 1, entity, reference: `JI/V4-${n}`, worker: karigar, process: "Embroidery", source: location, due,
    instructions: "", references: [], notes: "", mode: "same", inputs: [],
    outputs: [{ id: randomUUID(), productId: id(101), name: "Embroidered saree", code: "EMB", unit: "pcs", quantity, returned, accepted: returned, lost: 0 }],
    rate: { status: "to_agree", rate: null, basis: "accepted", due: "approval", approved: 0, version: 1 }, paid: 0, status, createdAt: day(-30) + "T10:00:00Z", completedAt: null,
  });
  for (const [n, status, due, q, r] of [[401, "active", day(-3), 10, 4], [402, "active", day(-3), 5, 5], [403, "draft", day(-10), 5, 0], [404, "active", "", 5, 0], [405, "active", day(5), 5, 0]] as const) {
    const doc = job(n, status, due, q, r);
    await db.query(
      "insert into production_jobs(id,business_group_id,company_entity_id,stage,assigned_party_id,status,created_by,due_date,workspace,workspace_revision) values($1,$2,$3,'Embroidery',$4,$5,$6,$7,$8,1) on conflict do nothing",
      [id(n), owner.businessGroupId, entity, karigar, status, owner.userId, due || null, doc],
    );
  }
}


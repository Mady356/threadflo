// Staff record and save purchases, production and sales. Approvals stay with managers, and once a purchase is saved
// its amounts are for the owner and managers.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { canAccessFunction, ROLE_FUNCTION_PRESETS } from "../lib/function-access";
import { canAccessModule } from "../lib/auth-access";
import { savedPurchaseFor, savedPurchasesFor, seesBuyingPrices } from "../lib/buying-prices";
import { assertOperationRole } from "../lib/server/operational/authz";
import { ACCESS } from "../lib/onboarding/access";

test("staff can do the work of all three areas", () => {
  const staff = new Set(ROLE_FUNCTION_PRESETS.staff);
  for (const area of ["purchase", "production", "sales"] as const)
    for (const key of ROLE_FUNCTION_PRESETS[area]) assert.ok(staff.has(key), `${area}: ${key}`);
  for (const part of ["purchase", "production", "sales"] as const) assert.ok(canAccessModule("staff", part), part);
  for (const operation of ["purchase_inward", "sale", "job_issue", "job_receive", "godown_transfer", "sales_return"]) assertOperationRole("staff", operation);
});

test("approvals, people and settings are not staff's", () => {
  for (const key of ["approve_discount", "approve_rate", "manage_people", "manage_permissions", "override_records", "view_analytics", "edit_external_worker_rates", "record_external_worker_payment_later"] as const)
    assert.equal(canAccessFunction("staff", key), false, key);
  assert.ok(!canAccessModule("staff", "settings") && !canAccessModule("staff", "finance") && !canAccessModule("staff", "approvals"));
});

test("a saved purchase: returns and corrections stay with people who see what was paid", () => {
  assert.equal(seesBuyingPrices("staff"), false);
  assert.throws(() => assertOperationRole("staff", "purchase_return"), /Ask a manager/);
  assert.throws(() => assertOperationRole("sales", "purchase_return"));
  for (const role of ["owner", "admin", "manager", "purchase"] as const) assertOperationRole(role, "purchase_return");
});

const saved = () => ({
  id: "draft", form: "pe", confirmed: true, sourceTotal: 136.11, sourceUrl: "/api/capture/assets/bill", history: [{ title: "Rate changed", detail: "43.21" }],
  h: { supplier_name: "Example Mill", bill_no: "B-1", date: "2026-12-26", godown: "place", company_entity_id: "branch", freight: 43.21, discount_ch: 43.21, capture_pages: "[{\"url\":\"/bill\"}]", purchase_invoice_upload: "bill", tax_treatment: "cgst_sgst" },
  lines: [{ id: "line", name: "Maroon Kurta", code: "EX-01", qty: 3, receivedQty: 3, unit: "pcs", hsn: "620442", gst: 5, rate: 43.21, disc: 43.21, amount: 129.63, receiptPartitions: "[{\"size\":\"L\",\"quantity\":3}]" }],
});

test("staff are sent a saved purchase without amounts or the bill", () => {
  const doc = saved(), before = JSON.stringify(doc), sent = savedPurchaseFor("staff", doc) as any, text = JSON.stringify(sent);
  assert.doesNotMatch(text, /43\.21|129\.63|136\.11|\/bill|capture/);
  assert.deepEqual([sent.h.supplier_name, sent.h.bill_no, sent.h.date, sent.h.godown, sent.lines[0].name, sent.lines[0].qty, sent.lines[0].receivedQty, sent.lines[0].hsn, sent.lines[0].receiptPartitions],
    ["Example Mill", "B-1", "2026-12-26", "place", "Maroon Kurta", 3, 3, "620442", doc.lines[0].receiptPartitions]);
  assert.equal(sent.amountsHidden, true);
  assert.equal(JSON.stringify(doc), before, "the record itself is not changed");
  const list = savedPurchasesFor("staff", { receipts: [{ purchase_id: "p", document: saved(), summary: { invoice: "B-1", total: 136.11, quantities: [{ unit: "pcs", quantity: 3 }] } }] }) as any;
  assert.doesNotMatch(JSON.stringify(list), /43\.21|129\.63|136\.11/);
  assert.deepEqual(list.receipts[0].summary.quantities, [{ unit: "pcs", quantity: 3 }]);
});

test("the owner, managers and the older Purchase access are sent it whole", () => {
  for (const role of ["owner", "admin", "manager", "purchase"]) { const doc = saved(); assert.equal(savedPurchaseFor(role, doc), doc); const list = { receipts: [{ document: doc }] }; assert.equal(savedPurchasesFor(role, list), list); }
});

test("the Team screen offers staff, manager and full access", () => {
  assert.deepEqual(ACCESS.map((choice) => [choice.role, choice.title]), [["staff", "Staff"], ["manager", "Manager"], ["admin", "Full access"]]);
});

test("the database change lets staff in wherever a work area was allowed, and nowhere else", async () => {
  const pg = new PGlite();
  await pg.exec(`
    create role service_role;
    create table user_profiles (user_id int, role text, constraint user_profiles_role_check check (role in ('owner','admin','manager','purchase','production','inventory','sales','viewer')));
    create table business_memberships (user_id int, role text, constraint business_memberships_role_check check (role in ('owner','sales')));
    create table business_invitations (id int, role text, constraint business_invitations_role_check check (role in ('admin','manager','purchase','production','sales')));
    create table entity_access (user_id int);
    create function buys(p int) returns boolean language sql as $$ select exists(select 1 from user_profiles where user_id=p and role in ('owner','admin','manager','purchase')) $$;
    create function sells(p int) returns boolean language sql as $$ select exists(select 1 from user_profiles where user_id=p and role in ('owner','admin','manager','sales')) $$;
    create function either(p int, k text) returns boolean language sql as $$ select exists(select 1 from user_profiles where user_id=p and role not in ('owner','admin','manager',case when k='customer' then 'sales' else 'purchase' end)) $$;
    create function approves(p int) returns boolean language sql as $$ select exists(select 1 from user_profiles where user_id=p and role in ('owner','admin','manager')) $$;
    create function needs_branch(p int) returns boolean language plpgsql as $$ declare actor_role text; begin select role into actor_role from user_profiles where user_id=p;
      return actor_role='production' and not exists(select 1 from entity_access where user_id=p); end $$;
    create function own_branch(r text) returns boolean language sql as $$ select r in ('sales','purchase','production') $$;
    create function sees_buying_prices() returns boolean language sql as $$ select exists(select 1 from user_profiles where role in ('owner', 'admin', 'manager', 'purchase', 'accounts')) $$;
    create function post_it(p int) returns void language plpgsql as $$ begin if not exists(select 1 from user_profiles where user_id=p and role in ('owner','admin','manager')) then raise exception 'posting_permission_denied'; end if; end $$;
    create function sale_kind(k text) returns boolean language sql as $$ select k in ('sale','purchase') $$;
  `);
  const sql = readFileSync("supabase/migrations/20270101090000_staff_access.sql", "utf8");
  await pg.exec(sql);
  const source = async (name: string) => ((await pg.query("select prosrc from pg_proc where proname=$1", [name])).rows[0] as { prosrc: string }).prosrc;
  const once = Object.fromEntries(await Promise.all(["buys", "sells", "either", "approves", "needs_branch", "own_branch", "sees_buying_prices", "sale_kind", "post_it"].map(async (name) => [name, await source(name)])));
  assert.match(once.buys, /'purchase','staff'\)/); assert.match(once.sells, /'sales','staff'\)/); assert.match(once.either, /end,'staff'\)/);
  assert.match(once.needs_branch, /actor_role in \('production','staff'\)/); assert.match(once.own_branch, /'production','staff'\)/);
  for (const name of ["approves", "sees_buying_prices", "sale_kind"]) assert.doesNotMatch(once[name], /staff/, name);
  await pg.exec("insert into user_profiles values (1,'staff'); insert into business_memberships values (1,'staff'); insert into business_invitations values (1,'staff')");
  const answer = async (call: string) => Object.values((await pg.query(`select ${call}`)).rows[0] as object)[0];
  assert.deepEqual([await answer("buys(1)"), await answer("sells(1)"), await answer("approves(1)"), await answer("needs_branch(1)"), await answer("sees_buying_prices()"), await answer("staff_access_version()")], [true, true, false, true, false, 1]);
  await pg.exec("select post_it(1)"); await pg.exec("insert into user_profiles values (2,'sales')"); await assert.rejects(pg.exec("select post_it(2)"), /posting_permission_denied/);
  await assert.rejects(pg.exec("insert into business_invitations values (2,'owner')"));
  await pg.exec(sql);
  for (const [name, text] of Object.entries(once)) assert.equal(await source(name), text, `${name} is the same after a second run`);
});

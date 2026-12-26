// npm run test:item-gst. The rules, and the real SQL in an in-process Postgres behind the real server code. Every name is made up.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { confirmGst, gstItems, gstOverview } from "../../lib/server/item-gst";
import type { OperationalActor } from "../../lib/server/operational/authz";
import { classificationIssue, perPieceUnit, type TaxProfile } from "../../lib/tax/classification";
import { eInvoiceEligibility, hsnDigits, type GstRegistrationReview, type TurnoverAnswer } from "../../lib/tax/compliance";
import { calculateGst } from "../../lib/tax/gst";
import { alreadyConfirmed, betweenRates, chooseFirst, firstAnswers, formsFor, groupName, groupProfile, joinCodes, missingAnswer, pieceRule, sameAnswer, type GstAnswers, type GstGroup } from "../../lib/tax/item-gst";
import { gstSetupOn } from "../../lib/tax/item-gst-switch";
import { purchaseTaxWarning } from "../../lib/tax/purchase";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }), GSTIN = "24AAAAA0000A1Z5";
const answers = (over: Partial<GstAnswers> = {}): GstAnswers => ({ hsn: "6204", form: "finished garment", rate: "", basis: "accountant", note: "", from: today, ...over });
const group = (over: Partial<GstGroup> = {}): GstGroup => ({ category: "Kurtis", hsn: "6204", codes: ["6204"], from: "list", items: 3, billRates: [], confirmed: null, by: null, ...over });

test("off unless the switch is exactly 1", () => { for (const value of [undefined, "", "0", "on", "true"]) assert.equal(gstSetupOn(value), false); assert.equal(gstSetupOn("1"), true); });

test("which codes go by the price of each piece", () => {
  for (const hsn of ["6104", "620442", "62114390", "6302", "6307", "6304"]) assert.equal(perPieceUnit(hsn), "piece", hsn);
  for (const hsn of ["6403", "640419"]) assert.equal(perPieceUnit(hsn), "pair", hsn);
  for (const hsn of ["5007", "5208", "7117", "4202", "6309", "6310", "63053200", "640690", "9988"]) assert.equal(perPieceUnit(hsn), null, hsn);
});

test("shoes and made-up articles follow the same dated rule as clothes; nothing else does", () => {
  const profile = (hsn: string, over: Partial<TaxProfile> = {}): TaxProfile => ({ id: id(1), effectiveFrom: "2017-07-01", status: "approved", hsn, description: "Made up", category: "Made up", form: "other", construction: "", fibre: "", rule: "apparel", treatment: "standard", source: "manual", reference: "Made up", evidence: "Made up", ...over });
  const rate = (hsn: string, unitPrice: number, unit = "pair", date = "2026-12-26", quantity = 1) => calculateGst({ transaction: "sale", date, inclusive: false, sellerGstin: GSTIN, placeOfSupply: "24", lines: [{ id: "a", name: "Line", quantity, unit, unitPrice, profile: profile(hsn) }] });
  assert.deepEqual([2500, 2500.01].map(price => rate("6404", price).snapshot?.lines[0].rate), [5, 18]);
  assert.equal(rate("6404", 2500, "pcs").snapshot?.lines[0].rate, 5); assert.match(rate("6404", 2500).snapshot!.lines[0].reference, /392/);
  assert.deepEqual([2500, 2500.01].map(price => rate("6302", price, "pcs").snapshot?.lines[0].rate), [5, 18]); assert.match(rate("6302", 100, "pcs").snapshot!.lines[0].reference, /390/);
  assert.match(rate("6302", 100, "pair").issues[0], /number of pieces/); assert.match(rate("6404", 100, "pair", "2026-12-26", 1.5).issues[0], /number of pieces/);
  assert.match(rate("6404", 100, "pair", "2025-09-21").issues[0], /Shoes sold before 22 September 2025/); assert.equal(rate("6302", 1000.01, "pcs", "2025-09-21").snapshot?.lines[0].rate, 12);
  assert.match(rate("5007", 100, "pcs").issues[0], /per-piece rule/);
  // One rate for every price would be wrong for these, so it is refused, as it already was for clothes.
  for (const hsn of ["6204", "6302", "6404"]) assert.match(classificationIssue(profile(hsn, { rule: "fixed", rate: 5, form: "finished garment", construction: "woven" })) || "", /per-piece rule/);
  for (const hsn of ["6309", "6406", "7117", "5007"]) assert.equal(classificationIssue(profile(hsn, { rule: "fixed", rate: 5 })), null);
  assert.equal(purchaseTaxWarning({ profile: profile("6404"), date: "2026-12-26", supplierGstin: GSTIN, placeOfSupply: "24", supplierHsn: "6404", supplierRate: 5, quantity: 4, unit: "pairs", unitPrice: 900 }), null);
});

test("one plain answer about turnover settles e-invoices and code length, and asks again each new year", () => {
  const review = (turnover?: TurnoverAnswer, turnoverByYear: Record<string, number> = {}): GstRegistrationReview => ({ gstin: GSTIN, kind: "regular", reviewedOn: "2026-12-01", turnoverByYear, turnover });
  const on = (date: string, r: GstRegistrationReview, transaction: "B2B" | "B2C" = "B2B") => eInvoiceEligibility({ date, today: date, transaction, gstin: GSTIN, review: r });
  const never: TurnoverAnswer = { above: false, crore: 5, through: 2025 }, once: TurnoverAnswer = { above: true, crore: 5, through: 2025 };
  assert.equal(on("2026-12-26", review()).status, "review"); assert.equal(hsnDigits(review(), "2026-12-26"), 6); assert.equal(hsnDigits(null, "2026-12-26"), 6);
  assert.deepEqual([on("2026-12-26", review(never)).status, hsnDigits(review(never), "2026-12-26")], ["not_required", 4]);
  assert.deepEqual([on("2027-03-31", review(never)).status, hsnDigits(review(never), "2027-03-31")], ["not_required", 4]);
  const later = on("2027-04-01", review(never)); assert.equal(later.status, "review"); assert.match(later.reason, /2026–27/); assert.equal(hsnDigits(review(never), "2027-04-01"), 6);
  const above = on("2026-12-26", review(once)); assert.equal(above.status, "pending"); assert.match(above.reason, /cannot make those yet/); assert.equal(hsnDigits(review(once), "2026-12-26"), 6);
  assert.equal(on("2028-05-01", review(once)).status, "pending", "once above stays above"); assert.equal(on("2026-12-26", review(once), "B2C").status, "not_required");
  // Figures an accountant recorded decide before the answer does.
  assert.notEqual(on("2026-12-26", review(never, { 2019: 6 })).status, "not_required"); assert.equal(hsnDigits(review(never, { 2025: 6 }), "2026-12-26"), 6);
  const full = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [2017 + i, 2])); assert.equal(on("2027-04-01", review(never, full)).status, "not_required");
});

test("one code written shorter is one group, unless it could mean two", () => {
  const raw = (category: string, hsn: string, items: number, over: Partial<GstGroup> = {}) => ({ category, hsn, items, from: "bill" as const, billRates: [5], confirmed: null, by: null, ...over });
  const joined = joinCodes([raw("Sarees", "50072010", 80), raw("sarees", "500720", 8, { billRates: [12] }), raw("Sarees", "5007", 2), raw("Sarees", "5407", 5), raw("Fabric", "5208", 1), raw("Fabric", "520811", 4), raw("Fabric", "520829", 3), raw("Fabric", "", 2)]);
  assert.deepEqual(joined.map(g => [g.category, g.hsn, g.codes, g.items]), [["Sarees", "50072010", ["50072010", "500720", "5007"], 90], ["Sarees", "5407", ["5407"], 5], ["Fabric", "520811", ["520811"], 4], ["Fabric", "520829", ["520829"], 3], ["Fabric", "", [""], 2], ["Fabric", "5208", ["5208"], 1]]);
  assert.deepEqual(joined[0].billRates, [5, 12]);
});

test("new items like confirmed ones start with the same answers", () => {
  const done = { ...groupProfile(answers({ hsn: "50072010", form: "fabric", rate: "5" }), group({ category: "Sarees", codes: ["5007"] })), id: id(5) } as TaxProfile;
  const confirmed = group({ category: "Sarees", hsn: "50072010", codes: ["50072010"], confirmed: done }), other = group({ category: "Sarees", hsn: "5407", codes: ["5407"], confirmed: { ...done, hsn: "5407" } });
  const waiting = group({ category: "sarees", hsn: "5007", codes: ["5007"] }), bare = group({ category: "Sarees", hsn: "", codes: [""], from: "" });
  assert.deepEqual(firstAnswers(waiting, [waiting, confirmed, other], today), { hsn: "50072010", form: "fabric", rate: "5", basis: "alike", note: "", from: today });
  const first = firstAnswers(waiting, [waiting, confirmed, other], today); assert.equal(missingAnswer(first, today, confirmed), null, "one tap is enough"); assert.equal(missingAnswer(first, today)?.field, "basis", "but only next to that earlier answer");
  for (const change of [{ hsn: "5407" }, { form: "other" as const }, { rate: "18" }]) { assert.equal(sameAnswer({ ...first, ...change }, confirmed), false); assert.equal(missingAnswer({ ...first, ...change }, today, confirmed)?.field, "basis"); }
  const again = groupProfile(first, waiting, { ...confirmed, confirmed: { ...done, reviewedAt: "2026-12-20T10:00:00Z" } }); assert.deepEqual([again.source, again.reference], ["approved rule suggestion", done.reference]); assert.match(again.evidence, /^Same as the shop's other items in sarees, confirmed on 2026-12-20\./i);
  assert.equal(firstAnswers(confirmed, [confirmed], today).basis, "", "changing an answer asks where the new one is from");
  assert.equal(alreadyConfirmed(bare, [bare, confirmed]), confirmed); assert.equal(alreadyConfirmed(bare, [bare, confirmed, other]), null, "two answers are no answer"); assert.equal(alreadyConfirmed(group(), [confirmed]), null);
  assert.deepEqual([group(), bare, confirmed, group({ category: "Uncategorised" }), group({ category: "Uncategorised", hsn: "", codes: [""] }), group({ category: "Imported", hsn: "", codes: [""] })].map(chooseFirst), [false, false, false, false, true, true]);
  assert.equal(firstAnswers(group({ category: "Uncategorised", hsn: "", codes: [""] }), [group({ category: "Uncategorised", confirmed: done })], today).hsn, "", "things with no category say nothing about each other");
  assert.deepEqual(["Uncategorised", "kurta_set", "Kurtis", "SA silk"].map(groupName), ["No category", "Kurta set", "Kurtis", "SA silk"]);
});

test("nothing is saved until every question has an answer", () => {
  const first = (over: Partial<GstAnswers>) => missingAnswer(answers(over), "2026-12-26")?.field ?? null;
  assert.equal(first({ from: "2026-12-26" }), null);
  assert.deepEqual([first({ hsn: "" }), first({ hsn: "62044" }), first({ form: "" }), first({ form: "fabric" }), first({ hsn: "5007", form: "fabric" }), first({ hsn: "5007", form: "fabric", rate: "0" }), first({ hsn: "5007", form: "fabric", rate: "50" }), first({ hsn: "5007", form: "finished garment", rate: "5" })], ["hsn", "hsn", "form", "form", "rate", "rate", "rate", "form"]);
  for (const none of ["0", "0.00"]) assert.match(missingAnswer(answers({ hsn: "7018", form: "accessory", rate: none }), "2026-12-26")!.text, /one at a time/, "bangles and other things with no GST have their own form");
  assert.deepEqual([first({ basis: "" }), first({ basis: "toString" as never }), first({ from: "2026-12-27" }), first({ from: "2025-09-21" }), first({ from: "yesterday" })], ["basis", "basis", "from", "from", "from"]);
  assert.equal(first({ hsn: "6404", form: "", from: "2026-12-26" }), null, "shoes need no other question"); assert.deepEqual([formsFor("9988"), formsFor("6404"), formsFor("6109").length, formsFor("7117").length], [[], [], 4, 4]);
  const rule = pieceRule("6204", "2026-12-26"); assert.deepEqual([rule?.limit, rule?.low, rule?.high, rule?.unit, rule?.lowTop, rule?.highFrom], [2500, 5, 18, "piece", 2625, 2950]);
  assert.deepEqual([2625, 2625.01, 2799, 2950, 2950.01, null].map(price => betweenRates("6204", "2026-12-26", price)), [false, true, true, true, false, false]); assert.equal(betweenRates("5007", "2026-12-26", 2799), false);
});

test("the record says what was answered and nothing more", () => {
  const clothes = groupProfile(answers({ note: "Mr Shah, by phone" }), group());
  assert.deepEqual([clothes.rule, clothes.rate, clothes.construction, clothes.source, clothes.description], ["apparel", undefined, "woven", "ERP import", "Kurtis: stitched clothes"]);
  assert.equal(clothes.evidence, "Confirmed by the shop's CA or accountant. Mr Shah, by phone. Confirmed for a group of items: Kurtis."); assert.match(clothes.reference, /09\/2025/);
  assert.equal(groupProfile(answers({ hsn: "6109" }), group()).construction, "knitted"); assert.equal(groupProfile(answers({ hsn: "6109" }), group()).source, "manual");
  const saree = groupProfile(answers({ hsn: "5007 20", form: "fabric", rate: "5", basis: "bills" }), group({ category: "Sarees", codes: ["500720"], from: "bill" }));
  assert.deepEqual([saree.hsn, saree.rule, saree.rate, saree.source, saree.reference], ["500720", "fixed", 5, "supplier invoice", "The shop's own GST bills"]);
  assert.equal(groupProfile(answers({ hsn: "9988", form: "", rate: "5" }), group({ category: "Stitching" })).form, "service"); assert.equal(groupProfile(answers({ hsn: "6404", form: "" }), group({ category: "Juttis" })).description, "Juttis: shoes");
});

// ---- The database
const SHOP = id(1), RIVALS = id(2), GROUP = id(3), THEIRS = id(4), MAIN = id(5), SECOND = id(6), OWNER = id(10), MANAGER = id(11), SELLER = id(12), RIVAL = id(13), LIMITED = id(14);
const actor = (userId: string, role: string, over = {}) => ({ userId, businessId: SHOP, businessGroupId: GROUP, role, isDemo: false, ...over }) as OperationalActor, owner = actor(OWNER, "owner");

async function shop() {
  const pg = new PGlite(), sql = (name: string) => readFileSync(`supabase/migrations/${name}.sql`, "utf8");
  const part = (name: string, start: string) => { const text = sql(name), from = text.indexOf(start); assert.ok(from >= 0, start); return text.slice(from, text.indexOf("$$;", text.indexOf("$$", from) + 2) + 3); };
  await pg.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create table businesses(id uuid primary key, name text); create table business_groups(id uuid primary key, name text, auth_business_id uuid, details_revision bigint not null default 0);
    create table company_entities(id uuid primary key, business_group_id uuid, name text, legal_name text, address text, gstin text, gst_status text, billing_state_code text, default_godown_id uuid, gst_registration_review jsonb, updated_at timestamptz);
    create table user_profiles(user_id uuid, business_id uuid, role text, full_name text); create table entity_access(user_id uuid, company_entity_id uuid, permissions jsonb); create table inventory_locations(id uuid primary key, company_entity_id uuid, location_type text);
    create table products(id uuid primary key, business_group_id uuid, current_entity_id uuid, item_master_id uuid, parent_product_id uuid, title text, category text, status text default 'active', internal_code text, barcode text, price numeric, metadata jsonb default '{}');
    create table purchase_line_items(id uuid primary key default gen_random_uuid(), product_id uuid, hsn_code text, gst_rate numeric, created_at timestamptz default clock_timestamp());
    create table business_profile_operations(business_id uuid, operation_id uuid, actor_id uuid, company_entity_id uuid, request jsonb, before_value jsonb, result jsonb, primary key(business_id, operation_id));
    alter default privileges grant all on tables to service_role; grant all on all tables in schema public to service_role;`);
  await pg.exec(sql("087_reviewed_gst").slice(sql("087_reviewed_gst").indexOf("create table public.item_tax_profiles"), sql("087_reviewed_gst").indexOf("alter table public.item_tax_profiles enable")));
  await pg.exec("alter table item_tax_profiles drop constraint item_tax_profiles_business_group_id_fkey; alter table item_tax_profiles enable row level security; grant select, insert on item_tax_profiles to service_role;");
  await pg.exec(part("087_reviewed_gst", "create function public.append_item_tax_profile")); await pg.exec(part("20261206235247_merchant_master_csv", "create function public.merchant_csv_legacy_master"));
  await pg.exec(sql("20261226110000_gst_for_many_items"));
  await pg.exec(`insert into businesses values('${SHOP}','Shop'),('${RIVALS}','Rivals'); insert into business_groups values('${GROUP}','Shop','${SHOP}'),('${THEIRS}','Rivals','${RIVALS}');
    insert into company_entities(id,business_group_id,name,gst_status,gstin,address,billing_state_code) values('${MAIN}','${GROUP}','Main','Registered','${GSTIN}','1 Made Up Road','24'),('${SECOND}','${GROUP}','Second','Not set',null,null,null);
    insert into user_profiles values('${OWNER}','${SHOP}','owner','Made Up Owner'),('${MANAGER}','${SHOP}','manager','Made Up Manager'),('${LIMITED}','${SHOP}','manager','Limited'),('${SELLER}','${SHOP}','sales','Seller'),('${RIVAL}','${RIVALS}','owner','Rival');
    insert into entity_access values('${LIMITED}','${MAIN}','{"view":true,"item_master_edit":false}');`);
  let n = 100;
  const add = async (title: string, category: string | null, over: { hsn?: string; parent?: string; bill?: [string, number]; price?: number; entity?: string; status?: string; group?: string } = {}) => { const one = id(++n);
    await pg.query("insert into products(id,business_group_id,current_entity_id,parent_product_id,title,category,status,price,metadata) values($1,$2,$3,$4,$5,$6,$7,$8,$9)", [one, over.group || GROUP, over.entity || MAIN, over.parent || null, title, category, over.status || "active", over.price ?? null, { business_product_code: `C${n}`, ...(over.hsn ? { hsn_sac: over.hsn } : {}) }]);
    if (over.bill) await pg.query("insert into purchase_line_items(product_id,hsn_code,gst_rate) values($1,$2,$3)", [one, ...over.bill]); return one; };
  await pg.exec("set role service_role");
  const run = async (text: string, args: unknown[]) => { try { return { data: JSON.parse(JSON.stringify((await pg.query(text, args)).rows)), error: null }; } catch (error) { return { data: null, error }; } };
  const db = { from: (table: string) => { const args: unknown[] = [], conditions: string[] = []; let columns = "*"; const q: any = { select: (c: string) => { columns = c; return q; }, eq: (c: string, v: unknown) => { conditions.push(`${c}=$${args.push(v)}`); return q; }, maybeSingle: async () => { const r = await run(`select ${columns} from ${table} where ${conditions.join(" and ")}`, args); return r.data ? { data: r.data[0] ?? null, error: null } : r; } }; return q; },
    rpc: async (name: string, a: object) => { const keys = Object.keys(a), r = await run(`select ${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(",")}) r`, Object.values(a)); return r.data ? { data: r.data[0].r, error: null } : r; } } as any;
  const admin = async (text: string, args: unknown[] = []) => { await pg.exec("reset role"); try { return (await pg.query(text, args)).rows as Record<string, any>[]; } finally { await pg.exec("set role service_role"); } };
  const see = async (entity = MAIN) => gstOverview(owner, entity, db), find = async (category: string, confirmed = false) => { const found = (await see()).groups.find(g => g.category === category && Boolean(g.confirmed) === confirmed); assert.ok(found, category); return found; };
  const key = (g: GstGroup) => ({ category: g.category, codes: g.codes, from: g.from, confirmed: Boolean(g.confirmed), rule: g.confirmed?.rule ?? null, rate: g.confirmed?.rate == null ? null : String(g.confirmed.rate) });
  const save = async (g: GstGroup, given: Partial<GstAnswers> = {}, over: Record<string, unknown> = {}, by = owner) => confirmGst(by, { entity: MAIN, operation: crypto.randomUUID(), group: key(g), answers: answers(given), ...over }, db);
  return { pg, db, add, admin, see, find, key, save };
}

test("items are grouped by the shop's own category and code; a name is never used", async () => {
  const { add, see, db, find, key, admin } = await shop();
  const design = await add("Neel kurti", "Kurtis", { hsn: "6204", price: 1299 }); await add("Neel kurti", "Kurtis", { parent: design, price: 2799 }); await add("Mor kurti", "kurtis", { hsn: "62.04", price: 900 });
  await add("Silk saree", "Sarees", { bill: ["5007 20 10", 5] }); await add("Other saree", "Sarees", { bill: ["500720", 12] }); await add("Saree with a wrong code", "Sarees", { bill: ["50x", 5] }); await add("Cotton saree, no category", null);
  await add("Old thing", "Kurtis", { hsn: "6204", status: "archived" }); await add("In the other branch", "Kurtis", { hsn: "6204", entity: SECOND }); await add("Someone else's", "Kurtis", { hsn: "6204", group: THEIRS });
  const view = await see(); assert.deepEqual([view.items, view.waiting, view.details, view.digits], [6, 6, "registration", 6]);
  assert.deepEqual(view.groups.map(g => [g.category, g.hsn, g.from, g.items, g.codes, g.billRates]), [["Kurtis", "6204", "list", 2, ["6204"], []], ["Sarees", "50072010", "bill", 2, ["50072010", "500720"], [5, 12]], ["Sarees", "", "", 1, [""], []], ["Uncategorised", "", "", 1, [""], []]]);
  const list = await gstItems(owner, MAIN, key(await find("Kurtis")), db); assert.deepEqual(list.items.map(i => [i.title, i.price]), [["Mor kurti", 900], ["Neel kurti", 2799]]); assert.equal(list.more, false);
  await admin("update company_entities set gst_registration_review=$1 where id=$2", [{ gstin: GSTIN, kind: "regular", reviewedOn: "2026-12-01", turnoverByYear: {} }, MAIN]); assert.equal((await see()).details, "turnover");
  assert.equal((await see(SECOND)).items, 1);
});

test("one answer gives every colour and size its own dated record, once", async () => {
  const { add, save, find, see, admin, db, key } = await shop();
  const design = await add("Neel kurti", "Kurtis", { hsn: "6204" }), size = await add("Neel kurti", "Kurtis", { parent: design }), left = await add("Left out", "Kurtis", { hsn: "6204" }); await add("Silk saree", "Sarees", { bill: ["5007", 5] });
  const step = { operation: crypto.randomUUID(), except: [left] }, kurtis = await find("Kurtis");
  assert.deepEqual(await save(kurtis, {}, step), { saved: 2, left: 0 }); assert.deepEqual(await save(kurtis, {}, step), { saved: 0, left: 0 }, "the same step again adds nothing");
  const rows = await admin("select item_master_id as item, effective_from::text as day, profile from item_tax_profiles order by item_master_id"); assert.deepEqual(rows.map(r => r.item), [design, size]);
  for (const row of rows) { assert.equal(row.day, today); assert.equal(row.profile.status, "approved"); assert.equal(row.profile.reviewedBy, OWNER); assert.equal(classificationIssue(row.profile), null); assert.equal((row.profile as TaxProfile).id.length, 36); }
  const done = await find("Kurtis", true); assert.deepEqual([done.items, done.hsn, done.by, done.confirmed?.rule], [1, "6204", "Made Up Owner", "apparel"]); assert.equal((await find("Kurtis")).items, 1); assert.equal((await see()).waiting, 2);
  // A new size of a confirmed design has no code of its own: it carries the design's, and waits for one tap.
  await add("Neel kurti", "Kurtis", { parent: design }); const again = await find("Kurtis"); assert.deepEqual([again.items, again.hsn], [2, "6204"]);
  const same = firstAnswers(again, (await see()).groups, today); assert.deepEqual([same.form, same.basis], ["finished garment", "alike"]);
  await assert.rejects(save(again, { ...same, form: "accessory" }), /Say where this is from/, "it must be the same answer"); await assert.rejects(save(done, { ...same }), /Say where this is from/); await assert.rejects(save(await find("Sarees"), { ...same, hsn: "6204" }), /Say where this is from/, "and the same kind of thing");
  assert.deepEqual(await save(again, same), { saved: 2, left: 0 }); assert.equal((await find("Kurtis", true)).items, 2);
  // The one-item form still works on top, and stops when its page is out of date.
  const [{ id: newest, profile }] = await admin("select id, profile from item_tax_profiles where item_master_id=$1", [size]), next = { ...profile, id: crypto.randomUUID(), hsn: "620442" };
  await admin("select append_item_tax_profile($1,$2,$3,$4)", [GROUP, size, next, newest]); await assert.rejects(admin("select append_item_tax_profile($1,$2,$3,$4)", [GROUP, size, { ...next, id: crypto.randomUUID() }, newest]), /tax_profile_conflict/);
  assert.deepEqual((await gstItems(owner, MAIN, { ...key(done), codes: ["620442"] }, db)).items.map(i => i.id), [design]); assert.equal(left.length, 36);
});

test("a chosen few leave the rest waiting, and a large group goes in steps", async () => {
  const { pg, add, save, find, see, admin } = await shop(), few = [await add("Loose silk", null), await add("Loose cotton", null)]; await add("Potli", null);
  assert.deepEqual(await save(await find("Uncategorised"), { hsn: "5007", form: "fabric", rate: "5" }, { only: few }), { saved: 2, left: 0 }); assert.equal((await find("Uncategorised")).items, 1);
  await assert.rejects(save(await find("Uncategorised"), {}, { only: [] }), /Choose the items/);
  await pg.exec("reset role"); await pg.exec(`insert into products(id,business_group_id,current_entity_id,title,category,metadata) select gen_random_uuid(),'${GROUP}','${MAIN}','Kurti '||n,'Kurtis','{"hsn_sac":"6204"}' from generate_series(1,1240) n; set role service_role;`);
  const kurtis = await find("Kurtis"), operation = crypto.randomUUID(), steps = []; for (let left = 1; left;) { const r = await save(kurtis, {}, { operation }); steps.push([r.saved, r.left]); left = r.left; }
  assert.deepEqual(steps, [[500, 740], [500, 240], [240, 0]]); assert.equal((await find("Kurtis", true)).items, 1240); assert.equal((await see()).waiting, 1);
  assert.equal((await admin("select count(*)::int as n from item_tax_profiles"))[0].n, 1242);
});

test("changing a confirmed group adds a new record and keeps the old one", async () => {
  const { add, save, find, admin } = await shop(), saree = await add("Silk saree", "Sarees", { bill: ["5007", 5] });
  await save(await find("Sarees"), { hsn: "5007", form: "fabric", rate: "18", from: "2026-10-01" }); const wrong = await find("Sarees", true), step = { operation: crypto.randomUUID() };
  assert.deepEqual(await save(wrong, { hsn: "5007", form: "fabric", rate: "5", from: "2026-09-01" }, step), { saved: 1, left: 0 }, "an earlier start does not hide behind the record it corrects");
  const right = await find("Sarees", true); assert.equal(right.confirmed?.rate, 5); assert.deepEqual((await admin("select effective_from::text as day, (profile->>'rate')::int as rate, profile->>'effectiveFrom' as said from item_tax_profiles where item_master_id=$1 order by created_at", [saree])).map(r => [r.day, r.rate, r.said]), [["2026-10-01", 18, "2026-10-01"], ["2026-10-01", 5, "2026-10-01"]]);
  // The same answer again, for new evidence: one more record each, not an endless round.
  const same = { operation: crypto.randomUUID() }; assert.deepEqual(await save(right, { hsn: "5007", form: "fabric", rate: "5", basis: "notified" }, same), { saved: 1, left: 0 }); assert.deepEqual(await save(await find("Sarees", true), { hsn: "5007", form: "fabric", rate: "5", basis: "notified" }, same), { saved: 0, left: 0 });
});

test("only an owner or manager of this shop, in a branch they may change", async () => {
  const { add, save, find, admin, db } = await shop(); await add("Neel kurti", "Kurtis", { hsn: "6204" }); const kurtis = await find("Kurtis");
  await assert.rejects(save(kurtis, {}, {}, actor(SELLER, "sales")), /owner or manager/); await assert.rejects(gstOverview(actor(SELLER, "manager"), MAIN, db), /cannot confirm GST/, "the database does not take the app's word for a role");
  await assert.rejects(save(kurtis, {}, {}, actor(LIMITED, "manager")), /cannot confirm GST/); await assert.rejects(save(kurtis, {}, {}, actor(RIVAL, "owner")), /cannot confirm GST/);
  await assert.rejects(gstOverview(actor(RIVAL, "owner", { businessId: RIVALS, businessGroupId: THEIRS }), MAIN, db), /cannot confirm GST/); await assert.rejects(gstOverview(owner, "main", db), /Choose a branch/);
  await assert.rejects(save(kurtis, { hsn: "62" }), /4, 6 or 8/); await assert.rejects(save(kurtis, {}, { group: { category: "Kurtis", codes: ["1; drop table"] } }), /Open the group again/); await assert.rejects(save(kurtis, { note: "x".repeat(201) }), /Check what you typed/);
  assert.equal((await admin("select count(*)::int as n from item_tax_profiles"))[0].n, 0); assert.deepEqual(await save(kurtis, {}, {}, actor(MANAGER, "manager")), { saved: 1, left: 0 });
  for (const role of ["anon", "authenticated"]) for (const name of ["item_gst_scope", "item_gst_code", "item_gst_rows", "item_gst_groups", "item_gst_matching", "item_gst_group", "confirm_item_gst"]) assert.deepEqual(await admin("select has_function_privilege($1,oid,'execute') as may from pg_proc where proname=$2", [role, name]), [{ may: false }], `${role} ${name}`);
});

test("Business details keeps the turnover answer with the registration it belongs to", async () => {
  const { admin, see } = await shop(); let revision = 0;
  const base = { entity: MAIN, businessName: "Shop", legalName: "Shop", address: "1 Made Up Road", state: "24", gstStatus: "Registered", gstin: GSTIN, defaultGodown: "" };
  const save = async (over: Record<string, unknown>) => { const [{ r }] = await admin("select save_more_business_profile($1,$2,$3,$4,$5,$6,$7) as r", [SHOP, GROUP, MAIN, OWNER, crypto.randomUUID(), revision, { ...base, ...over }]); revision = Number(r.revision); return r; };
  const [year, month] = today.split("-").map(Number), closed = month < 4 ? year - 2 : year - 1;
  await assert.rejects(save({ turnoverAnswer: "no", turnoverThrough: closed }), /profile_invalid/, "the registration comes first");
  assert.equal((await save({ reviewRegistration: "regular" })).turnover, null, "an app that does not ask saves as before");
  await assert.rejects(save({ turnoverAnswer: "maybe", turnoverThrough: closed }), /profile_invalid/); await assert.rejects(save({ turnoverAnswer: "no", turnoverThrough: closed - 1 }), /profile_revision_changed/);
  assert.deepEqual((await save({ turnoverAnswer: "no", turnoverThrough: closed })).turnover, { above: false, crore: 5, through: closed, answeredOn: today }); assert.deepEqual([(await see()).details, (await see()).digits], ["done", 4]);
  const [{ review }] = await admin("select gst_registration_review as review from company_entities where id=$1", [MAIN]); assert.deepEqual([review.turnoverByYear, review.turnover.answeredBy], [{}, OWNER], "no yearly figure is made up");
  assert.equal((await save({ legalName: "Shop & Sons" })).turnover.above, false); assert.equal((await save({ reviewRegistration: "regular" })).turnover.above, false, "reviewing again keeps it");
  assert.equal((await save({ turnoverAnswer: "yes", turnoverThrough: closed })).turnover.above, true); assert.equal((await see()).digits, 6);
  assert.equal((await save({ gstin: "24AAAAA0000A2Z4" })).turnover, null, "another GST number starts again");
});

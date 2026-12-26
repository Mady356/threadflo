// Purchase staff prepare a purchase, the owner or a manager checks it and saves it: who may open, change and save the
// one shared draft at each moment, by the real SQL in an in-process Postgres and by the server's own rules.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { emptyPhotoProfile } from "../lib/server/product-photo-finalization";
import { copyToCheck, draftPeople, purchasesToCheck, sendPurchaseToCheck } from "../lib/server/purchase-to-check";
import { mayCheckPurchases, sentToCheck, toCheckHref } from "../lib/threadflo/purchase-to-check";

const id = (n: number) => `50000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const BUSINESS = id(1), PRIYA = id(2), MANOJ = id(3), BRANCH = id(4), GROUP = id(6), OMANA = id(7), ASHA = id(8), RAVI = id(9);
const people: [string, string, string][] = [[PRIYA, "Priya", "purchase"], [MANOJ, "Manoj", "manager"], [OMANA, "Omana", "owner"], [ASHA, "Asha", "sales"], [RAVI, "Ravi", "purchase"]];
const migration = (name: string) => readFileSync(`supabase/migrations/${name}.sql`, "utf8");
const draftOf = (draft: string, changes: Record<string, unknown> = {}, lines = [{ id: "line", pid: "", itemMasterId: "master", name: "Maroon Kurta", qty: 3 }]) =>
  ({ id: draft, form: "pe", h: { company_entity_id: BRANCH, supplier_name: "Example Mill", ...changes }, lines });
const WITH_ITEM = [{ id: "line", pid: id(5), itemMasterId: "master", name: "Maroon Kurta", qty: 3 }];
const keyOf = (user: string, draft: string) => `threadflo:draft:v1:${GROUP}:${user}:${BRANCH}:pe:${draft}`;

async function shop() {
  const db = new PGlite();
  await db.exec("create role anon;create role authenticated;create role service_role bypassrls;");
  await db.exec(BASE);
  for (const name of ["028_voucher_drafts", "030_smart_capture_v2", "031_garment_worker_leases", "038_shared_product_passport", "040_product_photo_finalization", "041_product_worker_readiness", "042_purchase_draft_discard", "047_nonblocking_purchase_photos"]) await db.exec(migration(name));
  // The two steps of 088 this one changes, taken from that file as they were applied.
  const privacy = migration("088_store_record_visibility"), step = privacy.indexOf("create function public.assert_purchase_draft_access"), save = privacy.indexOf("do $$\ndeclare definition text; anchor text;\nbegin\n select pg_get_functiondef('public.save_voucher_draft");
  await db.exec(privacy.slice(step, privacy.indexOf("end $$;", step) + 7)); await db.exec(privacy.slice(save, privacy.indexOf("end $$;", save) + 7));
  const own = migration("20261226131500_purchase_to_check"); await db.exec(own); await db.exec(own);
  await db.query("insert into businesses values($1)", [BUSINESS]); await db.query("insert into company_entities values($1)", [BRANCH]);
  await db.query("insert into products values($1,$2)", [id(5), GROUP]);
  for (const [user, name, role] of people) { await db.query("insert into auth.users values($1)", [user]); await db.query("insert into user_profiles(user_id,business_id,full_name,role) values($1,$2,$3,$4)", [user, BUSINESS, name, role]); }
  const one = async <T>(sql: string, args: unknown[]) => (await db.query<Record<string, T>>(sql, args)).rows[0];
  return {
    db,
    save: async (user: string, document: { id: string }, at: number, key = keyOf(user, document.id)) => (await one<boolean>("select save_voucher_draft($1,$2,$3,$4,$5) v", [BUSINESS, user, key, at, document])).v,
    send: async (user: string, draft: string, send = true) => (await one<{ sent: boolean }>("select purchase_to_check($1,$2,$3,$4) v", [BUSINESS, user, draft, send])).v,
    mayOpen: (user: string, draft: string) => db.query("select assert_purchase_draft_access($1,$2,$3,$4,$5)", [BUSINESS, GROUP, user, draft, BRANCH]),
    rows: async (draft: string) => (await db.query<{ user_id: string; saved_at: number; document: ReturnType<typeof draftOf> }>("select user_id,saved_at::float8 saved_at,document from voucher_drafts where document->>'id'=$1", [draft])).rows,
    recorded: (draft: string, by: string, document: unknown) => db.query("insert into purchase_invoice_receipts(business_id,business_group_id,draft_id,document,stage,received_by) values($1,$2,$3,$4,'posted',$5)", [BUSINESS, GROUP, draft, document, by]),
  };
}

test("one draft, worked on by its author until it is sent, then by whoever checks it", async () => {
  const s = await shop(), draft = id(100);
  assert.equal(await s.save(PRIYA, draftOf(draft), 1000), true);
  // Private while it is being prepared.
  for (const user of [MANOJ, OMANA, ASHA, RAVI]) await assert.rejects(s.mayOpen(user, draft), /private_draft/);
  await s.mayOpen(PRIYA, draft);
  for (const user of [MANOJ, RAVI]) await assert.rejects(s.send(user, draft), /missing/, "only its author sends it");
  await assert.rejects(s.send(ASHA, draft), /denied/);

  assert.deepEqual(await s.send(PRIYA, draft), { sent: true });
  const [sent] = await s.rows(draft), h = sent.document.h as Record<string, string>;
  assert.equal(h.sent_to_check_by, "Priya"); assert.equal(h.prepared_by, "Priya"); assert.match(h.sent_to_check, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/); assert.equal(h.supplier_name, "Example Mill");
  assert.ok(sent.saved_at > 1000);
  await s.send(PRIYA, draft); assert.deepEqual((await s.rows(draft))[0], sent, "sending twice changes nothing");

  // The owner and managers may save it now; Sales staff and other Purchase staff still may not.
  for (const user of [MANOJ, OMANA]) await s.mayOpen(user, draft);
  for (const user of [ASHA, RAVI]) await assert.rejects(s.mayOpen(user, draft), /private_draft/);
  // Priya's other phone still holds the draft from before she sent it.
  await assert.rejects(s.save(PRIYA, draftOf(draft, { supplier_name: "Old copy" }), sent.saved_at + 60_000), /purchase_sent_to_check/);
  // A correction is saved into Priya's copy: there is never a second one.
  assert.equal(await s.save(PRIYA, draftOf(draft, { ...h, supplier_name: "Example Mills" }), sent.saved_at + 1), true);
  await assert.rejects(s.save(MANOJ, draftOf(draft, h), sent.saved_at + 2), /private_draft/);
  assert.deepEqual((await s.rows(draft)).map((row) => [row.user_id, row.document.h.supplier_name]), [[PRIYA, "Example Mills"]]);

  assert.deepEqual(await s.send(PRIYA, draft, false), { sent: false });
  const [back] = await s.rows(draft);
  assert.equal(back.document.h.supplier_name, "Example Mills", "taking it back keeps what was corrected"); assert.equal(sentToCheck(back.document as never), false);
  await assert.rejects(s.mayOpen(MANOJ, draft), /private_draft/);
  await assert.rejects(s.save(PRIYA, draftOf(draft, h), back.saved_at + 1), /purchase_sent_to_check/, "a screen still open on the manager's phone cannot save over it");
  assert.equal(await s.save(PRIYA, draftOf(draft, { supplier_name: "Example Mill" }), back.saved_at + 1), true);

  await s.send(PRIYA, draft); await s.recorded(draft, MANOJ, draftOf(draft, (await s.rows(draft))[0].document.h, WITH_ITEM));
  await assert.rejects(s.send(PRIYA, draft, false), /saved/, "a purchase already saved cannot be taken back");
  const deleted = id(101); await s.save(PRIYA, draftOf(deleted), 1000);
  await s.db.query("insert into purchase_draft_discards(business_id,draft_id,user_id,draft_key,document) values($1,$2,$3,$4,$5)", [BUSINESS, deleted, PRIYA, keyOf(PRIYA, deleted), draftOf(deleted)]);
  await assert.rejects(s.send(PRIYA, deleted), /missing/);
  // Never from a phone directly.
  for (const role of ["anon", "authenticated"]) { await s.db.exec(`set role ${role}`); await assert.rejects(s.send(PRIYA, draft), /permission denied/); await s.db.exec("reset role"); }
  await s.db.close();
});

test("photos by both people stay with the purchase, and only on a draft that was sent", async () => {
  const s = await shop();
  const photo = (n: number, user: string, draft: string) => s.db.query("insert into capture_assets(id,business_id,user_id,entity_id,mode,target_type,target_id,line_id,page_id,capture_method,original_path,expected_size,expected_mime,status) values($1,$2,$3,$4,'product','draft',$5,'line',$1,'upload',$6,1,'image/jpeg','stored')", [id(n), BUSINESS, user, BRANCH, draft, `business/${BUSINESS}/capture/${id(n)}/original`]);
  const attach = (n: number, user: string, draft: string, profile: number, revision: number, earlier: number[] = []) => {
    const document = emptyPhotoProfile(id(profile), BUSINESS, `draft:${draft}:line`, "kurta"), assets = [...earlier, n];
    for (const asset of assets) document.assets.push({ asset_id: id(asset), kind: "image", origin: "store_upload", roles: ["overview"], component_ids: ["main"], asset_version: "1" });
    document.photo_selection = { active_ids: assets.map(id), main_id: id(n) }; document.revision = revision + 1;
    return s.db.query("select finalize_product_photo($1,$2,$3,$4,$5,$6,$7,$8)", [BUSINESS, user, id(n + 5000), id(n), { role: "overview", replaceId: null, makeMain: true }, document, revision,
      { id: id(n + 6000), assetIds: assets.map(id), inputKey: `key-${n}`, profileShape: { category: document.catalogue_kind, components: document.components, views: document.assets }, manifest: [] }]);
  };
  const draft = id(200); await s.save(PRIYA, draftOf(draft), 1000);
  await photo(201, PRIYA, draft); await attach(201, PRIYA, draft, 300, 0);
  await assert.rejects(photo(202, MANOJ, draft), /photo_save_unambiguous_draft/, "not while the draft is private");
  await s.send(PRIYA, draft);
  await photo(202, MANOJ, draft); await attach(202, MANOJ, draft, 300, 1, [201]);
  // Priya has left the team by the time the owner saves it.
  await s.db.query("delete from user_profiles where user_id=$1", [PRIYA]);
  const posted = draftOf(draft, (await s.rows(draft))[0].document.h, WITH_ITEM);
  await s.db.query("insert into voucher_drafts(business_id,user_id,draft_key,saved_at,document) values($1,$2,$3,5000,$4)", [BUSINESS, OMANA, keyOf(OMANA, draft), posted]); // as saving the purchase does
  await s.recorded(draft, OMANA, posted);
  assert.deepEqual((await s.db.query("select target_type,target_id from clothing_profiles where id=$1", [id(300)])).rows, [{ target_type: "product", target_id: id(5) }]);
  // Without being sent, a purchase whose photographer left still needs the owner's attention, as before.
  const own = id(210); await s.save(RAVI, draftOf(own), 1000); await photo(211, RAVI, own); await attach(211, RAVI, own, 310, 0);
  await s.db.query("delete from user_profiles where user_id=$1", [RAVI]);
  await assert.rejects(s.recorded(own, OMANA, draftOf(own, {}, WITH_ITEM)), /passport_creator_revoked/);
  await s.db.close();
});

/** Just enough of the database client to run the server's rules on plain rows. */
function rowsClient(tables: Record<string, Record<string, unknown>[]>, rpc: (name: string, args: Record<string, unknown>) => { data?: unknown; error?: { message: string } | null } = () => ({ data: null, error: { message: "no such function" } })) {
  const read = (row: Record<string, unknown>, path: string) => path.split(/->>?/).reduce<unknown>((value, key) => (value as Record<string, unknown> | undefined)?.[key], row);
  const from = (table: string) => {
    let rows = [...(tables[table] || [])], columns = "*";
    const shape = () => rows.map((row) => columns === "*" ? row : Object.fromEntries(columns.split(",").map((part) => { const [name, path] = part.includes(":") ? part.split(":") : [part, part]; return [name, read(row, path)]; })));
    const query = {
      select: (value: string) => { columns = value; return query; }, eq: (path: string, value: unknown) => { rows = rows.filter((row) => read(row, path) === value); return query; },
      in: (path: string, values: unknown[]) => { rows = rows.filter((row) => values.includes(read(row, path))); return query; }, not: (path: string) => { rows = rows.filter((row) => read(row, path) != null); return query; },
      order: () => query, limit: (count: number) => { rows = rows.slice(0, count); return query; }, maybeSingle: async () => ({ data: shape()[0] ?? null, error: null }),
      then: (done: (value: unknown) => unknown) => Promise.resolve({ data: shape(), error: null }).then(done),
    };
    return query;
  };
  return { from, rpc: async (name: string, args: Record<string, unknown>) => ({ data: null, error: null, ...rpc(name, args) }) } as never;
}
const actor = (userId: string, role: string) => ({ userId, role, businessId: BUSINESS, businessGroupId: GROUP }) as never;

test("the server's rules: who opens whose copy, and what each person's list shows", async () => {
  const saved = (user: string, draft: string, h: Record<string, unknown> = {}) => ({ business_id: BUSINESS, user_id: user, draft_key: keyOf(user, draft), document: draftOf(draft, h) });
  const mark = { sent_to_check: "2026-12-26T07:00:00Z", sent_to_check_by: "Priya", bill_no: "INV-1" };
  const tables = {
    voucher_drafts: [saved(PRIYA, "private"), saved(PRIYA, "sent", mark), saved(PRIYA, "done", mark), saved(MANOJ, "done", mark), saved(PRIYA, "deleted", mark), { ...saved(PRIYA, "elsewhere", mark), business_id: id(99) }],
    purchase_invoice_receipts: [{ business_id: BUSINESS, draft_id: "done" }], purchase_draft_discards: [{ business_id: BUSINESS, draft_id: "deleted" }],
    company_entities: [{ id: BRANCH, business_group_id: GROUP }], entity_access: [{ user_id: PRIYA, company_entity_id: BRANCH, permissions: { view: true } }, { user_id: RAVI, company_entity_id: BRANCH, permissions: { view: true } }],
  };
  const db = rowsClient(tables), priya = actor(PRIYA, "purchase"), manoj = actor(MANOJ, "manager"), omana = actor(OMANA, "owner"), ravi = actor(RAVI, "purchase"), asha = actor(ASHA, "sales");
  assert.deepEqual(await draftPeople(db, priya, "private"), [PRIYA]);
  for (const other of [manoj, omana, ravi, asha]) assert.deepEqual(await draftPeople(db, other, "private"), [], "private work stays private");
  for (const checker of [manoj, omana]) assert.deepEqual(await draftPeople(db, checker, "sent"), [PRIYA]);
  for (const other of [ravi, asha]) assert.deepEqual(await draftPeople(db, other, "sent"), []);
  assert.deepEqual(await draftPeople(db, manoj, "done"), [MANOJ, PRIYA], "their own copy first, then its author's");
  assert.deepEqual(await draftPeople(db, omana, "elsewhere"), [], "another business");

  for (const checker of [manoj, omana]) assert.equal(await copyToCheck(db, checker, keyOf(PRIYA, "sent")), PRIYA);
  for (const [who, draft] of [[manoj, "private"], [manoj, "done"], [omana, "elsewhere"], [ravi, "sent"], [asha, "sent"]] as const) assert.equal(await copyToCheck(db, who, keyOf(PRIYA, draft)), null);

  const list = async (who: never) => (await purchasesToCheck(db, who, BRANCH)).map((row) => [row.id, row.by, row.mine, row.invoice, toCheckHref(row)]);
  assert.deepEqual(await list(omana), [["sent", "Priya", false, "INV-1", `/purchase/purchase-entry?draft=sent&by=${PRIYA}`]], "not what is saved, deleted or still private");
  assert.deepEqual(await list(priya), [["sent", "Priya", true, "INV-1", "/purchase/purchase-entry?draft=sent"]]);
  assert.deepEqual(await list(ravi), []);
  assert.deepEqual(["owner", "admin", "manager", "purchase", "sales", "production", null].map(mayCheckPurchases), [true, true, true, false, false, false, false]);
});

test("a purchase is sent only when it is finished, and never before the database is ready", async () => {
  const row = { business_id: BUSINESS, user_id: PRIYA, draft_key: "k", document: { ...draftOf("draft"), conf: {}, history: [] } }, calls: string[] = [];
  const tables = { voucher_drafts: [row], company_entities: [{ id: BRANCH, business_group_id: GROUP }], entity_access: [{ user_id: PRIYA, company_entity_id: BRANCH, permissions: { view: true } }] };
  const priya = actor(PRIYA, "purchase");
  await assert.rejects(sendPurchaseToCheck(rowsClient(tables), priya, "draft", true), /database update first/);
  const ready = rowsClient(tables, (name) => { calls.push(name); return name === "purchase_to_check_version" ? { data: 1 } : { data: { sent: false } }; });
  await assert.rejects(sendPurchaseToCheck(ready, priya, "draft", true), (error: Error & { status?: number }) => error.status === 400 && /Confirm the goods physically received|supplier/i.test(error.message));
  assert.ok(!calls.includes("purchase_to_check"), "nothing is sent");
  await assert.rejects(sendPurchaseToCheck(ready, actor(RAVI, "purchase"), "draft", true), /not saved yet/);
  assert.deepEqual(await sendPurchaseToCheck(ready, priya, "draft", false), { sent: false }, "it can always be taken back");
});

// The tables these steps read, with only the columns they use.
const BASE = `create schema auth; create table auth.users(id uuid primary key); create table businesses(id uuid primary key); create table company_entities(id uuid primary key);
  create table user_profiles(user_id uuid, business_id uuid, full_name text, role text); create table products(id uuid primary key, business_group_id uuid);
  create schema storage; create table storage.buckets(id text, public boolean, file_size_limit integer);
  create table purchase_invoice_receipts(business_id uuid, business_group_id uuid, draft_id uuid, document jsonb, stage text, received_by uuid);
  create table draft_purchases(id uuid, business_id uuid, created_by uuid); create table purchase_item_code_map(business_id uuid, supplier_id uuid, supplier_item_code text, business_code text, product_id uuid);
  create table visual_product_images(id uuid primary key, business_id uuid);
  create table visual_pipeline_runs(id uuid primary key, business_id uuid, image_id uuid not null, pipeline_version text, status text, stages jsonb default '[]', error text, started_at timestamptz, completed_at timestamptz, created_at timestamptz default now());`;

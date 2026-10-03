import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { Pool } from "pg";
import {
  mergePurchaseRecords,
  type PurchaseRecord,
} from "../lib/threadflo/purchase-worklist";
async function main() {
  const url = process.env.PURCHASE_WORKFLOW_TEST_DB;
  if (
    url &&
    (!["localhost", "127.0.0.1"].includes(new URL(url).hostname) ||
      !new URL(url).pathname.startsWith("/threadflo_purchase_workflow_"))
  )
    throw Error("Use a new isolated local workflow database");
  const pool = url ? new Pool({ connectionString: url, max: 4 }) : null;
  const db: Pick<PGlite, "query" | "exec" | "close"> = pool
    ? {
        query: async (sql, params) => (await pool.query(sql, params)) as any,
        exec: async (sql) => {
          await pool.query(sql);
          return [];
        },
        close: () => pool.end(),
      }
    : new PGlite();
  const id = (n: number) =>
    `60000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  try {
    if (!pool)
      await db.exec(
        "create role anon;create role authenticated;create role service_role;",
      );
    await db.exec(`create schema auth;create table auth.users(id uuid primary key);create table businesses(id uuid primary key);create table business_groups(id uuid primary key,auth_business_id uuid);create table user_profiles(user_id uuid,business_id uuid,role text);
 create table voucher_drafts(business_id uuid,user_id uuid,draft_key text,saved_at bigint,document jsonb);create table purchase_invoice_receipts(business_id uuid,draft_id uuid,purchase_id uuid,document jsonb);create table clothing_profiles(id uuid,business_id uuid,user_id uuid,target_type text,target_id text,line_id text,document jsonb);create table capture_assets(business_id uuid,user_id uuid,target_type text,target_id text,line_id text);create table capture_runs(id uuid,profile_id uuid);create table visual_pipeline_runs(business_id uuid,capture_run_id uuid,status text,claim_token uuid,lease_until timestamptz,error text,completed_at timestamptz);
 create table products(id uuid primary key,business_group_id uuid,status text,metadata jsonb,updated_at timestamptz);create table inventory_units(product_id uuid,quantity numeric,status text);create table production_jobs(product_id uuid,workspace jsonb,status text);create table sales_visits(id uuid,status text);create table sales_visit_lines(product_id uuid,visit_id uuid,handed numeric,returned numeric,quantity numeric);create table purchase_line_items(product_id uuid);create table inventory_movements(product_id uuid);`);
    await db.exec("alter table capture_assets add column id uuid default gen_random_uuid(); alter table capture_runs add column business_id uuid, add column user_id uuid, add column mode text default 'product', add column asset_ids uuid[] default '{}', add column status text default 'queued', add column error text, add column completed_at timestamptz;");
    for (const m of [
      "042_purchase_draft_discard",
      "043_product_catalog_lifecycle",
      "044_removal_preview_performance",
    ])
      await db.exec(await readFile(`supabase/migrations/${m}.sql`, "utf8"));
    await db.exec(
      "create table purchase_entries(id uuid,business_group_id uuid,raw_ocr_payload jsonb);",
    );
    await db.query("insert into businesses values($1)", [id(1)]);
    await db.query("insert into business_groups values($1,$2)", [id(2), id(1)]);
    await db.query("insert into auth.users values($1),($2)", [id(3), id(4)]);
    await db.query(
      "insert into user_profiles values($1,$2,'owner'),($3,$2,'sales')",
      [id(3), id(1), id(4)],
    );
    const doc = (n: number) => ({
      id: id(n),
      form: "pe",
      h: { bill_no: "SAME" },
      lines: [
        { id: "a", name: "Kurta" },
        { id: "b", name: "Saree" },
      ],
    });
    for (const n of [10, 11, 12])
      await db.query("insert into voucher_drafts values($1,$2,$3,1,$4)", [
        id(1),
        id(3),
        `key-${n}`,
        doc(n),
      ]);
    const discard = (n: number, check = false, actor = id(3)) =>
      db.query<any>("select discard_purchase_draft($1,$2,$3,$4,$5) r", [
        id(1),
        actor,
        `key-${n}`,
        id(n),
        check,
      ]);
    assert.equal((await discard(10, true)).rows[0].r.eligible, true);
    await db.query("insert into capture_assets(business_id,user_id,target_type,target_id,line_id,id) values($1,$2,'draft',$3,'invoice',$4)",[id(1),id(3),id(10),id(70)]);
    await db.query("insert into capture_runs(id,business_id,user_id,mode,asset_ids) values($1,$2,$3,'invoice',$4)",[id(71),id(1),id(3),[id(70)]]);
    await discard(10);
    assert.equal((await db.query<any>('select status from capture_runs where id=$1',[id(71)])).rows[0].status,'failed');
    await assert.rejects(db.query("update capture_runs set status='completed' where id=$1",[id(71)]),/discarded/);
    await assert.rejects(db.query("insert into capture_runs(id,business_id,user_id,mode,asset_ids) values($1,$2,$3,'invoice',$4)",[id(72),id(1),id(3),[id(70)]]),/discarded/);
    assert.equal((await discard(10)).rows[0].r.discarded, true);
    await assert.rejects(
      db.query("update voucher_drafts set saved_at=2 where draft_key=$1", [
        "key-10",
      ]),
      /discarded/,
    );
    await assert.rejects(
      db.query("insert into purchase_invoice_receipts values($1,$2,$3,$4)", [
        id(1),
        id(10),
        id(21),
        doc(10),
      ]),
      /discarded/,
    );
    await assert.rejects(
      db.query("insert into capture_assets(business_id,user_id,target_type,target_id,line_id) values($1,$2,'draft',$3,'a')", [
        id(1),
        id(3),
        id(10),
      ]),
      /discarded/,
    );
    await assert.rejects(discard(11, false, id(4)), /access_denied/);
    await db.query(
      "insert into purchase_invoice_receipts values($1,$2,$3,$4)",
      [id(1), id(11), id(22), doc(11)],
    );
    await assert.rejects(discard(11), /downstream/);
    await db.query("update voucher_drafts set document=$1 where draft_key=$2", [
      { ...doc(12), lines: [{ id: "b", name: "Saree" }] },
      "key-12",
    ]);
    await assert.rejects(
      db.query("update voucher_drafts set document=$1 where draft_key=$2", [
        doc(12),
        "key-12",
      ]),
      /line_removed/,
    );
    await assert.rejects(
      db.query(
        "insert into clothing_profiles values($1,$2,$3,'draft',$4,'a','{}')",
        [id(30), id(1), id(3), id(12)],
      ),
      /line_removed/,
    );
    for (const n of [40, 41, 42])
      await db.query("insert into products values($1,$2,'active','{}',now())", [
        id(n),
        id(2),
      ]);
    const catalog = (n: number, apply = false, actor = id(3)) =>
      db.query<any>("select manage_product_catalog($1,$2,$3,$4,$5) r", [
        id(1),
        id(2),
        actor,
        id(n),
        apply,
      ]);
    assert.equal((await catalog(40)).rows[0].r.action, "discard");
    await catalog(40, true);
    await catalog(40, true);
    assert.equal(
      (
        await db.query<any>(
          "select count(*)::int n from product_catalog_events",
        )
      ).rows[0].n,
      1,
    );
    await db.query("insert into inventory_units values($1,2,'reserved')", [
      id(41),
    ]);
    assert.equal((await catalog(41, true)).rows[0].r.eligible, false);
    await db.query("insert into purchase_line_items values($1)", [id(42)]);
    assert.equal((await catalog(42)).rows[0].r.action, "archive");
    await catalog(42, true);
    await db.query("insert into inventory_units values($1,1,'in_stock')", [
      id(42),
    ]);
    assert.equal(
      (await db.query<any>("select status from products where id=$1", [id(42)]))
        .rows[0].status,
      "active",
    );
    await assert.rejects(catalog(40, true, id(4)), /access_denied/);
    await assert.rejects(
      db.query("select manage_product_catalog($1,$2,$3,$4,true)", [
        id(99),
        id(2),
        id(3),
        id(40),
      ]),
      /access_denied/,
    );
    await assert.rejects(
      db.query("insert into purchase_line_items values($1)", [id(40)]),
      /product_archived/,
    );
    for (const n of [43, 44])
      await db.query("insert into products values($1,$2,'active','{}',now())", [
        id(n),
        id(2),
      ]);
    await db.query(
      "insert into production_jobs values($1,'{}','in_progress')",
      [id(43)],
    );
    assert.equal((await catalog(43, true)).rows[0].r.eligible, false);
    await db.query("insert into sales_visits values($1,'confirmed')", [id(50)]);
    await db.query("insert into sales_visit_lines values($1,$2,0,0,1)", [
      id(44),
      id(50),
    ]);
    assert.equal((await catalog(44, true)).rows[0].r.eligible, false);
    await db.query("insert into voucher_drafts values($1,$2,$3,1,$4)", [
      id(1),
      id(3),
      "key-16",
      doc(16),
    ]);
    await db.query("insert into purchase_entries values($1,$2,$3)", [
      id(60),
      id(2),
      { voucher_document: doc(16) },
    ]);
    await assert.rejects(discard(16), /downstream/);
    const record = (n: number): PurchaseRecord => ({
      id: id(n),
      doc: doc(n) as any,
      stage: "draft",
      savedAt: n,
      href: "/",
      key: `key-${n}`,
    });
    assert.equal(
      mergePurchaseRecords([record(10), record(11)], [record(10)], []).length,
      2,
      "same invoice number is not an identity",
    );
    assert.equal(
      mergePurchaseRecords([record(10), record(11)], [], [id(10)]).length,
      1,
    );
    if (pool) {
      await db.query("insert into voucher_drafts values($1,$2,$3,1,$4)", [
        id(1),
        id(3),
        "key-15",
        doc(15),
      ]);
      const c = await pool.connect();
      try {
        await c.query("begin");
        await c.query("select discard_purchase_draft($1,$2,$3,$4,false)", [
          id(1),
          id(3),
          "key-15",
          id(15),
        ]);
        let settled = false;
        const save = db
          .query("update voucher_drafts set saved_at=99 where draft_key=$1", [
            "key-15",
          ])
          .then(
            () => {
              settled = true;
              throw Error("Stale save unexpectedly won");
            },
            (e) => {
              settled = true;
              assert.match(e.message, /discarded/);
            },
          );
        await new Promise((r) => setTimeout(r, 100));
        assert.equal(settled, false, "Concurrent save waits for discard");
        await c.query("commit");
        await save;
      } finally {
        await c.query("rollback");
        c.release();
      }
      console.log(
        "PASS independent PostgreSQL connections: discard serializes a racing save and rejects its stale write.",
      );
    }
    await db.exec(`alter table capture_assets add column mode text default 'product',add column status text default 'stored',add column original_path text,add column metadata jsonb;
      create table product_profile_bindings(business_id uuid,draft_id text,line_id text);
      create table media_assets(id uuid,storage_url text);create table product_versions(id uuid,photo_url text);`);
    await db.exec(await readFile('supabase/migrations/045_draft_photo_cleanup.sql','utf8'));
    await db.query('insert into voucher_drafts values($1,$2,$3,1,$4)',[id(1),id(3),'key-18',doc(18)]);
    for(const n of [80,81])await db.query("insert into capture_assets(business_id,user_id,target_type,target_id,line_id,id,original_path,metadata) values($1,$2,'draft',$3,'a',$4,$5,'{}')",[id(1),id(3),id(18),id(n),`business/${id(1)}/capture/${id(n)}/original`]);
    await db.query("insert into clothing_profiles values($1,$2,$3,'product',$4,'main',$5)",[id(90),id(1),id(3),id(41),{assets:[{asset_id:id(81)}]}]);
    await discard(18);
    const cleanup=await db.query<any>('select prepare_discard_photo_cleanup($1,$2,$3) r',[id(1),id(3),id(18)]);
    assert.equal(cleanup.rows[0].r.photos,1,'Shared photo is retained');
    assert.equal((await db.query<any>('select removal_requested_at from capture_assets where id=$1',[id(81)])).rows[0].removal_requested_at,null);
    await assert.rejects(db.query("insert into clothing_profiles values($1,$2,$3,'product',$4,'main',$5)",[id(91),id(1),id(3),id(41),{assets:[{asset_id:id(80)}]}]),/photo_removal_requested/);
    await assert.rejects(db.query('select prepare_discard_photo_cleanup($1,$2,$3)',[id(1),id(4),id(18)]),/discard_required/);
    assert.equal((await db.query<any>('select prepare_discard_photo_cleanup($1,$2,$3) r',[id(1),id(3),id(18)])).rows[0].r.photos,1);
    console.log(
      "PASS isolated PGlite: discard/replay, stale-save/receipt/capture fencing, removed-line fencing, role denial, unused/history/active-stock catalogue eligibility, returned stock visibility; canonical record deduplication.",
    );
  } finally {
    await db.close();
  }
}
void main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});

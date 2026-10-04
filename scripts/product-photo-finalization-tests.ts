import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { Pool } from "pg";
import { emptyPhotoProfile } from "../lib/server/product-photo-finalization";
async function main() {
  const url = process.env.PRODUCT_PHOTO_TEST_DATABASE_URL;
  if (
    url &&
    (!["127.0.0.1", "localhost"].includes(new URL(url).hostname) ||
      !new URL(url).pathname.startsWith("/threadflo_photo_isolated_"))
  )
    throw Error("A new isolated local photo-test database is required");
  const pool = url
    ? new Pool({ connectionString: url, max: 4, query_timeout: 10000 })
    : null;
  const db: Pick<PGlite, "exec" | "query" | "close"> = pool
    ? {
        exec: async (sql) => {
          await pool.query(sql);
          return [];
        },
        query: async (sql, params) => (await pool.query(sql, params)) as any,
        close: () => pool.end(),
      }
    : new PGlite();
  const id = (n: number) =>
    `50000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  try {
    if (!pool)
      await db.exec(
        "create role anon;create role authenticated;create role service_role bypassrls;",
      );
    await db.exec(
      `create schema auth;create table auth.users(id uuid primary key);create table businesses(id uuid primary key);create table company_entities(id uuid primary key);create table user_profiles(user_id uuid,business_id uuid,role text);create schema storage;create table storage.buckets(id text,public boolean,file_size_limit integer);create table products(id uuid primary key,business_group_id uuid);create table purchase_invoice_receipts(business_id uuid,business_group_id uuid,document jsonb,stage text,received_by uuid);create table visual_product_images(id uuid primary key,business_id uuid);create table visual_pipeline_runs(id uuid primary key,business_id uuid,image_id uuid not null,pipeline_version text,status text,stages jsonb default '[]',error text,started_at timestamptz,completed_at timestamptz,created_at timestamptz default now());`,
    );
    await db.exec('create table purchase_item_code_map(business_id uuid,supplier_id uuid,supplier_item_code text,business_code text,product_id uuid);');
    for (const file of [
      "028_voucher_drafts",
      "030_smart_capture_v2",
      "031_garment_worker_leases",
      "038_shared_product_passport",
      "040_product_photo_finalization",
      "041_product_worker_readiness",
      "047_nonblocking_purchase_photos",
    ])
      await db.exec(await readFile(`supabase/migrations/${file}.sql`, "utf8"));
    await db.query("insert into businesses values($1)", [id(1)]);
    await db.query("insert into auth.users values($1),($2)", [id(2), id(3)]);
    await db.query("insert into user_profiles values($1,$2,$3),($4,$2,$5)", [
      id(2),
      id(1),
      "purchase",
      id(3),
      "manager",
    ]);
    await db.query("insert into company_entities values($1)", [id(4)]);
    await db.query("insert into products values($1,$2),($3,$2)", [
      id(5),
      id(6),
      id(7),
    ]);
    const doc = (draft: string, pid = "") => ({
      id: draft,
      h: { company_entity_id: id(4) },
      lines: [{ id: "line", pid, itemMasterId: "master",photoUploadId:draft==='before'?id(12):draft==='after'?id(22):undefined }],
    });
    const source = async (n: number, draft: string) => {
      await db.query("insert into voucher_drafts values($1,$2,$3,1,$4,now())", [
        id(1),
        id(2),
        draft,
        doc(draft),
      ]);
      await db.query(
        "insert into capture_assets(id,business_id,user_id,entity_id,mode,target_type,target_id,line_id,page_id,capture_method,original_path,expected_size,expected_mime,status) values($1,$2,$3,$4,'product','draft',$5,'line',$1,'upload',$5,5,'image/png','stored')",
        [id(n), id(1), id(2), id(4), draft],
      );
    };
    const args = (n: number, draft: string): unknown[] => {
      const p = emptyPhotoProfile(
        id(n + 1),
        id(1),
        `draft:${draft}:line`,
        "kurta",
      );
      p.assets.push({
        asset_id: id(n),
        kind: "image",
        origin: "store_upload",
        roles: ["overview"],
        component_ids: ["main"],
        asset_version: "1",
      });
      p.photo_selection = { active_ids: [id(n)], main_id: id(n) };
      return [
        id(1),
        id(2),
        id(n + 2),
        id(n),
        { role: "overview", replaceId: null, makeMain: false },
        p,
        0,
        {
          id: id(n + 3),
          assetIds: [id(n)],
          inputKey: `key-${n}`,
          profileShape: {
            category: p.catalogue_kind,
            components: p.components,
            views: p.assets,
          },
          manifest: [],
        },
      ];
    };
    const call = (a: unknown[]) =>
      db.query<any>(
        "select finalize_product_photo($1,$2,$3,$4,$5,$6,$7,$8) result",
        a,
      );
    await source(10, "before");
    const first = args(10, "before");
    await call(first);
    const replay = await call(first);
    assert.equal(replay.rows[0].result.replay, true);
    await assert.rejects(
      call(first.map((v, i) => (i === 4 ? { role: "back" } : v))),
      /operation_conflict/,
    );
    assert.equal(
      (await db.query<any>("select count(*)::int n from visual_pipeline_runs"))
        .rows[0].n,
      1,
    );
    await db.query(
      "insert into purchase_invoice_receipts values($1,$2,$3,'received',$4)",
      [id(1), id(6), doc("before", id(5)), id(3)],
    );
    assert.equal(
      (
        await db.query<any>(
          "select target_id from clothing_profiles where id=$1",
          [id(11)],
        )
      ).rows[0].target_id,
      id(5),
    );
    await source(20, "after");
    await db.query(
      "insert into purchase_invoice_receipts values($1,$2,$3,'posted',$4)",
      [id(1), id(6), doc("after", id(7)), id(3)],
    );
    await call(args(20, "after"));
    for(const [draft,asset] of [['before',id(10)],['after',id(20)]]){
      const saved=(await db.query<any>("select document from purchase_invoice_receipts where document->>'id'=$1",[draft])).rows[0].document;
      assert.equal(saved.lines[0].photo,`/api/capture/assets/${asset}`);
      assert.equal(saved.lines[0].visualUploadStatus,'stored');
      assert.equal(saved.lines[0].itemMasterId,'master');
    }
    assert.equal(
      (
        await db.query<any>(
          "select target_id from clothing_profiles where id=$1",
          [id(21)],
        )
      ).rows[0].target_id,
      id(7),
    );
    await source(30, "removed");
    await db.query(
      "update voucher_drafts set document=jsonb_set(document,'{lines}','[]') where draft_key='removed'",
    );
    await assert.rejects(call(args(30, "removed")), /save_draft/);
    await source(40, "remapped");
    await db.query(
      "insert into purchase_invoice_receipts values($1,$2,$3,'received',$4)",
      [
        id(1),
        id(6),
        {
          ...doc("remapped", id(7)),
          lines: [{ id: "line", pid: id(7), itemMasterId: "different" }],
        },
        id(3),
      ],
    );
    await assert.rejects(call(args(40, "remapped")), /remapped/);
    await source(50, "wrong-user");
    const other = args(50, "wrong-user");
    other[1] = id(3);
    await assert.rejects(call(other), /not_owned/);
    // Queue insertion failure rolls back profile/association, not the stored asset.
    await source(60, "queue-fail");
    const bad = args(60, "queue-fail");
    (bad[7] as any).id = "not-uuid";
    await assert.rejects(call(bad));
    assert.equal(
      (
        await db.query<any>(
          "select count(*)::int n from clothing_profiles where id=$1",
          [id(61)],
        )
      ).rows[0].n,
      0,
    );
    assert.equal(
      (
        await db.query<any>("select status from capture_assets where id=$1", [
          id(60),
        ])
      ).rows[0].status,
      "stored",
    );
    await source(70, "remapped-before-finalize");
    await db.query(
      "update voucher_drafts set document=jsonb_set(document,'{lines,0,itemMasterId}','\"changed\"') where draft_key='remapped-before-finalize'",
    );
    await assert.rejects(
      call(args(70, "remapped-before-finalize")),
      /remapped/,
    );
    await source(80, "revoked");
    await db.query("update user_profiles set role='sales' where user_id=$1", [
      id(2),
    ]);
    await assert.rejects(call(args(80, "revoked")), /revoked/);
    await db.query(
      "update user_profiles set role='purchase' where user_id=$1",
      [id(2)],
    );
    if (pool) {
      for (const receiptFirst of [true, false]) {
        const n = receiptFirst ? 100 : 110,
          draft = `race-${n}`;
        await source(n, draft);
        await db.query("insert into products values($1,$2)", [
          id(n + 5),
          id(6),
        ]);
        const client = await pool.connect();
        await client.query("begin");
        const insert =
            "insert into purchase_invoice_receipts values($1,$2,$3,'received',$4)",
          receiptArgs = [id(1), id(6), doc(draft, id(n + 5)), id(3)];
        const sql = "select finalize_product_photo($1,$2,$3,$4,$5,$6,$7,$8)";
        try {
          await client.query(
            receiptFirst ? insert : sql,
            receiptFirst ? receiptArgs : args(n, draft),
          );
          let finished = false;
          const competing = pool
            .query(
              receiptFirst ? sql : insert,
              receiptFirst ? args(n, draft) : receiptArgs,
            )
            .then(() => {
              finished = true;
            });
          await new Promise((r) => setTimeout(r, 100));
          assert.equal(
            finished,
            false,
            "Other connection must wait for the identity transaction",
          );
          await client.query("commit");
          await competing;
          assert.equal(
            (
              await db.query<any>(
                "select target_id from clothing_profiles where id=$1",
                [id(n + 1)],
              )
            ).rows[0].target_id,
            id(n + 5),
          );
        } finally {
          await client.query("rollback");
          client.release();
        }
      }
      console.log(
        "PASS two independent PostgreSQL connections: receipt-first and finalization-first races serialize and bind the exact product.",
      );
    }
    // Standalone Item Master captures remain private; they need no fabricated voucher.
    const itemLine=id(901),itemTarget=`item:${itemLine}`;
    await db.query("insert into capture_assets(id,business_id,user_id,entity_id,mode,target_type,target_id,line_id,page_id,capture_method,original_path,expected_size,expected_mime,status) values($1,$2,$3,$4,'product','draft',$5,$6,$1,'upload',$5,5,'image/png','stored')",[id(900),id(1),id(2),id(4),itemTarget,itemLine]);
    const standalone=args(900,itemTarget);
    (standalone[5] as ReturnType<typeof emptyPhotoProfile>).subject.item_id=`draft:${itemTarget}:${itemLine}`;
    await call(standalone);
    const pendingItem=(await db.query<any>('select target_type,target_id,user_id from clothing_profiles where id=$1',[id(901)])).rows[0];
    assert.equal(pendingItem.target_type,'draft');assert.equal(pendingItem.target_id,itemTarget);assert.equal(pendingItem.user_id,id(2));
    assert.equal((await call(standalone)).rows[0].result.replay,true);
    const job=(await db.query<any>('select id from visual_pipeline_runs where capture_run_id=$1',[id(13)])).rows[0].id;
    await db.query("update visual_pipeline_runs set status='needs_review',attempts=1,stages='[{\"id\":\"semantic_attributes\",\"status\":\"failed\"}]',output='{\"retained\":true}' where id=$1",[job]);
    assert.equal((await db.query<any>('select retry_garment_job($1,$2) ok',[id(1),job])).rows[0].ok,true);
    const retried=(await db.query<any>('select attempts,output from visual_pipeline_runs where id=$1',[job])).rows[0];
    assert.equal(retried.attempts,1);assert.equal(retried.output.retained,true);
    assert.equal((await db.query<any>('select retry_garment_job($1,$2) ok',[id(1),job])).rows[0].ok,false);
    assert.equal((await db.query<any>('select product_capture_readiness() as ready')).rows[0].ready.schema.finalization,true);
    for (const role of ["anon", "authenticated"]) {
      if (pool) {
        const client = await pool.connect();
        try {
          await client.query(`set role ${role}`);
          await assert.rejects(
            client.query(
              "select finalize_product_photo($1,$2,$3,$4,$5,$6,$7,$8)",
              first,
            ),
            /permission denied/,
          );
        } finally {
          await client.query("reset role");
          client.release();
        }
      } else {
        await db.exec(`set role ${role}`);
        await assert.rejects(call(first), /permission denied/);
        await db.exec("reset role");
      }
    }
    console.log(
      "PASS real isolated PostgreSQL: atomic attachment + existing queue; replay/conflict; before/after receipt; employee capture/manager binding without browser profile ID; removed/remapped lines; wrong creator; rollback retains storage; RPC privileges.",
    );
  } finally {
    await db.close();
  }
}
void main().catch((e) => {
  console.error(e.message, e.where);
  process.exitCode = 1;
});

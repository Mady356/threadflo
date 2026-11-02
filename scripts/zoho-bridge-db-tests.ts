import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
const url = process.env.THREADFLO_ZOHO_TEST_DATABASE_URL;
if (
  !url ||
  process.env.NODE_ENV === "production" ||
  !["127.0.0.1", "localhost"].includes(new URL(url).hostname) ||
  !/^\/threadflo_zoho_isolated_[a-z0-9_]+$/.test(new URL(url).pathname)
)
  throw Error("An explicit isolated loopback Zoho database is required");
const db = new Pool({ connectionString: url, max: 4 });
const id = (n: number) =>
  `88110000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const business = id(1),
  group = id(2),
  owner = id(3),
  branch = id(4),
  foreignBranch = id(5),
  customer = id(6),
  supplier = id(7),
  product = id(8),
  location = id(9),
  connection = id(10),
  historical = id(11),
  sale = id(12),
  purchase = id(13),
  saleEntry = id(14),
  otherBusiness = id(15);
const one = async (sql: string, args: any[] = []) =>
  (await db.query(sql, args)).rows[0];
async function main() {
  assert.match(
    (await one("select current_database() n")).n,
    /^threadflo_zoho_isolated_/,
  );
  await db.query("insert into businesses(id,name) values($1,$2),($3,$4)", [
    business,
    "Isolated Zoho test business",
    otherBusiness,
    "Foreign fixture",
  ]);
  await db.query(
    "insert into business_groups(id,name,auth_business_id,is_demo) values($1,$2,$3,false)",
    [group, "Isolated Zoho test group", business],
  );
  await db.query("insert into auth.users(id,email) values($1,$2)", [
    owner,
    "zoho-fixture@example.invalid",
  ]);
  await db.query(
    "insert into users(id,name,role) values($1,'Fixture owner','owner')",
    [owner],
  );
  await db.query(
    "insert into user_profiles(user_id,business_id,role,full_name) values($1,$2,'owner','Fixture owner')",
    [owner, business],
  );
  await db.query(
    "insert into company_entities(id,name,business_group_id) values($1,'Approved fixture branch',$3),($2,'Other fixture branch',$3)",
    [branch, foreignBranch, group],
  );
  await db.query(
    "insert into inventory_locations(id,name,company_entity_id,business_group_id) values($1,'Fixture location',$2,$3)",
    [location, branch, group],
  );
  await db.query(
    "insert into customers(id,name,business_group_id) values($1,'Fixture customer',$2)",
    [customer, group],
  );
  await db.query(
    "insert into external_parties(id,name,party_type,business_group_id) values($1,'Fixture supplier','supplier',$2)",
    [supplier, group],
  );
  await db.query(
    "insert into products(id,sku,internal_code,title,status,business_group_id) values($1,'UNCHANGED-SKU','UNCHANGED-CODE','Fixture item','active',$2)",
    [product, group],
  );
  await db.query(
    "insert into inventory_units(id,product_id,sku,barcode,status,quantity,location_id,company_entity_id,metadata) values($1,$2,'UNCHANGED-CODE','UNCHANGED-BARCODE','in_stock',1,$3,$4,'{\"unit\":\"pcs\"}')",
    [id(29), product, location, branch],
  );
  await db.query(
    "insert into accounting_connections(id,business_id,provider,status,provider_organization_id,provider_organization_name,api_domain) values($1,$2,'zoho_books','connected','100','Fixture books','https://www.zohoapis.in')",
    [connection, business],
  );
  const visit = async (n: string, entity = branch) =>
    db.query(
      "insert into sales_visits(id,business_id,business_group_id,company_entity_id,location_id,customer_id,created_by,document,status,total) values($1,$2,$3,$4,$5,$6,$7,$8,'confirmed',210)",
      [
        n,
        business,
        group,
        entity,
        location,
        customer,
        owner,
        {
          id: n,
          document: {
            form: "si",
            h: {
              company_entity_id: entity,
              godown: location,
              date: "2026-10-01",
            },
            lines: [],
          },
        },
      ],
    );
  await visit(historical);
  assert.equal(
    Number((await one("select count(*) n from bridge_cloud_outbox")).n),
    0,
  );
  const configure = (enabled = true) =>
    one("select bridge_cloud_configure($1,$2,$3,$4,$5,$6) r", [
      business,
      owner,
      connection,
      branch,
      enabled,
      enabled,
    ]);
  await configure();
  assert.equal(
    Number((await one("select count(*) n from bridge_cloud_outbox")).n),
    0,
    "Enabling never backfills existing transactions",
  );
  await visit(sale);
  await db.query("update sales_visits set status='confirmed' where id=$1", [
    sale,
  ]);
  assert.equal(
    Number(
      (
        await one(
          "select count(*) n from bridge_cloud_outbox where kind='sale' and record_id=$1",
          [sale],
        )
      ).n,
    ),
    1,
  );
  await visit(id(17), foreignBranch);
  assert.equal(
    Number(
      (
        await one(
          "select count(*) n from bridge_cloud_outbox where record_id=$1",
          [id(17)],
        )
      ).n,
    ),
    0,
    "Capture is branch scoped",
  );
  await db.query(
    "insert into purchase_entries(id,business_group_id,company_entity_id,supplier_id,invoice_number,invoice_date,status,total) values($1,$2,$3,$4,'EXISTING-PURCHASE','2026-10-01','confirmed',210)",
    [purchase, group, branch, supplier],
  );
  await db.query(
    "insert into purchase_invoice_receipts(business_id,draft_id,business_group_id,purchase_id,document,line_ids,stage,received_by) values($1,$2,$3,$4,'{}','[]','posted',$5)",
    [business, id(18), group, purchase, owner],
  );
  assert.equal(
    Number(
      (
        await one(
          "select count(*) n from bridge_cloud_outbox where kind='purchase'",
          [],
        )
      ).n,
    ),
    1,
  );
  for (const kind of [
    "receipt",
    "refund",
    "supplier_payment",
    "sales_return",
    "purchase_return",
  ]) {
    const record = randomUUID();
    for (let i = 0; i < 2; i++)
      await db.query("select bridge_capture_financial($1,$2,$3,$4,$5)", [
        business,
        branch,
        kind,
        record,
        { date: "2026-10-01", record: { visit_id: sale } },
      ]);
    assert.equal(
      Number(
        (
          await one(
            "select count(*) n from bridge_cloud_outbox where kind=$1 and record_id=$2",
            [kind, record],
          )
        ).n,
      ),
      1,
    );
  }
  assert.equal(
    Number((await one("select count(*) n from bridge_financial_outbox")).n),
    0,
    "No phantom Tally device or connection is created",
  );
  const immutable = JSON.stringify(
    (
      await db.query(
        "select id,sku,barcode,quantity,status,metadata from inventory_units order by id",
      )
    ).rows,
  );
  // Two independent database sessions cannot claim work for the same organization concurrently.
  const claimed = await Promise.all([
    db.query("select * from bridge_cloud_claim(5,$1)", [business]),
    db.query("select * from bridge_cloud_claim(5,$1)", [business]),
  ]);
  const jobs = claimed.flatMap((r) => r.rows);
  assert.equal(jobs.length, 1);
  const job = jobs[0];
  assert.equal(
    (
      await one("select bridge_cloud_begin_write($1,$2,$3,$4,$5) r", [
        business,
        job.id,
        job.claim_token,
        "stable-operation",
        "same-hash",
      ])
    ).r,
    true,
  );
  assert.equal(
    (
      await one("select bridge_cloud_begin_write($1,$2,$3,$4,$5) r", [
        business,
        job.id,
        job.claim_token,
        "stable-operation",
        "same-hash",
      ])
    ).r,
    false,
  );
  await assert.rejects(
    db.query("select bridge_cloud_begin_write($1,$2,$3,$4,$5)", [
      business,
      job.id,
      job.claim_token,
      "stable-operation",
      "changed-hash",
    ]),
    /conflict/,
  );
  await assert.rejects(
    db.query("select bridge_cloud_begin_write($1,$2,$3,$4,$5)", [
      otherBusiness,
      job.id,
      job.claim_token,
      "other-business",
      "same-hash",
    ]),
    /lease_or_approval/,
  );
  await configure(false);
  await assert.rejects(
    db.query("select bridge_cloud_begin_write($1,$2,$3,$4,$5)", [
      business,
      job.id,
      job.claim_token,
      "paused-write",
      "same-hash",
    ]),
    /lease_or_approval/,
  );
  assert.equal(
    (await db.query("select * from bridge_cloud_claim(5,$1)", [business])).rows
      .length,
    0,
  );
  await configure();
  await db.query(
    "update bridge_cloud_outbox set claimed_at=now()-interval '11 minutes' where id=$1",
    [job.id],
  );
  await db.query("select * from bridge_cloud_claim(1,$1)", [business]);
  assert.equal(
    (await one("select status from bridge_cloud_outbox where id=$1", [job.id]))
      .status,
    "uncertain",
  );
  assert.equal(
    (
      await one(
        "select status from bridge_cloud_operations where operation_key=$1",
        ["stable-operation"],
      )
    ).status,
    "submitting",
  );
  // Role revocation takes effect on both capture and claim.
  await db.query(
    "update bridge_cloud_outbox set status='completed',claim_token=null where status='processing'",
  );
  await db.query("update user_profiles set role='viewer' where user_id=$1", [
    owner,
  ]);
  assert.equal(
    (await db.query("select * from bridge_cloud_claim(5,$1)", [business])).rows
      .length,
    0,
  );
  const count = Number(
    (await one("select count(*) n from bridge_cloud_outbox")).n,
  );
  await visit(id(19));
  assert.equal(
    Number((await one("select count(*) n from bridge_cloud_outbox")).n),
    count,
  );
  await assert.rejects(configure(), /owner_required/);
  await db.query("update user_profiles set role='owner' where user_id=$1", [
    owner,
  ]);
  await assert.rejects(
    db.query(
      "update accounting_connections set provider_organization_id='999' where id=$1",
      [connection],
    ),
    /organization_has_history/,
  );
  await assert.rejects(
    db.query(
      "update accounting_connections set api_domain='https://www.zohoapis.com' where id=$1",
      [connection],
    ),
    /organization_has_history/,
  );
  await assert.rejects(
    db.query("select bridge_cloud_configure($1,$2,$3,$4,true,true)", [
      business,
      owner,
      connection,
      foreignBranch,
    ]),
    /scope_locked/,
  );
  // Reviewed links are immutable; concurrent attempts cannot attach one remote item twice.
  await db.query("select bridge_cloud_save_link($1,$2,$3,$4,$5,$6)", [
    business,
    owner,
    connection,
    "customer",
    customer,
    "101",
  ]);
  await assert.rejects(
    db.query("select bridge_cloud_save_link($1,$2,$3,$4,$5,$6)", [
      business,
      owner,
      connection,
      "customer",
      customer,
      "999",
    ]),
    /identity_conflict/,
  );
  assert.equal(
    (
      await one(
        "select enabled from bridge_cloud_settings where connection_id=$1",
        [connection],
      )
    ).enabled,
    false,
    "Mapping edits pause automation atomically",
  );
  const product2 = id(20);
  await db.query(
    "insert into products(id,sku,title,status,business_group_id) values($1,'SECOND-FIXTURE','Other fixture item','active',$2)",
    [product2, group],
  );
  const links = await Promise.allSettled([
    db.query("select bridge_cloud_save_link($1,$2,$3,$4,$5,$6)", [
      business,
      owner,
      connection,
      "item",
      product,
      "301",
    ]),
    db.query("select bridge_cloud_save_link($1,$2,$3,$4,$5,$6)", [
      business,
      owner,
      connection,
      "item",
      product2,
      "301",
    ]),
  ]);
  assert.equal(links.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(
    Number(
      (
        await one(
          "select count(*) n from accounting_entity_links where connection_id=$1 and remote_entity_id='301'",
          [connection],
        )
      ).n,
    ),
    1,
  );
  await assert.rejects(
    db.query("select bridge_cloud_save_link($1,$2,$3,$4,$5,$6)", [
      otherBusiness,
      owner,
      connection,
      "item",
      product,
      "302",
    ]),
    /owner_required/,
  );
  await db.query("select bridge_cloud_save_mapping($1,$2,$3,$4,$5,$6,$7)", [
    business,
    owner,
    connection,
    "account",
    "payment:Cash",
    "203",
    "Fixture cash",
  ]);
  // Incoming payment applies one existing amount once, without entering either export queue.
  await db.query(
    "update bridge_cloud_outbox set status='completed',claim_token=null",
  );
  await db.query(
    "insert into sale_entries(id,business_group_id,company_entity_id,customer_id,invoice_number,sale_date,total,status) values($1,$2,$3,$4,'EXISTING-SALE','2026-10-01',210,'confirmed')",
    [saleEntry, group, branch, customer],
  );
  await db.query("update sales_visits set sale_id=$1 where id=$2", [
    saleEntry,
    sale,
  ]);
  // A reviewed historical invoice is linked in place, with its original reference.
  await db.query(
    "select bridge_cloud_save_link($1,$2,$3,'sales_invoice',$4,'901','SHOP-ORIGINAL')",
    [business, owner, connection, saleEntry],
  );
  await db.query(
    "select bridge_cloud_save_link($1,$2,$3,'sales_invoice',$4,'901','SHOP-ORIGINAL')",
    [business, owner, connection, saleEntry],
  );
  assert.equal(
    (
      await one(
        "select remote_reference from accounting_entity_links where connection_id=$1 and local_entity_type='sales_invoice' and local_entity_id=$2",
        [connection, saleEntry],
      )
    ).remote_reference,
    "SHOP-ORIGINAL",
  );
  await assert.rejects(
    db.query(
      "select bridge_cloud_save_link($1,$2,$3,'sales_invoice',$4,'902','DIFFERENT')",
      [business, owner, connection, saleEntry],
    ),
    /identity_conflict/,
  );
  const wrongBranchSale = id(28);
  await db.query(
    "insert into sale_entries(id,business_group_id,company_entity_id,customer_id,invoice_number,sale_date,total,status) values($1,$2,$3,$4,'FOREIGN-BRANCH','2026-10-01',210,'confirmed')",
    [wrongBranchSale, group, foreignBranch, customer],
  );
  await assert.rejects(
    db.query(
      "select bridge_cloud_save_link($1,$2,$3,'sales_invoice',$4,'903','FOREIGN')",
      [business, owner, connection, wrongBranchSale],
    ),
    /local_identity_not_authorised/,
  );
  const evidence = id(21);
  await db.query(
    "insert into bridge_cloud_receipt_evidence(id,business_id,connection_id,organization_id,payment_id,invoice_id,customer_id,account_id,amount,payment_date,source_hash,evidence) values($1,$2,$3,'100','800','901','101','203',50,'2026-10-01','stable-proof','{}')",
    [evidence, business, connection],
  );
  const beforeCount = Number(
    (await one("select count(*) n from bridge_cloud_outbox")).n,
  );
  const applied = await one(
    "select bridge_cloud_apply_receipt($1,$2,$3,$4,0) r",
    [business, owner, evidence, "Cash"],
  );
  assert.equal(applied.r.status, "applied");
  assert.equal(
    (
      await one("select bridge_cloud_apply_receipt($1,$2,$3,$4,0) r", [
        business,
        owner,
        evidence,
        "Cash",
      ])
    ).r.status,
    "applied",
  );
  assert.equal(
    Number(
      (await one("select paid from sales_visits where id=$1", [sale])).paid,
    ),
    50,
  );
  assert.equal(
    Number(
      (
        await one("select count(*) n from sales_receipts where event_id=$1", [
          evidence,
        ])
      ).n,
    ),
    1,
  );
  assert.equal(
    Number((await one("select count(*) n from bridge_cloud_outbox")).n),
    beforeCount,
    "Imported payment is not echoed to cloud",
  );
  assert.equal(
    Number((await one("select count(*) n from bridge_financial_outbox")).n),
    0,
    "Imported payment is not echoed to Tally",
  );
  assert.equal(
    Number(
      (
        await one(
          "select count(*) n from accounting_transactions where gst_fields->>'receipt_event'=$1",
          [evidence],
        )
      ).n,
    ),
    1,
  );
  assert.equal(
    JSON.stringify(
      (
        await db.query(
          "select id,sku,barcode,quantity,status,metadata from inventory_units order by id",
        )
      ).rows,
    ),
    immutable,
    "Accounting never changes exact stock or barcodes",
  );
  for (const fn of [
    "bridge_cloud_claim(integer,uuid)",
    "bridge_cloud_begin_write(uuid,uuid,uuid,text,text)",
    "bridge_cloud_apply_receipt(uuid,uuid,uuid,text,integer)",
    "bridge_cloud_configure(uuid,uuid,uuid,uuid,boolean,boolean)",
  ]) {
    assert.equal(
      (
        await one(
          "select has_function_privilege('authenticated',$1,'execute') allowed",
          [fn],
        )
      ).allowed,
      false,
    );
    assert.equal(
      (
        await one(
          "select has_function_privilege('anon',$1,'execute') allowed",
          [fn],
        )
      ).allowed,
      false,
    );
  }
  console.log(
    "PASS PostgreSQL: transactional sale/purchase/financial capture, no backfill, replay, concurrent claim and identity fences, scope and role revocation, pause, crash uncertainty, immutable organization, one inbound receipt/accounting row, no echo and unchanged stock/codes/barcodes",
  );
}
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.end());

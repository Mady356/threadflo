/** Real disposable PostgreSQL, synthetic merchants only. No provider/merchant credentials. */
import { Pool } from "pg";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  evidenceHash,
  tallyHistory,
  type HistoryRecord,
} from "../lib/bridge/migration/history";
const url = process.env.THREADFLO_MIGRATION_TEST_DATABASE_URL;
if (
  !url ||
  process.env.NODE_ENV === "production" ||
  !["localhost", "127.0.0.1"].includes(new URL(url).hostname) ||
  !/^\/threadflo_(?:intelligence_redesign_test|migration_isolated_[a-z0-9_]+)$/.test(
    new URL(url).pathname,
  )
)
  throw Error(
    "An explicit isolated loopback migration test database is required",
  );
const db = new Pool({ connectionString: url, max: 8 });
const one = async (sql: string, args: any[] = []) =>
  (await db.query(sql, args)).rows[0];
const rpc = async (name: string, args: Record<string, any>) =>
  (
    await one(
      `select ${name}(${Object.keys(args)
        .map((k, i) => `${k}=>$${i + 1}`)
        .join(",")}) r`,
      Object.values(args),
    )
  ).r;
let assertions = 0;
const equal = (a: unknown, b: unknown, note: string) => {
  assert.deepEqual(a, b, note);
  assertions++;
};
const rejects = async (call: Promise<unknown>, pattern: RegExp) => {
  await assert.rejects(call, pattern);
  assertions++;
};
async function merchant(formal: boolean) {
  const b = randomUUID(),
    u = randomUUID(),
    entity = randomUUID(),
    location = randomUUID(),
    product = randomUUID(),
    fabric = randomUUID(),
    customer = randomUUID();
  await db.query("insert into businesses(id,name) values($1,$2)", [
    b,
    `Synthetic BRG007 ${formal ? "A" : "B"}`,
  ]);
  equal(await rpc("bridge_migration_enabled", {p_business:b}), false, "Existing businesses have no enrollment by default");
  await rejects(rpc("bridge_migration_owner", {p_business:b,p_actor:u}), /source_migration_disabled/);
  await db.query("insert into bridge_migration_enrollments(business_id) values ($1)", [b]);
  await db.query("insert into auth.users(id,email) values($1,$2)", [
    u,
    `${u}@example.invalid`,
  ]);
  await db.query(
    "insert into users(id,name,role) values($1,'Synthetic owner','owner')",
    [u],
  );
  await db.query(
    "insert into user_profiles(user_id,business_id,role,full_name) values($1,$2,'owner','Synthetic owner')",
    [u, b],
  );
  await db.query(
    "insert into business_groups(id,name,auth_business_id,is_demo) values($1,'Synthetic BRG007',$1,false)",
    [b],
  );
  await db.query(
    "insert into company_entities(id,business_group_id,name) values($1,$2,'Synthetic branch')",
    [entity, b],
  );
  await db.query(
    "insert into inventory_locations(id,business_group_id,company_entity_id,name,location_type) values($1,$2,$3,'Synthetic store','store')",
    [location, b, entity],
  );
  await db.query(
    "insert into customers(id,business_group_id,name) values($1,$2,'Customer')",
    [customer, b],
  );
  for (const [id, type] of [
    [product, "garment"],
    [fabric, "fabric"],
  ])
    await db.query(
      "insert into products(id,business_group_id,current_entity_id,sku,title,status,product_type,metadata) values($1,$2,$3,$5,$4,'active',$4,'{}')",
      [id, b, entity, type, id],
    );
  const device = (
    await one(
      "insert into bridge_devices(business_id,name,secret_hash) values($1,'Synthetic fixture','none') returning id",
      [b],
    )
  ).id;
  const c = await one(
    "insert into erp_connections(business_id,provider,display_name,connection_mode,device_id,config) values($1,'tally','Synthetic fixture','bridge_local_http',$2,$3) returning *",
    [
      b,
      device,
      { company: "Synthetic BRG007", companyGuid: b, expectedCompanyGuid: b },
    ],
  );
  const scope = (
    await one(
      "select bridge_connection_scope(c)::text s from erp_connections c where id=$1",
      [c.id],
    )
  ).s;
  const company = await rpc("bridge_migration_company", {
    p_business: b,
    p_actor: u,
    p_connection: c.id,
    p_provider: "tally",
  });
  const row = (dataset: any, sourceId: string, data: Record<string, any>) =>
    tallyHistory(dataset, {
      sourceId,
      version: "1",
      masterId: 1,
      name: data.NAME || data.VOUCHERNUMBER || sourceId,
      data: { GUID: sourceId, ALTERID: "1", ...data },
    });
  const invoice = (
    id: string,
    ref: string,
    kind = "Sales",
    party = "Customer",
  ) =>
    row("vouchers", id, {
      NAME: ref,
      VOUCHERNUMBER: ref,
      VOUCHERTYPENAME: kind,
      DATE: "20261001",
      PARTYLEDGERNAME: party,
      "ALLLEDGERENTRIES.LIST": [
        {
          LEDGERNAME: party,
          AMOUNT: kind === "Sales" ? "-50000.00" : "50000.00",
          "BILLALLOCATIONS.LIST": [
            { NAME: ref, BILLTYPE: "New Ref", AMOUNT: "50000.00" },
          ],
        },
        { LEDGERNAME: kind, AMOUNT: "50000.00" },
      ],
    });
  const history = [
    row("company", b, { NAME: "Synthetic BRG007" }),
    row("ledgers", "customer", { NAME: "Customer", PARENT: "Sundry Debtors" }),
    row("ledgers", "supplier", {
      NAME: "Supplier",
      PARENT: "Sundry Creditors",
    }),
    row("items", "fabric", { NAME: "Silk fabric", BASEUNITS: "m" }),
    invoice("old-invoice-1", "OLD-1"),
    invoice("old-invoice-2", "OLD-2"),
    invoice("old-bill-1", "OLD-PUR", "Purchase", "Supplier"),
    row("vouchers", "old-receipt", {
      NAME: "Old receipt",
      VOUCHERTYPENAME: "Receipt",
      DATE: "20261005",
      AMOUNT: "20000",
    }),
    row("vouchers", "old-advance", {
      NAME: "Old advance",
      VOUCHERTYPENAME: "Receipt",
      DATE: "20261005",
      PARTYLEDGERNAME: "Customer",
      AMOUNT: "5000",
      "ALLLEDGERENTRIES.LIST": [
        {
          LEDGERNAME: "Customer",
          AMOUNT: "5000",
          "BILLALLOCATIONS.LIST": [
            { NAME: "ADV-1", BILLTYPE: "Advance", AMOUNT: "5000" },
          ],
        },
        { LEDGERNAME: "Bank", AMOUNT: "-5000" },
      ],
    }),
  ];
  if (formal)
    history.push(
      row("vouchers", "genuine-so", {
        NAME: "SO-1",
        VOUCHERTYPENAME: "Sales Order",
        DATE: "20261001",
        REFERENCEGUID: "genuine-custom-order",
      }),
      row("vouchers", "genuine-job", {
        NAME: "JOB-1",
        VOUCHERTYPENAME: "Job Work Out Order",
        REFERENCEGUID: "genuine-so",
        "ALLINVENTORYENTRIES.LIST": [
          { STOCKITEMNAME: "Silk fabric", ACTUALQTY: "10 m", ORDERNO: "SO-1" },
        ],
      }),
    );
  async function publish(records = history, operationalConflict = false) {
    const run = randomUUID(),
      counts = records.reduce<Record<string, number>>((a, r) => {
        a[r.dataset] = (a[r.dataset] || 0) + 1;
        return a;
      }, {});
    await db.query(
      "insert into bridge_shop_runs(id,business_id,connection_id,connection_scope,as_of,requested_by,status,report) values($1,$2,$3,$4,current_date,$5,$7,$6)",
      [
        run,
        b,
        c.id,
        scope,
        u,
        {
          hash: "synthetic",
          counts,
          blocking: operationalConflict ? 1 : 0,
          sourceCapture: { version: 1, complete: true, companyGuid: b },
        },
        operationalConflict ? "conflict" : "approved",
      ],
    );
    if (!operationalConflict)
      await db.query(
        "insert into bridge_shop_heads values($1,$2,$3) on conflict(connection_id) do update set run_id=excluded.run_id",
        [b, c.id, run],
      );
    for (const record of records)
      await db.query(
        "insert into bridge_shop_records(business_id,run_id,dataset,source_id,source_version,master_id,name,data_hash,data) values($1,$2,$3,$4,$5,1,$6,$7,$8)",
        [
          b,
          run,
          record.dataset,
          record.sourceId,
          record.version,
          record.name,
          evidenceHash(record.payload),
          record.payload,
        ],
      );
    await rpc("bridge_history_start", {
      p_business: b,
      p_actor: u,
      p_company: company,
      p_capture: run,
      p_source_run: run,
      p_manifest: { counts },
    });
    await rpc("bridge_history_stage", {
      p_business: b,
      p_actor: u,
      p_capture: run,
      p_records: JSON.stringify(records),
    });
    await rpc("bridge_history_stage", {
      p_business: b,
      p_actor: u,
      p_capture: run,
      p_records: JSON.stringify(records),
    });
    await rpc("bridge_history_publish", {
      p_business: b,
      p_actor: u,
      p_capture: run,
    });
    equal(
      (
        await rpc("bridge_history_publish", {
          p_business: b,
          p_actor: u,
          p_capture: run,
        })
      ).replayed,
      true,
      "Capture publication replay is a no-op",
    );
    return run;
  }
  return {
    b,
    u,
    entity,
    location,
    product,
    fabric,
    customer,
    device,
    c,
    scope,
    company,
    history,
    publish,
    row,
    invoice,
  };
}
async function main() {
  const a = await merchant(true),
    b = await merchant(false);
  const arun = await a.publish(),
    brun = await b.publish();
  equal(
    (
      await one(
        "select count(*)::int n from bridge_history_documents where company_id=$1 and kind in ('sales_order','job_work')",
        [a.company],
      )
    ).n,
    2,
    "A preserves genuine native SO and job-work evidence",
  );
  equal(
    (
      await one(
        "select count(*)::int n from bridge_history_documents where company_id=$1 and kind in ('sales_order','job_work')",
        [b.company],
      )
    ).n,
    0,
    "B has no invented historical operational documents",
  );
  for (const table of [
    "sales_orders",
    "production_jobs",
    "purchase_entries",
    "sale_entries",
    "inventory_units",
    "sales_receipts",
  ])
    equal(
      (await one(`select count(*)::int n from ${table}`)).n,
      0,
      `History creates zero ${table}`,
    );
  await rejects(
    rpc("bridge_import_shop_master", {
      p_business: a.b,
      p_run: arun,
      p_actor: a.u,
      p_dataset: "items",
      p_source: "fabric",
      p_kind: "product",
      p_target: null,
      p_entity: a.entity,
    }),
    /classification/,
  );
  const line = (kind: string, facts: any, documentId?: string) => ({
    id: randomUUID(),
    kind,
    state: "verified",
    note: "Synthetic physical/accountant verification",
    facts,
    ...(documentId ? { documentId } : {}),
  });
  const masterLink = {
    p_business: a.b,
    p_run: arun,
    p_actor: a.u,
    p_dataset: "items",
    p_source: "fabric",
    p_kind: "product",
    p_target: a.fabric,
    p_entity: a.entity,
  };
  const originalCode = (
    await one("select sku from products where id=$1", [a.fabric])
  ).sku;
  equal(
    await rpc("bridge_import_shop_master", masterLink),
    a.fabric,
    "Reviewed raw-material source reuses its actual existing classified master",
  );
  equal(
    await rpc("bridge_import_shop_master", masterLink),
    a.fabric,
    "Reviewed master link replay does not duplicate the Item Master",
  );
  equal(
    (await one("select sku from products where id=$1", [a.fabric])).sku,
    originalCode,
    "Master mapping never rewrites an existing business code",
  );
  equal(
    (
      await one(
        "select count(*)::int n from products where business_group_id=$1",
        [a.b],
      )
    ).n,
    2,
    "Historical source linking creates no extra garments or placeholder SKU",
  );
  async function opening(m: typeof a, run: string) {
    const docs = (
      await db.query(
        "select * from bridge_history_documents where company_id=$1",
        [m.company],
      )
    ).rows;
    const doc = (source: string) => docs.find((d) => d.source_id === source).id;
    const stock = line("stock", {
      productId: m.product,
      locationId: m.location,
      classification: "garment",
      tracking: "aggregate",
      quantity: 20,
      sourceQuantity: 20,
      ownership: "business",
      unit: "pcs",
      basis: "verified_count",
    });
    const custody = line("custody", {
      productId: m.fabric,
      locationId: m.location,
      classification: "fabric",
      tracking: "measured",
      quantity: 4,
      sourceQuantity: 4,
      ownership: "business",
      unit: "m",
      basis: "verified_count",
      alreadyConsumed: 6,
    });
    const bill = (
      kind: string,
      source: string,
      ref: string,
      party: string,
      name: string,
    ) =>
      line(
        kind,
        {
          originalMinor: 5000000,
          previouslySettledMinor: 2000000,
          openingMinor: 3000000,
          partySourceId: party,
          partyName: name,
          billReference: ref,
        },
        doc(source),
      );
    const bills = [
      bill("receivable", "old-invoice-1", "OLD-1", "customer", "Customer"),
      bill("receivable", "old-invoice-2", "OLD-2", "customer", "Customer"),
      bill("payable", "old-bill-1", "OLD-PUR", "supplier", "Supplier"),
    ];
    const commitment = line(
      "customer_commitment",
      {
        partySourceId: "customer",
        description:
          "Actually pending customer work; no historical SO reconstruction",
        progress: "verified_remaining",
        expectedMinor: 1800000,
        advanceMinor: 500000,
      },
      m === a ? doc("genuine-so") : undefined,
    );
    const wip = line(
      "wip",
      {
        partySourceId: "karigar-outside-tally",
        description: "Actual unfinished custody",
        progress: "verified_remaining",
        remainingQuantity: 4,
        alreadyConsumed: 6,
        unit: "m",
      },
      m === a ? doc("genuine-job") : undefined,
    );
    const advance = line(
      "advance",
      {
        partySourceId: "customer",
        partyName: "Customer",
        canonicalPartyId: m.customer,
        side: "customer",
        remainingMinor: 500000,
        billReference: "ADV-1",
      },
      doc("old-advance"),
    );
    const review = randomUUID(),
      lines = [stock, custody, ...bills, commitment, wip, advance];
    const save = {
      p_business: m.b,
      p_actor: m.u,
      p_company: m.company,
      p_review: review,
      p_entity: m.entity,
      p_capture: run,
      p_revision: 0,
      p_cutover: new Date().toISOString(),
      p_lines: JSON.stringify(lines),
    };
    const result = await rpc("bridge_opening_put", save);
    equal(
      (await rpc("bridge_opening_put", save)).replayed,
      true,
      "Opening save retries don't duplicate lines",
    );
    const r = await one("select * from bridge_opening_reviews where id=$1", [
      review,
    ]);
    const activate = {
      p_business: m.b,
      p_actor: m.u,
      p_review: review,
      p_revision: result.revision,
      p_hash: r.request_hash,
    };
    await rejects(
      rpc("bridge_opening_activate", { ...activate, p_hash: "stale" }),
      /stale/,
    );
    await rejects(
      rpc("bridge_opening_activate", {
        ...activate,
        p_hash: null,
        p_revision: null,
      }),
      /stale/,
    );
    await rejects(
      rpc("bridge_opening_put", {
        ...save,
        p_review: randomUUID(),
        p_lines: null,
      }),
      /verification/,
    );
    const badReview = randomUUID(),
      badLines = structuredClone(lines).map((l) => ({
        ...l,
        id: randomUUID(),
      }));
    const badBill = badLines.find((l) => l.kind === "receivable")!;
    badBill.facts.originalMinor = 6000000;
    badBill.facts.previouslySettledMinor = 3000000;
    const wrong = await rpc("bridge_opening_put", {
        ...save,
        p_review: badReview,
        p_lines: JSON.stringify(badLines),
      }),
      wrongHash = await one(
        "select request_hash from bridge_opening_reviews where id=$1",
        [badReview],
      );
    await rejects(
      rpc("bridge_opening_activate", {
        ...activate,
        p_review: badReview,
        p_revision: wrong.revision,
        p_hash: wrongHash.request_hash,
      }),
      /source_original_amount_mismatch/,
    );
    await rpc("bridge_opening_activate", activate);
    equal(
      (await rpc("bridge_opening_activate", activate)).replayed,
      true,
      "Opening cutover cannot project twice",
    );
    return { review, stock, custody, bills, commitment, wip, advance };
  }
  const ao = await opening(a, arun),
    bo = await opening(b, brun);
  equal(
    (
      await one(
        "select sum(quantity)::int n from inventory_units where product_id=$1",
        [a.product],
      )
    ).n,
    20,
    "Opening stock is verified count, not historical invoice replay",
  );
  equal(
    (
      await one("select cost_price from inventory_units where product_id=$1", [
        a.product,
      ])
    ).cost_price,
    null,
    "Missing acquisition cost remains unknown",
  );
  equal(
    (await one("select count(*)::int n from sales_orders")).n,
    0,
    "Opening commitments never fabricate historical Sales Orders",
  );
  const identify = {
    p_business: a.b,
    p_actor: a.u,
    p_line: ao.stock.id,
    p_operation: randomUUID(),
    p_quantity: 3,
    p_attached: true,
  };
  const prepare = ({ p_attached: _, ...args }: typeof identify) =>
    rpc("bridge_prepare_opening_identification", args);
  const plan = await prepare(identify);
  equal(
    (
      await one(
        "select sum(quantity)::int n from inventory_units where product_id=$1",
        [a.product],
      )
    ).n,
    20,
    "Prepared codes do not create or reserve stock",
  );
  equal(
    await prepare(identify),
    plan,
    "Prepared permanent codes are stable before attachment",
  );
  await rejects(
    rpc("bridge_identify_opening_stock", { ...identify, p_attached: false }),
    /prepared_labels/,
  );
  const pieces = await rpc("bridge_identify_opening_stock", identify);
  equal(
    pieces,
    plan.pieces,
    "Attached identities use exactly the previously prepared label codes",
  );
  equal(
    pieces.length,
    3,
    "Three permanent identities established after attached-label verification",
  );
  equal(
    await rpc("bridge_identify_opening_stock", identify),
    pieces,
    "Reprint/retry preserves exact barcodes",
  );
  equal(
    (
      await one(
        "select sum(quantity)::int n from inventory_units where product_id=$1",
        [a.product],
      )
    ).n,
    20,
    "20 aggregate becomes 17 aggregate plus 3 pieces",
  );
  equal(
    (
      await one(
        "select quantity::int n from inventory_units where product_id=$1 and metadata->>'physicalIdentityVersion' is null",
        [a.product],
      )
    ).n,
    17,
    "Aggregate remainder is exactly 17",
  );
  const identifyMore = [1, 2].map(() => ({
    ...identify,
    p_operation: randomUUID(),
    p_quantity: 2,
  }));
  await Promise.all(identifyMore.map(prepare));
  const concurrent = await Promise.all(
    identifyMore.map((args) => rpc("bridge_identify_opening_stock", args)),
  );
  equal(
    concurrent.flat().length,
    4,
    "Concurrent identification has distinct identities",
  );
  equal(
    (
      await one(
        "select sum(quantity)::int n from inventory_units where product_id=$1",
        [a.product],
      )
    ).n,
    20,
    "Concurrent identification preserves total quantity",
  );
  await rejects(
    prepare({ ...identify, p_operation: randomUUID(), p_quantity: 99 }),
    /insufficient/,
  );
  await rejects(
    rpc("bridge_identify_opening_stock", {
      ...identify,
      p_business: b.b,
      p_actor: b.u,
      p_operation: randomUUID(),
    }),
    /missing|not_verified|prepared_labels/,
  );
  const event = randomUUID();
  const payment = {
    p_business: a.b,
    p_actor: a.u,
    p_company: a.company,
    p_event: event,
    p_kind: "receipt",
    p_date: (
      await one("select (now() at time zone 'Asia/Kolkata')::date::text date")
    ).date,
    p_mode: "Bank",
    p_allocations: JSON.stringify([
      { lineId: ao.bills[0].id, amountMinor: 1000000, revision: 1 },
    ]),
  };
  const pm = await rpc("bridge_historical_payment", payment);
  equal(
    pm.amountMinor,
    1000000,
    "One new collection of 10k against the original external 50k invoice",
  );
  equal(
    (await rpc("bridge_historical_payment", payment)).replayed,
    true,
    "Payment event retries do not reserve money twice",
  );
  equal(
    Number(
      (
        await one(
          "select verified_due_minor from bridge_opening_bill_balances where line_id=$1",
          [ao.bills[0].id],
        )
      ).verified_due_minor,
    ),
    3000000,
    "Opening 30k due stays unchanged until exact posting readback",
  );
  await rejects(
    rpc("bridge_historical_payment", {
      ...payment,
      p_allocations: JSON.stringify([
        { lineId: ao.bills[0].id, amountMinor: 2000000, revision: 1 },
      ]),
    }),
    /identity_reused/,
  );
  const claimed = (
    await db.query("select * from bridge_historical_claim($1,$2)", [
      a.b,
      a.company,
    ])
  ).rows[0];
  await rejects(
    rpc("bridge_historical_verified", {
      p_business: a.b,
      p_event: event,
      p_claim: claimed.claim_token,
      p_remote: "native-receipt",
      p_evidence: { exactReadback: false, companyKey: a.b, eventId: event },
    }),
    /readback/,
  );
  const verified = {
    p_business: a.b,
    p_event: event,
    p_claim: claimed.claim_token,
    p_remote: "native-receipt",
    p_evidence: { exactReadback: true, companyKey: a.b, eventId: event },
  };
  await rpc("bridge_historical_verified", verified);
  await rpc("bridge_historical_verified", verified);
  equal(
    Number(
      (
        await one(
          "select verified_due_minor from bridge_opening_bill_balances where line_id=$1",
          [ao.bills[0].id],
        )
      ).verified_due_minor,
    ),
    2000000,
    "Verified 10k allocation leaves 20k due exactly once",
  );
  equal(
    (await one("select count(*)::int n from sales_receipts")).n,
    0,
    "No old 20k receipt or fake native receipt recreated",
  );
  equal(
    (await one("select count(*)::int n from sync_jobs")).n,
    0,
    "Database allocation never fakes a successful original invoice export",
  );
  const split = {
    ...payment,
    p_event: randomUUID(),
    p_allocations: JSON.stringify([
      { lineId: ao.bills[0].id, amountMinor: 100000, revision: 2 },
      { lineId: ao.bills[1].id, amountMinor: 200000, revision: 1 },
    ]),
  };
  const splitResult = await rpc("bridge_historical_payment", split);
  equal(
    splitResult.amountMinor,
    300000,
    "One actual payment splits across two old bills",
  );
  equal(
    (
      await one(
        "select count(*)::int n from bridge_historical_allocations where event_id=$1",
        [split.p_event],
      )
    ).n,
    2,
    "Two allocations, one money event",
  );
  await rejects(
    rpc("bridge_historical_payment", {
      ...payment,
      p_event: randomUUID(),
      p_allocations: JSON.stringify([
        { lineId: bo.bills[0].id, amountMinor: 100, revision: 1 },
      ]),
    }),
    /balance_changed/,
  );
  const reserved = {
    ...payment,
    p_allocations: JSON.stringify([
      { lineId: ao.bills[1].id, amountMinor: 2000000, revision: 1 },
    ]),
  };
  const outcomes = await Promise.allSettled([
    rpc("bridge_historical_payment", { ...reserved, p_event: randomUUID() }),
    rpc("bridge_historical_payment", { ...reserved, p_event: randomUUID() }),
  ]);
  equal(
    outcomes.filter((x) => x.status === "fulfilled").length,
    1,
    "Concurrent payments cannot overallocate the same opening due",
  );
  // New obligations and uses of old credit are separate from historical reconstruction.
  const target = randomUUID();
  await db.query(
    "insert into sales_visits(id,business_id,business_group_id,company_entity_id,location_id,customer_id,created_by,document,status,total,paid) values($1,$2,$2,$3,$4,$5,$6,$7,'confirmed',13000,0)",
    [
      target,
      a.b,
      a.entity,
      a.location,
      a.customer,
      a.u,
      {
        document: {
          h: {
            company_entity_id: a.entity,
            date: (
              await one(
                "select (now() at time zone 'Asia/Kolkata')::date::text date",
              )
            ).date,
          },
          lines: [],
        },
      },
    ],
  );
  const advance = {
    p_business: a.b,
    p_actor: a.u,
    p_line: ao.advance.id,
    p_target: target,
    p_operation: randomUUID(),
    p_amount: 300000,
  };
  await rpc("bridge_apply_opening_advance", advance);
  equal(
    (await rpc("bridge_apply_opening_advance", advance)).replayed,
    true,
    "Advance application retries reserve once",
  );
  equal(
    Number(
      (await one("select paid from sales_visits where id=$1", [target])).paid,
    ),
    0,
    "Pending advance is not claimed paid before accounting proof",
  );
  await rejects(
    db.query("update sales_visits set paid=12000 where id=$1", [target]),
    /reserved_for_existing_advance/,
  );
  // A linked amount correction also changes the native balance without changing paid.
  const correctionEvent = randomUUID();
  await db.query("insert into sales_visit_events(id,visit_id,business_id,kind,payload,actor_id) values($1,$2,$3,'amount_correction','{}',$4)",
    [correctionEvent,target,a.b,a.u]);
  const customerAdjustment = (amount: number) => db.query(`insert into sales_amount_adjustments
    (id,business_id,business_group_id,company_entity_id,visit_id,source_revision,customer_id,amount,balance_reduction,reference,accounting_date,reason,settlement,snapshot,created_by)
    values($1,$2,$2,$3,$4,1,$5,$6,$6,'ADJ-SYNTHETIC',current_date,'Fixture correction','Balance adjustment','{}',$7)`,
    [correctionEvent,a.b,a.entity,target,a.customer,amount,a.u]);
  await rejects(customerAdjustment(11000), /reserved_for_existing_advance/);
  await customerAdjustment(100);
  equal(Number((await one("select sales_v2_due($1) due",[target])).due),12900,
    "An affordable native correction retains the pending advance");
  const app = (
    await db.query("select * from bridge_advance_claim($1,$2)", [
      a.b,
      a.company,
    ])
  ).rows[0];
  equal(
    await rpc("bridge_advance_begin", {
      p_business: a.b,
      p_operation: app.id,
      p_claim: app.claim_token,
    }),
    true,
    "Advance has one durable write fence",
  );
  equal(
    await rpc("bridge_advance_begin", {
      p_business: a.b,
      p_operation: app.id,
      p_claim: app.claim_token,
    }),
    false,
    "Advance allocation cannot dispatch twice",
  );
  const advanceProof = {
    p_business: a.b,
    p_operation: app.id,
    p_claim: app.claim_token,
    p_evidence: { applicationId: app.id, companyKey: a.b, exactReadback: true },
  };
  await rpc("bridge_advance_verified", advanceProof);
  await rpc("bridge_advance_verified", advanceProof);
  equal(
    Number(
      (await one("select paid from sales_visits where id=$1", [target])).paid,
    ),
    3000,
    "Verified old advance is applied exactly once to the new invoice",
  );
  equal(
    (await one("select count(*)::int n from sales_receipts")).n,
    0,
    "Applying old credit never recreates a money receipt",
  );
  await rejects(
    rpc("bridge_apply_opening_advance", {
      ...advance,
      p_operation: randomUUID(),
      p_amount: 300000,
    }),
    /available_balance/,
  );
  for (const [m, o] of [
    [a, ao],
    [b, bo],
  ] as const) {
    const receive = {
      p_business: m.b,
      p_actor: m.u,
      p_line: o.custody.id,
      p_operation: randomUUID(),
      p_unchanged: 1,
      p_outputs: JSON.stringify([
        {
          productId: m.product,
          locationId: m.location,
          quantity: 2,
          unit: "pcs",
          physicallyReceived: true,
        },
      ]),
      p_confirm: true,
    };
    const result = await rpc("bridge_complete_opening_custody", receive);
    equal(
      Number(result.givenRemaining),
      4,
      "Only verified current karigar balance is settled",
    );
    equal(
      Number(result.recordedConsumed),
      3,
      "Final receive computes remaining given minus unchanged return",
    );
    equal(
      Number(result.alreadyConsumed),
      6,
      "Known historical consumption stays historical evidence, never reconsumed",
    );
    equal(
      await rpc("bridge_complete_opening_custody", receive),
      result,
      "Final opening receipt retries create no extra outputs",
    );
    await rejects(
      rpc("bridge_complete_opening_custody", {
        ...receive,
        p_operation: randomUUID(),
      }),
      /review_required|already_received/,
    );
  }
  equal(
    (await one("select count(*)::int n from production_jobs")).n,
    0,
    "Neither merchant gets a fabricated historical production job",
  );
  const identifiedCustody = randomUUID(),
    custodyPiece = randomUUID();
  await db.query(
    "insert into inventory_units(id,product_id,company_entity_id,location_id,sku,barcode,quantity,status,cost_price,selling_price,metadata) values($1,$2,$3,$4,'unchanged',$5,1,'in_production',1000,1800,$6)",
    [
      custodyPiece,
      a.product,
      a.entity,
      a.location,
      "UF-" + custodyPiece,
      {
        physicalIdentityVersion: "1",
        unit: "pcs",
        ownership: "business",
        inventoryStage: "wip",
      },
    ],
  );
  await db.query(
    "insert into bridge_opening_lines(id,business_id,company_id,review_id,kind,state,facts,note,stock_id) values($1,$2,$3,$4,'custody','verified',$5,'Synthetic preverified physical custody',$6)",
    [
      identifiedCustody,
      a.b,
      a.company,
      ao.review,
      {
        tracking: "individual",
        classification: "garment",
        quantity: 1,
        unit: "pcs",
        ownership: "business",
      },
      custodyPiece,
    ],
  );
  const samePieceFinal = {
    p_business: a.b,
    p_actor: a.u,
    p_line: identifiedCustody,
    p_operation: randomUUID(),
    p_unchanged: 0,
    p_outputs: JSON.stringify([
      {
        productId: a.product,
        locationId: a.location,
        existingStockId: custodyPiece,
        quantity: 1,
        unit: "pcs",
        physicallyReceived: true,
      },
    ]),
    p_confirm: true,
  };
  await rpc("bridge_complete_opening_custody", samePieceFinal);
  equal(
    (
      await one("select barcode from inventory_units where id=$1", [
        custodyPiece,
      ])
    ).barcode,
    "UF-" + custodyPiece,
    "Final work on an already identified garment preserves its permanent physical code",
  );
  equal(
    (
      await one("select status from inventory_units where id=$1", [
        custodyPiece,
      ])
    ).status,
    "in_stock",
    "The same physical piece becomes available after final receipt",
  );
  equal(
    Number(
      (
        await one("select cost_price from inventory_units where id=$1", [
          custodyPiece,
        ])
      ).cost_price,
    ),
    1000,
    "Opening continuation preserves known acquisition cost on the original piece",
  );
  const priceA = randomUUID(),
    priceB = randomUUID();
  for (const [stock, cost, price, receipt] of [
    [priceA, 1000, 1800, "synthetic-actual-receipt-1"],
    [priceB, 1200, 2200, "synthetic-actual-receipt-2"],
  ] as const)
    await db.query(
      "insert into inventory_units(id,product_id,company_entity_id,location_id,sku,barcode,quantity,status,cost_price,selling_price,metadata) values($1,$2,$3,$4,'unchanged',$8,1,'in_stock',$5,$6,$7)",
      [
        stock,
        a.product,
        a.entity,
        a.location,
        cost,
        price,
        { physicalIdentityVersion: "1", purchaseId: receipt, unit: "pcs" },
        "UF-" + stock,
      ],
    );
  const price = {
    p_business: a.b,
    p_actor: a.u,
    p_entity: a.entity,
    p_product: a.product,
    p_operation: randomUUID(),
    p_scope: "selected_unsold",
    p_stock_ids: [priceA],
    p_price: 1900,
  };
  await rpc("bridge_set_cohort_price", price);
  equal(
    Number(
      (
        await one("select selling_price from inventory_units where id=$1", [
          priceA,
        ])
      ).selling_price,
    ),
    1900,
    "Selected receipt price changes only selected physical stock",
  );
  equal(
    Number(
      (
        await one("select selling_price from inventory_units where id=$1", [
          priceB,
        ])
      ).selling_price,
    ),
    2200,
    "Other actual receipt retains its separate selling price",
  );
  await db.query("update inventory_units set status='sold' where id=$1", [
    priceA,
  ]);
  await rpc("bridge_set_cohort_price", {
    ...price,
    p_operation: randomUUID(),
    p_scope: "all_unsold",
    p_stock_ids: null,
    p_price: 2100,
  });
  equal(
    Number(
      (
        await one("select selling_price from inventory_units where id=$1", [
          priceA,
        ])
      ).selling_price,
    ),
    1900,
    "All-unsold repricing preserves the sold piece/invoice price",
  );
  equal(
    Number(
      (
        await one("select cost_price from inventory_units where id=$1", [
          priceB,
        ])
      ).cost_price,
    ),
    1200,
    "Selling price changes never overwrite original acquisition cost",
  );
  equal(
    (
      await one(
        "select metadata->>'purchaseId' receipt from inventory_units where id=$1",
        [priceB],
      )
    ).receipt,
    "synthetic-actual-receipt-2",
    "Piece-specific receipt lineage survives pricing",
  );
  const supplier = randomUUID();
  await db.query(
    "insert into external_parties(id,business_group_id,name,party_type) values($1,$2,'Synthetic receipt supplier','supplier')",
    [supplier, a.b],
  );
  const qtyBeforeReceipts = Number(
    (
      await one(
        "select sum(quantity) n from inventory_units where product_id=$1",
        [a.product],
      )
    ).n,
  );
  const actualReceipts = [];
  for (const [cost, selling] of [
    [1000, 1800],
    [1200, 2200],
  ]) {
    const actual = await rpc("commit_purchase_inward", {
      p_business_group_id: a.b,
      p_actor: a.u,
      p_company_entity_id: a.entity,
      p_supplier_id: supplier,
      p_invoice_number: "NEW-RECEIPT-" + cost,
      p_invoice_date: (
        await one("select (now() at time zone 'Asia/Kolkata')::date::text date")
      ).date,
      p_subtotal: cost * 5,
      p_tax_total: 0,
      p_total: cost * 5,
      p_is_demo: true,
      p_lines: JSON.stringify([
        {
          product_id: a.product,
          location_id: a.location,
          quantity: 5,
          rate: cost,
          unit: "pcs",
          physical_identity: true,
          receipt_selling_price: selling,
          received_quantity: 5,
          held_quantity: 0,
        },
      ]),
    });
    const rows = (
      await db.query(
        "select * from inventory_units where metadata->>'purchaseId'=$1",
        [actual.purchaseId],
      )
    ).rows;
    equal(
      rows.length,
      5,
      "Each new actual receipt creates five permanent physical pieces",
    );
    equal(
      rows.map((p) => [Number(p.cost_price), Number(p.selling_price)]),
      Array(5).fill([cost, selling]),
      "New receipt cost and selling price are independent actual facts",
    );
    actualReceipts.push(...rows);
  }
  equal(
    new Set(actualReceipts.map((p) => p.barcode)).size,
    10,
    "Two receipts never reuse a physical barcode",
  );
  equal(
    Number(
      (
        await one(
          "select sum(quantity) n from inventory_units where product_id=$1",
          [a.product],
        )
      ).n,
    ),
    qtyBeforeReceipts + 10,
    "Actual new receipts alone add their physical quantity",
  );
  // Exercise the native supplier-side guard independently of a provider acknowledgement.
  // Keep this synthetic reservation and all subsequent mutations inside a rolled-back transaction.
  const fixture = await db.connect();
  try {
    await fixture.query("begin");
    const invoice = actualReceipts[0].metadata.purchaseId;
    await fixture.query(`insert into bridge_advance_applications(id,business_id,company_id,line_id,target_id,side,actor_id,amount_minor,request,snapshot)
      values($1,$2,$3,$4,$5,'supplier',$6,200000,'{}','{}')`,[randomUUID(),a.b,a.company,ao.advance.id,invoice,a.u]);
    const checks: [string, any[]][] = [
      ["insert into purchase_amount_adjustments(id,business_id,purchase_id,actor_id,revision,target,original_value,corrected_value,total_delta,tax_snapshot,reason,accounting_date,source_document,request) values(gen_random_uuid(),$1,$2,$3,1,'total',5000,1000,-4000,'{}','Fixture correction',current_date,'{}','{}')",[a.b,invoice,a.u]],
      ["insert into purchase_returns(purchase_entry_id,supplier_id,reason,status,total_amount) values($1,$2,'Fixture return','posted',4000)",[invoice,supplier]],
      ["insert into purchase_payments(id,business_id,purchase_id,company_entity_id,supplier_id,amount,mode,accounting_date,actor_id) values(gen_random_uuid(),$1,$2,$3,$4,4000,'Cash',current_date,$5)",[a.b,invoice,a.entity,supplier,a.u]],
    ];
    for (const [sql,values] of checks) {
      await fixture.query("savepoint native_operation");
      await rejects(fixture.query(sql,values), /reserved_for_existing_advance/);
      await fixture.query("rollback to savepoint native_operation");
    }
    await fixture.query("delete from bridge_migration_enrollments where business_id=$1",[a.b]);
    await fixture.query("savepoint after_disable");
    await rejects(fixture.query(checks[2][0],checks[2][1]),/reserved_for_existing_advance/);
    await fixture.query("rollback to savepoint after_disable");
    await fixture.query("insert into purchase_payments(id,business_id,purchase_id,company_entity_id,supplier_id,amount,mode,accounting_date,actor_id) values(gen_random_uuid(),$1,$2,$3,$4,3000,'Cash',current_date,$5)",[a.b,invoice,a.entity,supplier,a.u]);
    equal(Number((await fixture.query("select sum(amount) paid from purchase_payments where purchase_id=$1",[invoice])).rows[0].paid),3000,
      "Unreserved supplier balance remains payable after enrollment ends");
  } finally {
    await fixture.query("rollback");
    fixture.release();
  }
  // Source-linked corrections change goods once; amount credits have no inventory effects.
  const originalDoc = await one(
    "select * from bridge_history_documents where company_id=$1 and source_id='old-invoice-1'",
    [b.company],
  );
  const date = (
    await one("select (now() at time zone 'Asia/Kolkata')::date::text date")
  ).date;
  const request = {
    lineId: bo.bills[0].id,
    productId: b.product,
    locationId: b.location,
    date,
    physicallyVerified: true,
    pastReturnsVerified: true,
    preCutoverReturned: 0,
    condition: "saleable",
    note: "Synthetic original source tax and goods verified",
    stock: [],
  };
  const basis = {
    lineKey: "inventory:0",
    quantity: 10,
    taxableMinor: 5000000,
    taxMinor: 250000,
    unit: "pcs",
    hsn: "6201",
    itemName: "Original garment",
  };
  const correctionPlan = {
    sourceHash: originalDoc.content_hash,
    quantity: 1,
    productId: b.product,
    partySourceId: "customer",
    partyName: "Customer",
    billReference: "OLD-1",
    side: "receivable",
    basis,
    credit: { taxableMinor: 500000, taxMinor: 25000, totalMinor: 525000 },
    expectedAppliedMinor: 525000,
  };
  const correction = {
    p_business: b.b,
    p_actor: b.u,
    p_event: randomUUID(),
    p_request: request,
    p_plan: correctionPlan,
  };
  const stockBefore = Number(
    (
      await one(
        "select sum(quantity) n from inventory_units where product_id=$1",
        [b.product],
      )
    ).n,
  );
  const goods = await rpc("bridge_record_historical_correction", correction);
  equal(
    Number(
      (
        await one(
          "select sum(quantity) n from inventory_units where product_id=$1",
          [b.product],
        )
      ).n,
    ),
    stockBefore + 1,
    "Actual historical goods return increases stock once",
  );
  equal(
    (await rpc("bridge_record_historical_correction", correction)).replayed,
    true,
    "Return retry never duplicates goods",
  );
  equal(
    (
      await one("select cost_price from inventory_units where id=$1", [
        goods.stockIds[0],
      ])
    ).cost_price,
    null,
    "Unknown original acquisition cost is not guessed from refund price",
  );
  await rejects(
    rpc("bridge_record_historical_correction", {
      ...correction,
      p_event: randomUUID(),
    }),
    /post_pending/,
  );
  const creditClaim = (
    await db.query("select * from bridge_historical_claim($1,$2)", [
      b.b,
      b.company,
    ])
  ).rows[0];
  await rpc("bridge_historical_verified", {
    p_business: b.b,
    p_event: goods.id,
    p_claim: creditClaim.claim_token,
    p_remote: "native-credit-fixture",
    p_evidence: { companyKey: b.b, eventId: goods.id, exactReadback: true },
  });
  equal(
    Number(
      (
        await one(
          "select verified_due_minor from bridge_opening_bill_balances where line_id=$1",
          [bo.bills[0].id],
        )
      ).verified_due_minor,
    ),
    2475000,
    "Verified source credit reduces original bill due once",
  );
  const unitsBeforeCredit = await one(
    "select count(*)::int n,sum(quantity)::numeric qty from inventory_units where company_entity_id=$1",
    [b.entity],
  );
  const amountOnly = {
    ...correction,
    p_event: randomUUID(),
    p_request: { ...request, kind: "amount_credit" },
    p_plan: {
      ...correctionPlan,
      quantity: 0,
      accountingOnly: true,
      credit: { taxableMinor: 100000, taxMinor: 5000, totalMinor: 105000 },
    },
  };
  await rpc("bridge_record_historical_correction", amountOnly);
  equal(
    await one(
      "select count(*)::int n,sum(quantity)::numeric qty from inventory_units where company_entity_id=$1",
      [b.entity],
    ),
    unitsBeforeCredit,
    "Amount-only correction creates zero stock units or movements",
  );
  await rejects(
    db.query("update bridge_opening_reviews set cutover_at=now() where id=$1", [
      bo.review,
    ]),
    /immutable/,
  );
  await rejects(
    db.query(
      "update bridge_advance_applications set amount_minor=1 where id=$1",
      [app.id],
    ),
    /immutable/,
  );
  const account = await rpc("party_account_read", {
    p_business: a.b,
    p_group: a.b,
    p_entity: a.entity,
    p_actor: a.u,
    p_party: a.customer,
    p_kind: "customer",
    p_offset: 0,
  });
  equal(
    account.openingSummary.unappliedAdvance,
    2000,
    "Party account reports remaining old advance without a new receipt",
  );
  // Signed source bills: an advance/credit must never appear as an amount still owed.
  const billRecord = tallyHistory("bills", {
    sourceId: "customer:OLD-1",
    version: "1",
    masterId: 0,
    name: "OLD-1",
    data: { NAME: "OLD-1", CLOSINGBALANCE: "-20,000.00" },
  });
  const signedRun = await a.publish([...a.history, billRecord]);
  await rejects(
    rpc("bridge_reconcile_source_bill", {
      p_business: a.b,
      p_actor: a.u,
      p_line: ao.bills[0].id,
      p_capture: signedRun,
      p_note: "Verified current native original outstanding",
    }),
    /pending/,
  );
  const cleanBill = await b.publish([
    ...b.history,
    {
      ...billRecord,
      sourceId: "customer:OLD-2",
      name: "OLD-2",
      payload: { NAME: "OLD-2", CLOSINGBALANCE: "5000.00" },
    },
  ]);
  const reconciled = await rpc("bridge_reconcile_source_bill", {
    p_business: b.b,
    p_actor: b.u,
    p_line: bo.bills[1].id,
    p_capture: cleanBill,
    p_note: "Verified signed source credit, no amount owed",
  });
  equal(
    reconciled.dueMinor,
    0,
    "Positive credit against original sales debit is never abs() converted into debt",
  );
  const nativeRename = structuredClone(b.history);
  for (const record of nativeRename) {
    if (record.sourceId === "customer") {
      record.name = "Renamed customer";
      record.version = "2";
      record.payload.NAME = "Renamed customer";
      record.payload.ALTERID = "2";
    }
    if (record.payload.PARTYLEDGERNAME === "Customer") {
      record.payload.PARTYLEDGERNAME = "Renamed customer";
      record.payload.ALTERID = "2";
      record.version = "2";
      for (const entry of (record.payload["ALLLEDGERENTRIES.LIST"] ||
        []) as any[])
        if (entry.LEDGERNAME === "Customer")
          entry.LEDGERNAME = "Renamed customer";
    }
  }
  const externalReceipt = b.row("vouchers", "external-receipt", {
    NAME: "External receipt",
    VOUCHERTYPENAME: "Receipt",
    DATE: "20261010",
    PARTYLEDGERNAME: "Renamed customer",
    AMOUNT: "10000",
  });
  const externalCredit = b.row("vouchers", "external-credit", {
    NAME: "External credit",
    VOUCHERTYPENAME: "Credit Note",
    DATE: "20261011",
    PARTYLEDGERNAME: "Renamed customer",
    AMOUNT: "2000",
  });
  const referenceCounts = await one(
    "select (select count(*) from sales_receipts)::int receipts,(select count(*) from bridge_historical_events)::int events",
  );
  const bStockBefore = await one(
    "select count(*)::int n,sum(quantity)::numeric qty from inventory_units where company_entity_id=$1",
    [b.entity],
  );
  const renamedCapture = await b.publish([
    ...nativeRename,
    externalReceipt,
    externalCredit,
    {
      ...billRecord,
      sourceId: "customer:OLD-2",
      name: "OLD-2",
      payload: { NAME: "OLD-2", CLOSINGBALANCE: "-18000.00" },
    },
  ]);
  const outsideBalance = await rpc("bridge_reconcile_source_bill", {
    p_business: b.b,
    p_actor: b.u,
    p_line: bo.bills[1].id,
    p_capture: renamedCapture,
    p_note:
      "Verified original 50000, cumulative native receipts 30000 and native credit 2000",
  });
  equal(
    outsideBalance.dueMinor,
    1800000,
    "Source-only native receipt and credit reconcile to 18000 due without replay",
  );
  equal(
    (
      await one(
        "select party_name from bridge_opening_bill_balances where line_id=$1",
        [bo.bills[1].id],
      )
    ).party_name,
    "Renamed customer",
    "Current native ledger name follows the same immutable party GUID for future payments",
  );
  equal(
    (
      await one("select facts from bridge_opening_lines where id=$1", [
        bo.bills[1].id,
      ])
    ).facts.partyName,
    "Customer",
    "Historical opening party facts remain immutable after a native rename",
  );
  equal(
    await one(
      "select (select count(*) from sales_receipts)::int receipts,(select count(*) from bridge_historical_events)::int events",
    ),
    referenceCounts,
    "External source money is never turned into another Threadflo receipt or posting event",
  );
  equal(
    await one(
      "select count(*)::int n,sum(quantity)::numeric qty from inventory_units where company_entity_id=$1",
      [b.entity],
    ),
    bStockBefore,
    "External credit never implicitly restocks garments",
  );
  // Durable two-pass Zoho checkpoint protocol, same numeric ID in different native namespaces.
  const zc = await one(
    "insert into accounting_connections(business_id,provider,status,provider_organization_id,api_domain,accounts_server) values($1,'zoho_books','connected','100','https://www.zohoapis.in','https://accounts.zoho.in') returning id",
    [a.b],
  );
  const zm = await rpc("bridge_migration_company", {
      p_business: a.b,
      p_actor: a.u,
      p_connection: zc.id,
      p_provider: "zoho_books",
    }),
    zcapture = randomUUID();
  await rpc("bridge_history_start", {
    p_business: a.b,
    p_actor: a.u,
    p_company: zm,
    p_capture: zcapture,
    p_source_run: null,
    p_manifest: { counts: {}, adapter: "synthetic-durable-read" },
  });
  await db.query(
    "insert into bridge_zoho_read_tasks(business_id,company_id,capture_id,phase,task_key,query) values($1,$2,$3,1,'invoices:list:1',$4)",
    [a.b, zm, zcapture, { mode: "list", resource: "invoices", page: 1 }],
  );
  const rootTask = (
    await db.query("select * from bridge_zoho_read_claim($1,$2,$3)", [
      a.b,
      a.u,
      zcapture,
    ])
  ).rows[0];
  equal(
    (
      await db.query("select * from bridge_zoho_read_claim($1,$2,$3)", [
        a.b,
        a.u,
        zcapture,
      ])
    ).rows.length,
    0,
    "Concurrent source worker cannot take a live task lease",
  );
  const stageRoot = {
    p_business: a.b,
    p_actor: a.u,
    p_task: rootTask.id,
    p_claim: rootTask.claim_token,
    p_hash: evidenceHash(["501"]),
    p_ids: JSON.stringify([{ id: "501" }]),
    p_record: null,
    p_has_more: false,
  };
  await rpc("bridge_zoho_read_stage", stageRoot);
  await rpc("bridge_zoho_read_stage", stageRoot);
  equal(
    (
      await one(
        "select count(*)::int n from bridge_zoho_read_tasks where capture_id=$1",
        [zcapture],
      )
    ).n,
    2,
    "List replay creates exactly one original detail task",
  );
  const detailTask = (
    await db.query("select * from bridge_zoho_read_claim($1,$2,$3)", [
      a.b,
      a.u,
      zcapture,
    ])
  ).rows[0];
  const zr = {
    dataset: "vouchers",
    nativeType: "invoice",
    sourceId: "501",
    version: "v1",
    name: "Native invoice",
    kind: "invoice",
    identityQuality: "native",
    cancelled: false,
    links: [],
    unavailable: [],
    payload: {
      invoice_id: "501",
      invoice_number: "Z-ORIGINAL-1",
      status: "sent",
      customer_id: "201",
      customer_name: "Zoho native customer",
      currency_code: "EUR",
      total: 5000,
      balance: 3000,
      date: "2026-10-01",
      custom_field: "preserved",
    },
  };
  await rpc("bridge_zoho_read_stage", {
    ...stageRoot,
    p_task: detailTask.id,
    p_claim: detailTask.claim_token,
    p_hash: evidenceHash(zr.payload),
    p_ids: JSON.stringify([]),
    p_record: zr,
  });
  equal(
    await rpc("bridge_zoho_read_advance", {
      p_business: a.b,
      p_actor: a.u,
      p_capture: zcapture,
    }),
    "verifying",
    "Incomplete second pass never publishes the first pass",
  );
  for (let i = 0; i < 2; i++) {
    const t = (
      await db.query("select * from bridge_zoho_read_claim($1,$2,$3)", [
        a.b,
        a.u,
        zcapture,
      ])
    ).rows[0];
    const hash =
      t.query.mode === "list" ? stageRoot.p_hash : evidenceHash(zr.payload);
    if (i === 0)
      await rejects(
        rpc("bridge_zoho_read_stage", {
          ...stageRoot,
          p_task: t.id,
          p_claim: t.claim_token,
          p_hash: evidenceHash("changed"),
        }),
        /changed_during/,
      );
    await rpc("bridge_zoho_read_stage", {
      ...stageRoot,
      p_task: t.id,
      p_claim: t.claim_token,
      p_hash: hash,
    });
  }
  equal(
    await rpc("bridge_zoho_read_advance", {
      p_business: a.b,
      p_actor: a.u,
      p_capture: zcapture,
    }),
    "published",
    "Only a complete identical second pass publishes",
  );
  equal(
    (
      await one(
        "select record from bridge_history_documents where company_id=$1 and source_id='501'",
        [zm],
      )
    ).record.payload.custom_field,
    "preserved",
    "Full native detail is retained",
  );
  await rejects(
    rpc("bridge_zoho_read_advance", {
      p_business: b.b,
      p_actor: b.u,
      p_capture: zcapture,
    }),
    /missing/,
  );
  // Both adapters use the same independent opening authority, never mirrored books twice.
  const zdoc = await one(
    "select * from bridge_history_documents where company_id=$1 and source_id='501'",
    [zm],
  );
  const zl = {
    id: randomUUID(),
    kind: "receivable",
    state: "verified",
    note: "Synthetic current original bill verified",
    documentId: zdoc.id,
    facts: {
      partySourceId: "201",
      partyName: "Zoho native customer",
      billReference: "Z-ORIGINAL-1",
      originalMinor: 500000,
      previouslySettledMinor: 200000,
      openingMinor: 300000,
    },
  };
  const mirroredReview = randomUUID(),
    mirroredSave = {
      p_business: a.b,
      p_actor: a.u,
      p_company: zm,
      p_review: mirroredReview,
      p_entity: a.entity,
      p_capture: zcapture,
      p_revision: 0,
      p_cutover: new Date().toISOString(),
      p_lines: JSON.stringify([{ ...zl, id: randomUUID(), state: "excluded" }]),
    };
  const mirrored = await rpc("bridge_opening_put", mirroredSave),
    mirror = await one(
      "select request_hash from bridge_opening_reviews where id=$1",
      [mirroredReview],
    );
  await rejects(
    rpc("bridge_opening_activate", {
      p_business: a.b,
      p_actor: a.u,
      p_review: mirroredReview,
      p_revision: mirrored.revision,
      p_hash: mirror.request_hash,
    }),
    /branch_authority_already_active/,
  );
  const zbranch = randomUUID();
  await db.query(
    "insert into company_entities(id,business_group_id,name) values($1,$2,'Synthetic Zoho branch')",
    [zbranch, a.b],
  );
  const zrId = randomUUID(),
    zs = {
      ...mirroredSave,
      p_review: zrId,
      p_entity: zbranch,
      p_lines: JSON.stringify([zl]),
    };
  const zsaved = await rpc("bridge_opening_put", zs);
  const zh = await one(
    "select request_hash from bridge_opening_reviews where id=$1",
    [zrId],
  );
  await rejects(
    rpc("bridge_opening_activate", {
      p_business: a.b,
      p_actor: a.u,
      p_review: zrId,
      p_revision: zsaved.revision,
      p_hash: zh.request_hash,
    }),
    /currency_unsupported/,
  );
  const inrCapture = randomUUID(),
    inr = {
      ...zr,
      version: "v2",
      payload: { ...zr.payload, currency_code: "INR" },
    };
  await rpc("bridge_history_start", {
    p_business: a.b,
    p_actor: a.u,
    p_company: zm,
    p_capture: inrCapture,
    p_source_run: null,
    p_manifest: { counts: { vouchers: 1 } },
  });
  await rpc("bridge_history_stage", {
    p_business: a.b,
    p_actor: a.u,
    p_capture: inrCapture,
    p_records: JSON.stringify([inr]),
  });
  await rpc("bridge_history_publish", {
    p_business: a.b,
    p_actor: a.u,
    p_capture: inrCapture,
  });
  const zd2 = await one("select * from bridge_history_documents where id=$1", [
    zdoc.id,
  ]);
  for (const change of (
    await db.query(
      "select id from bridge_history_changes where document_id=$1 and state='needs_review'",
      [zdoc.id],
    )
  ).rows)
    await rpc("bridge_review_history_change", {
      p_business: a.b,
      p_actor: a.u,
      p_change: change.id,
      p_hash: zd2.content_hash,
      p_note:
        "Synthetic native source currency correction independently reviewed",
    });
  const updated = await rpc("bridge_opening_put", {
    ...zs,
    p_capture: inrCapture,
    p_cutover: new Date().toISOString(),
    p_revision: zsaved.revision,
  });
  const zh2 = await one(
    "select request_hash from bridge_opening_reviews where id=$1",
    [zrId],
  );
  await rpc("bridge_opening_activate", {
    p_business: a.b,
    p_actor: a.u,
    p_review: zrId,
    p_revision: updated.revision,
    p_hash: zh2.request_hash,
  });
  equal(
    Number(
      (
        await one(
          "select verified_due_minor from bridge_opening_bill_balances where line_id=$1",
          [zl.id],
        )
      ).verified_due_minor,
    ),
    300000,
    "Zoho original native invoice establishes its reviewed INR opening due without being recreated",
  );
  equal(
    (
      await one(
        "select count(*)::int n from inventory_units where company_entity_id=$1",
        [zbranch],
      )
    ).n,
    0,
    "Financial-only Zoho opening creates no stock or original invoice",
  );
  const originalScope = (
    await one(
      "select connection_scope from bridge_migration_companies where id=$1",
      [zm],
    )
  ).connection_scope;
  const oldCompanyDocs = (
    await one(
      "select count(*)::int n from bridge_history_documents where company_id=$1",
      [zm],
    )
  ).n;
  await db.query(
    "update accounting_connections set api_domain='https://www.zohoapis.com',accounts_server='https://accounts.zoho.com' where id=$1",
    [zc.id],
  );
  const otherRealm = await rpc("bridge_migration_company", {
    p_business: a.b,
    p_actor: a.u,
    p_connection: zc.id,
    p_provider: "zoho_books",
  });
  equal(
    otherRealm === zm,
    false,
    "Identical Zoho organization numbers in different provider regions never merge company history",
  );
  await rejects(
    rpc("bridge_migration_scope", { p_business: a.b, p_company: zm }),
    /scope_changed/,
  );
  const otherCapture = randomUUID();
  await rpc("bridge_history_start", {
    p_business: a.b,
    p_actor: a.u,
    p_company: otherRealm,
    p_capture: otherCapture,
    p_source_run: null,
    p_manifest: { counts: { vouchers: 1 } },
  });
  await rpc("bridge_history_stage", {
    p_business: a.b,
    p_actor: a.u,
    p_capture: otherCapture,
    p_records: JSON.stringify([{ ...inr, name: "Other region original" }]),
  });
  await rpc("bridge_history_publish", {
    p_business: a.b,
    p_actor: a.u,
    p_capture: otherCapture,
  });
  equal(
    (
      await one(
        "select count(*)::int n from bridge_history_documents where company_id=$1",
        [zm],
      )
    ).n,
    oldCompanyDocs,
    "Same native document number in another region never overwrites an original",
  );
  await rpc("bridge_migration_read_schedule", {
    p_business: a.b,
    p_actor: a.u,
    p_company: otherRealm,
    p_enabled: true,
    p_minutes: 60,
  });
  const reads = (
    await db.query(
      "select id from bridge_active_migration_cloud_companies($1,'reads',20)",
      [a.b],
    )
  ).rows;
  equal(
    reads.some((r) => r.id === otherRealm),
    true,
    "The scheduled reader selects the currently pinned provider region",
  );
  equal(
    reads.some((r) => r.id === zm),
    false,
    "Stale provider registrations cannot block or receive the new source read",
  );
  await rpc("bridge_migration_read_schedule", {
    p_business: a.b,
    p_actor: a.u,
    p_company: zm,
    p_enabled: false,
    p_minutes: 60,
  });
  await db.query(
    "update accounting_connections set api_domain='https://www.zohoapis.in',accounts_server='https://accounts.zoho.in' where id=$1",
    [zc.id],
  );
  equal(
    await rpc("bridge_migration_company", {
      p_business: a.b,
      p_actor: a.u,
      p_connection: zc.id,
      p_provider: "zoho_books",
    }),
    zm,
    "Reconnecting the same native organization and region reuses its original archive",
  );
  equal(
    await rpc("bridge_migration_request_scope", {
      p_business: a.b,
      p_company: zm,
      p_snapshot: { connectionId: zc.id, connectionScope: originalScope },
    }),
    true,
    "A saved request retains its exact pinned connection/provider scope",
  );
  equal(
    await rpc("bridge_migration_request_scope", {
      p_business: a.b,
      p_company: zm,
      p_snapshot: { connectionId: zc.id, connectionScope: "[]" },
    }),
    false,
    "A changed source scope can never dispatch a saved accounting request",
  );
  const before = await one(
    "select count(*)::int n,sum(quantity)::numeric qty from inventory_units where company_entity_id=$1",
    [a.entity],
  );
  await a.publish();
  equal(
    await one(
      "select count(*)::int n,sum(quantity)::numeric qty from inventory_units where company_entity_id=$1",
      [a.entity],
    ),
    before,
    "Repeated identical history is stock-neutral",
  );
  const renamed = structuredClone(a.history);
  renamed[1].name = "Renamed customer";
  renamed[1].version = "2";
  renamed[1].payload.NAME = "Renamed customer";
  renamed[1].payload.ALTERID = "2";
  await a.publish(renamed);
  assert(
    (
      await one(
        "select aliases from bridge_history_documents where company_id=$1 and source_id='customer'",
        [a.company],
      )
    ).aliases.includes("Customer"),
  );
  assertions++;
  equal(
    (
      await one(
        "select count(*)::int n from bridge_history_documents where company_id=$1 and source_id='customer'",
        [a.company],
      )
    ).n,
    1,
    "Rename retains the immutable original source identity",
  );
  const changed = structuredClone(renamed);
  changed.find((x) => x.sourceId === "old-invoice-1")!.cancelled = true;
  changed.push(a.invoice("new-but-backdated", "BACKDATED-NEW"));
  await a.publish(changed);
  const kinds = (
    await db.query(
      "select distinct kind from bridge_history_changes where company_id=$1",
      [a.company],
    )
  ).rows.map((r) => r.kind);
  assert(kinds.includes("cancelled") && kinds.includes("new_backdated"));
  assertions++;
  equal(
    await one(
      "select count(*)::int n,sum(quantity)::numeric qty from inventory_units where company_entity_id=$1",
      [a.entity],
    ),
    before,
    "External cancellation/backdated sale never replays stock",
  );
  await rejects(
    rpc("bridge_historical_payment", {
      ...payment,
      p_event: randomUUID(),
      p_allocations: JSON.stringify([
        { lineId: ao.bills[0].id, amountMinor: 100, revision: 2 },
      ]),
    }),
    /reconciliation/,
  );
  await db.query(
    "update erp_connections set disconnected_at=now() where id=$1",
    [a.c.id],
  );
  equal(
    (
      await one(
        "select count(*)::int n from bridge_history_search($1,$2,$3,$4)",
        [a.b, a.u, a.company, ""],
      )
    ).n > 0,
    true,
    "Saved source history remains searchable while the provider is disconnected",
  );
  await rejects(
    rpc("bridge_prepare_opening_identification", {
      p_business: a.b,
      p_actor: a.u,
      p_line: ao.stock.id,
      p_operation: randomUUID(),
      p_quantity: 1,
    }),
    /scope_changed/,
  );
  await db.query(
    "update erp_connections set disconnected_at=null where id=$1",
    [a.c.id],
  );
  const operationalHead = (
    await one("select run_id from bridge_shop_heads where connection_id=$1", [
      a.c.id,
    ])
  ).run_id;
  const stableConflict = structuredClone(changed);
  stableConflict.find((r) => r.sourceId === "old-invoice-2")!.cancelled = true;
  const rawConflict = await a.publish(stableConflict, true);
  equal(
    (
      await one("select status from bridge_shop_runs where id=$1", [
        rawConflict,
      ])
    ).status,
    "conflict",
    "Original operational mismatch remains blocked in the old reconciliation",
  );
  equal(
    (
      await one("select run_id from bridge_shop_heads where connection_id=$1", [
        a.c.id,
      ])
    ).run_id,
    operationalHead,
    "Source-history publication never approves an operationally conflicting baseline",
  );
  equal(
    (
      await one(
        "select head_capture from bridge_migration_companies where id=$1",
        [a.company],
      )
    ).head_capture,
    rawConflict,
    "A complete stable native change still reaches searchable history and its change queue",
  );
  equal(
    await one(
      "select count(*)::int n,sum(quantity)::numeric qty from inventory_units where company_entity_id=$1",
      [a.entity],
    ),
    before,
    "Publishing stable operational conflicts is stock-neutral",
  );
  const ambiguous = await merchant(false),
    ambiguousHistory = structuredClone(ambiguous.history);
  const duplicate = ambiguousHistory.find(
    (r) => r.sourceId === "old-invoice-2",
  )!;
  (
    (duplicate.payload["ALLLEDGERENTRIES.LIST"] as any[])[0][
      "BILLALLOCATIONS.LIST"
    ] as any[]
  )[0].NAME = "OLD-1";
  const ambiguousCapture = await ambiguous.publish(ambiguousHistory),
    originalAmbiguous = await one(
      "select id from bridge_history_documents where company_id=$1 and source_id='old-invoice-1'",
      [ambiguous.company],
    );
  equal(
    await rpc("bridge_tally_bill_reference_unique", {
      p_company: ambiguous.company,
      p_party: "customer",
      p_reference: "OLD-1",
      p_document: originalAmbiguous.id,
    }),
    false,
    "Two different native vouchers with the same party bill reference cannot be distinguished by invoice number",
  );
  const ambiguousReview = randomUUID(),
    ambiguousLine = {
      id: randomUUID(),
      kind: "receivable",
      state: "verified",
      note: "Synthetic duplicated native bill reference",
      documentId: originalAmbiguous.id,
      facts: {
        partySourceId: "customer",
        partyName: "Customer",
        billReference: "OLD-1",
        originalMinor: 5000000,
        previouslySettledMinor: 2000000,
        openingMinor: 3000000,
      },
    };
  const ambSaved = await rpc("bridge_opening_put", {
    p_business: ambiguous.b,
    p_actor: ambiguous.u,
    p_company: ambiguous.company,
    p_review: ambiguousReview,
    p_entity: ambiguous.entity,
    p_capture: ambiguousCapture,
    p_revision: 0,
    p_cutover: new Date().toISOString(),
    p_lines: JSON.stringify([ambiguousLine]),
  });
  const ambHash = await one(
    "select request_hash from bridge_opening_reviews where id=$1",
    [ambiguousReview],
  );
  await rejects(
    rpc("bridge_opening_activate", {
      p_business: ambiguous.b,
      p_actor: ambiguous.u,
      p_review: ambiguousReview,
      p_revision: ambSaved.revision,
      p_hash: ambHash.request_hash,
    }),
    /bill_reference_ambiguous/,
  );
  const client = await db.connect();
  try {
    await client.query("begin");
    await client.query("set local role authenticated");
    await assert.rejects(
      client.query("select * from bridge_history_documents"),
      /permission denied/,
    );
    assertions++;
    await client.query("rollback");
  } finally {
    client.release();
  }
  console.log(
    `BRG-007 real PostgreSQL passed ${assertions} assertions: two merchants, faithful history, separate current opening, progressive identity, old-bill and split payments, replay, concurrency, cancellation/backdate conflicts and tenant/RLS isolation. All fixtures synthetic; native providers were not called.`,
  );
}
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.end());

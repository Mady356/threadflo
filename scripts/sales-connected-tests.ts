import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { randomUUID } from "node:crypto";
import { salesLocalDB, closeSalesDB, salesDatabase } from "../lib/server/sales-database";
import { salesCommand, visitDetails } from "../lib/server/sales-workspace";
import {
  productionCommand,
  productionData,
  closeProductionDB,
} from "../lib/server/production-workspace";
import type { SalesVisit } from "../lib/threadflo/sales-visit";
import type { OperationalActor } from "../lib/server/operational/authz";
import { AuthError } from "../lib/server/auth";
const actor: OperationalActor = {
  userId: "20000000-0000-4000-8000-000000000001",
  businessId: "20000000-0000-4000-8000-000000000002",
  businessGroupId: "20000000-0000-4000-8000-000000000003",
  role: "owner",
  isDemo: true,
};
const entity = "20000000-0000-4000-8000-000000000004",
  location = "20000000-0000-4000-8000-000000000005",
  customer = "20000000-0000-4000-8000-000000000006";
async function main() {
  const db = salesLocalDB();
  assert(db, "Explicit isolated Sales database required");
  assert.equal(
    (await db.query("select current_database() name")).rows[0].name,
    "threadflo_sales_20261001",
  );
  assert((await db.query("select to_regclass('public.item_tax_profiles') as profiles")).rows[0].profiles,
    "Apply migration 087 to the isolated Sales test database before running this suite");
  await db.query(
    "insert into businesses(id,name) values($1,'Fictional Sales tests') on conflict do nothing",
    [actor.businessId],
  );
  await db.query(
    "insert into business_groups(id,name,auth_business_id,is_demo) values($1,'Fictional Sales tests',$2,true) on conflict do nothing",
    [actor.businessGroupId, actor.businessId],
  );
  await db.query(
    "insert into auth.users(id,email) values($1,'sales-fixture@example.invalid') on conflict do nothing",
    [actor.userId],
  );
  await db.query(
    "insert into users(id,name,role) values($1,'Test operator','owner') on conflict do nothing",
    [actor.userId],
  );
  await db.query(
    "insert into company_entities(id,name,business_group_id) values($1,'Sales fixture branch',$2) on conflict do nothing",
    [entity, actor.businessGroupId],
  );
  await db.query("update company_entities set gstin='27AAACF1234A1Z3',address='1 Fictional Road',gst_registration_review=$2 where id=$1", [entity, {
    gstin: "27AAACF1234A1Z3", kind: "regular", reviewedOn: "2026-09-01", turnoverByYear: {},
  }]);
  await db.query(
    "insert into inventory_locations(id,name,company_entity_id,business_group_id) values($1,'Test shop',$2,$3) on conflict do nothing",
    [location, entity, actor.businessGroupId],
  );
  await db.query(
    "insert into customers(id,name,phone,business_group_id) values($1,'Meena fixture','9999999000',$2) on conflict do nothing",
    [customer, actor.businessGroupId],
  );
  async function item(code: string, price: number) {
    const id = randomUUID();
    await db!.query(
      "insert into products(id,sku,title,business_group_id,status,price) values($1,$2||'-'||left(($1::uuid)::text,8),$2,$3,'active',$4)",
      [id, code, actor.businessGroupId, price],
    );
    await db!.query("select append_item_tax_profile($1,$2,$3,null)", [actor.businessGroupId, id, {
      id: randomUUID(), effectiveFrom: "2025-09-22", status: "approved", hsn: "520812", description: "Fictional taxable cloth",
      category: "fabric", form: "fabric", construction: "woven", fibre: "cotton", rule: "fixed", rate: 5,
      treatment: "standard", source: "manual", reference: "Isolated fixed-rate fixture", evidence: "Review approved for test only.",
    }]);
    await db!.query(
      "insert into inventory_units(id,product_id,company_entity_id,location_id,sku,quantity,status,selling_price,cost_price,metadata) values($1,$2,$3,$4,$5,10,'in_stock',$6,100,'{\"unit\":\"pcs\"}')",
      [randomUUID(), id, entity, location, code, price],
    );
    return {
      id: randomUUID(),
      pid: id,
      name: code,
      code,
      qty: 1,
      unit: "pcs",
      rate: price,
      gst: 0,
      disc: 0,
      handover: "Take now",
    };
  }
  const saree = await item("BS-114", 6900),
    stole = await item("ST-019", 1250),
    dupatta = await item("DP-052", 2400);
  function visit(lines: any[], identified = true): SalesVisit {
    const id = randomUUID();
    return {
      id,
      revision: 0,
      status: "active",
      createdAt: "2026-10-01T10:00:00Z",
      updatedAt: "2026-10-01T10:00:00Z",
      operator: "Test operator",
      context: { buyingFor: "", occasion: "Didn't say", age: "", budget: "" },
      reactions: {},
      requests: [],
      filters: {
        query: "",
        category: "",
        occasion: "",
        liked: false,
        maxPrice: "",
      },
      view: "items",
      scroll: 0,
      payments: [],
      noPurchaseReason: "",
      document: {
        id,
        form: "si",
        h: {
          company_entity_id: entity,
          godown: location,
          party: identified ? customer : "",
          customer_name: identified ? "Meena fixture" : "",
          mobile: identified ? "9999999000" : "",
          date: "2026-10-01",
          tax_inclusive: true,
          supply_mode: "pickup",
        },
        lines: lines.map((l) => ({ ...l, id: randomUUID() })),
        conf: {},
        history: [],
      },
    };
  }
  async function command(
    v: SalesVisit,
    action: string,
    payload: Record<string, unknown> = {},
    eventId = randomUUID(),
  ) {
    const body = structuredClone({
      id: v.id,
      revision: v.revision,
      eventId,
      action,
      document: v,
      payload,
    });
    const result = await salesCommand(actor, body);
    v.revision = result.revision;
    return { result, body };
  }
  const counter = visit([saree, stole]);
  counter.payments = [{ id: randomUUID(), mode: "UPI", amount: 8150 }];
  // Sales-only port: PR38 fc775370e4dd9b3c8cb5797f7a7237cb5d1a6305.
  // auth.users and the legacy operational users row do not grant membership.
  // The authoritative production sign-in contract provisions user_profiles.
  const scopeFacts = (await db.query(`select
    (select role from user_profiles where user_id=$1 and business_id=$2) authoritative_role,
    exists(select 1 from business_groups where id=$3 and auth_business_id=$2) group_matches,
    exists(select 1 from company_entities where id=$4 and business_group_id=$3) branch_matches,
    exists(select 1 from customers where id=$5 and business_group_id=$3) customer_matches`,
    [actor.userId,actor.businessId,actor.businessGroupId,entity,customer])).rows[0];
  assert.deepEqual(scopeFacts,{authoritative_role:null,group_matches:true,branch_matches:true,customer_matches:true});
  async function operationalSnapshot() {
    const tables=["sales_visits","sales_visit_lines","sales_visit_events","sales_receipts","sale_entries","sale_line_items","inventory_units","inventory_movements","accounting_transactions","sales_return_resolutions","sales_order_invoice_allocations","sales_order_reservations"];
    return Promise.all(tables.map(async table=>({table,rows:(await db!.query(`select coalesce(jsonb_agg(row order by row::text),'[]') value from (select to_jsonb(t) row from ${table} t) rows`)).rows[0].value})));
  }
  async function rejectedWithoutChanges(operation: () => Promise<unknown>, expected: RegExp) {
    const before=await operationalSnapshot();
    await assert.rejects(operation,expected);
    assert.deepEqual(await operationalSnapshot(),before,"Rejected scope checks must leave stock, visits, money and audit records unchanged");
  }
  async function rejectedScope(operator: OperationalActor, operation: () => Promise<unknown>) {
    await assert.rejects(
      db!.query("select customer_master_scope($1,$2,$3,$4)",[operator.businessId,operator.businessGroupId,entity,operator.userId]),
      (error: unknown) => Boolean(error && typeof error === "object" && "code" in error && error.code === "42501" && "message" in error && error.message === "customer_scope_denied"),
      "The real SQL scope guard rejects this identity before any mutation",
    );
    const before=await operationalSnapshot();
    await assert.rejects(operation,(error: unknown) => error instanceof AuthError && error.status === 403 && error.code === "sales_scope_denied" && error.message === "You are not authorised to save this sale.");
    assert.deepEqual(await operationalSnapshot(),before,"An explicit SQL scope denial must leave stock, visits, money and audit records unchanged");
  }
  await rejectedScope(actor,()=>command(counter,"confirm"));
  await db.query("insert into user_profiles(user_id,business_id,full_name,role) values($1,$2,'Test operator','owner')",[actor.userId,actor.businessId]);
  await db.query("select customer_master_scope($1,$2,$3,$4)",[actor.businessId,actor.businessGroupId,entity,actor.userId]);

  const foreignBusiness=randomUUID(),foreignGroup=randomUUID(),foreignEntity=randomUUID(),foreignCustomer=randomUUID(),foreignActor=randomUUID(),salesActorId=randomUUID(),otherBranch=randomUUID(),otherLocation=randomUUID();
  await db.query("insert into businesses(id,name) values($1,'Other fictional business')",[foreignBusiness]);
  await db.query("insert into business_groups(id,name,auth_business_id,is_demo) values($1,'Other fictional group',$2,true)",[foreignGroup,foreignBusiness]);
  await db.query("insert into company_entities(id,name,business_group_id) values($1,'Other business branch',$2),($3,'Ungrantable Sales branch',$4)",[foreignEntity,foreignGroup,otherBranch,actor.businessGroupId]);
  await db.query("insert into inventory_locations(id,name,company_entity_id,business_group_id) values($1,'Other branch shop',$2,$3)",[otherLocation,otherBranch,actor.businessGroupId]);
  await db.query("insert into customers(id,name,phone,business_group_id) values($1,'Other business customer','9999999000',$2)",[foreignCustomer,foreignGroup]);
  await db.query("insert into auth.users(id,email) values($1,'foreign-sales@example.invalid'),($2,'allowed-sales@example.invalid')",[foreignActor,salesActorId]);
  await db.query("insert into users(id,name,role) values($1,'Other business owner','owner'),($2,'Allowed Sales employee','salesperson')",[foreignActor,salesActorId]);
  await db.query("insert into user_profiles(user_id,business_id,full_name,role) values($1,$2,'Other business owner','owner'),($3,$4,'Allowed Sales employee','sales')",[foreignActor,foreignBusiness,salesActorId,actor.businessId]);
  const requestFor=(v:SalesVisit)=>({id:v.id,revision:v.revision,eventId:randomUUID(),action:"confirm",document:structuredClone(v),payload:{}});
  await rejectedScope({...actor,userId:foreignActor},()=>salesCommand({...actor,userId:foreignActor},requestFor(counter)));
  const foreignParty=visit([stole]);foreignParty.document.h.party=foreignCustomer;
  await rejectedWithoutChanges(()=>salesCommand(actor,requestFor(foreignParty)),/Choose a customer/);
  await db.query("insert into entity_access(user_id,company_entity_id,permissions) values($1,$2,$3)",[actor.userId,entity,{view:false,sales_entry:false}]);
  await rejectedScope(actor,()=>command(counter,"confirm"));
  await db.query("delete from entity_access where user_id=$1 and company_entity_id=$2",[actor.userId,entity]);
  const salesActor={...actor,userId:salesActorId,role:"sales" as const};
  await rejectedWithoutChanges(()=>salesCommand(salesActor,requestFor(counter)),/authorised|authorized/);
  await db.query("insert into entity_access(user_id,company_entity_id,permissions) values($1,$2,$3)",[salesActorId,entity,{view:true,sales_entry:true,browse_sale_products:true}]);
  await db.query("select customer_master_scope($1,$2,$3,$4)",[actor.businessId,actor.businessGroupId,entity,salesActorId]);
  await assert.rejects(db.query("select customer_master_scope($1,$2,$3,$4)",[actor.businessId,actor.businessGroupId,otherBranch,salesActorId]),/customer_scope_denied/);
  const foreignBranchVisit=visit([stole]);foreignBranchVisit.document.h.company_entity_id=otherBranch;foreignBranchVisit.document.h.godown=otherLocation;
  await rejectedWithoutChanges(()=>salesCommand(salesActor,requestFor(foreignBranchVisit)),/authorised|authorized/);
  const employeeVisit=visit([stole]);employeeVisit.payments=[{id:randomUUID(),mode:"Cash",amount:1250}];
  const employeeResult=await salesCommand(salesActor,requestFor(employeeVisit));
  assert.equal(employeeResult.status,"confirmed");assert.equal(Number(employeeResult.total),1250);
  console.log("PASS connected Sales scope: missing authoritative membership, foreign actor/customer, explicit owner branch denial and ungranted Sales branch all refused atomically; provisioned owner and branch-granted Sales employee accepted.");
  const a = await command(counter, "confirm");
  assert.equal(Number(a.result.total), 8150);
  assert.equal(Number(a.result.paid), 8150);
  assert(a.result.fulfilled);
  assert(a.result.lines.every((l: any) => !l.production_job_id));
  await salesCommand(actor, a.body);
  await assert.rejects(
    salesCommand(actor, { ...a.body, payload: { changed: true } }),
    /changed inputs/,
  );
  const mixed = visit(
    [
      saree,
      {
        ...dupatta,
        handover: "Collect later",
        service: "Add tassels",
        instructions: "Gold tassels both ends",
        measurements: "3 inch",
        readyDate: "2026-10-02",
        serviceCharge: 0,
      },
    ],
    true,
  );
  mixed.payments = [{ id: randomUUID(), mode: "Cash", amount: 7000 }];
  const referenceId = randomUUID();
  await db.query(
    "insert into media_assets(id,business_group_id,uploaded_by,media_type,storage_url,file_name,mime_type,file_size,purpose,source,metadata) values($1,$2,$3,'image','isolated-reference','reference.png','image/png',1,'job_issue','upload',$4)",
    [
      referenceId,
      actor.businessGroupId,
      actor.userId,
      {
        job: mixed.id,
        salesVisit: mixed.id,
        entity,
        localFixtureBytes: "AA==",
      },
    ],
  );
  mixed.document.lines[1].reference = `/api/sales/media?id=${referenceId}`;
  await command(mixed, "save");
  const manual = visit([{ ...dupatta, handover: "Collect later", service: "Hem", instructions: "Shorten hem", measurements: "2 cm", readyDate: "2026-10-22", serviceCharge: 0 }], true);
  manual.payments = [{ id: randomUUID(), mode: "Cash", amount: 1650 }];
  const manualResult = await command(manual, "confirm");
  const manualLine = manualResult.result.lines[0];
  assert(manualLine.task_id);
  assert.equal(manualLine.production_job_id, null);
  assert.equal(manualLine.readiness, "Awaiting work");
  await assert.rejects(command(manual, "handover", { lines: [{ id: manualLine.id, quantity: 1 }] }), /alteration_not_ready/);
  const started = await command(manual, "alteration_status", { lineId: manualLine.id, status: "in_progress" });
  assert.equal(started.result.lines[0].readiness, "Being worked on");
  const manualReady = await command(manual, "alteration_status", { lineId: manualLine.id, status: "ready" });
  await salesCommand(actor, manualReady.body); // exact replay, no extra history
  await command(manual, "handover", { lines: [{ id: manualLine.id, quantity: 1 }] });
  assert.equal((await db.query("select status, jsonb_array_length(status_history) n from alteration_requests where id=$1", [manualLine.task_id])).rows[0].n, 3);
  assert.equal((await visitDetails(actor, manual.id)).lines[0].alterationStatus, "collected");
  assert.equal((await db.query("select count(*) n from production_jobs where workspace->>'salesVisitId'=$1", [manual.id])).rows[0].n, "0");
  assert.equal((await db.query("select count(*) n from production_jobs where workspace->>'salesVisitId'=$1", [mixed.id])).rows[0].n, "0");
  // Build the historical auto-assignment path, preserving today's reviewed tax
  // evidence and restoring the complete installed command after the fixture.
  const modernCommand = (await db.query("select pg_get_functiondef('public.sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure) definition")).rows[0].definition;
  await db.query(await readFile("supabase/migrations/034_sales_connected_visit.sql", "utf8"));
  const legacyBody = {id:mixed.id, revision:mixed.revision, eventId:randomUUID(), action:"confirm", document:structuredClone(mixed), payload:{}};
  const plainBody = structuredClone(legacyBody);
  delete plainBody.document.document.lines[1].service;
  const parameters = await salesCommand(actor, plainBody, true);
  parameters.p_document.document.lines[1].service = legacyBody.document.document.lines[1].service;
  parameters.p_financial.lines[1].service = "Add tassels";
  const legacy = await salesDatabase().rpc("sales_visit_command", parameters);
  await db.query(modernCommand);
  assert.ifError(legacy.error);
  const b = {result:await visitDetails(actor,mixed.id)};
  mixed.revision = b.result.revision;
  assert.equal(Number(b.result.total) - Number(b.result.paid), 2300);
  const retained = b.result.lines.find((l: any) => l.production_job_id);
  assert(retained);
  assert.equal(retained.readiness, "Awaiting work");
  assert.deepEqual(
    (
      await db.query("select workspace from production_jobs where id=$1", [
        retained.production_job_id,
      ])
    ).rows[0].workspace.references,
    [`/api/production/media?id=${referenceId}`],
  );
  await assert.rejects(
    command(mixed, "handover", {
      lines: [{ id: retained.id, quantity: 1, serviceComplete: true }],
    }),
    /production_not_ready/,
  );
  process.env.THREADFLO_PRODUCTION_TEST_DATABASE_URL =
    process.env.THREADFLO_SALES_TEST_DATABASE_URL;
  const worker = randomUUID();
  await db.query(
    "insert into external_parties(id,name,party_type,business_group_id) values($1,'Test worker','karigar',$2)",
    [worker, actor.businessGroupId],
  );
  let job = (await productionData(actor, entity)).jobs.find(
    (j) => j.id === retained.production_job_id,
  )!;
  assert(job);
  job.worker = worker;
  job = (
    await productionCommand(actor, entity, {
      id: job.id,
      revision: job.revision,
      operationId: randomUUID(),
      action: "save",
      payload: {},
      document: job,
    })
  ).job;
  job = (
    await productionCommand(actor, entity, {
      id: job.id,
      revision: job.revision,
      operationId: randomUUID(),
      action: "issue",
      payload: {},
    })
  ).job;
  assert.equal(
    (await visitDetails(actor, mixed.id)).lines.find(
      (l: any) => l.id === retained.id,
    ).readiness,
    "Being worked on",
  );
  job = (
    await productionCommand(actor, entity, {
      id: job.id,
      revision: job.revision,
      operationId: randomUUID(),
      action: "receive",
      payload: {
        location,
        lines: job.outputs.map((o) => ({
          outputId: o.id,
          quantity: o.quantity,
          held: 0,
        })),
      },
    })
  ).job;
  assert.equal(job.status, "completed");
  const ready = await visitDetails(actor, mixed.id);
  assert.equal(
    ready.lines.find((l: any) => l.id === retained.id).readiness,
    "Ready",
  );
  assert.equal(Number(ready.paid), 7000);
  const collected = await command(mixed, "handover", {
    lines: [{ id: retained.id, quantity: 1 }],
  });
  assert(collected.result.fulfilled);
  assert.equal(Number(collected.result.paid), 7000);
  await command(mixed, "payment", {
    payments: [{ id: randomUUID(), mode: "UPI", amount: 2300 }],
  });
  assert.equal(
    (
      await db.query(
        "select sum(quantity) n from inventory_units where metadata->>'salesLine'=$1 and status='in_stock'",
        [retained.id],
      )
    ).rows[0].n,
    null,
  );
  const anonymous = visit([], false);
  anonymous.reactions[saree.pid] = "like";
  await command(anonymous, "save");
  assert.equal((await visitDetails(actor, anonymous.id)).status, "active");
  await command(anonymous, "no_purchase");
  assert.equal((await visitDetails(actor, anonymous.id)).sale_id, null);
  // Inserts in one transaction share created_at; SQL row order is not an
  // identity. Return the saree explicitly, never whichever row came first.
  const returnLine = a.result.lines.find((line: any) => line.snapshot.pid === saree.pid);
  assert(returnLine, "Confirmed saree must be available for return");
  const returned = await command(counter, "return", {
    outcome: "Refund",
    location,
    lines: [
      {
        id: returnLine.id,
        quantity: 1,
        condition: "Unworn, tags on",
        disposition: "Hold for check",
      },
    ],
  });
  assert.equal(Number(returned.result.returned), 6900);
  await assert.rejects(
    command(counter, "return", {
      outcome: "Refund",
      location,
      lines: [
        {
          id: returnLine.id,
          quantity: 1,
          condition: "Unworn, tags on",
          disposition: "Hold for check",
        },
      ],
    }),
    /return_exceeds/,
  );
  const replacementItem = await item("KS-208", 12400),
    original = visit([saree], true);
  original.payments = [{ id: randomUUID(), mode: "UPI", amount: 6900 }];
  const paidOriginal = await command(original, "confirm");
  const replacement = visit([replacementItem], true);
  replacement.payments = [{ id: randomUUID(), mode: "UPI", amount: 5500 }];
  replacement.exchange = {
    sourceId: original.id,
    sourceRevision: original.revision,
    location,
    value: 6900,
    lines: [
      {
        id: paidOriginal.result.lines[0].id,
        quantity: 1,
        condition: "Unworn, tags on",
        disposition: "Hold for check",
      },
    ],
  };
  const exchanged = await command(replacement, "exchange");
  assert.equal(Number(exchanged.result.total), 12400);
  assert.equal(Number(exchanged.result.paid), 12400);
  assert(exchanged.result.fulfilled);
  await salesCommand(actor, exchanged.body);
  const credit = (
    await db.query(
      "select sum(credit_remaining) n from sales_return_resolutions where visit_id=$1",
      [original.id],
    )
  ).rows[0];
  assert.equal(Number(credit.n), 0);
  const unpaid = visit([saree], true);
  unpaid.payments = [{ id: randomUUID(), mode: "Cash", amount: 4600 }];
  const unpaidResult = await command(unpaid, "confirm");
  const prohibited = visit([replacementItem], true);
  prohibited.exchange = {
    ...replacement.exchange,
    sourceId: unpaid.id,
    sourceRevision: unpaid.revision,
    lines: [
      { ...replacement.exchange.lines[0], id: unpaidResult.result.lines[0].id },
    ],
  };
  prohibited.payments = replacement.payments;
  await assert.rejects(command(prohibited, "exchange"), /unpaid balance/);
  const stockout = visit([{ ...saree, qty: 999 }], true);
  await assert.rejects(command(stockout, "confirm"), /stock changed/);
  assert.equal(
    (
      await db.query(
        "select count(*) n from sale_entries where sales_visit_id=$1",
        [stockout.id],
      )
    ).rows[0].n,
    "0",
  );
  // The canonical chain already installed 056/068. Reapplying historical
  // command-text migrations here would replace today's wrapped catalogue
  // command or fail its intentionally version-specific payment anchor.
  assert.equal((await db.query(`select exists(select 1 from information_schema.columns where table_schema='public' and table_name='products' and column_name='wholesale_rate') product_wholesale`)).rows[0].product_wholesale,
    true,"Apply the canonical wholesale product pricing migration before testing wholesale");
  const wholesaleItem = await item("Wholesale bulk", 200);
  await db.query("update products set wholesale_rate=150 where id=$1", [wholesaleItem.pid]);
  const wholesale = visit([{ ...wholesaleItem, qty: 3, rate: 150, handover: "Collect later" }], true);
  wholesale.document.h.sale_type = "Wholesale";
  wholesale.context.occasion = "Wholesale stock";
  wholesale.payments = [{ id: randomUUID(), mode: "Bank transfer", amount: 100 }];
  const wholesaleSaved = await command(wholesale, "confirm");
  assert.equal(Number(wholesaleSaved.result.total), 450);
  assert.equal(Number(wholesaleSaved.result.paid), 100);
  await command(wholesale, "payment", { payments: [{ id: randomUUID(), mode: "Bank transfer", amount: 350 }] });
  const wholesaleCollected = await command(wholesale, "handover", { lines: [{ id: wholesaleSaved.result.lines[0].id, quantity: 3 }] });
  assert.equal(Number(wholesaleCollected.result.paid), 450);
  assert.equal(wholesaleCollected.result.fulfilled, true);
  console.log("PASS wholesale quantity/rate → bank-transfer deposit → later balance payment → collection");
  for (const [price, residual] of [
    [6900, undefined],
    [1250, "Store credit"],
    [1250, "Refund"],
  ] as const) {
    const source = visit([await item("Exchange source", 6900)], true);
    source.payments = [{ id: randomUUID(), mode: "UPI", amount: 6900 }];
    const issued = await command(source, "confirm"),
      target = visit([await item("Replacement", price)], true);
    target.exchange = {
      sourceId: source.id,
      sourceRevision: source.revision,
      location,
      value: 6900,
      residual,
      lines: [
        {
          id: issued.result.lines[0].id,
          quantity: 1,
          condition: "Unworn, tags on",
          disposition: "Hold for check",
        },
      ],
    };
    const result = await command(target, "exchange");
    assert.equal(Number(result.result.paid), price);
    const remainder: { amount: string } = (
      await db.query(
        "select sum(credit_remaining) amount from sales_return_resolutions where visit_id=$1",
        [source.id],
      )
    ).rows[0];
    assert.equal(
      Number(remainder.amount),
      residual === "Store credit" ? 5650 : 0,
    );
  }
  const lastPiece = await item("Last piece", 100);
  await db.query("update inventory_units set quantity=1 where product_id=$1", [
    lastPiece.pid,
  ]);
  const contenders = [visit([lastPiece]), visit([lastPiece])];
  contenders.forEach(
    (v) => (v.payments = [{ id: randomUUID(), mode: "Cash", amount: 100 }]),
  );
  const race = await Promise.allSettled(
    contenders.map((v) => command(v, "confirm")),
  );
  assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
  const later = visit(
    [
      {
        ...(await item("Later pickup", 100)),
        qty: 2,
        handover: "Collect later",
      },
    ],
    true,
  );
  later.payments = [{ id: randomUUID(), mode: "Cash", amount: 200 }];
  const pickup = await command(later, "confirm");
  const handoverBody = {
    id: later.id,
    revision: later.revision,
    action: "handover",
    payload: { lines: [{ id: pickup.result.lines[0].id, quantity: 1 }] },
  };
  const handovers = await Promise.allSettled([
    salesCommand(actor, { ...handoverBody, eventId: randomUUID() }),
    salesCommand(actor, { ...handoverBody, eventId: randomUUID() }),
  ]);
  assert.equal(handovers.filter((r) => r.status === "fulfilled").length, 1);
  const afterPickup = await visitDetails(actor, later.id);
  assert.equal(Number(afterPickup.lines[0].handed), 1);
  assert.equal(Number(afterPickup.paid), 200);
  const returnBody = {
    id: later.id,
    revision: afterPickup.revision,
    action: "return",
    payload: {
      location,
      outcome: "Refund",
      lines: [
        {
          id: pickup.result.lines[0].id,
          quantity: 1,
          condition: "Damaged",
          disposition: "Hold for check",
        },
      ],
    },
  };
  const returns = await Promise.allSettled([
    salesCommand(actor, { ...returnBody, eventId: randomUUID() }),
    salesCommand(actor, { ...returnBody, eventId: randomUUID() }),
  ]);
  assert.equal(returns.filter((r) => r.status === "fulfilled").length, 1);
  await assert.rejects(
    visitDetails({ ...actor, businessId: randomUUID() }, counter.id),
    /not found/,
  );
  await assert.rejects(
    visitDetails({ ...actor, role: "sales", userId: randomUUID() }, counter.id),
    /not found/,
  );
  console.log(
    "PASS: equal/cheaper exchange with explicit residual credit/refund; concurrent last-piece sale, partial handover and competing return; cross-business and revoked-location reads.",
  );
  console.log(
    "PASS C/E: atomic 6900 return + 12400 replacement + 5500 receipt, duplicate exchange, no duplicate credit, unpaid-original rejection, stockout rollback.",
  );
  console.log(
    "PASS: counter sale; manual alteration checkout/status/collection without Production jobs; historical linked Sales/Production collection/payment; no free customer stock; anonymous likes/no-purchase; payload-bound retry; original-value held refund.",
  );
  const preview = visit([await item("Preview saree", 6900)], true);
  preview.payments = [{ id: randomUUID(), mode: "UPI", amount: 6900 }];
  await command(preview, "confirm");
  console.log(
    JSON.stringify({
      entity,
      location,
      counter: counter.id,
      mixed: mixed.id,
      work: job.id,
    }),
  );
}
void main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeSalesDB();
    await closeProductionDB();
  });

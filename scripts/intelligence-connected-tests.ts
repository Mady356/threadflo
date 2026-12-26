import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  intelligenceLocalDB,
  closeIntelligenceDB,
} from "../lib/server/intelligence-database";
import {
  executeReport,
  reportSnapshot,
} from "../lib/server/intelligence-reports";
import {
  prepare,
  command,
  chatDetails,
  send,
  scope,
} from "../lib/server/intelligence-workspace";
import { previewDelivery } from "../lib/intelligence/workspace";
import { resolvePeriod, reportDefinition } from "../lib/intelligence/reports";
import type { OperationalActor } from "../lib/server/operational/authz";
import type { VoucherDocument } from "../lib/threadflo/voucher-config";
// Ask is off by default; this suite asks questions on purpose.
process.env.INTELLIGENCE_ASK_ENABLED = "1";
const id = (n: number) =>
  `30000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor: OperationalActor = {
    userId: id(1),
    businessId: id(2),
    businessGroupId: id(3),
    role: "owner",
    isDemo: true,
  },
  entity = id(4),
  location = id(5);
async function main() {
  const db = intelligenceLocalDB();
  assert(db, "Explicit isolated local database required");
  for (const file of [
    "029_intelligence_workspace.sql",
    "034_sales_connected_visit.sql",
    "035_intelligence_ask_reports.sql",
  ])
    await db.query(await readFile("supabase/migrations/" + file, "utf8"));
  await db.query(
    await readFile(
      "supabase/migrations/035_intelligence_ask_reports.sql",
      "utf8",
    ),
  );
  await db.query(
    "insert into businesses(id,name) values($1,'Intelligence fixture') on conflict do nothing",
    [actor.businessId],
  );
  await db.query(
    "insert into auth.users(id,email) values($1,'intelligence@example.invalid'),($2,'other@example.invalid') on conflict do nothing",
    [actor.userId, id(9)],
  );
  await db.query(
    "insert into user_profiles(user_id,business_id,role,full_name) values($1,$2,'owner','Test operator'),($3,$2,'purchase','Test clerk') on conflict(user_id) do nothing",
    [actor.userId, actor.businessId, id(9)],
  );
  await db.query(
    "insert into business_groups(id,name,auth_business_id,is_demo) values($1,'Intelligence fixture',$2,true) on conflict do nothing",
    [actor.businessGroupId, actor.businessId],
  );
  await db.query(
    "insert into company_entities(id,business_group_id,name,reporting_timezone) values($1,$2,'Test branch','Asia/Kolkata') on conflict do nothing",
    [entity, actor.businessGroupId],
  );
  await db.query(
    "insert into inventory_locations(id,name,company_entity_id,business_group_id) values($1,'Test shop',$2,$3) on conflict do nothing",
    [location, entity, actor.businessGroupId],
  );
  // Scoped to this fixture branch so other isolated fixtures in the same database do not suppress the seed.
  const count = Number(
    (await db.query("select count(*) from sale_entries where company_entity_id=$1", [entity])).rows[0].count,
  );
  if (!count) {
    // Fixture D: independently stored dated invoices, not canned report responses.
    for (const [date, total, n] of [
      ["2026-09-15", 1248600, 412],
      ["2026-08-15", 1177900, 400],
    ] as const) {
      for (let i = 0; i < n; i++) {
        const part = Math.floor((total * 100) / n),
          value = (i === n - 1 ? total * 100 - part * (n - 1) : part) / 100;
        await db.query(
          "insert into sale_entries(id,business_group_id,company_entity_id,invoice_number,sale_date,total,status) values($1,$2,$3,$4,$5,$6,'confirmed')",
          [
            randomUUID(),
            actor.businessGroupId,
            entity,
            `${date}-${i}`,
            date,
            value,
          ],
        );
      }
    }
    // Fixture C is a distinct fixed period to avoid mixing with fixture D.
    for (const [date, totals] of [
      ["2026-07-15", [188300, 103500, 92400]],
      ["2026-06-15", [191700, 109200, 161000]],
    ] as const) {
      for (let i = 0; i < 128; i++) {
        const group = i % 3,
          groupSize = [43, 43, 42][group],
          part = Math.floor((totals[group] * 100) / groupSize),
          last = i + 3 >= 128,
          amount =
            (last ? totals[group] * 100 - part * (groupSize - 1) : part) / 100,
          visit = randomUUID(),
          sale = randomUUID();
        await db.query(
          "insert into sales_visits(id,business_id,business_group_id,company_entity_id,location_id,created_by,document,status,total) values($1,$2,$3,$4,$5,$6,$7,'confirmed',$8)",
          [
            visit,
            actor.businessId,
            actor.businessGroupId,
            entity,
            location,
            actor.userId,
            { document: { h: { customer_name: "Fixture buyer" } } },
            amount,
          ],
        );
        await db.query(
          "insert into sale_entries(id,business_group_id,company_entity_id,sales_visit_id,invoice_number,sale_date,total,status) values($1,$2,$3,$4,$5,$6,$7,'confirmed')",
          [
            sale,
            actor.businessGroupId,
            entity,
            visit,
            `Saree-${date}-${i}`,
            date,
            amount,
          ],
        );
        await db.query(
          "insert into sales_visit_lines(id,visit_id,snapshot,quantity,total) values($1,$2,$3,1,$4)",
          [
            randomUUID(),
            visit,
            {
              name: "Reviewed saree",
              category: "Sarees",
              reviewedMerchandiseTypes: [
                ["Banarasi", "Cotton", "Organza"][group],
              ],
            },
            amount,
          ],
        );
      }
    }
  }
  const fixed = {
    kind: "sales",
    period: "fixed",
    from: "2026-09-01",
    to: "2026-09-30",
    group: "day",
  };
  const sales = await executeReport(actor, entity, fixed);
  assert.equal(sales.total, 1248600);
  assert.equal(sales.previous, 1177900);
  assert.equal(sales.count, 412);
  assert.equal(sales.change, 6);
  assert.equal(sales.sourceCount, 412);
  assert.equal(sales.sources.length, 50);
  assert.equal(sales.groups.length, 30);
  const sarees = await executeReport(actor, entity, {
    kind: "sales",
    period: "fixed",
    from: "2026-07-01",
    to: "2026-07-31",
    category: "Sarees",
    group: "type",
  });
  assert.equal(sarees.total, 384200);
  assert.equal(sarees.previous, 461900);
  assert.equal(sarees.count, 128);
  assert.deepEqual(
    sarees.groups.map((g) => [g.label, g.total, g.previous]).sort(),
    [
      ["Banarasi", 188300, 191700],
      ["Cotton", 103500, 109200],
      ["Organza", 92400, 161000],
    ],
  );
  assert.equal((await reportSnapshot(actor, sales.id, 50)).sources.length, 50);
  await assert.rejects(
    reportSnapshot({ ...actor, userId: id(9) }, sales.id),
    /not found/,
  );
  const before = sales.total;
  await db.query("update sale_entries set total=total+1 where id=$1", [
    sales.sources[0].id,
  ]);
  assert.equal((await reportSnapshot(actor, sales.id)).total, before);
  await db.query("update sale_entries set total=total-1 where id=$1", [
    sales.sources[0].id,
  ]);
  await assert.rejects(
    executeReport(actor, entity, { ...fixed, group: "type" }),
    /reconcile/,
  );
  assert.throws(
    () => resolvePeriod(reportDefinition({ ...fixed, from: "2020-01-01" })),
    /366/,
  );
  assert.equal(resolvePeriod(reportDefinition({kind:'sales',period:'month'}),new Date('2026-09-30T18:29:59Z'),'Asia/Kolkata').from,'2026-09-01');
  assert.equal(resolvePeriod(reportDefinition({kind:'sales',period:'month'}),new Date('2026-09-30T18:30:01Z'),'Asia/Kolkata').from,'2026-10-01');
  assert.equal(resolvePeriod(reportDefinition({kind:'sales',period:'lastMonth'}),new Date('2024-03-15T00:00:00Z'),'Asia/Kolkata').to,'2024-02-29');
  const doc: VoucherDocument = {
    id: randomUUID(),
    form: "pe",
    h: {
      company_entity_id: entity,
      purchase_stage: "received",
      freight: 0,
      vchr: "PE/26-27/0418",
      supplier_name: "Shree Balaji Textiles",
      date: "2026-09-29",
    },
    lines: [
      {
        id: "a",
        pid: id(8),
        name: "Non-taxed fixture goods",
        code: "FIXTURE",
        qty: 1,
        rate: 42300,
        gst: 0,
      },
    ],
    conf: {},
    history: [],
  };
  const p = previewDelivery(doc, 850);
  assert.equal(p.before.total, 42300);
  assert.equal(p.after.total, 43150);
  const taxed = previewDelivery(
    { ...doc, lines: [{ ...doc.lines[0], rate: 40000, gst: 5 }] },
    850,
  );
  assert.equal(taxed.after.total, 42893);
  // Migration 040 requires received purchase lines to reference a real product in the business.
  await db.query(
    "insert into products(id,title,status,business_group_id) values($1,'Non-taxed fixture goods','active',$2) on conflict do nothing",
    [id(8), actor.businessGroupId],
  );
  const purchaseId = randomUUID(),
    chat = randomUUID();
  doc.id = purchaseId;
  await db.query(
    "insert into purchase_entries(id,business_group_id,company_entity_id,total,status) values($1,$2,$3,42300,'draft')",
    [purchaseId, actor.businessGroupId, entity],
  );
  await db.query(
    "insert into purchase_invoice_receipts(business_id,draft_id,business_group_id,purchase_id,document,line_ids,stage,received_by) values($1,$2,$3,$4,$5,'[]','received',$6)",
    [
      actor.businessId,
      randomUUID(),
      actor.businessGroupId,
      purchaseId,
      doc,
      actor.userId,
    ],
  );
  await db.query(
    "insert into intelligence_threads(id,business_id,user_id,entity_id,domain,title,record_id) values($1,$2,$3,$4,'purchase','Delivery review',$5)",
    [chat, actor.businessId, actor.userId, entity, purchaseId],
  );
  const proposal = await prepare(actor, chat, 850);
  assert.equal(
    Number(
      (
        await db.query("select total from purchase_entries where id=$1", [
          purchaseId,
        ])
      ).rows[0].total,
    ),
    42300,
  );
  await Promise.all([
    command(actor, proposal.id, "apply", proposal.after_document),
    command(actor, proposal.id, "apply", proposal.after_document),
  ]);
  assert.equal(
    Number(
      (
        await db.query("select total from purchase_entries where id=$1", [
          purchaseId,
        ])
      ).rows[0].total,
    ),
    43150,
  );
  assert.equal(
    Number(
      (
        await db.query(
          "select count(*) from intelligence_audit where operation_id=$1",
          [proposal.id],
        )
      ).rows[0].count,
    ),
    1,
  );
  await assert.rejects(
    command(actor, proposal.id, "apply", {
      ...proposal.after_document,
      h: { ...proposal.after_document.h, freight: 999 },
    }),
    /tampered/,
  );
  const stale = await prepare(actor, chat, 900);
  await db.query(
    "update purchase_invoice_receipts set document=jsonb_set(document,'{h,freight}','851') where purchase_id=$1",
    [purchaseId],
  );
  assert.equal(
    (await command(actor, stale.id, "apply", stale.after_document)).proposal
      .status,
    "stale",
  );
  const expiring = await prepare(actor, chat, 950);
  await db.query(
    "update intelligence_proposals set expires_at=now()-interval '1 second' where id=$1",
    [expiring.id],
  );
  assert.equal(
    (await command(actor, expiring.id, "apply", expiring.after_document))
      .proposal.status,
    "expired",
  );
  const archived = await prepare(actor, chat, 1000);
  await db.query("update intelligence_threads set archived=true where id=$1", [
    chat,
  ]);
  assert.equal(
    (
      await db.query("select status from intelligence_proposals where id=$1", [
        archived.id,
      ])
    ).rows[0].status,
    "discarded",
  );
  await assert.rejects(
    command(actor, archived.id, "apply", archived.after_document),
    /not_executable/,
  );
  await db.query("update intelligence_threads set archived=false where id=$1", [
    chat,
  ]);
  const run = randomUUID();
  await db.query(
    "insert into intelligence_runs(id,thread_id,question,created_at) values($1,$2,'Interrupted question',now()-interval '5 minutes')",
    [run, chat],
  );
  assert.equal(
    (await chatDetails(actor, chat)).runs.find((r) => r.id === run)?.status,
    "interrupted",
  );
  assert.equal(
    (await db.query("select status from intelligence_runs where id=$1", [run]))
      .rows[0].status,
    "running",
  );
  await assert.rejects(
    chatDetails({ ...actor, userId: id(9) }, chat),
    /not found/,
  );
  await db.query(
    "insert into entity_access(user_id,company_entity_id,permissions) values($1,$2,'{\"view\":false}')",
    [actor.userId, entity],
  );
  await assert.rejects(scope(actor, entity, "sales"), /not available/);
  await assert.rejects(reportSnapshot(actor, sales.id), /not available/);
  await db.query(
    "delete from entity_access where user_id=$1 and company_entity_id=$2",
    [actor.userId, entity],
  );
  const businessChat = randomUUID();
  await db.query(
    "insert into intelligence_threads(id,business_id,user_id,entity_id,domain,title) values($1,$2,$3,$4,'business','Ask directly')",
    [businessChat, actor.businessId, actor.userId, entity],
  );
  const request = {
    threadId: businessChat,
    runId: randomUUID(),
    question: "Review purchase",
  };
  const first = await send(actor, request),
    second = await send(actor, request);
  assert.equal(first.runs.length, 1);
  assert.equal(second.runs.length, 1);
  assert(first.runs[0].answer.candidates.length);
  await assert.rejects(
    send(actor, { ...request, question: "Different request" }),
    /identity changed/,
  );
  const search = await db.query(
    "select intelligence_search_threads($1,$2,$3,$4,false,$5,0) matches",
    [
      actor.businessId,
      actor.userId,
      entity,
      "Interrupted question",
      ["purchase", "business"],
    ],
  );
  assert(search.rows[0].matches.some((t: any) => t.id === chat));
  const otherSearch = await db.query(
    "select intelligence_search_threads($1,$2,$3,$4,false,$5,0) matches",
    [
      actor.businessId,
      id(9),
      entity,
      "Interrupted question",
      ["purchase", "business"],
    ],
  );
  assert.equal(otherSearch.rows[0].matches.length, 0);
  const pageEntity = id(14);
  await db.query(
    "insert into company_entities(id,business_group_id,name,reporting_timezone) values($1,$2,'Pagination fixture','Asia/Kolkata') on conflict do nothing",
    [pageEntity, actor.businessGroupId],
  );
  if (
    !Number(
      (
        await db.query(
          "select count(*) from sale_entries where company_entity_id=$1",
          [pageEntity],
        )
      ).rows[0].count,
    )
  )
    await db.query(
      "insert into sale_entries(id,business_group_id,company_entity_id,invoice_number,sale_date,total,status) select gen_random_uuid(),$1,$2,'PAGE-'||n,'2026-04-01',case when n=1051 then 2 when n=1052 then 999 else 1 end,case when n=1051 then 'returned' when n=1052 then 'cancelled' else 'confirmed' end from generate_series(1,1052)n",
      [actor.businessGroupId, pageEntity],
    );
  const pageReport = await executeReport(actor, pageEntity, {
    kind: "sales",
    period: "fixed",
    from: "2026-04-01",
    to: "2026-04-01",
    compare: false,
  });
  assert.equal(pageReport.total, 1052);
  assert.equal(pageReport.count, 1051);
  assert.equal(pageReport.sourceCount, 1051);
  for(const kind of ['stock','jobs','suppliers','purchases'] as const){const result=await executeReport(actor,entity,{kind});assert.equal(result.definition.kind,kind);assert.equal(result.entityId,entity)}
  const supplierDue=await executeReport(actor,entity,{kind:'payments',side:'suppliers'});assert.equal(supplierDue.total,null);assert(supplierDue.partial);
  const mixLocation=randomUUID(),mixVisit=randomUUID(),mixSale=randomUUID();await db.query("insert into inventory_locations(id,name,company_entity_id,business_group_id) values($1,'Mixed classification fixture',$2,$3)",[mixLocation,pageEntity,actor.businessGroupId]);
  await db.query("insert into sales_visits(id,business_id,business_group_id,company_entity_id,location_id,created_by,document,status,total) values($1,$2,$3,$4,$5,$6,$7,'confirmed',1200)",[mixVisit,actor.businessId,actor.businessGroupId,pageEntity,mixLocation,actor.userId,{document:{h:{customer_name:'Mixed invoice buyer'}}}]);
  await db.query("insert into sale_entries(id,business_group_id,company_entity_id,sales_visit_id,invoice_number,sale_date,total,status) values($1,$2,$3,$4,'Mixed-category','2026-05-05',1200,'confirmed')",[mixSale,actor.businessGroupId,pageEntity,mixVisit]);
  for(const [category,types,total] of [['Sarees',['Banarasi'],600],['Dupattas',['Cotton'],400],['Sarees',[],100],['Sarees',['Cotton','Organza'],100]] as const)await db.query('insert into sales_visit_lines(id,visit_id,snapshot,quantity,total) values($1,$2,$3,1,$4)',[randomUUID(),mixVisit,{name:'Reviewed fixture',category,reviewedMerchandiseTypes:types},total]);
  const mixed=await executeReport(actor,pageEntity,{kind:'sales',period:'fixed',from:'2026-05-05',to:'2026-05-05',location:mixLocation,category:'Sarees',group:'type',compare:false});assert.equal(mixed.total,800);assert.equal(mixed.count,1);assert.equal(mixed.sourceCount,3);assert(mixed.groups.some(g=>g.label==='Unclassified'&&g.total===100));assert(mixed.groups.some(g=>g.label==='Multiple / unallocated types'&&g.total===100));
  const firstSource = pageReport.sources[0];
  const original = (
    await db.query("select total from sale_entries where id=$1", [
      firstSource.id,
    ])
  ).rows[0].total;
  await db.query("update sale_entries set total=null where id=$1", [
    firstSource.id,
  ]);
  try {
    await assert.rejects(
      executeReport(actor, pageEntity, pageReport.definition),
      /source amount is missing/,
    );
  } finally {
    await db.query("update sale_entries set total=$1 where id=$2", [
      original,
      firstSource.id,
    ]);
  }
  const provider = process.env.INTELLIGENCE_TEST_PROVIDER,
    key = process.env.OPENAI_API_KEY;
  process.env.INTELLIGENCE_TEST_PROVIDER = "";
  delete process.env.OPENAI_API_KEY;
  try {
    const failed = await send(actor, {
      threadId: businessChat,
      runId: randomUUID(),
      question: "Sales this month",
    });
    assert.equal(failed.runs.at(-1)?.status, "failed");
    assert.equal((await executeReport(actor, entity, fixed)).total, 1248600);
  } finally {
    process.env.INTELLIGENCE_TEST_PROVIDER = provider;
    if (key) process.env.OPENAI_API_KEY = key;
  }
  await db.query("select intelligence_delete_thread($1,$2,$3)", [
    actor.businessId,
    actor.userId,
    chat,
  ]);
  assert.equal(
    Number(
      (
        await db.query(
          "select count(*) from intelligence_audit where operation_id=$1",
          [proposal.id],
        )
      ).rows[0].count,
    ),
    1,
  );
  await assert.rejects(chatDetails(actor, chat), /not found/);
  const evidenceId = randomUUID(),
    evidenceChat = randomUUID();
  const evidenceDoc = {
    ...doc,
    id: evidenceId,
    h: { ...doc.h, vchr: "OCR-FIXTURE-ONLY", freight: 0 },
    extractedInvoice: {
      document_type: "purchase_invoice",
      supplier: {
        name: "Fictional supplier",
        gstin: null,
        phone: null,
        address: null,
        state: null,
      },
      invoice: {
        invoice_number: "OCR-FIXTURE-ONLY",
        invoice_date: "2026-09-29",
        due_date: null,
        currency: "INR",
      },
      items: [],
      charges: [
        {
          kind: "freight",
          description: "Delivery on retained extraction",
          amount: 850,
          gst_percent: 0,
          tax_amount: 0,
          page_number: 2,
        },
      ],
      totals: {
        subtotal: 42300,
        discount: 0,
        tax: 0,
        rounding: 0,
        grand_total: 43150,
      },
      payment_terms: null,
      confidence: {
        overall: 0.9,
        supplier: 0.9,
        invoice_number: 0.9,
        invoice_date: 0.9,
        items: 0.9,
        totals: 0.9,
      },
      quality_issues: [],
    },
  };
  await db.query(
    "insert into purchase_entries(id,business_group_id,company_entity_id,total,status) values($1,$2,$3,42300,'draft')",
    [evidenceId, actor.businessGroupId, entity],
  );
  await db.query(
    "insert into purchase_invoice_receipts(business_id,draft_id,business_group_id,purchase_id,document,line_ids,stage,received_by) values($1,$2,$3,$4,$5,'[]','received',$6)",
    [
      actor.businessId,
      randomUUID(),
      actor.businessGroupId,
      evidenceId,
      evidenceDoc,
      actor.userId,
    ],
  );
  await db.query(
    "insert into intelligence_threads(id,business_id,user_id,entity_id,domain,title,record_id) values($1,$2,$3,$4,'purchase','OCR evidence fixture',$5)",
    [evidenceChat, actor.businessId, actor.userId, entity, evidenceId],
  );
  const evidenceRun = await send(actor, {
    threadId: evidenceChat,
    runId: randomUUID(),
    question: "Add missing delivery",
  });
  const evidenceProposal = evidenceRun.proposals[0];
  assert.equal(evidenceProposal.after_totals.total, 43150);
  assert.equal(evidenceProposal.basis.kind, "invoice_extraction");
  assert.equal(evidenceProposal.basis.page, 2);
  assert.equal(
    Number(
      (
        await db.query("select total from purchase_entries where id=$1", [
          evidenceId,
        ])
      ).rows[0].total,
    ),
    42300,
  );
  console.log(
    "PASS: purchase-specific retained OCR freight prepares 42,300 → 43,150 without applying; extraction basis/page retained, no model-invented evidence. This fixture validates stored extraction metadata, not a hosted document read.",
  );
  const clerk={...actor,userId:id(9),role:'purchase' as const},clerkChat=randomUUID();
  await db.query("insert into entity_access(user_id,company_entity_id,permissions) select $1,$2,'{\"view\":true,\"purchase_entry\":true}' where not exists(select 1 from entity_access where user_id=$1 and company_entity_id=$2)",[clerk.userId,entity]);
  await db.query("insert into intelligence_threads(id,business_id,user_id,entity_id,domain,title,record_id) values($1,$2,$3,$4,'purchase','Private clerk review',$5)",[clerkChat,actor.businessId,clerk.userId,entity,evidenceId]);
  const shared=await prepare(clerk,clerkChat,950);await assert.rejects(command(clerk,shared.id,'apply',shared.after_document),/must approve/);await command(clerk,shared.id,'request',null);await assert.rejects(chatDetails(actor,clerkChat),/not found/);assert.equal((await command(actor,shared.id,'apply',shared.after_document)).proposal.status,'applied');
  await assert.rejects(executeReport({...actor,businessGroupId:randomUUID()},entity,fixed),/not available/);
  console.log('PASS: clerk cannot apply; eligible owner receives proposal only, never the private conversation; foreign business-group scope rejected.');
  console.log(
    "PASS: private message-body search; aggregation beyond 1,000 rows; returned/cancelled gross-value semantics; missing source amount fails closed; provider unavailable with reports still usable; audit survives deletion.",
  );
  console.log(
    "PASS: real PostgreSQL migrations twice; 412-invoice summary + 128-invoice Type comparison; source pagination; immutable private snapshots; permission revocation; monetary preview/tax; concurrent exact approval and single audit; changed-payload replay rejection; stale/expiry/archive; read-only polling; question-first persisted candidates + idempotent request.",
  );
  console.log(
    "Local deterministic planner only. Hosted storage, RLS gateway and paid model execution remain unverified.",
  );
}
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(closeIntelligenceDB);

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { salesV2FinancialFixture, id } from "./sales-v2-financial-fixture";
import { saleTax, voucherTotalsFromTax } from "../lib/tax/sales";
import type { TaxProfile } from "../lib/tax/classification";
import type { VoucherDocument } from "../lib/threadflo/voucher-config";
async function main() {
  const db = await salesV2FinancialFixture();
  try {
    await db.exec(
      await readFile(
        "supabase/migrations/20261124125013_sales_customer_service_worklist.sql",
        "utf8",
      ),
    );
    const worklist = async (query = "", offset = 0, actor = id(9)) =>
      (
        await db.query<any>(
          "select sales_v2_service_worklist($1,$2,$3,$4,$5,$6,$7) result",
          [id(1), id(2), id(3), actor, query, { statuses: ["open"] }, offset],
        )
      ).rows[0].result;
    const custody = id(1200),
      line = id(1201),
      service = id(1202);
    const serviceLineId = id(1205),
      referenceAsset = id(1206);
    await db.query(
      "insert into capture_assets(id,business_id,user_id,entity_id,status,target_type,target_id,line_id) values($1,$2,$3,$4,'stored','draft',$5,$6)",
      [referenceAsset, id(1), id(9), id(3), custody, serviceLineId],
    );
    await db.query(
      "insert into external_parties(id,business_group_id,name,party_type) values($1,$2,'Fictional tailor','tailor')",
      [id(1203), id(2)],
    );
    const command = async (
      request: Record<string, unknown>,
      operation: string = randomUUID(),
      actor = id(9),
    ) =>
      (
        await db.query<any>(
          "select sales_v2_custody_command($1,$2,$3,$4,$5,$6,$7) result",
          [id(1), id(2), id(3), actor, custody, operation, request],
        )
      ).rows[0].result;
    const intake = {
        action: "intake",
        revision: 0,
        customer: id(200),
        location: id(5),
        garment: "Customer blue blouse",
        instructions: "Shorten sleeves",
        quote: 1200,
        received: true,
        serviceLineId,
        referenceAssets: [referenceAsset],
      },
      intakeOp = randomUUID();
    const received = await command(intake, intakeOp);
    assert.equal(received.custody.stage, "received");
    assert.equal(received.custody.service_line_id, serviceLineId);
    assert.deepEqual(received.referenceAssets, [referenceAsset]);
    const orderDocument = (
      await db.query<any>("select document from sales_orders where id=$1", [
        custody,
      ])
    ).rows[0].document;
    await assert.rejects(
      db.query("select sales_order_command($1,$2,$3,$4,$5,'save',$6)", [
        id(1),
        id(2),
        id(9),
        id(3),
        randomUUID(),
        orderDocument,
      ]),
      /manage_customer_garment_through_custody/,
    );
    await assert.rejects(
      db.query(
        "update capture_assets set removal_requested_at=now() where id=$1",
        [referenceAsset],
      ),
      /saved_sales_reference_must_be_retained/,
    );
    assert.deepEqual(await command(intake, intakeOp), received);
    assert.equal(
      (await db.query<any>("select count(*) n from inventory_units")).rows[0].n,
      0,
      "Customer garment intake creates no merchant stock",
    );
    assert.equal(
      (await db.query<any>("select count(*) n from production_jobs")).rows[0].n,
      0,
      "Intake creates no automatic Production job",
    );
    assert.equal(
      (await db.query<any>("select count(*) n from sale_entries")).rows[0].n,
      0,
    );
    await assert.rejects(
      command({
        action: "receive",
        revision: 1,
        location: id(5),
        confirmed: true,
      }),
      /custody_receive_location_required/,
    );
    const issued = await command({
      action: "issue",
      revision: 1,
      karigar: id(1203),
      confirmed: true,
    });
    assert.equal(issued.custody.stage, "with_karigar");
    await assert.rejects(
      command({
        action: "issue",
        revision: 2,
        karigar: id(1203),
        confirmed: true,
      }),
      /custody_not_at_store/,
    );
    const ready = await command({
      action: "receive",
      revision: 2,
      location: id(5),
      confirmed: true,
    });
    assert.equal(ready.custody.stage, "ready");
    assert.equal((await worklist()).items[0].stage, "ready");
    await assert.rejects(
      command({ action: "handover", revision: 3, confirmed: true }),
      /ready_invoiced_service_required/,
    );
    const profile: TaxProfile = {
      id: id(1204),
      effectiveFrom: "2025-09-22",
      status: "approved",
      hsn: "999799",
      description: "Fictional service classification for isolated tests only",
      category: "service",
      form: "service",
      construction: "",
      fibre: "",
      rule: "fixed",
      treatment: "standard",
      rate: 18,
      source: "manual",
      reference: "Fictional reviewed SAC",
      evidence: "Not a tax recommendation",
    };
    await db.query(
      "insert into products(id,business_group_id,title,sku,status,metadata) values($1,$2,'Sleeve alteration','SERVICE-1','active','{\"unit\":\"service\"}')",
      [service, id(2)],
    );
    await db.query("select append_item_tax_profile($1,$2,$3,null)", [
      id(2),
      service,
      profile,
    ]);
    const doc: VoucherDocument = {
      id: id(1210),
      form: "si",
      h: {
        date: "2026-11-23",
        company_entity_id: id(3),
        godown: id(5),
        party: id(200),
        seller_gstin: "27AAACF1234A1Z3",
        tax_inclusive: true,
        supply_mode: "pickup",
      },
      lines: [
        {
          id: line,
          pid: service,
          name: "Sleeve alteration",
          code: "SERVICE-1",
          qty: 1,
          unit: "service",
          rate: 1200,
          tax_profile: JSON.stringify(profile),
          custom: true,
          handover: "Collect later",
          serviceOnly: true,
          sourceCustodyId: custody,
          sourceCustodyRevision: 3,
        },
      ],
      conf: {},
      history: [],
    };
    const tax = saleTax(doc);
    assert.deepEqual(tax.issues, []);
    doc.taxSnapshot = tax.snapshot!;
    const totals = voucherTotalsFromTax(doc, tax.snapshot!);
    const visit = { id: doc.id, revision: 0, status: "active", document: doc },
      event = randomUUID(),
      payload = {
        requestHash: event,
        payments: [{ id: event, amount: 1200, mode: "UPI" }],
      },
      financial = {
        ...totals,
        lines: totals.lines.map((l) => ({
          ...l,
          settledAmount: l.amount + totals.round,
        })),
      };
    const confirm = async () =>
      (
        await db.query<any>(
          "select sales_visit_command($1,$2,$3,$4,0,$5,'confirm',$6,$7,$8,false) result",
          [id(1), id(2), id(9), doc.id, event, visit, payload, financial],
        )
      ).rows[0].result;
    const invoiced = await confirm();
    assert.deepEqual(await confirm(), invoiced);
    assert.equal(Number(invoiced.total), 1200);
    const exactServiceSO = (
      await db.query<any>("select document from sales_orders where id=$1", [
        custody,
      ])
    ).rows[0].document;
    assert.equal(
      Number(exactServiceSO.lines[0].invoiced),
      1,
      "Actual SI consumed all financial service demand",
    );
    const beforeRead = (
      await db.query<any>(
        "select (select count(*) from inventory_movements)::int stock,(select count(*) from sales_receipts)::int money,(select count(*) from sales_customer_custody_events)::int custody",
      )
    ).rows[0];
    const pendingPhysical = await worklist();
    assert.equal(pendingPhysical.items.length, 1);
    assert.equal(pendingPhysical.items[0].id, custody);
    assert.equal(
      pendingPhysical.items[0].stage,
      "ready",
      "Invoicing does not hide a garment awaiting physical handover",
    );
    assert.deepEqual(
      (
        await db.query<any>(
          "select (select count(*) from inventory_movements)::int stock,(select count(*) from sales_receipts)::int money,(select count(*) from sales_customer_custody_events)::int custody",
        )
      ).rows[0],
      beforeRead,
      "Worklist read has no stock/money/custody writes",
    );
    assert.equal(
      (await db.query<any>("select count(*) n from inventory_units")).rows[0].n,
      0,
      "Service invoice does not mint or sell a garment barcode",
    );
    assert.equal(
      (await db.query<any>("select count(*) n from inventory_movements"))
        .rows[0].n,
      0,
      "No phantom owned stock movement",
    );
    assert.equal(
      (
        await db.query<any>(
          "select stage from sales_customer_custody where id=$1",
          [custody],
        )
      ).rows[0].stage,
      "ready",
      "Invoice never automatically hands customer garment over",
    );
    const handoverOp = randomUUID(),
      handed = await command(
        { action: "handover", revision: 3, confirmed: true },
        handoverOp,
      );
    assert.equal(handed.custody.stage, "handed_over");
    assert.equal(
      (await worklist()).items.length,
      0,
      "Only actual physical handover removes a garment from unfinished alterations",
    );
    assert.deepEqual(
      await command(
        { action: "handover", revision: 3, confirmed: true },
        handoverOp,
      ),
      handed,
    );
    assert.equal(
      (
        await db.query<any>(
          "select count(*) n from sales_handovers where visit_id=$1",
          [doc.id],
        )
      ).rows[0].n,
      1,
    );
    assert.equal(
      (
        await db.query<any>("select fulfilled from sales_visits where id=$1", [
          doc.id,
        ])
      ).rows[0].fulfilled,
      true,
    );
    for (let n = 0; n < 41; n++)
      await db.query("select sales_v2_custody_command($1,$2,$3,$4,$5,$6,$7)", [
        id(1),
        id(2),
        id(3),
        id(9),
        randomUUID(),
        randomUUID(),
        {
          action: "intake",
          revision: 0,
          customer: id(200),
          location: id(5),
          garment: `Fictional paging blouse ${n}`,
          instructions: "Original instruction",
          quote: 1200,
          received: true,
        },
      ]);
    const first = await worklist(),
      last = await worklist("", 40);
    assert.equal(first.items.length, 40);
    assert.equal(first.next, 40);
    assert.equal(last.items.length, 1);
    assert.equal(last.next, null);
    assert.equal(
      new Set([...first.items, ...last.items].map((r: any) => r.id)).size,
      41,
    );
    const target = last.items[0];
    assert.equal(
      (await worklist(target.reference)).items[0].id,
      target.id,
      "Search runs before bounded limit",
    );
    await assert.rejects(worklist("", 0, id(8)), /scope|authoris|actor/i);
    const permissions = (
      await db.query<any>(
        "select prosecdef definer,has_function_privilege('anon',oid,'execute') anon,has_function_privilege('authenticated',oid,'execute') authenticated,has_function_privilege('service_role',oid,'execute') service from pg_proc where oid='sales_v2_service_worklist(uuid,uuid,uuid,uuid,text,jsonb,integer)'::regprocedure",
      )
    ).rows[0];
    assert.deepEqual(permissions, {
      definer: false,
      anon: false,
      authenticated: false,
      service: true,
    });
    console.log(
      `PASS customer-owned custody (${db.native?"native PostgreSQL":"PGlite"}): explicit intake -> worker -> physical return -> service-only1200 SI/UPI -> separate handover; fully-invoiced ready garment retained until handover; bounded service worklist40/1, prelimit search, INVOKER/scope/default-deny, zero read stock/money/custody writes and exact replays.`,
    );
  } finally {
    await db.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});

import assert from "node:assert/strict";
import type { ProductionFixtureDB } from "./production-fixture-db";
import { validSalesReturnDocument } from "../lib/threadflo/sales-return-documents";
import { validSalesExchangeLink } from "../lib/threadflo/sales-exchange-links";
import { randomUUID } from "node:crypto";

export async function assertAftercareDocuments(db: ProductionFixtureDB) {
  const returns = (
    await db.query<any>(
      "select * from public.sales_return_documents order by created_at,event_id",
    )
  ).rows;
  const refunds = (
    await db.query<any>(
      "select * from public.sales_refund_documents order by created_at,operation_id",
    )
  ).rows;
  assert(
    returns.length > 0,
    "The real physical-return commands create SR documents",
  );
  assert(refunds.length > 0, "Actual refund commands create RF documents");
  assert.equal(
    new Set(returns.map((d) => `${d.company_entity_id}:${d.reference}`)).size,
    returns.length,
  );
  assert.equal(
    new Set(refunds.map((d) => `${d.company_entity_id}:${d.reference}`)).size,
    refunds.length,
  );
  for (const doc of returns) {
    const normal = {
      ...doc,
      amount: Number(doc.amount),
      accounting_date:
        doc.accounting_date instanceof Date
          ? doc.accounting_date.toISOString().slice(0, 10)
          : String(doc.accounting_date),
      created_at:
        doc.created_at instanceof Date
          ? doc.created_at.toISOString()
          : String(doc.created_at),
    };
    assert(
      validSalesReturnDocument(normal, doc.visit_id),
      "Original SR snapshots pass the actual UI/API decoder",
    );
    assert.match(doc.reference, /^SR\/\d{4}\/\d{6}$/);
    const source = (
      await db.query<any>(
        "select sum(amount)::numeric amount,count(*)::integer n from public.sales_return_resolutions where visit_id=$1 and event_id=$2",
        [doc.visit_id, doc.event_id],
      )
    ).rows[0];
    assert.equal(Number(doc.amount), Number(source.amount));
    assert.equal(doc.snapshot.lines.length, source.n);
    for (const line of doc.snapshot.lines) {
      const actual = (
        await db.query<any>(
          "select r.quantity,r.amount,s.condition,l.snapshot from public.sales_return_resolutions r join public.sales_returns s on s.id=r.return_id join public.sales_visit_lines l on l.id=r.line_id where r.id=$1 and r.event_id=$2",
          [line.resolutionId, doc.event_id],
        )
      ).rows[0];
      assert.equal(line.amount, Number(actual.amount));
      assert.equal(line.quantity, Number(actual.quantity));
      assert.equal(line.condition, actual.condition);
      assert.equal(line.name, actual.snapshot.name);
      assert.equal(line.code, actual.snapshot.code);
    }
  }
  for (const doc of refunds) {
    assert.match(doc.reference, /^RF\/\d{4}\/\d{6}$/);
    const operation = (
      await db.query<any>(
        "select request_snapshot from public.sales_refund_payment_operations where id=$1",
        [doc.operation_id],
      )
    ).rows[0].request_snapshot;
    assert.equal(
      Number(doc.amount),
      operation.payments.reduce((n: number, p: any) => n + Number(p.amount), 0),
    );
    assert.equal(doc.snapshot.verification, "staff_recorded");
    assert.equal(doc.snapshot.methods.length, operation.payments.length);
    for (const payment of doc.snapshot.methods) {
      const actual = (
        await db.query<any>(
          "select r.amount,e.payload from public.sales_receipts r join public.sales_visit_events e on e.id=r.event_id where r.id=$1 and r.visit_id=$2",
          [payment.receiptId, doc.visit_id],
        )
      ).rows[0];
      assert.equal(Number(actual.amount), payment.amount);
      assert.equal(actual.payload.refundMethod, payment.method);
      assert.equal(actual.payload.refundReference, payment.reference);
    }
  }
  const exchanges = (
    await db.query<any>(
      "select e.id,e.visit_id,e.payload,d.business_id,d.business_group_id,d.company_entity_id,d.created_by from public.sales_visit_events e join public.sales_return_documents d on d.event_id=(e.payload->>'returnEvent')::uuid where e.kind='exchange'",
    )
  ).rows;
  assert(
    exchanges.length > 0,
    "The real atomic exchanges supply original/replacement linkage",
  );
  for (const exchange of exchanges) {
    for (const visit of [exchange.visit_id, exchange.payload.originalVisit]) {
      const result = (
        await db.query<any>(
          "select public.sales_v2_exchange_links($1,$2,$3,$4,$5,0) result",
          [
            exchange.business_id,
            exchange.business_group_id,
            exchange.company_entity_id,
            exchange.created_by,
            visit,
          ],
        )
      ).rows[0].result;
      const link = result.links.find(
        (row: any) => row.operationId === exchange.id,
      );
      assert(validSalesExchangeLink(link, visit));
      assert.equal(link.originalVisitId, exchange.payload.originalVisit);
      assert.equal(link.returnEventId, exchange.payload.returnEvent);
      assert.equal(link.replacementVisitId, exchange.visit_id);
      assert(link.returnDocument,"A prospective exchange has its actual SR document");
      assert.equal(link.returnDocument.event_id, exchange.payload.returnEvent);
      assert(
        link.payments.every((p: any) =>
          ["Cash", "UPI", "Card", "Bank transfer"].includes(p.method),
        ),
        "Applied return credit is not new cash",
      );
    }
  }
  // A replay of a genuinely historical event is not authority to invent a new
  // SR number or a physical return. Fixture evidence is deliberately sparse.
  const source = returns[0],
    historical = randomUUID(),
    before = (
      await db.query<any>(
        "select count(*)::integer n from public.sales_return_documents",
      )
    ).rows[0].n;
  await db.query(
    "insert into public.sales_visit_events(id,visit_id,business_id,kind,payload,actor_id,request_hash,result_snapshot) values($1,$2,$3,'return','{}',$4,$5,'{\"legacy\":true}')",
    [
      historical,
      source.visit_id,
      source.business_id,
      source.created_by,
      historical,
    ],
  );
  const replay = (
    await db.query<any>(
      "select public.sales_visit_command($1,$2,$3,$4,1,$5,'return','{}',$6,'{}',true) result",
      [
        source.business_id,
        source.business_group_id,
        source.created_by,
        source.visit_id,
        historical,
        { requestHash: historical },
      ],
    )
  ).rows[0].result;
  assert.deepEqual(replay, { legacy: true });
  assert.equal(
    (
      await db.query<any>(
        "select count(*)::integer n from public.sales_return_documents",
      )
    ).rows[0].n,
    before,
    "Historical replay never numbers or backfills a missing return document",
  );
  for (const table of ["sales_return_documents", "sales_refund_documents"]) {
    assert.equal(
      (
        await db.query<any>(
          "select relrowsecurity rls from pg_class where oid=$1::regclass",
          [`public.${table}`],
        )
      ).rows[0].rls,
      true,
    );
    for (const role of ["anon", "authenticated"]) {
      const perms = (
        await db.query<any>(
          "select has_table_privilege($1,$2,'select') can_read,has_table_privilege($1,$2,'insert') can_write",
          [role, `public.${table}`],
        )
      ).rows[0];
      assert.equal(perms.can_read, false);
      assert.equal(perms.can_write, false);
    }
    await assert.rejects(
      db.exec(`update public.${table} set reference='FORGED'`),
      /aftercare_document_is_immutable/,
    );
    await assert.rejects(
      db.exec(`delete from public.${table}`),
      /aftercare_document_is_immutable/,
    );
  }
  const privateCommands = [
    "sales_capture_return_document(uuid,uuid,uuid,uuid,uuid,jsonb)",
    "sales_refund_before_v2_documents(uuid,uuid,uuid,uuid,uuid,uuid,uuid,integer,jsonb,date,boolean)",
  ];
  for (const signature of privateCommands)
    for (const role of ["anon", "authenticated", "service_role"])
      assert.equal(
        (
          await db.query<any>(
            "select has_function_privilege($1,$2,'execute') allowed",
            [role, `public.${signature}`],
          )
        ).rows[0].allowed,
        false,
      );
  for (const role of ["anon", "authenticated"])
    assert.equal(
      (
        await db.query<any>(
          "select has_function_privilege($1,'public.sales_v2_exchange_links(uuid,uuid,uuid,uuid,uuid,integer)','execute') allowed",
          [role],
        )
      ).rows[0].allowed,
      false,
    );
  console.log(
    "PASS actual SR/RF documents: source-event totals/identities/condition/payment methods, stable per-entity FY references, exact replay exercised by finance suite, immutable/RLS/private-command guards; no historical-number backfill or inferred payment.",
  );
}

import assert from "node:assert/strict";
import type { ProductionFixtureDB } from "./production-fixture-db";
import { readStoreCreditHistory } from "../lib/threadflo/sales-store-credit";

export async function assertStoreCreditDocuments(db: ProductionFixtureDB) {
  const documents = (
    await db.query<any>(
      "select * from sales_store_credit_documents order by created_at,event_id",
    )
  ).rows;
  const allocations = (
    await db.query<any>(
      "select * from sales_store_credit_document_allocations order by created_at,event_id,grant_id",
    )
  ).rows;
  assert(documents.some((d) => d.source_kind === "return"));
  assert(documents.some((d) => d.source_kind === "adjustment"));
  assert(
    allocations.length >= 2,
    "Actual returned and ADJ credit redemptions have linked source allocations",
  );
  assert.equal(
    new Set(documents.map((d) => `${d.company_entity_id}:${d.reference}`)).size,
    documents.length,
  );
  for (const doc of documents) {
    assert.match(doc.reference, /^SC\/\d{4}\/\d{6}$/);
    const grants = (
      await db.query<any>(
        "select * from sales_store_credit_document_grants where document_event_id=$1 order by grant_id",
        [doc.event_id],
      )
    ).rows;
    assert.equal(
      grants.reduce((n, g) => n + Math.round(Number(g.amount) * 100), 0),
      Math.round(Number(doc.amount) * 100),
    );
    assert.equal(grants.length, doc.snapshot.grants.length);
    if (doc.source_kind === "return") {
      const sr = (
        await db.query<any>(
          "select * from sales_return_documents where event_id=$1",
          [doc.event_id],
        )
      ).rows[0];
      assert.equal(doc.snapshot.returnReference, sr.reference);
      assert.deepEqual(doc.snapshot.lines, sr.snapshot.lines);
    } else {
      assert.equal(
        doc.snapshot.returnReference,
        null,
        "An amount correction has no invented physical return",
      );
    }
    const history = (
      await db.query<any>(
        "select sales_v2_store_credit_history($1,$2,$3,$4,$5,null,0) result",
        [
          doc.business_id,
          doc.business_group_id,
          doc.company_entity_id,
          doc.created_by,
          doc.customer_id,
        ],
      )
    ).rows[0].result;
    const packet = readStoreCreditHistory(
      {
        ...history,
        documentVersion: 1,
        documents: history.documents.slice(0, 30),
        allocations: history.allocations.slice(0, 30),
        next:
          history.documents.length > 30 || history.allocations.length > 30
            ? 30
            : null,
      },
      { entity: doc.company_entity_id, customer: doc.customer_id },
    );
    const projected = packet.documents.find((d) => d.event_id === doc.event_id);
    assert(projected);
    const available = (
      await db.query<any>(
        "select sales_v2_customer_credits($1,$2,$3,$4,$5) result",
        [
          doc.business_id,
          doc.business_group_id,
          doc.company_entity_id,
          doc.created_by,
          doc.customer_id,
        ],
      )
    ).rows[0].result;
    assert.equal(
      Math.round(packet.available * 100),
      available.credits.reduce(
        (n: number, g: any) => n + Math.round(g.remaining * 100),
        0,
      ),
    );
    for (const grant of available.credits.filter((g: any) =>
      grants.some((row) => row.grant_id === g.id),
    )) {
      assert.equal(grant.documentReference, doc.reference);
      assert.equal(grant.documentEvent, doc.event_id);
      assert.equal(grant.returnReference, doc.snapshot.returnReference);
    }
  }
  for (const row of allocations) {
    const event = (
      await db.query<any>(
        "select payload from sales_visit_events where id=$1 and visit_id=$2 and kind='confirm'",
        [row.event_id, row.target_visit_id],
      )
    ).rows[0];
    const grant = event.payload.creditAllocations.find(
      (g: any) => g.id === row.grant_id,
    );
    assert(grant);
    assert.equal(Number(row.amount), grant.amount);
    const target = (
      await db.query<any>("select document from sales_visits where id=$1", [
        row.target_visit_id,
      ])
    ).rows[0];
    assert.equal(
      row.snapshot.invoice,
      target.document.document.h.issued_invoice_number,
    );
    assert(row.snapshot.items.length > 0);
  }
  const first = documents[0];
  const before = (
    await db.query<any>(
      "select (select count(*) from inventory_movements) stock,(select count(*) from sales_receipts) money,(select count(*) from sales_visit_events) events",
    )
  ).rows[0];
  await db.query("select sales_v2_store_credit_history($1,$2,$3,$4,$5,$6,0)", [
    first.business_id,
    first.business_group_id,
    first.company_entity_id,
    first.created_by,
    first.customer_id,
    first.visit_id,
  ]);
  await assert.rejects(
    db.query("select sales_v2_store_credit_history($1,$2,$3,$4,$5,null,-1)", [
      first.business_id,
      first.business_group_id,
      first.company_entity_id,
      first.created_by,
      first.customer_id,
    ]),
    /invalid_credit_history_page/,
  );
  await assert.rejects(
    db.query("select sales_v2_store_credit_history($1,$2,$3,$4,$5,null,0)", [
      first.business_id,
      first.business_group_id,
      first.company_entity_id,
      "99999999-0000-4000-8000-000000000001",
      first.customer_id,
    ]),
    /scope|permission/,
  );
  assert.deepEqual(
    (
      await db.query<any>(
        "select (select count(*) from inventory_movements) stock,(select count(*) from sales_receipts) money,(select count(*) from sales_visit_events) events",
      )
    ).rows[0],
    before,
    "Reading SC history changes no stock, receipt or event",
  );
  for (const table of [
    "sales_store_credit_documents",
    "sales_store_credit_document_grants",
    "sales_store_credit_document_allocations",
  ]) {
    assert.equal(
      (
        await db.query<any>(
          "select relrowsecurity enabled from pg_class where oid=$1::regclass",
          [table],
        )
      ).rows[0].enabled,
      true,
    );
    for (const role of ["anon", "authenticated"]) {
      const access = (
        await db.query<any>(
          "select has_table_privilege($1,$2,'select') read,has_table_privilege($1,$2,'insert') write",
          [role, table],
        )
      ).rows[0];
      assert.equal(access.read, false);
      assert.equal(access.write, false);
    }
    await assert.rejects(
      db.exec(`delete from ${table}`),
      /aftercare_document_is_immutable/,
    );
  }
  const adjustments = (
    await db.query<any>(
      "select a.*,e.result_snapshot from sales_amount_adjustments a join sales_visit_events e on e.id=a.id order by a.created_at,a.id",
    )
  ).rows;
  for (const a of adjustments) {
    const state = (
      await db.query<any>(
        "select sales_v2_financial_state($1,$2,$3,$4,$5) result",
        [
          a.business_id,
          a.business_group_id,
          a.company_entity_id,
          a.created_by,
          a.visit_id,
        ],
      )
    ).rows[0].result;
    assert.equal(
      state.adjustments.find((row: any) => row.id === a.id).balanceAfter,
      a.result_snapshot.balanceDue,
    );
  }
  assert(
    adjustments.some((a) => a.result_snapshot.balanceDue === 19900),
    "Keeps the exact ADJ balance before later collections, rather than today's zero",
  );
  console.log(
    "PASS SC source documents: genuine return/ADJ grants and SI allocations, immutable SC/SR/SI references, exact remaining source balances, no inferred money or historical backfill, read-only/tenant/default-deny guards; ADJ retains its own balanceAfter through later collections.",
  );
}

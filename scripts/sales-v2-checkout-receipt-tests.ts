import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { salesV2FinancialFixture, id } from "./sales-v2-financial-fixture";
import { saleTax, voucherTotalsFromTax } from "../lib/tax/sales";
import type { VoucherDocument } from "../lib/threadflo/voucher-config";
import type { TaxProfile } from "../lib/tax/classification";

async function main() {
  const db = await salesV2FinancialFixture();
  try {
    const before = (
      await db.query<{ n: number }>(
        "select count(*)::int n from sales_collection_documents",
      )
    ).rows[0].n;
    await db.exec(
      await readFile(
        "supabase/migrations/20261124080359_sales_v2_checkout_collection_documents.sql",
        "utf8",
      ),
    );
    assert.equal(
      (
        await db.query<{ n: number }>(
          "select count(*)::int n from sales_collection_documents",
        )
      ).rows[0].n,
      before,
      "Installing the forward capture never numbers historical money",
    );
    const profile: TaxProfile = {
      id: id(9800),
      effectiveFrom: "2017-07-01",
      status: "approved",
      hsn: "620442",
      description: "Reviewed woven cotton garment",
      category: "dress",
      form: "finished garment",
      construction: "woven",
      fibre: "cotton",
      rule: "apparel",
      treatment: "standard",
      source: "manual",
      reference: "Fictional tax review",
      evidence: "Fictional SQL test only",
    };
    const master = (
      await db.query<{ id: string }>(
        "select coalesce(item_master_id,id) id from products where id=$1",
        [id(6)],
      )
    ).rows[0].id;
    await db.query("select append_item_tax_profile($1,$2,$3,null)", [
      id(2),
      master,
      profile,
    ]);
    let serial = 9810;
    async function issue(
      payments: { amount: number; mode: string; reference?: string }[],
      allowCredit = false,
    ) {
      const n = serial;
      serial += 10;
      await db.query(
        "insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,metadata) values($1,$2,1,$3,$4,'in_stock','{}')",
        [id(n + 1), id(6), id(3), id(5)],
      );
      const document: VoucherDocument = {
        id: id(n),
        form: "si",
        h: {
          company_entity_id: id(3),
          godown: id(5),
          party: id(200),
          customer_name: "Meera Textiles",
          date: "2026-11-23",
          seller_gstin: "27AAACF1234A1Z3",
          tax_inclusive: true,
          supply_mode: "pickup",
        },
        conf: {},
        history: [],
        lines: [
          {
            id: id(n + 2),
            pid: id(6),
            name: "Fictional cotton kurta",
            code: "CK18",
            qty: 1,
            unit: "pcs",
            rate: 1050,
            tax_profile: JSON.stringify(profile),
            stockId: id(n + 1),
            handover: "Take now",
          },
        ],
      };
      const tax = saleTax(document);
      assert.deepEqual(tax.issues, []);
      document.taxSnapshot = tax.snapshot!;
      const totals = voucherTotalsFromTax(document, tax.snapshot!);
      const financial = {
        ...totals,
        lines: totals.lines.map((line, i) => ({
          ...line,
          settledAmount: line.amount + (i === 0 ? totals.round : 0),
        })),
      };
      const event = randomUUID(),
        visit = { id: document.id, revision: 0, status: "active", document };
      const payload = { requestHash: event, payments, allowCredit };
      const run = () =>
        db.query<{ result: unknown }>(
          "select sales_visit_command($1,$2,$3,$4,0,$5,'confirm',$6,$7,$8,true) result",
          [id(1), id(2), id(9), document.id, event, visit, payload, financial],
        );
      await run();
      return { event, visit, payload, financial, run };
    }
    const split = await issue([
      { amount: 400, mode: "Cash" },
      { amount: 650, mode: "UPI", reference: "Actual staff reference" },
    ]);
    const read = async (event: string) =>
      (
        await db.query<any>(
          "select * from sales_collection_documents where event_id=$1",
          [event],
        )
      ).rows;
    const [receipt] = await read(split.event);
    assert(receipt);
    assert.match(receipt.reference, /^RC\/\d{4}\/\d{6}$/);
    assert.equal(Number(receipt.amount), 1050);
    assert.equal(Number(receipt.due_before), 1050);
    assert.equal(Number(receipt.due_after), 0);
    assert.equal(receipt.snapshot.origin, "invoice_issue");
    assert.equal(receipt.snapshot.customer, "Meera Textiles");
    assert.deepEqual(receipt.snapshot.methods, [
      { mode: "Cash", amount: 400, reference: "" },
      { mode: "UPI", amount: 650, reference: "Actual staff reference" },
    ]);
    assert.equal(
      (
        await db.query<{ date: string }>(
          "select accounting_date::text date from sales_collection_documents where event_id=$1",
          [split.event],
        )
      ).rows[0].date,
      "2026-11-23",
    );
    const original = JSON.stringify(receipt);
    await split.run();
    assert.equal((await read(split.event)).length, 1);
    assert.equal(
      JSON.stringify((await read(split.event))[0]),
      original,
      "Exact replay does not create/renumber the original receipt",
    );
    const unpaid = await issue([], true);
    assert.equal(
      (await read(unpaid.event)).length,
      0,
      "A credit invoice is not cash received",
    );
    const grouped = await issue([
      { amount: 500, mode: "UPI", reference: "First" },
      { amount: 550, mode: "UPI", reference: "Second" },
    ]);
    assert.deepEqual(
      (await read(grouped.event))[0].snapshot.methods,
      [{ mode: "UPI", amount: 1050, reference: "First; Second" }],
      "Duplicate actual method rows conserve money and retain all references without fabricated row ownership",
    );
    for (const role of ["anon", "authenticated", "service_role"]) {
      const can = (
        await db.query<{ allowed: boolean }>(
          "select has_function_privilege($1,'public.sales_capture_checkout_collection(uuid,uuid,uuid,uuid,uuid,jsonb)','EXECUTE') allowed",
          [role],
        )
      ).rows[0].allowed;
      assert.equal(
        can,
        false,
        "Only the original authorised command can execute its private capture",
      );
    }
    await assert.rejects(
      db.query(
        "update sales_collection_documents set amount=1 where event_id=$1",
        [split.event],
      ),
      /collection_document_is_immutable/,
    );
    const [scope] = (
      await db.query<{ rowsecurity: boolean }>(
        "select relrowsecurity rowsecurity from pg_class where oid='public.sales_collection_documents'::regclass",
      )
    ).rows;
    assert.equal(scope.rowsecurity, true);
    assert.equal(
      (
        await db.query<{ n: number }>(
          "select count(*)::int n from sales_receipts where event_id=$1",
          [split.event],
        )
      ).rows[0].n,
      2,
    );
    console.log(
      `PASS ${db.native ? "native PostgreSQL" : "PGlite"} checkout source RC: actual split money, original scope/date, zero cash means no receipt, one immutable identity/replay, method conservation, no historical minting or browser/private bypass.`,
    );
  } finally {
    await db.close();
  }
}
void main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});

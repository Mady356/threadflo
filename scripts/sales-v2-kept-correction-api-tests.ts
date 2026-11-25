/** Real HTTP -> actor scope -> retained-unit correction/return command -> native
 * Postgres. The original issued source is synthetic SQL setup, not a claimed
 * full invoice-creation UI journey. No hosted endpoints are contacted. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { saleTax, voucherTotalsFromTax } from "../lib/tax/sales";
import { accountingToday } from "../lib/threadflo/accounting-date";
import type { VoucherDocument } from "../lib/threadflo/voucher-config";
const database = process.env.THREADFLO_SALES_TEST_DATABASE_URL || "",
  url = new URL(database),
  base = process.env.SALES_API_TEST_BASE || "http://localhost:3201",
  token = process.env.THREADFLO_SALES_TEST_TOKEN;
assert(
  ["127.0.0.1", "localhost"].includes(url.hostname) &&
    url.port === "55498" &&
    /^\/threadflo_sales_v2_test_[a-z0-9_]+$/.test(url.pathname),
);
assert(["127.0.0.1", "localhost"].includes(new URL(base).hostname) && token);
const id = (n: number) =>
  `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
async function main() {
  const db = new Pool({ connectionString: database });
  try {
    const headers = {
      "Content-Type": "application/json",
      "x-sales-test-token": token!,
      cookie: "satvaseekr_dev_auth=1",
    };
    const request = async (path: string, body?: unknown) => {
      const response = await fetch(base + path, {
        headers,
        ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
      });
      return { status: response.status, body: await response.json() };
    };
    const stock = randomUUID(),
      visit = randomUUID(),
      line = randomUUID(),
      event = randomUUID(),
      profile = (
        await db.query(
          "select profile from item_tax_profiles where item_master_id=$1 and business_group_id=$2 order by created_at desc limit 1",
          [id(7), id(3)],
        )
      ).rows[0].profile;
    await db.query(
      "insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,selling_price,metadata) values($1,$2,3,$3,$4,'in_stock',1050,'{}')",
      [stock, id(7), id(4), id(5)],
    );
    const document: VoucherDocument = {
      id: visit,
      form: "si",
      h: {
        date: accountingToday(),
        acc_date: accountingToday(),
        seller_gstin: "27AAACF1234A1Z3",
        tax_inclusive: true,
        supply_mode: "pickup",
        company_entity_id: id(4),
        godown: id(5),
        party: id(6),
      },
      conf: {},
      history: [],
      lines: [
        {
          id: line,
          pid: id(7),
          name: "Fictional retained-unit kurta",
          code: "KEPT-FIXTURE",
          qty: 3,
          rate: 1050,
          unit: "pcs",
          stockId: stock,
          tax_profile: JSON.stringify(profile),
          handover: "Take now",
        },
      ],
    };
    document.taxSnapshot = saleTax(document).snapshot!;
    assert(document.taxSnapshot);
    const totals = voucherTotalsFromTax(document, document.taxSnapshot);
    await db.query(
      "select sales_visit_command($1,$2,$3,$4,0,$5,'confirm',$6,$7,$8,true)",
      [
        id(2),
        id(3),
        id(1),
        visit,
        event,
        { id: visit, revision: 0, status: "active", document },
        {
          requestHash: event,
          payments: [{ id: event, mode: "UPI", amount: 3150 }],
          allowCredit: false,
        },
        {
          ...totals,
          lines: totals.lines.map((row) => ({
            ...row,
            settledAmount: row.amount + totals.round,
          })),
        },
      ],
    );
    const original = (
      await db.query("select document from sales_visits where id=$1", [visit])
    ).rows[0].document;
    const read = async () => {
      const result = await request(`/api/sales/visits?id=${visit}`);
      assert.equal(result.status, 200, JSON.stringify(result));
      return result.body;
    };
    const physicalReturn = async () => {
      const record = await read(),
        eventId = randomUUID(),
        body = {
          id: visit,
          revision: record.revision,
          eventId,
          action: "return",
          payload: {
            refundPayableVersion: 1,
            outcome: "Refund",
            refundMethod: "UPI",
            accountingDate: accountingToday(),
            lines: [
              {
                id: line,
                quantity: 1,
                condition: "Sellable",
                disposition: "Back to sale",
                checked: true,
              },
            ],
          },
        };
      const before = Number(
        (
          await db.query(
            "select count(*)::int n from inventory_movements where movement_type='return'",
          )
        ).rows[0].n,
      );
      const result = await request("/api/sales/visits", body);
      assert.equal(result.status, 200, JSON.stringify(result));
      assert.equal((await request("/api/sales/visits", body)).status, 200);
      assert.equal(
        Number(
          (
            await db.query(
              "select count(*)::int n from inventory_movements where movement_type='return'",
            )
          ).rows[0].n,
        ),
        before + 1,
      );
      return Number(
        (
          await db.query(
            "select sum(amount) amount from sales_return_resolutions where event_id=$1",
            [eventId],
          )
        ).rows[0].amount,
      );
    };
    assert.equal(await physicalReturn(), 1050);
    const source = await read();
    assert.equal(source.remainingLineBasis[0].kept, 2);
    const correction = {
      revision: source.revision,
      date: accountingToday(),
      reason: "Fictional retained-unit correction",
      settlement: "Refund later",
      lines: [{ lineId: line, unitPrice: 1000 }],
      legalReview: {
        annualReturnNotFiled: true,
        taxEligibilityReviewed: true,
        recipientTaxReviewed: true,
      },
    };
    const preview = await request("/api/sales/amount-corrections", {
      visit,
      action: "preview",
      request: correction,
    });
    assert.equal(preview.status, 200, JSON.stringify(preview));
    assert.equal(preview.body.preview.amount, 100);
    assert.equal(preview.body.preview.lines[0].quantity, 2);
    const operation = randomUUID(),
      command = { visit, action: "commit", operation, request: correction },
      first = await request("/api/sales/amount-corrections", command);
    assert.equal(first.status, 200, JSON.stringify(first));
    assert.deepEqual(
      await request("/api/sales/amount-corrections", command),
      first,
    );
    assert.equal(
      (
        await request("/api/sales/amount-corrections", {
          ...command,
          request: { ...correction, reason: "Changed after commit" },
        })
      ).status,
      409,
    );
    assert.equal(await physicalReturn(), 1000);
    assert.equal(await physicalReturn(), 1000);
    const final = await read();
    assert.equal(final.remainingLineBasis[0].kept, 0);
    assert.equal(final.remainingLineBasis[0].components.amount, 0);
    assert.equal(Number(final.balance_due), 0);
    assert.deepEqual(
      (await db.query("select document from sales_visits where id=$1", [visit]))
        .rows[0].document,
      original,
      "Original SI never rewritten",
    );
    assert.equal(
      (
        await db.query(
          "select count(*)::int n from sales_visit_events where visit_id=$1 and kind='amount_correction'",
          [visit],
        )
      ).rows[0].n,
      1,
    );
    assert.equal(
      Number(
        (
          await db.query(
            "select sum(amount)::numeric amount from sales_return_resolutions where visit_id=$1",
            [visit],
          )
        ).rows[0].amount,
      ),
      3050,
    );
    console.log(
      "PASS actual HTTP/native-PG: return one of three -> correction applies to two kept units only -> later returns use corrected 1000 -> exact operation replay/no duplicate return stock effect -> original issued invoice remains unchanged.",
    );
  } finally {
    await db.end();
  }
}
main().catch((error) => {
  console.error(error);
  process.exit(1);
});

/** Actual local HTTP -> existing Sales commands -> native PostgreSQL. Fictional
 * SI sources are seeded through the native confirmation command, not UI mocks. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { saleTax, voucherTotalsFromTax } from "../lib/tax/sales";
import { accountingToday } from "../lib/threadflo/accounting-date";
import type { VoucherDocument } from "../lib/threadflo/voucher-config";
import { validSalesReturnDocument } from "../lib/threadflo/sales-return-documents";
const database = process.env.THREADFLO_SALES_TEST_DATABASE_URL || "",
  url = new URL(database),
  base = process.env.SALES_API_TEST_BASE || "http://localhost:3201",
  token = process.env.THREADFLO_SALES_TEST_TOKEN;
assert(
  ["localhost", "127.0.0.1"].includes(url.hostname) &&
    url.port === "55498" &&
    /^\/threadflo_sales_v2_test_[a-z0-9_]+$/.test(url.pathname),
);
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname) && token);
const id = (n: number) =>
  `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const oldSchema = process.argv.includes("--old-schema");
const documents = process.argv.includes("--documents");
async function main() {
  const db = new Pool({ connectionString: database });
  try {
    const headers = {
      "Content-Type": "application/json",
      "x-sales-test-token": token!,
      cookie: "satvaseekr_dev_auth=1",
    };
    async function http(path: string, body?: unknown) {
      const response = await fetch(base + path, {
        headers,
        ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
      });
      return { status: response.status, body: await response.json() };
    }
    const profile = (
      await db.query(
        "select profile from item_tax_profiles where item_master_id=$1 and business_group_id=$2 order by created_at desc limit 1",
        [id(7), id(3)],
      )
    ).rows[0].profile;
    async function issue(quantity = 2, paid = 1050 * quantity) {
      const stock = randomUUID(),
        visit = randomUUID(),
        line = randomUUID(),
        event = randomUUID();
      await db.query(
        "insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,selling_price,metadata) values($1,$2,$5,$3,$4,'in_stock',1050,'{}')",
        [stock, id(7), id(4), id(5), quantity],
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
            name: "Fictional optional-refund kurta",
            code: "OPTIONAL-REF",
            qty: quantity,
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
            payments: paid ? [{ id: event, mode: "UPI", amount: paid }] : [],
            allowCredit: paid < 1050 * quantity,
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
      return { visit, line, document };
    }
    const counters = async (visit: string) =>
      (
        await db.query(
          "select (select count(*) from inventory_movements)::int movements,(select count(*) from sales_visit_events where visit_id=$1)::int events,(select count(*) from sales_receipts where visit_id=$1 and mode='Refund')::int payouts,(select count(*) from sales_refund_payables where visit_id=$1)::int payables,(select md5(document::text) from sales_visits where id=$1) original",
          [visit],
        )
      ).rows[0];
    if (process.argv.includes("--adjustment-documents")) {
      for (const variant of ["Refund later", "Store credit", "Balance adjustment"]) {
        const source = await issue(2, variant === "Balance adjustment" ? 0 : 2100);
        const invoice = await http("/api/sales/visits?id=" + source.visit);
        assert.equal(invoice.status, 200);
        const operation = randomUUID();
        const saved = await http("/api/sales/amount-corrections", {
          visit: source.visit, action: "commit", operation, request: {
            revision: invoice.body.revision, date: accountingToday(), reason: "Review original adjustment",
            settlement: variant === "Store credit" ? variant : "Refund later",
            method: "Cash", paymentReference: "", paymentSent: false,
            lines: [{lineId: source.line, unitPrice: 1000}],
            legalReview: {annualReturnNotFiled:true, taxEligibilityReviewed:true, recipientTaxReviewed:true},
          },
        });
        assert.equal(saved.status, 200, JSON.stringify(saved.body));
        const before = await counters(source.visit);
        const endpoint = "/api/sales/amount-corrections?" + new URLSearchParams({visit:source.visit, document:operation});
        const paper = await http(endpoint);
        assert.equal(paper.status, 200, JSON.stringify(paper.body));
        assert.equal(paper.body.reference, saved.body.reference);
        const rows = Object.fromEntries(paper.body.rows);
        assert.equal(rows["Original line amount"], "₹2,100");
        assert.equal(rows["Corrected amount"], "₹2,000");
        assert.equal(rows[variant === "Balance adjustment" ? "Outstanding" :
          variant === "Store credit" ? "Store credit issued" : "Refund due"], variant === "Balance adjustment" ? "₹2,000" : "₹100");
        const pdf = await fetch(base + endpoint + "&format=pdf", {headers});
        assert.equal(pdf.status, 200);
        assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), "%PDF-");
        const missing = await http(endpoint.replace(operation, randomUUID()));
        assert.equal(missing.status, 404);
        assert.deepEqual(await counters(source.visit), before);
      }
      console.log("PASS original refund-due, store-credit and outstanding adjustment papers, scoped PDFs, absent document and zero business writes on read.");
      return;
    }
    for (const kind of ["correction", "return"]) {
      for (const method of oldSchema
        ? ["Cash"]
        : ["Cash", "UPI", "Bank transfer"]) {
        const source = await issue(),
          record = await http(`/api/sales/visits?id=${source.visit}`);
        assert.equal(record.status, 200, JSON.stringify(record));
        const operation = randomUUID();
        const request =
          kind === "correction"
            ? {
                visit: source.visit,
                action: "commit",
                operation,
                request: {
                  revision: record.body.revision,
                  date: accountingToday(),
                  reason: "Fictional optional payment reference",
                  settlement: "Refund paid",
                  method,
                  paymentReference: "",
                  paymentSent: true,
                  lines: [{ lineId: source.line, unitPrice: 1000 }],
                  legalReview: {
                    annualReturnNotFiled: true,
                    taxEligibilityReviewed: true,
                    recipientTaxReviewed: true,
                  },
                },
              }
            : {
                id: source.visit,
                revision: record.body.revision,
                eventId: operation,
                action: "return",
                payload: {
                  location: id(5),
                  outcome: "Refund",
                  refundPayableVersion: 1,
                  refundMethod: method,
                  accountingDate: accountingToday(),
                  actualRefund: { sent: true, reference: "" },
                  lines: [
                    {
                      id: source.line,
                      quantity: 1,
                      condition: "Sellable",
                      disposition: "Back to sale",
                      checked: true,
                    },
                  ],
                },
              };
        const path =
          kind === "correction"
            ? "/api/sales/amount-corrections"
            : "/api/sales/visits";
        const before = await counters(source.visit);
        for (const invalid of [false, "x".repeat(201), null]) {
          const bad = structuredClone(request) as any;
          if (kind === "correction") {
            bad.operation = randomUUID();
            if (invalid === false) bad.request.paymentSent = false;
            else bad.request.paymentReference = invalid;
          } else {
            bad.eventId = randomUUID();
            if (invalid === false) bad.payload.actualRefund.sent = false;
            else bad.payload.actualRefund.reference = invalid;
          }
          const result = await http(path, bad);
          assert.equal(result.status, 400, JSON.stringify(result));
          assert.deepEqual(await counters(source.visit), before);
        }
        const result = await http(path, request);
        if (oldSchema) {
          assert.equal(result.status, 503, JSON.stringify(result));
          assert.match(result.body.error, /database update/);
          assert.deepEqual(await counters(source.visit), before);
          continue;
        }
        assert.equal(result.status, 200, JSON.stringify(result));
        const replay = await http(path, request);
        assert.equal(replay.status, 200, JSON.stringify(replay));
        const after = await counters(source.visit);
        assert.equal(after.original, before.original);
        assert.equal(after.payouts, 1);
        assert.equal(after.payables, 1);
        assert.equal(
          after.movements - before.movements,
          kind === "return" ? 1 : 0,
        );
        const saved = (
          await db.query(
            "select r.amount,e.payload from sales_receipts r join sales_visit_events e on e.id=r.event_id where r.visit_id=$1 and r.mode='Refund'",
            [source.visit],
          )
        ).rows;
        assert.equal(saved.length, 1);
        assert.equal(saved[0].payload.refundReference, "");
        assert.equal(saved[0].payload.refundMethod, method);
        assert.equal(Number(saved[0].amount), kind === "return" ? 1050 : 100);
        if (documents) {
          const actual = await http(`/api/sales/visits?id=${source.visit}`);
          assert.equal(actual.status, 200, JSON.stringify(actual));
          assert.equal(actual.body.returnDocumentsAvailable, true);
          assert.equal(
            actual.body.returnDocuments.length,
            kind === "return" ? 1 : 0,
          );
          if (kind === "return")
            assert(
              validSalesReturnDocument(
                actual.body.returnDocuments[0],
                source.visit,
              ),
            );
          const refunds = await http(
            `/api/sales/refunds?visit=${source.visit}`,
          );
          assert.equal(refunds.status, 200, JSON.stringify(refunds));
          assert.equal(refunds.body.payments.length, 1);
          assert.match(
            refunds.body.payments[0].documentReference,
            /^RF\/\d{4}\/\d{6}$/,
          );
          assert.equal(refunds.body.payments[0].reference, "");
          const sourceDocs = await http(
            `/api/sales/return-documents?visit=${source.visit}`,
          );
          assert.equal(sourceDocs.status, 200, JSON.stringify(sourceDocs));
          assert.equal(
            sourceDocs.body.documents.length,
            kind === "return" ? 1 : 0,
          );
          assert.equal(sourceDocs.body.next, null);
          assert.deepEqual(
            await counters(source.visit),
            after,
            "Reading SR/RF source history never changes stock or money",
          );
        }
        const changed = structuredClone(request) as any;
        if (kind === "correction")
          changed.request.paymentReference = "changed after commit";
        else changed.payload.actualRefund.reference = "changed after commit";
        assert.equal((await http(path, changed)).status, 409);
        assert.deepEqual(await counters(source.visit), after);
      }
    }
    if (documents) {
      const source = await issue(32),
        original = (await http(`/api/sales/visits?id=${source.visit}`)).body;
      let revision = original.revision;
      for (let i = 0; i < 31; i++) {
        const result = await http("/api/sales/visits", {
          id: source.visit,
          revision,
          eventId: randomUUID(),
          action: "return",
          payload: {
            location: id(5),
            outcome: "Refund",
            refundPayableVersion: 1,
            refundMethod: "Cash",
            accountingDate: accountingToday(),
            lines: [
              {
                id: source.line,
                quantity: 1,
                condition: "Sellable",
                disposition: "Back to sale",
                checked: true,
              },
            ],
          },
        });
        assert.equal(result.status, 200, JSON.stringify(result));
        revision = result.body.revision;
      }
      const before = await counters(source.visit),
        first = await http(`/api/sales/return-documents?visit=${source.visit}`),
        next = await http(
          `/api/sales/return-documents?visit=${source.visit}&offset=30`,
        );
      assert.equal(first.status, 200, JSON.stringify(first));
      assert.equal(next.status, 200, JSON.stringify(next));
      assert.equal(first.body.documents.length, 30);
      assert.equal(first.body.next, 30);
      assert.equal(next.body.documents.length, 1);
      assert.equal(next.body.next, null);
      const all = [...first.body.documents, ...next.body.documents];
      assert.equal(new Set(all.map((d) => d.event_id)).size, 31);
      assert(all.every((d) => validSalesReturnDocument(d, source.visit)));
      assert.equal(
        all.reduce((sum, d) => sum + d.snapshot.lines[0].quantity, 0),
        31,
      );
      assert.equal(
        (
          await http(
            `/api/sales/return-documents?visit=${source.visit}&offset=-1`,
          )
        ).status,
        400,
      );
      assert.equal(
        (await http(`/api/sales/return-documents?visit=${randomUUID()}`))
          .status,
        404,
      );
      assert.deepEqual(await counters(source.visit), before);
      assert.equal(
        before.payouts,
        0,
        "Thirty-one deferred returns do not pretend money was sent",
      );
      console.log(
        "PASS actual SR/RF HTTP projection: real Cash/UPI/Bank source documents, one immutable payout reference per replayed operation, original source unchanged,31 actual return commands page30/1 without read-side writes or invented historical numbers.",
      );
    }
    console.log(
      oldSchema
        ? "PASS actual HTTP old-schema capability: blank correction/return refund reference fails503, invalid attestation/type/length400, source/stock/events/payable/payout unchanged."
        : "PASS actual HTTP/native PostgreSQL Cash/UPI/Bank optional blank references: explicit-sent/type/length guards, exact replay and changed-intent conflict; correction moves no stock, return moves once, one actual payout and immutable issued invoice.",
    );
  } finally {
    await db.end();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

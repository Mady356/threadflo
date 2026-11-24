import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { salesV2FinancialFixture, id } from "./sales-v2-financial-fixture";
import {
  appendCustomerAccount,
  customerAccountActivity,
  customerAccountCorrectionView,
  readCustomerAccount,
  validAccountCollection,
} from "../lib/threadflo/sales-customer-account";
import {
  salesAccountReturn,
  salesAccountInvoiceHref,
} from "../lib/threadflo/sales-account-navigation";
async function main() {
  const db = await salesV2FinancialFixture({ checkoutReceipts: true });
  try {
    const read = async (actor = id(9), entity = id(3), customer = id(200)) =>
      (
        await db.query<{ result: Record<string, any> }>(
          "select party_account_read($1,$2,$3,$4,$5,'customer',0) result",
          [id(1), id(2), entity, actor, customer],
        )
      ).rows[0].result;
    const source = id(9910),
      now = "2026-11-20T10:00:00Z";
    await db.query(
      "insert into sales_visits(id,business_id,business_group_id,company_entity_id,location_id,customer_id,created_by,document,status,total,paid) values($1,$2,$3,$4,$5,$6,$7,$8,'confirmed',32000,12000)",
      [
        source,
        id(1),
        id(2),
        id(3),
        id(5),
        id(200),
        id(9),
        JSON.stringify({
          document: {
            h: {
              issued_invoice_number: "SI-ACCOUNT-1",
              date: "2026-11-20",
              sale_type: "Wholesale",
            },
            lines: [{ qty: 40, unit: "pcs" }],
          },
        }),
      ],
    );
    await db.query(
      "insert into external_parties(id,business_group_id,name,party_type) values($1,$2,'Fictional unchanged supplier','supplier')",
      [id(9920), id(2)],
    );
    const supplier = async () =>
      (
        await db.query<{ result: unknown }>(
          "select party_account_read($1,$2,$3,$4,$5,'supplier',0) result",
          [id(1), id(2), id(3), id(9), id(9920)],
        )
      ).rows[0].result;
    const original = await read(),
      originalSupplier = await supplier();
    await db.exec(
      await readFile(
        "supabase/migrations/20261124081955_sales_v2_customer_account_projection.sql",
        "utf8",
      ),
    );
    const current = await read();
    assert.deepEqual(
      await supplier(),
      originalSupplier,
      "Supplier response is byte-equivalent to its existing authorised projection",
    );
    assert.deepEqual(
      current.entries,
      original.entries,
      "Raw ledger entries and ordering remain unchanged",
    );
    for (const [key, value] of Object.entries(original.summary))
      assert.equal(
        current.summary[key],
        value,
        "Existing financial authority remains unchanged",
      );
    assert.equal(current.summary.originalInvoiced, 32000);
    assert.equal(current.summary.outstandingInvoices, 1);
    assert.deepEqual(current.outstandingInvoice, {
      id: source,
      reference: "SI-ACCOUNT-1",
    });
    const second = randomUUID();
    await db.query(
      "insert into sales_visits(id,business_id,business_group_id,company_entity_id,location_id,customer_id,created_by,document,status,total,paid) values($1,$2,$3,$4,$5,$6,$7,$8,'confirmed',1000,0)",
      [
        second,
        id(1),
        id(2),
        id(3),
        id(5),
        id(200),
        id(9),
        JSON.stringify({
          document: {
            h: { issued_invoice_number: "SI-ACCOUNT-2", date: "2026-11-21" },
            lines: [],
          },
        }),
      ],
    );
    assert.equal(
      (await read()).outstandingInvoice,
      null,
      "No arbitrary first invoice when more than one is outstanding",
    );
    await db.query("update sales_visits set paid=total where id=any($1)", [
      [source, second],
    ]);
    assert.equal((await read()).summary.outstandingInvoices, 0);
    assert.equal((await read()).outstandingInvoice, null);
    assert.equal((await read()).summary.originalInvoiced, 33000);
    await assert.rejects(read(id(9999)), /invalid_account_request/);
    await assert.rejects(read(id(9), id(9998)), /scope_denied/);
    const grants = (
      await db.query<{ exposed: boolean }>(
        "select has_function_privilege('anon','public.party_account_read(uuid,uuid,uuid,uuid,uuid,text,integer)','execute') or has_function_privilege('authenticated','public.party_account_read(uuid,uuid,uuid,uuid,uuid,text,integer)','execute') exposed",
      )
    ).rows[0];
    assert.equal(grants.exposed, false);
    const rc = {
      event_id: id(9950),
      reference: "RC-ACCOUNT-1",
      accounting_date: "2026-11-20",
      amount: 12000,
      due_before: 32000,
      due_after: 20000,
      actual_received_total: 12000,
      created_at: now,
      snapshot: {
        invoice: "SI-ACCOUNT-1",
        customer: "Meera Textiles",
        locationId: id(5),
        location: "Main Godown",
        methods: [
          { mode: "UPI", amount: 10000, reference: "" },
          { mode: "Bank transfer", amount: 2000, reference: "UTR" },
        ],
        verification: "staff_recorded" as const,
        origin: "invoice_issue" as const,
      },
    };
    const contact = {
        id: id(200),
        name: "Meera Textiles",
        phone: "987657788",
        type: "Wholesale",
      },
      raw = {
        key: "receipt:a",
        kind: "receipt",
        source_id: id(9951),
        invoice_id: source,
        reference: "SI-ACCOUNT-1",
        date: "2026-11-20",
        amount: 10000,
        mode: "UPI",
        balance: null,
        status: "staff_recorded",
        event_id: rc.event_id,
        collectionDocument: rc,
      };
    const page = {
      contact,
      summary: {
        balanceDue: 20000,
        originalInvoiced: 32000,
        actualCollected: 12000,
        outstandingInvoices: 1,
      },
      entries: [raw],
      next: 30,
      sourceProjectionVersion: 1,
      outstandingInvoice: { id: source, reference: "SI-ACCOUNT-1" },
    };
    const first = readCustomerAccount(page, id(200), 0),
      secondPage = readCustomerAccount(
        {
          ...page,
          entries: [
            {
              ...raw,
              key: "receipt:b",
              source_id: id(9952),
              amount: 2000,
              mode: "Bank transfer",
            },
          ],
          next: null,
        },
        id(200),
        30,
      );
    const merged = appendCustomerAccount(first, secondPage);
    assert.equal(
      merged.entries.length,
      2,
      "Raw split rows retained across paging",
    );
    assert.equal(
      customerAccountActivity(merged).length,
      1,
      "One genuine RC event, not two separate payments",
    );
    assert.equal(
      customerAccountActivity(merged)[0].collectionDocument?.amount,
      12000,
    );
    assert.equal(validAccountCollection({ ...rc, amount: 2000 }), false);
    assert.equal(
      validAccountCollection({
        ...rc,
        snapshot: {
          ...rc.snapshot,
          methods: [{ mode: "Store credit", amount: 12000, reference: "" }],
        },
      }),
      false,
    );
    for (const invalid of [
      { ...page, contact: { ...contact, id: id(888) } },
      { ...page, next: 0 },
      {
        ...page,
        entries: [{ ...raw, collectionDocument: { ...rc, event_id: id(888) } }],
      },
      { ...page, summary: { ...page.summary, balanceDue: null } },
    ])
      assert.throws(() => readCustomerAccount(invalid, id(200), 0));
    assert.equal(
      JSON.stringify(page.entries[0].collectionDocument),
      JSON.stringify(rc),
      "Display projections never mutate the immutable snapshot",
    );
    const adjustedAccount = readCustomerAccount(
      {
        ...page,
        next: null,
        summary: {
          ...page.summary,
          balanceDue: 19900,
          originalInvoiced: 32000,
          actualCollected: 12000,
          amountCorrections: 100,
        },
        entries: [
          {
            key: "invoice:" + source,
            kind: "invoice",
            source_id: source,
            invoice_id: source,
            reference: "SI-ACCOUNT-1",
            date: "2026-11-20",
            amount: 32000,
            mode: "",
            status: "Issued",
          },
          raw,
        ],
        amountCorrections: [
          {
            key: "adjustment:" + id(9980),
            kind: "amount_correction",
            source_id: id(9980),
            invoice_id: source,
            reference: "ADJ-1",
            date: "2026-11-20",
            amount: 100,
            mode: "Balance adjustment",
            status: "Posted",
            correctionSource: {
              lines: [
                {
                  lineId: id(9981),
                  quantity: 20,
                  unit: "pcs",
                  name: "Original kurta",
                },
              ],
            },
          },
        ],
      },
      id(200),
      0,
    );
    assert(customerAccountCorrectionView(adjustedAccount));
    for (const unsafe of [
      { ...adjustedAccount, next: 30 },
      { ...adjustedAccount, adjustmentNext: 30 },
      {
        ...adjustedAccount,
        summary: { ...adjustedAccount.summary, actualCollected: 11900 },
      },
      {
        ...adjustedAccount,
        summary: { ...adjustedAccount.summary, spendableCredit: 1 },
      },
      {
        ...adjustedAccount,
        entries: [
          ...adjustedAccount.entries,
          { ...raw, key: "foreign", invoice_id: id(889) },
        ],
      },
    ])
      assert.equal(customerAccountCorrectionView(unsafe), null);
    const malformedCorrection = structuredClone(adjustedAccount);
    malformedCorrection.amountCorrections![0].correctionSource!.lines[0].quantity =
      -1;
    assert.throws(() => readCustomerAccount(malformedCorrection, id(200), 0));
    const back = `/more/customers/${id(200)}/account?entity=${id(3)}&sale=${id(9940)}&entry=sale`;
    assert.equal(salesAccountReturn(back, id(200), id(3), source), back);
    for (const invalid of [
      "https://example.invalid" + back,
      back.replace(id(200), id(201)),
      back.replace(id(3), id(4)),
      back + "&next=https://example.invalid",
      back + "#elsewhere",
      back + "&source=" + id(9990),
    ])
      assert.equal(salesAccountReturn(invalid, id(200), id(3), source), null);
    const invoiceHref = salesAccountInvoiceHref(source, id(200), id(3), {
      sale: id(9940),
      entry: "sale",
    });
    assert(invoiceHref);
    const invoiceURL = new URL(invoiceHref, "http://threadflo.local");
    assert.equal(invoiceURL.searchParams.get("visit"), source);
    assert.equal(invoiceURL.searchParams.get("action"), null);
    assert.equal(invoiceURL.searchParams.get("accountReturn"), back);
    const focused = new URL(
      salesAccountInvoiceHref(source, id(200), id(3), {
        source,
        payment: true,
      })!,
      "http://threadflo.local",
    );
    assert.equal(focused.searchParams.get("action"), "payment");
    assert.equal(
      salesAccountReturn(
        focused.searchParams.get("accountReturn"),
        id(200),
        id(3),
        source,
      ),
      `/more/customers/${id(200)}/account?entity=${id(3)}&source=${source}`,
    );
    const otherInvoice = new URL(
      salesAccountInvoiceHref(id(9941), id(200), id(3), { source })!,
      "http://threadflo.local",
    );
    assert.equal(
      otherInvoice.searchParams.get("accountReturn"),
      `/more/customers/${id(200)}/account?entity=${id(3)}`,
    );
    assert.equal(salesAccountInvoiceHref("bad", id(200), id(3)), null);
    assert.equal(salesAccountInvoiceHref(source, id(200), "bad"), null);
    assert.equal(
      salesAccountInvoiceHref(source, id(200), id(3), { sale: "bad" }),
      null,
    );
    assert.equal(
      salesAccountInvoiceHref(source, id(200), id(3), { entry: "redirect" }),
      null,
    );
    console.log(
      "PASS customer account forward34: unchanged raw ledger/financial fields, exact original total and unique outstanding identity, no arbitrary selection, authorization/default-deny; strict linked RC split grouping across raw page boundaries, corrupted/cross-customer/non-monotonic/source-mismatch guards, original snapshots unchanged.",
    );
  } finally {
    await db.close();
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

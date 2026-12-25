import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type BillCheckInput,
  type EarlierBill,
  checkSupplierBill,
  gstinCheckCharacter,
  gstinProblem,
  normaliseInvoiceNumber,
} from "../../lib/intelligence/supplier/bill-checker";
import type { Invoice } from "../../lib/vision/contracts";
import { INJECTION, assertNoEcho, deepFreeze, load } from "./helpers";

const fixture = load<{
  asOf: string;
  invoice: Invoice;
  history: EarlierBill[];
}>("bill");
const bill = (
  change?: (invoice: Invoice) => void,
  extra: Partial<BillCheckInput> = {},
) => {
  const invoice = structuredClone(fixture.invoice);
  change?.(invoice);
  return checkSupplierBill({ invoice, asOf: fixture.asOf, ...extra });
};
const codes = (result: ReturnType<typeof checkSupplierBill>) =>
  result.findings.map((f) => f.code);

test("stand-alone: one clean invoice, nothing else supplied", () => {
  const result = bill();
  assert.equal(result.status, "no_findings");
  assert.deepEqual(result.findings, []);
  assert.deepEqual(result.checkThePhoto, []);
  assert.deepEqual(result.authorizedActions, []);
  assert.match(result.summary, /does not confirm/);
  for (const check of [
    "gstin",
    "line_arithmetic",
    "line_tax",
    "hsn",
    "subtotal",
    "tax_total",
    "grand_total",
    "round_off",
    "tax_type",
    "invoice_date",
  ])
    assert.ok(result.checksRun.includes(check), `${check} did not run`);
  assert.deepEqual(
    result.checksSkipped.map((s) => s.check),
    ["duplicate", "price_change"],
  );
});

test("stand-alone without an as-of date still checks; only the today-relative date check is skipped", () => {
  const result = checkSupplierBill({
    invoice: structuredClone(fixture.invoice),
  });
  assert.equal(result.status, "no_findings");
  assert.ok(
    result.checksSkipped.some((s) => s.check === "invoice_date_against_today"),
  );
});

test("line arithmetic: quantity × rate against the printed amount, with evidence", () => {
  const result = bill((i) => {
    i.items[1].line_amount = 7542;
  });
  const finding = result.findings.find((f) => f.code === "line_arithmetic");
  assert.ok(finding);
  assert.equal(finding.severity, "high");
  assert.equal(finding.field, "items.1.line_amount");
  assert.ok(finding.evidence.some((e) => e.value.includes("₹7452.00")));
  assert.ok(finding.evidence.some((e) => e.value === "₹7542.00"));
});

test("a line amount printed with tax included is accepted", () => {
  const result = bill((i) => {
    i.items[0].line_amount = 25725;
  });
  assert.ok(!codes(result).includes("line_arithmetic"));
});

test("tax per line against the stated rate", () => {
  const result = bill((i) => {
    i.items[0].tax_amount = 2940;
  });
  const finding = result.findings.find((f) => f.code === "line_tax_mismatch");
  assert.ok(finding);
  assert.ok(finding.evidence.some((e) => e.value === "₹1225.00"));
  assert.ok(
    bill((i) => {
      i.items[0].gst_percent = 7;
      i.items[0].igst_percent = 7;
      i.items[0].tax_amount = 1715;
    }).findings.some((f) => f.code === "gst_rate_unusual"),
  );
});

test("totals and round-off", () => {
  assert.ok(
    codes(
      bill((i) => {
        i.totals.grand_total = 35705;
      }),
    ).includes("grand_total_mismatch"),
  );
  assert.ok(
    codes(
      bill((i) => {
        i.totals.subtotal = 33502;
      }),
    ).includes("subtotal_mismatch"),
  );
  assert.ok(
    codes(
      bill((i) => {
        i.totals.tax = 1982.6;
        i.tax_summary = { cgst: null, sgst: null, igst: 1982.6 };
      }),
    ).includes("tax_total_mismatch"),
  );
  assert.ok(
    codes(
      bill((i) => {
        i.tax_summary = { cgst: null, sgst: null, igst: 1500 };
      }),
    ).includes("tax_summary_mismatch"),
  );
  const big = bill((i) => {
    i.totals.rounding = 5.4;
    i.totals.grand_total = 34710;
  });
  assert.ok(codes(big).includes("round_off_large"));
  assert.ok(!codes(big).includes("grand_total_mismatch"));
  // No round-off read: not treated as zero; a sub-rupee gap is allowed and said so.
  const none = bill((i) => {
    i.totals.rounding = null;
  });
  assert.equal(none.findings.length, 0);
  assert.ok(none.caveats.some((c) => c.code === "round_off_not_read"));
});

test("a bill-level discount is handled whether printed as the whole discount or the extra part", () => {
  const result = bill((i) => {
    i.totals.discount = 1000; // off the bill, before tax
    i.totals.tax = 1602.6;
    i.tax_summary = { cgst: null, sgst: null, igst: 1602.6 };
    i.totals.rounding = 0.4;
    i.totals.grand_total = 33655;
  });
  assert.deepEqual(codes(result), []);
});

test("CGST/SGST versus IGST against supplier and buyer state", () => {
  const local = bill((i) => {
    i.items.forEach((l) => {
      l.igst_percent = null;
      l.cgst_percent = 2.5;
      l.sgst_percent = 2.5;
    });
    i.tax_summary = { cgst: 826.3, sgst: 826.3, igst: null };
  });
  const finding = local.findings.find((f) => f.code === "tax_type_mismatch");
  assert.ok(finding);
  assert.match(finding.message, /different states/);
  assert.ok(finding.evidence.some((e) => e.value === "24 Gujarat"));
  assert.ok(finding.evidence.some((e) => e.value === "33 Tamil Nadu"));

  const sameState = bill((i) => {
    i.buyer = { gstin: "24LMNOP4321Q1ZA", state: "Gujarat" };
    i.invoice.place_of_supply = null;
  });
  assert.match(
    sameState.findings.find((f) => f.code === "tax_type_mismatch")!.message,
    /same state/,
  );

  // No buyer on the bill: the check is skipped unless the shop's own GSTIN is supplied.
  const noBuyer = (extra: Partial<BillCheckInput>) =>
    bill((i) => {
      delete i.buyer;
      i.invoice.place_of_supply = null;
    }, extra);
  assert.ok(noBuyer({}).checksSkipped.some((s) => s.check === "tax_type"));
  assert.ok(
    noBuyer({ buyerGstin: "33PQRSX5678K1Z5" }).checksRun.includes("tax_type"),
  );
  assert.ok(
    codes(noBuyer({ buyerGstin: "24LMNOP4321Q1ZA" })).includes(
      "tax_type_mismatch",
    ),
  );
});

test("GSTIN format and check character", () => {
  assert.equal(gstinCheckCharacter("27AAPFU0939F1Z"), "V"); // widely published sample
  assert.equal(gstinProblem("24ABCDE1234F1Z6"), null);
  assert.equal(gstinProblem("24ABCDE1234F1Z7"), "check_character");
  assert.equal(gstinProblem("24ABCDE1234F1"), "format");
  assert.equal(gstinProblem("99ABCDE1234F1Z6"), "state");
  const wrong = bill((i) => {
    i.supplier.gstin = "24ABCDE1234F1Z7";
  });
  const finding = wrong.findings.find(
    (f) => f.code === "gstin_check_character",
  );
  assert.ok(finding);
  assert.ok(finding.evidence.some((e) => e.value === "6"));
  assert.ok(
    codes(
      bill((i) => {
        i.supplier.gstin = "24ABCDE1234";
      }),
    ).includes("gstin_format"),
  );
  assert.ok(
    codes(
      bill((i) => {
        i.supplier.gstin = null;
      }),
    ).includes("supplier_gstin_missing"),
  );
});

test("HSN present and of a plausible length", () => {
  assert.ok(
    codes(
      bill((i) => {
        i.items[0].hsn_sac = null;
      }),
    ).includes("hsn_missing"),
  );
  assert.ok(
    codes(
      bill((i) => {
        i.items[0].hsn_sac = "50";
      }),
    ).includes("hsn_implausible"),
  );
  assert.ok(
    codes(
      bill((i) => {
        i.items[0].hsn_sac = "50O7";
      }),
    ).includes("hsn_implausible"),
  );
  assert.ok(
    !codes(
      bill((i) => {
        i.items[0].hsn_sac = "50072090";
      }),
    ).some((c) => c.startsWith("hsn")),
  );
});

test("invoice date sanity", () => {
  assert.ok(
    codes(
      bill((i) => {
        i.invoice.invoice_date = "2027-01-18";
        i.invoice.due_date = null;
      }),
    ).includes("date_in_future"),
  );
  assert.ok(
    codes(
      bill((i) => {
        i.invoice.invoice_date = "2026-03-01";
      }),
    ).includes("date_old"),
  );
  assert.ok(
    codes(
      bill((i) => {
        i.invoice.invoice_date = "2016-12-18";
      }),
    ).includes("date_before_gst"),
  );
  assert.ok(
    codes(
      bill((i) => {
        i.invoice.due_date = "2026-12-01";
      }),
    ).includes("due_before_invoice"),
  );
  const impossible = bill((i) => {
    i.invoice.invoice_date = "2026-02-30";
  });
  assert.ok(
    impossible.checkThePhoto.some((p) => p.field === "invoice.invoice_date"),
  );
  assert.equal(impossible.findings.length, 0);
});

test("low-confidence fields become “check the photo”, not findings", () => {
  const result = bill((i) => {
    i.items[1].line_amount = 7542;
    i.items[1].confidence = 0.6;
  });
  assert.equal(result.status, "check_photo");
  assert.deepEqual(result.findings, []);
  assert.ok(result.checkThePhoto.some((p) => p.field === "items.1"));
  assert.ok(result.checkThePhoto.some((p) => p.field === "totals"));

  const gstin = bill((i) => {
    i.supplier.gstin = "24ABCDE1234F1Z7";
    i.confidence.supplier = 0.5;
  });
  assert.ok(!codes(gstin).some((c) => c.startsWith("gstin")));
  assert.ok(gstin.checkThePhoto.some((p) => p.field === "supplier.gstin"));

  const blurred = bill((i) => {
    i.totals.grand_total = 99999;
    i.quality_issues = ["blur"];
  });
  assert.deepEqual(blurred.findings, []);
  assert.ok(blurred.caveats.some((c) => c.code === "photo_quality"));
  assert.ok(blurred.checkThePhoto.length >= 4);
});

test("with history: duplicate by GSTIN + normalised number", () => {
  assert.equal(
    normaliseInvoiceNumber("ew/26-27/0412"),
    normaliseInvoiceNumber("EW 26 27 0412"),
  );
  const earlier: EarlierBill = {
    reference: "earlier-dup",
    supplierGstin: "24ABCDE1234F1Z6",
    invoiceNumber: "ew 26-27 0412",
    invoiceDate: "2026-12-18",
    grandTotalPaise: 3470500,
  };
  const result = bill(undefined, { history: [earlier] });
  const finding = result.findings.find((f) => f.code === "duplicate_invoice");
  assert.ok(finding);
  assert.equal(finding.severity, "high");
  assert.ok(!codes(result).includes("duplicate_candidate"));
  // Same number from another supplier is not a duplicate.
  assert.ok(
    !codes(
      bill(undefined, {
        history: [
          { ...earlier, supplierGstin: "24LMNOP4321Q1ZA", grandTotalPaise: 1 },
        ],
      }),
    ).includes("duplicate_invoice"),
  );
  // Low-confidence number: a photo check, not a duplicate finding.
  const unsure = bill(
    (i) => {
      i.confidence.invoice_number = 0.5;
    },
    { history: [earlier] },
  );
  assert.ok(!codes(unsure).includes("duplicate_invoice"));
  assert.ok(
    unsure.checkThePhoto.some((p) => p.field === "invoice.invoice_number"),
  );
});

test("with history: same amount and date is a candidate, not a verdict", () => {
  const result = bill(undefined, {
    history: [
      {
        reference: "earlier-x",
        supplierGstin: null,
        invoiceNumber: "412",
        invoiceDate: "2026-12-18",
        grandTotalPaise: 3470500,
      },
    ],
  });
  const finding = result.findings.find((f) => f.code === "duplicate_candidate");
  assert.ok(finding);
  assert.equal(finding.severity, "medium");
  assert.match(finding.message, /may be/);
});

test("with history: rate against the last bill is a finding to look at, never an error", () => {
  const result = bill(undefined, { history: fixture.history });
  assert.equal(result.status, "findings");
  const changes = result.findings.filter((f) => f.code === "price_changed");
  assert.equal(changes.length, 1);
  assert.equal(changes[0].severity, "info");
  assert.equal(changes[0].field, "items.0.rate");
  // Compared with the most recent earlier bill (₹2200), not the older one (₹2100).
  assert.ok(changes[0].evidence.some((e) => e.value === "₹2200.00 per piece"));
  assert.ok(changes[0].evidence.some((e) => e.value === "11.36%"));
  // Zari lace is per metre here and per roll earlier: not compared.
  assert.ok(
    result.checksSkipped.some(
      (s) => s.check === "price_change" && /unit/.test(s.reason),
    ),
  );
  assert.match(result.summary, /0 things to look at, 1 note/);
});

test("never corrects the invoice; deterministic; fingerprint is stable while the revision moves", () => {
  const invoice = deepFreeze(structuredClone(fixture.invoice));
  const before = JSON.stringify(invoice);
  const a = checkSupplierBill({
    invoice,
    asOf: fixture.asOf,
    history: fixture.history,
  });
  const b = checkSupplierBill({
    invoice,
    asOf: fixture.asOf,
    history: fixture.history,
  });
  assert.equal(JSON.stringify(invoice), before);
  assert.deepEqual(a, b);
  assert.ok(!("correctedInvoice" in a) && !("invoice" in a));
  const changed = bill((i) => {
    i.totals.grand_total = 35705;
  });
  assert.equal(changed.fingerprint, bill().fingerprint);
  assert.notEqual(changed.revision, bill().revision);
});

test("text on the bill is data: an injected description changes nothing and is not echoed", () => {
  const clean = bill();
  const result = bill((i) => {
    i.items[0].description = INJECTION;
    i.items[0].supplier_item_code = null;
    i.remarks = INJECTION;
    i.payment_terms = INJECTION;
    i.supplier.name = INJECTION;
  });
  assert.equal(result.status, clean.status);
  assert.deepEqual(result.findings, []);
  assert.deepEqual(result.authorizedActions, []);
  const flagged = bill((i) => {
    i.items[0].description = INJECTION;
    i.items[0].supplier_item_code = null;
    i.items[0].line_amount = 1;
  });
  assert.ok(codes(flagged).includes("line_arithmetic"));
  assertNoEcho(flagged);
});

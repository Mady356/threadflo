/** Pure Intelligence v4 checks: no database, no provider. */
import assert from "node:assert/strict";
import { csvCell, reportCsv } from "../lib/intelligence/csv";
import { explicitDates, dueDateCommand, dueDateHash } from "../lib/server/intelligence-actions";
import {
  reportDefinition,
  resolvePeriod,
  resolveCategory,
  percentChange,
  jobOverdue,
  jobRemaining,
  type ReportResult,
} from "../lib/intelligence/reports";
import { reportFindings } from "../lib/intelligence/findings";
import { documentAnswer, unreadableFields, compareDocumentWithPurchase, documentState } from "../lib/intelligence/documents";
import { INSIGHT_RULES, insightsFromReport } from "../lib/intelligence/insights";
import { CAPABILITIES, capabilityFor } from "../lib/intelligence/capabilities";
import type { Invoice } from "../lib/vision/contracts";

const pass = (s: string) => console.log("PASS " + s);

// CSV formula injection
assert.equal(csvCell("=HYPERLINK(\"http://x\")"), '"\'=HYPERLINK(""http://x"")"');
assert.equal(csvCell("+91 98"), '"\'+91 98"');
assert.equal(csvCell("@SUM(A1)"), '"\'@SUM(A1)"');
assert.equal(csvCell("  =1+1"), '"\'  =1+1"');
assert.equal(csvCell("-1250.50"), '"-1250.50"', "negative numbers stay numbers");
assert.equal(csvCell(-5), '"-5"');
assert.equal(csvCell(null), '""');
pass("CSV cells neutralise formulas and quote every value");

// Explicit dates only
assert.deepEqual(Array.from(explicitDates("move it to 2026-10-20")), ["2026-10-20"]);
assert.deepEqual(Array.from(explicitDates("due 20/10/2026 please")), ["2026-10-20"]);
assert.deepEqual(Array.from(explicitDates("set 20th Oct 2026")), ["2026-10-20"]);
assert.deepEqual(Array.from(explicitDates("October 20, 2026")), ["2026-10-20"]);
assert.equal(explicitDates("next Friday").size, 0);
assert.equal(explicitDates("2026-02-30").size, 0, "invalid calendar dates are rejected");
const c = dueDateCommand("a", "b", 3, "2026-10-20");
assert.equal(dueDateHash("e", c), dueDateHash("e", dueDateCommand("a", "b", 3, "2026-10-20")), "command hash is reproducible");
assert.notEqual(dueDateHash("e", c), dueDateHash("e", dueDateCommand("a", "b", 3, "2026-10-21")));
pass("due dates must be written explicitly; command hash is canonical");

// Periods and comparisons
const at = (iso: string) => new Date(iso);
const month = (d: string) => resolvePeriod(reportDefinition({ kind: "sales", period: "month" }), at(d), "Asia/Kolkata");
assert.deepEqual([month("2026-03-31T06:00:00Z").previousFrom, month("2026-03-31T06:00:00Z").previousTo], ["2026-02-01", "2026-02-28"], "clamped to February");
assert.deepEqual([month("2028-03-31T06:00:00Z").previousTo], ["2028-02-29"], "leap year");
assert.equal(month("2026-09-30T18:31:00Z").from, "2026-10-01", "reporting timezone boundary");
const lm = resolvePeriod(reportDefinition({ kind: "sales", period: "lastMonth" }), at("2026-03-10T06:00:00Z"), "Asia/Kolkata");
assert.deepEqual([lm.from, lm.to, lm.previousFrom, lm.previousTo], ["2026-02-01", "2026-02-28", "2026-01-01", "2026-01-31"]);
const rolling = resolvePeriod(reportDefinition({ kind: "sales", period: "last7" }), at("2026-10-12T06:00:00Z"), "Asia/Kolkata");
assert.deepEqual([rolling.previousFrom, rolling.previousTo, rolling.comparison], ["2026-09-29", "2026-10-05", "Previous 7 days"]);
assert.equal(percentChange(100, 0), null);
assert.equal(percentChange(100, null), null);
assert.equal(percentChange(150, 100), 50);
assert.throws(() => reportDefinition({ kind: "slow", minStock: 0 }), /Minimum stock/);
assert.deepEqual(Object.keys(reportDefinition({ kind: "sales" })).includes("minStock"), false, "existing definitions stay byte-identical");
assert.equal(reportDefinition({ kind: "slow" }).period, "last60");
assert.throws(() => reportDefinition({ kind: "jobs", period: "lastMonth" }), /current records only/);
pass("calendar comparisons, timezone boundaries, zero denominators and definition validation");

// Category resolution
assert.deepEqual(resolveCategory("kurta", ["Kurtas", "Sarees"]), { status: "normalized", label: "Kurtas" });
assert.deepEqual(resolveCategory("SAREES", ["Sarees"]), { status: "exact", label: "Sarees" });
assert.equal(resolveCategory("suites", ["Suit", "Suits"]).status, "ambiguous");
assert.equal(resolveCategory("silk", ["Sarees"]).status, "none");
assert.equal(resolveCategory("", ["Sarees"]).status, "any");
pass("category wording resolves only exactly or uniquely; otherwise asks");

// Jobs
const job = (status: string, due: string, quantity: number, returned: number) => ({ status, workspace: { due, outputs: [{ quantity, returned, unit: "pcs" }] } });
assert.equal(jobOverdue(job("active", "2026-10-01", 5, 2), "2026-10-12"), true);
assert.equal(jobOverdue(job("active", "2026-10-12", 5, 2), "2026-10-12"), false, "due today is not overdue");
assert.equal(jobOverdue(job("active", "", 5, 2), "2026-10-12"), false, "missing due date is never overdue");
assert.equal(jobOverdue(job("draft", "2026-10-01", 5, 0), "2026-10-12"), false, "drafts were never sent");
assert.equal(jobOverdue(job("active", "2026-10-01", 5, 5), "2026-10-12"), false, "nothing pending");
assert.equal(jobOverdue({ status: "active", workspace: null }, "2026-10-12"), false, "legacy jobs are not classified");
assert.deepEqual(jobRemaining({ outputs: [{ quantity: 4, returned: 1, unit: "pcs" }, { quantity: 2.5, returned: 0, unit: "mtr" }] }), [{ unit: "pcs", quantity: 3 }, { unit: "mtr", quantity: 2.5 }]);
pass("overdue job rule and per-unit remaining work");

// Documents
const invoice = {
  document_type: "purchase_invoice",
  supplier: { name: null, gstin: null, phone: null, address: null, state: null },
  invoice: { invoice_number: "A-1", invoice_date: "2026-10-01", due_date: null, currency: "INR" },
  items: [{ description: "x", supplier_item_code: null, hsn_sac: null, unit: "pcs", quantity: null, rate: 10, discount_amount: 0, tax_amount: 0, line_amount: 10, discount_percent: 0, gst_percent: 0, cgst_percent: 0, sgst_percent: 0, igst_percent: 0, page_number: 3, confidence: 0.4 }],
  charges: [{ description: "Freight", kind: "freight", amount: 120, gst_percent: null, tax_amount: null, page_number: null }],
  totals: { subtotal: 10, discount: 0, tax: 0, rounding: 0, grand_total: 130 },
  payment_terms: null,
  confidence: { overall: 0.7, supplier: 0.3, invoice_number: 0.9, invoice_date: 0.9, items: 0.9, totals: 0.9 },
  quality_issues: ["blur"],
} as unknown as Invoice;
const delivery = documentAnswer("delivery", invoice);
assert.equal(delivery.fields[0].page, null);
assert(/page not recorded/.test(delivery.text), "no page is asserted without evidence");
const missingCharges = documentAnswer("delivery", { ...invoice, charges: undefined } as Invoice);
assert(/predates charge reading/.test(missingCharges.text));
const unread = unreadableFields(invoice).map((f) => f.label);
assert(unread.includes("Supplier name") && unread.some((l) => l.startsWith("Item 1 (page 3)")) && unread.includes("Supplier"));
const cmp = compareDocumentWithPurchase(invoice, { billNo: "a-1", date: "2026-10-01", supplier: "", delivery: 100, total: 130 });
assert.deepEqual(cmp.map((r) => r.status), ["match", "match", "missing", "differs", "match"]);
assert.equal(documentState(null), "uploaded");
assert.equal(documentState({ status: "ready" }), "extracted");
assert.equal(documentState({ status: "needs_review" }), "needs_review");
pass("document answers keep extracted vs recorded values distinct and never invent page numbers");

// Findings and insights are arithmetic, not causes
const base = {
  id: "x", definition: reportDefinition({ kind: "sales", group: "category" }), title: "Sales", measure: "", total: 900, count: 9,
  groups: [{ label: "Sarees", total: 400, previous: 800 }, { label: "Kurtas", total: 500, previous: 400 }], previous: 1200, change: -25,
  asOf: "", from: "2026-10-01", to: "2026-10-12", previousFrom: "2026-09-01", previousTo: "2026-09-12", timezone: "Asia/Kolkata", how: "",
  warnings: [], sources: [], sourceCount: 0, entityId: "e", currency: "INR", partial: false,
} as ReportResult;
const findings = reportFindings(base);
assert(findings.some((f) => f.text.includes("Sarees accounts for ₹400")), "largest contributor to the decline");
assert(findings.every((f) => !/because|caused|due to customer|demand fell/i.test(f.text.replace("not a cause", ""))), "no causal claims");
const unsoldRule = INSIGHT_RULES.find((r) => r.id === "unsold-stock")!;
const fresh = insightsFromReport(unsoldRule, { ...base, definition: reportDefinition({ kind: "unsold" }), sources: [{ id: "p", label: "New", href: "", group: "Sarees", ageing: "arrived_during_period" }] });
assert.equal(fresh.length, 0, "newly received stock alone never raises the 60-day insight");
pass("findings state contribution without causation; newer stock never becomes aged-stock insight");

// Registry invariants
for (const cap of CAPABILITIES) {
  if (cap.enabled) assert((cap.intents.length || cap.contextual) && cap.domains.length && cap.effects, `${cap.id} documents triggers, domains and effects`);
  if (cap.contextual) assert(cap.intents.length === 0 && cap.owner, `${cap.id} is owned and cannot be selected by the planner`);
  if (!cap.enabled) assert(cap.blocker, `${cap.id} documents its blocker`);
}
for (const intent of ["report", "report_explain", "report_sources", "save_report", "attention", "document", "job_due_date", "job_lookup", "purchase_read", "delivery_proposal"])
  assert(capabilityFor(intent), `planner intent ${intent} maps to an enabled capability`);
assert.equal(capabilityFor("unsupported"), null);
assert(!CAPABILITIES.some((c) => c.enabled && /posting|payment collection|stock adjust/i.test(c.title)));
assert(INSIGHT_RULES.filter((r) => !r.enabled).every((r) => r.blocker));
pass("capability registry: every planner intent is bounded; disabled capabilities and rules carry blockers");
console.log("PASS intelligence v4 unit checks");

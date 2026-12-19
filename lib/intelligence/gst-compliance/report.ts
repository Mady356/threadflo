/**
 * GST & compliance agent (INT-AGT-008, build-for-review only).
 *
 * Pure function: snapshot in, report out. No I/O, no model calls. It prepares
 * GSTR-1 sections and checks for an accountant; it never files, never calls the
 * GST portal, IRP or e-way bill systems, and never posts to Tally.
 * Free text on records (invoice/credit-note notes, Tally narration) is never read.
 */
import { validTaxDate } from "@/lib/tax/classification";
import {
  checkCreditNote,
  checkInvoice,
  requiredHsnDigits,
  type Draft,
} from "./checks";
import { buildGstr1 } from "./gstr1";
import { gstinIssue, stableHash } from "./gstin";
import { reconcileTally } from "./reconcile";
import type {
  Finding,
  GstComplianceReport,
  GstComplianceSnapshot,
  Gstr1Draft,
} from "./types";

export * from "./types";
export { gstinCheckChar, gstinIssue } from "./gstin";

const withFingerprint = (d: Draft): Finding => ({
  ...d,
  fingerprint: stableHash({
    code: d.code,
    subject: d.subject,
    evidence: d.evidence,
    message: d.message,
  }),
});

function finalize(drafts: Draft[]): Finding[] {
  const map = new Map<string, Finding>();
  for (const f of drafts.map(withFingerprint)) map.set(f.fingerprint, f);
  return [...map.values()].sort(
    (a, b) =>
      (a.severity === b.severity ? 0 : a.severity === "blocking" ? -1 : 1) ||
      a.code.localeCompare(b.code) ||
      a.subject.id.localeCompare(b.subject.id) ||
      a.fingerprint.localeCompare(b.fingerprint),
  );
}

function emptyDraft(s: GstComplianceSnapshot): Gstr1Draft {
  return {
    label: "FOR ACCOUNTANT REVIEW - NOT FILED",
    filed: false,
    gstin: String(s?.seller?.gstin ?? ""),
    period: s?.period ?? { from: "", to: "" },
    b2b: [],
    b2cl: [],
    b2cs: [],
    cdnr: [],
    cdnur: [],
    hsn: [],
    documents: [],
  };
}

export function prepareGstComplianceReport(
  s: GstComplianceSnapshot,
): GstComplianceReport {
  const drafts: Draft[] = [];
  const caveats: string[] = [
    "Prepared for accountant review. Nothing has been filed, submitted to the IRP or e-way portal, or posted to Tally.",
  ];
  const periodSubject = {
    kind: "period" as const,
    id: `${s?.period?.from}..${s?.period?.to}`,
  };
  const valid =
    s &&
    validTaxDate(s.asOf) &&
    validTaxDate(s.period?.from) &&
    validTaxDate(s.period?.to) &&
    s.period.from <= s.period.to &&
    Array.isArray(s.invoices) &&
    Array.isArray(s.creditNotes) &&
    Array.isArray(s.profiles);
  if (!valid) {
    const findings = finalize([
      {
        code: "snapshot_invalid",
        severity: "blocking",
        subject: periodSubject,
        message: "Snapshot is missing valid dates, period or record lists.",
        evidence: [],
      },
    ]);
    return {
      agent: "gst-compliance",
      version: 1,
      status: "blocked",
      reasons: [{ code: "snapshot_invalid", count: 1 }],
      revision: stableHash(findings.map((f) => f.fingerprint)),
      gstr1: emptyDraft(s),
      obligations: [],
      reconciliation: { supplied: false, matched: 0, mismatches: [] },
      findings,
      caveats,
      authorizedActions: [],
    };
  }
  const sellerIssue = gstinIssue(s.seller.gstin);
  if (sellerIssue)
    drafts.push({
      code: "seller_gstin_invalid",
      severity: "blocking",
      subject: periodSubject,
      message: `Seller GSTIN failed the ${sellerIssue} check.`,
      evidence: [],
    });

  const within = (date: string) => date >= s.period.from && date <= s.period.to;
  const invoices = s.invoices.filter((i) => within(i.date));
  const notes = s.creditNotes.filter((n) => within(n.date));
  const invoiceById = new Map(s.invoices.map((i) => [i.id, i]));

  const hsn = requiredHsnDigits(s);
  if (!hsn.known) {
    drafts.push({
      code: "hsn_rule_unconfigured",
      severity: "warning",
      subject: periodSubject,
      message:
        "Preceding-year AATO or the HSN digit rule was not supplied; the reviewed six-digit minimum was applied.",
      evidence: [],
    });
  }
  if (s.config.b2clThreshold)
    caveats.push(
      `B2CL threshold taken from config: ${s.config.b2clThreshold.source} (effective ${s.config.b2clThreshold.effectiveFrom}).`,
    );

  const obligations: GstComplianceReport["obligations"] = [];
  for (const inv of invoices.filter((i) => i.status === "issued")) {
    const r = checkInvoice(s, inv, hsn.digits);
    drafts.push(...r.findings);
    obligations.push({ invoiceId: inv.id, irn: r.irn, eway: r.eway });
    if (inv.movement?.moving && inv.movement.consignmentPaise === undefined)
      caveats.push(
        `E-way consignment value for ${inv.id} taken as the invoice amount; record the consignment value if it differs.`,
      );
  }
  for (const note of notes.filter((n) => n.status === "issued"))
    drafts.push(
      ...checkCreditNote(
        note,
        invoiceById.get(note.originalInvoiceId),
        hsn.digits,
      ),
    );

  const sections = buildGstr1(s, invoices, notes, invoiceById);
  drafts.push(...sections.findings);
  const recon = reconcileTally(s, invoices, notes);
  drafts.push(...recon.caveats);

  const mismatches = finalize(recon.mismatches);
  const findings = finalize([...drafts, ...recon.mismatches]);
  const blocking = findings.filter((f) => f.severity === "blocking");
  const counts = new Map<Finding["code"], number>();
  for (const f of blocking) counts.set(f.code, (counts.get(f.code) ?? 0) + 1);
  const reasons = [...counts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([code, count]) => ({ code, count }));
  const status = blocking.length ? "blocked" : "ready_for_accountant_review";
  const reconciliation = {
    supplied: recon.supplied,
    matched: recon.matched,
    mismatches,
  };
  return {
    agent: "gst-compliance",
    version: 1,
    status,
    reasons,
    revision: stableHash({
      gstr1: sections.draft,
      obligations,
      findings: findings.map((f) => f.fingerprint),
      matched: recon.matched,
    }),
    gstr1: sections.draft,
    obligations,
    reconciliation,
    findings,
    caveats: [...new Set(caveats)],
    authorizedActions: [],
  };
}

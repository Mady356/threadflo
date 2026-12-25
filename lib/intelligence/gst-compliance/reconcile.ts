/**
 * Read-only comparison of Threadflo issued documents with a Tally voucher
 * export. Lists mismatches only; never proposes a balancing or correcting
 * entry (INT-AGT-004) and never writes to Tally (INT-W01).
 */
import type { Draft } from "./checks";
import { lineTax } from "./checks";
import type {
  CreditNoteRecord,
  GstComplianceSnapshot,
  SalesInvoiceRecord,
  TallyVoucherRecord,
} from "./types";

type Doc = {
  key: string;
  id: string;
  kind: "invoice" | "credit_note";
  status: "issued" | "cancelled";
  issuedAt?: string;
  total: number;
  byRate: Map<number, { taxable: number; tax: number }>;
};

function bucket(rows: { rate: number; taxable: number; tax: number }[]) {
  const map = new Map<number, { taxable: number; tax: number }>();
  for (const r of rows) {
    const b = map.get(r.rate) ?? { taxable: 0, tax: 0 };
    b.taxable += r.taxable;
    b.tax += r.tax;
    map.set(r.rate, b);
  }
  return map;
}

export function reconcileTally(
  s: GstComplianceSnapshot,
  invoices: SalesInvoiceRecord[],
  notes: CreditNoteRecord[],
): {
  supplied: boolean;
  matched: number;
  mismatches: Draft[];
  caveats: Draft[];
} {
  if (!s.tally)
    return {
      supplied: false,
      matched: 0,
      mismatches: [],
      caveats: [
        {
          code: "tally_not_supplied",
          severity: "warning",
          subject: { kind: "tally", id: "none" },
          message: "No Tally export supplied; books were not reconciled.",
          evidence: [],
        },
      ],
    };
  const tallyId = (v: TallyVoucherRecord) =>
    `tally:${v.voucherType}:${v.voucherNumber}`;
  const docs = new Map<string, Doc>();
  for (const inv of invoices) {
    const t = inv.taxSnapshot;
    docs.set(`Sales|${inv.number}`, {
      key: `Sales|${inv.number}`,
      id: inv.id,
      kind: "invoice",
      status: inv.status,
      issuedAt: inv.issuedAt,
      total: t?.totals.payable ?? 0,
      byRate: bucket(
        (t?.lines ?? []).map((l) => ({
          rate: l.rate,
          taxable: l.taxable,
          tax: lineTax(l),
        })),
      ),
    });
  }
  for (const n of notes) {
    const lines = n.lines.flatMap((l) =>
      l.taxSnapshot ? [l.taxSnapshot] : [],
    );
    docs.set(`Credit Note|${n.number}`, {
      key: `Credit Note|${n.number}`,
      id: n.id,
      kind: "credit_note",
      status: n.status,
      total: lines.reduce((sum, l) => sum + l.amount, 0),
      byRate: bucket(
        lines.map((l) => ({
          rate: l.rate,
          taxable: l.taxable,
          tax: lineTax(l),
        })),
      ),
    });
  }
  const inPeriod = s.tally.vouchers.filter(
    (v) => v.date >= s.period.from && v.date <= s.period.to,
  );
  const seen = new Map<string, TallyVoucherRecord[]>();
  for (const v of inPeriod) {
    const key = `${v.voucherType}|${v.voucherNumber}`;
    seen.set(key, [...(seen.get(key) ?? []), v]);
  }
  const out: Draft[] = [];
  const caveats: Draft[] = [];
  const tallySubject = (id: string) => ({ kind: "tally" as const, id });
  let matched = 0;
  for (const [key, vouchers] of [...seen.entries()].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    if (vouchers.length > 1) {
      out.push({
        code: "tally_duplicate_voucher",
        severity: "blocking",
        subject: tallySubject(key),
        message: `Tally has ${vouchers.length} vouchers with this number.`,
        evidence: vouchers.map(tallyId),
      });
      continue;
    }
    const v = vouchers[0];
    const doc = docs.get(key);
    if (!doc || doc.status === "cancelled") {
      out.push({
        code: "tally_extra_voucher",
        severity: "blocking",
        subject: tallySubject(key),
        message: doc
          ? "Voucher exists in Tally for a document cancelled in Threadflo."
          : "Voucher in Tally has no issued Threadflo document in this period.",
        evidence: [tallyId(v), ...(doc ? [doc.id] : [])],
      });
      continue;
    }
    let ok = true;
    if (v.totalPaise !== doc.total) {
      ok = false;
      out.push({
        code: "tally_total_mismatch",
        severity: "blocking",
        subject: { kind: doc.kind, id: doc.id },
        message: `Total differs: Threadflo ${doc.total} paise, Tally ${v.totalPaise} paise.`,
        evidence: [doc.id, tallyId(v)],
      });
    }
    const tallyRates = bucket(
      v.byRate.map((r) => ({
        rate: r.rate,
        taxable: r.taxablePaise,
        tax: r.taxPaise,
      })),
    );
    const rates = [
      ...new Set([...doc.byRate.keys(), ...tallyRates.keys()]),
    ].sort((a, b) => a - b);
    for (const rate of rates) {
      const a = doc.byRate.get(rate),
        b = tallyRates.get(rate);
      if (!a || !b || a.taxable !== b.taxable || a.tax !== b.tax) {
        ok = false;
        out.push({
          code: "tally_rate_mismatch",
          severity: "blocking",
          subject: { kind: doc.kind, id: doc.id },
          message: `At ${rate}%: Threadflo taxable/tax ${a?.taxable ?? "none"}/${a?.tax ?? "none"} paise, Tally ${b?.taxable ?? "none"}/${b?.tax ?? "none"} paise.`,
          evidence: [doc.id, tallyId(v)],
        });
      }
    }
    if (ok) matched++;
  }
  for (const doc of docs.values()) {
    if (doc.status === "issued" && !seen.has(doc.key))
      out.push({
        code: "tally_missing_voucher",
        severity: "blocking",
        subject: { kind: doc.kind, id: doc.id },
        message: "Issued document has no Tally voucher in this period.",
        evidence: [doc.id],
      });
    if (doc.issuedAt && doc.issuedAt > s.tally.exportedAt && !caveats.length)
      caveats.push({
        code: "tally_stale",
        severity: "warning",
        subject: tallySubject("export"),
        message:
          "Tally export predates at least one issued document; refresh before relying on the comparison.",
        evidence: [doc.id],
      });
  }
  return { supplied: true, matched, mismatches: out, caveats };
}

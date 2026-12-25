/**
 * GSTR-1 style sections for accountant review. Shapes follow the offline-tool
 * sections (B2B, B2CL, B2CS, CDNR, CDNUR, HSN, documents) but nothing is filed.
 */
import type { Draft } from "./checks";
import type {
  CreditNoteRecord,
  GstComplianceSnapshot,
  Gstr1Draft,
  RateItem,
  SalesInvoiceRecord,
} from "./types";

export type Placement = "b2b" | "b2cl" | "b2cs" | "unplaced";
type Amounts = {
  rate: number;
  taxable: number;
  cgst: number;
  sgst: number;
  utgst: number;
  igst: number;
};

/** Section an issued invoice belongs to; B2CL needs the configured threshold. */
export function placeInvoice(
  s: GstComplianceSnapshot,
  inv: SalesInvoiceRecord,
): Placement {
  const t = inv.taxSnapshot;
  if (!t) return "unplaced";
  if (t.recipientGstin) return "b2b";
  if (!t.interstate) return "b2cs";
  const limit = s.config.b2clThreshold;
  if (
    !limit ||
    !Number.isSafeInteger(limit.invoiceValuePaise) ||
    limit.effectiveFrom > inv.date
  )
    return "unplaced";
  return t.totals.payable > limit.invoiceValuePaise ? "b2cl" : "b2cs";
}

function rateItems(rows: Amounts[], sign = 1): RateItem[] {
  const map = new Map<number, RateItem>();
  for (const r of rows) {
    const item = map.get(r.rate) ?? {
      rate: r.rate,
      taxablePaise: 0,
      igstPaise: 0,
      cgstPaise: 0,
      sgstUtgstPaise: 0,
    };
    item.taxablePaise += sign * r.taxable;
    item.igstPaise += sign * r.igst;
    item.cgstPaise += sign * r.cgst;
    item.sgstUtgstPaise += sign * (r.sgst + r.utgst);
    map.set(r.rate, item);
  }
  return [...map.values()].sort((a, b) => a.rate - b.rate);
}

const standardLines = (inv: SalesInvoiceRecord) =>
  inv.taxSnapshot!.lines.filter((l) => l.treatment === "standard");
const noteLines = (n: CreditNoteRecord) =>
  n.lines.flatMap((l) =>
    l.taxSnapshot && !l.taxSnapshot.reverseCharge
      ? [{ ...l, tax: l.taxSnapshot }]
      : [],
  );

export function parseSeries(
  number: string,
): { series: string; serial: number } | null {
  const m = /^(.*?)(\d+)$/.exec(number.trim());
  return m ? { series: m[1], serial: Number(m[2]) } : null;
}

function documentSummary(
  kind: "invoice" | "credit_note",
  docs: { id: string; number: string; status: string }[],
) {
  const groups = new Map<
    string,
    { serial: number; id: string; status: string; number: string }[]
  >();
  for (const d of docs) {
    const p = parseSeries(d.number);
    const key = p ? p.series : `unparsed:${d.number}`;
    groups.set(key, [
      ...(groups.get(key) ?? []),
      { serial: p?.serial ?? 0, id: d.id, status: d.status, number: d.number },
    ]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([series, rows]) => {
      rows.sort((a, b) => a.serial - b.serial || a.id.localeCompare(b.id));
      const seen = new Map<number, number>();
      for (const r of rows) seen.set(r.serial, (seen.get(r.serial) ?? 0) + 1);
      const gaps: number[] = [];
      for (
        let n = rows[0].serial + 1;
        n < rows[rows.length - 1].serial && gaps.length < 200;
        n++
      )
        if (!seen.has(n)) gaps.push(n);
      return {
        kind,
        series,
        from: rows[0].number,
        to: rows[rows.length - 1].number,
        issued: rows.filter((r) => r.status === "issued").length,
        cancelled: rows.filter((r) => r.status === "cancelled").length,
        gaps,
        duplicates: rows
          .filter((r) => (seen.get(r.serial) ?? 0) > 1)
          .map((r) => r.id),
      };
    });
}

export function buildGstr1(
  s: GstComplianceSnapshot,
  invoices: SalesInvoiceRecord[],
  periodNotes: CreditNoteRecord[],
  invoiceById: Map<string, SalesInvoiceRecord>,
): { draft: Gstr1Draft; findings: Draft[] } {
  const findings: Draft[] = [];
  const issued = invoices.filter((i) => i.status === "issued" && i.taxSnapshot);
  const draft: Gstr1Draft = {
    label: "FOR ACCOUNTANT REVIEW - NOT FILED",
    filed: false,
    gstin: s.seller.gstin,
    period: s.period,
    b2b: [],
    b2cl: [],
    b2cs: [],
    cdnr: [],
    cdnur: [],
    hsn: [],
    documents: [],
  };
  const b2b = new Map<string, Gstr1Draft["b2b"][number]>();
  const b2cl = new Map<string, Gstr1Draft["b2cl"][number]>();
  const b2cs = new Map<string, Gstr1Draft["b2cs"][number]>();
  const hsn = new Map<string, Gstr1Draft["hsn"][number]>();
  const b2csRow = (pos: string, inter: boolean, rate: number) => {
    const key = `${inter ? "inter" : "intra"}|${pos}|${rate}`;
    const row = b2cs.get(key) ?? {
      supplyType: inter ? ("inter" as const) : ("intra" as const),
      placeOfSupply: pos,
      rate,
      taxablePaise: 0,
      igstPaise: 0,
      cgstPaise: 0,
      sgstUtgstPaise: 0,
      invoiceIds: [],
      creditNoteIds: [],
    };
    b2cs.set(key, row);
    return row;
  };
  const addHsn = (
    a: Amounts & { hsn: string },
    unit: string,
    quantity: number,
    type: "b2b" | "b2c",
    ref: { invoice?: string; note?: string },
    sign: number,
  ) => {
    const key = `${a.hsn}|${a.rate}|${unit}|${type}`;
    const row = hsn.get(key) ?? {
      hsn: a.hsn,
      rate: a.rate,
      unit,
      recipientType: type,
      quantity: 0,
      taxablePaise: 0,
      igstPaise: 0,
      cgstPaise: 0,
      sgstUtgstPaise: 0,
      invoiceIds: [],
      creditNoteIds: [],
    };
    row.quantity += sign * quantity;
    row.taxablePaise += sign * a.taxable;
    row.igstPaise += sign * a.igst;
    row.cgstPaise += sign * a.cgst;
    row.sgstUtgstPaise += sign * (a.sgst + a.utgst);
    if (ref.invoice && !row.invoiceIds.includes(ref.invoice))
      row.invoiceIds.push(ref.invoice);
    if (ref.note && !row.creditNoteIds.includes(ref.note))
      row.creditNoteIds.push(ref.note);
    hsn.set(key, row);
  };

  for (const inv of issued) {
    const t = inv.taxSnapshot!;
    const lines = standardLines(inv);
    const place = placeInvoice(s, inv);
    if (place === "unplaced") {
      findings.push({
        code: "b2cl_threshold_unconfigured",
        severity: "blocking",
        subject: { kind: "invoice", id: inv.id },
        message:
          "Inter-state B2C invoice cannot be placed in B2CL or B2CS without a reviewed B2CL threshold.",
        evidence: [inv.id],
      });
      continue;
    }
    const items = rateItems(lines);
    if (place === "b2b") {
      const g = b2b.get(t.recipientGstin) ?? {
        recipientGstin: t.recipientGstin,
        invoices: [],
      };
      g.invoices.push({
        invoiceId: inv.id,
        number: inv.number,
        date: inv.date,
        valuePaise: t.totals.payable,
        placeOfSupply: t.placeOfSupply,
        items,
      });
      b2b.set(t.recipientGstin, g);
    } else if (place === "b2cl") {
      const g = b2cl.get(t.placeOfSupply) ?? {
        placeOfSupply: t.placeOfSupply,
        invoices: [],
      };
      g.invoices.push({
        invoiceId: inv.id,
        number: inv.number,
        date: inv.date,
        valuePaise: t.totals.payable,
        items,
      });
      b2cl.set(t.placeOfSupply, g);
    } else {
      for (const l of lines) {
        const row = b2csRow(t.placeOfSupply, t.interstate, l.rate);
        row.taxablePaise += l.taxable;
        row.igstPaise += l.igst;
        row.cgstPaise += l.cgst;
        row.sgstUtgstPaise += l.sgst + l.utgst;
        if (!row.invoiceIds.includes(inv.id)) row.invoiceIds.push(inv.id);
      }
    }
    const meta = new Map(inv.lines.map((l) => [l.lineId, l]));
    for (const l of lines)
      addHsn(
        l,
        meta.get(l.id)?.unit ?? "",
        meta.get(l.id)?.quantity ?? 0,
        place === "b2b" ? "b2b" : "b2c",
        { invoice: inv.id },
        1,
      );
  }

  for (const note of periodNotes.filter((n) => n.status === "issued")) {
    const original = invoiceById.get(note.originalInvoiceId);
    if (!original?.taxSnapshot) continue; // reported by checkCreditNote
    const t = original.taxSnapshot;
    const place = placeInvoice(s, original);
    if (place === "unplaced") continue;
    const lines = noteLines(note);
    const items = rateItems(lines.map((l) => l.tax));
    const value = lines.reduce((sum, l) => sum + l.tax.amount, 0);
    const base = {
      creditNoteId: note.id,
      number: note.number,
      date: note.date,
      originalInvoiceId: original.id,
      valuePaise: value,
      items,
    };
    if (place === "b2b") {
      const g = draft.cdnr.find(
        (x) => x.recipientGstin === t.recipientGstin,
      ) ?? { recipientGstin: t.recipientGstin, notes: [] };
      if (!draft.cdnr.includes(g)) draft.cdnr.push(g);
      g.notes.push(base);
    } else if (place === "b2cl") {
      draft.cdnur.push({ ...base, placeOfSupply: t.placeOfSupply });
    } else {
      for (const l of lines) {
        const row = b2csRow(t.placeOfSupply, t.interstate, l.tax.rate);
        row.taxablePaise -= l.tax.taxable;
        row.igstPaise -= l.tax.igst;
        row.cgstPaise -= l.tax.cgst;
        row.sgstUtgstPaise -= l.tax.sgst + l.tax.utgst;
        if (!row.creditNoteIds.includes(note.id))
          row.creditNoteIds.push(note.id);
      }
    }
    for (const l of lines)
      addHsn(
        l.tax,
        l.unit,
        l.quantity,
        place === "b2b" ? "b2b" : "b2c",
        { note: note.id },
        -1,
      );
  }

  const byString =
    <T>(f: (x: T) => string) =>
    (a: T, b: T) =>
      f(a).localeCompare(f(b));
  draft.b2b = [...b2b.values()].sort(byString((g) => g.recipientGstin));
  draft.b2cl = [...b2cl.values()].sort(byString((g) => g.placeOfSupply));
  draft.b2cs = [...b2cs.values()].sort(
    byString(
      (r) =>
        `${r.supplyType}|${r.placeOfSupply}|${String(r.rate).padStart(6, "0")}`,
    ),
  );
  draft.cdnr.sort(byString((g) => g.recipientGstin));
  draft.cdnur.sort(byString((n) => n.number));
  draft.hsn = [...hsn.values()].sort(
    byString(
      (r) =>
        `${r.recipientType}|${r.hsn}|${String(r.rate).padStart(6, "0")}|${r.unit}`,
    ),
  );
  draft.documents = [
    ...documentSummary("invoice", invoices),
    ...(periodNotes.length ? documentSummary("credit_note", periodNotes) : []),
  ];
  for (const d of draft.documents) {
    const subject = { kind: "series" as const, id: `${d.kind}:${d.series}` };
    if (d.gaps.length)
      findings.push({
        code: "series_gap",
        severity: "blocking",
        subject,
        message: `${d.gaps.length} number(s) missing between ${d.from} and ${d.to}.`,
        evidence: d.gaps.map(String),
      });
    if (d.duplicates.length)
      findings.push({
        code: "series_duplicate",
        severity: "blocking",
        subject,
        message: "The same document number is used more than once.",
        evidence: d.duplicates,
      });
  }
  return { draft, findings };
}

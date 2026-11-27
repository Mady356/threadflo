/**
 * INT-RESEARCH-04 research experiments E01–E10 over collected Tally and Zoho Books evidence.
 * Read-only: queries the research store through the same RLS-scoped access as every other research read.
 * Results are observations about what the sources can support. Nothing here becomes operational stock,
 * a matching rule, a source of truth or an accounting entry.
 */
import { withActor, type Db, type Tx } from "../db";
import { RawNumber } from "../json";

export type Status = "evidence_supported" | "discrepancy_found" | "insufficient_evidence";
export interface ExperimentResult { id: string; title: string; provider: "tally" | "zoho"; status: Status; reasons: string[]; evidence: Record<string, unknown> }

type Row = { id: string; external_id: string; source_state: string; payload: any; versions: number; first_seen_at: string };
const arr = (x: any): any[] => (x === undefined || x === null || x === "" ? [] : Array.isArray(x) ? x : [x]);
const text = (v: any): string => (v instanceof RawNumber ? v.source : v && typeof v === "object" && "#text" in v ? String(v["#text"]) : v === undefined || v === null ? "" : String(v));
const num = (v: any): number => { const t = text(v).replace(/[^\d.\-]/g, ""); return t ? Number(t) : NaN; };
const qtyOf = (v: any) => { const m = /^\s*(-?[\d.]+)\s*(\S*)/.exec(text(v)); return m ? { q: Number(m[1]), unit: m[2] } : null; };
const r2 = (n: number) => Math.round(n * 100) / 100;

async function dataset(tx: Tx, connectionId: string, key: string) {
  const d = (await tx.query("select id, last_complete_run_id, last_complete_at from research.datasets where connection_id = $1 and dataset_key = $2", [connectionId, key])).rows[0];
  if (!d) return { complete: false, rows: [] as Row[] };
  const rows = (await tx.query(
    `select r.id, r.external_id, r.source_state, v.payload, r.first_seen_at, (select count(*) from research.record_versions x where x.record_id = r.id)::int as versions
       from research.source_records r join research.record_versions v on v.id = r.current_version_id where r.dataset_id = $1 order by r.external_id`, [d.id])).rows as Row[];
  return { complete: !!d.last_complete_run_id, rows, datasetId: d.id as string };
}
async function history(tx: Tx, connectionId: string, key: string) {
  return (await tx.query(
    `select r.external_id, v.version_no, v.payload, v.first_observed_at from research.record_versions v join research.source_records r on r.id = v.record_id
       join research.datasets d on d.id = r.dataset_id where d.connection_id = $1 and d.dataset_key = $2 order by r.external_id, v.version_no`, [connectionId, key])).rows;
}
const need = (sets: Record<string, { complete: boolean }>) => Object.entries(sets).filter(([, s]) => !s.complete).map(([k]) => `${k}: no complete scan`);

// ---------------------------------- Tally ----------------------------------
const inBooks = (v: any) => text(v.ISCANCELLED) !== "Yes" && text(v.ISOPTIONAL) !== "Yes";
const invEntries = (v: any) => [...arr(v["ALLINVENTORYENTRIES.LIST"]), ...arr(v["INVENTORYENTRIESIN.LIST"]), ...arr(v["INVENTORYENTRIESOUT.LIST"])];
const ledEntries = (v: any) => [...arr(v["ALLLEDGERENTRIES.LIST"]), ...arr(v["LEDGERENTRIES.LIST"]), ...arr(v["ALLINVENTORYENTRIES.LIST"]).flatMap((e) => arr(e["ACCOUNTINGALLOCATIONS.LIST"]))];

export async function tallyExperiments(db: Db, actor: string, conn: string): Promise<ExperimentResult[]> {
  return withActor(db, actor, async (tx) => {
    const S: Record<string, Awaited<ReturnType<typeof dataset>>> = {};
    for (const k of ["items", "vouchers", "ledgers", "groups", "batches", "bills", "godowns", "cost_centres"]) S[k] = await dataset(tx, conn, k); // one client: sequential
    const out: ExperimentResult[] = [];
    const books = S.vouchers.rows.map((r: Row) => r.payload).filter(inBooks);

    // E01 expected stock from opening + movements vs native closing.
    {
      const missing = need({ items: S.items, vouchers: S.vouchers });
      const unconverted = new Set<string>();
      const expectedUnits = new Map(S.items.rows.map((row) => [text(row.payload.NAME), text(row.payload.BASEUNITS)]));
      const moves = new Map<string, number>(), godown = new Map<string, number>();
      for (const v of books) for (const e of invEntries(v)) {
        const item = text(e.STOCKITEMNAME), qv = qtyOf(e.ACTUALQTY);
        if (!qv || !Number.isFinite(qv.q) || !expectedUnits.get(item) || qv.unit !== expectedUnits.get(item)) {
          unconverted.add(item || "(unknown item)");
          continue;
        }
        const sign = text(e.ISDEEMEDPOSITIVE) === "Yes" ? 1 : -1;
        moves.set(text(e.STOCKITEMNAME), (moves.get(text(e.STOCKITEMNAME)) ?? 0) + sign * qv.q);
        for (const b of arr(e["BATCHALLOCATIONS.LIST"])) { const k = `${text(e.STOCKITEMNAME)}|${text(b.GODOWNNAME)}`; godown.set(k, (godown.get(k) ?? 0) + sign * (qtyOf(b.ACTUALQTY)?.q ?? 0)); }
      }
      const items = S.items.rows.map((r: Row) => {
        const name = text(r.payload.NAME), open = qtyOf(r.payload.OPENINGBALANCE), close = qtyOf(r.payload.CLOSINGBALANCE);
        if (!open || !close || !open.unit || open.unit !== close.unit || !Number.isFinite(open.q) || !Number.isFinite(close.q) || unconverted.has(name))
          return { item: name, status: "insufficient_evidence" };
        const reconstructed = r2(open.q + (moves.get(name) ?? 0));
        return { item: name, unit: close.unit, opening: open.q, movements: r2(moves.get(name) ?? 0), reconstructed, nativeClosing: close.q, status: reconstructed === close.q ? "match" : "mismatch", difference: r2(close.q - reconstructed) };
      });
      const byGodown = [...godown.entries()].map(([k, n]) => ({ item: k.split("|")[0], godown: k.split("|")[1], movement: r2(n) }));
      const mism = items.filter((i) => i.status === "mismatch");
      const missingQuantities = items.filter((i) => i.status === "insufficient_evidence").length;
      if (missingQuantities || unconverted.size) missing.push("Opening, closing or movement quantities are missing or use an unverified unit");
      out.push({ id: "E01", title: "Expected stock reconstruction vs native closing", provider: "tally",
        status: missing.length ? "insufficient_evidence" : mism.length ? "discrepancy_found" : "evidence_supported",
        reasons: [...missing, ...(mism.length ? [`${mism.length} item(s) differ: native closing differs from the collected opening and movement evidence`] : []), "Reconstruction is research evidence only; it is not adopted as physical stock."],
        evidence: { items, godownMovements: byGodown, excludedVouchers: S.vouchers.rows.length - books.length } });
    }
    // E02 identifier completeness and uniqueness.
    {
      const fields = { GUID: (p: any) => text(p.GUID), alias: (p: any) => arr(p["NAME.LIST"]?.NAME).slice(1).map(text).join(" | "), PARTNO: (p: any) => text(p.PARTNO), barcode: (_p: any) => "" };
      const table = Object.entries(fields).map(([f, get]) => {
        const vals = S.items.rows.map((r: Row) => get(r.payload)).filter(Boolean);
        const dup = [...new Set(vals.filter((v, i) => vals.indexOf(v) !== i))];
        return { field: f, populated: vals.length, of: S.items.rows.length, distinct: new Set(vals).size, duplicates: dup, native: f === "GUID" ? "native identity" : f === "barcode" ? "no native barcode field in the fetched methods" : "merchant-entered" };
      });
      out.push({ id: "E02", title: "SKU / barcode / article code / native ID completeness", provider: "tally", status: need({ items: S.items }).length ? "insufficient_evidence" : "evidence_supported",
        reasons: [...need({ items: S.items }), "Aliases and part numbers are merchant conventions, not guaranteed identifiers; duplicates are reported, not resolved."], evidence: { table } });
    }
    // E03 remaining-stock purchase provenance vs valuation estimates.
    {
      const cohorts = books.filter((voucher) => text(voucher.VOUCHERTYPENAME) === "Purchase").flatMap((voucher) =>
        invEntries(voucher).flatMap((entry) => arr(entry["BATCHALLOCATIONS.LIST"]).map((batch) => ({
          voucherId: text(voucher.GUID), supplierReference: text(voucher.REFERENCE), date: text(voucher.DATE),
          item: text(entry.STOCKITEMNAME), batch: text(batch.BATCHNAME), receiptGodown: text(batch.GODOWNNAME),
          receivedQuantity: text(batch.ACTUALQTY), sourcePurchaseRate: text(entry.RATE), allocatedLineAmount: text(batch.AMOUNT),
        }))));
      const purchases = new Map<string, typeof cohorts>();
      for (const row of cohorts) {
        if (!row.batch || row.batch === "Primary Batch") continue;
        const key = JSON.stringify([row.item, row.batch]);
        const existing = purchases.get(key) ?? [];
        existing.push(row);
        purchases.set(key, existing);
      }
      const lots = S.batches.rows.filter((r) => (qtyOf(r.payload.CLOSINGBALANCE)?.q ?? 0) > 0).map((r) => {
        const item = text(r.payload.STOCKITEMNAME), batch = text(r.payload.BATCHNAME);
        const candidates = purchases.get(JSON.stringify([item, batch])) ?? [];
        return {
          item, godown: text(r.payload.GODOWNNAME), batch, qty: qtyOf(r.payload.CLOSINGBALANCE)?.q,
          provenance: candidates.length === 1 ? "source lot: one matching purchase batch" : candidates.length > 1 ? "ambiguous purchase batch" : "unattributed batch",
          candidateVouchers: candidates.map((c) => c.voucherId),
        };
      });
      const valuation = S.items.rows.map((r: Row) => ({ item: text(r.payload.NAME), closingValue: text(r.payload.CLOSINGVALUE), closingRate: text(r.payload.CLOSINGRATE), basis: "Tally valuation method output (accounting estimate, not a lot cost)" }));
      out.push({ id: "E03", title: "Remaining-stock purchase provenance vs valuation", provider: "tally", status: need({ batches: S.batches, vouchers: S.vouchers }).length ? "insufficient_evidence" : "evidence_supported",
        reasons: [...need({ batches: S.batches, vouchers: S.vouchers }), "Purchase rates and batch allocations are source evidence. Unallocated freight and discounts do not become landed lot costs. A batch association does not identify individual physical pieces."], evidence: { lots, lotIdentified: lots.filter((l: any) => l.provenance.startsWith("source lot")).length, unattributed: lots.filter((l: any) => !l.provenance.startsWith("source lot")).length, valuation, purchaseCostCohorts: cohorts } });
    }
    // E04 stable customer references.
    {
      const debtors = S.ledgers.rows.filter((r: Row) => text(r.payload.PARENT) === "Sundry Debtors");
      const hist = await history(tx, conn, "ledgers");
      const renames = new Set(hist.filter((h: any, i: number) => i > 0 && hist[i - 1].external_id === h.external_id && text(hist[i - 1].payload.NAME) !== text(h.payload.NAME)).map((h: any) => h.external_id));
      out.push({ id: "E04", title: "Stable customer references", provider: "tally", status: need({ ledgers: S.ledgers }).length ? "insufficient_evidence" : "evidence_supported",
        reasons: [...need({ ledgers: S.ledgers }), "GUID is stable across renames; names, GSTIN and phone are attributes, not identity. Values are not shown."],
        evidence: { customers: debtors.length, withGstin: debtors.filter((r: Row) => text(r.payload.PARTYGSTIN)).length, withPhone: debtors.filter((r: Row) => text(r.payload.LEDGERPHONE)).length, renamedSinceFirstSeen: renames.size } });
    }
    // E05 invoices, allocations, credit notes and outstanding.
    {
      const expected = new Map<string, number>();
      for (const v of books) for (const e of arr(v["ALLLEDGERENTRIES.LIST"])) for (const b of arr(e["BILLALLOCATIONS.LIST"])) {
        const k = `${text(e.LEDGERNAME)}|${text(b.NAME)}`; expected.set(k, r2((expected.get(k) ?? 0) + num(b.AMOUNT)));
      }
      const native = new Map(S.bills.rows.map((r: Row) => [`${text(r.payload.PARENT)}|${text(r.payload.NAME)}`, num(r.payload.CLOSINGBALANCE)]));
      const parties = new Map(S.ledgers.rows.flatMap((row) => {
        const group = text(row.payload.PARENT);
        return group === "Sundry Debtors" || group === "Sundry Creditors" ? [[text(row.payload.NAME), group === "Sundry Debtors" ? "receivable" : "payable"]] : [];
      }));
      const bills = [...new Set([...expected.keys(), ...native.keys()])].flatMap((key) => {
        const [party, bill] = key.split("|");
        const kind = parties.get(party);
        if (!kind) return [];
        const fromVouchers = expected.get(key) ?? 0, sourceBalance = native.get(key) ?? 0;
        return [{ party, bill, kind, fromVouchers, native: sourceBalance, status: Math.abs(sourceBalance - fromVouchers) < 0.01 ? "match" : "mismatch" }];
      });
      const gateway = books.filter((v: any) => /razorpay|setl_/i.test(text(v.NARRATION)) && text(v.VOUCHERTYPENAME) === "Journal").map((v: any) => ({ voucher: text(v.VOUCHERNUMBER), entries: ledEntries(v).map((e: any) => ({ ledger: text(e.LEDGERNAME), amount: text(e.AMOUNT) })) }));
      const mism = bills.filter((b) => b.status === "mismatch");
      out.push({ id: "E05", title: "Invoices, allocations, credit notes, outstanding", provider: "tally", status: need({ ledgers: S.ledgers, vouchers: S.vouchers, bills: S.bills }).length ? "insufficient_evidence" : mism.length ? "discrepancy_found" : "evidence_supported",
        reasons: [...need({ ledgers: S.ledgers, vouchers: S.vouchers, bills: S.bills }), "Invoice recognition (sales bill), collection (receipt Agst Ref), gateway deduction (fee ledger) and bank settlement (journal to bank) are separate vouchers."],
        evidence: { bills, gatewaySettlements: gateway } });
    }
    // E06 expense classification and allocation granularity.
    {
      const expenseLedgers = new Set(S.ledgers.rows.filter((r: Row) => /Expenses$/.test(text(r.payload.PARENT))).map((r: Row) => text(r.payload.NAME)));
      const rows = books.flatMap((v: any) => ledEntries(v).filter((e: any) => expenseLedgers.has(text(e.LEDGERNAME))).map((e: any) => {
        const cc = arr(e["CATEGORYALLOCATIONS.LIST"]).flatMap((c: any) => arr(c["COSTCENTREALLOCATIONS.LIST"])).map((c: any) => text(c.NAME));
        return { ledger: text(e.LEDGERNAME), amount: text(e.AMOUNT), granularity: cc.length ? `cost centre (${cc.join(", ")})` : "business only", voucher: text(v.VOUCHERNUMBER) };
      }));
      out.push({ id: "E06", title: "Expense classification and allocation granularity", provider: "tally", status: rows.length ? "evidence_supported" : "insufficient_evidence",
        reasons: ["No product- or order-level allocation exists in Tally expense entries unless the merchant uses cost centres that way; wages are reported only as aggregated ledgers."], evidence: { entries: rows } });
    }
    // E07 job-work relationships.
    {
      const jw = books.filter((v: any) => /^Material (Out|In)$/.test(text(v.VOUCHERTYPENAME)));
      const orders = new Map<string, any>();
      for (const v of jw) {
        const k = text(v.ORDERNUMBER) || "(no order number)";
        const o = orders.get(k) ?? { order: k, jobWorker: text(v.PARTYLEDGERNAME), issued: [] as any[], received: [] as any[], charges: [] as any[] };
        for (const e of arr(v["INVENTORYENTRIESOUT.LIST"])) for (const b of arr(e["BATCHALLOCATIONS.LIST"])) if (text(v.VOUCHERTYPENAME) === "Material Out") o.issued.push({ item: text(e.STOCKITEMNAME), qty: text(e.ACTUALQTY), from: text(b.GODOWNNAME) });
        for (const e of arr(v["INVENTORYENTRIESIN.LIST"])) if (text(v.VOUCHERTYPENAME) === "Material In") o.received.push({ item: text(e.STOCKITEMNAME), qty: text(e.ACTUALQTY) });
        orders.set(k, o);
      }
      for (const v of books.filter((v: any) => text(v.VOUCHERTYPENAME) === "Journal")) for (const o of orders.values()) if (text(v.NARRATION).includes(o.order)) o.charges.push({ voucher: text(v.VOUCHERNUMBER), basis: "order number in narration (text match, not a native link)" });
      const ledgerOnly = books.filter((v: any) => ledEntries(v).some((e: any) => /job work/i.test(text(e.LEDGERNAME))) && ![...orders.values()].some((o) => text(v.NARRATION).includes(o.order))).length;
      out.push({ id: "E07", title: "Job-work relationships", provider: "tally", status: jw.length ? "evidence_supported" : "insufficient_evidence",
        reasons: ["Relationships come from Material Out/In vouchers and their order numbers; an expense ledger alone never links a garment to a karigar.", ...(ledgerOnly ? [`${ledgerOnly} job-work expense voucher(s) have no order link and were not attributed`] : [])],
        evidence: { orders: [...orders.values()], unlinkedJobWorkExpenses: ledgerOnly } });
    }
    // E08 Shopify, Razorpay and logistics references.
    out.push(referenceScan("tally", S.vouchers.rows.map((r: Row) => ({ id: r.external_id, text: `${text(r.payload.REFERENCE)} ${text(r.payload.NARRATION)}` }))));
    // E09 edits, cancellations, backdating, stable identity.
    {
      const hist = await history(tx, conn, "vouchers");
      const edited = new Set(hist.filter((h: any) => h.version_no > 1).map((h: any) => h.external_id));
      const ordered = [...S.vouchers.rows].sort((a: Row, b: Row) => num(a.payload.MASTERID) - num(b.payload.MASTERID));
      let maxDate = ""; const backdated: string[] = [];
      for (const r of ordered) { const d = text(r.payload.DATE); if (maxDate && d < maxDate) backdated.push(`${r.external_id} dated ${d}, entered after ${maxDate}`); if (d > maxDate) maxDate = d; }
      out.push({ id: "E09", title: "Edits, cancellations, backdating, stable identities", provider: "tally", status: S.vouchers.complete && ordered.length ? "evidence_supported" : "insufficient_evidence",
        reasons: ["Edits are visible as new versions (AlterID); intermediate edits between scans are not observable.", "Deleted vouchers disappear without trace in Tally collections: deletion is not observable.", "Event time (voucher DATE) is distinct from entry order (MasterID) and from retrieval time."],
        evidence: { editedSinceFirstSeen: [...edited], cancelled: S.vouchers.rows.filter((r: Row) => r.source_state === "cancelled").map((r: Row) => r.external_id), optional: S.vouchers.rows.filter((r: Row) => text(r.payload.ISOPTIONAL) === "Yes").map((r: Row) => r.external_id), backdated } });
    }
    // E10 reconcile extracted records with native balances.
    {
      const unbalanced = books.filter((v: any) => Math.abs(ledEntries(v).reduce((t: number, e: any) => t + num(e.AMOUNT), 0)) > 0.01 && ledEntries(v).length).map((v: any) => text(v.VOUCHERNUMBER));
      const moves = new Map<string, number>();
      for (const v of books) for (const e of ledEntries(v)) moves.set(text(e.LEDGERNAME), (moves.get(text(e.LEDGERNAME)) ?? 0) + num(e.AMOUNT));
      const ledgers = S.ledgers.rows.map((r: Row) => { const o = num(r.payload.OPENINGBALANCE) || 0, c = num(r.payload.CLOSINGBALANCE) || 0, rec = r2(o + (moves.get(text(r.payload.NAME)) ?? 0)); return { ledger: text(r.payload.NAME), reconstructed: rec, native: c, status: Math.abs(rec - c) < 0.01 ? "match" : "mismatch" }; });
      const mism = ledgers.filter((l) => l.status === "mismatch");
      const missing = need({ ledgers: S.ledgers, vouchers: S.vouchers });
      out.push({ id: "E10", title: "Reconcile extracted vouchers with native ledger balances", provider: "tally", status: missing.length ? "insufficient_evidence" : unbalanced.length || mism.length ? "discrepancy_found" : "evidence_supported",
        reasons: [...missing, "Native report exports (Trial Balance, Stock Summary) are not read: their report IDs are unverified; ledger CLOSINGBALANCE is Tally's own computed balance and is used instead."],
        evidence: { nativeReport: "insufficient_evidence", unbalancedVouchers: unbalanced, ledgers, sumOfClosing: r2(ledgers.reduce((t, l) => t + l.native, 0)) } });
    }
    return out;
  }, "research_app", "repeatable read");
}

// ---------------------------------- Zoho ----------------------------------
export async function zohoExperiments(db: Db, actor: string, conn: string): Promise<ExperimentResult[]> {
  return withActor(db, actor, async (tx) => {
    const keys = ["items", "invoices", "customerpayments", "creditnotes", "contacts", "expenses", "bills", "journals", "banktransactions", "salesorders", "vendorpayments", "vendorcredits"];
    const S: Record<string, Awaited<ReturnType<typeof dataset>>> = {};
    for (const k of keys) S[k] = await dataset(tx, conn, k); // one client: sequential
    const out: ExperimentResult[] = [];
    out.push({ id: "E01", title: "Expected stock reconstruction", provider: "zoho", status: "insufficient_evidence",
      reasons: ["Zoho Books exposes per-location stock on hand but no confirmed opening-stock, inventory-adjustment or transfer endpoints; those belong to Zoho Inventory.", "Reconstruction from bills/invoices alone would omit adjustments and transfers and is therefore not attempted."],
      evidence: { itemsWithLocationStock: S.items.rows.filter((r: Row) => arr(r.payload.locations).length).length, items: S.items.rows.length } });
    {
      const get = { item_id: (p: any) => text(p.item_id), sku: (p: any) => text(p.sku), article_code: (p: any) => text(arr(p.custom_fields).find((c: any) => /article/i.test(text(c.label)))?.value), barcode: (p: any) => text(p.upc || p.ean || p.isbn) };
      const table = Object.entries(get).map(([f, g]) => { const vals = S.items.rows.map((r: Row) => g(r.payload)).filter(Boolean); return { field: f, populated: vals.length, of: S.items.rows.length, distinct: new Set(vals).size, duplicates: [...new Set(vals.filter((v, i) => vals.indexOf(v) !== i))] }; });
      const detail = S.items.rows.some((r: Row) => r.payload.custom_fields !== undefined);
      out.push({ id: "E02", title: "SKU / barcode / article code / native ID completeness", provider: "zoho", status: detail ? "evidence_supported" : "insufficient_evidence",
        reasons: [...(detail ? [] : ["custom fields appear only on item detail; collect detail records first"]), "SKU uniqueness is advised, not enforced, by Zoho; duplicates are reported, not resolved."], evidence: { table } });
    }
    out.push({ id: "E03", title: "Remaining-stock purchase provenance", provider: "zoho", status: "insufficient_evidence",
      reasons: ["Books bills record purchase quantities and costs but no lot/batch identity for remaining stock; batch tracking is a Zoho Inventory feature."], evidence: { bills: S.bills.rows.length } });
    {
      const customers = S.contacts.rows.filter((r: Row) => text(r.payload.contact_type) === "customer");
      out.push({ id: "E04", title: "Stable customer references", provider: "zoho", status: customers.length ? "evidence_supported" : "insufficient_evidence",
        reasons: ["contact_id is the stable reference; names, email, phone and GSTIN are attributes. Values are not shown."], evidence: { customers: customers.length, withEmail: customers.filter((r: Row) => text(r.payload.email)).length, withPhone: customers.filter((r: Row) => text(r.payload.phone)).length, withGstin: customers.filter((r: Row) => text(r.payload.gst_no)).length } });
    }
    {
      const supplierMissing = need({ bills: S.bills, vendorpayments: S.vendorpayments, vendorcredits: S.vendorcredits });
      const paid = new Map<string, number>();
      for (const row of S.vendorpayments.rows) {
        if (!Array.isArray(row.payload.bills)) { supplierMissing.push("Vendor payment allocation detail is missing"); break; }
        for (const a of row.payload.bills) paid.set(text(a.bill_id), (paid.get(text(a.bill_id)) ?? 0) + num(a.amount_applied));
      }
      for (const row of S.vendorcredits.rows) {
        if (!Array.isArray(row.payload.bills_credited)) { supplierMissing.push("Vendor credit allocation detail is missing"); break; }
        for (const a of row.payload.bills_credited) paid.set(text(a.bill_id), (paid.get(text(a.bill_id)) ?? 0) + num(a.amount_applied));
      }
      const supplierBills = supplierMissing.length ? [] : S.bills.rows.filter((row) => row.source_state !== "cancelled").map((row) => {
        const expectedBalance = r2(num(row.payload.total) - (paid.get(row.external_id) ?? 0));
        const nativeBalance = num(row.payload.balance);
        return { bill: text(row.payload.bill_number), expectedBalance, nativeBalance, status: Math.abs(expectedBalance - nativeBalance) < 0.01 ? "match" : "mismatch" };
      });
      const payDetail = S.customerpayments.rows.every((r: Row) => r.payload.invoices !== undefined) && S.customerpayments.rows.length > 0;
      const cnDetail = S.creditnotes.rows.every((r: Row) => r.payload.invoices_credited !== undefined);
      if (!payDetail || !cnDetail) out.push({ id: "E05", title: "Invoices, allocations, credit notes, outstanding", provider: "zoho", status: "insufficient_evidence", reasons: ["payment and credit-note allocations are present only on detail records; list summaries cannot reconcile balances"], evidence: { paymentDetail: payDetail, creditNoteDetail: cnDetail, supplierBills, supplierMissing } });
      else {
        const applied = new Map<string, number>();
        for (const r of S.customerpayments.rows) for (const a of arr(r.payload.invoices)) applied.set(text(a.invoice_id), (applied.get(text(a.invoice_id)) ?? 0) + num(a.amount_applied));
        for (const r of S.creditnotes.rows) for (const a of arr(r.payload.invoices_credited)) applied.set(text(a.invoice_id), (applied.get(text(a.invoice_id)) ?? 0) + num(a.amount_applied));
        const invoices = S.invoices.rows.filter((r: Row) => r.source_state !== "cancelled").map((r: Row) => { const exp = r2(num(r.payload.total) - (applied.get(text(r.payload.invoice_id)) ?? 0)); return { invoice: text(r.payload.invoice_number), expectedBalance: exp, nativeBalance: num(r.payload.balance), status: Math.abs(exp - num(r.payload.balance)) < 0.01 ? "match" : "mismatch" }; });
        const fees = S.customerpayments.rows.map((r: Row) => ({ payment: text(r.payload.payment_number), mode: text(r.payload.payment_mode), amount: text(r.payload.amount), gatewayFee: text(r.payload.bank_charges) }));
        const mism = invoices.filter((i) => i.status === "mismatch");
        out.push({ id: "E05", title: "Invoices, allocations, credit notes, outstanding", provider: "zoho", status: mism.length || supplierBills.some((row) => row.status === "mismatch") ? "discrepancy_found" : supplierMissing.length ? "insufficient_evidence" : "evidence_supported",
          reasons: ["Recognition (invoice), collection (customer payment allocation), gateway deduction (bank_charges) and settlement (bank transaction/journal) are separate records."], evidence: { invoices, payments: fees, supplierBills, supplierMissing, settlements: S.banktransactions.rows.length + S.journals.rows.length } });
      }
    }
    out.push({ id: "E06", title: "Expense classification and allocation granularity", provider: "zoho", status: S.expenses.rows.length ? "evidence_supported" : "insufficient_evidence",
      reasons: ["Granularity comes from location (branch), customer link and reporting tags; product/order-level allocation is not native."],
      evidence: { expenses: S.expenses.rows.map((r: Row) => ({ account: text(r.payload.account_name), amount: text(r.payload.total), granularity: [text(r.payload.location_id) && "location", text(r.payload.customer_id) && "customer", arr(r.payload.reporting_tags).length && "reporting tag"].filter(Boolean).join(", ") || "business only" })) } });
    out.push({ id: "E07", title: "Job-work relationships", provider: "zoho", status: "insufficient_evidence",
      reasons: ["Zoho Books has no job-work order, material issue or receipt objects; a 'job work' expense account is not attributed to any garment or karigar."], evidence: { jobWorkExpenses: S.expenses.rows.filter((r: Row) => /job work/i.test(text(r.payload.account_name))).length } });
    out.push(referenceScan("zoho", [
      ...S.invoices.rows.map((r: Row) => ({ id: r.external_id, text: `${text(r.payload.reference_number)} ${text(r.payload.notes)}` })),
      ...S.salesorders.rows.map((r: Row) => ({ id: r.external_id, text: text(r.payload.reference_number) })),
      ...S.customerpayments.rows.map((r: Row) => ({ id: r.external_id, text: text(r.payload.reference_number) })),
      ...S.expenses.rows.map((r: Row) => ({ id: r.external_id, text: text(r.payload.description) })),
      ...S.journals.rows.map((r: Row) => ({ id: r.external_id, text: `${text(r.payload.reference_number)} ${text(r.payload.notes)}` })),
    ]));
    {
      const hist = await history(tx, conn, "invoices");
      out.push({ id: "E09", title: "Edits, cancellations, stable identities", provider: "zoho", status: S.invoices.complete && S.invoices.rows.length ? "evidence_supported" : "insufficient_evidence",
        reasons: ["last_modified_time (source event time) is kept separately from first_observed_at (retrieval time).", "Voided invoices remain with status 'void'; deleted records disappear and are not observable through list APIs."],
        evidence: { editedSinceFirstSeen: [...new Set(hist.filter((h: any) => h.version_no > 1).map((h: any) => h.external_id))], voided: S.invoices.rows.filter((r: Row) => r.source_state === "cancelled").map((r: Row) => r.external_id),
          sourceVsRetrieval: S.invoices.rows.slice(0, 3).map((r: Row) => ({ id: r.external_id, lastModified: text(r.payload.last_modified_time), firstObserved: r.first_seen_at })) } });
    }
    out.push({ id: "E10", title: "Reconcile with native financial reports", provider: "zoho", status: "insufficient_evidence",
      reasons: ["No Zoho Books reports API (P&L, balance sheet, trial balance, aging) could be confirmed; merchant-exported report files (CSV/XLSX upload) are the supported route."], evidence: {} });
    return out;
  }, "research_app", "repeatable read");
}

function referenceScan(provider: "tally" | "zoho", rows: Array<{ id: string; text: string }>): ExperimentResult {
  const patterns: Record<string, RegExp> = { shopify: /SHOPIFY\s*#?\d+/i, razorpay_payment: /\bpay_[A-Za-z0-9]{8,}/, razorpay_settlement: /\bsetl_[A-Za-z0-9]+/, delhivery: /delhivery/i, shiprocket: /shiprocket|\bSR-\d+/i, awb: /\bAWB\s*[A-Z0-9-]{6,}/i, marketplace_other: /AMAZON-|FLIPKART-/i };
  const hits = Object.fromEntries(Object.entries(patterns).map(([k, re]) => [k, rows.filter((r) => re.test(r.text)).map((r) => r.id)]));
  return { id: "E08", title: "Shopify, Razorpay and logistics references", provider, status: rows.length ? "evidence_supported" : "insufficient_evidence",
    reasons: ["Found by text patterns in free-text reference/narration fields: candidates for later matching, not links.", "Coverage depends on merchant data-entry habits."],
    evidence: { scanned: rows.length, counts: Object.fromEntries(Object.entries(hits).map(([k, v]) => [k, v.length])), records: hits } };
}

import { AuthError } from "./auth";
import { salesDatabase } from "./sales-database";
import { validAccountCollection } from "@/lib/threadflo/sales-customer-account";
import type { CustomerAccountEntry } from "@/lib/threadflo/sales-customer-account";
import type { OperationalActor } from "./operational/authz";

const day = (v: unknown) =>
  v instanceof Date ? v.toISOString().slice(0, 10) : String(v);
/** Called only after party_account_read has authorised this precise customer.
 * Bounded batch reads, never a per-card metadata request or a master
 * lookup that could rewrite the immutable invoice quantity/type. */
export async function linkedCustomerAccountEntries(
  actor: OperationalActor,
  entity: string,
  customer: string,
  entries: CustomerAccountEntry[],
  focusInvoice = "",
  corrections: CustomerAccountEntry[] = [],
) {
  const db = salesDatabase(),
    ids = [
      ...new Set(
        [...entries, ...corrections]
          .filter((e) => e.kind !== "legacy_invoice")
          .map((e) => e.invoice_id)
          .concat(focusInvoice ? [focusInvoice] : []),
      ),
    ];
  if (!ids.length)
    return {
      entries,
      linkedSourcesAvailable: true,
      collectionDocumentsAvailable: true,
    };
  const visits = await db
    .from("sales_visits")
    .select("id,document,total")
    .eq("business_id", actor.businessId)
    .eq("company_entity_id", entity)
    .eq("customer_id", customer)
    .eq("status", "confirmed")
    .in("id", ids)
    .limit(61);
  if (visits.error)
    throw new AuthError(
      "Original customer invoice sources unavailable. No balance is inferred.",
      503,
    );
  const authorised = new Map((visits.data || []).map((v) => [v.id, v])),
    receiptIDs = entries
      .filter((e) => e.kind === "receipt")
      .map((e) => e.source_id);
  const adjustmentIds = corrections.map((row) => row.source_id);
  const adjustmentRows = adjustmentIds.length
    ? await db
        .from("sales_amount_adjustments")
        .select("id,visit_id,reference,amount,snapshot")
        .eq("business_id", actor.businessId)
        .eq("company_entity_id", entity)
        .eq("customer_id", customer)
        .in("visit_id", [...authorised.keys()])
        .in("id", adjustmentIds)
        .limit(30)
    : { data: [], error: null };
  if (adjustmentRows.error)
    throw new AuthError(
      "Original customer correction sources unavailable.",
      503,
    );
  const amountCorrections = corrections.map((entry) => {
    const saved = adjustmentRows.data?.find(
        (row) =>
          row.id === entry.source_id && row.visit_id === entry.invoice_id,
      ),
      visit = authorised.get(entry.invoice_id);
    if (
      !saved ||
      !visit ||
      saved.reference !== entry.reference ||
      Number(saved.amount) !== entry.amount
    )
      throw new AuthError(
        "The saved customer correction source could not be verified.",
        503,
      );
    const original = visit.document?.document?.lines,
      changed = saved.snapshot?.lines;
    if (!Array.isArray(changed) || !changed.length || !Array.isArray(original))
      return entry;
    const source = changed.map((line) => {
      const issued = original.find((item) => item.id === line?.lineId);
      return issued &&
        typeof line.quantity === "number" &&
        Number.isFinite(line.quantity) &&
        line.quantity > 0 &&
        line.quantity <= Number(issued.qty) &&
        typeof issued.unit === "string"
        ? {
            lineId: line.lineId,
            quantity: line.quantity,
            unit: issued.unit,
            name: typeof issued.name === "string" ? issued.name : null,
          }
        : null;
    });
    // Sparse historical snapshots remain truthful; no kept quantity is guessed.
    if (
      source.some((line) => line === null) ||
      new Set(source.map((line) => line!.lineId)).size !== source.length
    )
      return entry;
    return { ...entry, correctionSource: { lines: source } };
  });
  const receipts = receiptIDs.length
    ? await db
        .from("sales_receipts")
        .select("id,visit_id,event_id,amount,mode,status")
        .in("id", receiptIDs)
        .in("visit_id", [...authorised.keys()])
        .limit(30)
    : { data: [], error: null };
  if (receipts.error)
    throw new AuthError("Original customer payment sources unavailable.", 503);
  const events = [
    ...new Set((receipts.data || []).map((r) => r.event_id).filter(Boolean)),
  ];
  const collections = events.length
    ? await db
        .from("sales_collection_documents")
        .select(
          "visit_id,event_id,reference,accounting_date,amount,due_before,due_after,actual_received_total,snapshot,created_at",
        )
        .eq("business_id", actor.businessId)
        .eq("company_entity_id", entity)
        .in("visit_id", [...authorised.keys()])
        .in("event_id", events)
        .limit(30)
    : { data: [], error: null };
  const missingCollections =
    collections.error && /42P01|PGRST205/.test(collections.error.code || "");
  if (collections.error && !missingCollections)
    throw new AuthError(
      "Original customer receipt documents unavailable.",
      503,
    );
  const documents = new Map(
    (collections.data || []).map((c) => {
      const document = {
        ...c,
        accounting_date: day(c.accounting_date),
        created_at:
          c.created_at instanceof Date
            ? c.created_at.toISOString()
            : String(c.created_at),
        amount: Number(c.amount),
        due_before: Number(c.due_before),
        due_after: Number(c.due_after),
        actual_received_total: Number(c.actual_received_total),
      };
      if (!validAccountCollection(document))
        throw new AuthError(
          "The saved customer receipt is incomplete. No receipt reference is inferred.",
          503,
        );
      return [`${c.visit_id}:${c.event_id}`, document] as const;
    }),
  );
  return {
    amountCorrections,
    focusInvoice:
      focusInvoice &&
      authorised.has(focusInvoice) &&
      typeof authorised.get(focusInvoice)?.document?.document?.h
        ?.issued_invoice_number === "string"
        ? {
            id: focusInvoice,
            reference:
              authorised.get(focusInvoice)!.document.document.h
                .issued_invoice_number,
          }
        : null,
    linkedSourcesAvailable: true,
    collectionDocumentsAvailable: !missingCollections,
    entries: entries.map((entry) => {
      const visit = authorised.get(entry.invoice_id);
      if (!visit) {
        if (entry.kind !== "legacy_invoice")
          throw new AuthError(
            "Customer invoice source changed; reload the account.",
            503,
          );
        return entry;
      }
      const h = visit.document?.document?.h,
        lines = visit.document?.document?.lines;
      if ((h?.issued_invoice_number || "Sales invoice") !== entry.reference)
        throw new AuthError(
          "The issued customer invoice reference could not be verified.",
          503,
        );
      if (
        entry.kind === "invoice" &&
        Array.isArray(lines) &&
        lines.every(
          (l) =>
            Number.isFinite(Number(l.qty)) &&
            Number(l.qty) >= 0 &&
            typeof l.unit === "string",
        )
      )
        return {
          ...entry,
          invoiceSource: {
            quantity: lines.reduce((n, l) => n + Number(l.qty), 0),
            units: [...new Set(lines.map((l) => l.unit))],
            saleType:
              h.sale_type === "Wholesale"
                ? ("Wholesale" as const)
                : h.sale_type === "Retail"
                  ? ("Retail" as const)
                  : null,
          },
        };
      const receipt = receipts.data?.find(
        (r) => r.id === entry.source_id && r.visit_id === entry.invoice_id,
      );
      if (!receipt) return entry;
      if (
        Number(receipt.amount) !== entry.amount ||
        receipt.mode !== entry.mode
      )
        throw new AuthError(
          "The customer payment changed; reload the linked account.",
          503,
        );
      const document =
        receipt.status === "staff_recorded"
          ? documents.get(`${entry.invoice_id}:${receipt.event_id}`)
          : undefined;
      if (
        document &&
        document.snapshot.invoice !== null &&
        document.snapshot.invoice !== entry.reference
      )
        throw new AuthError(
          "The saved receipt belongs to another invoice.",
          503,
        );
      return {
        ...entry,
        ...(receipt.event_id ? { event_id: receipt.event_id } : {}),
        ...(document ? { collectionDocument: document } : {}),
      };
    }),
  };
}

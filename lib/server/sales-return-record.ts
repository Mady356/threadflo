import { AuthError } from "./auth";
import type { OperationalActor } from "./operational/authz";
import { requireVisit, UUID } from "./sales-workspace";
import { salesReturnDocuments } from "./sales-return-documents";
import { salesDatabase } from "./sales-database";
import { validCorrectionRefundState } from "../threadflo/sales-correction-display";
import {
  refundMethods,
  type RefundPayable,
  type RefundPayment,
  type RefundMethod,
} from "../threadflo/sales-refunds";
import type { SalesVisit } from "../threadflo/sales-visit";
import {
  validSalesReturnDocument,
  type SalesReturnRecord,
} from "../threadflo/sales-return-documents";

const money = (value: number) =>
  "₹" + value.toLocaleString("en-IN", { maximumFractionDigits: 2 });

// A visit can have several returns and several pages of refund payments.
// Only display payment methods once the original payable and its receipts agree.
async function refundDetails(
  actor: OperationalActor,
  entity: string,
  visit: string,
  event: string,
) {
  let payable: RefundPayable | undefined;
  const linked = new Map<string, RefundPayment>();
  for (let offset = 0; ; offset += 30) {
    const result = await salesDatabase().rpc("sales_refund_state", {
      p_business: actor.businessId,
      p_group: actor.businessGroupId,
      p_entity: entity,
      p_actor: actor.userId,
      p_visit: visit,
      p_offset: offset,
    });
    const raw = result.data;
    if (
      result.error ||
      !Array.isArray(raw?.payables) ||
      !Array.isArray(raw?.payments)
    )
      break;
    const page = {
      payables: raw.payables.slice(0, 30),
      payments: raw.payments.slice(0, 30),
      next: null,
    };
    if (!validCorrectionRefundState(page, visit)) break;
    payable ||= page.payables.find((p: RefundPayable) => p.id === event);
    for (const payment of page.payments as RefundPayment[]) {
      if (payment.payable === event) linked.set(payment.id, payment);
    }
    const verified = [...linked.values()].reduce(
      (sum, payment) => sum + Math.round(payment.amount * 100),
      0,
    );
    if (payable && verified === Math.round(payable.paid * 100))
      return { payable, payments: [...linked.values()] };
    if (raw.payables.length <= 30 && raw.payments.length <= 30) break;
  }
  return null;
}

export async function readSalesReturnRecord(
  actor: OperationalActor,
  id: string,
  event: string,
  refundOperation: string | null = null,
) {
  if (refundOperation !== null && !UUID.test(refundOperation))
    throw new AuthError("Invalid refund receipt.", 400);
  if (!UUID.test(event)) throw new AuthError("Invalid return identity.", 400);
  const visit = await requireVisit(actor, id);
  if (!visit.sale_id || visit.status !== "confirmed")
    throw new AuthError("Issued invoice unavailable.", 404);
  const history = await salesReturnDocuments(actor, visit, 0, event);
  if (!history.available)
    throw new AuthError("Original return history is unavailable.", 503);
  const document = history.documents[0];
  if (!document) throw new AuthError("Return not found on this invoice.", 404);
  if (!validSalesReturnDocument(document, id))
    throw new AuthError("Could not verify the saved return.", 503);
  const { snapshot } = document;
  const original = (visit.document as SalesVisit).document;
  if (refundOperation !== null) {
    const db = salesDatabase();
    const [documentRead, operationRead] = await Promise.all([
      db
        .from("sales_refund_documents")
        .select("reference,amount,snapshot")
        .eq("business_id", actor.businessId)
        .eq("company_entity_id", visit.company_entity_id)
        .eq("visit_id", id)
        .eq("payable_id", event)
        .eq("operation_id", refundOperation)
        .maybeSingle(),
      db
        .from("sales_refund_payment_operations")
        .select("result_snapshot")
        .eq("business_id", actor.businessId)
        .eq("payable_id", event)
        .eq("id", refundOperation)
        .maybeSingle(),
    ]);
    if (documentRead.error || operationRead.error)
      throw new AuthError("Original refund receipt unavailable.", 503);
    if (!documentRead.data)
      throw new AuthError("Refund receipt not found on this return.", 404);
    const saved = documentRead.data,
      result = operationRead.data?.result_snapshot;
    const methods = saved.snapshot?.methods as
      | {
          receiptId: string;
          method: RefundMethod;
          amount: number;
          reference: string;
        }[]
      | undefined;
    const verified =
      typeof saved.reference === "string" &&
      saved.reference &&
      saved.snapshot?.verification === "staff_recorded" &&
      Array.isArray(methods) &&
      methods.length > 0 &&
      Array.isArray(result?.receiptIds) &&
      result.receiptIds.length === methods.length &&
      new Set(methods.map((m) => m.receiptId)).size === methods.length &&
      methods.every(
        (m) =>
          UUID.test(m.receiptId) &&
          result.receiptIds.includes(m.receiptId) &&
          refundMethods.includes(m.method) &&
          Number.isFinite(m.amount) &&
          m.amount > 0,
      ) &&
      methods.reduce((sum, m) => sum + Math.round(m.amount * 100), 0) ===
        Math.round(Number(saved.amount) * 100) &&
      result.payable?.id === event &&
      result.payable.visit_id === id &&
      Number.isFinite(result.payable.remaining) &&
      result.payable.remaining >= 0;
    if (!verified || !methods)
      throw new AuthError("Could not verify the original refund receipt.", 503);
    const rows: SalesReturnRecord["rows"] = [
      ["Customer", snapshot.customer || "Walk-in"],
      ["Original return", document.reference],
      ["Original invoice", snapshot.invoice || "Number unavailable"],
      ...methods.map((m): [string, string] => [
        "Refund paid · " + m.method,
        money(m.amount),
      ]),
      ["Remaining refund due", money(result.payable.remaining)],
    ];
    return {
      sale: visit.sale_id as string,
      record: {
        reference: saved.reference,
        context: [document.reference, snapshot.invoice]
          .filter(Boolean)
          .join(" · "),
        issuer: String(original.h.seller_name || "Business name unavailable"),
        rows,
        notes: [
          ...methods
            .filter((m) => m.reference)
            .map((m) => "Reference " + m.reference),
          "Linked payout. Original return and stock records remain unchanged.",
        ],
      } satisfies SalesReturnRecord,
    };
  }
  const rows: SalesReturnRecord["rows"] = [
    ["Original invoice", snapshot.invoice || "Number unavailable"],
    ["Customer", snapshot.customer || "Walk-in"],
  ];
  for (const line of snapshot.lines) {
    const sold = original.lines?.find((l) => l.id === line.lineId);
    const title =
      [sold?.stockBarcode || line.code, line.name]
        .filter(Boolean)
        .join(" · ") || "Returned item";
    rows.push([
      line.quantity === 1 ? title : title + " × " + line.quantity,
      money(line.amount),
    ]);
    const condition =
      line.disposition === "Back to sale"
        ? "Saleable"
        : ["Worn", "Damaged", "Repair"].includes(line.condition)
          ? "Not saleable"
          : "QC hold";
    rows.push(["Condition", condition]);
  }
  rows.push(["Received at", snapshot.location || "Location unavailable"]);
  const notes: string[] = [];
  const held = snapshot.lines.filter(
    (line) => line.disposition === "Hold for check",
  );
  if (held.length) {
    notes.push(
      held.length === 1 && held[0].quantity === 1
        ? "QC hold: this piece is not available for sale."
        : "QC hold: held pieces are not available for sale.",
    );
  }
  if (document.outcome === "Refund") {
    const refund = await refundDetails(
      actor,
      visit.company_entity_id,
      id,
      event,
    );
    if (refund) {
      if (refund.payable.amount !== document.amount)
        rows.push(["Return value", money(document.amount)]);
      for (const payment of refund.payments) {
        rows.push(["Refund paid · " + payment.method, money(payment.amount)]);
        const ref = [payment.reference, payment.documentReference]
          .filter(Boolean)
          .join(" · ");
        if (ref) notes.push("Reference " + ref);
      }
      if (refund.payable.remaining > 0) {
        rows.push(["Refund due", money(refund.payable.remaining)]);
        if (!notes.length) notes.push("Refund payout can be recorded later.");
      }
    } else if (document.amount === 0) {
      rows.push(["Return value", money(0)]);
    } else {
      rows.push(["Return value", money(document.amount)]);
      notes.push(
        "Refund history unavailable. Reopen this record to check for updates.",
      );
    }
  } else if (document.outcome === "Store credit") {
    const credit = await salesDatabase().from("sales_store_credit_documents")
      .select("reference,amount,snapshot")
      .eq("business_id", actor.businessId).eq("business_group_id", actor.businessGroupId)
      .eq("company_entity_id", visit.company_entity_id).eq("customer_id", visit.customer_id)
      .eq("visit_id", id).eq("event_id", event).eq("source_kind", "return").maybeSingle();
    const issued = credit.data;
    const verified = !credit.error && issued?.snapshot?.returnReference === document.reference &&
      typeof issued.reference === "string" && issued.reference.trim() &&
      Number.isFinite(Number(issued.amount)) && Number(issued.amount) > 0 &&
      Number(issued.amount) <= Number(document.amount) &&
      Array.isArray(issued.snapshot.grants) && issued.snapshot.grants.length > 0 &&
      issued.snapshot.grants.every((grant: {id?: string; kind?: string}) =>
        grant?.kind === "return" && snapshot.lines.some(line => line.resolutionId === grant.id));
    if (verified) {
      if (Number(issued.amount) !== Number(document.amount)) rows.push(["Return value", money(document.amount)]);
      rows.push(["Credit issued · " + issued.reference, money(Number(issued.amount))]);
      notes.push("Store credit belongs to this customer. No cash refund.");
    } else {
      rows.push(["Return value", money(document.amount)]);
      notes.push("The original store credit details are unavailable. Check the linked customer account.");
    }
  } else rows.push([document.outcome, money(document.amount)]);
  const record: SalesReturnRecord = {
    reference: document.reference,
    issuer: String(original.h.seller_name || "Business name unavailable"),
    rows,
    notes,
  };
  return { record, sale: visit.sale_id as string };
}

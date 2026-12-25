import {
  validSalesReturnDocument,
  type SalesReturnDocument,
} from "./sales-return-documents";
import type { RefundState } from "./sales-refunds";
const money = (value: number) =>
  "₹" + value.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const pieces = new Set(["pc", "pcs", "piece", "pieces", "nos", "no", "nos."]);
export function validReturnSourcePage(
  value: unknown,
  visit: string,
  offset: number,
): value is {
  available: true;
  documents: SalesReturnDocument[];
  next: number | null;
} {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const body = value as Record<string, unknown>;
  return (
    body.available === true &&
    Array.isArray(body.documents) &&
    body.documents.length <= 30 &&
    body.documents.every((row) => validSalesReturnDocument(row, visit)) &&
    new Set(body.documents.map((row) => row.event_id)).size ===
      body.documents.length &&
    (body.next === null ||
      (Number.isSafeInteger(body.next) && Number(body.next) > offset))
  );
}
export function returnSourcePresentation(
  document: SalesReturnDocument,
  refunds: RefundState | null,
) {
  const lines = document.snapshot.lines;
  const labels = lines.map(
    (line) =>
      `${line.quantity} ${line.unit && !pieces.has(line.unit.toLowerCase()) ? line.unit + " " : ""}${line.name || line.code || "item"} returned`,
  );
  const held = lines.every((line) => line.disposition === "Hold for check");
  const saleable = lines.every((line) => line.disposition === "Back to sale");
  const location =
    document.snapshot.location || "Recorded location unavailable";
  const destination = held
    ? "Kept aside · not for sale"
    : saleable
      ? location
      : "Mixed dispositions";
  const pendingDestination = held
    ? lines.every((line) =>
        ["Worn", "Damaged", "Repair"].includes(line.condition),
      )
      ? "Not fit to sell · kept aside"
      : "Kept aside · not for sale"
    : saleable
      ? "Good to sell · " + location
      : "Mixed dispositions · " + location;
  const payable = refunds?.payables.find(
    (row) => row.id === document.event_id && row.visit_id === document.visit_id,
  );
  const payments =
    refunds?.payments.filter((row) => row.payable === document.event_id) || [];
  let summary =
    destination +
    " · " +
    (document.outcome === "Refund"
      ? "Refund history unavailable"
      : document.outcome + " recorded");
  let paid = false;
  if (document.outcome === "Refund" && payable) {
    if (payable.remaining > 0)
      summary =
        pendingDestination + " · " + money(payable.remaining) + " refund due";
    else if (payable.paid > 0) {
      summary = destination + " · Refund paid " + money(payable.paid);
      paid = true;
    } else summary = destination + " · No refund payment recorded";
  }
  return {
    title: document.reference + " · " + labels.join(" + "),
    summary,
    paid,
    payments: payments.map((row) =>
      [
        row.documentReference,
        row.method === "Bank transfer" ? "Bank" : row.method,
        row.reference,
      ]
        .filter(Boolean)
        .join(" · "),
    ),
    mixed: !held && !saleable,
    lineDetails:
      !held && !saleable
        ? lines.map(
            (line, index) =>
              labels[index] +
              " · " +
              (line.disposition === "Hold for check" ? "Kept aside" : location),
          )
        : [],
  };
}

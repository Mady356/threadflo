import type { CollectionDocument } from "./sales-visit";

const paymentOrder = ["Cash", "UPI", "Card", "Bank transfer"];
const receivedModes = new Set(paymentOrder);

/** Original receipt legs come back in database order. Use the checkout method order for display. */
export function orderedReceiptMethods(receipt: CollectionDocument) {
  return receipt.snapshot.methods.toSorted((a, b) => paymentOrder.indexOf(a.mode) - paymentOrder.indexOf(b.mode));
}
const amount = (value: number) =>
  `₹${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
/** This projection describes the original receipt event, never today's invoice
 * balance or the credit/advance that may have settled another part of it. */
export function receiptDisplay(receipt: CollectionDocument) {
  const methods = receipt.snapshot.methods;
  if (
    !methods.length ||
    methods.some(
      (p) =>
        !receivedModes.has(p.mode) ||
        !Number.isFinite(p.amount) ||
        p.amount <= 0,
    ) ||
    methods.reduce((n, p) => n + Math.round(p.amount * 100), 0) !==
      Math.round(receipt.amount * 100)
  )
    throw Error("The original received-payment methods could not be verified.");
  const split = methods.length > 1,
    initial = receipt.snapshot.origin === "invoice_issue";
  const label = (mode: string) => (mode === "Bank transfer" ? "Bank" : mode);
  return {
    initial,
    split,
    method: split ? "Split methods" : methods[0].mode,
    details: split
      ? methods.map((p) => `${label(p.mode)} ${amount(p.amount)}`).join(" · ")
      : [
          methods[0].reference ||
            (methods[0].mode === "Cash" ? "Cash counted" : "Staff-confirmed"),
          receipt.snapshot.location,
        ]
          .filter(Boolean)
          .join(" · "),
    footer: initial
      ? split
        ? `${methods.length === 2 ? "Two" : methods.length} payment methods recorded in one receipt event on invoice issue.`
        : "Payment received and recorded on invoice issue."
      : "Funds received and recorded against the linked invoice.",
  };
}

/** I37/I41 lead back to the unchanged invoice; the later adjusted-invoice
 * receipt (T45) retains Share. Only a matching, loaded source may establish
 * those contexts. Missing historical metadata never implies a credit sale. */
export function receiptNavigation(
  receipt: CollectionDocument,
  source?: {
    invoice_number?: string;
    total: number;
    adjusted?: number;
    returned: number;
    collections?: CollectionDocument[];
    document: { document: { h: Record<string, unknown> } };
  },
) {
  const display = receiptDisplay(receipt);
  if (display.initial) return { linkedInvoice: true, footer: display.footer };
  const same =
    source &&
    source.invoice_number === receipt.snapshot.invoice &&
    source.collections?.some(
      (c) => c.event_id === receipt.event_id && c.amount === receipt.amount,
    );
  if (same && !source.adjusted && !source.returned) {
    if (
      source.document.document.h.sale_type === "Wholesale" &&
      receipt.actual_received_total === receipt.amount &&
      receipt.due_before === source.total
    )
      return {
        linkedInvoice: true,
        footer: `Original fully-credit invoice ${receipt.snapshot.invoice} remains issued and unchanged.`,
      };
    if (receipt.due_after === 0)
      return {
        linkedInvoice: true,
        footer:
          "Final collection settles the invoice without changing the issued document.",
      };
  }
  return { linkedInvoice: false, footer: display.footer };
}

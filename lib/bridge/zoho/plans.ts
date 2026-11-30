import type { ErpVoucher } from "../erp/connector";
import { CloudReview, type CloudPlan, type CloudKind } from "./types";
export type ZohoMappings = Array<{
  mapping_kind: string;
  local_key: string;
  remote_id: string;
}>;
export function mapped(m: ZohoMappings, kind: string, key: string) {
  const rows = m.filter(
    (x) =>
      x.mapping_kind === kind &&
      x.local_key === key &&
      /^\d+$/.test(x.remote_id),
  );
  if (rows.length !== 1)
    throw new CloudReview(`Review the exact Zoho ${kind} mapping for ${key}`);
  return rows[0].remote_id;
}
/** Preserve the legacy external reference format: codes/barcodes and old links do not change. */
export function documentPlan(
  kind: Extract<
    CloudKind,
    "sale" | "purchase" | "sales_return" | "purchase_return"
  >,
  v: ErpVoucher,
  m: ZohoMappings,
  localId: string,
): CloudPlan {
  const sales = kind === "sale" || kind === "sales_return",
    isReturn = kind.endsWith("return");
  const config =
    kind === "sale"
      ? [
          "invoices",
          "invoice",
          "invoice_id",
          "SALE",
          "sales_invoice",
          "invoice",
        ]
      : kind === "purchase"
        ? ["bills", "bill", "bill_id", "PUR", "purchase_entry", "bill"]
        : kind === "sales_return"
          ? [
              "creditnotes",
              "creditnote",
              "creditnote_id",
              "SR",
              "sales_return",
              "credit_note",
            ]
          : [
              "vendorcredits",
              "vendor_credit",
              "vendor_credit_id",
              "PR",
              "purchase_return",
              "vendor_credit",
            ];
  if (v.charges)
    throw new CloudReview(
      "Invoice charges need an explicit Zoho charge item allocation",
    );
  if (!Number.isFinite(v.total) || v.total <= 0 || !v.lines.length)
    throw new CloudReview("The saved invoice amount is invalid");
  const account = mapped(m, "account", sales ? "sales" : "purchases");
  const lineItems = v.lines.map((l) => {
    if (
      !/^\d+$/.test(l.itemName) ||
      l.quantity <= 0 ||
      !Number.isFinite(l.rate)
    )
      throw new CloudReview(
        "The saved line has no approved Zoho item identity",
      );
    return {
      item_id: l.itemName,
      quantity: l.quantity,
      rate: l.rate,
      unit: l.unit,
      ...(l.hsn ? { hsn_or_sac: l.hsn } : {}),
      tax_id: mapped(
        m,
        "tax",
        `gst_${l.gstPercent}_${v.igst ? "inter" : "intra"}`,
      ),
      account_id: account,
    };
  });
  const reference = `SATVASEEKR-${config[3]}-${localId}`;
  const partyKey = sales ? "customer_id" : "vendor_id";
  const body: Record<string, unknown> = {
    [partyKey]: v.party.name,
    date: v.date,
    reference_number: reference,
    is_inclusive_tax: false,
    line_items: lineItems,
    adjustment: v.roundOff,
    notes: `Threadflo ${v.number}`,
  };
  if (kind === "purchase") body.bill_number = v.number;
  if (kind === "sales_return") body.is_draft = true;
  return {
    key: `${kind}:${localId}`,
    path: `/${config[0]}`,
    listKey: config[0],
    objectKey: config[1],
    idKey: config[2],
    body,
    expected: {
      reference,
      date: v.date,
      total: v.total,
      partyKey,
      partyId: v.party.name,
      lines: lineItems,
    },
    localType: config[4],
    localId,
    remoteType: config[5],
    openStatus: kind === "sale" ? "sent" : "open",
  };
}
export function settlementPlan(
  kind: "receipt" | "supplier_payment",
  input: {
    id: string;
    party: string;
    document: string;
    date: string;
    mode: string;
    amount: number;
  },
  m: ZohoMappings,
): CloudPlan {
  if (!Number.isFinite(input.amount) || input.amount <= 0)
    throw new CloudReview("Payment amount must be positive");
  const sales = kind === "receipt",
    reference = `THREADFLO-${sales ? "RC" : "PAY"}-${input.id}`,
    account = mapped(m, "account", `payment:${input.mode}`);
  const allocations = sales ? "invoices" : "bills",
    partyKey = sales ? "customer_id" : "vendor_id";
  const body = {
    [partyKey]: input.party,
    date: input.date,
    payment_mode: input.mode,
    amount: input.amount,
    reference_number: reference,
    [sales ? "account_id" : "paid_through_account_id"]: account,
    [allocations]: [
      {
        [sales ? "invoice_id" : "bill_id"]: input.document,
        amount_applied: input.amount,
      },
    ],
  };
  return {
    key: `${kind}:${input.id}`,
    path: sales ? "/customerpayments" : "/vendorpayments",
    listKey: sales ? "customerpayments" : "vendorpayments",
    objectKey: sales ? "payment" : "vendorpayment",
    idKey: sales ? "payment_id" : "payment_id",
    body,
    expected: {
      reference,
      date: input.date,
      total: input.amount,
      partyKey,
      partyId: input.party,
      accountId: account,
      allocationKey: allocations,
      allocations: [{ id: input.document, amount: input.amount }],
    },
  };
}
export function refundPlan(
  input: {
    id: string;
    creditId: string;
    returnId: string;
    date: string;
    mode: string;
    amount: number;
  },
  m: ZohoMappings,
): CloudPlan {
  const reference = `THREADFLO-RF-${input.id}-${input.returnId}`,
    account = mapped(m, "account", `payment:${input.mode}`);
  return {
    key: `refund:${input.id}:${input.returnId}`,
    path: `/creditnotes/${input.creditId}/refunds`,
    listKey: "creditnote_refunds",
    objectKey: "creditnote_refund",
    idKey: "creditnote_refund_id",
    body: {
      date: input.date,
      refund_mode: input.mode,
      reference_number: reference,
      amount: input.amount,
      from_account_id: account,
    },
    expected: {
      reference,
      date: input.date,
      total: input.amount,
      accountId: account,
      parentKey: "creditnote_id",
      parentId: input.creditId,
    },
  };
}

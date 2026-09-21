import type {
  AccountingCustomerPayload,
  AccountingItemPayload,
  AccountingPurchasePayload,
  AccountingPurchaseReturnPayload,
  AccountingSalesInvoicePayload,
  AccountingSalesReturnPayload,
  AccountingSupplierPayload,
} from "@/lib/integrations/accounting/types";

/** Map Satvaseekr payloads → Zoho Books JSON bodies. No Product Passport / intelligence fields. */

export function mapCustomerToZohoContact(customer: AccountingCustomerPayload) {
  return {
    contact_name: customer.name,
    contact_type: "customer",
    gst_no: customer.gstin || undefined,
    email: customer.email || undefined,
    phone: customer.phone || undefined,
    billing_address: customer.billingAddress
      ? { address: customer.billingAddress, state: customer.state || undefined }
      : undefined,
    shipping_address: customer.shippingAddress
      ? { address: customer.shippingAddress, state: customer.state || undefined }
      : undefined,
    custom_fields: [
      { label: "Satvaseekr ID", value: customer.id },
    ],
  };
}

export function mapSupplierToZohoVendor(supplier: AccountingSupplierPayload) {
  return {
    contact_name: supplier.name,
    contact_type: "vendor",
    gst_no: supplier.gstin || undefined,
    email: supplier.email || undefined,
    phone: supplier.phone || undefined,
    billing_address: supplier.address
      ? { address: supplier.address, state: supplier.state || undefined }
      : undefined,
    payment_terms_label: supplier.paymentTerms || undefined,
    custom_fields: [
      { label: "Satvaseekr ID", value: supplier.id },
    ],
  };
}

export function mapItemToZohoItem(item: AccountingItemPayload) {
  return {
    name: item.name,
    sku: item.sku || undefined,
    rate: item.saleRate ?? undefined,
    purchase_rate: item.purchaseRate ?? undefined,
    hsn_or_sac: item.hsnSac || undefined,
    unit: item.unit || undefined,
    product_type: "goods",
    item_type: "inventory",
  };
}

export function mapSalesInvoiceToZoho(input: {
  invoice: AccountingSalesInvoicePayload;
  customerRemoteId: string;
  lineItemRemoteIds: Array<{ itemId: string; remoteId: string; taxId?: string | null }>;
  locationRemoteId?: string | null;
}) {
  return {
    customer_id: input.customerRemoteId,
    date: input.invoice.invoiceDate,
    reference_number: `SATVASEEKR-SALE-${input.invoice.id}`,
    notes: input.invoice.notes || undefined,
    location_id: input.locationRemoteId || undefined,
    line_items: input.invoice.lines.map((line) => {
      const mapped = input.lineItemRemoteIds.find((entry) => entry.itemId === line.itemId);
      return {
        item_id: mapped?.remoteId,
        name: line.description || undefined,
        quantity: line.quantity,
        rate: line.rate,
        discount: line.discount || 0,
        tax_id: mapped?.taxId || undefined,
        unit: line.unit || undefined,
      };
    }),
  };
}

export function mapPurchaseToZohoBill(input: {
  purchase: AccountingPurchasePayload;
  vendorRemoteId: string;
  lineItemRemoteIds: Array<{ itemId: string; remoteId: string; taxId?: string | null }>;
}) {
  return {
    vendor_id: input.vendorRemoteId,
    date: input.purchase.billDate,
    bill_number: input.purchase.vendorInvoiceNumber || undefined,
    reference_number: `SATVASEEKR-PUR-${input.purchase.id}`,
    notes: input.purchase.notes || undefined,
    line_items: input.purchase.lines.map((line) => {
      const mapped = input.lineItemRemoteIds.find((entry) => entry.itemId === line.itemId);
      return {
        item_id: mapped?.remoteId,
        name: line.description || undefined,
        quantity: line.quantity,
        rate: line.rate,
        tax_id: mapped?.taxId || undefined,
        unit: line.unit || undefined,
      };
    }),
  };
}

export function mapSalesReturnToZohoCreditNote(input: {
  ret: AccountingSalesReturnPayload;
  customerRemoteId: string;
  invoiceRemoteId?: string | null;
  lineItemRemoteIds: Array<{ itemId: string; remoteId: string; taxId?: string | null }>;
}) {
  return {
    customer_id: input.customerRemoteId,
    date: input.ret.returnDate,
    reference_number: `SATVASEEKR-SR-${input.ret.id}`,
    invoice_id: input.invoiceRemoteId || undefined,
    notes: input.ret.notes || undefined,
    line_items: input.ret.lines.map((line) => {
      const mapped = input.lineItemRemoteIds.find((entry) => entry.itemId === line.itemId);
      return {
        item_id: mapped?.remoteId,
        name: line.description || undefined,
        quantity: line.quantity,
        rate: line.rate,
        tax_id: mapped?.taxId || undefined,
      };
    }),
  };
}

export function mapPurchaseReturnToZoho(input: {
  ret: AccountingPurchaseReturnPayload;
  vendorRemoteId: string;
  billRemoteId?: string | null;
  lineItemRemoteIds: Array<{ itemId: string; remoteId: string; taxId?: string | null }>;
}) {
  return {
    vendor_id: input.vendorRemoteId,
    date: input.ret.returnDate,
    reference_number: `SATVASEEKR-PR-${input.ret.id}`,
    bill_id: input.billRemoteId || undefined,
    reason: input.ret.reason || undefined,
    line_items: input.ret.lines.map((line) => {
      const mapped = input.lineItemRemoteIds.find((entry) => entry.itemId === line.itemId);
      return {
        item_id: mapped?.remoteId,
        name: line.description || undefined,
        quantity: line.quantity,
        rate: line.rate,
        tax_id: mapped?.taxId || undefined,
      };
    }),
  };
}

export function normalizeMatchKey(value: string | null | undefined) {
  return String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
}

export function scoreContactMatch(
  local: { name: string; phone?: string | null; email?: string | null; gstin?: string | null },
  remote: { contact_name?: string; phone?: string; email?: string; gst_no?: string },
): { score: number; reasons: string[] } {
  const reasons: string[] = [];
  let score = 0;
  if (local.gstin && remote.gst_no && normalizeMatchKey(local.gstin) === normalizeMatchKey(remote.gst_no)) {
    score += 100;
    reasons.push("gstin");
  }
  if (local.phone && remote.phone && normalizeMatchKey(local.phone) === normalizeMatchKey(remote.phone)) {
    score += 40;
    reasons.push("phone");
  }
  if (local.email && remote.email && normalizeMatchKey(local.email) === normalizeMatchKey(remote.email)) {
    score += 40;
    reasons.push("email");
  }
  if (normalizeMatchKey(local.name) && normalizeMatchKey(local.name) === normalizeMatchKey(remote.contact_name)) {
    score += 25;
    reasons.push("name");
  }
  return { score, reasons };
}

export function scoreItemMatch(
  local: { name: string; sku?: string | null },
  remote: { name?: string; sku?: string },
): { score: number; reasons: string[] } {
  const reasons: string[] = [];
  let score = 0;
  if (local.sku && remote.sku && normalizeMatchKey(local.sku) === normalizeMatchKey(remote.sku)) {
    score += 100;
    reasons.push("sku");
  }
  if (normalizeMatchKey(local.name) === normalizeMatchKey(remote.name)) {
    score += 30;
    reasons.push("name");
  }
  return { score, reasons };
}

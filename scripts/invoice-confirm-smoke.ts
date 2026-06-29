import { validateInvoiceConfirmPayload } from "../lib/server/invoice-confirm";

const valid = validateInvoiceConfirmPayload({
  supplierName: "M. B. SAREES",
  invoiceDate: "2026-06-03",
  lines: [{
    description: "S S125/97",
    supplierItemCode: "S S125/97",
    quantity: 1,
    unit: "pcs",
    mode: "create_new",
    newName: "S S125/97",
    category: "saree",
    locationId: "loc-1",
    allocations: [{ create_new: true, name: "S S125/97", category: "saree", location_id: "loc-1", quantity: 1, unit: "pcs" }],
  }],
});

const missingSupplier = validateInvoiceConfirmPayload({ invoiceDate: "2026-06-03", lines: [] });

console.log(JSON.stringify({ valid, missingSupplier }, null, 2));
process.exit(valid.ok && !missingSupplier.ok ? 0 : 1);

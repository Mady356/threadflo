import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { OperationalActor } from "@/lib/server/operational/authz";
import { emptyLedger, type BusinessLedger } from "@/lib/intelligence/ask";

function ids(actor: OperationalActor) {
  return Array.from(new Set([actor.businessGroupId, actor.businessId].filter(Boolean)));
}

export async function loadBusinessLedger(actor: OperationalActor): Promise<BusinessLedger> {
  const ledger = emptyLedger(actor.businessId);
  const admin = createSupabaseAdminClient();
  const groups = ids(actor);
  const { data: products, error: productError } = await admin.from("products").select("id,title,business_product_code,current_location_id").in("business_group_id", groups).limit(200);
  if (productError || !products) return ledger;
  const productIds = products.map((row) => String(row.id));
  ledger.products = products.map((row) => ({ id: String(row.id), title: String(row.title || "Product"), code: row.business_product_code ? String(row.business_product_code) : null, quantity: 0, location: row.current_location_id ? String(row.current_location_id) : null }));
  ledger.loaded.stock = true;

  const { data: units } = productIds.length
    ? await admin.from("inventory_units").select("product_id,status,quantity").in("product_id", productIds).limit(500)
    : { data: [] };
  if (units) {
    const counts = new Map<string, number>();
    for (const unit of units) {
      if (["sold", "written_off", "archived"].includes(String(unit.status))) continue;
      const id = String(unit.product_id || "");
      counts.set(id, (counts.get(id) || 0) + Number(unit.quantity || 0));
    }
    ledger.products = ledger.products.map((product) => ({ ...product, quantity: counts.get(product.id) || 0 }));
  }

  const { data: purchases, error: purchaseError } = await admin.from("purchase_entries").select("id,invoice_number,invoice_date").in("business_group_id", groups).limit(100);
  if (!purchaseError && purchases) {
    ledger.loaded.purchases = true;
    const purchaseIds = purchases.map((row) => String(row.id));
    const { data: lines } = purchaseIds.length ? await admin.from("purchase_line_items").select("id,purchase_entry_id,product_id,quantity,rate").in("purchase_entry_id", purchaseIds).limit(300) : { data: [] };
    const byPurchase = new Map(purchases.map((row) => [String(row.id), row]));
    ledger.purchases = (lines || []).map((line) => {
      const purchase = byPurchase.get(String(line.purchase_entry_id));
      return { id: String(line.id), productId: String(line.product_id || ""), invoiceNumber: purchase?.invoice_number ? String(purchase.invoice_number) : null, quantity: Number(line.quantity || 0), rate: Number(line.rate || 0), date: purchase?.invoice_date ? String(purchase.invoice_date) : null };
    });
  }

  const { data: sales, error: saleError } = await admin.from("sale_entries").select("id").in("business_group_id", groups).limit(100);
  if (!saleError && sales) {
    ledger.loaded.sales = true;
    const saleIds = sales.map((row) => String(row.id));
    const { data: lines } = saleIds.length ? await admin.from("sale_line_items").select("id,sale_entry_id,product_id,quantity,line_total").in("sale_entry_id", saleIds).limit(300) : { data: [] };
    ledger.sales = (lines || []).map((line) => ({ id: String(line.id), productId: String(line.product_id || ""), quantity: Number(line.quantity || 0), amount: Number(line.line_total || 0), date: null }));
  }

  if (productIds.length) {
    const { data: jobs, error: jobError } = await admin.from("production_jobs").select("id,product_id,status,assigned_to").in("product_id", productIds).limit(100);
    if (!jobError && jobs) {
      ledger.loaded.jobs = true;
      ledger.jobs = jobs.filter((job) => !["completed", "returned"].includes(String(job.status))).map((job) => ({ id: String(job.id), productId: String(job.product_id || ""), status: String(job.status || "open"), quantityWithKarigar: 0, partyName: job.assigned_to ? String(job.assigned_to) : null }));
    }
    const { data: slips } = await admin.from("job_issue_slips").select("id,product_id,quantity").in("product_id", productIds).limit(100);
    if (slips && ledger.loaded.jobs) {
      for (const slip of slips) {
        const job = ledger.jobs.find((row) => row.productId === String(slip.product_id));
        if (job) job.quantityWithKarigar += Number(slip.quantity || 0);
      }
    }
    const { data: movements, error: movementError } = await admin.from("inventory_movements").select("id,product_id,movement_type,quantity").in("product_id", productIds).limit(200);
    if (!movementError && movements) {
      ledger.loaded.movements = true;
      ledger.movements = movements.map((row) => ({ id: String(row.id), productId: String(row.product_id || ""), type: String(row.movement_type || "movement"), quantity: Number(row.quantity || 0) }));
    }
  }
  return ledger;
}

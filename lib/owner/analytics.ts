import type * as T from "@/lib/os-types";
import { daysBetween, formatOwnerInr, formatOwnerPct } from "@/lib/owner/format";
import type {
  AgeingProductRow,
  BusinessTodayMetrics,
  CustomerOwnerSummary,
  InventoryAgeingBucket,
  InventoryAgeingSummary,
  InventorySummary,
  NamedShare,
  ProductionOwnerSummary,
  SalesOwnerSummary,
  SupplierOwnerSummary,
} from "@/lib/owner/types";

export type OwnerAnalyticsInput = {
  businessId: string;
  products: T.Product[];
  inventoryUnits: T.InventoryUnit[];
  movements: T.InventoryMovement[];
  itemMasters: T.ItemMaster[];
  parties: T.ExternalParty[];
  saleEntries: T.SaleEntry[];
  saleLines: T.SaleLineItem[];
  purchases: T.PurchaseEntry[];
  purchaseLines: T.PurchaseLineItem[];
  purchaseLineAllocations?: T.PurchaseLineItemAllocation[];
  jobs: T.ProductionJob[];
  jobIssueSlips: T.JobIssueSlip[];
  customerPassports: T.CustomerPassport[];
  media?: T.ProductMedia[];
  asOf?: Date;
};

const STOCK_STATUSES = new Set(["in_stock", "reserved"]);
/** Owned inventory for Owner totals: on-hand + reserved + with external workers. */
const OWNED_STATUSES = new Set(["in_stock", "reserved", "in_production"]);

export function isPurchaseSupplier(party: T.ExternalParty) {
  const roles = party.metadata?.roles;
  return party.party_type === "supplier" || (Array.isArray(roles) && roles.includes("supplier"));
}

export function isOpenOwnerJob(job: T.ProductionJob) {
  return !job.completed_at && !["completed", "cancelled", "returned", "closed"].includes(String(job.status).toLowerCase());
}

export function ownerJobDueDate(input: OwnerAnalyticsInput, job: T.ProductionJob) {
  return job.due_date || input.jobIssueSlips.filter(s => s.job_id === job.id).sort((a, b) => b.issue_date.localeCompare(a.issue_date))[0]?.expected_return_date || null;
}

export function getCustomerSales(input: OwnerAnalyticsInput, id: string) {
  const passport = input.customerPassports.find(c => c.id === id || c.customer_id === id);
  const ids = new Set([id, passport?.id, passport?.customer_id].filter(Boolean));
  return input.saleEntries.filter(s => s.status === "confirmed" && (ids.has(s.customer_id || undefined) || ids.has(s.customer_passport_id || undefined)));
}

export function getProductSupplier(input: OwnerAnalyticsInput, product: T.Product) {
  const master = input.itemMasters.find(m => m.id === product.item_master_id);
  const allocatedLines = new Set(input.purchaseLineAllocations?.filter(a => a.product_passport_id === product.id).map(a => a.purchase_line_item_id));
  const purchaseIds = new Set(input.purchaseLines.filter(l => l.product_id === product.id || l.mapped_product_passport_id === product.id || allocatedLines.has(l.id)).map(l => l.purchase_entry_id));
  const source = input.purchases.filter(p => p.status === "confirmed" && purchaseIds.has(p.id)).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  const supplierId = source?.supplier_id || product.supplier_id || master?.supplier_id;
  return input.parties.find(p => p.id === supplierId && isPurchaseSupplier(p)) || null;
}

export function productImage(input: OwnerAnalyticsInput, id: string) {
  return input.media?.find(m => m.product_id === id && m.media_type === "image" && m.typed_media_type !== "invoice_photo")?.media_url;
}

function shareRows(
  rows: Array<{ id: string; name: string; value: number; count?: number }>,
): NamedShare[] {
  const total = rows.reduce((sum, row) => sum + row.value, 0) || 1;
  return rows
    .filter((row) => row.value > 0)
    .sort((a, b) => b.value - a.value)
    .map((row) => ({
      id: row.id,
      name: row.name,
      value: row.value,
      count: row.count,
      percentage: Math.round((row.value / total) * 1000) / 10,
    }));
}

function unitValue(unit: T.InventoryUnit) {
  const rate = Number(unit.cost_price ?? unit.selling_price ?? 0) || 0;
  return rate * Math.max(0, Number(unit.quantity) || 0);
}

function lastActivityAt(
  productId: string,
  unit: T.InventoryUnit | undefined,
  movements: T.InventoryMovement[],
  _sales: T.SaleLineItem[],
  _saleEntries: T.SaleEntry[],
): string | null {
  // Owner inventory ageing is stock age (receipt), not last sale of a partial quantity.
  if (unit?.received_date) return unit.received_date;
  const stockEvents = new Set(["inward", "transfer", "job_receive", "adjustment"]);
  const movementDates = movements
    .filter((m) => m.product_id === productId && stockEvents.has(m.movement_type))
    .map((m) => m.created_at);
  const candidates = [unit?.created_at || null, ...movementDates].filter(Boolean) as string[];
  if (!candidates.length) return null;
  return candidates.sort()[0];
}

function colourFamily(raw: string | null | undefined) {
  const text = String(raw || "").toLowerCase();
  if (!text) return "Unspecified";
  if (/(pastel|ivory|cream|mint|peach|lilac|lavender|blush|powder)/.test(text)) return "Pastel / light";
  if (/(maroon|brown|black|navy|dark|wine|charcoal|deep)/.test(text)) return "Dark";
  if (/(blue|green|red|pink|gold|rani|yellow|orange)/.test(text)) return "Mid / bright";
  return "Other";
}

export function getStockValue(input: OwnerAnalyticsInput) {
  return input.inventoryUnits
    .filter((unit) => STOCK_STATUSES.has(unit.status))
    .reduce((sum, unit) => sum + unitValue(unit), 0);
}

export function buildAgeingProductRows(
  input: OwnerAnalyticsInput,
  days: InventoryAgeingBucket,
): AgeingProductRow[] {
  const asOf = input.asOf || new Date();
  const byProduct = new Map<string, T.InventoryUnit[]>();
  for (const unit of input.inventoryUnits) {
    if (!OWNED_STATUSES.has(unit.status)) continue;
    const list = byProduct.get(unit.product_id) || [];
    list.push(unit);
    byProduct.set(unit.product_id, list);
  }

  const rows: AgeingProductRow[] = [];
  for (const [productId, units] of Array.from(byProduct.entries())) {
    const product = input.products.find((p) => p.id === productId);
    if (!product) continue;
    const quantity = units.reduce((sum: number, unit: T.InventoryUnit) => sum + Math.max(0, Number(unit.quantity) || 0), 0);
    if (quantity <= 0) continue;
    const value = units.reduce((sum: number, unit: T.InventoryUnit) => sum + unitValue(unit), 0);
    const primary = units.slice().sort((a, b) => (b.received_date || b.created_at).localeCompare(a.received_date || a.created_at))[0];
    const lastMovementAt = lastActivityAt(productId, primary, input.movements, input.saleLines, input.saleEntries);
    const aged = daysBetween(lastMovementAt || primary?.received_date || product.created_at, asOf);
    if (aged == null || aged < days) continue;

    const master = product.item_master_id
      ? input.itemMasters.find((item) => item.id === product.item_master_id)
      : null;
    const supplier = getProductSupplier(input, product);
    const supplierId = supplier?.id || null;

    rows.push({
      productId,
      itemMasterId: product.item_master_id || null,
      title: product.title || master?.item_name || "Untitled product",
      code: product.business_product_code || product.barcode_value || product.palki_sku || master?.business_item_code || productId,
      category: product.category || master?.category || product.product_type || "Other",
      supplierId,
      supplierName: supplier?.name || "Unlinked purchase source",
      quantity,
      unit: master?.default_unit || "pcs",
      value,
      daysAged: aged,
      locationId: product.current_location_id || primary?.location_id || null,
      colour: master?.colour || product.color_note || null,
      fabric: master?.fabric || null,
      lastMovementAt,
    });
  }

  return rows.sort((a, b) => b.value - a.value || b.daysAged - a.daysAged);
}

export function getInventoryAgeing(
  input: OwnerAnalyticsInput,
  days: InventoryAgeingBucket = 90,
): InventoryAgeingSummary {
  const products = buildAgeingProductRows(input, days);
  const byCategoryMap = new Map<string, { value: number; count: number }>();
  const bySupplierMap = new Map<string, { name: string; value: number; count: number }>();
  const byColourMap = new Map<string, { value: number; count: number }>();

  for (const row of products) {
    const cat = byCategoryMap.get(row.category) || { value: 0, count: 0 };
    cat.value += row.value;
    cat.count += 1;
    byCategoryMap.set(row.category, cat);

    const sid = row.supplierId || row.supplierName;
    const sup = bySupplierMap.get(sid) || { name: row.supplierName, value: 0, count: 0 };
    sup.value += row.value;
    sup.count += 1;
    bySupplierMap.set(sid, sup);

    const colour = colourFamily(row.colour);
    const col = byColourMap.get(colour) || { value: 0, count: 0 };
    col.value += row.value;
    col.count += 1;
    byColourMap.set(colour, col);
  }

  return {
    days,
    totalValue: products.reduce((sum, row) => sum + row.value, 0),
    productCount: products.length,
    pieceCount: products.reduce((sum, row) => sum + row.quantity, 0),
    byCategory: shareRows(
      Array.from(byCategoryMap.entries()).map(([name, stats]) => ({
        id: name,
        name,
        value: stats.value,
        count: stats.count,
      })),
    ),
    bySupplier: shareRows(
      Array.from(bySupplierMap.entries()).map(([id, stats]) => ({
        id,
        name: stats.name,
        value: stats.value,
        count: stats.count,
      })),
    ),
    byColour: shareRows(
      Array.from(byColourMap.entries()).map(([name, stats]) => ({
        id: name,
        name,
        value: stats.value,
        count: stats.count,
      })),
    ),
    products,
    generatedAt: (input.asOf || new Date()).toISOString(),
  };
}

export function getInventoryAgeingByCategory(input: OwnerAnalyticsInput, days: InventoryAgeingBucket = 90) {
  return getInventoryAgeing(input, days).byCategory;
}

export function getInventoryAgeingBySupplier(input: OwnerAnalyticsInput, days: InventoryAgeingBucket = 90) {
  return getInventoryAgeing(input, days).bySupplier;
}

export function getInventorySummary(input: OwnerAnalyticsInput): InventorySummary {
  const asOf = input.asOf || new Date();
  const inStock = input.inventoryUnits.filter((unit) => OWNED_STATUSES.has(unit.status));
  const totalValue = inStock.reduce((sum, unit) => sum + unitValue(unit), 0);
  const productIds = new Set(inStock.map((unit) => unit.product_id));

  let fast = 0;
  let moderate = 0;
  let slow = 0;
  const categoryMap = new Map<string, number>();

  for (const productId of Array.from(productIds)) {
    const units = inStock.filter((unit) => unit.product_id === productId);
    const value = units.reduce((sum, unit) => sum + unitValue(unit), 0);
    const product = input.products.find((p) => p.id === productId);
    if (!product || value <= 0) continue;
    const latest = units.slice().sort((a, b) => (b.received_date || b.created_at).localeCompare(a.received_date || a.created_at))[0];
    const last = lastActivityAt(productId, latest, input.movements, input.saleLines, input.saleEntries);
    const aged = daysBetween(last || units[0]?.received_date || product.created_at, asOf) ?? 0;
    if (aged < 30) fast += value;
    else if (aged < 90) moderate += value;
    else slow += value;
    const category = product.category || product.product_type || "Other";
    categoryMap.set(category, (categoryMap.get(category) || 0) + value);
  }

  const denom = totalValue || 1;
  return {
    totalValue,
    totalUnits: inStock.reduce((sum, unit) => sum + Math.max(0, Number(unit.quantity) || 0), 0),
    productCount: productIds.size,
    fastShare: Math.round((fast / denom) * 1000) / 10,
    moderateShare: Math.round((moderate / denom) * 1000) / 10,
    slowShare: Math.round((slow / denom) * 1000) / 10,
    byCategory: shareRows(
      Array.from(categoryMap.entries()).map(([name, value]) => ({ id: name, name, value })),
    ),
    generatedAt: asOf.toISOString(),
  };
}

export function getSalesSummary(input: OwnerAnalyticsInput): SalesOwnerSummary {
  const asOf = input.asOf || new Date();
  const today = asOf.toISOString().slice(0, 10);
  const monthPrefix = today.slice(0, 7);
  const confirmed = input.saleEntries.filter((sale) => sale.status === "confirmed");
  const todaySales = confirmed.filter((sale) => sale.sale_date.slice(0, 10) === today);
  const monthSales = confirmed.filter((sale) => sale.sale_date.slice(0, 7) === monthPrefix);
  const monthTotal = monthSales.reduce((sum, sale) => sum + (Number(sale.total) || 0), 0);
  const todayTotal = todaySales.reduce((sum, sale) => sum + (Number(sale.total) || 0), 0);
  const monthLines = input.saleLines.filter((line) => monthSales.some((sale) => sale.id === line.sale_entry_id));
  const itemsSold = monthLines.reduce((sum, line) => sum + (Number(line.quantity) || 0), 0);
  const averageTicket = monthSales.length ? monthTotal / monthSales.length : 0;

  const categoryMap = new Map<string, number>();
  const productMap = new Map<string, { title: string; quantity: number; value: number }>();
  for (const line of monthLines) {
    const product = input.products.find((p) => p.id === line.product_id);
    const category = product?.category || product?.product_type || "Other";
    const value = Number(line.line_total) || (Number(line.quantity) || 0) * (Number(line.selling_price) || 0);
    categoryMap.set(category, (categoryMap.get(category) || 0) + value);
    const existing = productMap.get(line.product_id) || {
      title: product?.title || line.product_id,
      quantity: 0,
      value: 0,
    };
    existing.quantity += Number(line.quantity) || 0;
    existing.value += value;
    productMap.set(line.product_id, existing);
  }

  return {
    todayTotal,
    monthTotal,
    averageTicket,
    itemsSold,
    byCategory: shareRows(
      Array.from(categoryMap.entries()).map(([name, value]) => ({ id: name, name, value })),
    ),
    topProducts: Array.from(productMap.entries())
      .map(([productId, stats]) => ({ productId, ...stats }))
      .sort((a, b) => b.quantity - a.quantity || b.value - a.value)
      .slice(0, 8),
    generatedAt: asOf.toISOString(),
  };
}

export function getSalesByCategory(input: OwnerAnalyticsInput) {
  return getSalesSummary(input).byCategory;
}

export function getSalesVelocity(input: OwnerAnalyticsInput, days = 30) {
  const asOf = input.asOf || new Date();
  const cutoff = new Date(asOf.getTime() - days * 86_400_000).toISOString().slice(0, 10);
  const recentSales = input.saleEntries.filter(
    (sale) => sale.status === "confirmed" && sale.sale_date >= cutoff,
  );
  const lines = input.saleLines.filter((line) => recentSales.some((sale) => sale.id === line.sale_entry_id));
  const byProduct = new Map<string, number>();
  for (const line of lines) {
    byProduct.set(line.product_id, (byProduct.get(line.product_id) || 0) + (Number(line.quantity) || 0));
  }
  return Array.from(byProduct.entries())
    .map(([productId, quantity]) => ({
      productId,
      quantity,
      title: input.products.find((p) => p.id === productId)?.title || productId,
    }))
    .sort((a, b) => b.quantity - a.quantity);
}

export function getProductionSummary(input: OwnerAnalyticsInput): ProductionOwnerSummary {
  const asOf = input.asOf || new Date();
  const working = input.jobs.filter(isOpenOwnerJob);

  const overdueJobs = working.filter((job) => {
    const due = ownerJobDueDate(input, job);
    return Boolean(due && due.slice(0, 10) < asOf.toISOString().slice(0, 10));
  });

  const weekEnd = new Date(asOf.getTime() + 7 * 86_400_000).toISOString().slice(0, 10);
  const dueThisWeek = working.filter((job) => {
    const date = ownerJobDueDate(input, job);
    if (!date) return false;
    const due = date.slice(0, 10);
    return due >= asOf.toISOString().slice(0, 10) && due <= weekEnd;
  });

  const issuedOutsideQty = input.inventoryUnits
    .filter((unit) => unit.status === "in_production")
    .reduce((sum, unit) => sum + Math.max(0, Number(unit.quantity) || 0), 0);
  const issuedOutsideSlips = input.jobIssueSlips.filter((slip) => {
    const job = input.jobs.find((j) => j.id === slip.job_id);
    return Boolean(job && isOpenOwnerJob(job));
  });
  const itemsOutside = issuedOutsideQty > 0
    ? issuedOutsideQty
    : issuedOutsideSlips.reduce((sum, slip) => sum + (Number(slip.quantity) || 0), 0);

  const partyMap = new Map<string, { name: string; value: number; count: number }>();
  for (const job of working) {
    const party = input.parties.find((p) => p.id === job.assigned_party_id);
    const existing = partyMap.get(job.assigned_party_id) || {
      name: party?.name || "External worker",
      value: 0,
      count: 0,
    };
    existing.value += 1;
    existing.count += 1;
    partyMap.set(job.assigned_party_id, existing);
  }

  return {
    openJobs: working.length,
    overdueJobs: overdueJobs.length,
    itemsOutside,
    dueThisWeek: dueThisWeek.length,
    byParty: shareRows(
      Array.from(partyMap.entries()).map(([id, stats]) => ({
        id,
        name: stats.name,
        value: stats.value,
        count: stats.count,
      })),
    ),
    generatedAt: asOf.toISOString(),
  };
}

export function getOverdueJobs(input: OwnerAnalyticsInput) {
  const asOf = (input.asOf || new Date()).toISOString().slice(0, 10);
  return input.jobs.filter((job) => {
    if (!isOpenOwnerJob(job)) return false;
    const due = ownerJobDueDate(input, job);
    return Boolean(due && due.slice(0, 10) < asOf);
  }).map((job) => ({
    ...job,
    due_date: ownerJobDueDate(input, job),
    daysOverdue: daysBetween(ownerJobDueDate(input, job), input.asOf || new Date()) || 0,
    partyName: input.parties.find((p) => p.id === job.assigned_party_id)?.name || "External worker",
    productTitle: input.products.find((p) => p.id === job.product_id)?.title || job.product_id,
  }));
}

export function getSupplierPurchaseConcentration(input: OwnerAnalyticsInput): NamedShare[] {
  const map = new Map<string, { name: string; value: number }>();
  for (const purchase of input.purchases) {
    if (purchase.status !== "confirmed") continue;
    const party = input.parties.find((p) => p.id === purchase.supplier_id);
    // Only real purchase suppliers — never karigar/tailor/jobber contacts.
    if (!party || !isPurchaseSupplier(party)) continue;
    const existing = map.get(purchase.supplier_id) || { name: party?.name || "Supplier", value: 0 };
    existing.value += Number(purchase.total) || 0;
    map.set(purchase.supplier_id, existing);
  }
  return shareRows(Array.from(map.entries()).map(([id, stats]) => ({ id, name: stats.name, value: stats.value })));
}

export function getCustomerSummary(input: OwnerAnalyticsInput): CustomerOwnerSummary {
  const asOf = input.asOf || new Date();
  const cutoff = new Date(asOf.getTime() - 90 * 86_400_000).toISOString();
  const valueByCustomer = new Map<string, { name: string; value: number }>();
  for (const sale of input.saleEntries.filter((s) => s.status === "confirmed")) {
    const passport = input.customerPassports.find((c) => c.id === sale.customer_passport_id || c.customer_id === sale.customer_id);
    const id = passport?.id || sale.customer_id;
    if (!id) continue;
    const party = input.parties.find((p) => p.id === sale.customer_id);
    const existing = valueByCustomer.get(id) || {
      name: passport?.display_name || party?.name || sale.customer_name || "Customer",
      value: 0,
    };
    existing.value += Number(sale.total) || 0;
    valueByCustomer.set(id, existing);
  }

  return {
    totalCustomers: new Set([...input.customerPassports.map(c => c.customer_id), ...input.parties.filter(p => p.party_type === "customer").map(p => p.id)]).size,
    recentCustomers: input.customerPassports.filter((c) => c.created_at >= cutoff).length,
    topByValue: Array.from(valueByCustomer.entries())
      .map(([id, stats]) => ({ id, name: stats.name, value: stats.value }))
      .sort((a, b) => b.value - a.value),
    generatedAt: asOf.toISOString(),
  };
}

export function getSupplierSummary(input: OwnerAnalyticsInput): SupplierOwnerSummary {
  const ageing = getInventoryAgeing(input, 90);
  const supplierIds = new Set(input.parties.filter(isPurchaseSupplier).map((p) => p.id));
  const ageingBySupplier = ageing.bySupplier.filter((row) => {
    const party = input.parties.find((p) => p.id === row.id || p.name === row.name);
    return party ? isPurchaseSupplier(party) : supplierIds.has(row.id);
  });
  return {
    totalSuppliers: supplierIds.size,
    purchaseValueBySupplier: getSupplierPurchaseConcentration(input),
    ageingBySupplier,
    generatedAt: (input.asOf || new Date()).toISOString(),
  };
}

export function getBusinessToday(input: OwnerAnalyticsInput): BusinessTodayMetrics {
  const sales = getSalesSummary(input);
  const inventory = getInventorySummary(input);
  const production = getProductionSummary(input);
  const ageing = getInventoryAgeing(input, 90);
  const ageingSharePct = inventory.totalValue
    ? Math.round((ageing.totalValue / inventory.totalValue) * 1000) / 10
    : 0;

  // Month vs prior month when both exist
  const asOf = input.asOf || new Date();
  const thisMonth = asOf.toISOString().slice(0, 7);
  const priorDate = new Date(asOf.getFullYear(), asOf.getMonth() - 1, 15);
  const priorMonth = priorDate.toISOString().slice(0, 7);
  const thisTotal = input.saleEntries
    .filter((s) => s.status === "confirmed" && s.sale_date.startsWith(thisMonth))
    .reduce((sum, s) => sum + (Number(s.total) || 0), 0);
  const priorTotal = input.saleEntries
    .filter((s) => s.status === "confirmed" && s.sale_date.startsWith(priorMonth))
    .reduce((sum, s) => sum + (Number(s.total) || 0), 0);
  const salesDeltaPct = priorTotal > 0
    ? Math.round(((thisTotal - priorTotal) / priorTotal) * 1000) / 10
    : null;

  return {
    salesTotal: sales.todayTotal,
    salesDeltaPct,
    inventoryValue: inventory.totalValue,
    ageingSharePct,
    openJobs: production.openJobs,
    overdueJobs: production.overdueJobs,
  };
}

export function formatAgeingHeadline(ageing: InventoryAgeingSummary) {
  const topCategory = ageing.byCategory[0];
  const topSupplier = ageing.bySupplier.find(s => ageing.products.some(p => p.supplierId === s.id));
  const bits = [
    topCategory ? `Mostly ${topCategory.name.toLowerCase()} (${formatOwnerPct(topCategory.percentage)})` : null,
    topSupplier ? `concentrated with ${topSupplier.name} (${formatOwnerPct(topSupplier.percentage)})` : null,
  ].filter(Boolean);
  return {
    title: `${formatOwnerInr(ageing.totalValue)} of stock has not moved in ${ageing.days}+ days`,
    summary: bits.length
      ? bits.join(" · ")
      : `${ageing.productCount} products · ${ageing.pieceCount} pcs`,
  };
}

"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// scripts/owner-analytics-tests.ts
var import_strict = __toESM(require("node:assert/strict"));

// lib/owner/format.ts
function formatOwnerInr(amount, opts) {
  const n = Math.round(Number(amount) || 0);
  if (opts?.compact !== false) {
    if (Math.abs(n) >= 1e7) {
      const cr = n / 1e7;
      return `\u20B9${cr % 1 === 0 ? cr.toFixed(0) : cr.toFixed(1)}Cr`;
    }
    if (Math.abs(n) >= 1e5) {
      const lakh = n / 1e5;
      return `\u20B9${lakh % 1 === 0 ? lakh.toFixed(0) : lakh.toFixed(1)}L`;
    }
  }
  return `\u20B9${n.toLocaleString("en-IN")}`;
}
function formatOwnerPct(value, digits = 0) {
  return `${(Number(value) || 0).toFixed(digits)}%`;
}
function daysBetween(fromIso, to = /* @__PURE__ */ new Date()) {
  if (!fromIso) return null;
  const from = Date.parse(fromIso);
  if (!Number.isFinite(from)) return null;
  return Math.max(0, Math.floor((to.getTime() - from) / 864e5));
}

// lib/owner/analytics.ts
var OWNED_STATUSES = /* @__PURE__ */ new Set(["in_stock", "reserved", "in_production"]);
function isPurchaseSupplier(party) {
  const roles = party.metadata?.roles;
  return party.party_type === "supplier" || Array.isArray(roles) && roles.includes("supplier");
}
function isOpenOwnerJob(job) {
  return !job.completed_at && !["completed", "cancelled", "returned", "closed"].includes(String(job.status).toLowerCase());
}
function ownerJobDueDate(input, job) {
  return job.due_date || input.jobIssueSlips.filter((s) => s.job_id === job.id).sort((a, b) => b.issue_date.localeCompare(a.issue_date))[0]?.expected_return_date || null;
}
function getCustomerSales(input, id) {
  const passport = input.customerPassports.find((c) => c.id === id || c.customer_id === id);
  const ids = new Set([id, passport?.id, passport?.customer_id].filter(Boolean));
  return input.saleEntries.filter((s) => s.status === "confirmed" && (ids.has(s.customer_id || void 0) || ids.has(s.customer_passport_id || void 0)));
}
function getProductSupplier(input, product) {
  const master = input.itemMasters.find((m) => m.id === product.item_master_id);
  const allocatedLines = new Set(input.purchaseLineAllocations?.filter((a) => a.product_passport_id === product.id).map((a) => a.purchase_line_item_id));
  const purchaseIds = new Set(input.purchaseLines.filter((l) => l.product_id === product.id || l.mapped_product_passport_id === product.id || allocatedLines.has(l.id)).map((l) => l.purchase_entry_id));
  const source = input.purchases.filter((p) => p.status === "confirmed" && purchaseIds.has(p.id)).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  const supplierId = source?.supplier_id || product.supplier_id || master?.supplier_id;
  return input.parties.find((p) => p.id === supplierId && isPurchaseSupplier(p)) || null;
}
function shareRows(rows) {
  const total = rows.reduce((sum, row) => sum + row.value, 0) || 1;
  return rows.filter((row) => row.value > 0).sort((a, b) => b.value - a.value).map((row) => ({
    id: row.id,
    name: row.name,
    value: row.value,
    count: row.count,
    percentage: Math.round(row.value / total * 1e3) / 10
  }));
}
function unitValue(unit) {
  const rate = Number(unit.cost_price ?? unit.selling_price ?? 0) || 0;
  return rate * Math.max(0, Number(unit.quantity) || 0);
}
function lastActivityAt(productId, unit, movements, _sales, _saleEntries) {
  if (unit?.received_date) return unit.received_date;
  const stockEvents = /* @__PURE__ */ new Set(["inward", "transfer", "job_receive", "adjustment"]);
  const movementDates = movements.filter((m) => m.product_id === productId && stockEvents.has(m.movement_type)).map((m) => m.created_at);
  const candidates = [unit?.created_at || null, ...movementDates].filter(Boolean);
  if (!candidates.length) return null;
  return candidates.sort()[0];
}
function colourFamily(raw) {
  const text = String(raw || "").toLowerCase();
  if (!text) return "Unspecified";
  if (/(pastel|ivory|cream|mint|peach|lilac|lavender|blush|powder)/.test(text)) return "Pastel / light";
  if (/(maroon|brown|black|navy|dark|wine|charcoal|deep)/.test(text)) return "Dark";
  if (/(blue|green|red|pink|gold|rani|yellow|orange)/.test(text)) return "Mid / bright";
  return "Other";
}
function buildAgeingProductRows(input, days) {
  const asOf = input.asOf || /* @__PURE__ */ new Date();
  const byProduct = /* @__PURE__ */ new Map();
  for (const unit of input.inventoryUnits) {
    if (!OWNED_STATUSES.has(unit.status)) continue;
    const list = byProduct.get(unit.product_id) || [];
    list.push(unit);
    byProduct.set(unit.product_id, list);
  }
  const rows = [];
  for (const [productId, units] of Array.from(byProduct.entries())) {
    const product = input.products.find((p) => p.id === productId);
    if (!product) continue;
    const quantity = units.reduce((sum, unit) => sum + Math.max(0, Number(unit.quantity) || 0), 0);
    if (quantity <= 0) continue;
    const value = units.reduce((sum, unit) => sum + unitValue(unit), 0);
    const primary = units.slice().sort((a, b) => (b.received_date || b.created_at).localeCompare(a.received_date || a.created_at))[0];
    const lastMovementAt = lastActivityAt(productId, primary, input.movements, input.saleLines, input.saleEntries);
    const aged = daysBetween(lastMovementAt || primary?.received_date || product.created_at, asOf);
    if (aged == null || aged < days) continue;
    const master = product.item_master_id ? input.itemMasters.find((item) => item.id === product.item_master_id) : null;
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
      lastMovementAt
    });
  }
  return rows.sort((a, b) => b.value - a.value || b.daysAged - a.daysAged);
}
function getInventoryAgeing(input, days = 90) {
  const products = buildAgeingProductRows(input, days);
  const byCategoryMap = /* @__PURE__ */ new Map();
  const bySupplierMap = /* @__PURE__ */ new Map();
  const byColourMap = /* @__PURE__ */ new Map();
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
        count: stats.count
      }))
    ),
    bySupplier: shareRows(
      Array.from(bySupplierMap.entries()).map(([id, stats]) => ({
        id,
        name: stats.name,
        value: stats.value,
        count: stats.count
      }))
    ),
    byColour: shareRows(
      Array.from(byColourMap.entries()).map(([name, stats]) => ({
        id: name,
        name,
        value: stats.value,
        count: stats.count
      }))
    ),
    products,
    generatedAt: (input.asOf || /* @__PURE__ */ new Date()).toISOString()
  };
}
function getInventorySummary(input) {
  const asOf = input.asOf || /* @__PURE__ */ new Date();
  const inStock = input.inventoryUnits.filter((unit) => OWNED_STATUSES.has(unit.status));
  const totalValue = inStock.reduce((sum, unit) => sum + unitValue(unit), 0);
  const productIds = new Set(inStock.map((unit) => unit.product_id));
  let fast = 0;
  let moderate = 0;
  let slow = 0;
  const categoryMap = /* @__PURE__ */ new Map();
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
    fastShare: Math.round(fast / denom * 1e3) / 10,
    moderateShare: Math.round(moderate / denom * 1e3) / 10,
    slowShare: Math.round(slow / denom * 1e3) / 10,
    byCategory: shareRows(
      Array.from(categoryMap.entries()).map(([name, value]) => ({ id: name, name, value }))
    ),
    generatedAt: asOf.toISOString()
  };
}
function getSalesSummary(input) {
  const asOf = input.asOf || /* @__PURE__ */ new Date();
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
  const categoryMap = /* @__PURE__ */ new Map();
  const productMap = /* @__PURE__ */ new Map();
  for (const line of monthLines) {
    const product = input.products.find((p) => p.id === line.product_id);
    const category = product?.category || product?.product_type || "Other";
    const value = Number(line.line_total) || (Number(line.quantity) || 0) * (Number(line.selling_price) || 0);
    categoryMap.set(category, (categoryMap.get(category) || 0) + value);
    const existing = productMap.get(line.product_id) || {
      title: product?.title || line.product_id,
      quantity: 0,
      value: 0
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
      Array.from(categoryMap.entries()).map(([name, value]) => ({ id: name, name, value }))
    ),
    topProducts: Array.from(productMap.entries()).map(([productId, stats]) => ({ productId, ...stats })).sort((a, b) => b.quantity - a.quantity || b.value - a.value).slice(0, 8),
    generatedAt: asOf.toISOString()
  };
}
function getSalesVelocity(input, days = 30) {
  const asOf = input.asOf || /* @__PURE__ */ new Date();
  const cutoff = new Date(asOf.getTime() - days * 864e5).toISOString().slice(0, 10);
  const recentSales = input.saleEntries.filter(
    (sale) => sale.status === "confirmed" && sale.sale_date >= cutoff
  );
  const lines = input.saleLines.filter((line) => recentSales.some((sale) => sale.id === line.sale_entry_id));
  const byProduct = /* @__PURE__ */ new Map();
  for (const line of lines) {
    byProduct.set(line.product_id, (byProduct.get(line.product_id) || 0) + (Number(line.quantity) || 0));
  }
  return Array.from(byProduct.entries()).map(([productId, quantity]) => ({
    productId,
    quantity,
    title: input.products.find((p) => p.id === productId)?.title || productId
  })).sort((a, b) => b.quantity - a.quantity);
}
function getProductionSummary(input) {
  const asOf = input.asOf || /* @__PURE__ */ new Date();
  const working = input.jobs.filter(isOpenOwnerJob);
  const overdueJobs = working.filter((job) => {
    const due = ownerJobDueDate(input, job);
    return Boolean(due && due.slice(0, 10) < asOf.toISOString().slice(0, 10));
  });
  const weekEnd = new Date(asOf.getTime() + 7 * 864e5).toISOString().slice(0, 10);
  const dueThisWeek = working.filter((job) => {
    const date = ownerJobDueDate(input, job);
    if (!date) return false;
    const due = date.slice(0, 10);
    return due >= asOf.toISOString().slice(0, 10) && due <= weekEnd;
  });
  const issuedOutsideQty = input.inventoryUnits.filter((unit) => unit.status === "in_production").reduce((sum, unit) => sum + Math.max(0, Number(unit.quantity) || 0), 0);
  const issuedOutsideSlips = input.jobIssueSlips.filter((slip) => {
    const job = input.jobs.find((j) => j.id === slip.job_id);
    return Boolean(job && isOpenOwnerJob(job));
  });
  const itemsOutside = issuedOutsideQty > 0 ? issuedOutsideQty : issuedOutsideSlips.reduce((sum, slip) => sum + (Number(slip.quantity) || 0), 0);
  const partyMap = /* @__PURE__ */ new Map();
  for (const job of working) {
    const party = input.parties.find((p) => p.id === job.assigned_party_id);
    const existing = partyMap.get(job.assigned_party_id) || {
      name: party?.name || "External worker",
      value: 0,
      count: 0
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
        count: stats.count
      }))
    ),
    generatedAt: asOf.toISOString()
  };
}
function getOverdueJobs(input) {
  const asOf = (input.asOf || /* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  return input.jobs.filter((job) => {
    if (!isOpenOwnerJob(job)) return false;
    const due = ownerJobDueDate(input, job);
    return Boolean(due && due.slice(0, 10) < asOf);
  }).map((job) => ({
    ...job,
    due_date: ownerJobDueDate(input, job),
    daysOverdue: daysBetween(ownerJobDueDate(input, job), input.asOf || /* @__PURE__ */ new Date()) || 0,
    partyName: input.parties.find((p) => p.id === job.assigned_party_id)?.name || "External worker",
    productTitle: input.products.find((p) => p.id === job.product_id)?.title || job.product_id
  }));
}
function getSupplierPurchaseConcentration(input) {
  const map = /* @__PURE__ */ new Map();
  for (const purchase of input.purchases) {
    if (purchase.status !== "confirmed") continue;
    const party = input.parties.find((p) => p.id === purchase.supplier_id);
    if (!party || !isPurchaseSupplier(party)) continue;
    const existing = map.get(purchase.supplier_id) || { name: party?.name || "Supplier", value: 0 };
    existing.value += Number(purchase.total) || 0;
    map.set(purchase.supplier_id, existing);
  }
  return shareRows(Array.from(map.entries()).map(([id, stats]) => ({ id, name: stats.name, value: stats.value })));
}
function getCustomerSummary(input) {
  const asOf = input.asOf || /* @__PURE__ */ new Date();
  const cutoff = new Date(asOf.getTime() - 90 * 864e5).toISOString();
  const valueByCustomer = /* @__PURE__ */ new Map();
  for (const sale of input.saleEntries.filter((s) => s.status === "confirmed")) {
    const passport = input.customerPassports.find((c) => c.id === sale.customer_passport_id || c.customer_id === sale.customer_id);
    const id = passport?.id || sale.customer_id;
    if (!id) continue;
    const party = input.parties.find((p) => p.id === sale.customer_id);
    const existing = valueByCustomer.get(id) || {
      name: passport?.display_name || party?.name || sale.customer_name || "Customer",
      value: 0
    };
    existing.value += Number(sale.total) || 0;
    valueByCustomer.set(id, existing);
  }
  return {
    totalCustomers: (/* @__PURE__ */ new Set([...input.customerPassports.map((c) => c.customer_id), ...input.parties.filter((p) => p.party_type === "customer").map((p) => p.id)])).size,
    recentCustomers: input.customerPassports.filter((c) => c.created_at >= cutoff).length,
    topByValue: Array.from(valueByCustomer.entries()).map(([id, stats]) => ({ id, name: stats.name, value: stats.value })).sort((a, b) => b.value - a.value),
    generatedAt: asOf.toISOString()
  };
}
function getBusinessToday(input) {
  const sales = getSalesSummary(input);
  const inventory = getInventorySummary(input);
  const production = getProductionSummary(input);
  const ageing = getInventoryAgeing(input, 90);
  const ageingSharePct = inventory.totalValue ? Math.round(ageing.totalValue / inventory.totalValue * 1e3) / 10 : 0;
  const asOf = input.asOf || /* @__PURE__ */ new Date();
  const thisMonth = asOf.toISOString().slice(0, 7);
  const priorDate = new Date(asOf.getFullYear(), asOf.getMonth() - 1, 15);
  const priorMonth = priorDate.toISOString().slice(0, 7);
  const thisTotal = input.saleEntries.filter((s) => s.status === "confirmed" && s.sale_date.startsWith(thisMonth)).reduce((sum, s) => sum + (Number(s.total) || 0), 0);
  const priorTotal = input.saleEntries.filter((s) => s.status === "confirmed" && s.sale_date.startsWith(priorMonth)).reduce((sum, s) => sum + (Number(s.total) || 0), 0);
  const salesDeltaPct = priorTotal > 0 ? Math.round((thisTotal - priorTotal) / priorTotal * 1e3) / 10 : null;
  return {
    salesTotal: sales.todayTotal,
    salesDeltaPct,
    inventoryValue: inventory.totalValue,
    ageingSharePct,
    openJobs: production.openJobs,
    overdueJobs: production.overdueJobs
  };
}
function formatAgeingHeadline(ageing) {
  const topCategory = ageing.byCategory[0];
  const topSupplier = ageing.bySupplier.find((s) => ageing.products.some((p) => p.supplierId === s.id));
  const bits = [
    topCategory ? `Mostly ${topCategory.name.toLowerCase()} (${formatOwnerPct(topCategory.percentage)})` : null,
    topSupplier ? `concentrated with ${topSupplier.name} (${formatOwnerPct(topSupplier.percentage)})` : null
  ].filter(Boolean);
  return {
    title: `${formatOwnerInr(ageing.totalValue)} of stock has not moved in ${ageing.days}+ days`,
    summary: bits.length ? bits.join(" \xB7 ") : `${ageing.productCount} products \xB7 ${ageing.pieceCount} pcs`
  };
}

// lib/owner/actions.ts
function buildAgeingRecommendedActions(ageing) {
  const productIds = ageing.products.slice(0, 20).map((p) => p.productId);
  const topSupplier = ageing.bySupplier[0];
  return [
    {
      id: "action-transfer-ageing",
      type: "transfer_stock",
      label: "Move ageing products to another location",
      description: "Opens Worker godown transfer with ageing items available to select.",
      entityIds: productIds,
      actionMode: "open_worker_form",
      supported: true,
      href: `/transfer?from=owner&insight=inventory_ageing&productIds=${encodeURIComponent(productIds.slice(0, 8).join(","))}`,
      formKey: "godown_transfer"
    },
    {
      id: "action-view-customers",
      type: "view_customers",
      label: "Reach out to previous customers",
      description: "Review customers who bought similar categories.",
      actionMode: "open_record",
      supported: true,
      href: "/owner/customers"
    },
    {
      id: "action-view-supplier",
      type: "review_supplier",
      label: topSupplier ? `Review purchasing from ${topSupplier.name}` : "Review supplier purchasing",
      description: "Opens supplier concentration for ageing stock.",
      entityIds: topSupplier ? [topSupplier.id] : void 0,
      actionMode: "open_record",
      supported: true,
      href: topSupplier ? `/profiles/${topSupplier.id}` : "/owner/suppliers"
    },
    {
      id: "action-discount-campaign",
      type: "create_discount",
      label: "Run a targeted discount",
      description: "Campaign builder is not enabled yet.",
      entityIds: productIds,
      actionMode: "future_action",
      supported: false
    },
    {
      id: "action-create-collection",
      type: "create_collection",
      label: "Create a curated collection",
      description: "Collection builder is not enabled yet.",
      actionMode: "future_action",
      supported: false
    }
  ];
}

// lib/owner/insights.ts
function buildOwnerInsights(input) {
  const generatedAt = (input.asOf || /* @__PURE__ */ new Date()).toISOString();
  const insights = [];
  const ageing = getInventoryAgeing(input, 90);
  const inventory = getInventorySummary(input);
  const production = getProductionSummary(input);
  const sales = getSalesSummary(input);
  const velocity = getSalesVelocity(input, 30);
  const today = getBusinessToday(input);
  if (ageing.productCount > 0 && ageing.totalValue > 0) {
    const headline = formatAgeingHeadline(ageing);
    insights.push({
      id: "insight-inventory-ageing-90",
      businessId: input.businessId,
      domain: "inventory",
      type: "inventory_ageing",
      title: headline.title,
      summary: headline.summary,
      severity: ageing.totalValue >= 1e5 ? "important" : "attention",
      metric: {
        value: ageing.totalValue,
        unit: "INR",
        formatted: formatOwnerInr(ageing.totalValue)
      },
      supportingEntityIds: ageing.products.slice(0, 47).map((p) => p.productId),
      explanationAvailable: true,
      recommendedActions: buildAgeingRecommendedActions(ageing),
      generatedAt,
      href: "/owner/insights/insight-inventory-ageing-90"
    });
  }
  if (production.overdueJobs > 0 || production.itemsOutside > 0) {
    const overdueDeep = production.overdueJobs;
    insights.push({
      id: "insight-production-overdue",
      businessId: input.businessId,
      domain: "production",
      type: "production_overdue",
      title: production.itemsOutside > 0 ? `${production.itemsOutside} items are outside the store with external workers` : `${production.overdueJobs} production jobs are overdue`,
      summary: overdueDeep > 0 ? `${overdueDeep} job${overdueDeep === 1 ? "" : "s"} past due date` : `${production.openJobs} open jobs currently tracked`,
      severity: overdueDeep >= 5 ? "important" : "attention",
      metric: {
        value: production.overdueJobs || production.itemsOutside,
        formatted: String(production.overdueJobs || production.itemsOutside)
      },
      explanationAvailable: true,
      recommendedActions: [
        {
          id: "action-review-production",
          type: "review_production",
          label: "Review production",
          description: "Open Worker production workspace",
          actionMode: "open_worker_form",
          supported: true,
          href: "/production"
        }
      ],
      generatedAt,
      href: "/owner/production"
    });
  }
  const darkAgeing = ageing.byColour.find((row) => /dark/i.test(row.name));
  const pastelSales = velocity.filter((row) => {
    const product = input.products.find((p) => p.id === row.productId);
    const colour = `${product?.color_note || ""} ${input.itemMasters.find((m) => m.id === product?.item_master_id)?.colour || ""}`;
    return /pastel|ivory|peach|lilac|cream|mint|blush/i.test(colour);
  });
  const darkSales = velocity.filter((row) => {
    const product = input.products.find((p) => p.id === row.productId);
    const colour = `${product?.color_note || ""} ${input.itemMasters.find((m) => m.id === product?.item_master_id)?.colour || ""}`;
    return /maroon|brown|black|navy|dark|wine|charcoal/i.test(colour);
  });
  const pastelQty = pastelSales.reduce((sum, row) => sum + row.quantity, 0);
  const darkQty = darkSales.reduce((sum, row) => sum + row.quantity, 0);
  if (pastelQty > 0 && pastelQty > darkQty) {
    const lift = darkQty > 0 ? Math.round((pastelQty - darkQty) / darkQty * 100) : null;
    insights.push({
      id: "insight-sales-pastel-velocity",
      businessId: input.businessId,
      domain: "sales",
      type: "category_velocity",
      title: lift != null ? `Pastel / light shades sold ${lift}% more units than darker shades in the last 30 days` : `Pastel / light shades accounted for more recent unit sales than darker shades`,
      summary: `Pastel/light: ${pastelQty} pcs \xB7 Darker: ${darkQty} pcs (last 30 days)`,
      severity: "info",
      comparison: lift != null ? { value: lift, direction: "up", period: "30 days", formatted: `+${lift}%` } : void 0,
      explanationAvailable: true,
      recommendedActions: [
        {
          id: "action-explore-sales",
          type: "explore_sales",
          label: "Explore sales",
          actionMode: "open_record",
          supported: true,
          href: "/owner/sales"
        }
      ],
      generatedAt,
      href: "/owner/sales"
    });
  } else if (darkAgeing && darkAgeing.percentage >= 40) {
    insights.push({
      id: "insight-inventory-dark-concentration",
      businessId: input.businessId,
      domain: "inventory",
      type: "colour_concentration",
      title: `${formatOwnerPct(darkAgeing.percentage)} of ageing stock is in darker shades`,
      summary: `${formatOwnerInr(darkAgeing.value)} associated with ${darkAgeing.name.toLowerCase()} colours`,
      severity: "info",
      explanationAvailable: true,
      generatedAt,
      href: "/owner/inventory/ageing?days=90"
    });
  }
  if (!insights.length && inventory.totalValue > 0) {
    insights.push({
      id: "insight-inventory-healthy",
      businessId: input.businessId,
      domain: "inventory",
      type: "inventory_summary",
      title: `Inventory on hand is ${formatOwnerInr(inventory.totalValue)}`,
      summary: `${inventory.productCount} products \xB7 slow-moving share ${formatOwnerPct(inventory.slowShare)}`,
      severity: "info",
      explanationAvailable: false,
      generatedAt,
      href: "/owner/inventory"
    });
  }
  if (!insights.length && sales.monthTotal > 0) {
    insights.push({
      id: "insight-sales-month",
      businessId: input.businessId,
      domain: "sales",
      type: "sales_summary",
      title: `Sales this month: ${formatOwnerInr(sales.monthTotal)}`,
      summary: `${sales.itemsSold} items \xB7 avg ticket ${formatOwnerInr(sales.averageTicket, { compact: false })}`,
      severity: "info",
      explanationAvailable: false,
      generatedAt,
      href: "/owner/sales"
    });
  }
  if (today.ageingSharePct >= 20) {
    const ageingInsight = insights.find((i) => i.id === "insight-inventory-ageing-90");
    if (ageingInsight) ageingInsight.severity = "important";
  }
  return insights;
}
function getInsightById(input, insightId) {
  return buildOwnerInsights(input).find((insight) => insight.id === insightId) || null;
}

// lib/owner/explain.ts
function buildInsightExplanation(input, insightId) {
  const insight = getInsightById(input, insightId);
  if (!insight) return null;
  if (insight.type === "inventory_ageing" || insightId === "insight-inventory-ageing-90") {
    const ageing = getInventoryAgeing(input, 90);
    const topCategory = ageing.byCategory[0];
    const topSupplier = ageing.bySupplier[0];
    const topTwoSuppliers = ageing.bySupplier.slice(0, 2);
    const twoShare = topTwoSuppliers.reduce((sum, row) => sum + row.percentage, 0);
    const dark = ageing.byColour.find((row) => /dark/i.test(row.name));
    const keyReasons = [];
    if (topCategory) {
      keyReasons.push(`Large concentration in ${topCategory.name} (${formatOwnerPct(topCategory.percentage)} of ageing value)`);
    }
    if (dark && dark.percentage >= 30) {
      keyReasons.push(`Darker colours represent ${formatOwnerPct(dark.percentage)} of ageing value`);
    }
    if (topTwoSuppliers.length >= 2) {
      keyReasons.push(`${formatOwnerPct(twoShare)} of ageing value is linked to ${topTwoSuppliers.map((s) => s.name).join(" and ")}`);
    } else if (topSupplier) {
      keyReasons.push(`${topSupplier.name} accounts for ${formatOwnerPct(topSupplier.percentage)} of ageing value`);
    }
    keyReasons.push(`${ageing.productCount} products \xB7 ${ageing.pieceCount} pcs have not moved in ${ageing.days}+ days`);
    const analysisParts = [
      `Satvaseekr calculated ${formatOwnerInr(ageing.totalValue)} across ${ageing.productCount} products with no recorded movement for ${ageing.days}+ days.`,
      topCategory ? `The largest share is associated with ${topCategory.name.toLowerCase()} (${formatOwnerPct(topCategory.percentage)}).` : null,
      topSupplier ? `Supplier concentration is highest with ${topSupplier.name} (${formatOwnerPct(topSupplier.percentage)}).` : null,
      dark ? `Colour patterns associated with this stock skew toward ${dark.name.toLowerCase()} (${formatOwnerPct(dark.percentage)}).` : null
    ].filter(Boolean);
    return {
      insightId,
      question: "Why is this stock slow-moving?",
      analysis: analysisParts.join(" "),
      keyReasons,
      caveats: [
        "These patterns are associated with the ageing stock.",
        "Satvaseekr does not claim a single external cause (seasonality, fashion demand, or customer intent) unless that data is recorded in the system."
      ],
      supporting: {
        byCategory: ageing.byCategory,
        bySupplier: ageing.bySupplier,
        byColour: ageing.byColour
      }
    };
  }
  if (insight.type === "production_overdue") {
    const overdue = getOverdueJobs(input);
    const deep = overdue.filter((job) => job.daysOverdue >= 14);
    const byParty = /* @__PURE__ */ new Map();
    for (const job of overdue) {
      byParty.set(job.partyName, (byParty.get(job.partyName) || 0) + 1);
    }
    const topParty = Array.from(byParty.entries()).sort((a, b) => b[1] - a[1])[0];
    return {
      insightId,
      question: "Why are these jobs overdue?",
      analysis: [
        `${overdue.length} open jobs are past their due date.`,
        deep.length ? `${deep.length} have been overdue for more than 14 days.` : null,
        topParty ? `The largest share is currently with ${topParty[0]} (${topParty[1]} jobs).` : null
      ].filter(Boolean).join(" "),
      keyReasons: [
        `${overdue.length} jobs past due`,
        deep.length ? `${deep.length} overdue >14 days` : "Due dates are recorded on job issues",
        topParty ? `${topParty[0]} holds ${topParty[1]} overdue jobs` : "External parties hold open work"
      ],
      caveats: [
        "Overdue status is based on recorded due dates and job status only."
      ],
      supporting: {
        byCategory: [],
        bySupplier: topParty ? [{ id: topParty[0], name: topParty[0], value: topParty[1], percentage: 100 }] : [],
        byColour: []
      }
    };
  }
  if (insight.type === "category_velocity" || insight.type === "colour_concentration") {
    const velocity = getSalesVelocity(input, 30);
    return {
      insightId,
      question: "What does recent sales movement show?",
      analysis: insight.summary,
      keyReasons: velocity.slice(0, 4).map((row) => `${row.title}: ${row.quantity} pcs in 30 days`),
      caveats: [
        "This compares recorded unit sales only. It does not predict future demand."
      ],
      supporting: {
        byCategory: [],
        bySupplier: [],
        byColour: []
      }
    };
  }
  return {
    insightId,
    question: insight.title,
    analysis: insight.summary,
    keyReasons: [],
    caveats: ["Limited supporting dimensions are available for this insight."],
    supporting: { byCategory: [], bySupplier: [], byColour: [] }
  };
}
function buildOwnerAskContext(input, insightId) {
  const ageing = getInventoryAgeing(input, 90);
  return {
    inventoryAgeingValue: ageing.totalValue,
    ageingProducts: ageing.productCount,
    ageingPieces: ageing.pieceCount,
    topCategory: ageing.byCategory[0] ? { name: ageing.byCategory[0].name, percentage: ageing.byCategory[0].percentage } : null,
    topSupplier: ageing.bySupplier[0] ? { name: ageing.bySupplier[0].name, percentage: ageing.bySupplier[0].percentage } : null,
    colourShares: ageing.byColour.slice(0, 4),
    insightId: insightId || null,
    generatedAt: ageing.generatedAt
  };
}

// lib/owner/demo-seed.ts
var DEMO_SKUS = [
  { id: "demo-own-maroon-chanderi", title: "Maroon Chanderi Saree", category: "saree", colour: "Maroon", fabric: "Chanderi", supplierId: "party-supplier", qty: 12, rate: 4500, daysAgo: 120 },
  { id: "demo-own-brown-dupatta", title: "Brown Silk Dupatta", category: "dupatta", colour: "Brown", fabric: "Silk", supplierId: "party-supplier", qty: 8, rate: 3e3, daysAgo: 110 },
  { id: "demo-own-navy-saree", title: "Navy Banarasi Saree", category: "saree", colour: "Navy", fabric: "Banarasi", supplierId: "party-supplier", qty: 10, rate: 6200, daysAgo: 105 },
  { id: "demo-own-wine-saree", title: "Wine Organza Saree", category: "saree", colour: "Wine", fabric: "Organza", supplierId: "party-supplier", qty: 7, rate: 5100, daysAgo: 98 },
  { id: "demo-own-black-blouse", title: "Black Embroidered Blouse", category: "blouse", colour: "Black", fabric: "Silk", supplierId: "party-tailor", qty: 15, rate: 1800, daysAgo: 95 },
  { id: "demo-own-dark-green-saree", title: "Dark Green Soft Silk", category: "saree", colour: "Dark green", fabric: "Soft silk", supplierId: "party-supplier", qty: 9, rate: 4800, daysAgo: 130 },
  { id: "demo-own-charcoal-dupatta", title: "Charcoal Tissue Dupatta", category: "dupatta", colour: "Charcoal", fabric: "Tissue", supplierId: "party-supplier", qty: 11, rate: 2200, daysAgo: 100 },
  { id: "demo-own-fabric-maroon", title: "Maroon Raw Silk Fabric", category: "fabric", colour: "Maroon", fabric: "Raw silk", supplierId: "party-supplier", qty: 42, rate: 850, daysAgo: 115 },
  { id: "demo-own-pastel-blue", title: "Pastel Blue Chanderi", category: "saree", colour: "Pastel blue", fabric: "Chanderi", supplierId: "party-supplier", qty: 4, rate: 4600, daysAgo: 28 },
  { id: "demo-own-ivory-organza", title: "Ivory Organza Saree", category: "saree", colour: "Ivory", fabric: "Organza", supplierId: "party-karigar", qty: 5, rate: 5400, daysAgo: 22 },
  { id: "demo-own-peach-dupatta", title: "Peach Georgette Dupatta", category: "dupatta", colour: "Peach", fabric: "Georgette", supplierId: "party-supplier", qty: 14, rate: 1600, daysAgo: 18 },
  { id: "demo-own-lilac-blouse", title: "Lilac Soft Blouse", category: "blouse", colour: "Lilac", fabric: "Cotton silk", supplierId: "party-tailor", qty: 10, rate: 1400, daysAgo: 15 }
];
function daysAgoIso(days, asOf = /* @__PURE__ */ new Date()) {
  return new Date(asOf.getTime() - days * 864e5).toISOString();
}
function seedOwnerAnalyticsDemoData(asOf = /* @__PURE__ */ new Date()) {
  const products = [];
  const inventoryUnits = [];
  const itemMasters = [];
  const movements = [];
  const saleEntries = [];
  const saleLines = [];
  const media = [];
  const parties = [
    {
      id: "party-meera-fabrics",
      name: "Meera Fabrics",
      party_type: "supplier",
      phone: "9810099001",
      location: "Surat",
      supplier_code: "MF",
      notes: "Owner demo supplier",
      created_at: daysAgoIso(200, asOf)
    },
    {
      id: "party-shivam-silks",
      name: "Shivam Silks",
      party_type: "supplier",
      phone: "9810099002",
      location: "Varanasi",
      supplier_code: "SS",
      notes: "Owner demo supplier",
      created_at: daysAgoIso(200, asOf)
    }
  ];
  const extraSkus = [
    ...DEMO_SKUS,
    ...Array.from({ length: 28 }).map((_, index) => {
      const suppliers = ["party-supplier", "party-meera-fabrics", "party-shivam-silks"];
      const categories = ["saree", "dupatta", "blouse", "fabric"];
      const colours = ["Maroon", "Brown", "Navy", "Black", "Wine", "Pastel mint", "Cream"];
      const category = categories[index % categories.length];
      const colour = colours[index % colours.length];
      const supplierId = suppliers[index % suppliers.length];
      const daysAgo = 90 + index % 40;
      return {
        id: `demo-own-bulk-${index + 1}`,
        title: `${colour} ${category === "fabric" ? "Fabric Lot" : category[0].toUpperCase() + category.slice(1)} ${index + 1}`,
        category,
        colour,
        fabric: category === "saree" ? "Silk" : "Mixed",
        supplierId,
        qty: 3 + index % 8,
        rate: category === "fabric" ? 700 + index * 20 : 1800 + index * 120,
        daysAgo
      };
    })
  ];
  for (const sku of extraSkus) {
    const received = daysAgoIso(sku.daysAgo, asOf);
    const masterId = `im-${sku.id}`;
    itemMasters.push({
      id: masterId,
      business_id: "grp-generic",
      item_name: sku.title,
      business_item_code: sku.id.toUpperCase().replace(/DEMO-OWN-/, "CH-"),
      barcode: null,
      item_type: sku.category,
      category: sku.category,
      supplier_id: sku.supplierId,
      supplier_name: parties.find((p) => p.id === sku.supplierId)?.name || "Rajesh Textiles",
      default_unit: sku.category === "fabric" ? "mtr" : "pcs",
      default_rate: sku.rate,
      last_purchase_rate: sku.rate,
      last_purchase_date: received.slice(0, 10),
      current_stock_quantity: sku.qty,
      reorderable: true,
      fabric: sku.fabric,
      colour: sku.colour,
      status: "active",
      created_at: received,
      updated_at: received
    });
    products.push({
      id: sku.id,
      title: sku.title,
      product_type: sku.category,
      category: sku.category,
      status: "in_stock",
      origin_entity_id: "ent-advayam",
      current_entity_id: "ent-palki",
      current_location_id: "loc-palki-floor",
      item_master_id: masterId,
      supplier_id: sku.supplierId,
      supplier_code: "RJ",
      business_product_code: sku.id.toUpperCase().replace(/DEMO-OWN-/, "CH-"),
      barcode_value: sku.id,
      code_generation_status: "generated",
      created_at: received,
      updated_at: received,
      color_note: sku.colour,
      price_band: "demo"
    });
    inventoryUnits.push({
      id: `unit-${sku.id}`,
      product_id: sku.id,
      company_entity_id: "ent-palki",
      location_id: "loc-palki-floor",
      sku: sku.id,
      quantity: sku.qty,
      status: "in_stock",
      cost_price: sku.rate,
      selling_price: Math.round(sku.rate * 1.45),
      received_date: received.slice(0, 10),
      created_at: received
    });
    movements.push({
      id: `mov-${sku.id}`,
      product_id: sku.id,
      from_entity_id: "ent-advayam",
      to_entity_id: "ent-palki",
      from_location_id: "loc-adv-godown",
      to_location_id: "loc-palki-floor",
      movement_type: "inward",
      quantity: sku.qty,
      reason: "Owner demo inward",
      authorized_by: "u-owner",
      created_at: received
    });
  }
  const fastPastels = extraSkus.filter((sku) => /pastel|ivory|peach|lilac|cream/i.test(sku.colour)).slice(0, 3);
  fastPastels.forEach((sku, index) => {
    const saleId = `demo-sale-pastel-${index}`;
    const saleDate = daysAgoIso(10 + index, asOf).slice(0, 10);
    saleEntries.push({
      id: saleId,
      company_entity_id: "ent-palki",
      customer_id: "cust-sharma",
      customer_passport_id: "cp-cust-sharma",
      salesperson_id: "u-sales",
      invoice_number: `PK-D${100 + index}`,
      sale_date: saleDate,
      subtotal: sku.rate * 2,
      discount_total: 0,
      tax_total: 0,
      total: sku.rate * 2,
      status: "confirmed",
      created_at: `${saleDate}T10:00:00.000Z`
    });
    saleLines.push({
      id: `demo-sl-${index}`,
      sale_entry_id: saleId,
      product_id: sku.id,
      quantity: 2,
      selling_price: sku.rate,
      discount: 0,
      hsn_code: "5407",
      gst_rate: 5,
      line_total: sku.rate * 2
    });
  });
  const jobs = Array.from({ length: 8 }).map((_, index) => ({
    id: `demo-job-overdue-${index + 1}`,
    product_id: extraSkus[index % extraSkus.length].id,
    stage: "karigar",
    assigned_party_id: index % 2 === 0 ? "party-karigar" : "party-tailor",
    instructions_text: "Owner demo overdue job",
    due_date: daysAgoIso(16 + index % 10, asOf).slice(0, 10),
    status: "in_progress",
    quoted_rate: 2e3,
    agreed_rate: 2e3,
    created_by: "u-production",
    created_at: daysAgoIso(30, asOf)
  }));
  const jobIssueSlips = jobs.map((job, index) => ({
    id: `demo-jis-${index + 1}`,
    job_id: job.id,
    slip_number: `JIS-D-${index + 1}`,
    issued_to_party_id: job.assigned_party_id,
    product_id: job.product_id,
    quantity: 2 + index % 3,
    instructions: "Owner demo issue",
    expected_return_date: job.due_date,
    issued_by: "u-warehouse",
    issue_date: daysAgoIso(25, asOf).slice(0, 10),
    created_at: daysAgoIso(25, asOf)
  }));
  const purchases = [
    {
      id: "demo-pur-ageing-1",
      company_entity_id: "ent-advayam",
      supplier_id: "party-supplier",
      invoice_number: "RT-DEMO-90",
      invoice_date: daysAgoIso(120, asOf).slice(0, 10),
      gstin_supplier: "07AAACR1111A1Z5",
      gstin_buyer: "07AADCA1111A1Z1",
      hsn_summary: {},
      subtotal: 28e4,
      tax_total: 33600,
      total: 313600,
      status: "confirmed",
      created_by: "u-warehouse",
      created_at: daysAgoIso(120, asOf)
    },
    {
      id: "demo-pur-ageing-2",
      company_entity_id: "ent-advayam",
      supplier_id: "party-meera-fabrics",
      invoice_number: "MF-DEMO-44",
      invoice_date: daysAgoIso(100, asOf).slice(0, 10),
      gstin_supplier: null,
      gstin_buyer: "07AADCA1111A1Z1",
      hsn_summary: {},
      subtotal: 12e4,
      tax_total: 14400,
      total: 134400,
      status: "confirmed",
      created_by: "u-warehouse",
      created_at: daysAgoIso(100, asOf)
    }
  ];
  return {
    products,
    inventoryUnits,
    itemMasters,
    movements,
    saleEntries,
    saleLines,
    jobs,
    jobIssueSlips,
    parties,
    purchases,
    purchaseLines: [],
    customerPassports: [],
    media
  };
}

// lib/owner/ask.ts
function answerOwnerQuestion(input, question, opts) {
  const q = question.trim().toLowerCase();
  const ctx = buildOwnerAskContext(input, opts?.insightId);
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const ageing = getInventoryAgeing(input, 90);
  const page = opts?.pageContext;
  const pushback = /(wedding|season|lead time|you're ignoring|you are ignoring|disagree|wrong)/i.test(question);
  if (pushback) {
    return {
      id: `ask-${Date.now()}`,
      role: "satvaseekr",
      text: "Understood \u2014 that changes how we should weigh the risk. Satvaseekr has not verified seasonal demand or supplier lead times unless those facts are stored in your records. I can keep the calculated numbers as-is and treat your note as owner business context.",
      followUps: ["Show the calculated ageing facts again", "What actions are still available?"],
      createdAt: now
    };
  }
  if (page?.productId || /this (product|item|stock)|hasn't this moved|has not moved/i.test(q)) {
    const productId = page?.productId || ageing.products[0]?.productId;
    const row = ageing.products.find((p) => p.productId === productId);
    if (!row && page?.productId) return { id: `ask-${Date.now()}`, role: "satvaseekr", text: "This selected product is not in the current 90+ day ageing results. Open its Product Passport to inspect stock and movement history.", references: [{ type: "product", id: page.productId, label: input.products.find((p) => p.id === page.productId)?.title || "Selected product" }], createdAt: now };
    if (row) {
      return {
        id: `ask-${Date.now()}`,
        role: "satvaseekr",
        text: [
          `${row.title} (${row.code}) has ${row.quantity} ${row.unit} on hand worth ${formatOwnerInr(row.value, { compact: false })}.`,
          `No recorded movement for ${row.daysAged} days.`,
          `Category: ${row.category}. Supplier: ${row.supplierName}.`,
          "These are associations from purchase and movement records \u2014 not an external demand forecast."
        ].join(" "),
        references: [
          { type: "product", id: row.productId, label: row.title, href: `/products/${row.productId}` },
          row.supplierId ? { type: "supplier", id: row.supplierId, label: row.supplierName } : null
        ].filter(Boolean),
        suggested_actions: [
          {
            id: "transfer",
            label: "Create transfer",
            href: `/transfer?from=owner&productIds=${encodeURIComponent(row.productId)}`,
            supported: true
          },
          {
            id: "view-ageing",
            label: "View ageing items",
            href: "/owner/inventory/ageing?days=90",
            supported: true
          }
        ],
        followUps: ["What should I do?", "Show similar products selling faster"],
        createdAt: now
      };
    }
  }
  if (/not moving|ageing|slow|why.*stock|inventory|what should i do/i.test(q) || page?.domain === "inventory") {
    const topProducts = ageing.products.slice(0, 5);
    const lines = [
      `Based on inventory and movement records:`,
      `\u2022 ${formatOwnerInr(ctx.inventoryAgeingValue)} across ${ctx.ageingProducts} products (${ctx.ageingPieces} pcs) has not moved in 90+ days`,
      ctx.topCategory ? `\u2022 ${ctx.topCategory.name} account for ${formatOwnerPct(ctx.topCategory.percentage)} of that ageing value` : null,
      ctx.topSupplier ? `\u2022 ${ctx.topSupplier.name} is linked to ${formatOwnerPct(ctx.topSupplier.percentage)} of ageing value` : null
    ].filter(Boolean);
    return {
      id: `ask-${Date.now()}`,
      role: "satvaseekr",
      text: lines.join("\n"),
      references: topProducts.map((p) => ({
        type: "product",
        id: p.productId,
        label: p.title,
        href: `/products/${p.productId}`
      })),
      suggested_actions: [
        {
          id: "view-items",
          label: "View ageing products",
          href: "/owner/inventory/items?days=90",
          supported: true
        },
        {
          id: "transfer",
          label: "Create transfer",
          href: `/transfer?from=owner&productIds=${encodeURIComponent(topProducts.slice(0, 4).map((p) => p.productId).join(","))}`,
          supported: true
        },
        {
          id: "report",
          label: "Open ageing report",
          href: "/owner/reports/inventory_ageing",
          supported: true
        }
      ],
      followUps: ["Should I discount these?", "Show similar products selling faster", "How much capital is tied up here?"],
      createdAt: now
    };
  }
  if (/customer|bought|mrs |sharma|show her/i.test(q) || page?.domain === "customers" || page?.customerId) {
    const customerId = page?.customerId;
    const passport = customerId ? input.customerPassports.find((c) => c.id === customerId || c.customer_id === customerId) : input.customerPassports[0];
    const sales = passport || customerId ? getCustomerSales(input, passport?.id || customerId) : [];
    const lines = passport ? [
      `${passport.display_name}: ${sales.length} recorded sale(s), total ${formatOwnerInr(sales.reduce((sum, s) => sum + (Number(s.total) || 0), 0), { compact: false })}.`,
      passport.preferred_categories?.length ? `Preferred categories on file: ${passport.preferred_categories.join(", ")}.` : "No preference fields beyond purchase history are recorded yet."
    ] : ["No customer passport data is available yet."];
    return {
      id: `ask-${Date.now()}`,
      role: "satvaseekr",
      text: lines.join(" "),
      references: passport ? [{ type: "customer", id: passport.id, label: passport.display_name, href: `/sales/customers/${passport.id}` }] : [],
      followUps: ["What has she bought before?", "Open customer passport"],
      createdAt: now
    };
  }
  if (/overdue|jobs|production/i.test(q) || page?.domain === "production") {
    const overdue = getOverdueJobs(input);
    return {
      id: `ask-${Date.now()}`,
      role: "satvaseekr",
      text: overdue.length ? `${overdue.length} open jobs are past due. Largest concentration is with ${overdue[0]?.partyName || "external workers"}.` : "No overdue production jobs are calculated from current due dates.",
      references: overdue.slice(0, 5).map((job) => ({
        type: "job",
        id: job.id,
        label: job.productTitle
      })),
      suggested_actions: [
        { id: "prod", label: "Open production", href: "/production", supported: true },
        { id: "report", label: "Job ageing report", href: "/owner/reports/production_ageing", supported: true }
      ],
      createdAt: now
    };
  }
  if (/discount/i.test(q)) {
    return {
      id: `ask-${Date.now()}`,
      role: "satvaseekr",
      text: "Discount campaigns are not executable from Owner yet. You can transfer stock, review suppliers, or open customer records from supported actions.",
      suggested_actions: [
        { id: "transfer", label: "Create transfer", href: "/transfer?from=owner", supported: true }
      ],
      createdAt: now
    };
  }
  return {
    id: `ask-${Date.now()}`,
    role: "satvaseekr",
    text: [
      "I can explain facts Satvaseekr has calculated from purchases, inventory, sales, and production.",
      ctx.ageingProducts ? `Right now, ${formatOwnerInr(ctx.inventoryAgeingValue)} is in 90+ day ageing stock across ${ctx.ageingProducts} products.` : "Inventory ageing will appear once purchases, transfers, and sales build movement history.",
      page?.domain ? `Current page context: ${page.domain}.` : null
    ].filter(Boolean).join(" "),
    followUps: ["Why is inventory ageing?", "Which jobs are overdue?", "What is selling fastest?"],
    createdAt: now
  };
}

// lib/owner/reports.ts
var OWNER_REPORTS = [
  {
    key: "inventory_ageing",
    domain: "inventory",
    title: "Inventory ageing",
    description: "Stock with no recorded movement by age bucket",
    filters: ["ageing", "category", "supplier", "location"],
    visualizationType: "table",
    exportable: true,
    href: "/owner/reports/inventory_ageing"
  },
  {
    key: "inventory_by_category",
    domain: "inventory",
    title: "Stock by category",
    filters: ["category", "location"],
    visualizationType: "bars",
    exportable: true,
    href: "/owner/reports/inventory_by_category"
  },
  {
    key: "inventory_by_supplier",
    domain: "inventory",
    title: "Supplier concentration",
    filters: ["supplier", "ageing"],
    visualizationType: "bars",
    exportable: true,
    href: "/owner/reports/inventory_by_supplier"
  },
  {
    key: "sales_by_category",
    domain: "sales",
    title: "Sales by category",
    filters: ["date_range", "category"],
    visualizationType: "bars",
    exportable: true,
    href: "/owner/reports/sales_by_category"
  },
  {
    key: "sales_by_product",
    domain: "sales",
    title: "Sales by product",
    filters: ["date_range", "category"],
    visualizationType: "table",
    exportable: true,
    href: "/owner/reports/sales_by_product"
  },
  {
    key: "sales_by_customer",
    domain: "sales",
    title: "Sales by customer",
    filters: ["date_range", "customer"],
    visualizationType: "table",
    exportable: true,
    href: "/owner/reports/sales_by_customer"
  },
  {
    key: "production_ageing",
    domain: "production",
    title: "Job ageing",
    filters: ["worker"],
    visualizationType: "table",
    exportable: true,
    href: "/owner/reports/production_ageing"
  },
  {
    key: "production_by_worker",
    domain: "production",
    title: "By external worker",
    filters: ["worker"],
    visualizationType: "table",
    exportable: true,
    href: "/owner/reports/production_by_worker"
  },
  {
    key: "customer_purchase_value",
    domain: "customers",
    title: "Customer value",
    filters: ["date_range", "customer"],
    visualizationType: "table",
    exportable: true,
    href: "/owner/reports/customer_purchase_value"
  },
  {
    key: "supplier_purchase_value",
    domain: "suppliers",
    title: "Purchases by supplier",
    filters: ["date_range", "supplier"],
    visualizationType: "bars",
    exportable: true,
    href: "/owner/reports/supplier_purchase_value"
  },
  {
    key: "supplier_ageing_stock",
    domain: "suppliers",
    title: "Ageing stock by supplier",
    filters: ["supplier", "ageing"],
    visualizationType: "table",
    exportable: true,
    href: "/owner/reports/supplier_ageing_stock"
  }
];
function getReportByKey(key) {
  return OWNER_REPORTS.find((report) => report.key === key) || null;
}

// scripts/owner-analytics-tests.ts
function baseInput(asOf = /* @__PURE__ */ new Date("2026-09-21T12:00:00.000Z")) {
  return {
    businessId: "grp-generic",
    products: [],
    inventoryUnits: [],
    movements: [],
    itemMasters: [],
    parties: [],
    saleEntries: [],
    saleLines: [],
    purchases: [],
    purchaseLines: [],
    jobs: [],
    jobIssueSlips: [],
    customerPassports: [],
    asOf
  };
}
function run() {
  import_strict.default.equal(formatOwnerInr(42e4), "\u20B94.2L");
  import_strict.default.ok(OWNER_REPORTS.length >= 8);
  import_strict.default.ok(getReportByKey("inventory_ageing"));
  const demo = seedOwnerAnalyticsDemoData(/* @__PURE__ */ new Date("2026-09-21T12:00:00.000Z"));
  const demoInput = {
    ...baseInput(),
    products: demo.products,
    inventoryUnits: demo.inventoryUnits,
    movements: demo.movements,
    itemMasters: demo.itemMasters,
    parties: [
      { id: "party-supplier", name: "Rajesh Textiles", party_type: "supplier", phone: "", notes: "", created_at: "" },
      { id: "party-karigar", name: "Ramesh Karigar", party_type: "karigar", phone: "", notes: "", created_at: "" },
      ...demo.parties
    ],
    saleEntries: demo.saleEntries,
    saleLines: demo.saleLines,
    purchases: [
      ...demo.purchases,
      {
        id: "bad-pur",
        company_entity_id: "ent-advayam",
        supplier_id: "party-karigar",
        invoice_number: "X",
        invoice_date: "2026-01-01",
        gstin_supplier: null,
        gstin_buyer: null,
        hsn_summary: {},
        subtotal: 5e4,
        tax_total: 0,
        total: 5e4,
        status: "confirmed",
        created_by: "u-warehouse",
        created_at: "2026-01-01T00:00:00.000Z"
      }
    ],
    jobs: demo.jobs,
    jobIssueSlips: demo.jobIssueSlips
  };
  const ageing = getInventoryAgeing(demoInput, 90);
  import_strict.default.ok(ageing.productCount >= 10);
  const closedOnly = { ...demoInput, jobs: demoInput.jobs.map((j) => ({ ...j, status: "returned", completed_at: null })) };
  import_strict.default.equal(getProductionSummary(closedOnly).openJobs, 0, "returned jobs without completed_at stay closed");
  import_strict.default.equal(getProductionSummary(closedOnly).overdueJobs, getOverdueJobs(closedOnly).length);
  const slipDue = { ...demoInput, jobs: demoInput.jobs.map((j) => ({ ...j, due_date: null })), jobIssueSlips: demoInput.jobIssueSlips.map((s) => ({ ...s, expected_return_date: "2026-09-01" })) };
  import_strict.default.equal(getProductionSummary(slipDue).overdueJobs, getOverdueJobs(slipDue).length, "metrics and rows use the same slip due date");
  import_strict.default.ok(getOverdueJobs(slipDue).length > 0);
  const drafts = { ...demoInput, saleEntries: demoInput.saleEntries.map((s) => ({ ...s, status: "draft" })) };
  import_strict.default.equal(getSalesSummary(drafts).monthTotal, 0, "drafts do not count as confirmed sales");
  import_strict.default.equal(getCustomerSummary(drafts).topByValue.length, 0);
  import_strict.default.equal(getBusinessToday(demoInput).salesTotal, getSalesSummary(demoInput).todayTotal, "Today never displays a monthly total");
  const customerSales = getCustomerSales(demoInput, demoInput.saleEntries[0].customer_id);
  import_strict.default.ok(customerSales.every((s) => s.status === "confirmed"));
  import_strict.default.equal(getCustomerSales({ ...demoInput, saleEntries: [{ ...demoInput.saleEntries[0], customer_id: null, customer_passport_id: null }] }, "missing").length, 0, "missing IDs cannot match anonymous customers");
  const mappedProduct = demoInput.products[0];
  const sourceInput = { ...demoInput, products: [{ ...mappedProduct, supplier_id: "party-karigar" }], purchases: [{ ...demoInput.purchases[0], id: "purchase-source", supplier_id: "party-supplier", status: "confirmed" }], purchaseLines: [{ id: "source-line", product_id: mappedProduct.id, purchase_entry_id: "purchase-source" }] };
  import_strict.default.equal(getProductSupplier(sourceInput, sourceInput.products[0])?.id, "party-supplier", "purchase source takes priority over production assignment");
  import_strict.default.equal(getProductSupplier({ ...sourceInput, purchases: [], purchaseLines: [] }, sourceInput.products[0]), null, "karigar cannot become a purchase supplier");
  const supplierConc = getSupplierPurchaseConcentration(demoInput);
  import_strict.default.ok(supplierConc.every((row) => row.id !== "party-karigar"), "karigar must not appear in supplier purchase concentration");
  const insights = buildOwnerInsights(demoInput);
  import_strict.default.ok(insights.find((i) => i.id === "insight-inventory-ageing-90"));
  const explanation = buildInsightExplanation(demoInput, "insight-inventory-ageing-90");
  import_strict.default.ok(explanation);
  import_strict.default.ok(explanation.caveats.some((c) => /associated/i.test(c)));
  const ask = answerOwnerQuestion(demoInput, "Why is this stock not moving?", {
    pageContext: { domain: "inventory", route: "/owner/inventory" }
  });
  import_strict.default.equal(ask.role, "satvaseekr");
  import_strict.default.ok((ask.references?.length || 0) > 0 || (ask.suggested_actions?.length || 0) > 0);
  const productAsk = answerOwnerQuestion(demoInput, "Why hasn't this moved?", {
    pageContext: { productId: ageing.products[0]?.productId, domain: "inventory" }
  });
  import_strict.default.ok(productAsk.references?.some((r) => r.type === "product"));
  console.log(JSON.stringify({
    ok: true,
    ageingProducts: ageing.productCount,
    reports: OWNER_REPORTS.length,
    supplierRows: supplierConc.length,
    askRefs: ask.references?.length || 0
  }, null, 2));
}
run();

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

// scripts/validate-demo-oracle.ts
var import_strict = __toESM(require("node:assert/strict"));

// lib/owner/format.ts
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

// lib/demo/synthetic-tenant.ts
var SYNTHETIC_DEMO_BUSINESS_ID = "demo-palki-2026";
var SYNTHETIC_DEMO_ENTITY_ID = "ent-demo-palki-2026";
var SYNTHETIC_DEMO_AS_OF = "2026-09-22";
function isSyntheticDemoBusinessId(id) {
  return id === SYNTHETIC_DEMO_BUSINESS_ID;
}
function assertSyntheticDemoTenant(businessId, operation) {
  if (!isSyntheticDemoBusinessId(businessId)) {
    throw new Error(
      `Refused ${operation}: only the synthetic demo organization (${SYNTHETIC_DEMO_BUSINESS_ID}) may be seeded or reset. Real merchant tenants are protected.`
    );
  }
}

// satvaseekr_demo_seed/satvaseekr_synthetic_demo.json
var satvaseekr_synthetic_demo_default = {
  meta: {
    dataset: "Satvaseekr Synthetic End-to-End Demo",
    version: 1,
    generated_for: "owner and worker workspace QA",
    as_of: "2026-09-22",
    business_id: "demo-palki-2026",
    synthetic_data_only: true,
    notes: [
      "All names and transaction data are fictional demonstration fixtures.",
      "This fixture is schema-neutral; map it to the real database via app services/migrations.",
      "Tax rates are illustrative and are NOT tax advice or validated GST treatment.",
      "Opening balance is generated by purchase receipts, never by separately writing stock.",
      "Inventory ageing is measured from receipt date of unsold stock batches, not transfer timestamp.",
      "External workers are distinct entities from purchase suppliers.",
      "Do not enable demo fixtures in real tenant or count them in live analytics."
    ]
  },
  business: {
    id: "demo-palki-2026",
    name: "Palki | Synthetic Demo",
    currency: "INR",
    as_of: "2026-09-22",
    is_demo: true,
    description: "Synthetic fixtures only; not Palki financial or operating data."
  },
  locations: [
    {
      id: "LOC-MAIN",
      name: "Main Godown",
      type: "godown"
    },
    {
      id: "LOC-STORE",
      name: "Main Store Floor",
      type: "store"
    },
    {
      id: "LOC-DISPLAY",
      name: "Display Area",
      type: "display"
    },
    {
      id: "LOC-RETURNS",
      name: "Returns & Inspection",
      type: "quarantine"
    }
  ],
  suppliers: [
    {
      id: "DEMO-SUP-0001",
      name: "Rajesh Textiles",
      supplier_code: "RT",
      city: "Jaipur",
      entity_role: "purchase_supplier",
      is_synthetic: true
    },
    {
      id: "DEMO-SUP-0002",
      name: "Meera Fabrics",
      supplier_code: "MF",
      city: "Surat",
      entity_role: "purchase_supplier",
      is_synthetic: true
    },
    {
      id: "DEMO-SUP-0003",
      name: "Shivam Silks",
      supplier_code: "SS",
      city: "Varanasi",
      entity_role: "purchase_supplier",
      is_synthetic: true
    },
    {
      id: "DEMO-SUP-0004",
      name: "Aarohi Weaves",
      supplier_code: "AW",
      city: "Kolkata",
      entity_role: "purchase_supplier",
      is_synthetic: true
    },
    {
      id: "DEMO-SUP-0005",
      name: "Kamla Textiles",
      supplier_code: "KT",
      city: "Jaipur",
      entity_role: "purchase_supplier",
      is_synthetic: true
    },
    {
      id: "DEMO-SUP-0006",
      name: "Banaras Heritage",
      supplier_code: "BH",
      city: "Varanasi",
      entity_role: "purchase_supplier",
      is_synthetic: true
    },
    {
      id: "DEMO-SUP-0007",
      name: "Nirmaan Fabrics",
      supplier_code: "NF",
      city: "Surat",
      entity_role: "purchase_supplier",
      is_synthetic: true
    },
    {
      id: "DEMO-SUP-0008",
      name: "Vastra House",
      supplier_code: "VH",
      city: "Mumbai",
      entity_role: "purchase_supplier",
      is_synthetic: true
    },
    {
      id: "DEMO-SUP-0009",
      name: "Riwaayat Traders",
      supplier_code: "RW",
      city: "Delhi",
      entity_role: "purchase_supplier",
      is_synthetic: true
    },
    {
      id: "DEMO-SUP-0010",
      name: "Saanjh Textiles",
      supplier_code: "ST",
      city: "Ahmedabad",
      entity_role: "purchase_supplier",
      is_synthetic: true
    }
  ],
  external_workers: [
    {
      id: "DEMO-WRK-0001",
      name: "Ramesh Karigar",
      primary_work: "Embroidery",
      entity_role: "external_worker",
      is_synthetic: true
    },
    {
      id: "DEMO-WRK-0002",
      name: "Mehta Tailors",
      primary_work: "Stitching",
      entity_role: "external_worker",
      is_synthetic: true
    },
    {
      id: "DEMO-WRK-0003",
      name: "Nisha Dyers",
      primary_work: "Dyeing",
      entity_role: "external_worker",
      is_synthetic: true
    },
    {
      id: "DEMO-WRK-0004",
      name: "Ansari Embroidery",
      primary_work: "Zardozi",
      entity_role: "external_worker",
      is_synthetic: true
    },
    {
      id: "DEMO-WRK-0005",
      name: "Nandini Stitching",
      primary_work: "Blouse stitching",
      entity_role: "external_worker",
      is_synthetic: true
    },
    {
      id: "DEMO-WRK-0006",
      name: "Sahil Finishing",
      primary_work: "Finishing",
      entity_role: "external_worker",
      is_synthetic: true
    },
    {
      id: "DEMO-WRK-0007",
      name: "Asha Atelier",
      primary_work: "Alterations",
      entity_role: "external_worker",
      is_synthetic: true
    },
    {
      id: "DEMO-WRK-0008",
      name: "Zoya Beadwork",
      primary_work: "Beadwork",
      entity_role: "external_worker",
      is_synthetic: true
    }
  ],
  customers: [
    {
      id: "DEMO-CUS-0001",
      name: "Priya Kapoor",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0002",
      name: "Ananya Rao",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0003",
      name: "Ritika Mishra",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0004",
      name: "Neha Iyer",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0005",
      name: "Sonal Singh",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0006",
      name: "Kavita Sen",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0007",
      name: "Rhea Malhotra",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0008",
      name: "Aditi Sethi",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0009",
      name: "Simran Verma",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0010",
      name: "Meera Jain",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0011",
      name: "Tara Gupta",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0012",
      name: "Nisha Sharma",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0013",
      name: "Riya Shah",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0014",
      name: "Rashmi Agarwal",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0015",
      name: "Pooja Mehta",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0016",
      name: "Isha Bansal",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0017",
      name: "Anika Khanna",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0018",
      name: "Tanvi Desai",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0019",
      name: "Diya Kumar",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0020",
      name: "Sana Patel",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0021",
      name: "Leena Kapoor",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0022",
      name: "Avni Rao",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0023",
      name: "Ayesha Mishra",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0024",
      name: "Arushi Iyer",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0025",
      name: "Nandita Singh",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0026",
      name: "Swati Sen",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0027",
      name: "Mira Malhotra",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0028",
      name: "Shreya Sethi",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0029",
      name: "Manya Verma",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0030",
      name: "Sakshi Jain",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0031",
      name: "Pari Gupta",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0032",
      name: "Jiya Sharma",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0033",
      name: "Shalini Shah",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0034",
      name: "Aparna Agarwal",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0035",
      name: "Seema Mehta",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0036",
      name: "Mansi Bansal",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0037",
      name: "Aarohi Khanna",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0038",
      name: "Ishita Desai",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0039",
      name: "Riddhi Kumar",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0040",
      name: "Kriti Patel",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0041",
      name: "Nidhi Kapoor",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0042",
      name: "Vani Rao",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0043",
      name: "Zoya Mishra",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0044",
      name: "Prisha Iyer",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0045",
      name: "Suhana Singh",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0046",
      name: "Yamini Sen",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0047",
      name: "Akshara Malhotra",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0048",
      name: "Madhuri Sethi",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0049",
      name: "Devika Verma",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0050",
      name: "Pallavi Jain",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0051",
      name: "Gauri Gupta",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0052",
      name: "Anusha Sharma",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0053",
      name: "Roshni Shah",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0054",
      name: "Kiara Agarwal",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0055",
      name: "Amrita Mehta",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0056",
      name: "Sneha Bansal",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0057",
      name: "Anjali Khanna",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0058",
      name: "Madhavi Desai",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0059",
      name: "Shivani Kumar",
      source: "demo",
      is_synthetic: true
    },
    {
      id: "DEMO-CUS-0060",
      name: "Sonalika Patel",
      source: "demo",
      is_synthetic: true
    }
  ],
  item_master: [
    {
      id: "DEMO-ITM-0001",
      name: "Emerald Zari Dupatta",
      internal_code: "PK-DUP-0001",
      supplier_id: "DEMO-SUP-0008",
      supplier_item_code: "VH-DUP-001",
      category: "Dupatta",
      material: "Chiffon",
      color: "Emerald",
      design_style: "Zari",
      unit: "pcs",
      purchase_rate_inr: 1400,
      suggested_sale_rate_inr: 3e3,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0002",
      name: "Navy Embroidered Blouse",
      internal_code: "PK-BLO-0002",
      supplier_id: "DEMO-SUP-0004",
      supplier_item_code: "AW-BLO-002",
      category: "Blouse",
      material: "Cotton",
      color: "Navy",
      design_style: "Embroidered",
      unit: "pcs",
      purchase_rate_inr: 5500,
      suggested_sale_rate_inr: 12450,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0003",
      name: "Navy Gota Dupatta",
      internal_code: "PK-DUP-0003",
      supplier_id: "DEMO-SUP-0004",
      supplier_item_code: "AW-DUP-003",
      category: "Dupatta",
      material: "Cotton Silk",
      color: "Navy",
      design_style: "Gota",
      unit: "pcs",
      purchase_rate_inr: 3100,
      suggested_sale_rate_inr: 5900,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0004",
      name: "Emerald Gota Dupatta",
      internal_code: "PK-DUP-0004",
      supplier_id: "DEMO-SUP-0010",
      supplier_item_code: "ST-DUP-004",
      category: "Dupatta",
      material: "Cotton Silk",
      color: "Emerald",
      design_style: "Gota",
      unit: "pcs",
      purchase_rate_inr: 1700,
      suggested_sale_rate_inr: 3e3,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0005",
      name: "Lilac Lotus Blouse",
      internal_code: "PK-BLO-0005",
      supplier_id: "DEMO-SUP-0008",
      supplier_item_code: "VH-BLO-005",
      category: "Blouse",
      material: "Cotton",
      color: "Lilac",
      design_style: "Lotus",
      unit: "pcs",
      purchase_rate_inr: 3600,
      suggested_sale_rate_inr: 7800,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0006",
      name: "Cream Gota Dupatta",
      internal_code: "PK-DUP-0006",
      supplier_id: "DEMO-SUP-0010",
      supplier_item_code: "ST-DUP-006",
      category: "Dupatta",
      material: "Silk",
      color: "Cream",
      design_style: "Gota",
      unit: "pcs",
      purchase_rate_inr: 3500,
      suggested_sale_rate_inr: 7150,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0007",
      name: "Beige Embroidered Lehenga",
      internal_code: "PK-LEH-0007",
      supplier_id: "DEMO-SUP-0005",
      supplier_item_code: "KT-LEH-007",
      category: "Lehenga",
      material: "Organza",
      color: "Beige",
      design_style: "Embroidered",
      unit: "pcs",
      purchase_rate_inr: 11500,
      suggested_sale_rate_inr: 27150,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0008",
      name: "Lilac Embroidered Kurta",
      internal_code: "PK-KUR-0008",
      supplier_id: "DEMO-SUP-0001",
      supplier_item_code: "RT-KUR-008",
      category: "Kurta",
      material: "Silk",
      color: "Lilac",
      design_style: "Embroidered",
      unit: "pcs",
      purchase_rate_inr: 3200,
      suggested_sale_rate_inr: 6100,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0009",
      name: "Ivory Handwoven Saree",
      internal_code: "PK-SAR-0009",
      supplier_id: "DEMO-SUP-0006",
      supplier_item_code: "BH-SAR-009",
      category: "Saree",
      material: "Organza",
      color: "Ivory",
      design_style: "Handwoven",
      unit: "pcs",
      purchase_rate_inr: 9e3,
      suggested_sale_rate_inr: 18800,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0010",
      name: "Teal Chanderi Fabric",
      internal_code: "PK-FAB-0010",
      supplier_id: "DEMO-SUP-0007",
      supplier_item_code: "NF-FAB-010",
      category: "Fabric",
      material: "Chanderi",
      color: "Teal",
      design_style: "Plain",
      unit: "mtr",
      purchase_rate_inr: 1700,
      suggested_sale_rate_inr: 3350,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0011",
      name: "Emerald Floral Lehenga",
      internal_code: "PK-LEH-0011",
      supplier_id: "DEMO-SUP-0005",
      supplier_item_code: "KT-LEH-011",
      category: "Lehenga",
      material: "Organza",
      color: "Emerald",
      design_style: "Floral",
      unit: "pcs",
      purchase_rate_inr: 22500,
      suggested_sale_rate_inr: 46500,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0012",
      name: "Pastel Pink Embroidered Lehenga",
      internal_code: "PK-LEH-0012",
      supplier_id: "DEMO-SUP-0006",
      supplier_item_code: "BH-LEH-012",
      category: "Lehenga",
      material: "Organza",
      color: "Pastel Pink",
      design_style: "Embroidered",
      unit: "pcs",
      purchase_rate_inr: 20500,
      suggested_sale_rate_inr: 48650,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0013",
      name: "Emerald Embroidered Blouse",
      internal_code: "PK-BLO-0013",
      supplier_id: "DEMO-SUP-0007",
      supplier_item_code: "NF-BLO-013",
      category: "Blouse",
      material: "Cotton",
      color: "Emerald",
      design_style: "Embroidered",
      unit: "pcs",
      purchase_rate_inr: 4e3,
      suggested_sale_rate_inr: 6750,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0014",
      name: "Navy Zari Saree",
      internal_code: "PK-SAR-0014",
      supplier_id: "DEMO-SUP-0005",
      supplier_item_code: "KT-SAR-014",
      category: "Saree",
      material: "Tussar",
      color: "Navy",
      design_style: "Zari",
      unit: "pcs",
      purchase_rate_inr: 5300,
      suggested_sale_rate_inr: 9400,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0015",
      name: "Red Zari Saree",
      internal_code: "PK-SAR-0015",
      supplier_id: "DEMO-SUP-0005",
      supplier_item_code: "KT-SAR-015",
      category: "Saree",
      material: "Banarasi Silk",
      color: "Red",
      design_style: "Zari",
      unit: "pcs",
      purchase_rate_inr: 13100,
      suggested_sale_rate_inr: 31e3,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0016",
      name: "Rose Embroidered Lehenga",
      internal_code: "PK-LEH-0016",
      supplier_id: "DEMO-SUP-0002",
      supplier_item_code: "MF-LEH-016",
      category: "Lehenga",
      material: "Net",
      color: "Rose",
      design_style: "Embroidered",
      unit: "pcs",
      purchase_rate_inr: 19400,
      suggested_sale_rate_inr: 37650,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0017",
      name: "Emerald Zari Blouse",
      internal_code: "PK-BLO-0017",
      supplier_id: "DEMO-SUP-0002",
      supplier_item_code: "MF-BLO-017",
      category: "Blouse",
      material: "Silk",
      color: "Emerald",
      design_style: "Zari",
      unit: "pcs",
      purchase_rate_inr: 2800,
      suggested_sale_rate_inr: 5200,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0018",
      name: "Mustard Floral Saree",
      internal_code: "PK-SAR-0018",
      supplier_id: "DEMO-SUP-0010",
      supplier_item_code: "ST-SAR-018",
      category: "Saree",
      material: "Organza",
      color: "Mustard",
      design_style: "Floral",
      unit: "pcs",
      purchase_rate_inr: 4700,
      suggested_sale_rate_inr: 8650,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0019",
      name: "Royal Blue Printed Saree",
      internal_code: "PK-SAR-0019",
      supplier_id: "DEMO-SUP-0010",
      supplier_item_code: "ST-SAR-019",
      category: "Saree",
      material: "Tussar",
      color: "Royal Blue",
      design_style: "Printed",
      unit: "pcs",
      purchase_rate_inr: 6600,
      suggested_sale_rate_inr: 15750,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0020",
      name: "Peach Festive Lehenga",
      internal_code: "PK-LEH-0020",
      supplier_id: "DEMO-SUP-0010",
      supplier_item_code: "ST-LEH-020",
      category: "Lehenga",
      material: "Organza",
      color: "Peach",
      design_style: "Festive",
      unit: "pcs",
      purchase_rate_inr: 19800,
      suggested_sale_rate_inr: 33150,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0021",
      name: "Royal Blue Embroidered Lehenga",
      internal_code: "PK-LEH-0021",
      supplier_id: "DEMO-SUP-0007",
      supplier_item_code: "NF-LEH-021",
      category: "Lehenga",
      material: "Silk",
      color: "Royal Blue",
      design_style: "Embroidered",
      unit: "pcs",
      purchase_rate_inr: 25600,
      suggested_sale_rate_inr: 41250,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0022",
      name: "Lavender Gota Dupatta",
      internal_code: "PK-DUP-0022",
      supplier_id: "DEMO-SUP-0007",
      supplier_item_code: "NF-DUP-022",
      category: "Dupatta",
      material: "Chiffon",
      color: "Lavender",
      design_style: "Gota",
      unit: "pcs",
      purchase_rate_inr: 3900,
      suggested_sale_rate_inr: 6100,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0023",
      name: "Lavender Festive Lehenga",
      internal_code: "PK-LEH-0023",
      supplier_id: "DEMO-SUP-0005",
      supplier_item_code: "KT-LEH-023",
      category: "Lehenga",
      material: "Organza",
      color: "Lavender",
      design_style: "Festive",
      unit: "pcs",
      purchase_rate_inr: 26100,
      suggested_sale_rate_inr: 46e3,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0024",
      name: "Mustard Zari Lehenga",
      internal_code: "PK-LEH-0024",
      supplier_id: "DEMO-SUP-0003",
      supplier_item_code: "SS-LEH-024",
      category: "Lehenga",
      material: "Georgette",
      color: "Mustard",
      design_style: "Zari",
      unit: "pcs",
      purchase_rate_inr: 16600,
      suggested_sale_rate_inr: 28900,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0025",
      name: "Peach Floral Saree",
      internal_code: "PK-SAR-0025",
      supplier_id: "DEMO-SUP-0008",
      supplier_item_code: "VH-SAR-025",
      category: "Saree",
      material: "Organza",
      color: "Peach",
      design_style: "Floral",
      unit: "pcs",
      purchase_rate_inr: 9400,
      suggested_sale_rate_inr: 21600,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0026",
      name: "Navy Floral Saree",
      internal_code: "PK-SAR-0026",
      supplier_id: "DEMO-SUP-0006",
      supplier_item_code: "BH-SAR-026",
      category: "Saree",
      material: "Organza",
      color: "Navy",
      design_style: "Floral",
      unit: "pcs",
      purchase_rate_inr: 9500,
      suggested_sale_rate_inr: 17700,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0027",
      name: "Mustard Cotton Fabric",
      internal_code: "PK-FAB-0027",
      supplier_id: "DEMO-SUP-0008",
      supplier_item_code: "VH-FAB-027",
      category: "Fabric",
      material: "Cotton",
      color: "Mustard",
      design_style: "Plain",
      unit: "mtr",
      purchase_rate_inr: 2500,
      suggested_sale_rate_inr: 4700,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0028",
      name: "Mint Embroidered Saree",
      internal_code: "PK-SAR-0028",
      supplier_id: "DEMO-SUP-0008",
      supplier_item_code: "VH-SAR-028",
      category: "Saree",
      material: "Chanderi",
      color: "Mint",
      design_style: "Embroidered",
      unit: "pcs",
      purchase_rate_inr: 7600,
      suggested_sale_rate_inr: 15550,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0029",
      name: "Lavender Embroidered Blouse",
      internal_code: "PK-BLO-0029",
      supplier_id: "DEMO-SUP-0009",
      supplier_item_code: "RW-BLO-029",
      category: "Blouse",
      material: "Cotton",
      color: "Lavender",
      design_style: "Embroidered",
      unit: "pcs",
      purchase_rate_inr: 3200,
      suggested_sale_rate_inr: 5100,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0030",
      name: "Beige Floral Saree",
      internal_code: "PK-SAR-0030",
      supplier_id: "DEMO-SUP-0009",
      supplier_item_code: "RW-SAR-030",
      category: "Saree",
      material: "Cotton Silk",
      color: "Beige",
      design_style: "Floral",
      unit: "pcs",
      purchase_rate_inr: 13900,
      suggested_sale_rate_inr: 32800,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0031",
      name: "Pastel Pink Bridal Lehenga",
      internal_code: "PK-LEH-0031",
      supplier_id: "DEMO-SUP-0010",
      supplier_item_code: "ST-LEH-031",
      category: "Lehenga",
      material: "Velvet",
      color: "Pastel Pink",
      design_style: "Bridal",
      unit: "pcs",
      purchase_rate_inr: 17700,
      suggested_sale_rate_inr: 38150,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0032",
      name: "Maroon Embroidered Fabric",
      internal_code: "PK-FAB-0032",
      supplier_id: "DEMO-SUP-0001",
      supplier_item_code: "RT-FAB-032",
      category: "Fabric",
      material: "Chanderi",
      color: "Maroon",
      design_style: "Embroidered",
      unit: "mtr",
      purchase_rate_inr: 700,
      suggested_sale_rate_inr: 1150,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0033",
      name: "Peach Handwoven Saree",
      internal_code: "PK-SAR-0033",
      supplier_id: "DEMO-SUP-0001",
      supplier_item_code: "RT-SAR-033",
      category: "Saree",
      material: "Cotton Silk",
      color: "Peach",
      design_style: "Handwoven",
      unit: "pcs",
      purchase_rate_inr: 7300,
      suggested_sale_rate_inr: 12950,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0034",
      name: "Mustard Embroidered Dupatta",
      internal_code: "PK-DUP-0034",
      supplier_id: "DEMO-SUP-0008",
      supplier_item_code: "VH-DUP-034",
      category: "Dupatta",
      material: "Cotton Silk",
      color: "Mustard",
      design_style: "Embroidered",
      unit: "pcs",
      purchase_rate_inr: 1600,
      suggested_sale_rate_inr: 2700,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0035",
      name: "Rose Zari Saree",
      internal_code: "PK-SAR-0035",
      supplier_id: "DEMO-SUP-0007",
      supplier_item_code: "NF-SAR-035",
      category: "Saree",
      material: "Cotton Silk",
      color: "Rose",
      design_style: "Zari",
      unit: "pcs",
      purchase_rate_inr: 8900,
      suggested_sale_rate_inr: 20700,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0036",
      name: "Pastel Pink Floral Saree",
      internal_code: "PK-SAR-0036",
      supplier_id: "DEMO-SUP-0002",
      supplier_item_code: "MF-SAR-036",
      category: "Saree",
      material: "Cotton Silk",
      color: "Pastel Pink",
      design_style: "Floral",
      unit: "pcs",
      purchase_rate_inr: 5300,
      suggested_sale_rate_inr: 11800,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0037",
      name: "Peach Embroidered Lehenga",
      internal_code: "PK-LEH-0037",
      supplier_id: "DEMO-SUP-0010",
      supplier_item_code: "ST-LEH-037",
      category: "Lehenga",
      material: "Silk",
      color: "Peach",
      design_style: "Embroidered",
      unit: "pcs",
      purchase_rate_inr: 16800,
      suggested_sale_rate_inr: 31150,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0038",
      name: "Sage Green Embroidered Kurta",
      internal_code: "PK-KUR-0038",
      supplier_id: "DEMO-SUP-0006",
      supplier_item_code: "BH-KUR-038",
      category: "Kurta",
      material: "Chanderi",
      color: "Sage Green",
      design_style: "Embroidered",
      unit: "pcs",
      purchase_rate_inr: 4300,
      suggested_sale_rate_inr: 9050,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0039",
      name: "Sage Green Embroidered Saree",
      internal_code: "PK-SAR-0039",
      supplier_id: "DEMO-SUP-0007",
      supplier_item_code: "NF-SAR-039",
      category: "Saree",
      material: "Banarasi Silk",
      color: "Sage Green",
      design_style: "Embroidered",
      unit: "pcs",
      purchase_rate_inr: 7800,
      suggested_sale_rate_inr: 12850,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0040",
      name: "Mint Zari Saree",
      internal_code: "PK-SAR-0040",
      supplier_id: "DEMO-SUP-0008",
      supplier_item_code: "VH-SAR-040",
      category: "Saree",
      material: "Chanderi",
      color: "Mint",
      design_style: "Zari",
      unit: "pcs",
      purchase_rate_inr: 4100,
      suggested_sale_rate_inr: 9200,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0041",
      name: "Emerald Printed Saree",
      internal_code: "PK-SAR-0041",
      supplier_id: "DEMO-SUP-0009",
      supplier_item_code: "RW-SAR-041",
      category: "Saree",
      material: "Cotton Silk",
      color: "Emerald",
      design_style: "Printed",
      unit: "pcs",
      purchase_rate_inr: 12700,
      suggested_sale_rate_inr: 27250,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0042",
      name: "Emerald Printed Saree",
      internal_code: "PK-SAR-0042",
      supplier_id: "DEMO-SUP-0006",
      supplier_item_code: "BH-SAR-042",
      category: "Saree",
      material: "Banarasi Silk",
      color: "Emerald",
      design_style: "Printed",
      unit: "pcs",
      purchase_rate_inr: 6300,
      suggested_sale_rate_inr: 9950,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0043",
      name: "Lilac Printed Fabric",
      internal_code: "PK-FAB-0043",
      supplier_id: "DEMO-SUP-0006",
      supplier_item_code: "BH-FAB-043",
      category: "Fabric",
      material: "Chanderi",
      color: "Lilac",
      design_style: "Printed",
      unit: "mtr",
      purchase_rate_inr: 1800,
      suggested_sale_rate_inr: 3350,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0044",
      name: "Red Floral Lehenga",
      internal_code: "PK-LEH-0044",
      supplier_id: "DEMO-SUP-0010",
      supplier_item_code: "ST-LEH-044",
      category: "Lehenga",
      material: "Net",
      color: "Red",
      design_style: "Floral",
      unit: "pcs",
      purchase_rate_inr: 12300,
      suggested_sale_rate_inr: 22800,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0045",
      name: "Red Festive Lehenga",
      internal_code: "PK-LEH-0045",
      supplier_id: "DEMO-SUP-0006",
      supplier_item_code: "BH-LEH-045",
      category: "Lehenga",
      material: "Net",
      color: "Red",
      design_style: "Festive",
      unit: "pcs",
      purchase_rate_inr: 27e3,
      suggested_sale_rate_inr: 53550,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0046",
      name: "Emerald Printed Dupatta",
      internal_code: "PK-DUP-0046",
      supplier_id: "DEMO-SUP-0009",
      supplier_item_code: "RW-DUP-046",
      category: "Dupatta",
      material: "Silk",
      color: "Emerald",
      design_style: "Printed",
      unit: "pcs",
      purchase_rate_inr: 4400,
      suggested_sale_rate_inr: 7750,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0047",
      name: "Navy Embroidered Lehenga",
      internal_code: "PK-LEH-0047",
      supplier_id: "DEMO-SUP-0008",
      supplier_item_code: "VH-LEH-047",
      category: "Lehenga",
      material: "Silk",
      color: "Navy",
      design_style: "Embroidered",
      unit: "pcs",
      purchase_rate_inr: 26200,
      suggested_sale_rate_inr: 50100,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0048",
      name: "Cream Festive Lehenga",
      internal_code: "PK-LEH-0048",
      supplier_id: "DEMO-SUP-0002",
      supplier_item_code: "MF-LEH-048",
      category: "Lehenga",
      material: "Georgette",
      color: "Cream",
      design_style: "Festive",
      unit: "pcs",
      purchase_rate_inr: 20200,
      suggested_sale_rate_inr: 35150,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0049",
      name: "Beige Floral Saree",
      internal_code: "PK-SAR-0049",
      supplier_id: "DEMO-SUP-0004",
      supplier_item_code: "AW-SAR-049",
      category: "Saree",
      material: "Chanderi",
      color: "Beige",
      design_style: "Floral",
      unit: "pcs",
      purchase_rate_inr: 5500,
      suggested_sale_rate_inr: 12350,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0050",
      name: "Lavender Printed Dupatta",
      internal_code: "PK-DUP-0050",
      supplier_id: "DEMO-SUP-0002",
      supplier_item_code: "MF-DUP-050",
      category: "Dupatta",
      material: "Silk",
      color: "Lavender",
      design_style: "Printed",
      unit: "pcs",
      purchase_rate_inr: 3200,
      suggested_sale_rate_inr: 7100,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0051",
      name: "Sage Green Festive Lehenga",
      internal_code: "PK-LEH-0051",
      supplier_id: "DEMO-SUP-0008",
      supplier_item_code: "VH-LEH-051",
      category: "Lehenga",
      material: "Silk",
      color: "Sage Green",
      design_style: "Festive",
      unit: "pcs",
      purchase_rate_inr: 22200,
      suggested_sale_rate_inr: 42750,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0052",
      name: "Emerald Embroidered Blouse",
      internal_code: "PK-BLO-0052",
      supplier_id: "DEMO-SUP-0007",
      supplier_item_code: "NF-BLO-052",
      category: "Blouse",
      material: "Brocade",
      color: "Emerald",
      design_style: "Embroidered",
      unit: "pcs",
      purchase_rate_inr: 4300,
      suggested_sale_rate_inr: 7e3,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0053",
      name: "Emerald Printed Saree",
      internal_code: "PK-SAR-0053",
      supplier_id: "DEMO-SUP-0006",
      supplier_item_code: "BH-SAR-053",
      category: "Saree",
      material: "Tussar",
      color: "Emerald",
      design_style: "Printed",
      unit: "pcs",
      purchase_rate_inr: 13800,
      suggested_sale_rate_inr: 24300,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0054",
      name: "Navy Zari Blouse",
      internal_code: "PK-BLO-0054",
      supplier_id: "DEMO-SUP-0001",
      supplier_item_code: "RT-BLO-054",
      category: "Blouse",
      material: "Brocade",
      color: "Navy",
      design_style: "Zari",
      unit: "pcs",
      purchase_rate_inr: 4200,
      suggested_sale_rate_inr: 9850,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0055",
      name: "Beige Embroidered Kurta",
      internal_code: "PK-KUR-0055",
      supplier_id: "DEMO-SUP-0005",
      supplier_item_code: "KT-KUR-055",
      category: "Kurta",
      material: "Linen",
      color: "Beige",
      design_style: "Embroidered",
      unit: "pcs",
      purchase_rate_inr: 7300,
      suggested_sale_rate_inr: 13100,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0056",
      name: "Gold Zari Dupatta",
      internal_code: "PK-DUP-0056",
      supplier_id: "DEMO-SUP-0008",
      supplier_item_code: "VH-DUP-056",
      category: "Dupatta",
      material: "Cotton Silk",
      color: "Gold",
      design_style: "Zari",
      unit: "pcs",
      purchase_rate_inr: 3500,
      suggested_sale_rate_inr: 8250,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0057",
      name: "Lavender Embroidered Kurta",
      internal_code: "PK-KUR-0057",
      supplier_id: "DEMO-SUP-0008",
      supplier_item_code: "VH-KUR-057",
      category: "Kurta",
      material: "Chanderi",
      color: "Lavender",
      design_style: "Embroidered",
      unit: "pcs",
      purchase_rate_inr: 4600,
      suggested_sale_rate_inr: 8300,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0058",
      name: "Maroon Festive Kurta",
      internal_code: "PK-KUR-0058",
      supplier_id: "DEMO-SUP-0004",
      supplier_item_code: "AW-KUR-058",
      category: "Kurta",
      material: "Silk",
      color: "Maroon",
      design_style: "Festive",
      unit: "pcs",
      purchase_rate_inr: 4e3,
      suggested_sale_rate_inr: 8650,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0059",
      name: "Ivory Embroidered Dupatta",
      internal_code: "PK-DUP-0059",
      supplier_id: "DEMO-SUP-0009",
      supplier_item_code: "RW-DUP-059",
      category: "Dupatta",
      material: "Chiffon",
      color: "Ivory",
      design_style: "Embroidered",
      unit: "pcs",
      purchase_rate_inr: 3100,
      suggested_sale_rate_inr: 7350,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0060",
      name: "Ivory Chikankari Kurta",
      internal_code: "PK-KUR-0060",
      supplier_id: "DEMO-SUP-0009",
      supplier_item_code: "RW-KUR-060",
      category: "Kurta",
      material: "Silk",
      color: "Ivory",
      design_style: "Chikankari",
      unit: "pcs",
      purchase_rate_inr: 8700,
      suggested_sale_rate_inr: 19350,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0061",
      name: "Mint Embroidered Lehenga",
      internal_code: "PK-LEH-0061",
      supplier_id: "DEMO-SUP-0002",
      supplier_item_code: "MF-LEH-061",
      category: "Lehenga",
      material: "Velvet",
      color: "Mint",
      design_style: "Embroidered",
      unit: "pcs",
      purchase_rate_inr: 23600,
      suggested_sale_rate_inr: 43250,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0062",
      name: "Cream Floral Saree",
      internal_code: "PK-SAR-0062",
      supplier_id: "DEMO-SUP-0002",
      supplier_item_code: "MF-SAR-062",
      category: "Saree",
      material: "Organza",
      color: "Cream",
      design_style: "Floral",
      unit: "pcs",
      purchase_rate_inr: 7e3,
      suggested_sale_rate_inr: 14900,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0063",
      name: "Teal Bridal Lehenga",
      internal_code: "PK-LEH-0063",
      supplier_id: "DEMO-SUP-0008",
      supplier_item_code: "VH-LEH-063",
      category: "Lehenga",
      material: "Velvet",
      color: "Teal",
      design_style: "Bridal",
      unit: "pcs",
      purchase_rate_inr: 28400,
      suggested_sale_rate_inr: 53900,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0064",
      name: "Ivory Floral Lehenga",
      internal_code: "PK-LEH-0064",
      supplier_id: "DEMO-SUP-0010",
      supplier_item_code: "ST-LEH-064",
      category: "Lehenga",
      material: "Net",
      color: "Ivory",
      design_style: "Floral",
      unit: "pcs",
      purchase_rate_inr: 15400,
      suggested_sale_rate_inr: 33550,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0065",
      name: "Emerald Printed Saree",
      internal_code: "PK-SAR-0065",
      supplier_id: "DEMO-SUP-0008",
      supplier_item_code: "VH-SAR-065",
      category: "Saree",
      material: "Chanderi",
      color: "Emerald",
      design_style: "Printed",
      unit: "pcs",
      purchase_rate_inr: 14e3,
      suggested_sale_rate_inr: 23100,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0066",
      name: "Ivory Floral Saree",
      internal_code: "PK-SAR-0066",
      supplier_id: "DEMO-SUP-0002",
      supplier_item_code: "MF-SAR-066",
      category: "Saree",
      material: "Cotton Silk",
      color: "Ivory",
      design_style: "Floral",
      unit: "pcs",
      purchase_rate_inr: 5600,
      suggested_sale_rate_inr: 9050,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0067",
      name: "Pastel Pink Embroidered Saree",
      internal_code: "PK-SAR-0067",
      supplier_id: "DEMO-SUP-0003",
      supplier_item_code: "SS-SAR-067",
      category: "Saree",
      material: "Chanderi",
      color: "Pastel Pink",
      design_style: "Embroidered",
      unit: "pcs",
      purchase_rate_inr: 4500,
      suggested_sale_rate_inr: 9950,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0068",
      name: "Emerald Bridal Lehenga",
      internal_code: "PK-LEH-0068",
      supplier_id: "DEMO-SUP-0004",
      supplier_item_code: "AW-LEH-068",
      category: "Lehenga",
      material: "Silk",
      color: "Emerald",
      design_style: "Bridal",
      unit: "pcs",
      purchase_rate_inr: 28100,
      suggested_sale_rate_inr: 51550,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0069",
      name: "Gold Zari Saree",
      internal_code: "PK-SAR-0069",
      supplier_id: "DEMO-SUP-0005",
      supplier_item_code: "KT-SAR-069",
      category: "Saree",
      material: "Organza",
      color: "Gold",
      design_style: "Zari",
      unit: "pcs",
      purchase_rate_inr: 13300,
      suggested_sale_rate_inr: 31300,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0070",
      name: "Ivory Embroidered Lehenga",
      internal_code: "PK-LEH-0070",
      supplier_id: "DEMO-SUP-0001",
      supplier_item_code: "RT-LEH-070",
      category: "Lehenga",
      material: "Velvet",
      color: "Ivory",
      design_style: "Embroidered",
      unit: "pcs",
      purchase_rate_inr: 14400,
      suggested_sale_rate_inr: 30600,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0071",
      name: "Teal Embroidered Blouse",
      internal_code: "PK-BLO-0071",
      supplier_id: "DEMO-SUP-0008",
      supplier_item_code: "VH-BLO-071",
      category: "Blouse",
      material: "Cotton",
      color: "Teal",
      design_style: "Embroidered",
      unit: "pcs",
      purchase_rate_inr: 3400,
      suggested_sale_rate_inr: 6300,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0072",
      name: "Cream Chanderi Fabric",
      internal_code: "PK-FAB-0072",
      supplier_id: "DEMO-SUP-0004",
      supplier_item_code: "AW-FAB-072",
      category: "Fabric",
      material: "Chanderi",
      color: "Cream",
      design_style: "Plain",
      unit: "mtr",
      purchase_rate_inr: 1800,
      suggested_sale_rate_inr: 3450,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0073",
      name: "Lilac Festive Kurta",
      internal_code: "PK-KUR-0073",
      supplier_id: "DEMO-SUP-0003",
      supplier_item_code: "SS-KUR-073",
      category: "Kurta",
      material: "Cotton",
      color: "Lilac",
      design_style: "Festive",
      unit: "pcs",
      purchase_rate_inr: 2600,
      suggested_sale_rate_inr: 5300,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0074",
      name: "Ivory Embroidered Blouse",
      internal_code: "PK-BLO-0074",
      supplier_id: "DEMO-SUP-0001",
      supplier_item_code: "RT-BLO-074",
      category: "Blouse",
      material: "Velvet",
      color: "Ivory",
      design_style: "Embroidered",
      unit: "pcs",
      purchase_rate_inr: 2900,
      suggested_sale_rate_inr: 6200,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0075",
      name: "Navy Embroidered Lehenga",
      internal_code: "PK-LEH-0075",
      supplier_id: "DEMO-SUP-0006",
      supplier_item_code: "BH-LEH-075",
      category: "Lehenga",
      material: "Net",
      color: "Navy",
      design_style: "Embroidered",
      unit: "pcs",
      purchase_rate_inr: 22500,
      suggested_sale_rate_inr: 52650,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0076",
      name: "Gold Handwoven Saree",
      internal_code: "PK-SAR-0076",
      supplier_id: "DEMO-SUP-0002",
      supplier_item_code: "MF-SAR-076",
      category: "Saree",
      material: "Chanderi",
      color: "Gold",
      design_style: "Handwoven",
      unit: "pcs",
      purchase_rate_inr: 7400,
      suggested_sale_rate_inr: 17100,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0077",
      name: "Mint Georgette Fabric",
      internal_code: "PK-FAB-0077",
      supplier_id: "DEMO-SUP-0001",
      supplier_item_code: "RT-FAB-077",
      category: "Fabric",
      material: "Georgette",
      color: "Mint",
      design_style: "Plain",
      unit: "mtr",
      purchase_rate_inr: 2400,
      suggested_sale_rate_inr: 5100,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0078",
      name: "Rose Floral Lehenga",
      internal_code: "PK-LEH-0078",
      supplier_id: "DEMO-SUP-0010",
      supplier_item_code: "ST-LEH-078",
      category: "Lehenga",
      material: "Georgette",
      color: "Rose",
      design_style: "Floral",
      unit: "pcs",
      purchase_rate_inr: 12700,
      suggested_sale_rate_inr: 20150,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0079",
      name: "Rose Printed Dupatta",
      internal_code: "PK-DUP-0079",
      supplier_id: "DEMO-SUP-0008",
      supplier_item_code: "VH-DUP-079",
      category: "Dupatta",
      material: "Chiffon",
      color: "Rose",
      design_style: "Printed",
      unit: "pcs",
      purchase_rate_inr: 2700,
      suggested_sale_rate_inr: 5050,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0080",
      name: "Maroon Zari Dupatta",
      internal_code: "PK-DUP-0080",
      supplier_id: "DEMO-SUP-0009",
      supplier_item_code: "RW-DUP-080",
      category: "Dupatta",
      material: "Silk",
      color: "Maroon",
      design_style: "Zari",
      unit: "pcs",
      purchase_rate_inr: 2400,
      suggested_sale_rate_inr: 4750,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0081",
      name: "Mustard Chikankari Kurta",
      internal_code: "PK-KUR-0081",
      supplier_id: "DEMO-SUP-0004",
      supplier_item_code: "AW-KUR-081",
      category: "Kurta",
      material: "Linen",
      color: "Mustard",
      design_style: "Chikankari",
      unit: "pcs",
      purchase_rate_inr: 2e3,
      suggested_sale_rate_inr: 3150,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0082",
      name: "Lilac Zari Lehenga",
      internal_code: "PK-LEH-0082",
      supplier_id: "DEMO-SUP-0008",
      supplier_item_code: "VH-LEH-082",
      category: "Lehenga",
      material: "Silk",
      color: "Lilac",
      design_style: "Zari",
      unit: "pcs",
      purchase_rate_inr: 17500,
      suggested_sale_rate_inr: 31150,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0083",
      name: "Gold Zari Lehenga",
      internal_code: "PK-LEH-0083",
      supplier_id: "DEMO-SUP-0006",
      supplier_item_code: "BH-LEH-083",
      category: "Lehenga",
      material: "Georgette",
      color: "Gold",
      design_style: "Zari",
      unit: "pcs",
      purchase_rate_inr: 29e3,
      suggested_sale_rate_inr: 61700,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0084",
      name: "Navy Silk Blouse",
      internal_code: "PK-BLO-0084",
      supplier_id: "DEMO-SUP-0006",
      supplier_item_code: "BH-BLO-084",
      category: "Blouse",
      material: "Silk",
      color: "Navy",
      design_style: "Plain",
      unit: "pcs",
      purchase_rate_inr: 4300,
      suggested_sale_rate_inr: 9650,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0085",
      name: "Peach Festive Kurta",
      internal_code: "PK-KUR-0085",
      supplier_id: "DEMO-SUP-0010",
      supplier_item_code: "ST-KUR-085",
      category: "Kurta",
      material: "Linen",
      color: "Peach",
      design_style: "Festive",
      unit: "pcs",
      purchase_rate_inr: 2700,
      suggested_sale_rate_inr: 4450,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0086",
      name: "Peach Cotton Blouse",
      internal_code: "PK-BLO-0086",
      supplier_id: "DEMO-SUP-0009",
      supplier_item_code: "RW-BLO-086",
      category: "Blouse",
      material: "Cotton",
      color: "Peach",
      design_style: "Plain",
      unit: "pcs",
      purchase_rate_inr: 1900,
      suggested_sale_rate_inr: 3350,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0087",
      name: "Emerald Zari Lehenga",
      internal_code: "PK-LEH-0087",
      supplier_id: "DEMO-SUP-0002",
      supplier_item_code: "MF-LEH-087",
      category: "Lehenga",
      material: "Georgette",
      color: "Emerald",
      design_style: "Zari",
      unit: "pcs",
      purchase_rate_inr: 21e3,
      suggested_sale_rate_inr: 44750,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0088",
      name: "Navy Embroidered Dupatta",
      internal_code: "PK-DUP-0088",
      supplier_id: "DEMO-SUP-0006",
      supplier_item_code: "BH-DUP-088",
      category: "Dupatta",
      material: "Silk",
      color: "Navy",
      design_style: "Embroidered",
      unit: "pcs",
      purchase_rate_inr: 4100,
      suggested_sale_rate_inr: 6600,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0089",
      name: "Royal Blue Bridal Lehenga",
      internal_code: "PK-LEH-0089",
      supplier_id: "DEMO-SUP-0007",
      supplier_item_code: "NF-LEH-089",
      category: "Lehenga",
      material: "Silk",
      color: "Royal Blue",
      design_style: "Bridal",
      unit: "pcs",
      purchase_rate_inr: 17500,
      suggested_sale_rate_inr: 28e3,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0090",
      name: "Sage Green Printed Dupatta",
      internal_code: "PK-DUP-0090",
      supplier_id: "DEMO-SUP-0010",
      supplier_item_code: "ST-DUP-090",
      category: "Dupatta",
      material: "Silk",
      color: "Sage Green",
      design_style: "Printed",
      unit: "pcs",
      purchase_rate_inr: 1900,
      suggested_sale_rate_inr: 3350,
      tax_percent_demo: 12,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0091",
      name: "Red Bridal Lehenga",
      internal_code: "PK-LEH-0091",
      supplier_id: "DEMO-SUP-0002",
      supplier_item_code: "MF-LEH-091",
      category: "Lehenga",
      material: "Net",
      color: "Red",
      design_style: "Bridal",
      unit: "pcs",
      purchase_rate_inr: 27500,
      suggested_sale_rate_inr: 46500,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0092",
      name: "Beige Embroidered Saree",
      internal_code: "PK-SAR-0092",
      supplier_id: "DEMO-SUP-0007",
      supplier_item_code: "NF-SAR-092",
      category: "Saree",
      material: "Banarasi Silk",
      color: "Beige",
      design_style: "Embroidered",
      unit: "pcs",
      purchase_rate_inr: 8400,
      suggested_sale_rate_inr: 14150,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0093",
      name: "Royal Blue Embroidered Fabric",
      internal_code: "PK-FAB-0093",
      supplier_id: "DEMO-SUP-0007",
      supplier_item_code: "NF-FAB-093",
      category: "Fabric",
      material: "Georgette",
      color: "Royal Blue",
      design_style: "Embroidered",
      unit: "mtr",
      purchase_rate_inr: 2600,
      suggested_sale_rate_inr: 5800,
      tax_percent_demo: 5,
      is_synthetic: true
    },
    {
      id: "DEMO-ITM-0094",
      name: "Mint Chanderi Fabric",
      internal_code: "PK-FAB-0094",
      supplier_id: "DEMO-SUP-0006",
      supplier_item_code: "BH-FAB-094",
      category: "Fabric",
      material: "Chanderi",
      color: "Mint",
      design_style: "Plain",
      unit: "mtr",
      purchase_rate_inr: 2100,
      suggested_sale_rate_inr: 4950,
      tax_percent_demo: 5,
      is_synthetic: true
    }
  ],
  product_passports: [
    {
      id: "DEMO-PP-0001",
      item_id: "DEMO-ITM-0001",
      purchase_supplier_id: "DEMO-SUP-0008",
      received_on: "2026-08-31",
      initial_quantity: 9,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0005"
    },
    {
      id: "DEMO-PP-0002",
      item_id: "DEMO-ITM-0002",
      purchase_supplier_id: "DEMO-SUP-0004",
      received_on: "2026-05-16",
      initial_quantity: 15,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0006"
    },
    {
      id: "DEMO-PP-0003",
      item_id: "DEMO-ITM-0003",
      purchase_supplier_id: "DEMO-SUP-0004",
      received_on: "2026-08-10",
      initial_quantity: 17,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0007"
    },
    {
      id: "DEMO-PP-0004",
      item_id: "DEMO-ITM-0004",
      purchase_supplier_id: "DEMO-SUP-0010",
      received_on: "2026-08-30",
      initial_quantity: 17,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0011"
    },
    {
      id: "DEMO-PP-0005",
      item_id: "DEMO-ITM-0005",
      purchase_supplier_id: "DEMO-SUP-0008",
      received_on: "2026-07-29",
      initial_quantity: 8,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0003"
    },
    {
      id: "DEMO-PP-0006",
      item_id: "DEMO-ITM-0006",
      purchase_supplier_id: "DEMO-SUP-0010",
      received_on: "2026-05-01",
      initial_quantity: 17,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0008"
    },
    {
      id: "DEMO-PP-0007",
      item_id: "DEMO-ITM-0007",
      purchase_supplier_id: "DEMO-SUP-0005",
      received_on: "2026-09-04",
      initial_quantity: 4,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0013"
    },
    {
      id: "DEMO-PP-0008",
      item_id: "DEMO-ITM-0008",
      purchase_supplier_id: "DEMO-SUP-0001",
      received_on: "2026-05-05",
      initial_quantity: 6,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0015"
    },
    {
      id: "DEMO-PP-0009",
      item_id: "DEMO-ITM-0009",
      purchase_supplier_id: "DEMO-SUP-0006",
      received_on: "2026-09-19",
      initial_quantity: 12,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0023"
    },
    {
      id: "DEMO-PP-0010",
      item_id: "DEMO-ITM-0010",
      purchase_supplier_id: "DEMO-SUP-0007",
      received_on: "2026-09-12",
      initial_quantity: 17,
      unit: "mtr",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0027"
    },
    {
      id: "DEMO-PP-0011",
      item_id: "DEMO-ITM-0011",
      purchase_supplier_id: "DEMO-SUP-0005",
      received_on: "2026-07-27",
      initial_quantity: 14,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0013"
    },
    {
      id: "DEMO-PP-0012",
      item_id: "DEMO-ITM-0012",
      purchase_supplier_id: "DEMO-SUP-0006",
      received_on: "2026-09-11",
      initial_quantity: 8,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0022"
    },
    {
      id: "DEMO-PP-0013",
      item_id: "DEMO-ITM-0013",
      purchase_supplier_id: "DEMO-SUP-0007",
      received_on: "2026-08-11",
      initial_quantity: 12,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0026"
    },
    {
      id: "DEMO-PP-0014",
      item_id: "DEMO-ITM-0014",
      purchase_supplier_id: "DEMO-SUP-0005",
      received_on: "2026-06-05",
      initial_quantity: 15,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0012"
    },
    {
      id: "DEMO-PP-0015",
      item_id: "DEMO-ITM-0015",
      purchase_supplier_id: "DEMO-SUP-0005",
      received_on: "2026-05-31",
      initial_quantity: 5,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0012"
    },
    {
      id: "DEMO-PP-0016",
      item_id: "DEMO-ITM-0016",
      purchase_supplier_id: "DEMO-SUP-0002",
      received_on: "2026-09-01",
      initial_quantity: 17,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0031"
    },
    {
      id: "DEMO-PP-0017",
      item_id: "DEMO-ITM-0017",
      purchase_supplier_id: "DEMO-SUP-0002",
      received_on: "2026-06-23",
      initial_quantity: 4,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0028"
    },
    {
      id: "DEMO-PP-0018",
      item_id: "DEMO-ITM-0018",
      purchase_supplier_id: "DEMO-SUP-0010",
      received_on: "2026-05-01",
      initial_quantity: 4,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0008"
    },
    {
      id: "DEMO-PP-0019",
      item_id: "DEMO-ITM-0019",
      purchase_supplier_id: "DEMO-SUP-0010",
      received_on: "2026-08-28",
      initial_quantity: 5,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0010"
    },
    {
      id: "DEMO-PP-0020",
      item_id: "DEMO-ITM-0020",
      purchase_supplier_id: "DEMO-SUP-0010",
      received_on: "2026-08-26",
      initial_quantity: 17,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0010"
    },
    {
      id: "DEMO-PP-0021",
      item_id: "DEMO-ITM-0021",
      purchase_supplier_id: "DEMO-SUP-0007",
      received_on: "2026-05-29",
      initial_quantity: 7,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0024"
    },
    {
      id: "DEMO-PP-0022",
      item_id: "DEMO-ITM-0022",
      purchase_supplier_id: "DEMO-SUP-0007",
      received_on: "2026-07-26",
      initial_quantity: 4,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0026"
    },
    {
      id: "DEMO-PP-0023",
      item_id: "DEMO-ITM-0023",
      purchase_supplier_id: "DEMO-SUP-0005",
      received_on: "2026-07-25",
      initial_quantity: 11,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0012"
    },
    {
      id: "DEMO-PP-0024",
      item_id: "DEMO-ITM-0024",
      purchase_supplier_id: "DEMO-SUP-0003",
      received_on: "2026-05-21",
      initial_quantity: 9,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0033"
    },
    {
      id: "DEMO-PP-0025",
      item_id: "DEMO-ITM-0025",
      purchase_supplier_id: "DEMO-SUP-0008",
      received_on: "2026-05-07",
      initial_quantity: 9,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0001"
    },
    {
      id: "DEMO-PP-0026",
      item_id: "DEMO-ITM-0026",
      purchase_supplier_id: "DEMO-SUP-0006",
      received_on: "2026-08-24",
      initial_quantity: 9,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0020"
    },
    {
      id: "DEMO-PP-0027",
      item_id: "DEMO-ITM-0027",
      purchase_supplier_id: "DEMO-SUP-0008",
      received_on: "2026-06-16",
      initial_quantity: 21,
      unit: "mtr",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0002"
    },
    {
      id: "DEMO-PP-0028",
      item_id: "DEMO-ITM-0028",
      purchase_supplier_id: "DEMO-SUP-0008",
      received_on: "2026-08-14",
      initial_quantity: 5,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0004"
    },
    {
      id: "DEMO-PP-0029",
      item_id: "DEMO-ITM-0029",
      purchase_supplier_id: "DEMO-SUP-0009",
      received_on: "2026-05-05",
      initial_quantity: 7,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0034"
    },
    {
      id: "DEMO-PP-0030",
      item_id: "DEMO-ITM-0030",
      purchase_supplier_id: "DEMO-SUP-0009",
      received_on: "2026-07-17",
      initial_quantity: 15,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0035"
    },
    {
      id: "DEMO-PP-0031",
      item_id: "DEMO-ITM-0031",
      purchase_supplier_id: "DEMO-SUP-0010",
      received_on: "2026-05-02",
      initial_quantity: 7,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0008"
    },
    {
      id: "DEMO-PP-0032",
      item_id: "DEMO-ITM-0032",
      purchase_supplier_id: "DEMO-SUP-0001",
      received_on: "2026-05-21",
      initial_quantity: 21,
      unit: "mtr",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0015"
    },
    {
      id: "DEMO-PP-0033",
      item_id: "DEMO-ITM-0033",
      purchase_supplier_id: "DEMO-SUP-0001",
      received_on: "2026-09-01",
      initial_quantity: 17,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0017"
    },
    {
      id: "DEMO-PP-0034",
      item_id: "DEMO-ITM-0034",
      purchase_supplier_id: "DEMO-SUP-0008",
      received_on: "2026-05-01",
      initial_quantity: 4,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0001"
    },
    {
      id: "DEMO-PP-0035",
      item_id: "DEMO-ITM-0035",
      purchase_supplier_id: "DEMO-SUP-0007",
      received_on: "2026-09-10",
      initial_quantity: 10,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0026"
    },
    {
      id: "DEMO-PP-0036",
      item_id: "DEMO-ITM-0036",
      purchase_supplier_id: "DEMO-SUP-0002",
      received_on: "2026-05-26",
      initial_quantity: 15,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0028"
    },
    {
      id: "DEMO-PP-0037",
      item_id: "DEMO-ITM-0037",
      purchase_supplier_id: "DEMO-SUP-0010",
      received_on: "2026-08-23",
      initial_quantity: 13,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0010"
    },
    {
      id: "DEMO-PP-0038",
      item_id: "DEMO-ITM-0038",
      purchase_supplier_id: "DEMO-SUP-0006",
      received_on: "2026-05-06",
      initial_quantity: 6,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0018"
    },
    {
      id: "DEMO-PP-0039",
      item_id: "DEMO-ITM-0039",
      purchase_supplier_id: "DEMO-SUP-0007",
      received_on: "2026-06-15",
      initial_quantity: 11,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0025"
    },
    {
      id: "DEMO-PP-0040",
      item_id: "DEMO-ITM-0040",
      purchase_supplier_id: "DEMO-SUP-0008",
      received_on: "2026-05-20",
      initial_quantity: 6,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0001"
    },
    {
      id: "DEMO-PP-0041",
      item_id: "DEMO-ITM-0041",
      purchase_supplier_id: "DEMO-SUP-0009",
      received_on: "2026-08-24",
      initial_quantity: 10,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0035"
    },
    {
      id: "DEMO-PP-0042",
      item_id: "DEMO-ITM-0042",
      purchase_supplier_id: "DEMO-SUP-0006",
      received_on: "2026-08-28",
      initial_quantity: 10,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0020"
    },
    {
      id: "DEMO-PP-0043",
      item_id: "DEMO-ITM-0043",
      purchase_supplier_id: "DEMO-SUP-0006",
      received_on: "2026-06-22",
      initial_quantity: 18,
      unit: "mtr",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0019"
    },
    {
      id: "DEMO-PP-0044",
      item_id: "DEMO-ITM-0044",
      purchase_supplier_id: "DEMO-SUP-0010",
      received_on: "2026-05-07",
      initial_quantity: 6,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0008"
    },
    {
      id: "DEMO-PP-0045",
      item_id: "DEMO-ITM-0045",
      purchase_supplier_id: "DEMO-SUP-0006",
      received_on: "2026-07-27",
      initial_quantity: 11,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0019"
    },
    {
      id: "DEMO-PP-0046",
      item_id: "DEMO-ITM-0046",
      purchase_supplier_id: "DEMO-SUP-0009",
      received_on: "2026-09-02",
      initial_quantity: 10,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0036"
    },
    {
      id: "DEMO-PP-0047",
      item_id: "DEMO-ITM-0047",
      purchase_supplier_id: "DEMO-SUP-0008",
      received_on: "2026-07-01",
      initial_quantity: 4,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0002"
    },
    {
      id: "DEMO-PP-0048",
      item_id: "DEMO-ITM-0048",
      purchase_supplier_id: "DEMO-SUP-0002",
      received_on: "2026-08-05",
      initial_quantity: 14,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0030"
    },
    {
      id: "DEMO-PP-0049",
      item_id: "DEMO-ITM-0049",
      purchase_supplier_id: "DEMO-SUP-0004",
      received_on: "2026-06-04",
      initial_quantity: 14,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0006"
    },
    {
      id: "DEMO-PP-0050",
      item_id: "DEMO-ITM-0050",
      purchase_supplier_id: "DEMO-SUP-0002",
      received_on: "2026-07-26",
      initial_quantity: 6,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0029"
    },
    {
      id: "DEMO-PP-0051",
      item_id: "DEMO-ITM-0051",
      purchase_supplier_id: "DEMO-SUP-0008",
      received_on: "2026-06-16",
      initial_quantity: 13,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0002"
    },
    {
      id: "DEMO-PP-0052",
      item_id: "DEMO-ITM-0052",
      purchase_supplier_id: "DEMO-SUP-0007",
      received_on: "2026-07-14",
      initial_quantity: 4,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0026"
    },
    {
      id: "DEMO-PP-0053",
      item_id: "DEMO-ITM-0053",
      purchase_supplier_id: "DEMO-SUP-0006",
      received_on: "2026-05-01",
      initial_quantity: 12,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0018"
    },
    {
      id: "DEMO-PP-0054",
      item_id: "DEMO-ITM-0054",
      purchase_supplier_id: "DEMO-SUP-0001",
      received_on: "2026-06-06",
      initial_quantity: 6,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0016"
    },
    {
      id: "DEMO-PP-0055",
      item_id: "DEMO-ITM-0055",
      purchase_supplier_id: "DEMO-SUP-0005",
      received_on: "2026-09-16",
      initial_quantity: 15,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0014"
    },
    {
      id: "DEMO-PP-0056",
      item_id: "DEMO-ITM-0056",
      purchase_supplier_id: "DEMO-SUP-0008",
      received_on: "2026-07-14",
      initial_quantity: 17,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0002"
    },
    {
      id: "DEMO-PP-0057",
      item_id: "DEMO-ITM-0057",
      purchase_supplier_id: "DEMO-SUP-0008",
      received_on: "2026-08-10",
      initial_quantity: 17,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0004"
    },
    {
      id: "DEMO-PP-0058",
      item_id: "DEMO-ITM-0058",
      purchase_supplier_id: "DEMO-SUP-0004",
      received_on: "2026-07-29",
      initial_quantity: 8,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0007"
    },
    {
      id: "DEMO-PP-0059",
      item_id: "DEMO-ITM-0059",
      purchase_supplier_id: "DEMO-SUP-0009",
      received_on: "2026-07-12",
      initial_quantity: 14,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0034"
    },
    {
      id: "DEMO-PP-0060",
      item_id: "DEMO-ITM-0060",
      purchase_supplier_id: "DEMO-SUP-0009",
      received_on: "2026-06-06",
      initial_quantity: 11,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0034"
    },
    {
      id: "DEMO-PP-0061",
      item_id: "DEMO-ITM-0061",
      purchase_supplier_id: "DEMO-SUP-0002",
      received_on: "2026-06-26",
      initial_quantity: 13,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0028"
    },
    {
      id: "DEMO-PP-0062",
      item_id: "DEMO-ITM-0062",
      purchase_supplier_id: "DEMO-SUP-0002",
      received_on: "2026-07-20",
      initial_quantity: 12,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0029"
    },
    {
      id: "DEMO-PP-0063",
      item_id: "DEMO-ITM-0063",
      purchase_supplier_id: "DEMO-SUP-0008",
      received_on: "2026-09-04",
      initial_quantity: 16,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0005"
    },
    {
      id: "DEMO-PP-0064",
      item_id: "DEMO-ITM-0064",
      purchase_supplier_id: "DEMO-SUP-0010",
      received_on: "2026-08-13",
      initial_quantity: 12,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0009"
    },
    {
      id: "DEMO-PP-0065",
      item_id: "DEMO-ITM-0065",
      purchase_supplier_id: "DEMO-SUP-0008",
      received_on: "2026-06-05",
      initial_quantity: 13,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0001"
    },
    {
      id: "DEMO-PP-0066",
      item_id: "DEMO-ITM-0066",
      purchase_supplier_id: "DEMO-SUP-0002",
      received_on: "2026-09-06",
      initial_quantity: 12,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0031"
    },
    {
      id: "DEMO-PP-0067",
      item_id: "DEMO-ITM-0067",
      purchase_supplier_id: "DEMO-SUP-0003",
      received_on: "2026-06-22",
      initial_quantity: 9,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0033"
    },
    {
      id: "DEMO-PP-0068",
      item_id: "DEMO-ITM-0068",
      purchase_supplier_id: "DEMO-SUP-0004",
      received_on: "2026-06-02",
      initial_quantity: 10,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0006"
    },
    {
      id: "DEMO-PP-0069",
      item_id: "DEMO-ITM-0069",
      purchase_supplier_id: "DEMO-SUP-0005",
      received_on: "2026-07-26",
      initial_quantity: 12,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0012"
    },
    {
      id: "DEMO-PP-0070",
      item_id: "DEMO-ITM-0070",
      purchase_supplier_id: "DEMO-SUP-0001",
      received_on: "2026-07-10",
      initial_quantity: 17,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0017"
    },
    {
      id: "DEMO-PP-0071",
      item_id: "DEMO-ITM-0071",
      purchase_supplier_id: "DEMO-SUP-0008",
      received_on: "2026-07-26",
      initial_quantity: 14,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0003"
    },
    {
      id: "DEMO-PP-0072",
      item_id: "DEMO-ITM-0072",
      purchase_supplier_id: "DEMO-SUP-0004",
      received_on: "2026-06-10",
      initial_quantity: 22,
      unit: "mtr",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0006"
    },
    {
      id: "DEMO-PP-0073",
      item_id: "DEMO-ITM-0073",
      purchase_supplier_id: "DEMO-SUP-0003",
      received_on: "2026-08-15",
      initial_quantity: 16,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0033"
    },
    {
      id: "DEMO-PP-0074",
      item_id: "DEMO-ITM-0074",
      purchase_supplier_id: "DEMO-SUP-0001",
      received_on: "2026-05-19",
      initial_quantity: 10,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0015"
    },
    {
      id: "DEMO-PP-0075",
      item_id: "DEMO-ITM-0075",
      purchase_supplier_id: "DEMO-SUP-0006",
      received_on: "2026-09-18",
      initial_quantity: 15,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0022"
    },
    {
      id: "DEMO-PP-0076",
      item_id: "DEMO-ITM-0076",
      purchase_supplier_id: "DEMO-SUP-0002",
      received_on: "2026-09-06",
      initial_quantity: 13,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0032"
    },
    {
      id: "DEMO-PP-0077",
      item_id: "DEMO-ITM-0077",
      purchase_supplier_id: "DEMO-SUP-0001",
      received_on: "2026-06-03",
      initial_quantity: 26,
      unit: "mtr",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0016"
    },
    {
      id: "DEMO-PP-0078",
      item_id: "DEMO-ITM-0078",
      purchase_supplier_id: "DEMO-SUP-0010",
      received_on: "2026-06-14",
      initial_quantity: 10,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0009"
    },
    {
      id: "DEMO-PP-0079",
      item_id: "DEMO-ITM-0079",
      purchase_supplier_id: "DEMO-SUP-0008",
      received_on: "2026-08-06",
      initial_quantity: 16,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0003"
    },
    {
      id: "DEMO-PP-0080",
      item_id: "DEMO-ITM-0080",
      purchase_supplier_id: "DEMO-SUP-0009",
      received_on: "2026-08-25",
      initial_quantity: 11,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0035"
    },
    {
      id: "DEMO-PP-0081",
      item_id: "DEMO-ITM-0081",
      purchase_supplier_id: "DEMO-SUP-0004",
      received_on: "2026-08-08",
      initial_quantity: 16,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0007"
    },
    {
      id: "DEMO-PP-0082",
      item_id: "DEMO-ITM-0082",
      purchase_supplier_id: "DEMO-SUP-0008",
      received_on: "2026-08-04",
      initial_quantity: 17,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0003"
    },
    {
      id: "DEMO-PP-0083",
      item_id: "DEMO-ITM-0083",
      purchase_supplier_id: "DEMO-SUP-0006",
      received_on: "2026-08-21",
      initial_quantity: 5,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0019"
    },
    {
      id: "DEMO-PP-0084",
      item_id: "DEMO-ITM-0084",
      purchase_supplier_id: "DEMO-SUP-0006",
      received_on: "2026-09-06",
      initial_quantity: 7,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0021"
    },
    {
      id: "DEMO-PP-0085",
      item_id: "DEMO-ITM-0085",
      purchase_supplier_id: "DEMO-SUP-0010",
      received_on: "2026-08-19",
      initial_quantity: 15,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0009"
    },
    {
      id: "DEMO-PP-0086",
      item_id: "DEMO-ITM-0086",
      purchase_supplier_id: "DEMO-SUP-0009",
      received_on: "2026-07-11",
      initial_quantity: 4,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0034"
    },
    {
      id: "DEMO-PP-0087",
      item_id: "DEMO-ITM-0087",
      purchase_supplier_id: "DEMO-SUP-0002",
      received_on: "2026-08-11",
      initial_quantity: 15,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0030"
    },
    {
      id: "DEMO-PP-0088",
      item_id: "DEMO-ITM-0088",
      purchase_supplier_id: "DEMO-SUP-0006",
      received_on: "2026-07-28",
      initial_quantity: 5,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0019"
    },
    {
      id: "DEMO-PP-0089",
      item_id: "DEMO-ITM-0089",
      purchase_supplier_id: "DEMO-SUP-0007",
      received_on: "2026-05-05",
      initial_quantity: 4,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0024"
    },
    {
      id: "DEMO-PP-0090",
      item_id: "DEMO-ITM-0090",
      purchase_supplier_id: "DEMO-SUP-0010",
      received_on: "2026-05-31",
      initial_quantity: 9,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0009"
    },
    {
      id: "DEMO-PP-0091",
      item_id: "DEMO-ITM-0091",
      purchase_supplier_id: "DEMO-SUP-0002",
      received_on: "2026-07-27",
      initial_quantity: 12,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0030"
    },
    {
      id: "DEMO-PP-0092",
      item_id: "DEMO-ITM-0092",
      purchase_supplier_id: "DEMO-SUP-0007",
      received_on: "2026-06-28",
      initial_quantity: 13,
      unit: "pcs",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0025"
    },
    {
      id: "DEMO-PP-0093",
      item_id: "DEMO-ITM-0093",
      purchase_supplier_id: "DEMO-SUP-0007",
      received_on: "2026-09-18",
      initial_quantity: 26,
      unit: "mtr",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0027"
    },
    {
      id: "DEMO-PP-0094",
      item_id: "DEMO-ITM-0094",
      purchase_supplier_id: "DEMO-SUP-0006",
      received_on: "2026-09-01",
      initial_quantity: 9,
      unit: "mtr",
      initial_location_id: "LOC-MAIN",
      purchase_invoice_id: "DEMO-PUR-0021"
    }
  ],
  purchase_entries: [
    {
      id: "DEMO-PUR-0001",
      supplier_id: "DEMO-SUP-0008",
      supplier_invoice_number: "DEMO-0008-001",
      invoice_date: "2026-05-01",
      lines: [
        {
          item_id: "DEMO-ITM-0034",
          product_passport_id: "DEMO-PP-0034",
          supplier_item_code: "VH-DUP-034",
          quantity: 4,
          unit: "pcs",
          rate_inr: 1600,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0025",
          product_passport_id: "DEMO-PP-0025",
          supplier_item_code: "VH-SAR-025",
          quantity: 9,
          unit: "pcs",
          rate_inr: 9400,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0040",
          product_passport_id: "DEMO-PP-0040",
          supplier_item_code: "VH-SAR-040",
          quantity: 6,
          unit: "pcs",
          rate_inr: 4100,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0065",
          product_passport_id: "DEMO-PP-0065",
          supplier_item_code: "VH-SAR-065",
          quantity: 13,
          unit: "pcs",
          rate_inr: 14e3,
          tax_percent_demo: 12
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0002",
      supplier_id: "DEMO-SUP-0008",
      supplier_invoice_number: "DEMO-0008-002",
      invoice_date: "2026-06-16",
      lines: [
        {
          item_id: "DEMO-ITM-0027",
          product_passport_id: "DEMO-PP-0027",
          supplier_item_code: "VH-FAB-027",
          quantity: 21,
          unit: "mtr",
          rate_inr: 2500,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0051",
          product_passport_id: "DEMO-PP-0051",
          supplier_item_code: "VH-LEH-051",
          quantity: 13,
          unit: "pcs",
          rate_inr: 22200,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0047",
          product_passport_id: "DEMO-PP-0047",
          supplier_item_code: "VH-LEH-047",
          quantity: 4,
          unit: "pcs",
          rate_inr: 26200,
          tax_percent_demo: 5
        },
        {
          item_id: "DEMO-ITM-0056",
          product_passport_id: "DEMO-PP-0056",
          supplier_item_code: "VH-DUP-056",
          quantity: 17,
          unit: "pcs",
          rate_inr: 3500,
          tax_percent_demo: 12
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0003",
      supplier_id: "DEMO-SUP-0008",
      supplier_invoice_number: "DEMO-0008-003",
      invoice_date: "2026-07-26",
      lines: [
        {
          item_id: "DEMO-ITM-0071",
          product_passport_id: "DEMO-PP-0071",
          supplier_item_code: "VH-BLO-071",
          quantity: 14,
          unit: "pcs",
          rate_inr: 3400,
          tax_percent_demo: 5
        },
        {
          item_id: "DEMO-ITM-0005",
          product_passport_id: "DEMO-PP-0005",
          supplier_item_code: "VH-BLO-005",
          quantity: 8,
          unit: "pcs",
          rate_inr: 3600,
          tax_percent_demo: 5
        },
        {
          item_id: "DEMO-ITM-0082",
          product_passport_id: "DEMO-PP-0082",
          supplier_item_code: "VH-LEH-082",
          quantity: 17,
          unit: "pcs",
          rate_inr: 17500,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0079",
          product_passport_id: "DEMO-PP-0079",
          supplier_item_code: "VH-DUP-079",
          quantity: 16,
          unit: "pcs",
          rate_inr: 2700,
          tax_percent_demo: 5
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0004",
      supplier_id: "DEMO-SUP-0008",
      supplier_invoice_number: "DEMO-0008-004",
      invoice_date: "2026-08-10",
      lines: [
        {
          item_id: "DEMO-ITM-0057",
          product_passport_id: "DEMO-PP-0057",
          supplier_item_code: "VH-KUR-057",
          quantity: 17,
          unit: "pcs",
          rate_inr: 4600,
          tax_percent_demo: 5
        },
        {
          item_id: "DEMO-ITM-0028",
          product_passport_id: "DEMO-PP-0028",
          supplier_item_code: "VH-SAR-028",
          quantity: 5,
          unit: "pcs",
          rate_inr: 7600,
          tax_percent_demo: 12
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0005",
      supplier_id: "DEMO-SUP-0008",
      supplier_invoice_number: "DEMO-0008-005",
      invoice_date: "2026-08-31",
      lines: [
        {
          item_id: "DEMO-ITM-0001",
          product_passport_id: "DEMO-PP-0001",
          supplier_item_code: "VH-DUP-001",
          quantity: 9,
          unit: "pcs",
          rate_inr: 1400,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0063",
          product_passport_id: "DEMO-PP-0063",
          supplier_item_code: "VH-LEH-063",
          quantity: 16,
          unit: "pcs",
          rate_inr: 28400,
          tax_percent_demo: 5
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0006",
      supplier_id: "DEMO-SUP-0004",
      supplier_invoice_number: "DEMO-0004-006",
      invoice_date: "2026-05-16",
      lines: [
        {
          item_id: "DEMO-ITM-0002",
          product_passport_id: "DEMO-PP-0002",
          supplier_item_code: "AW-BLO-002",
          quantity: 15,
          unit: "pcs",
          rate_inr: 5500,
          tax_percent_demo: 5
        },
        {
          item_id: "DEMO-ITM-0068",
          product_passport_id: "DEMO-PP-0068",
          supplier_item_code: "AW-LEH-068",
          quantity: 10,
          unit: "pcs",
          rate_inr: 28100,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0049",
          product_passport_id: "DEMO-PP-0049",
          supplier_item_code: "AW-SAR-049",
          quantity: 14,
          unit: "pcs",
          rate_inr: 5500,
          tax_percent_demo: 5
        },
        {
          item_id: "DEMO-ITM-0072",
          product_passport_id: "DEMO-PP-0072",
          supplier_item_code: "AW-FAB-072",
          quantity: 22,
          unit: "mtr",
          rate_inr: 1800,
          tax_percent_demo: 12
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0007",
      supplier_id: "DEMO-SUP-0004",
      supplier_invoice_number: "DEMO-0004-007",
      invoice_date: "2026-07-29",
      lines: [
        {
          item_id: "DEMO-ITM-0058",
          product_passport_id: "DEMO-PP-0058",
          supplier_item_code: "AW-KUR-058",
          quantity: 8,
          unit: "pcs",
          rate_inr: 4e3,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0081",
          product_passport_id: "DEMO-PP-0081",
          supplier_item_code: "AW-KUR-081",
          quantity: 16,
          unit: "pcs",
          rate_inr: 2e3,
          tax_percent_demo: 5
        },
        {
          item_id: "DEMO-ITM-0003",
          product_passport_id: "DEMO-PP-0003",
          supplier_item_code: "AW-DUP-003",
          quantity: 17,
          unit: "pcs",
          rate_inr: 3100,
          tax_percent_demo: 12
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0008",
      supplier_id: "DEMO-SUP-0010",
      supplier_invoice_number: "DEMO-0010-008",
      invoice_date: "2026-05-01",
      lines: [
        {
          item_id: "DEMO-ITM-0006",
          product_passport_id: "DEMO-PP-0006",
          supplier_item_code: "ST-DUP-006",
          quantity: 17,
          unit: "pcs",
          rate_inr: 3500,
          tax_percent_demo: 5
        },
        {
          item_id: "DEMO-ITM-0018",
          product_passport_id: "DEMO-PP-0018",
          supplier_item_code: "ST-SAR-018",
          quantity: 4,
          unit: "pcs",
          rate_inr: 4700,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0031",
          product_passport_id: "DEMO-PP-0031",
          supplier_item_code: "ST-LEH-031",
          quantity: 7,
          unit: "pcs",
          rate_inr: 17700,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0044",
          product_passport_id: "DEMO-PP-0044",
          supplier_item_code: "ST-LEH-044",
          quantity: 6,
          unit: "pcs",
          rate_inr: 12300,
          tax_percent_demo: 12
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0009",
      supplier_id: "DEMO-SUP-0010",
      supplier_invoice_number: "DEMO-0010-009",
      invoice_date: "2026-05-31",
      lines: [
        {
          item_id: "DEMO-ITM-0090",
          product_passport_id: "DEMO-PP-0090",
          supplier_item_code: "ST-DUP-090",
          quantity: 9,
          unit: "pcs",
          rate_inr: 1900,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0078",
          product_passport_id: "DEMO-PP-0078",
          supplier_item_code: "ST-LEH-078",
          quantity: 10,
          unit: "pcs",
          rate_inr: 12700,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0064",
          product_passport_id: "DEMO-PP-0064",
          supplier_item_code: "ST-LEH-064",
          quantity: 12,
          unit: "pcs",
          rate_inr: 15400,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0085",
          product_passport_id: "DEMO-PP-0085",
          supplier_item_code: "ST-KUR-085",
          quantity: 15,
          unit: "pcs",
          rate_inr: 2700,
          tax_percent_demo: 12
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0010",
      supplier_id: "DEMO-SUP-0010",
      supplier_invoice_number: "DEMO-0010-010",
      invoice_date: "2026-08-23",
      lines: [
        {
          item_id: "DEMO-ITM-0037",
          product_passport_id: "DEMO-PP-0037",
          supplier_item_code: "ST-LEH-037",
          quantity: 13,
          unit: "pcs",
          rate_inr: 16800,
          tax_percent_demo: 5
        },
        {
          item_id: "DEMO-ITM-0020",
          product_passport_id: "DEMO-PP-0020",
          supplier_item_code: "ST-LEH-020",
          quantity: 17,
          unit: "pcs",
          rate_inr: 19800,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0019",
          product_passport_id: "DEMO-PP-0019",
          supplier_item_code: "ST-SAR-019",
          quantity: 5,
          unit: "pcs",
          rate_inr: 6600,
          tax_percent_demo: 5
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0011",
      supplier_id: "DEMO-SUP-0010",
      supplier_invoice_number: "DEMO-0010-011",
      invoice_date: "2026-08-30",
      lines: [
        {
          item_id: "DEMO-ITM-0004",
          product_passport_id: "DEMO-PP-0004",
          supplier_item_code: "ST-DUP-004",
          quantity: 17,
          unit: "pcs",
          rate_inr: 1700,
          tax_percent_demo: 5
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0012",
      supplier_id: "DEMO-SUP-0005",
      supplier_invoice_number: "DEMO-0005-012",
      invoice_date: "2026-05-31",
      lines: [
        {
          item_id: "DEMO-ITM-0015",
          product_passport_id: "DEMO-PP-0015",
          supplier_item_code: "KT-SAR-015",
          quantity: 5,
          unit: "pcs",
          rate_inr: 13100,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0014",
          product_passport_id: "DEMO-PP-0014",
          supplier_item_code: "KT-SAR-014",
          quantity: 15,
          unit: "pcs",
          rate_inr: 5300,
          tax_percent_demo: 5
        },
        {
          item_id: "DEMO-ITM-0023",
          product_passport_id: "DEMO-PP-0023",
          supplier_item_code: "KT-LEH-023",
          quantity: 11,
          unit: "pcs",
          rate_inr: 26100,
          tax_percent_demo: 5
        },
        {
          item_id: "DEMO-ITM-0069",
          product_passport_id: "DEMO-PP-0069",
          supplier_item_code: "KT-SAR-069",
          quantity: 12,
          unit: "pcs",
          rate_inr: 13300,
          tax_percent_demo: 12
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0013",
      supplier_id: "DEMO-SUP-0005",
      supplier_invoice_number: "DEMO-0005-013",
      invoice_date: "2026-07-27",
      lines: [
        {
          item_id: "DEMO-ITM-0011",
          product_passport_id: "DEMO-PP-0011",
          supplier_item_code: "KT-LEH-011",
          quantity: 14,
          unit: "pcs",
          rate_inr: 22500,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0007",
          product_passport_id: "DEMO-PP-0007",
          supplier_item_code: "KT-LEH-007",
          quantity: 4,
          unit: "pcs",
          rate_inr: 11500,
          tax_percent_demo: 12
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0014",
      supplier_id: "DEMO-SUP-0005",
      supplier_invoice_number: "DEMO-0005-014",
      invoice_date: "2026-09-16",
      lines: [
        {
          item_id: "DEMO-ITM-0055",
          product_passport_id: "DEMO-PP-0055",
          supplier_item_code: "KT-KUR-055",
          quantity: 15,
          unit: "pcs",
          rate_inr: 7300,
          tax_percent_demo: 12
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0015",
      supplier_id: "DEMO-SUP-0001",
      supplier_invoice_number: "DEMO-0001-015",
      invoice_date: "2026-05-05",
      lines: [
        {
          item_id: "DEMO-ITM-0008",
          product_passport_id: "DEMO-PP-0008",
          supplier_item_code: "RT-KUR-008",
          quantity: 6,
          unit: "pcs",
          rate_inr: 3200,
          tax_percent_demo: 5
        },
        {
          item_id: "DEMO-ITM-0074",
          product_passport_id: "DEMO-PP-0074",
          supplier_item_code: "RT-BLO-074",
          quantity: 10,
          unit: "pcs",
          rate_inr: 2900,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0032",
          product_passport_id: "DEMO-PP-0032",
          supplier_item_code: "RT-FAB-032",
          quantity: 21,
          unit: "mtr",
          rate_inr: 700,
          tax_percent_demo: 5
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0016",
      supplier_id: "DEMO-SUP-0001",
      supplier_invoice_number: "DEMO-0001-016",
      invoice_date: "2026-06-03",
      lines: [
        {
          item_id: "DEMO-ITM-0077",
          product_passport_id: "DEMO-PP-0077",
          supplier_item_code: "RT-FAB-077",
          quantity: 26,
          unit: "mtr",
          rate_inr: 2400,
          tax_percent_demo: 5
        },
        {
          item_id: "DEMO-ITM-0054",
          product_passport_id: "DEMO-PP-0054",
          supplier_item_code: "RT-BLO-054",
          quantity: 6,
          unit: "pcs",
          rate_inr: 4200,
          tax_percent_demo: 5
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0017",
      supplier_id: "DEMO-SUP-0001",
      supplier_invoice_number: "DEMO-0001-017",
      invoice_date: "2026-07-10",
      lines: [
        {
          item_id: "DEMO-ITM-0070",
          product_passport_id: "DEMO-PP-0070",
          supplier_item_code: "RT-LEH-070",
          quantity: 17,
          unit: "pcs",
          rate_inr: 14400,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0033",
          product_passport_id: "DEMO-PP-0033",
          supplier_item_code: "RT-SAR-033",
          quantity: 17,
          unit: "pcs",
          rate_inr: 7300,
          tax_percent_demo: 5
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0018",
      supplier_id: "DEMO-SUP-0006",
      supplier_invoice_number: "DEMO-0006-018",
      invoice_date: "2026-05-01",
      lines: [
        {
          item_id: "DEMO-ITM-0053",
          product_passport_id: "DEMO-PP-0053",
          supplier_item_code: "BH-SAR-053",
          quantity: 12,
          unit: "pcs",
          rate_inr: 13800,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0038",
          product_passport_id: "DEMO-PP-0038",
          supplier_item_code: "BH-KUR-038",
          quantity: 6,
          unit: "pcs",
          rate_inr: 4300,
          tax_percent_demo: 5
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0019",
      supplier_id: "DEMO-SUP-0006",
      supplier_invoice_number: "DEMO-0006-019",
      invoice_date: "2026-06-22",
      lines: [
        {
          item_id: "DEMO-ITM-0043",
          product_passport_id: "DEMO-PP-0043",
          supplier_item_code: "BH-FAB-043",
          quantity: 18,
          unit: "mtr",
          rate_inr: 1800,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0045",
          product_passport_id: "DEMO-PP-0045",
          supplier_item_code: "BH-LEH-045",
          quantity: 11,
          unit: "pcs",
          rate_inr: 27e3,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0088",
          product_passport_id: "DEMO-PP-0088",
          supplier_item_code: "BH-DUP-088",
          quantity: 5,
          unit: "pcs",
          rate_inr: 4100,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0083",
          product_passport_id: "DEMO-PP-0083",
          supplier_item_code: "BH-LEH-083",
          quantity: 5,
          unit: "pcs",
          rate_inr: 29e3,
          tax_percent_demo: 12
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0020",
      supplier_id: "DEMO-SUP-0006",
      supplier_invoice_number: "DEMO-0006-020",
      invoice_date: "2026-08-24",
      lines: [
        {
          item_id: "DEMO-ITM-0026",
          product_passport_id: "DEMO-PP-0026",
          supplier_item_code: "BH-SAR-026",
          quantity: 9,
          unit: "pcs",
          rate_inr: 9500,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0042",
          product_passport_id: "DEMO-PP-0042",
          supplier_item_code: "BH-SAR-042",
          quantity: 10,
          unit: "pcs",
          rate_inr: 6300,
          tax_percent_demo: 5
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0021",
      supplier_id: "DEMO-SUP-0006",
      supplier_invoice_number: "DEMO-0006-021",
      invoice_date: "2026-09-01",
      lines: [
        {
          item_id: "DEMO-ITM-0094",
          product_passport_id: "DEMO-PP-0094",
          supplier_item_code: "BH-FAB-094",
          quantity: 9,
          unit: "mtr",
          rate_inr: 2100,
          tax_percent_demo: 5
        },
        {
          item_id: "DEMO-ITM-0084",
          product_passport_id: "DEMO-PP-0084",
          supplier_item_code: "BH-BLO-084",
          quantity: 7,
          unit: "pcs",
          rate_inr: 4300,
          tax_percent_demo: 12
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0022",
      supplier_id: "DEMO-SUP-0006",
      supplier_invoice_number: "DEMO-0006-022",
      invoice_date: "2026-09-11",
      lines: [
        {
          item_id: "DEMO-ITM-0012",
          product_passport_id: "DEMO-PP-0012",
          supplier_item_code: "BH-LEH-012",
          quantity: 8,
          unit: "pcs",
          rate_inr: 20500,
          tax_percent_demo: 5
        },
        {
          item_id: "DEMO-ITM-0075",
          product_passport_id: "DEMO-PP-0075",
          supplier_item_code: "BH-LEH-075",
          quantity: 15,
          unit: "pcs",
          rate_inr: 22500,
          tax_percent_demo: 5
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0023",
      supplier_id: "DEMO-SUP-0006",
      supplier_invoice_number: "DEMO-0006-023",
      invoice_date: "2026-09-19",
      lines: [
        {
          item_id: "DEMO-ITM-0009",
          product_passport_id: "DEMO-PP-0009",
          supplier_item_code: "BH-SAR-009",
          quantity: 12,
          unit: "pcs",
          rate_inr: 9e3,
          tax_percent_demo: 5
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0024",
      supplier_id: "DEMO-SUP-0007",
      supplier_invoice_number: "DEMO-0007-024",
      invoice_date: "2026-05-05",
      lines: [
        {
          item_id: "DEMO-ITM-0089",
          product_passport_id: "DEMO-PP-0089",
          supplier_item_code: "NF-LEH-089",
          quantity: 4,
          unit: "pcs",
          rate_inr: 17500,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0021",
          product_passport_id: "DEMO-PP-0021",
          supplier_item_code: "NF-LEH-021",
          quantity: 7,
          unit: "pcs",
          rate_inr: 25600,
          tax_percent_demo: 5
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0025",
      supplier_id: "DEMO-SUP-0007",
      supplier_invoice_number: "DEMO-0007-025",
      invoice_date: "2026-06-15",
      lines: [
        {
          item_id: "DEMO-ITM-0039",
          product_passport_id: "DEMO-PP-0039",
          supplier_item_code: "NF-SAR-039",
          quantity: 11,
          unit: "pcs",
          rate_inr: 7800,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0092",
          product_passport_id: "DEMO-PP-0092",
          supplier_item_code: "NF-SAR-092",
          quantity: 13,
          unit: "pcs",
          rate_inr: 8400,
          tax_percent_demo: 5
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0026",
      supplier_id: "DEMO-SUP-0007",
      supplier_invoice_number: "DEMO-0007-026",
      invoice_date: "2026-07-14",
      lines: [
        {
          item_id: "DEMO-ITM-0052",
          product_passport_id: "DEMO-PP-0052",
          supplier_item_code: "NF-BLO-052",
          quantity: 4,
          unit: "pcs",
          rate_inr: 4300,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0022",
          product_passport_id: "DEMO-PP-0022",
          supplier_item_code: "NF-DUP-022",
          quantity: 4,
          unit: "pcs",
          rate_inr: 3900,
          tax_percent_demo: 5
        },
        {
          item_id: "DEMO-ITM-0013",
          product_passport_id: "DEMO-PP-0013",
          supplier_item_code: "NF-BLO-013",
          quantity: 12,
          unit: "pcs",
          rate_inr: 4e3,
          tax_percent_demo: 5
        },
        {
          item_id: "DEMO-ITM-0035",
          product_passport_id: "DEMO-PP-0035",
          supplier_item_code: "NF-SAR-035",
          quantity: 10,
          unit: "pcs",
          rate_inr: 8900,
          tax_percent_demo: 12
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0027",
      supplier_id: "DEMO-SUP-0007",
      supplier_invoice_number: "DEMO-0007-027",
      invoice_date: "2026-09-12",
      lines: [
        {
          item_id: "DEMO-ITM-0010",
          product_passport_id: "DEMO-PP-0010",
          supplier_item_code: "NF-FAB-010",
          quantity: 17,
          unit: "mtr",
          rate_inr: 1700,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0093",
          product_passport_id: "DEMO-PP-0093",
          supplier_item_code: "NF-FAB-093",
          quantity: 26,
          unit: "mtr",
          rate_inr: 2600,
          tax_percent_demo: 5
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0028",
      supplier_id: "DEMO-SUP-0002",
      supplier_invoice_number: "DEMO-0002-028",
      invoice_date: "2026-05-26",
      lines: [
        {
          item_id: "DEMO-ITM-0036",
          product_passport_id: "DEMO-PP-0036",
          supplier_item_code: "MF-SAR-036",
          quantity: 15,
          unit: "pcs",
          rate_inr: 5300,
          tax_percent_demo: 5
        },
        {
          item_id: "DEMO-ITM-0017",
          product_passport_id: "DEMO-PP-0017",
          supplier_item_code: "MF-BLO-017",
          quantity: 4,
          unit: "pcs",
          rate_inr: 2800,
          tax_percent_demo: 5
        },
        {
          item_id: "DEMO-ITM-0061",
          product_passport_id: "DEMO-PP-0061",
          supplier_item_code: "MF-LEH-061",
          quantity: 13,
          unit: "pcs",
          rate_inr: 23600,
          tax_percent_demo: 12
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0029",
      supplier_id: "DEMO-SUP-0002",
      supplier_invoice_number: "DEMO-0002-029",
      invoice_date: "2026-07-20",
      lines: [
        {
          item_id: "DEMO-ITM-0062",
          product_passport_id: "DEMO-PP-0062",
          supplier_item_code: "MF-SAR-062",
          quantity: 12,
          unit: "pcs",
          rate_inr: 7e3,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0050",
          product_passport_id: "DEMO-PP-0050",
          supplier_item_code: "MF-DUP-050",
          quantity: 6,
          unit: "pcs",
          rate_inr: 3200,
          tax_percent_demo: 12
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0030",
      supplier_id: "DEMO-SUP-0002",
      supplier_invoice_number: "DEMO-0002-030",
      invoice_date: "2026-07-27",
      lines: [
        {
          item_id: "DEMO-ITM-0091",
          product_passport_id: "DEMO-PP-0091",
          supplier_item_code: "MF-LEH-091",
          quantity: 12,
          unit: "pcs",
          rate_inr: 27500,
          tax_percent_demo: 5
        },
        {
          item_id: "DEMO-ITM-0048",
          product_passport_id: "DEMO-PP-0048",
          supplier_item_code: "MF-LEH-048",
          quantity: 14,
          unit: "pcs",
          rate_inr: 20200,
          tax_percent_demo: 5
        },
        {
          item_id: "DEMO-ITM-0087",
          product_passport_id: "DEMO-PP-0087",
          supplier_item_code: "MF-LEH-087",
          quantity: 15,
          unit: "pcs",
          rate_inr: 21e3,
          tax_percent_demo: 5
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0031",
      supplier_id: "DEMO-SUP-0002",
      supplier_invoice_number: "DEMO-0002-031",
      invoice_date: "2026-09-01",
      lines: [
        {
          item_id: "DEMO-ITM-0016",
          product_passport_id: "DEMO-PP-0016",
          supplier_item_code: "MF-LEH-016",
          quantity: 17,
          unit: "pcs",
          rate_inr: 19400,
          tax_percent_demo: 5
        },
        {
          item_id: "DEMO-ITM-0066",
          product_passport_id: "DEMO-PP-0066",
          supplier_item_code: "MF-SAR-066",
          quantity: 12,
          unit: "pcs",
          rate_inr: 5600,
          tax_percent_demo: 5
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0032",
      supplier_id: "DEMO-SUP-0002",
      supplier_invoice_number: "DEMO-0002-032",
      invoice_date: "2026-09-06",
      lines: [
        {
          item_id: "DEMO-ITM-0076",
          product_passport_id: "DEMO-PP-0076",
          supplier_item_code: "MF-SAR-076",
          quantity: 13,
          unit: "pcs",
          rate_inr: 7400,
          tax_percent_demo: 5
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0033",
      supplier_id: "DEMO-SUP-0003",
      supplier_invoice_number: "DEMO-0003-033",
      invoice_date: "2026-05-21",
      lines: [
        {
          item_id: "DEMO-ITM-0024",
          product_passport_id: "DEMO-PP-0024",
          supplier_item_code: "SS-LEH-024",
          quantity: 9,
          unit: "pcs",
          rate_inr: 16600,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0067",
          product_passport_id: "DEMO-PP-0067",
          supplier_item_code: "SS-SAR-067",
          quantity: 9,
          unit: "pcs",
          rate_inr: 4500,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0073",
          product_passport_id: "DEMO-PP-0073",
          supplier_item_code: "SS-KUR-073",
          quantity: 16,
          unit: "pcs",
          rate_inr: 2600,
          tax_percent_demo: 5
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0034",
      supplier_id: "DEMO-SUP-0009",
      supplier_invoice_number: "DEMO-0009-034",
      invoice_date: "2026-05-05",
      lines: [
        {
          item_id: "DEMO-ITM-0029",
          product_passport_id: "DEMO-PP-0029",
          supplier_item_code: "RW-BLO-029",
          quantity: 7,
          unit: "pcs",
          rate_inr: 3200,
          tax_percent_demo: 5
        },
        {
          item_id: "DEMO-ITM-0060",
          product_passport_id: "DEMO-PP-0060",
          supplier_item_code: "RW-KUR-060",
          quantity: 11,
          unit: "pcs",
          rate_inr: 8700,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0086",
          product_passport_id: "DEMO-PP-0086",
          supplier_item_code: "RW-BLO-086",
          quantity: 4,
          unit: "pcs",
          rate_inr: 1900,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0059",
          product_passport_id: "DEMO-PP-0059",
          supplier_item_code: "RW-DUP-059",
          quantity: 14,
          unit: "pcs",
          rate_inr: 3100,
          tax_percent_demo: 12
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0035",
      supplier_id: "DEMO-SUP-0009",
      supplier_invoice_number: "DEMO-0009-035",
      invoice_date: "2026-07-17",
      lines: [
        {
          item_id: "DEMO-ITM-0030",
          product_passport_id: "DEMO-PP-0030",
          supplier_item_code: "RW-SAR-030",
          quantity: 15,
          unit: "pcs",
          rate_inr: 13900,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0041",
          product_passport_id: "DEMO-PP-0041",
          supplier_item_code: "RW-SAR-041",
          quantity: 10,
          unit: "pcs",
          rate_inr: 12700,
          tax_percent_demo: 12
        },
        {
          item_id: "DEMO-ITM-0080",
          product_passport_id: "DEMO-PP-0080",
          supplier_item_code: "RW-DUP-080",
          quantity: 11,
          unit: "pcs",
          rate_inr: 2400,
          tax_percent_demo: 5
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    },
    {
      id: "DEMO-PUR-0036",
      supplier_id: "DEMO-SUP-0009",
      supplier_invoice_number: "DEMO-0009-036",
      invoice_date: "2026-09-02",
      lines: [
        {
          item_id: "DEMO-ITM-0046",
          product_passport_id: "DEMO-PP-0046",
          supplier_item_code: "RW-DUP-046",
          quantity: 10,
          unit: "pcs",
          rate_inr: 4400,
          tax_percent_demo: 12
        }
      ],
      status: "finalized",
      source: "manual_demo_fixture",
      document_id: null,
      is_synthetic: true
    }
  ],
  godown_transfers: [
    {
      id: "DEMO-TRF-0001",
      date: "2026-05-06",
      product_passport_id: "DEMO-PP-0031",
      quantity: 4,
      source_location_id: "LOC-MAIN",
      destination_location_id: "LOC-DISPLAY",
      status: "submitted"
    },
    {
      id: "DEMO-TRF-0002",
      date: "2026-05-07",
      product_passport_id: "DEMO-PP-0034",
      quantity: 3,
      source_location_id: "LOC-MAIN",
      destination_location_id: "LOC-DISPLAY",
      status: "submitted"
    },
    {
      id: "DEMO-TRF-0003",
      date: "2026-05-11",
      product_passport_id: "DEMO-PP-0025",
      quantity: 2,
      source_location_id: "LOC-MAIN",
      destination_location_id: "LOC-DISPLAY",
      status: "submitted"
    },
    {
      id: "DEMO-TRF-0004",
      date: "2026-05-25",
      product_passport_id: "DEMO-PP-0040",
      quantity: 2,
      source_location_id: "LOC-MAIN",
      destination_location_id: "LOC-STORE",
      status: "submitted"
    },
    {
      id: "DEMO-TRF-0005",
      date: "2026-06-06",
      product_passport_id: "DEMO-PP-0049",
      quantity: 2,
      source_location_id: "LOC-MAIN",
      destination_location_id: "LOC-STORE",
      status: "submitted"
    },
    {
      id: "DEMO-TRF-0006",
      date: "2026-06-26",
      product_passport_id: "DEMO-PP-0043",
      quantity: 4,
      source_location_id: "LOC-MAIN",
      destination_location_id: "LOC-STORE",
      status: "submitted"
    },
    {
      id: "DEMO-TRF-0007",
      date: "2026-07-01",
      product_passport_id: "DEMO-PP-0067",
      quantity: 2,
      source_location_id: "LOC-MAIN",
      destination_location_id: "LOC-DISPLAY",
      status: "submitted"
    },
    {
      id: "DEMO-TRF-0008",
      date: "2026-07-04",
      product_passport_id: "DEMO-PP-0061",
      quantity: 3,
      source_location_id: "LOC-MAIN",
      destination_location_id: "LOC-DISPLAY",
      status: "submitted"
    },
    {
      id: "DEMO-TRF-0009",
      date: "2026-07-12",
      product_passport_id: "DEMO-PP-0070",
      quantity: 3,
      source_location_id: "LOC-MAIN",
      destination_location_id: "LOC-DISPLAY",
      status: "submitted"
    },
    {
      id: "DEMO-TRF-0010",
      date: "2026-07-18",
      product_passport_id: "DEMO-PP-0052",
      quantity: 4,
      source_location_id: "LOC-MAIN",
      destination_location_id: "LOC-STORE",
      status: "submitted"
    },
    {
      id: "DEMO-TRF-0011",
      date: "2026-08-05",
      product_passport_id: "DEMO-PP-0022",
      quantity: 3,
      source_location_id: "LOC-MAIN",
      destination_location_id: "LOC-STORE",
      status: "submitted"
    },
    {
      id: "DEMO-TRF-0012",
      date: "2026-08-06",
      product_passport_id: "DEMO-PP-0088",
      quantity: 3,
      source_location_id: "LOC-MAIN",
      destination_location_id: "LOC-DISPLAY",
      status: "submitted"
    },
    {
      id: "DEMO-TRF-0013",
      date: "2026-08-08",
      product_passport_id: "DEMO-PP-0091",
      quantity: 1,
      source_location_id: "LOC-MAIN",
      destination_location_id: "LOC-DISPLAY",
      status: "submitted"
    },
    {
      id: "DEMO-TRF-0014",
      date: "2026-08-10",
      product_passport_id: "DEMO-PP-0082",
      quantity: 4,
      source_location_id: "LOC-MAIN",
      destination_location_id: "LOC-DISPLAY",
      status: "submitted"
    },
    {
      id: "DEMO-TRF-0015",
      date: "2026-08-11",
      product_passport_id: "DEMO-PP-0058",
      quantity: 2,
      source_location_id: "LOC-MAIN",
      destination_location_id: "LOC-STORE",
      status: "submitted"
    },
    {
      id: "DEMO-TRF-0016",
      date: "2026-08-11",
      product_passport_id: "DEMO-PP-0079",
      quantity: 3,
      source_location_id: "LOC-MAIN",
      destination_location_id: "LOC-DISPLAY",
      status: "submitted"
    },
    {
      id: "DEMO-TRF-0017",
      date: "2026-08-20",
      product_passport_id: "DEMO-PP-0064",
      quantity: 2,
      source_location_id: "LOC-MAIN",
      destination_location_id: "LOC-DISPLAY",
      status: "submitted"
    },
    {
      id: "DEMO-TRF-0018",
      date: "2026-08-22",
      product_passport_id: "DEMO-PP-0013",
      quantity: 3,
      source_location_id: "LOC-MAIN",
      destination_location_id: "LOC-STORE",
      status: "submitted"
    },
    {
      id: "DEMO-TRF-0019",
      date: "2026-08-26",
      product_passport_id: "DEMO-PP-0028",
      quantity: 1,
      source_location_id: "LOC-MAIN",
      destination_location_id: "LOC-STORE",
      status: "submitted"
    },
    {
      id: "DEMO-TRF-0020",
      date: "2026-08-26",
      product_passport_id: "DEMO-PP-0073",
      quantity: 4,
      source_location_id: "LOC-MAIN",
      destination_location_id: "LOC-STORE",
      status: "submitted"
    },
    {
      id: "DEMO-TRF-0021",
      date: "2026-08-26",
      product_passport_id: "DEMO-PP-0085",
      quantity: 3,
      source_location_id: "LOC-MAIN",
      destination_location_id: "LOC-STORE",
      status: "submitted"
    },
    {
      id: "DEMO-TRF-0022",
      date: "2026-09-05",
      product_passport_id: "DEMO-PP-0004",
      quantity: 1,
      source_location_id: "LOC-MAIN",
      destination_location_id: "LOC-STORE",
      status: "submitted"
    },
    {
      id: "DEMO-TRF-0023",
      date: "2026-09-05",
      product_passport_id: "DEMO-PP-0037",
      quantity: 2,
      source_location_id: "LOC-MAIN",
      destination_location_id: "LOC-STORE",
      status: "submitted"
    },
    {
      id: "DEMO-TRF-0024",
      date: "2026-09-05",
      product_passport_id: "DEMO-PP-0046",
      quantity: 4,
      source_location_id: "LOC-MAIN",
      destination_location_id: "LOC-DISPLAY",
      status: "submitted"
    },
    {
      id: "DEMO-TRF-0025",
      date: "2026-09-05",
      product_passport_id: "DEMO-PP-0094",
      quantity: 3,
      source_location_id: "LOC-MAIN",
      destination_location_id: "LOC-STORE",
      status: "submitted"
    },
    {
      id: "DEMO-TRF-0026",
      date: "2026-09-08",
      product_passport_id: "DEMO-PP-0007",
      quantity: 3,
      source_location_id: "LOC-MAIN",
      destination_location_id: "LOC-DISPLAY",
      status: "submitted"
    },
    {
      id: "DEMO-TRF-0027",
      date: "2026-09-08",
      product_passport_id: "DEMO-PP-0019",
      quantity: 4,
      source_location_id: "LOC-MAIN",
      destination_location_id: "LOC-STORE",
      status: "submitted"
    },
    {
      id: "DEMO-TRF-0028",
      date: "2026-09-11",
      product_passport_id: "DEMO-PP-0076",
      quantity: 3,
      source_location_id: "LOC-MAIN",
      destination_location_id: "LOC-STORE",
      status: "submitted"
    },
    {
      id: "DEMO-TRF-0029",
      date: "2026-09-12",
      product_passport_id: "DEMO-PP-0001",
      quantity: 3,
      source_location_id: "LOC-MAIN",
      destination_location_id: "LOC-DISPLAY",
      status: "submitted"
    },
    {
      id: "DEMO-TRF-0030",
      date: "2026-09-14",
      product_passport_id: "DEMO-PP-0016",
      quantity: 2,
      source_location_id: "LOC-MAIN",
      destination_location_id: "LOC-DISPLAY",
      status: "submitted"
    },
    {
      id: "DEMO-TRF-0031",
      date: "2026-09-15",
      product_passport_id: "DEMO-PP-0010",
      quantity: 1,
      source_location_id: "LOC-MAIN",
      destination_location_id: "LOC-DISPLAY",
      status: "submitted"
    }
  ],
  job_issues: [
    {
      id: "DEMO-JOB-0017",
      product_passport_id: "DEMO-PP-0008",
      item_id: "DEMO-ITM-0008",
      worker_id: "DEMO-WRK-0002",
      issued_on: "2026-08-11",
      due_on: "2026-08-14",
      issued_qty: 1,
      unit: "pcs",
      work_type: "Stitching",
      received_qty: 1,
      outstanding_qty: 0,
      status: "completed"
    },
    {
      id: "DEMO-JOB-0026",
      product_passport_id: "DEMO-PP-0011",
      item_id: "DEMO-ITM-0011",
      worker_id: "DEMO-WRK-0003",
      issued_on: "2026-08-11",
      due_on: "2026-08-18",
      issued_qty: 1,
      unit: "pcs",
      work_type: "Dyeing",
      received_qty: 1,
      outstanding_qty: 0,
      status: "completed"
    },
    {
      id: "DEMO-JOB-0039",
      product_passport_id: "DEMO-PP-0058",
      item_id: "DEMO-ITM-0058",
      worker_id: "DEMO-WRK-0008",
      issued_on: "2026-08-11",
      due_on: "2026-08-16",
      issued_qty: 2,
      unit: "pcs",
      work_type: "Beadwork",
      received_qty: 2,
      outstanding_qty: 0,
      status: "completed"
    },
    {
      id: "DEMO-JOB-0021",
      product_passport_id: "DEMO-PP-0051",
      item_id: "DEMO-ITM-0051",
      worker_id: "DEMO-WRK-0006",
      issued_on: "2026-08-12",
      due_on: "2026-08-18",
      issued_qty: 3,
      unit: "pcs",
      work_type: "Finishing",
      received_qty: 3,
      outstanding_qty: 0,
      status: "completed"
    },
    {
      id: "DEMO-JOB-0038",
      product_passport_id: "DEMO-PP-0072",
      item_id: "DEMO-ITM-0072",
      worker_id: "DEMO-WRK-0007",
      issued_on: "2026-08-12",
      due_on: "2026-08-22",
      issued_qty: 3,
      unit: "mtr",
      work_type: "Alterations",
      received_qty: 3,
      outstanding_qty: 0,
      status: "completed"
    },
    {
      id: "DEMO-JOB-0006",
      product_passport_id: "DEMO-PP-0069",
      item_id: "DEMO-ITM-0069",
      worker_id: "DEMO-WRK-0007",
      issued_on: "2026-08-14",
      due_on: "2026-08-19",
      issued_qty: 1,
      unit: "pcs",
      work_type: "Alterations",
      received_qty: 1,
      outstanding_qty: 0,
      status: "completed"
    },
    {
      id: "DEMO-JOB-0001",
      product_passport_id: "DEMO-PP-0029",
      item_id: "DEMO-ITM-0029",
      worker_id: "DEMO-WRK-0002",
      issued_on: "2026-08-16",
      due_on: "2026-08-21",
      issued_qty: 2,
      unit: "pcs",
      work_type: "Stitching",
      received_qty: 2,
      outstanding_qty: 0,
      status: "completed"
    },
    {
      id: "DEMO-JOB-0010",
      product_passport_id: "DEMO-PP-0034",
      item_id: "DEMO-ITM-0034",
      worker_id: "DEMO-WRK-0003",
      issued_on: "2026-08-17",
      due_on: "2026-08-23",
      issued_qty: 1,
      unit: "pcs",
      work_type: "Dyeing",
      received_qty: 1,
      outstanding_qty: 0,
      status: "completed"
    },
    {
      id: "DEMO-JOB-0024",
      product_passport_id: "DEMO-PP-0079",
      item_id: "DEMO-ITM-0079",
      worker_id: "DEMO-WRK-0001",
      issued_on: "2026-08-19",
      due_on: "2026-08-28",
      issued_qty: 1,
      unit: "pcs",
      work_type: "Embroidery",
      received_qty: 0,
      outstanding_qty: 1,
      status: "in_progress"
    },
    {
      id: "DEMO-JOB-0013",
      product_passport_id: "DEMO-PP-0083",
      item_id: "DEMO-ITM-0083",
      worker_id: "DEMO-WRK-0006",
      issued_on: "2026-08-24",
      due_on: "2026-09-03",
      issued_qty: 1,
      unit: "pcs",
      work_type: "Finishing",
      received_qty: 0,
      outstanding_qty: 1,
      status: "in_progress"
    },
    {
      id: "DEMO-JOB-0002",
      product_passport_id: "DEMO-PP-0078",
      item_id: "DEMO-ITM-0078",
      worker_id: "DEMO-WRK-0003",
      issued_on: "2026-08-25",
      due_on: "2026-09-27",
      issued_qty: 3,
      unit: "pcs",
      work_type: "Dyeing",
      received_qty: 2,
      outstanding_qty: 1,
      status: "partial"
    },
    {
      id: "DEMO-JOB-0007",
      product_passport_id: "DEMO-PP-0006",
      item_id: "DEMO-ITM-0006",
      worker_id: "DEMO-WRK-0008",
      issued_on: "2026-08-26",
      due_on: "2026-09-01",
      issued_qty: 1,
      unit: "pcs",
      work_type: "Beadwork",
      received_qty: 1,
      outstanding_qty: 0,
      status: "completed"
    },
    {
      id: "DEMO-JOB-0008",
      product_passport_id: "DEMO-PP-0088",
      item_id: "DEMO-ITM-0088",
      worker_id: "DEMO-WRK-0001",
      issued_on: "2026-08-26",
      due_on: "2026-09-25",
      issued_qty: 1,
      unit: "pcs",
      work_type: "Embroidery",
      received_qty: 0,
      outstanding_qty: 1,
      status: "in_progress"
    },
    {
      id: "DEMO-JOB-0020",
      product_passport_id: "DEMO-PP-0037",
      item_id: "DEMO-ITM-0037",
      worker_id: "DEMO-WRK-0005",
      issued_on: "2026-08-26",
      due_on: "2026-08-29",
      issued_qty: 1,
      unit: "pcs",
      work_type: "Blouse stitching",
      received_qty: 1,
      outstanding_qty: 0,
      status: "completed"
    },
    {
      id: "DEMO-JOB-0034",
      product_passport_id: "DEMO-PP-0068",
      item_id: "DEMO-ITM-0068",
      worker_id: "DEMO-WRK-0003",
      issued_on: "2026-08-26",
      due_on: "2026-08-30",
      issued_qty: 1,
      unit: "pcs",
      work_type: "Dyeing",
      received_qty: 1,
      outstanding_qty: 0,
      status: "completed"
    },
    {
      id: "DEMO-JOB-0025",
      product_passport_id: "DEMO-PP-0061",
      item_id: "DEMO-ITM-0061",
      worker_id: "DEMO-WRK-0002",
      issued_on: "2026-08-27",
      due_on: "2026-09-06",
      issued_qty: 3,
      unit: "pcs",
      work_type: "Stitching",
      received_qty: 3,
      outstanding_qty: 0,
      status: "completed"
    },
    {
      id: "DEMO-JOB-0035",
      product_passport_id: "DEMO-PP-0036",
      item_id: "DEMO-ITM-0036",
      worker_id: "DEMO-WRK-0004",
      issued_on: "2026-08-27",
      due_on: "2026-09-12",
      issued_qty: 1,
      unit: "pcs",
      work_type: "Zardozi",
      received_qty: 0,
      outstanding_qty: 1,
      status: "in_progress"
    },
    {
      id: "DEMO-JOB-0028",
      product_passport_id: "DEMO-PP-0047",
      item_id: "DEMO-ITM-0047",
      worker_id: "DEMO-WRK-0005",
      issued_on: "2026-08-28",
      due_on: "2026-09-18",
      issued_qty: 2,
      unit: "pcs",
      work_type: "Blouse stitching",
      received_qty: 1,
      outstanding_qty: 1,
      status: "partial"
    },
    {
      id: "DEMO-JOB-0032",
      product_passport_id: "DEMO-PP-0003",
      item_id: "DEMO-ITM-0003",
      worker_id: "DEMO-WRK-0001",
      issued_on: "2026-08-28",
      due_on: "2026-09-25",
      issued_qty: 1,
      unit: "pcs",
      work_type: "Embroidery",
      received_qty: 0,
      outstanding_qty: 1,
      status: "in_progress"
    },
    {
      id: "DEMO-JOB-0037",
      product_passport_id: "DEMO-PP-0080",
      item_id: "DEMO-ITM-0080",
      worker_id: "DEMO-WRK-0006",
      issued_on: "2026-08-28",
      due_on: "2026-09-02",
      issued_qty: 3,
      unit: "pcs",
      work_type: "Finishing",
      received_qty: 3,
      outstanding_qty: 0,
      status: "completed"
    },
    {
      id: "DEMO-JOB-0015",
      product_passport_id: "DEMO-PP-0030",
      item_id: "DEMO-ITM-0030",
      worker_id: "DEMO-WRK-0008",
      issued_on: "2026-08-31",
      due_on: "2026-09-05",
      issued_qty: 3,
      unit: "pcs",
      work_type: "Beadwork",
      received_qty: 0,
      outstanding_qty: 3,
      status: "in_progress"
    },
    {
      id: "DEMO-JOB-0014",
      product_passport_id: "DEMO-PP-0022",
      item_id: "DEMO-ITM-0022",
      worker_id: "DEMO-WRK-0007",
      issued_on: "2026-09-01",
      due_on: "2026-09-09",
      issued_qty: 2,
      unit: "pcs",
      work_type: "Alterations",
      received_qty: 0,
      outstanding_qty: 2,
      status: "in_progress"
    },
    {
      id: "DEMO-JOB-0019",
      product_passport_id: "DEMO-PP-0060",
      item_id: "DEMO-ITM-0060",
      worker_id: "DEMO-WRK-0004",
      issued_on: "2026-09-02",
      due_on: "2026-09-12",
      issued_qty: 1,
      unit: "pcs",
      work_type: "Zardozi",
      received_qty: 0,
      outstanding_qty: 1,
      status: "in_progress"
    },
    {
      id: "DEMO-JOB-0022",
      product_passport_id: "DEMO-PP-0067",
      item_id: "DEMO-ITM-0067",
      worker_id: "DEMO-WRK-0007",
      issued_on: "2026-09-03",
      due_on: "2026-10-03",
      issued_qty: 1,
      unit: "pcs",
      work_type: "Alterations",
      received_qty: 0,
      outstanding_qty: 1,
      status: "in_progress"
    },
    {
      id: "DEMO-JOB-0029",
      product_passport_id: "DEMO-PP-0026",
      item_id: "DEMO-ITM-0026",
      worker_id: "DEMO-WRK-0006",
      issued_on: "2026-09-03",
      due_on: "2026-10-02",
      issued_qty: 1,
      unit: "pcs",
      work_type: "Finishing",
      received_qty: 0,
      outstanding_qty: 1,
      status: "in_progress"
    },
    {
      id: "DEMO-JOB-0004",
      product_passport_id: "DEMO-PP-0023",
      item_id: "DEMO-ITM-0023",
      worker_id: "DEMO-WRK-0005",
      issued_on: "2026-09-04",
      due_on: "2026-09-10",
      issued_qty: 2,
      unit: "pcs",
      work_type: "Blouse stitching",
      received_qty: 0,
      outstanding_qty: 2,
      status: "in_progress"
    },
    {
      id: "DEMO-JOB-0005",
      product_passport_id: "DEMO-PP-0014",
      item_id: "DEMO-ITM-0014",
      worker_id: "DEMO-WRK-0006",
      issued_on: "2026-09-06",
      due_on: "2026-09-30",
      issued_qty: 2,
      unit: "pcs",
      work_type: "Finishing",
      received_qty: 1,
      outstanding_qty: 1,
      status: "partial"
    },
    {
      id: "DEMO-JOB-0012",
      product_passport_id: "DEMO-PP-0071",
      item_id: "DEMO-ITM-0071",
      worker_id: "DEMO-WRK-0005",
      issued_on: "2026-09-07",
      due_on: "2026-10-03",
      issued_qty: 3,
      unit: "pcs",
      work_type: "Blouse stitching",
      received_qty: 2,
      outstanding_qty: 1,
      status: "partial"
    },
    {
      id: "DEMO-JOB-0031",
      product_passport_id: "DEMO-PP-0040",
      item_id: "DEMO-ITM-0040",
      worker_id: "DEMO-WRK-0008",
      issued_on: "2026-09-07",
      due_on: "2026-09-28",
      issued_qty: 3,
      unit: "pcs",
      work_type: "Beadwork",
      received_qty: 2,
      outstanding_qty: 1,
      status: "partial"
    },
    {
      id: "DEMO-JOB-0003",
      product_passport_id: "DEMO-PP-0043",
      item_id: "DEMO-ITM-0043",
      worker_id: "DEMO-WRK-0004",
      issued_on: "2026-09-13",
      due_on: "2026-09-26",
      issued_qty: 1,
      unit: "mtr",
      work_type: "Zardozi",
      received_qty: 0,
      outstanding_qty: 1,
      status: "in_progress"
    },
    {
      id: "DEMO-JOB-0016",
      product_passport_id: "DEMO-PP-0074",
      item_id: "DEMO-ITM-0074",
      worker_id: "DEMO-WRK-0001",
      issued_on: "2026-09-13",
      due_on: "2026-09-28",
      issued_qty: 3,
      unit: "pcs",
      work_type: "Embroidery",
      received_qty: 0,
      outstanding_qty: 3,
      status: "in_progress"
    },
    {
      id: "DEMO-JOB-0033",
      product_passport_id: "DEMO-PP-0045",
      item_id: "DEMO-ITM-0045",
      worker_id: "DEMO-WRK-0002",
      issued_on: "2026-09-13",
      due_on: "2026-09-23",
      issued_qty: 3,
      unit: "pcs",
      work_type: "Stitching",
      received_qty: 0,
      outstanding_qty: 3,
      status: "in_progress"
    },
    {
      id: "DEMO-JOB-0009",
      product_passport_id: "DEMO-PP-0070",
      item_id: "DEMO-ITM-0070",
      worker_id: "DEMO-WRK-0002",
      issued_on: "2026-09-14",
      due_on: "2026-09-27",
      issued_qty: 3,
      unit: "pcs",
      work_type: "Stitching",
      received_qty: 0,
      outstanding_qty: 3,
      status: "in_progress"
    },
    {
      id: "DEMO-JOB-0027",
      product_passport_id: "DEMO-PP-0092",
      item_id: "DEMO-ITM-0092",
      worker_id: "DEMO-WRK-0004",
      issued_on: "2026-09-14",
      due_on: "2026-09-23",
      issued_qty: 3,
      unit: "pcs",
      work_type: "Zardozi",
      received_qty: 0,
      outstanding_qty: 3,
      status: "in_progress"
    },
    {
      id: "DEMO-JOB-0036",
      product_passport_id: "DEMO-PP-0032",
      item_id: "DEMO-ITM-0032",
      worker_id: "DEMO-WRK-0005",
      issued_on: "2026-09-17",
      due_on: "2026-09-30",
      issued_qty: 3,
      unit: "mtr",
      work_type: "Blouse stitching",
      received_qty: 0,
      outstanding_qty: 3,
      status: "in_progress"
    },
    {
      id: "DEMO-JOB-0018",
      product_passport_id: "DEMO-PP-0038",
      item_id: "DEMO-ITM-0038",
      worker_id: "DEMO-WRK-0003",
      issued_on: "2026-09-20",
      due_on: "2026-10-06",
      issued_qty: 1,
      unit: "pcs",
      work_type: "Dyeing",
      received_qty: 0,
      outstanding_qty: 1,
      status: "in_progress"
    },
    {
      id: "DEMO-JOB-0030",
      product_passport_id: "DEMO-PP-0017",
      item_id: "DEMO-ITM-0017",
      worker_id: "DEMO-WRK-0007",
      issued_on: "2026-09-20",
      due_on: "2026-10-05",
      issued_qty: 1,
      unit: "pcs",
      work_type: "Alterations",
      received_qty: 0,
      outstanding_qty: 1,
      status: "in_progress"
    },
    {
      id: "DEMO-JOB-0023",
      product_passport_id: "DEMO-PP-0041",
      item_id: "DEMO-ITM-0041",
      worker_id: "DEMO-WRK-0008",
      issued_on: "2026-09-21",
      due_on: "2026-10-02",
      issued_qty: 1,
      unit: "pcs",
      work_type: "Beadwork",
      received_qty: 0,
      outstanding_qty: 1,
      status: "in_progress"
    }
  ],
  job_receives: [
    {
      id: "DEMO-REC-0001",
      job_issue_id: "DEMO-JOB-0017",
      product_passport_id: "DEMO-PP-0008",
      received_on: "2026-08-16",
      received_qty: 1,
      result: "accepted",
      destination_location_id: "LOC-MAIN"
    },
    {
      id: "DEMO-REC-0002",
      job_issue_id: "DEMO-JOB-0026",
      product_passport_id: "DEMO-PP-0011",
      received_on: "2026-08-14",
      received_qty: 1,
      result: "accepted",
      destination_location_id: "LOC-MAIN"
    },
    {
      id: "DEMO-REC-0003",
      job_issue_id: "DEMO-JOB-0039",
      product_passport_id: "DEMO-PP-0058",
      received_on: "2026-08-13",
      received_qty: 2,
      result: "accepted",
      destination_location_id: "LOC-MAIN"
    },
    {
      id: "DEMO-REC-0004",
      job_issue_id: "DEMO-JOB-0021",
      product_passport_id: "DEMO-PP-0051",
      received_on: "2026-08-15",
      received_qty: 3,
      result: "accepted",
      destination_location_id: "LOC-MAIN"
    },
    {
      id: "DEMO-REC-0005",
      job_issue_id: "DEMO-JOB-0038",
      product_passport_id: "DEMO-PP-0072",
      received_on: "2026-08-15",
      received_qty: 3,
      result: "accepted",
      destination_location_id: "LOC-MAIN"
    },
    {
      id: "DEMO-REC-0006",
      job_issue_id: "DEMO-JOB-0006",
      product_passport_id: "DEMO-PP-0069",
      received_on: "2026-08-16",
      received_qty: 1,
      result: "accepted",
      destination_location_id: "LOC-MAIN"
    },
    {
      id: "DEMO-REC-0007",
      job_issue_id: "DEMO-JOB-0001",
      product_passport_id: "DEMO-PP-0029",
      received_on: "2026-08-22",
      received_qty: 2,
      result: "accepted",
      destination_location_id: "LOC-MAIN"
    },
    {
      id: "DEMO-REC-0008",
      job_issue_id: "DEMO-JOB-0010",
      product_passport_id: "DEMO-PP-0034",
      received_on: "2026-08-19",
      received_qty: 1,
      result: "accepted",
      destination_location_id: "LOC-MAIN"
    },
    {
      id: "DEMO-REC-0009",
      job_issue_id: "DEMO-JOB-0002",
      product_passport_id: "DEMO-PP-0078",
      received_on: "2026-09-13",
      received_qty: 2,
      result: "partial",
      destination_location_id: "LOC-MAIN"
    },
    {
      id: "DEMO-REC-0010",
      job_issue_id: "DEMO-JOB-0007",
      product_passport_id: "DEMO-PP-0006",
      received_on: "2026-09-01",
      received_qty: 1,
      result: "accepted",
      destination_location_id: "LOC-MAIN"
    },
    {
      id: "DEMO-REC-0011",
      job_issue_id: "DEMO-JOB-0020",
      product_passport_id: "DEMO-PP-0037",
      received_on: "2026-08-30",
      received_qty: 1,
      result: "accepted",
      destination_location_id: "LOC-MAIN"
    },
    {
      id: "DEMO-REC-0012",
      job_issue_id: "DEMO-JOB-0034",
      product_passport_id: "DEMO-PP-0068",
      received_on: "2026-08-30",
      received_qty: 1,
      result: "accepted",
      destination_location_id: "LOC-MAIN"
    },
    {
      id: "DEMO-REC-0013",
      job_issue_id: "DEMO-JOB-0025",
      product_passport_id: "DEMO-PP-0061",
      received_on: "2026-09-07",
      received_qty: 3,
      result: "accepted",
      destination_location_id: "LOC-MAIN"
    },
    {
      id: "DEMO-REC-0014",
      job_issue_id: "DEMO-JOB-0028",
      product_passport_id: "DEMO-PP-0047",
      received_on: "2026-09-16",
      received_qty: 1,
      result: "partial",
      destination_location_id: "LOC-MAIN"
    },
    {
      id: "DEMO-REC-0015",
      job_issue_id: "DEMO-JOB-0037",
      product_passport_id: "DEMO-PP-0080",
      received_on: "2026-09-01",
      received_qty: 3,
      result: "accepted",
      destination_location_id: "LOC-MAIN"
    },
    {
      id: "DEMO-REC-0016",
      job_issue_id: "DEMO-JOB-0005",
      product_passport_id: "DEMO-PP-0014",
      received_on: "2026-09-13",
      received_qty: 1,
      result: "partial",
      destination_location_id: "LOC-MAIN"
    },
    {
      id: "DEMO-REC-0017",
      job_issue_id: "DEMO-JOB-0012",
      product_passport_id: "DEMO-PP-0071",
      received_on: "2026-09-12",
      received_qty: 2,
      result: "partial",
      destination_location_id: "LOC-MAIN"
    },
    {
      id: "DEMO-REC-0018",
      job_issue_id: "DEMO-JOB-0031",
      product_passport_id: "DEMO-PP-0040",
      received_on: "2026-09-13",
      received_qty: 2,
      result: "partial",
      destination_location_id: "LOC-MAIN"
    }
  ],
  sales_invoices: [
    {
      id: "DEMO-SAL-0001",
      customer_id: "DEMO-CUS-0005",
      invoice_date: "2026-08-09",
      lines: [
        {
          product_passport_id: "DEMO-PP-0059",
          item_id: "DEMO-ITM-0059",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 7350,
          discount_percent: 0,
          net_before_tax_inr: 7350,
          tax_percent_demo: 12,
          tax_inr: 882
        },
        {
          product_passport_id: "DEMO-PP-0029",
          item_id: "DEMO-ITM-0029",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 5100,
          discount_percent: 0,
          net_before_tax_inr: 5100,
          tax_percent_demo: 5,
          tax_inr: 255
        },
        {
          product_passport_id: "DEMO-PP-0039",
          item_id: "DEMO-ITM-0039",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 12850,
          discount_percent: 0,
          net_before_tax_inr: 12850,
          tax_percent_demo: 12,
          tax_inr: 1542
        }
      ],
      grand_total_inr: 27979,
      payment_mode: "UPI",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0028",
      customer_id: "DEMO-CUS-0010",
      invoice_date: "2026-08-09",
      lines: [
        {
          product_passport_id: "DEMO-PP-0023",
          item_id: "DEMO-ITM-0023",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 46e3,
          discount_percent: 5,
          net_before_tax_inr: 43700,
          tax_percent_demo: 5,
          tax_inr: 2185
        }
      ],
      grand_total_inr: 45885,
      payment_mode: "Bank transfer",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0080",
      customer_id: "DEMO-CUS-0006",
      invoice_date: "2026-08-09",
      lines: [
        {
          product_passport_id: "DEMO-PP-0032",
          item_id: "DEMO-ITM-0032",
          source_location_id: "LOC-MAIN",
          quantity: 3,
          unit: "mtr",
          unit_sale_rate_inr: 1150,
          discount_percent: 0,
          net_before_tax_inr: 3450,
          tax_percent_demo: 5,
          tax_inr: 172
        },
        {
          product_passport_id: "DEMO-PP-0058",
          item_id: "DEMO-ITM-0058",
          source_location_id: "LOC-MAIN",
          quantity: 3,
          unit: "pcs",
          unit_sale_rate_inr: 8650,
          discount_percent: 0,
          net_before_tax_inr: 25950,
          tax_percent_demo: 12,
          tax_inr: 3114
        },
        {
          product_passport_id: "DEMO-PP-0049",
          item_id: "DEMO-ITM-0049",
          source_location_id: "LOC-MAIN",
          quantity: 3,
          unit: "pcs",
          unit_sale_rate_inr: 12350,
          discount_percent: 0,
          net_before_tax_inr: 37050,
          tax_percent_demo: 5,
          tax_inr: 1852
        }
      ],
      grand_total_inr: 71588,
      payment_mode: "Cash",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0090",
      customer_id: "DEMO-CUS-0031",
      invoice_date: "2026-08-09",
      lines: [
        {
          product_passport_id: "DEMO-PP-0070",
          item_id: "DEMO-ITM-0070",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 30600,
          discount_percent: 10,
          net_before_tax_inr: 55080,
          tax_percent_demo: 12,
          tax_inr: 6610
        },
        {
          product_passport_id: "DEMO-PP-0045",
          item_id: "DEMO-ITM-0045",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 53550,
          discount_percent: 0,
          net_before_tax_inr: 107100,
          tax_percent_demo: 12,
          tax_inr: 12852
        },
        {
          product_passport_id: "DEMO-PP-0036",
          item_id: "DEMO-ITM-0036",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 11800,
          discount_percent: 10,
          net_before_tax_inr: 21240,
          tax_percent_demo: 5,
          tax_inr: 1062
        }
      ],
      grand_total_inr: 203944,
      payment_mode: "Bank transfer",
      payment_status: "partial",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0036",
      customer_id: "DEMO-CUS-0006",
      invoice_date: "2026-08-10",
      lines: [
        {
          product_passport_id: "DEMO-PP-0078",
          item_id: "DEMO-ITM-0078",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 20150,
          discount_percent: 0,
          net_before_tax_inr: 20150,
          tax_percent_demo: 12,
          tax_inr: 2418
        },
        {
          product_passport_id: "DEMO-PP-0071",
          item_id: "DEMO-ITM-0071",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 6300,
          discount_percent: 5,
          net_before_tax_inr: 5985,
          tax_percent_demo: 5,
          tax_inr: 299
        },
        {
          product_passport_id: "DEMO-PP-0017",
          item_id: "DEMO-ITM-0017",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 5200,
          discount_percent: 0,
          net_before_tax_inr: 5200,
          tax_percent_demo: 5,
          tax_inr: 260
        }
      ],
      grand_total_inr: 34312,
      payment_mode: "Card",
      payment_status: "unpaid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0037",
      customer_id: "DEMO-CUS-0004",
      invoice_date: "2026-08-10",
      lines: [
        {
          product_passport_id: "DEMO-PP-0070",
          item_id: "DEMO-ITM-0070",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 30600,
          discount_percent: 0,
          net_before_tax_inr: 61200,
          tax_percent_demo: 12,
          tax_inr: 7344
        }
      ],
      grand_total_inr: 68544,
      payment_mode: "UPI",
      payment_status: "partial",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0055",
      customer_id: "DEMO-CUS-0010",
      invoice_date: "2026-08-10",
      lines: [
        {
          product_passport_id: "DEMO-PP-0030",
          item_id: "DEMO-ITM-0030",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 32800,
          discount_percent: 10,
          net_before_tax_inr: 29520,
          tax_percent_demo: 12,
          tax_inr: 3542
        },
        {
          product_passport_id: "DEMO-PP-0043",
          item_id: "DEMO-ITM-0043",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "mtr",
          unit_sale_rate_inr: 3350,
          discount_percent: 0,
          net_before_tax_inr: 3350,
          tax_percent_demo: 12,
          tax_inr: 402
        }
      ],
      grand_total_inr: 36814,
      payment_mode: "UPI",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0066",
      customer_id: "DEMO-CUS-0011",
      invoice_date: "2026-08-10",
      lines: [
        {
          product_passport_id: "DEMO-PP-0005",
          item_id: "DEMO-ITM-0005",
          source_location_id: "LOC-MAIN",
          quantity: 3,
          unit: "pcs",
          unit_sale_rate_inr: 7800,
          discount_percent: 0,
          net_before_tax_inr: 23400,
          tax_percent_demo: 5,
          tax_inr: 1170
        }
      ],
      grand_total_inr: 24570,
      payment_mode: "Bank transfer",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0084",
      customer_id: "DEMO-CUS-0002",
      invoice_date: "2026-08-10",
      lines: [
        {
          product_passport_id: "DEMO-PP-0048",
          item_id: "DEMO-ITM-0048",
          source_location_id: "LOC-MAIN",
          quantity: 3,
          unit: "pcs",
          unit_sale_rate_inr: 35150,
          discount_percent: 0,
          net_before_tax_inr: 105450,
          tax_percent_demo: 5,
          tax_inr: 5272
        }
      ],
      grand_total_inr: 110722,
      payment_mode: "Bank transfer",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0052",
      customer_id: "DEMO-CUS-0008",
      invoice_date: "2026-08-11",
      lines: [
        {
          product_passport_id: "DEMO-PP-0086",
          item_id: "DEMO-ITM-0086",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 3350,
          discount_percent: 0,
          net_before_tax_inr: 3350,
          tax_percent_demo: 12,
          tax_inr: 402
        },
        {
          product_passport_id: "DEMO-PP-0008",
          item_id: "DEMO-ITM-0008",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 6100,
          discount_percent: 0,
          net_before_tax_inr: 6100,
          tax_percent_demo: 5,
          tax_inr: 305
        },
        {
          product_passport_id: "DEMO-PP-0052",
          item_id: "DEMO-ITM-0052",
          source_location_id: "LOC-STORE",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 7e3,
          discount_percent: 0,
          net_before_tax_inr: 7e3,
          tax_percent_demo: 12,
          tax_inr: 840
        }
      ],
      grand_total_inr: 17997,
      payment_mode: "Card",
      payment_status: "unpaid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0091",
      customer_id: "DEMO-CUS-0012",
      invoice_date: "2026-08-11",
      lines: [
        {
          product_passport_id: "DEMO-PP-0032",
          item_id: "DEMO-ITM-0032",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "mtr",
          unit_sale_rate_inr: 1150,
          discount_percent: 5,
          net_before_tax_inr: 1092,
          tax_percent_demo: 5,
          tax_inr: 55
        }
      ],
      grand_total_inr: 1147,
      payment_mode: "UPI",
      payment_status: "partial",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0011",
      customer_id: "DEMO-CUS-0046",
      invoice_date: "2026-08-12",
      lines: [
        {
          product_passport_id: "DEMO-PP-0061",
          item_id: "DEMO-ITM-0061",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 43250,
          discount_percent: 0,
          net_before_tax_inr: 43250,
          tax_percent_demo: 12,
          tax_inr: 5190
        },
        {
          product_passport_id: "DEMO-PP-0052",
          item_id: "DEMO-ITM-0052",
          source_location_id: "LOC-STORE",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 7e3,
          discount_percent: 0,
          net_before_tax_inr: 7e3,
          tax_percent_demo: 12,
          tax_inr: 840
        },
        {
          product_passport_id: "DEMO-PP-0071",
          item_id: "DEMO-ITM-0071",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 6300,
          discount_percent: 0,
          net_before_tax_inr: 6300,
          tax_percent_demo: 5,
          tax_inr: 315
        }
      ],
      grand_total_inr: 62895,
      payment_mode: "UPI",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0026",
      customer_id: "DEMO-CUS-0023",
      invoice_date: "2026-08-13",
      lines: [
        {
          product_passport_id: "DEMO-PP-0013",
          item_id: "DEMO-ITM-0013",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 6750,
          discount_percent: 0,
          net_before_tax_inr: 6750,
          tax_percent_demo: 5,
          tax_inr: 338
        },
        {
          product_passport_id: "DEMO-PP-0081",
          item_id: "DEMO-ITM-0081",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 3150,
          discount_percent: 10,
          net_before_tax_inr: 2835,
          tax_percent_demo: 5,
          tax_inr: 142
        }
      ],
      grand_total_inr: 10065,
      payment_mode: "Card",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0071",
      customer_id: "DEMO-CUS-0056",
      invoice_date: "2026-08-13",
      lines: [
        {
          product_passport_id: "DEMO-PP-0061",
          item_id: "DEMO-ITM-0061",
          source_location_id: "LOC-MAIN",
          quantity: 3,
          unit: "pcs",
          unit_sale_rate_inr: 43250,
          discount_percent: 0,
          net_before_tax_inr: 129750,
          tax_percent_demo: 12,
          tax_inr: 15570
        },
        {
          product_passport_id: "DEMO-PP-0006",
          item_id: "DEMO-ITM-0006",
          source_location_id: "LOC-MAIN",
          quantity: 3,
          unit: "pcs",
          unit_sale_rate_inr: 7150,
          discount_percent: 0,
          net_before_tax_inr: 21450,
          tax_percent_demo: 5,
          tax_inr: 1072
        },
        {
          product_passport_id: "DEMO-PP-0036",
          item_id: "DEMO-ITM-0036",
          source_location_id: "LOC-MAIN",
          quantity: 3,
          unit: "pcs",
          unit_sale_rate_inr: 11800,
          discount_percent: 10,
          net_before_tax_inr: 31860,
          tax_percent_demo: 5,
          tax_inr: 1593
        }
      ],
      grand_total_inr: 201295,
      payment_mode: "Cash",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0070",
      customer_id: "DEMO-CUS-0001",
      invoice_date: "2026-08-14",
      lines: [
        {
          product_passport_id: "DEMO-PP-0069",
          item_id: "DEMO-ITM-0069",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 31300,
          discount_percent: 10,
          net_before_tax_inr: 56340,
          tax_percent_demo: 12,
          tax_inr: 6761
        },
        {
          product_passport_id: "DEMO-PP-0023",
          item_id: "DEMO-ITM-0023",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 46e3,
          discount_percent: 0,
          net_before_tax_inr: 92e3,
          tax_percent_demo: 5,
          tax_inr: 4600
        },
        {
          product_passport_id: "DEMO-PP-0013",
          item_id: "DEMO-ITM-0013",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 6750,
          discount_percent: 5,
          net_before_tax_inr: 12825,
          tax_percent_demo: 5,
          tax_inr: 641
        }
      ],
      grand_total_inr: 173167,
      payment_mode: "UPI",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0092",
      customer_id: "DEMO-CUS-0010",
      invoice_date: "2026-08-14",
      lines: [
        {
          product_passport_id: "DEMO-PP-0089",
          item_id: "DEMO-ITM-0089",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 28e3,
          discount_percent: 0,
          net_before_tax_inr: 56e3,
          tax_percent_demo: 12,
          tax_inr: 6720
        },
        {
          product_passport_id: "DEMO-PP-0081",
          item_id: "DEMO-ITM-0081",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 3150,
          discount_percent: 10,
          net_before_tax_inr: 5670,
          tax_percent_demo: 5,
          tax_inr: 284
        }
      ],
      grand_total_inr: 68674,
      payment_mode: "Bank transfer",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0015",
      customer_id: "DEMO-CUS-0055",
      invoice_date: "2026-08-15",
      lines: [
        {
          product_passport_id: "DEMO-PP-0091",
          item_id: "DEMO-ITM-0091",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 46500,
          discount_percent: 0,
          net_before_tax_inr: 46500,
          tax_percent_demo: 5,
          tax_inr: 2325
        }
      ],
      grand_total_inr: 48825,
      payment_mode: "Cash",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0002",
      customer_id: "DEMO-CUS-0041",
      invoice_date: "2026-08-16",
      lines: [
        {
          product_passport_id: "DEMO-PP-0038",
          item_id: "DEMO-ITM-0038",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 9050,
          discount_percent: 5,
          net_before_tax_inr: 8597,
          tax_percent_demo: 5,
          tax_inr: 430
        },
        {
          product_passport_id: "DEMO-PP-0065",
          item_id: "DEMO-ITM-0065",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 23100,
          discount_percent: 0,
          net_before_tax_inr: 23100,
          tax_percent_demo: 12,
          tax_inr: 2772
        },
        {
          product_passport_id: "DEMO-PP-0069",
          item_id: "DEMO-ITM-0069",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 31300,
          discount_percent: 5,
          net_before_tax_inr: 29735,
          tax_percent_demo: 12,
          tax_inr: 3568
        }
      ],
      grand_total_inr: 68202,
      payment_mode: "Cash",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0022",
      customer_id: "DEMO-CUS-0042",
      invoice_date: "2026-08-17",
      lines: [
        {
          product_passport_id: "DEMO-PP-0013",
          item_id: "DEMO-ITM-0013",
          source_location_id: "LOC-MAIN",
          quantity: 3,
          unit: "pcs",
          unit_sale_rate_inr: 6750,
          discount_percent: 0,
          net_before_tax_inr: 20250,
          tax_percent_demo: 5,
          tax_inr: 1012
        },
        {
          product_passport_id: "DEMO-PP-0032",
          item_id: "DEMO-ITM-0032",
          source_location_id: "LOC-MAIN",
          quantity: 3,
          unit: "mtr",
          unit_sale_rate_inr: 1150,
          discount_percent: 0,
          net_before_tax_inr: 3450,
          tax_percent_demo: 5,
          tax_inr: 172
        },
        {
          product_passport_id: "DEMO-PP-0005",
          item_id: "DEMO-ITM-0005",
          source_location_id: "LOC-MAIN",
          quantity: 3,
          unit: "pcs",
          unit_sale_rate_inr: 7800,
          discount_percent: 0,
          net_before_tax_inr: 23400,
          tax_percent_demo: 5,
          tax_inr: 1170
        }
      ],
      grand_total_inr: 49454,
      payment_mode: "UPI",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0038",
      customer_id: "DEMO-CUS-0011",
      invoice_date: "2026-08-17",
      lines: [
        {
          product_passport_id: "DEMO-PP-0058",
          item_id: "DEMO-ITM-0058",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 8650,
          discount_percent: 0,
          net_before_tax_inr: 17300,
          tax_percent_demo: 12,
          tax_inr: 2076
        },
        {
          product_passport_id: "DEMO-PP-0051",
          item_id: "DEMO-ITM-0051",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 42750,
          discount_percent: 0,
          net_before_tax_inr: 85500,
          tax_percent_demo: 12,
          tax_inr: 10260
        }
      ],
      grand_total_inr: 115136,
      payment_mode: "Card",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0039",
      customer_id: "DEMO-CUS-0008",
      invoice_date: "2026-08-17",
      lines: [
        {
          product_passport_id: "DEMO-PP-0031",
          item_id: "DEMO-ITM-0031",
          source_location_id: "LOC-DISPLAY",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 38150,
          discount_percent: 5,
          net_before_tax_inr: 36242,
          tax_percent_demo: 12,
          tax_inr: 4349
        },
        {
          product_passport_id: "DEMO-PP-0069",
          item_id: "DEMO-ITM-0069",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 31300,
          discount_percent: 0,
          net_before_tax_inr: 31300,
          tax_percent_demo: 12,
          tax_inr: 3756
        },
        {
          product_passport_id: "DEMO-PP-0006",
          item_id: "DEMO-ITM-0006",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 7150,
          discount_percent: 0,
          net_before_tax_inr: 7150,
          tax_percent_demo: 5,
          tax_inr: 358
        }
      ],
      grand_total_inr: 83155,
      payment_mode: "Cash",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0042",
      customer_id: "DEMO-CUS-0047",
      invoice_date: "2026-08-17",
      lines: [
        {
          product_passport_id: "DEMO-PP-0064",
          item_id: "DEMO-ITM-0064",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 33550,
          discount_percent: 0,
          net_before_tax_inr: 33550,
          tax_percent_demo: 12,
          tax_inr: 4026
        },
        {
          product_passport_id: "DEMO-PP-0086",
          item_id: "DEMO-ITM-0086",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 3350,
          discount_percent: 10,
          net_before_tax_inr: 3015,
          tax_percent_demo: 12,
          tax_inr: 362
        }
      ],
      grand_total_inr: 40953,
      payment_mode: "Bank transfer",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0072",
      customer_id: "DEMO-CUS-0010",
      invoice_date: "2026-08-17",
      lines: [
        {
          product_passport_id: "DEMO-PP-0005",
          item_id: "DEMO-ITM-0005",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 7800,
          discount_percent: 5,
          net_before_tax_inr: 14820,
          tax_percent_demo: 5,
          tax_inr: 741
        },
        {
          product_passport_id: "DEMO-PP-0043",
          item_id: "DEMO-ITM-0043",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "mtr",
          unit_sale_rate_inr: 3350,
          discount_percent: 0,
          net_before_tax_inr: 6700,
          tax_percent_demo: 12,
          tax_inr: 804
        }
      ],
      grand_total_inr: 23065,
      payment_mode: "Cash",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0003",
      customer_id: "DEMO-CUS-0012",
      invoice_date: "2026-08-18",
      lines: [
        {
          product_passport_id: "DEMO-PP-0024",
          item_id: "DEMO-ITM-0024",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 28900,
          discount_percent: 10,
          net_before_tax_inr: 26010,
          tax_percent_demo: 12,
          tax_inr: 3121
        }
      ],
      grand_total_inr: 29131,
      payment_mode: "UPI",
      payment_status: "partial",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0057",
      customer_id: "DEMO-CUS-0012",
      invoice_date: "2026-08-18",
      lines: [
        {
          product_passport_id: "DEMO-PP-0034",
          item_id: "DEMO-ITM-0034",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 2700,
          discount_percent: 0,
          net_before_tax_inr: 2700,
          tax_percent_demo: 12,
          tax_inr: 324
        },
        {
          product_passport_id: "DEMO-PP-0039",
          item_id: "DEMO-ITM-0039",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 12850,
          discount_percent: 10,
          net_before_tax_inr: 11565,
          tax_percent_demo: 12,
          tax_inr: 1388
        }
      ],
      grand_total_inr: 15977,
      payment_mode: "UPI",
      payment_status: "unpaid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0059",
      customer_id: "DEMO-CUS-0003",
      invoice_date: "2026-08-18",
      lines: [
        {
          product_passport_id: "DEMO-PP-0017",
          item_id: "DEMO-ITM-0017",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 5200,
          discount_percent: 0,
          net_before_tax_inr: 5200,
          tax_percent_demo: 5,
          tax_inr: 260
        }
      ],
      grand_total_inr: 5460,
      payment_mode: "UPI",
      payment_status: "partial",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0012",
      customer_id: "DEMO-CUS-0008",
      invoice_date: "2026-08-19",
      lines: [
        {
          product_passport_id: "DEMO-PP-0036",
          item_id: "DEMO-ITM-0036",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 11800,
          discount_percent: 0,
          net_before_tax_inr: 11800,
          tax_percent_demo: 5,
          tax_inr: 590
        },
        {
          product_passport_id: "DEMO-PP-0039",
          item_id: "DEMO-ITM-0039",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 12850,
          discount_percent: 10,
          net_before_tax_inr: 11565,
          tax_percent_demo: 12,
          tax_inr: 1388
        }
      ],
      grand_total_inr: 25343,
      payment_mode: "Cash",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0054",
      customer_id: "DEMO-CUS-0021",
      invoice_date: "2026-08-19",
      lines: [
        {
          product_passport_id: "DEMO-PP-0068",
          item_id: "DEMO-ITM-0068",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 51550,
          discount_percent: 0,
          net_before_tax_inr: 51550,
          tax_percent_demo: 12,
          tax_inr: 6186
        },
        {
          product_passport_id: "DEMO-PP-0065",
          item_id: "DEMO-ITM-0065",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 23100,
          discount_percent: 10,
          net_before_tax_inr: 20790,
          tax_percent_demo: 12,
          tax_inr: 2495
        },
        {
          product_passport_id: "DEMO-PP-0091",
          item_id: "DEMO-ITM-0091",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 46500,
          discount_percent: 0,
          net_before_tax_inr: 46500,
          tax_percent_demo: 5,
          tax_inr: 2325
        }
      ],
      grand_total_inr: 129846,
      payment_mode: "UPI",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0086",
      customer_id: "DEMO-CUS-0002",
      invoice_date: "2026-08-19",
      lines: [
        {
          product_passport_id: "DEMO-PP-0032",
          item_id: "DEMO-ITM-0032",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "mtr",
          unit_sale_rate_inr: 1150,
          discount_percent: 0,
          net_before_tax_inr: 1150,
          tax_percent_demo: 5,
          tax_inr: 58
        },
        {
          product_passport_id: "DEMO-PP-0028",
          item_id: "DEMO-ITM-0028",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 15550,
          discount_percent: 0,
          net_before_tax_inr: 15550,
          tax_percent_demo: 12,
          tax_inr: 1866
        }
      ],
      grand_total_inr: 18624,
      payment_mode: "Bank transfer",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0051",
      customer_id: "DEMO-CUS-0011",
      invoice_date: "2026-08-20",
      lines: [
        {
          product_passport_id: "DEMO-PP-0088",
          item_id: "DEMO-ITM-0088",
          source_location_id: "LOC-DISPLAY",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 6600,
          discount_percent: 5,
          net_before_tax_inr: 6270,
          tax_percent_demo: 12,
          tax_inr: 752
        },
        {
          product_passport_id: "DEMO-PP-0038",
          item_id: "DEMO-ITM-0038",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 9050,
          discount_percent: 5,
          net_before_tax_inr: 8597,
          tax_percent_demo: 5,
          tax_inr: 430
        }
      ],
      grand_total_inr: 16049,
      payment_mode: "Bank transfer",
      payment_status: "partial",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0056",
      customer_id: "DEMO-CUS-0004",
      invoice_date: "2026-08-20",
      lines: [
        {
          product_passport_id: "DEMO-PP-0044",
          item_id: "DEMO-ITM-0044",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 22800,
          discount_percent: 10,
          net_before_tax_inr: 41040,
          tax_percent_demo: 12,
          tax_inr: 4925
        },
        {
          product_passport_id: "DEMO-PP-0077",
          item_id: "DEMO-ITM-0077",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "mtr",
          unit_sale_rate_inr: 5100,
          discount_percent: 0,
          net_before_tax_inr: 10200,
          tax_percent_demo: 5,
          tax_inr: 510
        }
      ],
      grand_total_inr: 56675,
      payment_mode: "Cash",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0083",
      customer_id: "DEMO-CUS-0012",
      invoice_date: "2026-08-20",
      lines: [
        {
          product_passport_id: "DEMO-PP-0068",
          item_id: "DEMO-ITM-0068",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 51550,
          discount_percent: 0,
          net_before_tax_inr: 51550,
          tax_percent_demo: 12,
          tax_inr: 6186
        },
        {
          product_passport_id: "DEMO-PP-0034",
          item_id: "DEMO-ITM-0034",
          source_location_id: "LOC-DISPLAY",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 2700,
          discount_percent: 0,
          net_before_tax_inr: 2700,
          tax_percent_demo: 12,
          tax_inr: 324
        },
        {
          product_passport_id: "DEMO-PP-0087",
          item_id: "DEMO-ITM-0087",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 44750,
          discount_percent: 10,
          net_before_tax_inr: 40275,
          tax_percent_demo: 5,
          tax_inr: 2014
        }
      ],
      grand_total_inr: 103049,
      payment_mode: "Cash",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0021",
      customer_id: "DEMO-CUS-0011",
      invoice_date: "2026-08-21",
      lines: [
        {
          product_passport_id: "DEMO-PP-0065",
          item_id: "DEMO-ITM-0065",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 23100,
          discount_percent: 5,
          net_before_tax_inr: 21945,
          tax_percent_demo: 12,
          tax_inr: 2633
        }
      ],
      grand_total_inr: 24578,
      payment_mode: "UPI",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0063",
      customer_id: "DEMO-CUS-0003",
      invoice_date: "2026-08-21",
      lines: [
        {
          product_passport_id: "DEMO-PP-0034",
          item_id: "DEMO-ITM-0034",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 2700,
          discount_percent: 0,
          net_before_tax_inr: 2700,
          tax_percent_demo: 12,
          tax_inr: 324
        },
        {
          product_passport_id: "DEMO-PP-0045",
          item_id: "DEMO-ITM-0045",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 53550,
          discount_percent: 5,
          net_before_tax_inr: 50872,
          tax_percent_demo: 12,
          tax_inr: 6105
        }
      ],
      grand_total_inr: 60001,
      payment_mode: "UPI",
      payment_status: "unpaid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0041",
      customer_id: "DEMO-CUS-0004",
      invoice_date: "2026-08-22",
      lines: [
        {
          product_passport_id: "DEMO-PP-0082",
          item_id: "DEMO-ITM-0082",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 31150,
          discount_percent: 0,
          net_before_tax_inr: 62300,
          tax_percent_demo: 12,
          tax_inr: 7476
        },
        {
          product_passport_id: "DEMO-PP-0014",
          item_id: "DEMO-ITM-0014",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 9400,
          discount_percent: 0,
          net_before_tax_inr: 18800,
          tax_percent_demo: 5,
          tax_inr: 940
        }
      ],
      grand_total_inr: 89516,
      payment_mode: "UPI",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0077",
      customer_id: "DEMO-CUS-0010",
      invoice_date: "2026-08-22",
      lines: [
        {
          product_passport_id: "DEMO-PP-0049",
          item_id: "DEMO-ITM-0049",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 12350,
          discount_percent: 5,
          net_before_tax_inr: 23465,
          tax_percent_demo: 5,
          tax_inr: 1173
        }
      ],
      grand_total_inr: 24638,
      payment_mode: "Card",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0068",
      customer_id: "DEMO-CUS-0008",
      invoice_date: "2026-08-24",
      lines: [
        {
          product_passport_id: "DEMO-PP-0021",
          item_id: "DEMO-ITM-0021",
          source_location_id: "LOC-MAIN",
          quantity: 3,
          unit: "pcs",
          unit_sale_rate_inr: 41250,
          discount_percent: 0,
          net_before_tax_inr: 123750,
          tax_percent_demo: 5,
          tax_inr: 6188
        },
        {
          product_passport_id: "DEMO-PP-0043",
          item_id: "DEMO-ITM-0043",
          source_location_id: "LOC-MAIN",
          quantity: 3,
          unit: "mtr",
          unit_sale_rate_inr: 3350,
          discount_percent: 0,
          net_before_tax_inr: 10050,
          tax_percent_demo: 12,
          tax_inr: 1206
        },
        {
          product_passport_id: "DEMO-PP-0018",
          item_id: "DEMO-ITM-0018",
          source_location_id: "LOC-MAIN",
          quantity: 3,
          unit: "pcs",
          unit_sale_rate_inr: 8650,
          discount_percent: 0,
          net_before_tax_inr: 25950,
          tax_percent_demo: 12,
          tax_inr: 3114
        }
      ],
      grand_total_inr: 170258,
      payment_mode: "Bank transfer",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0030",
      customer_id: "DEMO-CUS-0055",
      invoice_date: "2026-08-25",
      lines: [
        {
          product_passport_id: "DEMO-PP-0008",
          item_id: "DEMO-ITM-0008",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 6100,
          discount_percent: 0,
          net_before_tax_inr: 6100,
          tax_percent_demo: 5,
          tax_inr: 305
        },
        {
          product_passport_id: "DEMO-PP-0011",
          item_id: "DEMO-ITM-0011",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 46500,
          discount_percent: 10,
          net_before_tax_inr: 41850,
          tax_percent_demo: 12,
          tax_inr: 5022
        }
      ],
      grand_total_inr: 53277,
      payment_mode: "Card",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0081",
      customer_id: "DEMO-CUS-0002",
      invoice_date: "2026-08-25",
      lines: [
        {
          product_passport_id: "DEMO-PP-0022",
          item_id: "DEMO-ITM-0022",
          source_location_id: "LOC-STORE",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 6100,
          discount_percent: 0,
          net_before_tax_inr: 6100,
          tax_percent_demo: 5,
          tax_inr: 305
        }
      ],
      grand_total_inr: 6405,
      payment_mode: "Bank transfer",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0088",
      customer_id: "DEMO-CUS-0013",
      invoice_date: "2026-08-25",
      lines: [
        {
          product_passport_id: "DEMO-PP-0025",
          item_id: "DEMO-ITM-0025",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 21600,
          discount_percent: 0,
          net_before_tax_inr: 43200,
          tax_percent_demo: 12,
          tax_inr: 5184
        },
        {
          product_passport_id: "DEMO-PP-0013",
          item_id: "DEMO-ITM-0013",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 6750,
          discount_percent: 10,
          net_before_tax_inr: 12150,
          tax_percent_demo: 5,
          tax_inr: 608
        }
      ],
      grand_total_inr: 61142,
      payment_mode: "Card",
      payment_status: "unpaid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0093",
      customer_id: "DEMO-CUS-0010",
      invoice_date: "2026-08-28",
      lines: [
        {
          product_passport_id: "DEMO-PP-0040",
          item_id: "DEMO-ITM-0040",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 9200,
          discount_percent: 0,
          net_before_tax_inr: 9200,
          tax_percent_demo: 12,
          tax_inr: 1104
        },
        {
          product_passport_id: "DEMO-PP-0073",
          item_id: "DEMO-ITM-0073",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 5300,
          discount_percent: 0,
          net_before_tax_inr: 5300,
          tax_percent_demo: 5,
          tax_inr: 265
        },
        {
          product_passport_id: "DEMO-PP-0038",
          item_id: "DEMO-ITM-0038",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 9050,
          discount_percent: 0,
          net_before_tax_inr: 9050,
          tax_percent_demo: 5,
          tax_inr: 452
        }
      ],
      grand_total_inr: 25371,
      payment_mode: "Cash",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0089",
      customer_id: "DEMO-CUS-0011",
      invoice_date: "2026-08-29",
      lines: [
        {
          product_passport_id: "DEMO-PP-0013",
          item_id: "DEMO-ITM-0013",
          source_location_id: "LOC-STORE",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 6750,
          discount_percent: 0,
          net_before_tax_inr: 6750,
          tax_percent_demo: 5,
          tax_inr: 338
        }
      ],
      grand_total_inr: 7088,
      payment_mode: "UPI",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0005",
      customer_id: "DEMO-CUS-0004",
      invoice_date: "2026-08-30",
      lines: [
        {
          product_passport_id: "DEMO-PP-0034",
          item_id: "DEMO-ITM-0034",
          source_location_id: "LOC-DISPLAY",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 2700,
          discount_percent: 0,
          net_before_tax_inr: 2700,
          tax_percent_demo: 12,
          tax_inr: 324
        },
        {
          product_passport_id: "DEMO-PP-0042",
          item_id: "DEMO-ITM-0042",
          source_location_id: "LOC-MAIN",
          quantity: 3,
          unit: "pcs",
          unit_sale_rate_inr: 9950,
          discount_percent: 0,
          net_before_tax_inr: 29850,
          tax_percent_demo: 5,
          tax_inr: 1492
        }
      ],
      grand_total_inr: 34366,
      payment_mode: "Card",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0009",
      customer_id: "DEMO-CUS-0007",
      invoice_date: "2026-08-31",
      lines: [
        {
          product_passport_id: "DEMO-PP-0025",
          item_id: "DEMO-ITM-0025",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 21600,
          discount_percent: 5,
          net_before_tax_inr: 20520,
          tax_percent_demo: 12,
          tax_inr: 2462
        },
        {
          product_passport_id: "DEMO-PP-0045",
          item_id: "DEMO-ITM-0045",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 53550,
          discount_percent: 0,
          net_before_tax_inr: 53550,
          tax_percent_demo: 12,
          tax_inr: 6426
        },
        {
          product_passport_id: "DEMO-PP-0051",
          item_id: "DEMO-ITM-0051",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 42750,
          discount_percent: 0,
          net_before_tax_inr: 42750,
          tax_percent_demo: 12,
          tax_inr: 5130
        }
      ],
      grand_total_inr: 130838,
      payment_mode: "UPI",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0050",
      customer_id: "DEMO-CUS-0010",
      invoice_date: "2026-08-31",
      lines: [
        {
          product_passport_id: "DEMO-PP-0045",
          item_id: "DEMO-ITM-0045",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 53550,
          discount_percent: 5,
          net_before_tax_inr: 101745,
          tax_percent_demo: 12,
          tax_inr: 12209
        }
      ],
      grand_total_inr: 113954,
      payment_mode: "Cash",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0004",
      customer_id: "DEMO-CUS-0001",
      invoice_date: "2026-09-01",
      lines: [
        {
          product_passport_id: "DEMO-PP-0004",
          item_id: "DEMO-ITM-0004",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 3e3,
          discount_percent: 0,
          net_before_tax_inr: 3e3,
          tax_percent_demo: 5,
          tax_inr: 150
        },
        {
          product_passport_id: "DEMO-PP-0029",
          item_id: "DEMO-ITM-0029",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 5100,
          discount_percent: 0,
          net_before_tax_inr: 5100,
          tax_percent_demo: 5,
          tax_inr: 255
        },
        {
          product_passport_id: "DEMO-PP-0044",
          item_id: "DEMO-ITM-0044",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 22800,
          discount_percent: 10,
          net_before_tax_inr: 20520,
          tax_percent_demo: 12,
          tax_inr: 2462
        }
      ],
      grand_total_inr: 31487,
      payment_mode: "Card",
      payment_status: "partial",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0087",
      customer_id: "DEMO-CUS-0005",
      invoice_date: "2026-09-01",
      lines: [
        {
          product_passport_id: "DEMO-PP-0077",
          item_id: "DEMO-ITM-0077",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "mtr",
          unit_sale_rate_inr: 5100,
          discount_percent: 0,
          net_before_tax_inr: 5100,
          tax_percent_demo: 5,
          tax_inr: 255
        }
      ],
      grand_total_inr: 5355,
      payment_mode: "Bank transfer",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0010",
      customer_id: "DEMO-CUS-0040",
      invoice_date: "2026-09-03",
      lines: [
        {
          product_passport_id: "DEMO-PP-0058",
          item_id: "DEMO-ITM-0058",
          source_location_id: "LOC-STORE",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 8650,
          discount_percent: 0,
          net_before_tax_inr: 8650,
          tax_percent_demo: 12,
          tax_inr: 1038
        },
        {
          product_passport_id: "DEMO-PP-0078",
          item_id: "DEMO-ITM-0078",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 20150,
          discount_percent: 10,
          net_before_tax_inr: 18135,
          tax_percent_demo: 12,
          tax_inr: 2176
        },
        {
          product_passport_id: "DEMO-PP-0088",
          item_id: "DEMO-ITM-0088",
          source_location_id: "LOC-DISPLAY",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 6600,
          discount_percent: 5,
          net_before_tax_inr: 6270,
          tax_percent_demo: 12,
          tax_inr: 752
        }
      ],
      grand_total_inr: 37021,
      payment_mode: "Card",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0013",
      customer_id: "DEMO-CUS-0002",
      invoice_date: "2026-09-03",
      lines: [
        {
          product_passport_id: "DEMO-PP-0030",
          item_id: "DEMO-ITM-0030",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 32800,
          discount_percent: 0,
          net_before_tax_inr: 65600,
          tax_percent_demo: 12,
          tax_inr: 7872
        },
        {
          product_passport_id: "DEMO-PP-0029",
          item_id: "DEMO-ITM-0029",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 5100,
          discount_percent: 0,
          net_before_tax_inr: 10200,
          tax_percent_demo: 5,
          tax_inr: 510
        }
      ],
      grand_total_inr: 84182,
      payment_mode: "Card",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0064",
      customer_id: "DEMO-CUS-0012",
      invoice_date: "2026-09-03",
      lines: [
        {
          product_passport_id: "DEMO-PP-0015",
          item_id: "DEMO-ITM-0015",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 31e3,
          discount_percent: 5,
          net_before_tax_inr: 29450,
          tax_percent_demo: 12,
          tax_inr: 3534
        }
      ],
      grand_total_inr: 32984,
      payment_mode: "UPI",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0008",
      customer_id: "DEMO-CUS-0022",
      invoice_date: "2026-09-04",
      lines: [
        {
          product_passport_id: "DEMO-PP-0072",
          item_id: "DEMO-ITM-0072",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "mtr",
          unit_sale_rate_inr: 3450,
          discount_percent: 0,
          net_before_tax_inr: 3450,
          tax_percent_demo: 12,
          tax_inr: 414
        },
        {
          product_passport_id: "DEMO-PP-0081",
          item_id: "DEMO-ITM-0081",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 3150,
          discount_percent: 0,
          net_before_tax_inr: 3150,
          tax_percent_demo: 5,
          tax_inr: 158
        },
        {
          product_passport_id: "DEMO-PP-0042",
          item_id: "DEMO-ITM-0042",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 9950,
          discount_percent: 0,
          net_before_tax_inr: 9950,
          tax_percent_demo: 5,
          tax_inr: 498
        }
      ],
      grand_total_inr: 17620,
      payment_mode: "Bank transfer",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0032",
      customer_id: "DEMO-CUS-0011",
      invoice_date: "2026-09-05",
      lines: [
        {
          product_passport_id: "DEMO-PP-0050",
          item_id: "DEMO-ITM-0050",
          source_location_id: "LOC-MAIN",
          quantity: 3,
          unit: "pcs",
          unit_sale_rate_inr: 7100,
          discount_percent: 5,
          net_before_tax_inr: 20235,
          tax_percent_demo: 12,
          tax_inr: 2428
        }
      ],
      grand_total_inr: 22663,
      payment_mode: "Cash",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0060",
      customer_id: "DEMO-CUS-0005",
      invoice_date: "2026-09-05",
      lines: [
        {
          product_passport_id: "DEMO-PP-0038",
          item_id: "DEMO-ITM-0038",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 9050,
          discount_percent: 0,
          net_before_tax_inr: 9050,
          tax_percent_demo: 5,
          tax_inr: 452
        },
        {
          product_passport_id: "DEMO-PP-0062",
          item_id: "DEMO-ITM-0062",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 14900,
          discount_percent: 0,
          net_before_tax_inr: 14900,
          tax_percent_demo: 12,
          tax_inr: 1788
        }
      ],
      grand_total_inr: 26190,
      payment_mode: "UPI",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0062",
      customer_id: "DEMO-CUS-0006",
      invoice_date: "2026-09-05",
      lines: [
        {
          product_passport_id: "DEMO-PP-0082",
          item_id: "DEMO-ITM-0082",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 31150,
          discount_percent: 0,
          net_before_tax_inr: 62300,
          tax_percent_demo: 12,
          tax_inr: 7476
        }
      ],
      grand_total_inr: 69776,
      payment_mode: "UPI",
      payment_status: "unpaid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0069",
      customer_id: "DEMO-CUS-0003",
      invoice_date: "2026-09-05",
      lines: [
        {
          product_passport_id: "DEMO-PP-0008",
          item_id: "DEMO-ITM-0008",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 6100,
          discount_percent: 0,
          net_before_tax_inr: 6100,
          tax_percent_demo: 5,
          tax_inr: 305
        }
      ],
      grand_total_inr: 6405,
      payment_mode: "Cash",
      payment_status: "partial",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0067",
      customer_id: "DEMO-CUS-0026",
      invoice_date: "2026-09-07",
      lines: [
        {
          product_passport_id: "DEMO-PP-0088",
          item_id: "DEMO-ITM-0088",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 6600,
          discount_percent: 10,
          net_before_tax_inr: 5940,
          tax_percent_demo: 12,
          tax_inr: 713
        }
      ],
      grand_total_inr: 6653,
      payment_mode: "UPI",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0078",
      customer_id: "DEMO-CUS-0033",
      invoice_date: "2026-09-07",
      lines: [
        {
          product_passport_id: "DEMO-PP-0023",
          item_id: "DEMO-ITM-0023",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 46e3,
          discount_percent: 0,
          net_before_tax_inr: 46e3,
          tax_percent_demo: 5,
          tax_inr: 2300
        }
      ],
      grand_total_inr: 48300,
      payment_mode: "Bank transfer",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0024",
      customer_id: "DEMO-CUS-0003",
      invoice_date: "2026-09-09",
      lines: [
        {
          product_passport_id: "DEMO-PP-0002",
          item_id: "DEMO-ITM-0002",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 12450,
          discount_percent: 0,
          net_before_tax_inr: 12450,
          tax_percent_demo: 5,
          tax_inr: 622
        },
        {
          product_passport_id: "DEMO-PP-0066",
          item_id: "DEMO-ITM-0066",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 9050,
          discount_percent: 10,
          net_before_tax_inr: 8145,
          tax_percent_demo: 5,
          tax_inr: 407
        }
      ],
      grand_total_inr: 21624,
      payment_mode: "Cash",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0006",
      customer_id: "DEMO-CUS-0007",
      invoice_date: "2026-09-10",
      lines: [
        {
          product_passport_id: "DEMO-PP-0087",
          item_id: "DEMO-ITM-0087",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 44750,
          discount_percent: 0,
          net_before_tax_inr: 89500,
          tax_percent_demo: 5,
          tax_inr: 4475
        },
        {
          product_passport_id: "DEMO-PP-0074",
          item_id: "DEMO-ITM-0074",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 6200,
          discount_percent: 0,
          net_before_tax_inr: 12400,
          tax_percent_demo: 12,
          tax_inr: 1488
        },
        {
          product_passport_id: "DEMO-PP-0023",
          item_id: "DEMO-ITM-0023",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 46e3,
          discount_percent: 0,
          net_before_tax_inr: 92e3,
          tax_percent_demo: 5,
          tax_inr: 4600
        }
      ],
      grand_total_inr: 204463,
      payment_mode: "Card",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0020",
      customer_id: "DEMO-CUS-0004",
      invoice_date: "2026-09-10",
      lines: [
        {
          product_passport_id: "DEMO-PP-0016",
          item_id: "DEMO-ITM-0016",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 37650,
          discount_percent: 0,
          net_before_tax_inr: 37650,
          tax_percent_demo: 5,
          tax_inr: 1882
        },
        {
          product_passport_id: "DEMO-PP-0013",
          item_id: "DEMO-ITM-0013",
          source_location_id: "LOC-STORE",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 6750,
          discount_percent: 10,
          net_before_tax_inr: 6075,
          tax_percent_demo: 5,
          tax_inr: 304
        }
      ],
      grand_total_inr: 45911,
      payment_mode: "UPI",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0034",
      customer_id: "DEMO-CUS-0002",
      invoice_date: "2026-09-10",
      lines: [
        {
          product_passport_id: "DEMO-PP-0052",
          item_id: "DEMO-ITM-0052",
          source_location_id: "LOC-STORE",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 7e3,
          discount_percent: 0,
          net_before_tax_inr: 14e3,
          tax_percent_demo: 12,
          tax_inr: 1680
        },
        {
          product_passport_id: "DEMO-PP-0023",
          item_id: "DEMO-ITM-0023",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 46e3,
          discount_percent: 0,
          net_before_tax_inr: 92e3,
          tax_percent_demo: 5,
          tax_inr: 4600
        }
      ],
      grand_total_inr: 112280,
      payment_mode: "UPI",
      payment_status: "unpaid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0053",
      customer_id: "DEMO-CUS-0054",
      invoice_date: "2026-09-10",
      lines: [
        {
          product_passport_id: "DEMO-PP-0029",
          item_id: "DEMO-ITM-0029",
          source_location_id: "LOC-MAIN",
          quantity: 3,
          unit: "pcs",
          unit_sale_rate_inr: 5100,
          discount_percent: 0,
          net_before_tax_inr: 15300,
          tax_percent_demo: 5,
          tax_inr: 765
        }
      ],
      grand_total_inr: 16065,
      payment_mode: "Bank transfer",
      payment_status: "partial",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0065",
      customer_id: "DEMO-CUS-0004",
      invoice_date: "2026-09-10",
      lines: [
        {
          product_passport_id: "DEMO-PP-0027",
          item_id: "DEMO-ITM-0027",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "mtr",
          unit_sale_rate_inr: 4700,
          discount_percent: 0,
          net_before_tax_inr: 4700,
          tax_percent_demo: 12,
          tax_inr: 564
        }
      ],
      grand_total_inr: 5264,
      payment_mode: "UPI",
      payment_status: "partial",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0074",
      customer_id: "DEMO-CUS-0004",
      invoice_date: "2026-09-10",
      lines: [
        {
          product_passport_id: "DEMO-PP-0072",
          item_id: "DEMO-ITM-0072",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "mtr",
          unit_sale_rate_inr: 3450,
          discount_percent: 10,
          net_before_tax_inr: 3105,
          tax_percent_demo: 12,
          tax_inr: 373
        },
        {
          product_passport_id: "DEMO-PP-0076",
          item_id: "DEMO-ITM-0076",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 17100,
          discount_percent: 0,
          net_before_tax_inr: 17100,
          tax_percent_demo: 5,
          tax_inr: 855
        },
        {
          product_passport_id: "DEMO-PP-0063",
          item_id: "DEMO-ITM-0063",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 53900,
          discount_percent: 0,
          net_before_tax_inr: 53900,
          tax_percent_demo: 5,
          tax_inr: 2695
        }
      ],
      grand_total_inr: 78028,
      payment_mode: "Bank transfer",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0025",
      customer_id: "DEMO-CUS-0009",
      invoice_date: "2026-09-11",
      lines: [
        {
          product_passport_id: "DEMO-PP-0020",
          item_id: "DEMO-ITM-0020",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 33150,
          discount_percent: 0,
          net_before_tax_inr: 33150,
          tax_percent_demo: 12,
          tax_inr: 3978
        }
      ],
      grand_total_inr: 37128,
      payment_mode: "Bank transfer",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0076",
      customer_id: "DEMO-CUS-0003",
      invoice_date: "2026-09-11",
      lines: [
        {
          product_passport_id: "DEMO-PP-0027",
          item_id: "DEMO-ITM-0027",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "mtr",
          unit_sale_rate_inr: 4700,
          discount_percent: 0,
          net_before_tax_inr: 4700,
          tax_percent_demo: 12,
          tax_inr: 564
        }
      ],
      grand_total_inr: 5264,
      payment_mode: "Card",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0014",
      customer_id: "DEMO-CUS-0002",
      invoice_date: "2026-09-12",
      lines: [
        {
          product_passport_id: "DEMO-PP-0023",
          item_id: "DEMO-ITM-0023",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 46e3,
          discount_percent: 10,
          net_before_tax_inr: 41400,
          tax_percent_demo: 5,
          tax_inr: 2070
        },
        {
          product_passport_id: "DEMO-PP-0077",
          item_id: "DEMO-ITM-0077",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "mtr",
          unit_sale_rate_inr: 5100,
          discount_percent: 5,
          net_before_tax_inr: 4845,
          tax_percent_demo: 5,
          tax_inr: 242
        }
      ],
      grand_total_inr: 48557,
      payment_mode: "Bank transfer",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0048",
      customer_id: "DEMO-CUS-0010",
      invoice_date: "2026-09-12",
      lines: [
        {
          product_passport_id: "DEMO-PP-0033",
          item_id: "DEMO-ITM-0033",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 12950,
          discount_percent: 0,
          net_before_tax_inr: 25900,
          tax_percent_demo: 5,
          tax_inr: 1295
        }
      ],
      grand_total_inr: 27195,
      payment_mode: "UPI",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0079",
      customer_id: "DEMO-CUS-0003",
      invoice_date: "2026-09-12",
      lines: [
        {
          product_passport_id: "DEMO-PP-0050",
          item_id: "DEMO-ITM-0050",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 7100,
          discount_percent: 5,
          net_before_tax_inr: 6745,
          tax_percent_demo: 12,
          tax_inr: 809
        },
        {
          product_passport_id: "DEMO-PP-0070",
          item_id: "DEMO-ITM-0070",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 30600,
          discount_percent: 5,
          net_before_tax_inr: 29070,
          tax_percent_demo: 12,
          tax_inr: 3488
        }
      ],
      grand_total_inr: 40112,
      payment_mode: "Card",
      payment_status: "unpaid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0044",
      customer_id: "DEMO-CUS-0004",
      invoice_date: "2026-09-14",
      lines: [
        {
          product_passport_id: "DEMO-PP-0079",
          item_id: "DEMO-ITM-0079",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 5050,
          discount_percent: 10,
          net_before_tax_inr: 4545,
          tax_percent_demo: 5,
          tax_inr: 227
        },
        {
          product_passport_id: "DEMO-PP-0013",
          item_id: "DEMO-ITM-0013",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 6750,
          discount_percent: 0,
          net_before_tax_inr: 6750,
          tax_percent_demo: 5,
          tax_inr: 338
        }
      ],
      grand_total_inr: 11860,
      payment_mode: "Cash",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0058",
      customer_id: "DEMO-CUS-0056",
      invoice_date: "2026-09-14",
      lines: [
        {
          product_passport_id: "DEMO-PP-0028",
          item_id: "DEMO-ITM-0028",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 15550,
          discount_percent: 0,
          net_before_tax_inr: 15550,
          tax_percent_demo: 12,
          tax_inr: 1866
        },
        {
          product_passport_id: "DEMO-PP-0015",
          item_id: "DEMO-ITM-0015",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 31e3,
          discount_percent: 0,
          net_before_tax_inr: 31e3,
          tax_percent_demo: 12,
          tax_inr: 3720
        }
      ],
      grand_total_inr: 52136,
      payment_mode: "Bank transfer",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0007",
      customer_id: "DEMO-CUS-0011",
      invoice_date: "2026-09-15",
      lines: [
        {
          product_passport_id: "DEMO-PP-0018",
          item_id: "DEMO-ITM-0018",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 8650,
          discount_percent: 0,
          net_before_tax_inr: 8650,
          tax_percent_demo: 12,
          tax_inr: 1038
        },
        {
          product_passport_id: "DEMO-PP-0028",
          item_id: "DEMO-ITM-0028",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 15550,
          discount_percent: 0,
          net_before_tax_inr: 31100,
          tax_percent_demo: 12,
          tax_inr: 3732
        }
      ],
      grand_total_inr: 44520,
      payment_mode: "UPI",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0016",
      customer_id: "DEMO-CUS-0036",
      invoice_date: "2026-09-15",
      lines: [
        {
          product_passport_id: "DEMO-PP-0087",
          item_id: "DEMO-ITM-0087",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 44750,
          discount_percent: 10,
          net_before_tax_inr: 40275,
          tax_percent_demo: 5,
          tax_inr: 2014
        },
        {
          product_passport_id: "DEMO-PP-0027",
          item_id: "DEMO-ITM-0027",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "mtr",
          unit_sale_rate_inr: 4700,
          discount_percent: 5,
          net_before_tax_inr: 4465,
          tax_percent_demo: 12,
          tax_inr: 536
        },
        {
          product_passport_id: "DEMO-PP-0050",
          item_id: "DEMO-ITM-0050",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 7100,
          discount_percent: 0,
          net_before_tax_inr: 7100,
          tax_percent_demo: 12,
          tax_inr: 852
        }
      ],
      grand_total_inr: 55242,
      payment_mode: "Bank transfer",
      payment_status: "unpaid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0017",
      customer_id: "DEMO-CUS-0003",
      invoice_date: "2026-09-15",
      lines: [
        {
          product_passport_id: "DEMO-PP-0071",
          item_id: "DEMO-ITM-0071",
          source_location_id: "LOC-MAIN",
          quantity: 3,
          unit: "pcs",
          unit_sale_rate_inr: 6300,
          discount_percent: 10,
          net_before_tax_inr: 17010,
          tax_percent_demo: 5,
          tax_inr: 850
        },
        {
          product_passport_id: "DEMO-PP-0080",
          item_id: "DEMO-ITM-0080",
          source_location_id: "LOC-MAIN",
          quantity: 3,
          unit: "pcs",
          unit_sale_rate_inr: 4750,
          discount_percent: 10,
          net_before_tax_inr: 12825,
          tax_percent_demo: 5,
          tax_inr: 641
        }
      ],
      grand_total_inr: 31326,
      payment_mode: "Bank transfer",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0023",
      customer_id: "DEMO-CUS-0050",
      invoice_date: "2026-09-15",
      lines: [
        {
          product_passport_id: "DEMO-PP-0090",
          item_id: "DEMO-ITM-0090",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 3350,
          discount_percent: 0,
          net_before_tax_inr: 3350,
          tax_percent_demo: 12,
          tax_inr: 402
        }
      ],
      grand_total_inr: 3752,
      payment_mode: "Bank transfer",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0061",
      customer_id: "DEMO-CUS-0007",
      invoice_date: "2026-09-15",
      lines: [
        {
          product_passport_id: "DEMO-PP-0078",
          item_id: "DEMO-ITM-0078",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 20150,
          discount_percent: 10,
          net_before_tax_inr: 18135,
          tax_percent_demo: 12,
          tax_inr: 2176
        }
      ],
      grand_total_inr: 20311,
      payment_mode: "Card",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0027",
      customer_id: "DEMO-CUS-0003",
      invoice_date: "2026-09-16",
      lines: [
        {
          product_passport_id: "DEMO-PP-0013",
          item_id: "DEMO-ITM-0013",
          source_location_id: "LOC-STORE",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 6750,
          discount_percent: 0,
          net_before_tax_inr: 6750,
          tax_percent_demo: 5,
          tax_inr: 338
        }
      ],
      grand_total_inr: 7088,
      payment_mode: "Card",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0031",
      customer_id: "DEMO-CUS-0004",
      invoice_date: "2026-09-17",
      lines: [
        {
          product_passport_id: "DEMO-PP-0048",
          item_id: "DEMO-ITM-0048",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 35150,
          discount_percent: 0,
          net_before_tax_inr: 35150,
          tax_percent_demo: 5,
          tax_inr: 1758
        }
      ],
      grand_total_inr: 36908,
      payment_mode: "Bank transfer",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0043",
      customer_id: "DEMO-CUS-0019",
      invoice_date: "2026-09-18",
      lines: [
        {
          product_passport_id: "DEMO-PP-0064",
          item_id: "DEMO-ITM-0064",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 33550,
          discount_percent: 0,
          net_before_tax_inr: 33550,
          tax_percent_demo: 12,
          tax_inr: 4026
        }
      ],
      grand_total_inr: 37576,
      payment_mode: "Cash",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0047",
      customer_id: "DEMO-CUS-0009",
      invoice_date: "2026-09-18",
      lines: [
        {
          product_passport_id: "DEMO-PP-0056",
          item_id: "DEMO-ITM-0056",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 8250,
          discount_percent: 5,
          net_before_tax_inr: 15675,
          tax_percent_demo: 12,
          tax_inr: 1881
        },
        {
          product_passport_id: "DEMO-PP-0055",
          item_id: "DEMO-ITM-0055",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 13100,
          discount_percent: 0,
          net_before_tax_inr: 26200,
          tax_percent_demo: 12,
          tax_inr: 3144
        }
      ],
      grand_total_inr: 46900,
      payment_mode: "Card",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0049",
      customer_id: "DEMO-CUS-0027",
      invoice_date: "2026-09-18",
      lines: [
        {
          product_passport_id: "DEMO-PP-0030",
          item_id: "DEMO-ITM-0030",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 32800,
          discount_percent: 0,
          net_before_tax_inr: 32800,
          tax_percent_demo: 12,
          tax_inr: 3936
        },
        {
          product_passport_id: "DEMO-PP-0038",
          item_id: "DEMO-ITM-0038",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 9050,
          discount_percent: 5,
          net_before_tax_inr: 8597,
          tax_percent_demo: 5,
          tax_inr: 430
        },
        {
          product_passport_id: "DEMO-PP-0072",
          item_id: "DEMO-ITM-0072",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "mtr",
          unit_sale_rate_inr: 3450,
          discount_percent: 5,
          net_before_tax_inr: 3277,
          tax_percent_demo: 12,
          tax_inr: 393
        }
      ],
      grand_total_inr: 49433,
      payment_mode: "UPI",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0073",
      customer_id: "DEMO-CUS-0005",
      invoice_date: "2026-09-19",
      lines: [
        {
          product_passport_id: "DEMO-PP-0072",
          item_id: "DEMO-ITM-0072",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "mtr",
          unit_sale_rate_inr: 3450,
          discount_percent: 0,
          net_before_tax_inr: 3450,
          tax_percent_demo: 12,
          tax_inr: 414
        }
      ],
      grand_total_inr: 3864,
      payment_mode: "Bank transfer",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0075",
      customer_id: "DEMO-CUS-0032",
      invoice_date: "2026-09-19",
      lines: [
        {
          product_passport_id: "DEMO-PP-0056",
          item_id: "DEMO-ITM-0056",
          source_location_id: "LOC-MAIN",
          quantity: 3,
          unit: "pcs",
          unit_sale_rate_inr: 8250,
          discount_percent: 10,
          net_before_tax_inr: 22275,
          tax_percent_demo: 12,
          tax_inr: 2673
        },
        {
          product_passport_id: "DEMO-PP-0059",
          item_id: "DEMO-ITM-0059",
          source_location_id: "LOC-MAIN",
          quantity: 3,
          unit: "pcs",
          unit_sale_rate_inr: 7350,
          discount_percent: 5,
          net_before_tax_inr: 20947,
          tax_percent_demo: 12,
          tax_inr: 2514
        }
      ],
      grand_total_inr: 48409,
      payment_mode: "UPI",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0018",
      customer_id: "DEMO-CUS-0008",
      invoice_date: "2026-09-20",
      lines: [
        {
          product_passport_id: "DEMO-PP-0086",
          item_id: "DEMO-ITM-0086",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 3350,
          discount_percent: 0,
          net_before_tax_inr: 6700,
          tax_percent_demo: 12,
          tax_inr: 804
        }
      ],
      grand_total_inr: 7504,
      payment_mode: "Bank transfer",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0019",
      customer_id: "DEMO-CUS-0006",
      invoice_date: "2026-09-20",
      lines: [
        {
          product_passport_id: "DEMO-PP-0092",
          item_id: "DEMO-ITM-0092",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 14150,
          discount_percent: 0,
          net_before_tax_inr: 28300,
          tax_percent_demo: 5,
          tax_inr: 1415
        }
      ],
      grand_total_inr: 29715,
      payment_mode: "UPI",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0082",
      customer_id: "DEMO-CUS-0007",
      invoice_date: "2026-09-20",
      lines: [
        {
          product_passport_id: "DEMO-PP-0081",
          item_id: "DEMO-ITM-0081",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 3150,
          discount_percent: 5,
          net_before_tax_inr: 2992,
          tax_percent_demo: 5,
          tax_inr: 150
        },
        {
          product_passport_id: "DEMO-PP-0051",
          item_id: "DEMO-ITM-0051",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 42750,
          discount_percent: 5,
          net_before_tax_inr: 40612,
          tax_percent_demo: 12,
          tax_inr: 4873
        }
      ],
      grand_total_inr: 48627,
      payment_mode: "Card",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0085",
      customer_id: "DEMO-CUS-0053",
      invoice_date: "2026-09-20",
      lines: [
        {
          product_passport_id: "DEMO-PP-0002",
          item_id: "DEMO-ITM-0002",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 12450,
          discount_percent: 5,
          net_before_tax_inr: 11827,
          tax_percent_demo: 5,
          tax_inr: 591
        }
      ],
      grand_total_inr: 12418,
      payment_mode: "Cash",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0029",
      customer_id: "DEMO-CUS-0003",
      invoice_date: "2026-09-21",
      lines: [
        {
          product_passport_id: "DEMO-PP-0003",
          item_id: "DEMO-ITM-0003",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 5900,
          discount_percent: 0,
          net_before_tax_inr: 11800,
          tax_percent_demo: 12,
          tax_inr: 1416
        },
        {
          product_passport_id: "DEMO-PP-0081",
          item_id: "DEMO-ITM-0081",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 3150,
          discount_percent: 0,
          net_before_tax_inr: 6300,
          tax_percent_demo: 5,
          tax_inr: 315
        }
      ],
      grand_total_inr: 19831,
      payment_mode: "Cash",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0035",
      customer_id: "DEMO-CUS-0008",
      invoice_date: "2026-09-21",
      lines: [
        {
          product_passport_id: "DEMO-PP-0090",
          item_id: "DEMO-ITM-0090",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 3350,
          discount_percent: 10,
          net_before_tax_inr: 3015,
          tax_percent_demo: 12,
          tax_inr: 362
        }
      ],
      grand_total_inr: 3377,
      payment_mode: "Card",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0033",
      customer_id: "DEMO-CUS-0043",
      invoice_date: "2026-09-22",
      lines: [
        {
          product_passport_id: "DEMO-PP-0088",
          item_id: "DEMO-ITM-0088",
          source_location_id: "LOC-DISPLAY",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 6600,
          discount_percent: 0,
          net_before_tax_inr: 6600,
          tax_percent_demo: 12,
          tax_inr: 792
        },
        {
          product_passport_id: "DEMO-PP-0090",
          item_id: "DEMO-ITM-0090",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 3350,
          discount_percent: 5,
          net_before_tax_inr: 6365,
          tax_percent_demo: 12,
          tax_inr: 764
        },
        {
          product_passport_id: "DEMO-PP-0041",
          item_id: "DEMO-ITM-0041",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 27250,
          discount_percent: 5,
          net_before_tax_inr: 51775,
          tax_percent_demo: 12,
          tax_inr: 6213
        }
      ],
      grand_total_inr: 72509,
      payment_mode: "Card",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0040",
      customer_id: "DEMO-CUS-0010",
      invoice_date: "2026-09-22",
      lines: [
        {
          product_passport_id: "DEMO-PP-0092",
          item_id: "DEMO-ITM-0092",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 14150,
          discount_percent: 0,
          net_before_tax_inr: 14150,
          tax_percent_demo: 5,
          tax_inr: 708
        },
        {
          product_passport_id: "DEMO-PP-0056",
          item_id: "DEMO-ITM-0056",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 8250,
          discount_percent: 0,
          net_before_tax_inr: 8250,
          tax_percent_demo: 12,
          tax_inr: 990
        },
        {
          product_passport_id: "DEMO-PP-0021",
          item_id: "DEMO-ITM-0021",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 41250,
          discount_percent: 0,
          net_before_tax_inr: 41250,
          tax_percent_demo: 5,
          tax_inr: 2062
        }
      ],
      grand_total_inr: 67410,
      payment_mode: "UPI",
      payment_status: "unpaid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0045",
      customer_id: "DEMO-CUS-0009",
      invoice_date: "2026-09-22",
      lines: [
        {
          product_passport_id: "DEMO-PP-0015",
          item_id: "DEMO-ITM-0015",
          source_location_id: "LOC-MAIN",
          quantity: 2,
          unit: "pcs",
          unit_sale_rate_inr: 31e3,
          discount_percent: 0,
          net_before_tax_inr: 62e3,
          tax_percent_demo: 12,
          tax_inr: 7440
        },
        {
          product_passport_id: "DEMO-PP-0050",
          item_id: "DEMO-ITM-0050",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 7100,
          discount_percent: 0,
          net_before_tax_inr: 7100,
          tax_percent_demo: 12,
          tax_inr: 852
        }
      ],
      grand_total_inr: 77392,
      payment_mode: "Card",
      payment_status: "paid",
      status: "finalized"
    },
    {
      id: "DEMO-SAL-0046",
      customer_id: "DEMO-CUS-0011",
      invoice_date: "2026-09-22",
      lines: [
        {
          product_passport_id: "DEMO-PP-0048",
          item_id: "DEMO-ITM-0048",
          source_location_id: "LOC-MAIN",
          quantity: 1,
          unit: "pcs",
          unit_sale_rate_inr: 35150,
          discount_percent: 0,
          net_before_tax_inr: 35150,
          tax_percent_demo: 5,
          tax_inr: 1758
        }
      ],
      grand_total_inr: 36908,
      payment_mode: "Card",
      payment_status: "paid",
      status: "finalized"
    }
  ],
  purchase_returns: [
    {
      id: "DEMO-PRET-0002",
      original_purchase_id: "DEMO-PUR-0017",
      product_passport_id: "DEMO-PP-0070",
      supplier_id: "DEMO-SUP-0001",
      return_date: "2026-09-05",
      quantity: 1,
      reason: "Damaged on arrival",
      status: "submitted"
    },
    {
      id: "DEMO-PRET-0001",
      original_purchase_id: "DEMO-PUR-0020",
      product_passport_id: "DEMO-PP-0026",
      supplier_id: "DEMO-SUP-0006",
      return_date: "2026-09-06",
      quantity: 1,
      reason: "Incorrect fabric",
      status: "submitted"
    },
    {
      id: "DEMO-PRET-0007",
      original_purchase_id: "DEMO-PUR-0008",
      product_passport_id: "DEMO-PP-0031",
      supplier_id: "DEMO-SUP-0010",
      return_date: "2026-09-06",
      quantity: 1,
      reason: "Incorrect fabric",
      status: "submitted"
    },
    {
      id: "DEMO-PRET-0004",
      original_purchase_id: "DEMO-PUR-0002",
      product_passport_id: "DEMO-PP-0051",
      supplier_id: "DEMO-SUP-0008",
      return_date: "2026-09-07",
      quantity: 1,
      reason: "Incorrect fabric",
      status: "submitted"
    },
    {
      id: "DEMO-PRET-0006",
      original_purchase_id: "DEMO-PUR-0031",
      product_passport_id: "DEMO-PP-0016",
      supplier_id: "DEMO-SUP-0002",
      return_date: "2026-09-08",
      quantity: 1,
      reason: "Supplier credit agreed",
      status: "submitted"
    },
    {
      id: "DEMO-PRET-0005",
      original_purchase_id: "DEMO-PUR-0020",
      product_passport_id: "DEMO-PP-0042",
      supplier_id: "DEMO-SUP-0006",
      return_date: "2026-09-12",
      quantity: 1,
      reason: "Incorrect fabric",
      status: "submitted"
    },
    {
      id: "DEMO-PRET-0003",
      original_purchase_id: "DEMO-PUR-0010",
      product_passport_id: "DEMO-PP-0019",
      supplier_id: "DEMO-SUP-0010",
      return_date: "2026-09-17",
      quantity: 1,
      reason: "Damaged on arrival",
      status: "submitted"
    }
  ],
  sales_returns: [
    {
      id: "DEMO-SRET-0001",
      original_sale_id: "DEMO-SAL-0030",
      customer_id: "DEMO-CUS-0055",
      product_passport_id: "DEMO-PP-0008",
      return_date: "2026-09-03",
      quantity: 1,
      condition: "damaged",
      return_reason: "Colour preference",
      status: "submitted"
    },
    {
      id: "DEMO-SRET-0002",
      original_sale_id: "DEMO-SAL-0056",
      customer_id: "DEMO-CUS-0004",
      product_passport_id: "DEMO-PP-0044",
      return_date: "2026-09-02",
      quantity: 1,
      condition: "saleable",
      return_reason: "Defect noticed",
      status: "submitted"
    },
    {
      id: "DEMO-SRET-0003",
      original_sale_id: "DEMO-SAL-0058",
      customer_id: "DEMO-CUS-0056",
      product_passport_id: "DEMO-PP-0015",
      return_date: "2026-09-17",
      quantity: 1,
      condition: "needs_rework",
      return_reason: "Changed mind",
      status: "submitted"
    },
    {
      id: "DEMO-SRET-0004",
      original_sale_id: "DEMO-SAL-0048",
      customer_id: "DEMO-CUS-0010",
      product_passport_id: "DEMO-PP-0033",
      return_date: "2026-09-18",
      quantity: 1,
      condition: "saleable",
      return_reason: "Changed mind",
      status: "submitted"
    },
    {
      id: "DEMO-SRET-0005",
      original_sale_id: "DEMO-SAL-0074",
      customer_id: "DEMO-CUS-0004",
      product_passport_id: "DEMO-PP-0076",
      return_date: "2026-09-22",
      quantity: 1,
      condition: "saleable",
      return_reason: "Changed mind",
      status: "submitted"
    },
    {
      id: "DEMO-SRET-0006",
      original_sale_id: "DEMO-SAL-0013",
      customer_id: "DEMO-CUS-0002",
      product_passport_id: "DEMO-PP-0029",
      return_date: "2026-09-07",
      quantity: 1,
      condition: "saleable",
      return_reason: "Defect noticed",
      status: "submitted"
    },
    {
      id: "DEMO-SRET-0007",
      original_sale_id: "DEMO-SAL-0021",
      customer_id: "DEMO-CUS-0011",
      product_passport_id: "DEMO-PP-0065",
      return_date: "2026-08-28",
      quantity: 1,
      condition: "saleable",
      return_reason: "Defect noticed",
      status: "submitted"
    },
    {
      id: "DEMO-SRET-0008",
      original_sale_id: "DEMO-SAL-0008",
      customer_id: "DEMO-CUS-0022",
      product_passport_id: "DEMO-PP-0072",
      return_date: "2026-09-15",
      quantity: 1,
      condition: "saleable",
      return_reason: "Colour preference",
      status: "submitted"
    },
    {
      id: "DEMO-SRET-0009",
      original_sale_id: "DEMO-SAL-0080",
      customer_id: "DEMO-CUS-0006",
      product_passport_id: "DEMO-PP-0032",
      return_date: "2026-08-13",
      quantity: 1,
      condition: "saleable",
      return_reason: "Colour preference",
      status: "submitted"
    }
  ],
  inventory_movements: [
    {
      id: "DEMO-MOV-0001",
      business_id: "demo-palki-2026",
      date: "2026-05-01",
      product_passport_id: "DEMO-PP-0034",
      quantity: 4,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0001",
      notes: null
    },
    {
      id: "DEMO-MOV-0002",
      business_id: "demo-palki-2026",
      date: "2026-05-01",
      product_passport_id: "DEMO-PP-0006",
      quantity: 17,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0008",
      notes: null
    },
    {
      id: "DEMO-MOV-0003",
      business_id: "demo-palki-2026",
      date: "2026-05-01",
      product_passport_id: "DEMO-PP-0018",
      quantity: 4,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0008",
      notes: null
    },
    {
      id: "DEMO-MOV-0004",
      business_id: "demo-palki-2026",
      date: "2026-05-01",
      product_passport_id: "DEMO-PP-0053",
      quantity: 12,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0018",
      notes: null
    },
    {
      id: "DEMO-MOV-0005",
      business_id: "demo-palki-2026",
      date: "2026-05-02",
      product_passport_id: "DEMO-PP-0031",
      quantity: 7,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0008",
      notes: null
    },
    {
      id: "DEMO-MOV-0006",
      business_id: "demo-palki-2026",
      date: "2026-05-05",
      product_passport_id: "DEMO-PP-0008",
      quantity: 6,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0015",
      notes: null
    },
    {
      id: "DEMO-MOV-0007",
      business_id: "demo-palki-2026",
      date: "2026-05-05",
      product_passport_id: "DEMO-PP-0089",
      quantity: 4,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0024",
      notes: null
    },
    {
      id: "DEMO-MOV-0008",
      business_id: "demo-palki-2026",
      date: "2026-05-05",
      product_passport_id: "DEMO-PP-0029",
      quantity: 7,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0034",
      notes: null
    },
    {
      id: "DEMO-MOV-0009",
      business_id: "demo-palki-2026",
      date: "2026-05-06",
      product_passport_id: "DEMO-PP-0038",
      quantity: 6,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0018",
      notes: null
    },
    {
      id: "DEMO-MOV-0010",
      business_id: "demo-palki-2026",
      date: "2026-05-06",
      product_passport_id: "DEMO-PP-0031",
      quantity: 4,
      source: "LOC-MAIN",
      destination: "LOC-DISPLAY",
      event_type: "godown_transfer",
      transaction_id: "DEMO-TRF-0001",
      notes: null
    },
    {
      id: "DEMO-MOV-0011",
      business_id: "demo-palki-2026",
      date: "2026-05-07",
      product_passport_id: "DEMO-PP-0025",
      quantity: 9,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0001",
      notes: null
    },
    {
      id: "DEMO-MOV-0012",
      business_id: "demo-palki-2026",
      date: "2026-05-07",
      product_passport_id: "DEMO-PP-0044",
      quantity: 6,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0008",
      notes: null
    },
    {
      id: "DEMO-MOV-0013",
      business_id: "demo-palki-2026",
      date: "2026-05-07",
      product_passport_id: "DEMO-PP-0034",
      quantity: 3,
      source: "LOC-MAIN",
      destination: "LOC-DISPLAY",
      event_type: "godown_transfer",
      transaction_id: "DEMO-TRF-0002",
      notes: null
    },
    {
      id: "DEMO-MOV-0014",
      business_id: "demo-palki-2026",
      date: "2026-05-11",
      product_passport_id: "DEMO-PP-0025",
      quantity: 2,
      source: "LOC-MAIN",
      destination: "LOC-DISPLAY",
      event_type: "godown_transfer",
      transaction_id: "DEMO-TRF-0003",
      notes: null
    },
    {
      id: "DEMO-MOV-0015",
      business_id: "demo-palki-2026",
      date: "2026-05-16",
      product_passport_id: "DEMO-PP-0002",
      quantity: 15,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0006",
      notes: null
    },
    {
      id: "DEMO-MOV-0016",
      business_id: "demo-palki-2026",
      date: "2026-05-19",
      product_passport_id: "DEMO-PP-0074",
      quantity: 10,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0015",
      notes: null
    },
    {
      id: "DEMO-MOV-0017",
      business_id: "demo-palki-2026",
      date: "2026-05-20",
      product_passport_id: "DEMO-PP-0040",
      quantity: 6,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0001",
      notes: null
    },
    {
      id: "DEMO-MOV-0018",
      business_id: "demo-palki-2026",
      date: "2026-05-21",
      product_passport_id: "DEMO-PP-0032",
      quantity: 21,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0015",
      notes: null
    },
    {
      id: "DEMO-MOV-0019",
      business_id: "demo-palki-2026",
      date: "2026-05-21",
      product_passport_id: "DEMO-PP-0024",
      quantity: 9,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0033",
      notes: null
    },
    {
      id: "DEMO-MOV-0020",
      business_id: "demo-palki-2026",
      date: "2026-05-25",
      product_passport_id: "DEMO-PP-0040",
      quantity: 2,
      source: "LOC-MAIN",
      destination: "LOC-STORE",
      event_type: "godown_transfer",
      transaction_id: "DEMO-TRF-0004",
      notes: null
    },
    {
      id: "DEMO-MOV-0021",
      business_id: "demo-palki-2026",
      date: "2026-05-26",
      product_passport_id: "DEMO-PP-0036",
      quantity: 15,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0028",
      notes: null
    },
    {
      id: "DEMO-MOV-0022",
      business_id: "demo-palki-2026",
      date: "2026-05-29",
      product_passport_id: "DEMO-PP-0021",
      quantity: 7,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0024",
      notes: null
    },
    {
      id: "DEMO-MOV-0023",
      business_id: "demo-palki-2026",
      date: "2026-05-31",
      product_passport_id: "DEMO-PP-0090",
      quantity: 9,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0009",
      notes: null
    },
    {
      id: "DEMO-MOV-0024",
      business_id: "demo-palki-2026",
      date: "2026-05-31",
      product_passport_id: "DEMO-PP-0015",
      quantity: 5,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0012",
      notes: null
    },
    {
      id: "DEMO-MOV-0025",
      business_id: "demo-palki-2026",
      date: "2026-06-02",
      product_passport_id: "DEMO-PP-0068",
      quantity: 10,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0006",
      notes: null
    },
    {
      id: "DEMO-MOV-0026",
      business_id: "demo-palki-2026",
      date: "2026-06-03",
      product_passport_id: "DEMO-PP-0077",
      quantity: 26,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0016",
      notes: null
    },
    {
      id: "DEMO-MOV-0027",
      business_id: "demo-palki-2026",
      date: "2026-06-04",
      product_passport_id: "DEMO-PP-0049",
      quantity: 14,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0006",
      notes: null
    },
    {
      id: "DEMO-MOV-0028",
      business_id: "demo-palki-2026",
      date: "2026-06-05",
      product_passport_id: "DEMO-PP-0065",
      quantity: 13,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0001",
      notes: null
    },
    {
      id: "DEMO-MOV-0029",
      business_id: "demo-palki-2026",
      date: "2026-06-05",
      product_passport_id: "DEMO-PP-0014",
      quantity: 15,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0012",
      notes: null
    },
    {
      id: "DEMO-MOV-0030",
      business_id: "demo-palki-2026",
      date: "2026-06-06",
      product_passport_id: "DEMO-PP-0054",
      quantity: 6,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0016",
      notes: null
    },
    {
      id: "DEMO-MOV-0031",
      business_id: "demo-palki-2026",
      date: "2026-06-06",
      product_passport_id: "DEMO-PP-0060",
      quantity: 11,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0034",
      notes: null
    },
    {
      id: "DEMO-MOV-0032",
      business_id: "demo-palki-2026",
      date: "2026-06-06",
      product_passport_id: "DEMO-PP-0049",
      quantity: 2,
      source: "LOC-MAIN",
      destination: "LOC-STORE",
      event_type: "godown_transfer",
      transaction_id: "DEMO-TRF-0005",
      notes: null
    },
    {
      id: "DEMO-MOV-0033",
      business_id: "demo-palki-2026",
      date: "2026-06-10",
      product_passport_id: "DEMO-PP-0072",
      quantity: 22,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0006",
      notes: null
    },
    {
      id: "DEMO-MOV-0034",
      business_id: "demo-palki-2026",
      date: "2026-06-14",
      product_passport_id: "DEMO-PP-0078",
      quantity: 10,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0009",
      notes: null
    },
    {
      id: "DEMO-MOV-0035",
      business_id: "demo-palki-2026",
      date: "2026-06-15",
      product_passport_id: "DEMO-PP-0039",
      quantity: 11,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0025",
      notes: null
    },
    {
      id: "DEMO-MOV-0036",
      business_id: "demo-palki-2026",
      date: "2026-06-16",
      product_passport_id: "DEMO-PP-0027",
      quantity: 21,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0002",
      notes: null
    },
    {
      id: "DEMO-MOV-0037",
      business_id: "demo-palki-2026",
      date: "2026-06-16",
      product_passport_id: "DEMO-PP-0051",
      quantity: 13,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0002",
      notes: null
    },
    {
      id: "DEMO-MOV-0038",
      business_id: "demo-palki-2026",
      date: "2026-06-22",
      product_passport_id: "DEMO-PP-0043",
      quantity: 18,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0019",
      notes: null
    },
    {
      id: "DEMO-MOV-0039",
      business_id: "demo-palki-2026",
      date: "2026-06-22",
      product_passport_id: "DEMO-PP-0067",
      quantity: 9,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0033",
      notes: null
    },
    {
      id: "DEMO-MOV-0040",
      business_id: "demo-palki-2026",
      date: "2026-06-23",
      product_passport_id: "DEMO-PP-0017",
      quantity: 4,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0028",
      notes: null
    },
    {
      id: "DEMO-MOV-0041",
      business_id: "demo-palki-2026",
      date: "2026-06-26",
      product_passport_id: "DEMO-PP-0061",
      quantity: 13,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0028",
      notes: null
    },
    {
      id: "DEMO-MOV-0042",
      business_id: "demo-palki-2026",
      date: "2026-06-26",
      product_passport_id: "DEMO-PP-0043",
      quantity: 4,
      source: "LOC-MAIN",
      destination: "LOC-STORE",
      event_type: "godown_transfer",
      transaction_id: "DEMO-TRF-0006",
      notes: null
    },
    {
      id: "DEMO-MOV-0043",
      business_id: "demo-palki-2026",
      date: "2026-06-28",
      product_passport_id: "DEMO-PP-0092",
      quantity: 13,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0025",
      notes: null
    },
    {
      id: "DEMO-MOV-0044",
      business_id: "demo-palki-2026",
      date: "2026-07-01",
      product_passport_id: "DEMO-PP-0047",
      quantity: 4,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0002",
      notes: null
    },
    {
      id: "DEMO-MOV-0045",
      business_id: "demo-palki-2026",
      date: "2026-07-01",
      product_passport_id: "DEMO-PP-0067",
      quantity: 2,
      source: "LOC-MAIN",
      destination: "LOC-DISPLAY",
      event_type: "godown_transfer",
      transaction_id: "DEMO-TRF-0007",
      notes: null
    },
    {
      id: "DEMO-MOV-0046",
      business_id: "demo-palki-2026",
      date: "2026-07-04",
      product_passport_id: "DEMO-PP-0061",
      quantity: 3,
      source: "LOC-MAIN",
      destination: "LOC-DISPLAY",
      event_type: "godown_transfer",
      transaction_id: "DEMO-TRF-0008",
      notes: null
    },
    {
      id: "DEMO-MOV-0047",
      business_id: "demo-palki-2026",
      date: "2026-07-10",
      product_passport_id: "DEMO-PP-0070",
      quantity: 17,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0017",
      notes: null
    },
    {
      id: "DEMO-MOV-0048",
      business_id: "demo-palki-2026",
      date: "2026-07-11",
      product_passport_id: "DEMO-PP-0086",
      quantity: 4,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0034",
      notes: null
    },
    {
      id: "DEMO-MOV-0049",
      business_id: "demo-palki-2026",
      date: "2026-07-12",
      product_passport_id: "DEMO-PP-0059",
      quantity: 14,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0034",
      notes: null
    },
    {
      id: "DEMO-MOV-0050",
      business_id: "demo-palki-2026",
      date: "2026-07-12",
      product_passport_id: "DEMO-PP-0070",
      quantity: 3,
      source: "LOC-MAIN",
      destination: "LOC-DISPLAY",
      event_type: "godown_transfer",
      transaction_id: "DEMO-TRF-0009",
      notes: null
    },
    {
      id: "DEMO-MOV-0051",
      business_id: "demo-palki-2026",
      date: "2026-07-14",
      product_passport_id: "DEMO-PP-0056",
      quantity: 17,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0002",
      notes: null
    },
    {
      id: "DEMO-MOV-0052",
      business_id: "demo-palki-2026",
      date: "2026-07-14",
      product_passport_id: "DEMO-PP-0052",
      quantity: 4,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0026",
      notes: null
    },
    {
      id: "DEMO-MOV-0053",
      business_id: "demo-palki-2026",
      date: "2026-07-17",
      product_passport_id: "DEMO-PP-0030",
      quantity: 15,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0035",
      notes: null
    },
    {
      id: "DEMO-MOV-0054",
      business_id: "demo-palki-2026",
      date: "2026-07-18",
      product_passport_id: "DEMO-PP-0052",
      quantity: 4,
      source: "LOC-MAIN",
      destination: "LOC-STORE",
      event_type: "godown_transfer",
      transaction_id: "DEMO-TRF-0010",
      notes: null
    },
    {
      id: "DEMO-MOV-0055",
      business_id: "demo-palki-2026",
      date: "2026-07-20",
      product_passport_id: "DEMO-PP-0062",
      quantity: 12,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0029",
      notes: null
    },
    {
      id: "DEMO-MOV-0056",
      business_id: "demo-palki-2026",
      date: "2026-07-25",
      product_passport_id: "DEMO-PP-0023",
      quantity: 11,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0012",
      notes: null
    },
    {
      id: "DEMO-MOV-0057",
      business_id: "demo-palki-2026",
      date: "2026-07-26",
      product_passport_id: "DEMO-PP-0071",
      quantity: 14,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0003",
      notes: null
    },
    {
      id: "DEMO-MOV-0058",
      business_id: "demo-palki-2026",
      date: "2026-07-26",
      product_passport_id: "DEMO-PP-0069",
      quantity: 12,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0012",
      notes: null
    },
    {
      id: "DEMO-MOV-0059",
      business_id: "demo-palki-2026",
      date: "2026-07-26",
      product_passport_id: "DEMO-PP-0022",
      quantity: 4,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0026",
      notes: null
    },
    {
      id: "DEMO-MOV-0060",
      business_id: "demo-palki-2026",
      date: "2026-07-26",
      product_passport_id: "DEMO-PP-0050",
      quantity: 6,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0029",
      notes: null
    },
    {
      id: "DEMO-MOV-0061",
      business_id: "demo-palki-2026",
      date: "2026-07-27",
      product_passport_id: "DEMO-PP-0011",
      quantity: 14,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0013",
      notes: null
    },
    {
      id: "DEMO-MOV-0062",
      business_id: "demo-palki-2026",
      date: "2026-07-27",
      product_passport_id: "DEMO-PP-0045",
      quantity: 11,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0019",
      notes: null
    },
    {
      id: "DEMO-MOV-0063",
      business_id: "demo-palki-2026",
      date: "2026-07-27",
      product_passport_id: "DEMO-PP-0091",
      quantity: 12,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0030",
      notes: null
    },
    {
      id: "DEMO-MOV-0064",
      business_id: "demo-palki-2026",
      date: "2026-07-28",
      product_passport_id: "DEMO-PP-0088",
      quantity: 5,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0019",
      notes: null
    },
    {
      id: "DEMO-MOV-0065",
      business_id: "demo-palki-2026",
      date: "2026-07-29",
      product_passport_id: "DEMO-PP-0005",
      quantity: 8,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0003",
      notes: null
    },
    {
      id: "DEMO-MOV-0066",
      business_id: "demo-palki-2026",
      date: "2026-07-29",
      product_passport_id: "DEMO-PP-0058",
      quantity: 8,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0007",
      notes: null
    },
    {
      id: "DEMO-MOV-0067",
      business_id: "demo-palki-2026",
      date: "2026-08-04",
      product_passport_id: "DEMO-PP-0082",
      quantity: 17,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0003",
      notes: null
    },
    {
      id: "DEMO-MOV-0068",
      business_id: "demo-palki-2026",
      date: "2026-08-05",
      product_passport_id: "DEMO-PP-0048",
      quantity: 14,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0030",
      notes: null
    },
    {
      id: "DEMO-MOV-0069",
      business_id: "demo-palki-2026",
      date: "2026-08-05",
      product_passport_id: "DEMO-PP-0022",
      quantity: 3,
      source: "LOC-MAIN",
      destination: "LOC-STORE",
      event_type: "godown_transfer",
      transaction_id: "DEMO-TRF-0011",
      notes: null
    },
    {
      id: "DEMO-MOV-0070",
      business_id: "demo-palki-2026",
      date: "2026-08-06",
      product_passport_id: "DEMO-PP-0079",
      quantity: 16,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0003",
      notes: null
    },
    {
      id: "DEMO-MOV-0071",
      business_id: "demo-palki-2026",
      date: "2026-08-06",
      product_passport_id: "DEMO-PP-0088",
      quantity: 3,
      source: "LOC-MAIN",
      destination: "LOC-DISPLAY",
      event_type: "godown_transfer",
      transaction_id: "DEMO-TRF-0012",
      notes: null
    },
    {
      id: "DEMO-MOV-0072",
      business_id: "demo-palki-2026",
      date: "2026-08-08",
      product_passport_id: "DEMO-PP-0081",
      quantity: 16,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0007",
      notes: null
    },
    {
      id: "DEMO-MOV-0073",
      business_id: "demo-palki-2026",
      date: "2026-08-08",
      product_passport_id: "DEMO-PP-0091",
      quantity: 1,
      source: "LOC-MAIN",
      destination: "LOC-DISPLAY",
      event_type: "godown_transfer",
      transaction_id: "DEMO-TRF-0013",
      notes: null
    },
    {
      id: "DEMO-MOV-0074",
      business_id: "demo-palki-2026",
      date: "2026-08-09",
      product_passport_id: "DEMO-PP-0059",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0001",
      notes: null
    },
    {
      id: "DEMO-MOV-0075",
      business_id: "demo-palki-2026",
      date: "2026-08-09",
      product_passport_id: "DEMO-PP-0029",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0001",
      notes: null
    },
    {
      id: "DEMO-MOV-0076",
      business_id: "demo-palki-2026",
      date: "2026-08-09",
      product_passport_id: "DEMO-PP-0039",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0001",
      notes: null
    },
    {
      id: "DEMO-MOV-0077",
      business_id: "demo-palki-2026",
      date: "2026-08-09",
      product_passport_id: "DEMO-PP-0023",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0028",
      notes: null
    },
    {
      id: "DEMO-MOV-0078",
      business_id: "demo-palki-2026",
      date: "2026-08-09",
      product_passport_id: "DEMO-PP-0032",
      quantity: 3,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0080",
      notes: null
    },
    {
      id: "DEMO-MOV-0079",
      business_id: "demo-palki-2026",
      date: "2026-08-09",
      product_passport_id: "DEMO-PP-0058",
      quantity: 3,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0080",
      notes: null
    },
    {
      id: "DEMO-MOV-0080",
      business_id: "demo-palki-2026",
      date: "2026-08-09",
      product_passport_id: "DEMO-PP-0049",
      quantity: 3,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0080",
      notes: null
    },
    {
      id: "DEMO-MOV-0081",
      business_id: "demo-palki-2026",
      date: "2026-08-09",
      product_passport_id: "DEMO-PP-0070",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0090",
      notes: null
    },
    {
      id: "DEMO-MOV-0082",
      business_id: "demo-palki-2026",
      date: "2026-08-09",
      product_passport_id: "DEMO-PP-0045",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0090",
      notes: null
    },
    {
      id: "DEMO-MOV-0083",
      business_id: "demo-palki-2026",
      date: "2026-08-09",
      product_passport_id: "DEMO-PP-0036",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0090",
      notes: null
    },
    {
      id: "DEMO-MOV-0084",
      business_id: "demo-palki-2026",
      date: "2026-08-10",
      product_passport_id: "DEMO-PP-0057",
      quantity: 17,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0004",
      notes: null
    },
    {
      id: "DEMO-MOV-0085",
      business_id: "demo-palki-2026",
      date: "2026-08-10",
      product_passport_id: "DEMO-PP-0003",
      quantity: 17,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0007",
      notes: null
    },
    {
      id: "DEMO-MOV-0086",
      business_id: "demo-palki-2026",
      date: "2026-08-10",
      product_passport_id: "DEMO-PP-0082",
      quantity: 4,
      source: "LOC-MAIN",
      destination: "LOC-DISPLAY",
      event_type: "godown_transfer",
      transaction_id: "DEMO-TRF-0014",
      notes: null
    },
    {
      id: "DEMO-MOV-0087",
      business_id: "demo-palki-2026",
      date: "2026-08-10",
      product_passport_id: "DEMO-PP-0078",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0036",
      notes: null
    },
    {
      id: "DEMO-MOV-0088",
      business_id: "demo-palki-2026",
      date: "2026-08-10",
      product_passport_id: "DEMO-PP-0071",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0036",
      notes: null
    },
    {
      id: "DEMO-MOV-0089",
      business_id: "demo-palki-2026",
      date: "2026-08-10",
      product_passport_id: "DEMO-PP-0017",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0036",
      notes: null
    },
    {
      id: "DEMO-MOV-0090",
      business_id: "demo-palki-2026",
      date: "2026-08-10",
      product_passport_id: "DEMO-PP-0070",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0037",
      notes: null
    },
    {
      id: "DEMO-MOV-0091",
      business_id: "demo-palki-2026",
      date: "2026-08-10",
      product_passport_id: "DEMO-PP-0030",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0055",
      notes: null
    },
    {
      id: "DEMO-MOV-0092",
      business_id: "demo-palki-2026",
      date: "2026-08-10",
      product_passport_id: "DEMO-PP-0043",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0055",
      notes: null
    },
    {
      id: "DEMO-MOV-0093",
      business_id: "demo-palki-2026",
      date: "2026-08-10",
      product_passport_id: "DEMO-PP-0005",
      quantity: 3,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0066",
      notes: null
    },
    {
      id: "DEMO-MOV-0094",
      business_id: "demo-palki-2026",
      date: "2026-08-10",
      product_passport_id: "DEMO-PP-0048",
      quantity: 3,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0084",
      notes: null
    },
    {
      id: "DEMO-MOV-0095",
      business_id: "demo-palki-2026",
      date: "2026-08-11",
      product_passport_id: "DEMO-PP-0013",
      quantity: 12,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0026",
      notes: null
    },
    {
      id: "DEMO-MOV-0096",
      business_id: "demo-palki-2026",
      date: "2026-08-11",
      product_passport_id: "DEMO-PP-0087",
      quantity: 15,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0030",
      notes: null
    },
    {
      id: "DEMO-MOV-0097",
      business_id: "demo-palki-2026",
      date: "2026-08-11",
      product_passport_id: "DEMO-PP-0058",
      quantity: 2,
      source: "LOC-MAIN",
      destination: "LOC-STORE",
      event_type: "godown_transfer",
      transaction_id: "DEMO-TRF-0015",
      notes: null
    },
    {
      id: "DEMO-MOV-0098",
      business_id: "demo-palki-2026",
      date: "2026-08-11",
      product_passport_id: "DEMO-PP-0079",
      quantity: 3,
      source: "LOC-MAIN",
      destination: "LOC-DISPLAY",
      event_type: "godown_transfer",
      transaction_id: "DEMO-TRF-0016",
      notes: null
    },
    {
      id: "DEMO-MOV-0099",
      business_id: "demo-palki-2026",
      date: "2026-08-11",
      product_passport_id: "DEMO-PP-0008",
      quantity: 1,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0002",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0017",
      notes: null
    },
    {
      id: "DEMO-MOV-0101",
      business_id: "demo-palki-2026",
      date: "2026-08-11",
      product_passport_id: "DEMO-PP-0011",
      quantity: 1,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0003",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0026",
      notes: null
    },
    {
      id: "DEMO-MOV-0103",
      business_id: "demo-palki-2026",
      date: "2026-08-11",
      product_passport_id: "DEMO-PP-0058",
      quantity: 2,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0008",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0039",
      notes: null
    },
    {
      id: "DEMO-MOV-0105",
      business_id: "demo-palki-2026",
      date: "2026-08-11",
      product_passport_id: "DEMO-PP-0086",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0052",
      notes: null
    },
    {
      id: "DEMO-MOV-0106",
      business_id: "demo-palki-2026",
      date: "2026-08-11",
      product_passport_id: "DEMO-PP-0008",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0052",
      notes: null
    },
    {
      id: "DEMO-MOV-0107",
      business_id: "demo-palki-2026",
      date: "2026-08-11",
      product_passport_id: "DEMO-PP-0052",
      quantity: 1,
      source: "LOC-STORE",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0052",
      notes: null
    },
    {
      id: "DEMO-MOV-0108",
      business_id: "demo-palki-2026",
      date: "2026-08-11",
      product_passport_id: "DEMO-PP-0032",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0091",
      notes: null
    },
    {
      id: "DEMO-MOV-0109",
      business_id: "demo-palki-2026",
      date: "2026-08-12",
      product_passport_id: "DEMO-PP-0051",
      quantity: 3,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0006",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0021",
      notes: null
    },
    {
      id: "DEMO-MOV-0111",
      business_id: "demo-palki-2026",
      date: "2026-08-12",
      product_passport_id: "DEMO-PP-0072",
      quantity: 3,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0007",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0038",
      notes: null
    },
    {
      id: "DEMO-MOV-0113",
      business_id: "demo-palki-2026",
      date: "2026-08-12",
      product_passport_id: "DEMO-PP-0061",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0011",
      notes: null
    },
    {
      id: "DEMO-MOV-0114",
      business_id: "demo-palki-2026",
      date: "2026-08-12",
      product_passport_id: "DEMO-PP-0052",
      quantity: 1,
      source: "LOC-STORE",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0011",
      notes: null
    },
    {
      id: "DEMO-MOV-0115",
      business_id: "demo-palki-2026",
      date: "2026-08-12",
      product_passport_id: "DEMO-PP-0071",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0011",
      notes: null
    },
    {
      id: "DEMO-MOV-0116",
      business_id: "demo-palki-2026",
      date: "2026-08-13",
      product_passport_id: "DEMO-PP-0064",
      quantity: 12,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0009",
      notes: null
    },
    {
      id: "DEMO-MOV-0104",
      business_id: "demo-palki-2026",
      date: "2026-08-13",
      product_passport_id: "DEMO-PP-0058",
      quantity: 2,
      source: "EXT:DEMO-WRK-0008",
      destination: "LOC-MAIN",
      event_type: "job_receive",
      transaction_id: "DEMO-REC-0003",
      notes: null
    },
    {
      id: "DEMO-MOV-0117",
      business_id: "demo-palki-2026",
      date: "2026-08-13",
      product_passport_id: "DEMO-PP-0013",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0026",
      notes: null
    },
    {
      id: "DEMO-MOV-0118",
      business_id: "demo-palki-2026",
      date: "2026-08-13",
      product_passport_id: "DEMO-PP-0081",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0026",
      notes: null
    },
    {
      id: "DEMO-MOV-0119",
      business_id: "demo-palki-2026",
      date: "2026-08-13",
      product_passport_id: "DEMO-PP-0061",
      quantity: 3,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0071",
      notes: null
    },
    {
      id: "DEMO-MOV-0120",
      business_id: "demo-palki-2026",
      date: "2026-08-13",
      product_passport_id: "DEMO-PP-0006",
      quantity: 3,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0071",
      notes: null
    },
    {
      id: "DEMO-MOV-0121",
      business_id: "demo-palki-2026",
      date: "2026-08-13",
      product_passport_id: "DEMO-PP-0036",
      quantity: 3,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0071",
      notes: null
    },
    {
      id: "DEMO-MOV-0372",
      business_id: "demo-palki-2026",
      date: "2026-08-13",
      product_passport_id: "DEMO-PP-0032",
      quantity: 1,
      source: null,
      destination: "LOC-STORE",
      event_type: "sales_return",
      transaction_id: "DEMO-SRET-0009",
      notes: "saleable"
    },
    {
      id: "DEMO-MOV-0122",
      business_id: "demo-palki-2026",
      date: "2026-08-14",
      product_passport_id: "DEMO-PP-0028",
      quantity: 5,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0004",
      notes: null
    },
    {
      id: "DEMO-MOV-0123",
      business_id: "demo-palki-2026",
      date: "2026-08-14",
      product_passport_id: "DEMO-PP-0069",
      quantity: 1,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0007",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0006",
      notes: null
    },
    {
      id: "DEMO-MOV-0102",
      business_id: "demo-palki-2026",
      date: "2026-08-14",
      product_passport_id: "DEMO-PP-0011",
      quantity: 1,
      source: "EXT:DEMO-WRK-0003",
      destination: "LOC-MAIN",
      event_type: "job_receive",
      transaction_id: "DEMO-REC-0002",
      notes: null
    },
    {
      id: "DEMO-MOV-0125",
      business_id: "demo-palki-2026",
      date: "2026-08-14",
      product_passport_id: "DEMO-PP-0069",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0070",
      notes: null
    },
    {
      id: "DEMO-MOV-0126",
      business_id: "demo-palki-2026",
      date: "2026-08-14",
      product_passport_id: "DEMO-PP-0023",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0070",
      notes: null
    },
    {
      id: "DEMO-MOV-0127",
      business_id: "demo-palki-2026",
      date: "2026-08-14",
      product_passport_id: "DEMO-PP-0013",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0070",
      notes: null
    },
    {
      id: "DEMO-MOV-0128",
      business_id: "demo-palki-2026",
      date: "2026-08-14",
      product_passport_id: "DEMO-PP-0089",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0092",
      notes: null
    },
    {
      id: "DEMO-MOV-0129",
      business_id: "demo-palki-2026",
      date: "2026-08-14",
      product_passport_id: "DEMO-PP-0081",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0092",
      notes: null
    },
    {
      id: "DEMO-MOV-0130",
      business_id: "demo-palki-2026",
      date: "2026-08-15",
      product_passport_id: "DEMO-PP-0073",
      quantity: 16,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0033",
      notes: null
    },
    {
      id: "DEMO-MOV-0110",
      business_id: "demo-palki-2026",
      date: "2026-08-15",
      product_passport_id: "DEMO-PP-0051",
      quantity: 3,
      source: "EXT:DEMO-WRK-0006",
      destination: "LOC-MAIN",
      event_type: "job_receive",
      transaction_id: "DEMO-REC-0004",
      notes: null
    },
    {
      id: "DEMO-MOV-0112",
      business_id: "demo-palki-2026",
      date: "2026-08-15",
      product_passport_id: "DEMO-PP-0072",
      quantity: 3,
      source: "EXT:DEMO-WRK-0007",
      destination: "LOC-MAIN",
      event_type: "job_receive",
      transaction_id: "DEMO-REC-0005",
      notes: null
    },
    {
      id: "DEMO-MOV-0131",
      business_id: "demo-palki-2026",
      date: "2026-08-15",
      product_passport_id: "DEMO-PP-0091",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0015",
      notes: null
    },
    {
      id: "DEMO-MOV-0132",
      business_id: "demo-palki-2026",
      date: "2026-08-16",
      product_passport_id: "DEMO-PP-0029",
      quantity: 2,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0002",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0001",
      notes: null
    },
    {
      id: "DEMO-MOV-0100",
      business_id: "demo-palki-2026",
      date: "2026-08-16",
      product_passport_id: "DEMO-PP-0008",
      quantity: 1,
      source: "EXT:DEMO-WRK-0002",
      destination: "LOC-MAIN",
      event_type: "job_receive",
      transaction_id: "DEMO-REC-0001",
      notes: null
    },
    {
      id: "DEMO-MOV-0124",
      business_id: "demo-palki-2026",
      date: "2026-08-16",
      product_passport_id: "DEMO-PP-0069",
      quantity: 1,
      source: "EXT:DEMO-WRK-0007",
      destination: "LOC-MAIN",
      event_type: "job_receive",
      transaction_id: "DEMO-REC-0006",
      notes: null
    },
    {
      id: "DEMO-MOV-0134",
      business_id: "demo-palki-2026",
      date: "2026-08-16",
      product_passport_id: "DEMO-PP-0038",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0002",
      notes: null
    },
    {
      id: "DEMO-MOV-0135",
      business_id: "demo-palki-2026",
      date: "2026-08-16",
      product_passport_id: "DEMO-PP-0065",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0002",
      notes: null
    },
    {
      id: "DEMO-MOV-0136",
      business_id: "demo-palki-2026",
      date: "2026-08-16",
      product_passport_id: "DEMO-PP-0069",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0002",
      notes: null
    },
    {
      id: "DEMO-MOV-0137",
      business_id: "demo-palki-2026",
      date: "2026-08-17",
      product_passport_id: "DEMO-PP-0034",
      quantity: 1,
      source: "LOC-DISPLAY",
      destination: "EXT:DEMO-WRK-0003",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0010",
      notes: null
    },
    {
      id: "DEMO-MOV-0139",
      business_id: "demo-palki-2026",
      date: "2026-08-17",
      product_passport_id: "DEMO-PP-0013",
      quantity: 3,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0022",
      notes: null
    },
    {
      id: "DEMO-MOV-0140",
      business_id: "demo-palki-2026",
      date: "2026-08-17",
      product_passport_id: "DEMO-PP-0032",
      quantity: 3,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0022",
      notes: null
    },
    {
      id: "DEMO-MOV-0141",
      business_id: "demo-palki-2026",
      date: "2026-08-17",
      product_passport_id: "DEMO-PP-0005",
      quantity: 3,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0022",
      notes: null
    },
    {
      id: "DEMO-MOV-0142",
      business_id: "demo-palki-2026",
      date: "2026-08-17",
      product_passport_id: "DEMO-PP-0058",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0038",
      notes: null
    },
    {
      id: "DEMO-MOV-0143",
      business_id: "demo-palki-2026",
      date: "2026-08-17",
      product_passport_id: "DEMO-PP-0051",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0038",
      notes: null
    },
    {
      id: "DEMO-MOV-0144",
      business_id: "demo-palki-2026",
      date: "2026-08-17",
      product_passport_id: "DEMO-PP-0031",
      quantity: 1,
      source: "LOC-DISPLAY",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0039",
      notes: null
    },
    {
      id: "DEMO-MOV-0145",
      business_id: "demo-palki-2026",
      date: "2026-08-17",
      product_passport_id: "DEMO-PP-0069",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0039",
      notes: null
    },
    {
      id: "DEMO-MOV-0146",
      business_id: "demo-palki-2026",
      date: "2026-08-17",
      product_passport_id: "DEMO-PP-0006",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0039",
      notes: null
    },
    {
      id: "DEMO-MOV-0147",
      business_id: "demo-palki-2026",
      date: "2026-08-17",
      product_passport_id: "DEMO-PP-0064",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0042",
      notes: null
    },
    {
      id: "DEMO-MOV-0148",
      business_id: "demo-palki-2026",
      date: "2026-08-17",
      product_passport_id: "DEMO-PP-0086",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0042",
      notes: null
    },
    {
      id: "DEMO-MOV-0149",
      business_id: "demo-palki-2026",
      date: "2026-08-17",
      product_passport_id: "DEMO-PP-0005",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0072",
      notes: null
    },
    {
      id: "DEMO-MOV-0150",
      business_id: "demo-palki-2026",
      date: "2026-08-17",
      product_passport_id: "DEMO-PP-0043",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0072",
      notes: null
    },
    {
      id: "DEMO-MOV-0151",
      business_id: "demo-palki-2026",
      date: "2026-08-18",
      product_passport_id: "DEMO-PP-0024",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0003",
      notes: null
    },
    {
      id: "DEMO-MOV-0152",
      business_id: "demo-palki-2026",
      date: "2026-08-18",
      product_passport_id: "DEMO-PP-0034",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0057",
      notes: null
    },
    {
      id: "DEMO-MOV-0153",
      business_id: "demo-palki-2026",
      date: "2026-08-18",
      product_passport_id: "DEMO-PP-0039",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0057",
      notes: null
    },
    {
      id: "DEMO-MOV-0154",
      business_id: "demo-palki-2026",
      date: "2026-08-18",
      product_passport_id: "DEMO-PP-0017",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0059",
      notes: null
    },
    {
      id: "DEMO-MOV-0155",
      business_id: "demo-palki-2026",
      date: "2026-08-19",
      product_passport_id: "DEMO-PP-0085",
      quantity: 15,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0009",
      notes: null
    },
    {
      id: "DEMO-MOV-0156",
      business_id: "demo-palki-2026",
      date: "2026-08-19",
      product_passport_id: "DEMO-PP-0079",
      quantity: 1,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0001",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0024",
      notes: null
    },
    {
      id: "DEMO-MOV-0138",
      business_id: "demo-palki-2026",
      date: "2026-08-19",
      product_passport_id: "DEMO-PP-0034",
      quantity: 1,
      source: "EXT:DEMO-WRK-0003",
      destination: "LOC-MAIN",
      event_type: "job_receive",
      transaction_id: "DEMO-REC-0008",
      notes: null
    },
    {
      id: "DEMO-MOV-0157",
      business_id: "demo-palki-2026",
      date: "2026-08-19",
      product_passport_id: "DEMO-PP-0036",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0012",
      notes: null
    },
    {
      id: "DEMO-MOV-0158",
      business_id: "demo-palki-2026",
      date: "2026-08-19",
      product_passport_id: "DEMO-PP-0039",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0012",
      notes: null
    },
    {
      id: "DEMO-MOV-0159",
      business_id: "demo-palki-2026",
      date: "2026-08-19",
      product_passport_id: "DEMO-PP-0068",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0054",
      notes: null
    },
    {
      id: "DEMO-MOV-0160",
      business_id: "demo-palki-2026",
      date: "2026-08-19",
      product_passport_id: "DEMO-PP-0065",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0054",
      notes: null
    },
    {
      id: "DEMO-MOV-0161",
      business_id: "demo-palki-2026",
      date: "2026-08-19",
      product_passport_id: "DEMO-PP-0091",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0054",
      notes: null
    },
    {
      id: "DEMO-MOV-0162",
      business_id: "demo-palki-2026",
      date: "2026-08-19",
      product_passport_id: "DEMO-PP-0032",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0086",
      notes: null
    },
    {
      id: "DEMO-MOV-0163",
      business_id: "demo-palki-2026",
      date: "2026-08-19",
      product_passport_id: "DEMO-PP-0028",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0086",
      notes: null
    },
    {
      id: "DEMO-MOV-0164",
      business_id: "demo-palki-2026",
      date: "2026-08-20",
      product_passport_id: "DEMO-PP-0064",
      quantity: 2,
      source: "LOC-MAIN",
      destination: "LOC-DISPLAY",
      event_type: "godown_transfer",
      transaction_id: "DEMO-TRF-0017",
      notes: null
    },
    {
      id: "DEMO-MOV-0165",
      business_id: "demo-palki-2026",
      date: "2026-08-20",
      product_passport_id: "DEMO-PP-0088",
      quantity: 1,
      source: "LOC-DISPLAY",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0051",
      notes: null
    },
    {
      id: "DEMO-MOV-0166",
      business_id: "demo-palki-2026",
      date: "2026-08-20",
      product_passport_id: "DEMO-PP-0038",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0051",
      notes: null
    },
    {
      id: "DEMO-MOV-0167",
      business_id: "demo-palki-2026",
      date: "2026-08-20",
      product_passport_id: "DEMO-PP-0044",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0056",
      notes: null
    },
    {
      id: "DEMO-MOV-0168",
      business_id: "demo-palki-2026",
      date: "2026-08-20",
      product_passport_id: "DEMO-PP-0077",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0056",
      notes: null
    },
    {
      id: "DEMO-MOV-0169",
      business_id: "demo-palki-2026",
      date: "2026-08-20",
      product_passport_id: "DEMO-PP-0068",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0083",
      notes: null
    },
    {
      id: "DEMO-MOV-0170",
      business_id: "demo-palki-2026",
      date: "2026-08-20",
      product_passport_id: "DEMO-PP-0034",
      quantity: 1,
      source: "LOC-DISPLAY",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0083",
      notes: null
    },
    {
      id: "DEMO-MOV-0171",
      business_id: "demo-palki-2026",
      date: "2026-08-20",
      product_passport_id: "DEMO-PP-0087",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0083",
      notes: null
    },
    {
      id: "DEMO-MOV-0172",
      business_id: "demo-palki-2026",
      date: "2026-08-21",
      product_passport_id: "DEMO-PP-0083",
      quantity: 5,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0019",
      notes: null
    },
    {
      id: "DEMO-MOV-0173",
      business_id: "demo-palki-2026",
      date: "2026-08-21",
      product_passport_id: "DEMO-PP-0065",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0021",
      notes: null
    },
    {
      id: "DEMO-MOV-0174",
      business_id: "demo-palki-2026",
      date: "2026-08-21",
      product_passport_id: "DEMO-PP-0034",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0063",
      notes: null
    },
    {
      id: "DEMO-MOV-0175",
      business_id: "demo-palki-2026",
      date: "2026-08-21",
      product_passport_id: "DEMO-PP-0045",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0063",
      notes: null
    },
    {
      id: "DEMO-MOV-0176",
      business_id: "demo-palki-2026",
      date: "2026-08-22",
      product_passport_id: "DEMO-PP-0013",
      quantity: 3,
      source: "LOC-MAIN",
      destination: "LOC-STORE",
      event_type: "godown_transfer",
      transaction_id: "DEMO-TRF-0018",
      notes: null
    },
    {
      id: "DEMO-MOV-0133",
      business_id: "demo-palki-2026",
      date: "2026-08-22",
      product_passport_id: "DEMO-PP-0029",
      quantity: 2,
      source: "EXT:DEMO-WRK-0002",
      destination: "LOC-MAIN",
      event_type: "job_receive",
      transaction_id: "DEMO-REC-0007",
      notes: null
    },
    {
      id: "DEMO-MOV-0177",
      business_id: "demo-palki-2026",
      date: "2026-08-22",
      product_passport_id: "DEMO-PP-0082",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0041",
      notes: null
    },
    {
      id: "DEMO-MOV-0178",
      business_id: "demo-palki-2026",
      date: "2026-08-22",
      product_passport_id: "DEMO-PP-0014",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0041",
      notes: null
    },
    {
      id: "DEMO-MOV-0179",
      business_id: "demo-palki-2026",
      date: "2026-08-22",
      product_passport_id: "DEMO-PP-0049",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0077",
      notes: null
    },
    {
      id: "DEMO-MOV-0180",
      business_id: "demo-palki-2026",
      date: "2026-08-23",
      product_passport_id: "DEMO-PP-0037",
      quantity: 13,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0010",
      notes: null
    },
    {
      id: "DEMO-MOV-0181",
      business_id: "demo-palki-2026",
      date: "2026-08-24",
      product_passport_id: "DEMO-PP-0026",
      quantity: 9,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0020",
      notes: null
    },
    {
      id: "DEMO-MOV-0182",
      business_id: "demo-palki-2026",
      date: "2026-08-24",
      product_passport_id: "DEMO-PP-0041",
      quantity: 10,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0035",
      notes: null
    },
    {
      id: "DEMO-MOV-0183",
      business_id: "demo-palki-2026",
      date: "2026-08-24",
      product_passport_id: "DEMO-PP-0083",
      quantity: 1,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0006",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0013",
      notes: null
    },
    {
      id: "DEMO-MOV-0184",
      business_id: "demo-palki-2026",
      date: "2026-08-24",
      product_passport_id: "DEMO-PP-0021",
      quantity: 3,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0068",
      notes: null
    },
    {
      id: "DEMO-MOV-0185",
      business_id: "demo-palki-2026",
      date: "2026-08-24",
      product_passport_id: "DEMO-PP-0043",
      quantity: 3,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0068",
      notes: null
    },
    {
      id: "DEMO-MOV-0186",
      business_id: "demo-palki-2026",
      date: "2026-08-24",
      product_passport_id: "DEMO-PP-0018",
      quantity: 3,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0068",
      notes: null
    },
    {
      id: "DEMO-MOV-0187",
      business_id: "demo-palki-2026",
      date: "2026-08-25",
      product_passport_id: "DEMO-PP-0080",
      quantity: 11,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0035",
      notes: null
    },
    {
      id: "DEMO-MOV-0188",
      business_id: "demo-palki-2026",
      date: "2026-08-25",
      product_passport_id: "DEMO-PP-0078",
      quantity: 3,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0003",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0002",
      notes: null
    },
    {
      id: "DEMO-MOV-0190",
      business_id: "demo-palki-2026",
      date: "2026-08-25",
      product_passport_id: "DEMO-PP-0008",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0030",
      notes: null
    },
    {
      id: "DEMO-MOV-0191",
      business_id: "demo-palki-2026",
      date: "2026-08-25",
      product_passport_id: "DEMO-PP-0011",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0030",
      notes: null
    },
    {
      id: "DEMO-MOV-0192",
      business_id: "demo-palki-2026",
      date: "2026-08-25",
      product_passport_id: "DEMO-PP-0022",
      quantity: 1,
      source: "LOC-STORE",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0081",
      notes: null
    },
    {
      id: "DEMO-MOV-0193",
      business_id: "demo-palki-2026",
      date: "2026-08-25",
      product_passport_id: "DEMO-PP-0025",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0088",
      notes: null
    },
    {
      id: "DEMO-MOV-0194",
      business_id: "demo-palki-2026",
      date: "2026-08-25",
      product_passport_id: "DEMO-PP-0013",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0088",
      notes: null
    },
    {
      id: "DEMO-MOV-0195",
      business_id: "demo-palki-2026",
      date: "2026-08-26",
      product_passport_id: "DEMO-PP-0020",
      quantity: 17,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0010",
      notes: null
    },
    {
      id: "DEMO-MOV-0196",
      business_id: "demo-palki-2026",
      date: "2026-08-26",
      product_passport_id: "DEMO-PP-0028",
      quantity: 1,
      source: "LOC-MAIN",
      destination: "LOC-STORE",
      event_type: "godown_transfer",
      transaction_id: "DEMO-TRF-0019",
      notes: null
    },
    {
      id: "DEMO-MOV-0197",
      business_id: "demo-palki-2026",
      date: "2026-08-26",
      product_passport_id: "DEMO-PP-0073",
      quantity: 4,
      source: "LOC-MAIN",
      destination: "LOC-STORE",
      event_type: "godown_transfer",
      transaction_id: "DEMO-TRF-0020",
      notes: null
    },
    {
      id: "DEMO-MOV-0198",
      business_id: "demo-palki-2026",
      date: "2026-08-26",
      product_passport_id: "DEMO-PP-0085",
      quantity: 3,
      source: "LOC-MAIN",
      destination: "LOC-STORE",
      event_type: "godown_transfer",
      transaction_id: "DEMO-TRF-0021",
      notes: null
    },
    {
      id: "DEMO-MOV-0199",
      business_id: "demo-palki-2026",
      date: "2026-08-26",
      product_passport_id: "DEMO-PP-0006",
      quantity: 1,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0008",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0007",
      notes: null
    },
    {
      id: "DEMO-MOV-0201",
      business_id: "demo-palki-2026",
      date: "2026-08-26",
      product_passport_id: "DEMO-PP-0088",
      quantity: 1,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0001",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0008",
      notes: null
    },
    {
      id: "DEMO-MOV-0202",
      business_id: "demo-palki-2026",
      date: "2026-08-26",
      product_passport_id: "DEMO-PP-0037",
      quantity: 1,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0005",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0020",
      notes: null
    },
    {
      id: "DEMO-MOV-0204",
      business_id: "demo-palki-2026",
      date: "2026-08-26",
      product_passport_id: "DEMO-PP-0068",
      quantity: 1,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0003",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0034",
      notes: null
    },
    {
      id: "DEMO-MOV-0206",
      business_id: "demo-palki-2026",
      date: "2026-08-27",
      product_passport_id: "DEMO-PP-0061",
      quantity: 3,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0002",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0025",
      notes: null
    },
    {
      id: "DEMO-MOV-0208",
      business_id: "demo-palki-2026",
      date: "2026-08-27",
      product_passport_id: "DEMO-PP-0036",
      quantity: 1,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0004",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0035",
      notes: null
    },
    {
      id: "DEMO-MOV-0209",
      business_id: "demo-palki-2026",
      date: "2026-08-28",
      product_passport_id: "DEMO-PP-0019",
      quantity: 5,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0010",
      notes: null
    },
    {
      id: "DEMO-MOV-0210",
      business_id: "demo-palki-2026",
      date: "2026-08-28",
      product_passport_id: "DEMO-PP-0042",
      quantity: 10,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0020",
      notes: null
    },
    {
      id: "DEMO-MOV-0211",
      business_id: "demo-palki-2026",
      date: "2026-08-28",
      product_passport_id: "DEMO-PP-0047",
      quantity: 2,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0005",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0028",
      notes: null
    },
    {
      id: "DEMO-MOV-0213",
      business_id: "demo-palki-2026",
      date: "2026-08-28",
      product_passport_id: "DEMO-PP-0003",
      quantity: 1,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0001",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0032",
      notes: null
    },
    {
      id: "DEMO-MOV-0214",
      business_id: "demo-palki-2026",
      date: "2026-08-28",
      product_passport_id: "DEMO-PP-0080",
      quantity: 3,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0006",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0037",
      notes: null
    },
    {
      id: "DEMO-MOV-0216",
      business_id: "demo-palki-2026",
      date: "2026-08-28",
      product_passport_id: "DEMO-PP-0040",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0093",
      notes: null
    },
    {
      id: "DEMO-MOV-0217",
      business_id: "demo-palki-2026",
      date: "2026-08-28",
      product_passport_id: "DEMO-PP-0073",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0093",
      notes: null
    },
    {
      id: "DEMO-MOV-0218",
      business_id: "demo-palki-2026",
      date: "2026-08-28",
      product_passport_id: "DEMO-PP-0038",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0093",
      notes: null
    },
    {
      id: "DEMO-MOV-0370",
      business_id: "demo-palki-2026",
      date: "2026-08-28",
      product_passport_id: "DEMO-PP-0065",
      quantity: 1,
      source: null,
      destination: "LOC-STORE",
      event_type: "sales_return",
      transaction_id: "DEMO-SRET-0007",
      notes: "saleable"
    },
    {
      id: "DEMO-MOV-0219",
      business_id: "demo-palki-2026",
      date: "2026-08-29",
      product_passport_id: "DEMO-PP-0013",
      quantity: 1,
      source: "LOC-STORE",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0089",
      notes: null
    },
    {
      id: "DEMO-MOV-0220",
      business_id: "demo-palki-2026",
      date: "2026-08-30",
      product_passport_id: "DEMO-PP-0004",
      quantity: 17,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0011",
      notes: null
    },
    {
      id: "DEMO-MOV-0203",
      business_id: "demo-palki-2026",
      date: "2026-08-30",
      product_passport_id: "DEMO-PP-0037",
      quantity: 1,
      source: "EXT:DEMO-WRK-0005",
      destination: "LOC-MAIN",
      event_type: "job_receive",
      transaction_id: "DEMO-REC-0011",
      notes: null
    },
    {
      id: "DEMO-MOV-0205",
      business_id: "demo-palki-2026",
      date: "2026-08-30",
      product_passport_id: "DEMO-PP-0068",
      quantity: 1,
      source: "EXT:DEMO-WRK-0003",
      destination: "LOC-MAIN",
      event_type: "job_receive",
      transaction_id: "DEMO-REC-0012",
      notes: null
    },
    {
      id: "DEMO-MOV-0221",
      business_id: "demo-palki-2026",
      date: "2026-08-30",
      product_passport_id: "DEMO-PP-0034",
      quantity: 1,
      source: "LOC-DISPLAY",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0005",
      notes: null
    },
    {
      id: "DEMO-MOV-0222",
      business_id: "demo-palki-2026",
      date: "2026-08-30",
      product_passport_id: "DEMO-PP-0042",
      quantity: 3,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0005",
      notes: null
    },
    {
      id: "DEMO-MOV-0223",
      business_id: "demo-palki-2026",
      date: "2026-08-31",
      product_passport_id: "DEMO-PP-0001",
      quantity: 9,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0005",
      notes: null
    },
    {
      id: "DEMO-MOV-0224",
      business_id: "demo-palki-2026",
      date: "2026-08-31",
      product_passport_id: "DEMO-PP-0030",
      quantity: 3,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0008",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0015",
      notes: null
    },
    {
      id: "DEMO-MOV-0225",
      business_id: "demo-palki-2026",
      date: "2026-08-31",
      product_passport_id: "DEMO-PP-0025",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0009",
      notes: null
    },
    {
      id: "DEMO-MOV-0226",
      business_id: "demo-palki-2026",
      date: "2026-08-31",
      product_passport_id: "DEMO-PP-0045",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0009",
      notes: null
    },
    {
      id: "DEMO-MOV-0227",
      business_id: "demo-palki-2026",
      date: "2026-08-31",
      product_passport_id: "DEMO-PP-0051",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0009",
      notes: null
    },
    {
      id: "DEMO-MOV-0228",
      business_id: "demo-palki-2026",
      date: "2026-08-31",
      product_passport_id: "DEMO-PP-0045",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0050",
      notes: null
    },
    {
      id: "DEMO-MOV-0229",
      business_id: "demo-palki-2026",
      date: "2026-09-01",
      product_passport_id: "DEMO-PP-0033",
      quantity: 17,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0017",
      notes: null
    },
    {
      id: "DEMO-MOV-0230",
      business_id: "demo-palki-2026",
      date: "2026-09-01",
      product_passport_id: "DEMO-PP-0094",
      quantity: 9,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0021",
      notes: null
    },
    {
      id: "DEMO-MOV-0231",
      business_id: "demo-palki-2026",
      date: "2026-09-01",
      product_passport_id: "DEMO-PP-0016",
      quantity: 17,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0031",
      notes: null
    },
    {
      id: "DEMO-MOV-0232",
      business_id: "demo-palki-2026",
      date: "2026-09-01",
      product_passport_id: "DEMO-PP-0022",
      quantity: 2,
      source: "LOC-STORE",
      destination: "EXT:DEMO-WRK-0007",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0014",
      notes: null
    },
    {
      id: "DEMO-MOV-0200",
      business_id: "demo-palki-2026",
      date: "2026-09-01",
      product_passport_id: "DEMO-PP-0006",
      quantity: 1,
      source: "EXT:DEMO-WRK-0008",
      destination: "LOC-MAIN",
      event_type: "job_receive",
      transaction_id: "DEMO-REC-0010",
      notes: null
    },
    {
      id: "DEMO-MOV-0215",
      business_id: "demo-palki-2026",
      date: "2026-09-01",
      product_passport_id: "DEMO-PP-0080",
      quantity: 3,
      source: "EXT:DEMO-WRK-0006",
      destination: "LOC-MAIN",
      event_type: "job_receive",
      transaction_id: "DEMO-REC-0015",
      notes: null
    },
    {
      id: "DEMO-MOV-0233",
      business_id: "demo-palki-2026",
      date: "2026-09-01",
      product_passport_id: "DEMO-PP-0004",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0004",
      notes: null
    },
    {
      id: "DEMO-MOV-0234",
      business_id: "demo-palki-2026",
      date: "2026-09-01",
      product_passport_id: "DEMO-PP-0029",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0004",
      notes: null
    },
    {
      id: "DEMO-MOV-0235",
      business_id: "demo-palki-2026",
      date: "2026-09-01",
      product_passport_id: "DEMO-PP-0044",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0004",
      notes: null
    },
    {
      id: "DEMO-MOV-0236",
      business_id: "demo-palki-2026",
      date: "2026-09-01",
      product_passport_id: "DEMO-PP-0077",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0087",
      notes: null
    },
    {
      id: "DEMO-MOV-0237",
      business_id: "demo-palki-2026",
      date: "2026-09-02",
      product_passport_id: "DEMO-PP-0046",
      quantity: 10,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0036",
      notes: null
    },
    {
      id: "DEMO-MOV-0238",
      business_id: "demo-palki-2026",
      date: "2026-09-02",
      product_passport_id: "DEMO-PP-0060",
      quantity: 1,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0004",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0019",
      notes: null
    },
    {
      id: "DEMO-MOV-0365",
      business_id: "demo-palki-2026",
      date: "2026-09-02",
      product_passport_id: "DEMO-PP-0044",
      quantity: 1,
      source: null,
      destination: "LOC-STORE",
      event_type: "sales_return",
      transaction_id: "DEMO-SRET-0002",
      notes: "saleable"
    },
    {
      id: "DEMO-MOV-0239",
      business_id: "demo-palki-2026",
      date: "2026-09-03",
      product_passport_id: "DEMO-PP-0067",
      quantity: 1,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0007",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0022",
      notes: null
    },
    {
      id: "DEMO-MOV-0240",
      business_id: "demo-palki-2026",
      date: "2026-09-03",
      product_passport_id: "DEMO-PP-0026",
      quantity: 1,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0006",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0029",
      notes: null
    },
    {
      id: "DEMO-MOV-0241",
      business_id: "demo-palki-2026",
      date: "2026-09-03",
      product_passport_id: "DEMO-PP-0058",
      quantity: 1,
      source: "LOC-STORE",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0010",
      notes: null
    },
    {
      id: "DEMO-MOV-0242",
      business_id: "demo-palki-2026",
      date: "2026-09-03",
      product_passport_id: "DEMO-PP-0078",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0010",
      notes: null
    },
    {
      id: "DEMO-MOV-0243",
      business_id: "demo-palki-2026",
      date: "2026-09-03",
      product_passport_id: "DEMO-PP-0088",
      quantity: 1,
      source: "LOC-DISPLAY",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0010",
      notes: null
    },
    {
      id: "DEMO-MOV-0244",
      business_id: "demo-palki-2026",
      date: "2026-09-03",
      product_passport_id: "DEMO-PP-0030",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0013",
      notes: null
    },
    {
      id: "DEMO-MOV-0245",
      business_id: "demo-palki-2026",
      date: "2026-09-03",
      product_passport_id: "DEMO-PP-0029",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0013",
      notes: null
    },
    {
      id: "DEMO-MOV-0246",
      business_id: "demo-palki-2026",
      date: "2026-09-03",
      product_passport_id: "DEMO-PP-0015",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0064",
      notes: null
    },
    {
      id: "DEMO-MOV-0364",
      business_id: "demo-palki-2026",
      date: "2026-09-03",
      product_passport_id: "DEMO-PP-0008",
      quantity: 1,
      source: null,
      destination: "LOC-RETURNS",
      event_type: "sales_return",
      transaction_id: "DEMO-SRET-0001",
      notes: "damaged"
    },
    {
      id: "DEMO-MOV-0247",
      business_id: "demo-palki-2026",
      date: "2026-09-04",
      product_passport_id: "DEMO-PP-0063",
      quantity: 16,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0005",
      notes: null
    },
    {
      id: "DEMO-MOV-0248",
      business_id: "demo-palki-2026",
      date: "2026-09-04",
      product_passport_id: "DEMO-PP-0007",
      quantity: 4,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0013",
      notes: null
    },
    {
      id: "DEMO-MOV-0249",
      business_id: "demo-palki-2026",
      date: "2026-09-04",
      product_passport_id: "DEMO-PP-0023",
      quantity: 2,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0005",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0004",
      notes: null
    },
    {
      id: "DEMO-MOV-0250",
      business_id: "demo-palki-2026",
      date: "2026-09-04",
      product_passport_id: "DEMO-PP-0072",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0008",
      notes: null
    },
    {
      id: "DEMO-MOV-0251",
      business_id: "demo-palki-2026",
      date: "2026-09-04",
      product_passport_id: "DEMO-PP-0081",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0008",
      notes: null
    },
    {
      id: "DEMO-MOV-0252",
      business_id: "demo-palki-2026",
      date: "2026-09-04",
      product_passport_id: "DEMO-PP-0042",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0008",
      notes: null
    },
    {
      id: "DEMO-MOV-0253",
      business_id: "demo-palki-2026",
      date: "2026-09-05",
      product_passport_id: "DEMO-PP-0004",
      quantity: 1,
      source: "LOC-MAIN",
      destination: "LOC-STORE",
      event_type: "godown_transfer",
      transaction_id: "DEMO-TRF-0022",
      notes: null
    },
    {
      id: "DEMO-MOV-0254",
      business_id: "demo-palki-2026",
      date: "2026-09-05",
      product_passport_id: "DEMO-PP-0037",
      quantity: 2,
      source: "LOC-MAIN",
      destination: "LOC-STORE",
      event_type: "godown_transfer",
      transaction_id: "DEMO-TRF-0023",
      notes: null
    },
    {
      id: "DEMO-MOV-0255",
      business_id: "demo-palki-2026",
      date: "2026-09-05",
      product_passport_id: "DEMO-PP-0046",
      quantity: 4,
      source: "LOC-MAIN",
      destination: "LOC-DISPLAY",
      event_type: "godown_transfer",
      transaction_id: "DEMO-TRF-0024",
      notes: null
    },
    {
      id: "DEMO-MOV-0256",
      business_id: "demo-palki-2026",
      date: "2026-09-05",
      product_passport_id: "DEMO-PP-0094",
      quantity: 3,
      source: "LOC-MAIN",
      destination: "LOC-STORE",
      event_type: "godown_transfer",
      transaction_id: "DEMO-TRF-0025",
      notes: null
    },
    {
      id: "DEMO-MOV-0257",
      business_id: "demo-palki-2026",
      date: "2026-09-05",
      product_passport_id: "DEMO-PP-0050",
      quantity: 3,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0032",
      notes: null
    },
    {
      id: "DEMO-MOV-0258",
      business_id: "demo-palki-2026",
      date: "2026-09-05",
      product_passport_id: "DEMO-PP-0038",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0060",
      notes: null
    },
    {
      id: "DEMO-MOV-0259",
      business_id: "demo-palki-2026",
      date: "2026-09-05",
      product_passport_id: "DEMO-PP-0062",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0060",
      notes: null
    },
    {
      id: "DEMO-MOV-0260",
      business_id: "demo-palki-2026",
      date: "2026-09-05",
      product_passport_id: "DEMO-PP-0082",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0062",
      notes: null
    },
    {
      id: "DEMO-MOV-0261",
      business_id: "demo-palki-2026",
      date: "2026-09-05",
      product_passport_id: "DEMO-PP-0008",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0069",
      notes: null
    },
    {
      id: "DEMO-MOV-0262",
      business_id: "demo-palki-2026",
      date: "2026-09-05",
      product_passport_id: "DEMO-PP-0070",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "purchase_return",
      transaction_id: "DEMO-PRET-0002",
      notes: null
    },
    {
      id: "DEMO-MOV-0263",
      business_id: "demo-palki-2026",
      date: "2026-09-06",
      product_passport_id: "DEMO-PP-0084",
      quantity: 7,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0021",
      notes: null
    },
    {
      id: "DEMO-MOV-0264",
      business_id: "demo-palki-2026",
      date: "2026-09-06",
      product_passport_id: "DEMO-PP-0066",
      quantity: 12,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0031",
      notes: null
    },
    {
      id: "DEMO-MOV-0265",
      business_id: "demo-palki-2026",
      date: "2026-09-06",
      product_passport_id: "DEMO-PP-0076",
      quantity: 13,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0032",
      notes: null
    },
    {
      id: "DEMO-MOV-0266",
      business_id: "demo-palki-2026",
      date: "2026-09-06",
      product_passport_id: "DEMO-PP-0014",
      quantity: 2,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0006",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0005",
      notes: null
    },
    {
      id: "DEMO-MOV-0268",
      business_id: "demo-palki-2026",
      date: "2026-09-06",
      product_passport_id: "DEMO-PP-0026",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "purchase_return",
      transaction_id: "DEMO-PRET-0001",
      notes: null
    },
    {
      id: "DEMO-MOV-0269",
      business_id: "demo-palki-2026",
      date: "2026-09-06",
      product_passport_id: "DEMO-PP-0031",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "purchase_return",
      transaction_id: "DEMO-PRET-0007",
      notes: null
    },
    {
      id: "DEMO-MOV-0270",
      business_id: "demo-palki-2026",
      date: "2026-09-07",
      product_passport_id: "DEMO-PP-0071",
      quantity: 3,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0005",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0012",
      notes: null
    },
    {
      id: "DEMO-MOV-0272",
      business_id: "demo-palki-2026",
      date: "2026-09-07",
      product_passport_id: "DEMO-PP-0040",
      quantity: 3,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0008",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0031",
      notes: null
    },
    {
      id: "DEMO-MOV-0207",
      business_id: "demo-palki-2026",
      date: "2026-09-07",
      product_passport_id: "DEMO-PP-0061",
      quantity: 3,
      source: "EXT:DEMO-WRK-0002",
      destination: "LOC-MAIN",
      event_type: "job_receive",
      transaction_id: "DEMO-REC-0013",
      notes: null
    },
    {
      id: "DEMO-MOV-0274",
      business_id: "demo-palki-2026",
      date: "2026-09-07",
      product_passport_id: "DEMO-PP-0088",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0067",
      notes: null
    },
    {
      id: "DEMO-MOV-0275",
      business_id: "demo-palki-2026",
      date: "2026-09-07",
      product_passport_id: "DEMO-PP-0023",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0078",
      notes: null
    },
    {
      id: "DEMO-MOV-0276",
      business_id: "demo-palki-2026",
      date: "2026-09-07",
      product_passport_id: "DEMO-PP-0051",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "purchase_return",
      transaction_id: "DEMO-PRET-0004",
      notes: null
    },
    {
      id: "DEMO-MOV-0369",
      business_id: "demo-palki-2026",
      date: "2026-09-07",
      product_passport_id: "DEMO-PP-0029",
      quantity: 1,
      source: null,
      destination: "LOC-STORE",
      event_type: "sales_return",
      transaction_id: "DEMO-SRET-0006",
      notes: "saleable"
    },
    {
      id: "DEMO-MOV-0277",
      business_id: "demo-palki-2026",
      date: "2026-09-08",
      product_passport_id: "DEMO-PP-0007",
      quantity: 3,
      source: "LOC-MAIN",
      destination: "LOC-DISPLAY",
      event_type: "godown_transfer",
      transaction_id: "DEMO-TRF-0026",
      notes: null
    },
    {
      id: "DEMO-MOV-0278",
      business_id: "demo-palki-2026",
      date: "2026-09-08",
      product_passport_id: "DEMO-PP-0019",
      quantity: 4,
      source: "LOC-MAIN",
      destination: "LOC-STORE",
      event_type: "godown_transfer",
      transaction_id: "DEMO-TRF-0027",
      notes: null
    },
    {
      id: "DEMO-MOV-0279",
      business_id: "demo-palki-2026",
      date: "2026-09-08",
      product_passport_id: "DEMO-PP-0016",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "purchase_return",
      transaction_id: "DEMO-PRET-0006",
      notes: null
    },
    {
      id: "DEMO-MOV-0280",
      business_id: "demo-palki-2026",
      date: "2026-09-09",
      product_passport_id: "DEMO-PP-0002",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0024",
      notes: null
    },
    {
      id: "DEMO-MOV-0281",
      business_id: "demo-palki-2026",
      date: "2026-09-09",
      product_passport_id: "DEMO-PP-0066",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0024",
      notes: null
    },
    {
      id: "DEMO-MOV-0282",
      business_id: "demo-palki-2026",
      date: "2026-09-10",
      product_passport_id: "DEMO-PP-0035",
      quantity: 10,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0026",
      notes: null
    },
    {
      id: "DEMO-MOV-0283",
      business_id: "demo-palki-2026",
      date: "2026-09-10",
      product_passport_id: "DEMO-PP-0087",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0006",
      notes: null
    },
    {
      id: "DEMO-MOV-0284",
      business_id: "demo-palki-2026",
      date: "2026-09-10",
      product_passport_id: "DEMO-PP-0074",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0006",
      notes: null
    },
    {
      id: "DEMO-MOV-0285",
      business_id: "demo-palki-2026",
      date: "2026-09-10",
      product_passport_id: "DEMO-PP-0023",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0006",
      notes: null
    },
    {
      id: "DEMO-MOV-0286",
      business_id: "demo-palki-2026",
      date: "2026-09-10",
      product_passport_id: "DEMO-PP-0016",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0020",
      notes: null
    },
    {
      id: "DEMO-MOV-0287",
      business_id: "demo-palki-2026",
      date: "2026-09-10",
      product_passport_id: "DEMO-PP-0013",
      quantity: 1,
      source: "LOC-STORE",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0020",
      notes: null
    },
    {
      id: "DEMO-MOV-0288",
      business_id: "demo-palki-2026",
      date: "2026-09-10",
      product_passport_id: "DEMO-PP-0052",
      quantity: 2,
      source: "LOC-STORE",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0034",
      notes: null
    },
    {
      id: "DEMO-MOV-0289",
      business_id: "demo-palki-2026",
      date: "2026-09-10",
      product_passport_id: "DEMO-PP-0023",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0034",
      notes: null
    },
    {
      id: "DEMO-MOV-0290",
      business_id: "demo-palki-2026",
      date: "2026-09-10",
      product_passport_id: "DEMO-PP-0029",
      quantity: 3,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0053",
      notes: null
    },
    {
      id: "DEMO-MOV-0291",
      business_id: "demo-palki-2026",
      date: "2026-09-10",
      product_passport_id: "DEMO-PP-0027",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0065",
      notes: null
    },
    {
      id: "DEMO-MOV-0292",
      business_id: "demo-palki-2026",
      date: "2026-09-10",
      product_passport_id: "DEMO-PP-0072",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0074",
      notes: null
    },
    {
      id: "DEMO-MOV-0293",
      business_id: "demo-palki-2026",
      date: "2026-09-10",
      product_passport_id: "DEMO-PP-0076",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0074",
      notes: null
    },
    {
      id: "DEMO-MOV-0294",
      business_id: "demo-palki-2026",
      date: "2026-09-10",
      product_passport_id: "DEMO-PP-0063",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0074",
      notes: null
    },
    {
      id: "DEMO-MOV-0295",
      business_id: "demo-palki-2026",
      date: "2026-09-11",
      product_passport_id: "DEMO-PP-0012",
      quantity: 8,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0022",
      notes: null
    },
    {
      id: "DEMO-MOV-0296",
      business_id: "demo-palki-2026",
      date: "2026-09-11",
      product_passport_id: "DEMO-PP-0076",
      quantity: 3,
      source: "LOC-MAIN",
      destination: "LOC-STORE",
      event_type: "godown_transfer",
      transaction_id: "DEMO-TRF-0028",
      notes: null
    },
    {
      id: "DEMO-MOV-0297",
      business_id: "demo-palki-2026",
      date: "2026-09-11",
      product_passport_id: "DEMO-PP-0020",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0025",
      notes: null
    },
    {
      id: "DEMO-MOV-0298",
      business_id: "demo-palki-2026",
      date: "2026-09-11",
      product_passport_id: "DEMO-PP-0027",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0076",
      notes: null
    },
    {
      id: "DEMO-MOV-0299",
      business_id: "demo-palki-2026",
      date: "2026-09-12",
      product_passport_id: "DEMO-PP-0010",
      quantity: 17,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0027",
      notes: null
    },
    {
      id: "DEMO-MOV-0300",
      business_id: "demo-palki-2026",
      date: "2026-09-12",
      product_passport_id: "DEMO-PP-0001",
      quantity: 3,
      source: "LOC-MAIN",
      destination: "LOC-DISPLAY",
      event_type: "godown_transfer",
      transaction_id: "DEMO-TRF-0029",
      notes: null
    },
    {
      id: "DEMO-MOV-0271",
      business_id: "demo-palki-2026",
      date: "2026-09-12",
      product_passport_id: "DEMO-PP-0071",
      quantity: 2,
      source: "EXT:DEMO-WRK-0005",
      destination: "LOC-MAIN",
      event_type: "job_receive",
      transaction_id: "DEMO-REC-0017",
      notes: null
    },
    {
      id: "DEMO-MOV-0301",
      business_id: "demo-palki-2026",
      date: "2026-09-12",
      product_passport_id: "DEMO-PP-0023",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0014",
      notes: null
    },
    {
      id: "DEMO-MOV-0302",
      business_id: "demo-palki-2026",
      date: "2026-09-12",
      product_passport_id: "DEMO-PP-0077",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0014",
      notes: null
    },
    {
      id: "DEMO-MOV-0303",
      business_id: "demo-palki-2026",
      date: "2026-09-12",
      product_passport_id: "DEMO-PP-0033",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0048",
      notes: null
    },
    {
      id: "DEMO-MOV-0304",
      business_id: "demo-palki-2026",
      date: "2026-09-12",
      product_passport_id: "DEMO-PP-0050",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0079",
      notes: null
    },
    {
      id: "DEMO-MOV-0305",
      business_id: "demo-palki-2026",
      date: "2026-09-12",
      product_passport_id: "DEMO-PP-0070",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0079",
      notes: null
    },
    {
      id: "DEMO-MOV-0306",
      business_id: "demo-palki-2026",
      date: "2026-09-12",
      product_passport_id: "DEMO-PP-0042",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "purchase_return",
      transaction_id: "DEMO-PRET-0005",
      notes: null
    },
    {
      id: "DEMO-MOV-0307",
      business_id: "demo-palki-2026",
      date: "2026-09-13",
      product_passport_id: "DEMO-PP-0043",
      quantity: 1,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0004",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0003",
      notes: null
    },
    {
      id: "DEMO-MOV-0308",
      business_id: "demo-palki-2026",
      date: "2026-09-13",
      product_passport_id: "DEMO-PP-0074",
      quantity: 3,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0001",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0016",
      notes: null
    },
    {
      id: "DEMO-MOV-0309",
      business_id: "demo-palki-2026",
      date: "2026-09-13",
      product_passport_id: "DEMO-PP-0045",
      quantity: 3,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0002",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0033",
      notes: null
    },
    {
      id: "DEMO-MOV-0189",
      business_id: "demo-palki-2026",
      date: "2026-09-13",
      product_passport_id: "DEMO-PP-0078",
      quantity: 2,
      source: "EXT:DEMO-WRK-0003",
      destination: "LOC-MAIN",
      event_type: "job_receive",
      transaction_id: "DEMO-REC-0009",
      notes: null
    },
    {
      id: "DEMO-MOV-0267",
      business_id: "demo-palki-2026",
      date: "2026-09-13",
      product_passport_id: "DEMO-PP-0014",
      quantity: 1,
      source: "EXT:DEMO-WRK-0006",
      destination: "LOC-MAIN",
      event_type: "job_receive",
      transaction_id: "DEMO-REC-0016",
      notes: null
    },
    {
      id: "DEMO-MOV-0273",
      business_id: "demo-palki-2026",
      date: "2026-09-13",
      product_passport_id: "DEMO-PP-0040",
      quantity: 2,
      source: "EXT:DEMO-WRK-0008",
      destination: "LOC-MAIN",
      event_type: "job_receive",
      transaction_id: "DEMO-REC-0018",
      notes: null
    },
    {
      id: "DEMO-MOV-0310",
      business_id: "demo-palki-2026",
      date: "2026-09-14",
      product_passport_id: "DEMO-PP-0016",
      quantity: 2,
      source: "LOC-MAIN",
      destination: "LOC-DISPLAY",
      event_type: "godown_transfer",
      transaction_id: "DEMO-TRF-0030",
      notes: null
    },
    {
      id: "DEMO-MOV-0311",
      business_id: "demo-palki-2026",
      date: "2026-09-14",
      product_passport_id: "DEMO-PP-0070",
      quantity: 3,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0002",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0009",
      notes: null
    },
    {
      id: "DEMO-MOV-0312",
      business_id: "demo-palki-2026",
      date: "2026-09-14",
      product_passport_id: "DEMO-PP-0092",
      quantity: 3,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0004",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0027",
      notes: null
    },
    {
      id: "DEMO-MOV-0313",
      business_id: "demo-palki-2026",
      date: "2026-09-14",
      product_passport_id: "DEMO-PP-0079",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0044",
      notes: null
    },
    {
      id: "DEMO-MOV-0314",
      business_id: "demo-palki-2026",
      date: "2026-09-14",
      product_passport_id: "DEMO-PP-0013",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0044",
      notes: null
    },
    {
      id: "DEMO-MOV-0315",
      business_id: "demo-palki-2026",
      date: "2026-09-14",
      product_passport_id: "DEMO-PP-0028",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0058",
      notes: null
    },
    {
      id: "DEMO-MOV-0316",
      business_id: "demo-palki-2026",
      date: "2026-09-14",
      product_passport_id: "DEMO-PP-0015",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0058",
      notes: null
    },
    {
      id: "DEMO-MOV-0317",
      business_id: "demo-palki-2026",
      date: "2026-09-15",
      product_passport_id: "DEMO-PP-0010",
      quantity: 1,
      source: "LOC-MAIN",
      destination: "LOC-DISPLAY",
      event_type: "godown_transfer",
      transaction_id: "DEMO-TRF-0031",
      notes: null
    },
    {
      id: "DEMO-MOV-0318",
      business_id: "demo-palki-2026",
      date: "2026-09-15",
      product_passport_id: "DEMO-PP-0018",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0007",
      notes: null
    },
    {
      id: "DEMO-MOV-0319",
      business_id: "demo-palki-2026",
      date: "2026-09-15",
      product_passport_id: "DEMO-PP-0028",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0007",
      notes: null
    },
    {
      id: "DEMO-MOV-0320",
      business_id: "demo-palki-2026",
      date: "2026-09-15",
      product_passport_id: "DEMO-PP-0087",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0016",
      notes: null
    },
    {
      id: "DEMO-MOV-0321",
      business_id: "demo-palki-2026",
      date: "2026-09-15",
      product_passport_id: "DEMO-PP-0027",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0016",
      notes: null
    },
    {
      id: "DEMO-MOV-0322",
      business_id: "demo-palki-2026",
      date: "2026-09-15",
      product_passport_id: "DEMO-PP-0050",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0016",
      notes: null
    },
    {
      id: "DEMO-MOV-0323",
      business_id: "demo-palki-2026",
      date: "2026-09-15",
      product_passport_id: "DEMO-PP-0071",
      quantity: 3,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0017",
      notes: null
    },
    {
      id: "DEMO-MOV-0324",
      business_id: "demo-palki-2026",
      date: "2026-09-15",
      product_passport_id: "DEMO-PP-0080",
      quantity: 3,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0017",
      notes: null
    },
    {
      id: "DEMO-MOV-0325",
      business_id: "demo-palki-2026",
      date: "2026-09-15",
      product_passport_id: "DEMO-PP-0090",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0023",
      notes: null
    },
    {
      id: "DEMO-MOV-0326",
      business_id: "demo-palki-2026",
      date: "2026-09-15",
      product_passport_id: "DEMO-PP-0078",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0061",
      notes: null
    },
    {
      id: "DEMO-MOV-0371",
      business_id: "demo-palki-2026",
      date: "2026-09-15",
      product_passport_id: "DEMO-PP-0072",
      quantity: 1,
      source: null,
      destination: "LOC-STORE",
      event_type: "sales_return",
      transaction_id: "DEMO-SRET-0008",
      notes: "saleable"
    },
    {
      id: "DEMO-MOV-0327",
      business_id: "demo-palki-2026",
      date: "2026-09-16",
      product_passport_id: "DEMO-PP-0055",
      quantity: 15,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0014",
      notes: null
    },
    {
      id: "DEMO-MOV-0212",
      business_id: "demo-palki-2026",
      date: "2026-09-16",
      product_passport_id: "DEMO-PP-0047",
      quantity: 1,
      source: "EXT:DEMO-WRK-0005",
      destination: "LOC-MAIN",
      event_type: "job_receive",
      transaction_id: "DEMO-REC-0014",
      notes: null
    },
    {
      id: "DEMO-MOV-0328",
      business_id: "demo-palki-2026",
      date: "2026-09-16",
      product_passport_id: "DEMO-PP-0013",
      quantity: 1,
      source: "LOC-STORE",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0027",
      notes: null
    },
    {
      id: "DEMO-MOV-0329",
      business_id: "demo-palki-2026",
      date: "2026-09-17",
      product_passport_id: "DEMO-PP-0032",
      quantity: 3,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0005",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0036",
      notes: null
    },
    {
      id: "DEMO-MOV-0330",
      business_id: "demo-palki-2026",
      date: "2026-09-17",
      product_passport_id: "DEMO-PP-0048",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0031",
      notes: null
    },
    {
      id: "DEMO-MOV-0331",
      business_id: "demo-palki-2026",
      date: "2026-09-17",
      product_passport_id: "DEMO-PP-0019",
      quantity: 1,
      source: "LOC-STORE",
      destination: null,
      event_type: "purchase_return",
      transaction_id: "DEMO-PRET-0003",
      notes: null
    },
    {
      id: "DEMO-MOV-0366",
      business_id: "demo-palki-2026",
      date: "2026-09-17",
      product_passport_id: "DEMO-PP-0015",
      quantity: 1,
      source: null,
      destination: "LOC-RETURNS",
      event_type: "sales_return",
      transaction_id: "DEMO-SRET-0003",
      notes: "needs_rework"
    },
    {
      id: "DEMO-MOV-0332",
      business_id: "demo-palki-2026",
      date: "2026-09-18",
      product_passport_id: "DEMO-PP-0075",
      quantity: 15,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0022",
      notes: null
    },
    {
      id: "DEMO-MOV-0333",
      business_id: "demo-palki-2026",
      date: "2026-09-18",
      product_passport_id: "DEMO-PP-0093",
      quantity: 26,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0027",
      notes: null
    },
    {
      id: "DEMO-MOV-0334",
      business_id: "demo-palki-2026",
      date: "2026-09-18",
      product_passport_id: "DEMO-PP-0064",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0043",
      notes: null
    },
    {
      id: "DEMO-MOV-0335",
      business_id: "demo-palki-2026",
      date: "2026-09-18",
      product_passport_id: "DEMO-PP-0056",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0047",
      notes: null
    },
    {
      id: "DEMO-MOV-0336",
      business_id: "demo-palki-2026",
      date: "2026-09-18",
      product_passport_id: "DEMO-PP-0055",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0047",
      notes: null
    },
    {
      id: "DEMO-MOV-0337",
      business_id: "demo-palki-2026",
      date: "2026-09-18",
      product_passport_id: "DEMO-PP-0030",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0049",
      notes: null
    },
    {
      id: "DEMO-MOV-0338",
      business_id: "demo-palki-2026",
      date: "2026-09-18",
      product_passport_id: "DEMO-PP-0038",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0049",
      notes: null
    },
    {
      id: "DEMO-MOV-0339",
      business_id: "demo-palki-2026",
      date: "2026-09-18",
      product_passport_id: "DEMO-PP-0072",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0049",
      notes: null
    },
    {
      id: "DEMO-MOV-0367",
      business_id: "demo-palki-2026",
      date: "2026-09-18",
      product_passport_id: "DEMO-PP-0033",
      quantity: 1,
      source: null,
      destination: "LOC-STORE",
      event_type: "sales_return",
      transaction_id: "DEMO-SRET-0004",
      notes: "saleable"
    },
    {
      id: "DEMO-MOV-0340",
      business_id: "demo-palki-2026",
      date: "2026-09-19",
      product_passport_id: "DEMO-PP-0009",
      quantity: 12,
      source: null,
      destination: "LOC-MAIN",
      event_type: "purchase_receipt",
      transaction_id: "DEMO-PUR-0023",
      notes: null
    },
    {
      id: "DEMO-MOV-0341",
      business_id: "demo-palki-2026",
      date: "2026-09-19",
      product_passport_id: "DEMO-PP-0072",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0073",
      notes: null
    },
    {
      id: "DEMO-MOV-0342",
      business_id: "demo-palki-2026",
      date: "2026-09-19",
      product_passport_id: "DEMO-PP-0056",
      quantity: 3,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0075",
      notes: null
    },
    {
      id: "DEMO-MOV-0343",
      business_id: "demo-palki-2026",
      date: "2026-09-19",
      product_passport_id: "DEMO-PP-0059",
      quantity: 3,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0075",
      notes: null
    },
    {
      id: "DEMO-MOV-0344",
      business_id: "demo-palki-2026",
      date: "2026-09-20",
      product_passport_id: "DEMO-PP-0038",
      quantity: 1,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0003",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0018",
      notes: null
    },
    {
      id: "DEMO-MOV-0345",
      business_id: "demo-palki-2026",
      date: "2026-09-20",
      product_passport_id: "DEMO-PP-0017",
      quantity: 1,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0007",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0030",
      notes: null
    },
    {
      id: "DEMO-MOV-0346",
      business_id: "demo-palki-2026",
      date: "2026-09-20",
      product_passport_id: "DEMO-PP-0086",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0018",
      notes: null
    },
    {
      id: "DEMO-MOV-0347",
      business_id: "demo-palki-2026",
      date: "2026-09-20",
      product_passport_id: "DEMO-PP-0092",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0019",
      notes: null
    },
    {
      id: "DEMO-MOV-0348",
      business_id: "demo-palki-2026",
      date: "2026-09-20",
      product_passport_id: "DEMO-PP-0081",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0082",
      notes: null
    },
    {
      id: "DEMO-MOV-0349",
      business_id: "demo-palki-2026",
      date: "2026-09-20",
      product_passport_id: "DEMO-PP-0051",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0082",
      notes: null
    },
    {
      id: "DEMO-MOV-0350",
      business_id: "demo-palki-2026",
      date: "2026-09-20",
      product_passport_id: "DEMO-PP-0002",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0085",
      notes: null
    },
    {
      id: "DEMO-MOV-0351",
      business_id: "demo-palki-2026",
      date: "2026-09-21",
      product_passport_id: "DEMO-PP-0041",
      quantity: 1,
      source: "LOC-MAIN",
      destination: "EXT:DEMO-WRK-0008",
      event_type: "job_issue",
      transaction_id: "DEMO-JOB-0023",
      notes: null
    },
    {
      id: "DEMO-MOV-0352",
      business_id: "demo-palki-2026",
      date: "2026-09-21",
      product_passport_id: "DEMO-PP-0003",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0029",
      notes: null
    },
    {
      id: "DEMO-MOV-0353",
      business_id: "demo-palki-2026",
      date: "2026-09-21",
      product_passport_id: "DEMO-PP-0081",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0029",
      notes: null
    },
    {
      id: "DEMO-MOV-0354",
      business_id: "demo-palki-2026",
      date: "2026-09-21",
      product_passport_id: "DEMO-PP-0090",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0035",
      notes: null
    },
    {
      id: "DEMO-MOV-0355",
      business_id: "demo-palki-2026",
      date: "2026-09-22",
      product_passport_id: "DEMO-PP-0088",
      quantity: 1,
      source: "LOC-DISPLAY",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0033",
      notes: null
    },
    {
      id: "DEMO-MOV-0356",
      business_id: "demo-palki-2026",
      date: "2026-09-22",
      product_passport_id: "DEMO-PP-0090",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0033",
      notes: null
    },
    {
      id: "DEMO-MOV-0357",
      business_id: "demo-palki-2026",
      date: "2026-09-22",
      product_passport_id: "DEMO-PP-0041",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0033",
      notes: null
    },
    {
      id: "DEMO-MOV-0358",
      business_id: "demo-palki-2026",
      date: "2026-09-22",
      product_passport_id: "DEMO-PP-0092",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0040",
      notes: null
    },
    {
      id: "DEMO-MOV-0359",
      business_id: "demo-palki-2026",
      date: "2026-09-22",
      product_passport_id: "DEMO-PP-0056",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0040",
      notes: null
    },
    {
      id: "DEMO-MOV-0360",
      business_id: "demo-palki-2026",
      date: "2026-09-22",
      product_passport_id: "DEMO-PP-0021",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0040",
      notes: null
    },
    {
      id: "DEMO-MOV-0361",
      business_id: "demo-palki-2026",
      date: "2026-09-22",
      product_passport_id: "DEMO-PP-0015",
      quantity: 2,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0045",
      notes: null
    },
    {
      id: "DEMO-MOV-0362",
      business_id: "demo-palki-2026",
      date: "2026-09-22",
      product_passport_id: "DEMO-PP-0050",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0045",
      notes: null
    },
    {
      id: "DEMO-MOV-0363",
      business_id: "demo-palki-2026",
      date: "2026-09-22",
      product_passport_id: "DEMO-PP-0048",
      quantity: 1,
      source: "LOC-MAIN",
      destination: null,
      event_type: "sale",
      transaction_id: "DEMO-SAL-0046",
      notes: null
    },
    {
      id: "DEMO-MOV-0368",
      business_id: "demo-palki-2026",
      date: "2026-09-22",
      product_passport_id: "DEMO-PP-0076",
      quantity: 1,
      source: null,
      destination: "LOC-STORE",
      event_type: "sales_return",
      transaction_id: "DEMO-SRET-0005",
      notes: "saleable"
    }
  ],
  inventory_snapshot: [
    {
      product_passport_id: "DEMO-PP-0001",
      item_id: "DEMO-ITM-0001",
      purchase_supplier_id: "DEMO-SUP-0008",
      received_on: "2026-08-31",
      age_days: 22,
      locations: {
        "LOC-MAIN": 6,
        "LOC-DISPLAY": 3
      },
      external_workers: {},
      internal_available_qty: 9,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 9,
      cost_value_inr: 12600
    },
    {
      product_passport_id: "DEMO-PP-0002",
      item_id: "DEMO-ITM-0002",
      purchase_supplier_id: "DEMO-SUP-0004",
      received_on: "2026-05-16",
      age_days: 129,
      locations: {
        "LOC-MAIN": 13
      },
      external_workers: {},
      internal_available_qty: 13,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 13,
      cost_value_inr: 71500
    },
    {
      product_passport_id: "DEMO-PP-0003",
      item_id: "DEMO-ITM-0003",
      purchase_supplier_id: "DEMO-SUP-0004",
      received_on: "2026-08-10",
      age_days: 43,
      locations: {
        "LOC-MAIN": 14
      },
      external_workers: {
        "DEMO-WRK-0001": 1
      },
      internal_available_qty: 14,
      external_worker_qty: 1,
      quarantine_qty: 0,
      owned_qty: 15,
      cost_value_inr: 46500
    },
    {
      product_passport_id: "DEMO-PP-0004",
      item_id: "DEMO-ITM-0004",
      purchase_supplier_id: "DEMO-SUP-0010",
      received_on: "2026-08-30",
      age_days: 23,
      locations: {
        "LOC-MAIN": 15,
        "LOC-STORE": 1
      },
      external_workers: {},
      internal_available_qty: 16,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 16,
      cost_value_inr: 27200
    },
    {
      product_passport_id: "DEMO-PP-0005",
      item_id: "DEMO-ITM-0005",
      purchase_supplier_id: "DEMO-SUP-0008",
      received_on: "2026-07-29",
      age_days: 55,
      locations: {},
      external_workers: {},
      internal_available_qty: 0,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 0,
      cost_value_inr: 0
    },
    {
      product_passport_id: "DEMO-PP-0006",
      item_id: "DEMO-ITM-0006",
      purchase_supplier_id: "DEMO-SUP-0010",
      received_on: "2026-05-01",
      age_days: 144,
      locations: {
        "LOC-MAIN": 13
      },
      external_workers: {},
      internal_available_qty: 13,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 13,
      cost_value_inr: 45500
    },
    {
      product_passport_id: "DEMO-PP-0007",
      item_id: "DEMO-ITM-0007",
      purchase_supplier_id: "DEMO-SUP-0005",
      received_on: "2026-09-04",
      age_days: 18,
      locations: {
        "LOC-MAIN": 1,
        "LOC-DISPLAY": 3
      },
      external_workers: {},
      internal_available_qty: 4,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 4,
      cost_value_inr: 46e3
    },
    {
      product_passport_id: "DEMO-PP-0008",
      item_id: "DEMO-ITM-0008",
      purchase_supplier_id: "DEMO-SUP-0001",
      received_on: "2026-05-05",
      age_days: 140,
      locations: {
        "LOC-MAIN": 3,
        "LOC-RETURNS": 1
      },
      external_workers: {},
      internal_available_qty: 3,
      external_worker_qty: 0,
      quarantine_qty: 1,
      owned_qty: 4,
      cost_value_inr: 12800
    },
    {
      product_passport_id: "DEMO-PP-0009",
      item_id: "DEMO-ITM-0009",
      purchase_supplier_id: "DEMO-SUP-0006",
      received_on: "2026-09-19",
      age_days: 3,
      locations: {
        "LOC-MAIN": 12
      },
      external_workers: {},
      internal_available_qty: 12,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 12,
      cost_value_inr: 108e3
    },
    {
      product_passport_id: "DEMO-PP-0010",
      item_id: "DEMO-ITM-0010",
      purchase_supplier_id: "DEMO-SUP-0007",
      received_on: "2026-09-12",
      age_days: 10,
      locations: {
        "LOC-MAIN": 16,
        "LOC-DISPLAY": 1
      },
      external_workers: {},
      internal_available_qty: 17,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 17,
      cost_value_inr: 28900
    },
    {
      product_passport_id: "DEMO-PP-0011",
      item_id: "DEMO-ITM-0011",
      purchase_supplier_id: "DEMO-SUP-0005",
      received_on: "2026-07-27",
      age_days: 57,
      locations: {
        "LOC-MAIN": 13
      },
      external_workers: {},
      internal_available_qty: 13,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 13,
      cost_value_inr: 292500
    },
    {
      product_passport_id: "DEMO-PP-0012",
      item_id: "DEMO-ITM-0012",
      purchase_supplier_id: "DEMO-SUP-0006",
      received_on: "2026-09-11",
      age_days: 11,
      locations: {
        "LOC-MAIN": 8
      },
      external_workers: {},
      internal_available_qty: 8,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 8,
      cost_value_inr: 164e3
    },
    {
      product_passport_id: "DEMO-PP-0013",
      item_id: "DEMO-ITM-0013",
      purchase_supplier_id: "DEMO-SUP-0007",
      received_on: "2026-08-11",
      age_days: 42,
      locations: {},
      external_workers: {},
      internal_available_qty: 0,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 0,
      cost_value_inr: 0
    },
    {
      product_passport_id: "DEMO-PP-0014",
      item_id: "DEMO-ITM-0014",
      purchase_supplier_id: "DEMO-SUP-0005",
      received_on: "2026-06-05",
      age_days: 109,
      locations: {
        "LOC-MAIN": 12
      },
      external_workers: {
        "DEMO-WRK-0006": 1
      },
      internal_available_qty: 12,
      external_worker_qty: 1,
      quarantine_qty: 0,
      owned_qty: 13,
      cost_value_inr: 68900
    },
    {
      product_passport_id: "DEMO-PP-0015",
      item_id: "DEMO-ITM-0015",
      purchase_supplier_id: "DEMO-SUP-0005",
      received_on: "2026-05-31",
      age_days: 114,
      locations: {
        "LOC-MAIN": 1,
        "LOC-RETURNS": 1
      },
      external_workers: {},
      internal_available_qty: 1,
      external_worker_qty: 0,
      quarantine_qty: 1,
      owned_qty: 2,
      cost_value_inr: 26200
    },
    {
      product_passport_id: "DEMO-PP-0016",
      item_id: "DEMO-ITM-0016",
      purchase_supplier_id: "DEMO-SUP-0002",
      received_on: "2026-09-01",
      age_days: 21,
      locations: {
        "LOC-MAIN": 13,
        "LOC-DISPLAY": 2
      },
      external_workers: {},
      internal_available_qty: 15,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 15,
      cost_value_inr: 291e3
    },
    {
      product_passport_id: "DEMO-PP-0017",
      item_id: "DEMO-ITM-0017",
      purchase_supplier_id: "DEMO-SUP-0002",
      received_on: "2026-06-23",
      age_days: 91,
      locations: {
        "LOC-MAIN": 1
      },
      external_workers: {
        "DEMO-WRK-0007": 1
      },
      internal_available_qty: 1,
      external_worker_qty: 1,
      quarantine_qty: 0,
      owned_qty: 2,
      cost_value_inr: 5600
    },
    {
      product_passport_id: "DEMO-PP-0018",
      item_id: "DEMO-ITM-0018",
      purchase_supplier_id: "DEMO-SUP-0010",
      received_on: "2026-05-01",
      age_days: 144,
      locations: {},
      external_workers: {},
      internal_available_qty: 0,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 0,
      cost_value_inr: 0
    },
    {
      product_passport_id: "DEMO-PP-0019",
      item_id: "DEMO-ITM-0019",
      purchase_supplier_id: "DEMO-SUP-0010",
      received_on: "2026-08-28",
      age_days: 25,
      locations: {
        "LOC-MAIN": 1,
        "LOC-STORE": 3
      },
      external_workers: {},
      internal_available_qty: 4,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 4,
      cost_value_inr: 26400
    },
    {
      product_passport_id: "DEMO-PP-0020",
      item_id: "DEMO-ITM-0020",
      purchase_supplier_id: "DEMO-SUP-0010",
      received_on: "2026-08-26",
      age_days: 27,
      locations: {
        "LOC-MAIN": 16
      },
      external_workers: {},
      internal_available_qty: 16,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 16,
      cost_value_inr: 316800
    },
    {
      product_passport_id: "DEMO-PP-0021",
      item_id: "DEMO-ITM-0021",
      purchase_supplier_id: "DEMO-SUP-0007",
      received_on: "2026-05-29",
      age_days: 116,
      locations: {
        "LOC-MAIN": 3
      },
      external_workers: {},
      internal_available_qty: 3,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 3,
      cost_value_inr: 76800
    },
    {
      product_passport_id: "DEMO-PP-0022",
      item_id: "DEMO-ITM-0022",
      purchase_supplier_id: "DEMO-SUP-0007",
      received_on: "2026-07-26",
      age_days: 58,
      locations: {
        "LOC-MAIN": 1
      },
      external_workers: {
        "DEMO-WRK-0007": 2
      },
      internal_available_qty: 1,
      external_worker_qty: 2,
      quarantine_qty: 0,
      owned_qty: 3,
      cost_value_inr: 11700
    },
    {
      product_passport_id: "DEMO-PP-0023",
      item_id: "DEMO-ITM-0023",
      purchase_supplier_id: "DEMO-SUP-0005",
      received_on: "2026-07-25",
      age_days: 59,
      locations: {},
      external_workers: {
        "DEMO-WRK-0005": 2
      },
      internal_available_qty: 0,
      external_worker_qty: 2,
      quarantine_qty: 0,
      owned_qty: 2,
      cost_value_inr: 52200
    },
    {
      product_passport_id: "DEMO-PP-0024",
      item_id: "DEMO-ITM-0024",
      purchase_supplier_id: "DEMO-SUP-0003",
      received_on: "2026-05-21",
      age_days: 124,
      locations: {
        "LOC-MAIN": 8
      },
      external_workers: {},
      internal_available_qty: 8,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 8,
      cost_value_inr: 132800
    },
    {
      product_passport_id: "DEMO-PP-0025",
      item_id: "DEMO-ITM-0025",
      purchase_supplier_id: "DEMO-SUP-0008",
      received_on: "2026-05-07",
      age_days: 138,
      locations: {
        "LOC-MAIN": 4,
        "LOC-DISPLAY": 2
      },
      external_workers: {},
      internal_available_qty: 6,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 6,
      cost_value_inr: 56400
    },
    {
      product_passport_id: "DEMO-PP-0026",
      item_id: "DEMO-ITM-0026",
      purchase_supplier_id: "DEMO-SUP-0006",
      received_on: "2026-08-24",
      age_days: 29,
      locations: {
        "LOC-MAIN": 7
      },
      external_workers: {
        "DEMO-WRK-0006": 1
      },
      internal_available_qty: 7,
      external_worker_qty: 1,
      quarantine_qty: 0,
      owned_qty: 8,
      cost_value_inr: 76e3
    },
    {
      product_passport_id: "DEMO-PP-0027",
      item_id: "DEMO-ITM-0027",
      purchase_supplier_id: "DEMO-SUP-0008",
      received_on: "2026-06-16",
      age_days: 98,
      locations: {
        "LOC-MAIN": 18
      },
      external_workers: {},
      internal_available_qty: 18,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 18,
      cost_value_inr: 45e3
    },
    {
      product_passport_id: "DEMO-PP-0028",
      item_id: "DEMO-ITM-0028",
      purchase_supplier_id: "DEMO-SUP-0008",
      received_on: "2026-08-14",
      age_days: 39,
      locations: {
        "LOC-STORE": 1
      },
      external_workers: {},
      internal_available_qty: 1,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 1,
      cost_value_inr: 7600
    },
    {
      product_passport_id: "DEMO-PP-0029",
      item_id: "DEMO-ITM-0029",
      purchase_supplier_id: "DEMO-SUP-0009",
      received_on: "2026-05-05",
      age_days: 140,
      locations: {
        "LOC-STORE": 1
      },
      external_workers: {},
      internal_available_qty: 1,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 1,
      cost_value_inr: 3200
    },
    {
      product_passport_id: "DEMO-PP-0030",
      item_id: "DEMO-ITM-0030",
      purchase_supplier_id: "DEMO-SUP-0009",
      received_on: "2026-07-17",
      age_days: 67,
      locations: {
        "LOC-MAIN": 8
      },
      external_workers: {
        "DEMO-WRK-0008": 3
      },
      internal_available_qty: 8,
      external_worker_qty: 3,
      quarantine_qty: 0,
      owned_qty: 11,
      cost_value_inr: 152900
    },
    {
      product_passport_id: "DEMO-PP-0031",
      item_id: "DEMO-ITM-0031",
      purchase_supplier_id: "DEMO-SUP-0010",
      received_on: "2026-05-02",
      age_days: 143,
      locations: {
        "LOC-MAIN": 2,
        "LOC-DISPLAY": 3
      },
      external_workers: {},
      internal_available_qty: 5,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 5,
      cost_value_inr: 88500
    },
    {
      product_passport_id: "DEMO-PP-0032",
      item_id: "DEMO-ITM-0032",
      purchase_supplier_id: "DEMO-SUP-0001",
      received_on: "2026-05-21",
      age_days: 124,
      locations: {
        "LOC-MAIN": 10,
        "LOC-STORE": 1
      },
      external_workers: {
        "DEMO-WRK-0005": 3
      },
      internal_available_qty: 11,
      external_worker_qty: 3,
      quarantine_qty: 0,
      owned_qty: 14,
      cost_value_inr: 9800
    },
    {
      product_passport_id: "DEMO-PP-0033",
      item_id: "DEMO-ITM-0033",
      purchase_supplier_id: "DEMO-SUP-0001",
      received_on: "2026-09-01",
      age_days: 21,
      locations: {
        "LOC-MAIN": 15,
        "LOC-STORE": 1
      },
      external_workers: {},
      internal_available_qty: 16,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 16,
      cost_value_inr: 116800
    },
    {
      product_passport_id: "DEMO-PP-0034",
      item_id: "DEMO-ITM-0034",
      purchase_supplier_id: "DEMO-SUP-0008",
      received_on: "2026-05-01",
      age_days: 144,
      locations: {},
      external_workers: {},
      internal_available_qty: 0,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 0,
      cost_value_inr: 0
    },
    {
      product_passport_id: "DEMO-PP-0035",
      item_id: "DEMO-ITM-0035",
      purchase_supplier_id: "DEMO-SUP-0007",
      received_on: "2026-09-10",
      age_days: 12,
      locations: {
        "LOC-MAIN": 10
      },
      external_workers: {},
      internal_available_qty: 10,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 10,
      cost_value_inr: 89e3
    },
    {
      product_passport_id: "DEMO-PP-0036",
      item_id: "DEMO-ITM-0036",
      purchase_supplier_id: "DEMO-SUP-0002",
      received_on: "2026-05-26",
      age_days: 119,
      locations: {
        "LOC-MAIN": 8
      },
      external_workers: {
        "DEMO-WRK-0004": 1
      },
      internal_available_qty: 8,
      external_worker_qty: 1,
      quarantine_qty: 0,
      owned_qty: 9,
      cost_value_inr: 47700
    },
    {
      product_passport_id: "DEMO-PP-0037",
      item_id: "DEMO-ITM-0037",
      purchase_supplier_id: "DEMO-SUP-0010",
      received_on: "2026-08-23",
      age_days: 30,
      locations: {
        "LOC-MAIN": 11,
        "LOC-STORE": 2
      },
      external_workers: {},
      internal_available_qty: 13,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 13,
      cost_value_inr: 218400
    },
    {
      product_passport_id: "DEMO-PP-0038",
      item_id: "DEMO-ITM-0038",
      purchase_supplier_id: "DEMO-SUP-0006",
      received_on: "2026-05-06",
      age_days: 139,
      locations: {},
      external_workers: {
        "DEMO-WRK-0003": 1
      },
      internal_available_qty: 0,
      external_worker_qty: 1,
      quarantine_qty: 0,
      owned_qty: 1,
      cost_value_inr: 4300
    },
    {
      product_passport_id: "DEMO-PP-0039",
      item_id: "DEMO-ITM-0039",
      purchase_supplier_id: "DEMO-SUP-0007",
      received_on: "2026-06-15",
      age_days: 99,
      locations: {
        "LOC-MAIN": 8
      },
      external_workers: {},
      internal_available_qty: 8,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 8,
      cost_value_inr: 62400
    },
    {
      product_passport_id: "DEMO-PP-0040",
      item_id: "DEMO-ITM-0040",
      purchase_supplier_id: "DEMO-SUP-0008",
      received_on: "2026-05-20",
      age_days: 125,
      locations: {
        "LOC-MAIN": 2,
        "LOC-STORE": 2
      },
      external_workers: {
        "DEMO-WRK-0008": 1
      },
      internal_available_qty: 4,
      external_worker_qty: 1,
      quarantine_qty: 0,
      owned_qty: 5,
      cost_value_inr: 20500
    },
    {
      product_passport_id: "DEMO-PP-0041",
      item_id: "DEMO-ITM-0041",
      purchase_supplier_id: "DEMO-SUP-0009",
      received_on: "2026-08-24",
      age_days: 29,
      locations: {
        "LOC-MAIN": 7
      },
      external_workers: {
        "DEMO-WRK-0008": 1
      },
      internal_available_qty: 7,
      external_worker_qty: 1,
      quarantine_qty: 0,
      owned_qty: 8,
      cost_value_inr: 101600
    },
    {
      product_passport_id: "DEMO-PP-0042",
      item_id: "DEMO-ITM-0042",
      purchase_supplier_id: "DEMO-SUP-0006",
      received_on: "2026-08-28",
      age_days: 25,
      locations: {
        "LOC-MAIN": 5
      },
      external_workers: {},
      internal_available_qty: 5,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 5,
      cost_value_inr: 31500
    },
    {
      product_passport_id: "DEMO-PP-0043",
      item_id: "DEMO-ITM-0043",
      purchase_supplier_id: "DEMO-SUP-0006",
      received_on: "2026-06-22",
      age_days: 92,
      locations: {
        "LOC-MAIN": 7,
        "LOC-STORE": 4
      },
      external_workers: {
        "DEMO-WRK-0004": 1
      },
      internal_available_qty: 11,
      external_worker_qty: 1,
      quarantine_qty: 0,
      owned_qty: 12,
      cost_value_inr: 21600
    },
    {
      product_passport_id: "DEMO-PP-0044",
      item_id: "DEMO-ITM-0044",
      purchase_supplier_id: "DEMO-SUP-0010",
      received_on: "2026-05-07",
      age_days: 138,
      locations: {
        "LOC-MAIN": 3,
        "LOC-STORE": 1
      },
      external_workers: {},
      internal_available_qty: 4,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 4,
      cost_value_inr: 49200
    },
    {
      product_passport_id: "DEMO-PP-0045",
      item_id: "DEMO-ITM-0045",
      purchase_supplier_id: "DEMO-SUP-0006",
      received_on: "2026-07-27",
      age_days: 57,
      locations: {
        "LOC-MAIN": 2
      },
      external_workers: {
        "DEMO-WRK-0002": 3
      },
      internal_available_qty: 2,
      external_worker_qty: 3,
      quarantine_qty: 0,
      owned_qty: 5,
      cost_value_inr: 135e3
    },
    {
      product_passport_id: "DEMO-PP-0046",
      item_id: "DEMO-ITM-0046",
      purchase_supplier_id: "DEMO-SUP-0009",
      received_on: "2026-09-02",
      age_days: 20,
      locations: {
        "LOC-MAIN": 6,
        "LOC-DISPLAY": 4
      },
      external_workers: {},
      internal_available_qty: 10,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 10,
      cost_value_inr: 44e3
    },
    {
      product_passport_id: "DEMO-PP-0047",
      item_id: "DEMO-ITM-0047",
      purchase_supplier_id: "DEMO-SUP-0008",
      received_on: "2026-07-01",
      age_days: 83,
      locations: {
        "LOC-MAIN": 3
      },
      external_workers: {
        "DEMO-WRK-0005": 1
      },
      internal_available_qty: 3,
      external_worker_qty: 1,
      quarantine_qty: 0,
      owned_qty: 4,
      cost_value_inr: 104800
    },
    {
      product_passport_id: "DEMO-PP-0048",
      item_id: "DEMO-ITM-0048",
      purchase_supplier_id: "DEMO-SUP-0002",
      received_on: "2026-08-05",
      age_days: 48,
      locations: {
        "LOC-MAIN": 9
      },
      external_workers: {},
      internal_available_qty: 9,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 9,
      cost_value_inr: 181800
    },
    {
      product_passport_id: "DEMO-PP-0049",
      item_id: "DEMO-ITM-0049",
      purchase_supplier_id: "DEMO-SUP-0004",
      received_on: "2026-06-04",
      age_days: 110,
      locations: {
        "LOC-MAIN": 7,
        "LOC-STORE": 2
      },
      external_workers: {},
      internal_available_qty: 9,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 9,
      cost_value_inr: 49500
    },
    {
      product_passport_id: "DEMO-PP-0050",
      item_id: "DEMO-ITM-0050",
      purchase_supplier_id: "DEMO-SUP-0002",
      received_on: "2026-07-26",
      age_days: 58,
      locations: {},
      external_workers: {},
      internal_available_qty: 0,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 0,
      cost_value_inr: 0
    },
    {
      product_passport_id: "DEMO-PP-0051",
      item_id: "DEMO-ITM-0051",
      purchase_supplier_id: "DEMO-SUP-0008",
      received_on: "2026-06-16",
      age_days: 98,
      locations: {
        "LOC-MAIN": 8
      },
      external_workers: {},
      internal_available_qty: 8,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 8,
      cost_value_inr: 177600
    },
    {
      product_passport_id: "DEMO-PP-0052",
      item_id: "DEMO-ITM-0052",
      purchase_supplier_id: "DEMO-SUP-0007",
      received_on: "2026-07-14",
      age_days: 70,
      locations: {},
      external_workers: {},
      internal_available_qty: 0,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 0,
      cost_value_inr: 0
    },
    {
      product_passport_id: "DEMO-PP-0053",
      item_id: "DEMO-ITM-0053",
      purchase_supplier_id: "DEMO-SUP-0006",
      received_on: "2026-05-01",
      age_days: 144,
      locations: {
        "LOC-MAIN": 12
      },
      external_workers: {},
      internal_available_qty: 12,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 12,
      cost_value_inr: 165600
    },
    {
      product_passport_id: "DEMO-PP-0054",
      item_id: "DEMO-ITM-0054",
      purchase_supplier_id: "DEMO-SUP-0001",
      received_on: "2026-06-06",
      age_days: 108,
      locations: {
        "LOC-MAIN": 6
      },
      external_workers: {},
      internal_available_qty: 6,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 6,
      cost_value_inr: 25200
    },
    {
      product_passport_id: "DEMO-PP-0055",
      item_id: "DEMO-ITM-0055",
      purchase_supplier_id: "DEMO-SUP-0005",
      received_on: "2026-09-16",
      age_days: 6,
      locations: {
        "LOC-MAIN": 13
      },
      external_workers: {},
      internal_available_qty: 13,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 13,
      cost_value_inr: 94900
    },
    {
      product_passport_id: "DEMO-PP-0056",
      item_id: "DEMO-ITM-0056",
      purchase_supplier_id: "DEMO-SUP-0008",
      received_on: "2026-07-14",
      age_days: 70,
      locations: {
        "LOC-MAIN": 11
      },
      external_workers: {},
      internal_available_qty: 11,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 11,
      cost_value_inr: 38500
    },
    {
      product_passport_id: "DEMO-PP-0057",
      item_id: "DEMO-ITM-0057",
      purchase_supplier_id: "DEMO-SUP-0008",
      received_on: "2026-08-10",
      age_days: 43,
      locations: {
        "LOC-MAIN": 17
      },
      external_workers: {},
      internal_available_qty: 17,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 17,
      cost_value_inr: 78200
    },
    {
      product_passport_id: "DEMO-PP-0058",
      item_id: "DEMO-ITM-0058",
      purchase_supplier_id: "DEMO-SUP-0004",
      received_on: "2026-07-29",
      age_days: 55,
      locations: {
        "LOC-MAIN": 1,
        "LOC-STORE": 1
      },
      external_workers: {},
      internal_available_qty: 2,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 2,
      cost_value_inr: 8e3
    },
    {
      product_passport_id: "DEMO-PP-0059",
      item_id: "DEMO-ITM-0059",
      purchase_supplier_id: "DEMO-SUP-0009",
      received_on: "2026-07-12",
      age_days: 72,
      locations: {
        "LOC-MAIN": 10
      },
      external_workers: {},
      internal_available_qty: 10,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 10,
      cost_value_inr: 31e3
    },
    {
      product_passport_id: "DEMO-PP-0060",
      item_id: "DEMO-ITM-0060",
      purchase_supplier_id: "DEMO-SUP-0009",
      received_on: "2026-06-06",
      age_days: 108,
      locations: {
        "LOC-MAIN": 10
      },
      external_workers: {
        "DEMO-WRK-0004": 1
      },
      internal_available_qty: 10,
      external_worker_qty: 1,
      quarantine_qty: 0,
      owned_qty: 11,
      cost_value_inr: 95700
    },
    {
      product_passport_id: "DEMO-PP-0061",
      item_id: "DEMO-ITM-0061",
      purchase_supplier_id: "DEMO-SUP-0002",
      received_on: "2026-06-26",
      age_days: 88,
      locations: {
        "LOC-MAIN": 6,
        "LOC-DISPLAY": 3
      },
      external_workers: {},
      internal_available_qty: 9,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 9,
      cost_value_inr: 212400
    },
    {
      product_passport_id: "DEMO-PP-0062",
      item_id: "DEMO-ITM-0062",
      purchase_supplier_id: "DEMO-SUP-0002",
      received_on: "2026-07-20",
      age_days: 64,
      locations: {
        "LOC-MAIN": 11
      },
      external_workers: {},
      internal_available_qty: 11,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 11,
      cost_value_inr: 77e3
    },
    {
      product_passport_id: "DEMO-PP-0063",
      item_id: "DEMO-ITM-0063",
      purchase_supplier_id: "DEMO-SUP-0008",
      received_on: "2026-09-04",
      age_days: 18,
      locations: {
        "LOC-MAIN": 15
      },
      external_workers: {},
      internal_available_qty: 15,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 15,
      cost_value_inr: 426e3
    },
    {
      product_passport_id: "DEMO-PP-0064",
      item_id: "DEMO-ITM-0064",
      purchase_supplier_id: "DEMO-SUP-0010",
      received_on: "2026-08-13",
      age_days: 40,
      locations: {
        "LOC-MAIN": 8,
        "LOC-DISPLAY": 2
      },
      external_workers: {},
      internal_available_qty: 10,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 10,
      cost_value_inr: 154e3
    },
    {
      product_passport_id: "DEMO-PP-0065",
      item_id: "DEMO-ITM-0065",
      purchase_supplier_id: "DEMO-SUP-0008",
      received_on: "2026-06-05",
      age_days: 109,
      locations: {
        "LOC-MAIN": 10,
        "LOC-STORE": 1
      },
      external_workers: {},
      internal_available_qty: 11,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 11,
      cost_value_inr: 154e3
    },
    {
      product_passport_id: "DEMO-PP-0066",
      item_id: "DEMO-ITM-0066",
      purchase_supplier_id: "DEMO-SUP-0002",
      received_on: "2026-09-06",
      age_days: 16,
      locations: {
        "LOC-MAIN": 11
      },
      external_workers: {},
      internal_available_qty: 11,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 11,
      cost_value_inr: 61600
    },
    {
      product_passport_id: "DEMO-PP-0067",
      item_id: "DEMO-ITM-0067",
      purchase_supplier_id: "DEMO-SUP-0003",
      received_on: "2026-06-22",
      age_days: 92,
      locations: {
        "LOC-MAIN": 6,
        "LOC-DISPLAY": 2
      },
      external_workers: {
        "DEMO-WRK-0007": 1
      },
      internal_available_qty: 8,
      external_worker_qty: 1,
      quarantine_qty: 0,
      owned_qty: 9,
      cost_value_inr: 40500
    },
    {
      product_passport_id: "DEMO-PP-0068",
      item_id: "DEMO-ITM-0068",
      purchase_supplier_id: "DEMO-SUP-0004",
      received_on: "2026-06-02",
      age_days: 112,
      locations: {
        "LOC-MAIN": 8
      },
      external_workers: {},
      internal_available_qty: 8,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 8,
      cost_value_inr: 224800
    },
    {
      product_passport_id: "DEMO-PP-0069",
      item_id: "DEMO-ITM-0069",
      purchase_supplier_id: "DEMO-SUP-0005",
      received_on: "2026-07-26",
      age_days: 58,
      locations: {
        "LOC-MAIN": 8
      },
      external_workers: {},
      internal_available_qty: 8,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 8,
      cost_value_inr: 106400
    },
    {
      product_passport_id: "DEMO-PP-0070",
      item_id: "DEMO-ITM-0070",
      purchase_supplier_id: "DEMO-SUP-0001",
      received_on: "2026-07-10",
      age_days: 74,
      locations: {
        "LOC-MAIN": 5,
        "LOC-DISPLAY": 3
      },
      external_workers: {
        "DEMO-WRK-0002": 3
      },
      internal_available_qty: 8,
      external_worker_qty: 3,
      quarantine_qty: 0,
      owned_qty: 11,
      cost_value_inr: 158400
    },
    {
      product_passport_id: "DEMO-PP-0071",
      item_id: "DEMO-ITM-0071",
      purchase_supplier_id: "DEMO-SUP-0008",
      received_on: "2026-07-26",
      age_days: 58,
      locations: {
        "LOC-MAIN": 8
      },
      external_workers: {
        "DEMO-WRK-0005": 1
      },
      internal_available_qty: 8,
      external_worker_qty: 1,
      quarantine_qty: 0,
      owned_qty: 9,
      cost_value_inr: 30600
    },
    {
      product_passport_id: "DEMO-PP-0072",
      item_id: "DEMO-ITM-0072",
      purchase_supplier_id: "DEMO-SUP-0004",
      received_on: "2026-06-10",
      age_days: 104,
      locations: {
        "LOC-MAIN": 18,
        "LOC-STORE": 1
      },
      external_workers: {},
      internal_available_qty: 19,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 19,
      cost_value_inr: 34200
    },
    {
      product_passport_id: "DEMO-PP-0073",
      item_id: "DEMO-ITM-0073",
      purchase_supplier_id: "DEMO-SUP-0003",
      received_on: "2026-08-15",
      age_days: 38,
      locations: {
        "LOC-MAIN": 11,
        "LOC-STORE": 4
      },
      external_workers: {},
      internal_available_qty: 15,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 15,
      cost_value_inr: 39e3
    },
    {
      product_passport_id: "DEMO-PP-0074",
      item_id: "DEMO-ITM-0074",
      purchase_supplier_id: "DEMO-SUP-0001",
      received_on: "2026-05-19",
      age_days: 126,
      locations: {
        "LOC-MAIN": 5
      },
      external_workers: {
        "DEMO-WRK-0001": 3
      },
      internal_available_qty: 5,
      external_worker_qty: 3,
      quarantine_qty: 0,
      owned_qty: 8,
      cost_value_inr: 23200
    },
    {
      product_passport_id: "DEMO-PP-0075",
      item_id: "DEMO-ITM-0075",
      purchase_supplier_id: "DEMO-SUP-0006",
      received_on: "2026-09-18",
      age_days: 4,
      locations: {
        "LOC-MAIN": 15
      },
      external_workers: {},
      internal_available_qty: 15,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 15,
      cost_value_inr: 337500
    },
    {
      product_passport_id: "DEMO-PP-0076",
      item_id: "DEMO-ITM-0076",
      purchase_supplier_id: "DEMO-SUP-0002",
      received_on: "2026-09-06",
      age_days: 16,
      locations: {
        "LOC-MAIN": 9,
        "LOC-STORE": 4
      },
      external_workers: {},
      internal_available_qty: 13,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 13,
      cost_value_inr: 96200
    },
    {
      product_passport_id: "DEMO-PP-0077",
      item_id: "DEMO-ITM-0077",
      purchase_supplier_id: "DEMO-SUP-0001",
      received_on: "2026-06-03",
      age_days: 111,
      locations: {
        "LOC-MAIN": 22
      },
      external_workers: {},
      internal_available_qty: 22,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 22,
      cost_value_inr: 52800
    },
    {
      product_passport_id: "DEMO-PP-0078",
      item_id: "DEMO-ITM-0078",
      purchase_supplier_id: "DEMO-SUP-0010",
      received_on: "2026-06-14",
      age_days: 100,
      locations: {
        "LOC-MAIN": 6
      },
      external_workers: {
        "DEMO-WRK-0003": 1
      },
      internal_available_qty: 6,
      external_worker_qty: 1,
      quarantine_qty: 0,
      owned_qty: 7,
      cost_value_inr: 88900
    },
    {
      product_passport_id: "DEMO-PP-0079",
      item_id: "DEMO-ITM-0079",
      purchase_supplier_id: "DEMO-SUP-0008",
      received_on: "2026-08-06",
      age_days: 47,
      locations: {
        "LOC-MAIN": 11,
        "LOC-DISPLAY": 3
      },
      external_workers: {
        "DEMO-WRK-0001": 1
      },
      internal_available_qty: 14,
      external_worker_qty: 1,
      quarantine_qty: 0,
      owned_qty: 15,
      cost_value_inr: 40500
    },
    {
      product_passport_id: "DEMO-PP-0080",
      item_id: "DEMO-ITM-0080",
      purchase_supplier_id: "DEMO-SUP-0009",
      received_on: "2026-08-25",
      age_days: 28,
      locations: {
        "LOC-MAIN": 8
      },
      external_workers: {},
      internal_available_qty: 8,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 8,
      cost_value_inr: 19200
    },
    {
      product_passport_id: "DEMO-PP-0081",
      item_id: "DEMO-ITM-0081",
      purchase_supplier_id: "DEMO-SUP-0004",
      received_on: "2026-08-08",
      age_days: 45,
      locations: {
        "LOC-MAIN": 9
      },
      external_workers: {},
      internal_available_qty: 9,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 9,
      cost_value_inr: 18e3
    },
    {
      product_passport_id: "DEMO-PP-0082",
      item_id: "DEMO-ITM-0082",
      purchase_supplier_id: "DEMO-SUP-0008",
      received_on: "2026-08-04",
      age_days: 49,
      locations: {
        "LOC-MAIN": 9,
        "LOC-DISPLAY": 4
      },
      external_workers: {},
      internal_available_qty: 13,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 13,
      cost_value_inr: 227500
    },
    {
      product_passport_id: "DEMO-PP-0083",
      item_id: "DEMO-ITM-0083",
      purchase_supplier_id: "DEMO-SUP-0006",
      received_on: "2026-08-21",
      age_days: 32,
      locations: {
        "LOC-MAIN": 4
      },
      external_workers: {
        "DEMO-WRK-0006": 1
      },
      internal_available_qty: 4,
      external_worker_qty: 1,
      quarantine_qty: 0,
      owned_qty: 5,
      cost_value_inr: 145e3
    },
    {
      product_passport_id: "DEMO-PP-0084",
      item_id: "DEMO-ITM-0084",
      purchase_supplier_id: "DEMO-SUP-0006",
      received_on: "2026-09-06",
      age_days: 16,
      locations: {
        "LOC-MAIN": 7
      },
      external_workers: {},
      internal_available_qty: 7,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 7,
      cost_value_inr: 30100
    },
    {
      product_passport_id: "DEMO-PP-0085",
      item_id: "DEMO-ITM-0085",
      purchase_supplier_id: "DEMO-SUP-0010",
      received_on: "2026-08-19",
      age_days: 34,
      locations: {
        "LOC-MAIN": 12,
        "LOC-STORE": 3
      },
      external_workers: {},
      internal_available_qty: 15,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 15,
      cost_value_inr: 40500
    },
    {
      product_passport_id: "DEMO-PP-0086",
      item_id: "DEMO-ITM-0086",
      purchase_supplier_id: "DEMO-SUP-0009",
      received_on: "2026-07-11",
      age_days: 73,
      locations: {},
      external_workers: {},
      internal_available_qty: 0,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 0,
      cost_value_inr: 0
    },
    {
      product_passport_id: "DEMO-PP-0087",
      item_id: "DEMO-ITM-0087",
      purchase_supplier_id: "DEMO-SUP-0002",
      received_on: "2026-08-11",
      age_days: 42,
      locations: {
        "LOC-MAIN": 11
      },
      external_workers: {},
      internal_available_qty: 11,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 11,
      cost_value_inr: 231e3
    },
    {
      product_passport_id: "DEMO-PP-0088",
      item_id: "DEMO-ITM-0088",
      purchase_supplier_id: "DEMO-SUP-0006",
      received_on: "2026-07-28",
      age_days: 56,
      locations: {},
      external_workers: {
        "DEMO-WRK-0001": 1
      },
      internal_available_qty: 0,
      external_worker_qty: 1,
      quarantine_qty: 0,
      owned_qty: 1,
      cost_value_inr: 4100
    },
    {
      product_passport_id: "DEMO-PP-0089",
      item_id: "DEMO-ITM-0089",
      purchase_supplier_id: "DEMO-SUP-0007",
      received_on: "2026-05-05",
      age_days: 140,
      locations: {
        "LOC-MAIN": 2
      },
      external_workers: {},
      internal_available_qty: 2,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 2,
      cost_value_inr: 35e3
    },
    {
      product_passport_id: "DEMO-PP-0090",
      item_id: "DEMO-ITM-0090",
      purchase_supplier_id: "DEMO-SUP-0010",
      received_on: "2026-05-31",
      age_days: 114,
      locations: {
        "LOC-MAIN": 5
      },
      external_workers: {},
      internal_available_qty: 5,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 5,
      cost_value_inr: 9500
    },
    {
      product_passport_id: "DEMO-PP-0091",
      item_id: "DEMO-ITM-0091",
      purchase_supplier_id: "DEMO-SUP-0002",
      received_on: "2026-07-27",
      age_days: 57,
      locations: {
        "LOC-MAIN": 9,
        "LOC-DISPLAY": 1
      },
      external_workers: {},
      internal_available_qty: 10,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 10,
      cost_value_inr: 275e3
    },
    {
      product_passport_id: "DEMO-PP-0092",
      item_id: "DEMO-ITM-0092",
      purchase_supplier_id: "DEMO-SUP-0007",
      received_on: "2026-06-28",
      age_days: 86,
      locations: {
        "LOC-MAIN": 7
      },
      external_workers: {
        "DEMO-WRK-0004": 3
      },
      internal_available_qty: 7,
      external_worker_qty: 3,
      quarantine_qty: 0,
      owned_qty: 10,
      cost_value_inr: 84e3
    },
    {
      product_passport_id: "DEMO-PP-0093",
      item_id: "DEMO-ITM-0093",
      purchase_supplier_id: "DEMO-SUP-0007",
      received_on: "2026-09-18",
      age_days: 4,
      locations: {
        "LOC-MAIN": 26
      },
      external_workers: {},
      internal_available_qty: 26,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 26,
      cost_value_inr: 67600
    },
    {
      product_passport_id: "DEMO-PP-0094",
      item_id: "DEMO-ITM-0094",
      purchase_supplier_id: "DEMO-SUP-0006",
      received_on: "2026-09-01",
      age_days: 21,
      locations: {
        "LOC-MAIN": 6,
        "LOC-STORE": 3
      },
      external_workers: {},
      internal_available_qty: 9,
      external_worker_qty: 0,
      quarantine_qty: 0,
      owned_qty: 9,
      cost_value_inr: 18900
    }
  ],
  customer_requests: [
    {
      id: "DEMO-REQ-0001",
      customer_id: "DEMO-CUS-0002",
      requested_on: "2026-09-12",
      request: "Pastel green lehenga below \u20B945,000",
      note: "No matching size during visit",
      status: "open",
      source: "synthetic_manual_note",
      is_synthetic: true
    },
    {
      id: "DEMO-REQ-0002",
      customer_id: "DEMO-CUS-0003",
      requested_on: "2026-09-18",
      request: "Lightweight ivory saree",
      note: "Preferred lighter fabric",
      status: "open",
      source: "synthetic_manual_note",
      is_synthetic: true
    },
    {
      id: "DEMO-REQ-0003",
      customer_id: "DEMO-CUS-0004",
      requested_on: "2026-09-18",
      request: "Maroon festive dupatta",
      note: "Requested matching dupatta",
      status: "open",
      source: "synthetic_manual_note",
      is_synthetic: true
    },
    {
      id: "DEMO-REQ-0004",
      customer_id: "DEMO-CUS-0005",
      requested_on: "2026-09-10",
      request: "Blouse size XL in gold",
      note: "Size unavailable",
      status: "open",
      source: "synthetic_manual_note",
      is_synthetic: true
    },
    {
      id: "DEMO-REQ-0005",
      customer_id: "DEMO-CUS-0006",
      requested_on: "2026-09-10",
      request: "Blue Chanderi saree",
      note: "Asked to be contacted when restocked",
      status: "open",
      source: "synthetic_manual_note",
      is_synthetic: true
    }
  ],
  ai_projects: [
    {
      id: "DEMO-PRJ-0001",
      name: "Wedding season planning",
      description: "Compare existing stock with recorded sales and lead times.",
      is_synthetic: true
    },
    {
      id: "DEMO-PRJ-0002",
      name: "Production follow-ups",
      description: "Review open jobs and their due dates.",
      is_synthetic: true
    }
  ],
  ai_conversations: [
    {
      id: "DEMO-CHAT-0002",
      project_id: "DEMO-PRJ-0001",
      title: "Ageing bridal inventory",
      created_at: "2026-09-20",
      messages: [
        {
          role: "user",
          content: "Which bridal products are older than 90 days?",
          created_at: "2026-09-20"
        }
      ]
    },
    {
      id: "DEMO-CHAT-0003",
      project_id: "DEMO-PRJ-0001",
      title: "Buying review",
      created_at: "2026-09-21",
      messages: [
        {
          role: "user",
          content: "How did August purchasing compare with September sales?",
          created_at: "2026-09-21"
        }
      ]
    },
    {
      id: "DEMO-CHAT-0004",
      project_id: "DEMO-PRJ-0002",
      title: "Jobs overdue",
      created_at: "2026-09-22",
      messages: [
        {
          role: "user",
          content: "Which jobs are overdue right now?",
          created_at: "2026-09-22"
        }
      ]
    },
    {
      id: "DEMO-CHAT-0005",
      project_id: null,
      title: "Customer follow-up",
      created_at: "2026-09-17",
      messages: [
        {
          role: "user",
          content: "Which customers have not bought anything in 60 days?",
          created_at: "2026-09-17"
        }
      ]
    },
    {
      id: "DEMO-CHAT-0006",
      project_id: null,
      title: "Supplier stock exposure",
      created_at: "2026-09-18",
      messages: [
        {
          role: "user",
          content: "How much current inventory came from Rajesh Textiles?",
          created_at: "2026-09-18"
        }
      ]
    }
  ],
  manifest: {
    as_of: "2026-09-22",
    business_id: "demo-palki-2026",
    synthetic: true,
    counts: {
      locations: 4,
      purchase_suppliers: 10,
      external_workers: 8,
      customers: 60,
      item_masters: 94,
      product_passports: 94,
      purchase_invoices: 36,
      godown_transfers: 31,
      job_issues: 38,
      job_receives: 18,
      sales_invoices: 93,
      purchase_returns: 7,
      sales_returns: 9,
      inventory_movements: 372,
      customer_requests: 5,
      chat_projects: 2,
      chat_conversations: 5
    },
    expected_owner_metrics: {
      total_owned_inventory_value_inr: 7859500,
      owned_inventory_units: 831,
      inventory_ageing_90d_value_inr: 2025200,
      inventory_ageing_90d_batch_count: 33,
      open_job_count: 25,
      overdue_job_count: 8,
      due_next_7_days_count: 9,
      items_with_external_workers: 39,
      sales_this_month_inr: 1855543,
      sales_today_inr: 254219,
      customers_with_completed_sales: 34,
      sales_invoices: 93,
      supplier_ageing_value_inr: {
        "DEMO-SUP-0004": 38e4,
        "DEMO-SUP-0010": 281600,
        "DEMO-SUP-0001": 123800,
        "DEMO-SUP-0005": 95100,
        "DEMO-SUP-0002": 53300,
        "DEMO-SUP-0007": 174200,
        "DEMO-SUP-0003": 173300,
        "DEMO-SUP-0008": 453500,
        "DEMO-SUP-0009": 98900,
        "DEMO-SUP-0006": 191500
      },
      inventory_value_by_category_inr: {
        Dupatta: 330300,
        Blouse: 189400,
        Lehenga: 4842900,
        Kurta: 391400,
        Saree: 1826700,
        Fabric: 278800
      }
    }
  }
};

// lib/demo/map-synthetic-demo.ts
var AS_OF = `${SYNTHETIC_DEMO_AS_OF}T12:00:00.000Z`;
function locType(raw) {
  if (raw === "godown") return "godown";
  if (raw === "store") return "shop_floor";
  if (raw === "display") return "display";
  if (raw === "quarantine") return "other";
  return "other";
}
function workTypeToParty(primary) {
  const t = primary.toLowerCase();
  if (t.includes("dye")) return "dyer";
  if (t.includes("stitch") || t.includes("tailor") || t.includes("blouse")) return "tailor";
  if (t.includes("finish")) return "finisher";
  if (t.includes("embroid") || t.includes("zari") || t.includes("karigar")) return "karigar";
  return "jobber";
}
function workTypeToStage(work) {
  const t = work.toLowerCase();
  if (t.includes("dye")) return "dyer";
  if (t.includes("stitch") || t.includes("tailor")) return "tailor";
  if (t.includes("finish")) return "finishing";
  if (t.includes("qc")) return "qc";
  return "karigar";
}
function mapMovementType(event) {
  switch (event) {
    case "purchase_receipt":
      return "inward";
    case "godown_transfer":
      return "transfer";
    case "job_issue":
      return "job_issue";
    case "job_receive":
      return "job_receive";
    case "sale":
      return "sale";
    case "sales_return":
      return "return";
    case "purchase_return":
      return "return";
    default:
      return "adjustment";
  }
}
function jobStatus(raw, outstanding) {
  if (raw === "completed" || outstanding <= 0) return "completed";
  if (raw === "partial" || raw === "in_progress") return "in_progress";
  return "in_progress";
}
function buildSyntheticDemoBundle(source = satvaseekr_synthetic_demo_default) {
  assertSyntheticDemoTenant(source.business?.id || SYNTHETIC_DEMO_BUSINESS_ID, "buildSyntheticDemoBundle");
  if (!source.business?.is_demo) {
    throw new Error("Fixture business.is_demo must be true");
  }
  const businessGroup = {
    id: SYNTHETIC_DEMO_BUSINESS_ID,
    name: source.business.name,
    business_type: "synthetic demo retail + production",
    created_at: AS_OF,
    is_demo: true,
    description: source.business.description
  };
  const companyEntities = [
    {
      id: SYNTHETIC_DEMO_ENTITY_ID,
      name: "Demo Main Store",
      legal_name: source.business.name,
      entity_type: "retail",
      gstin: null,
      owner_user_id: "u-owner",
      parent_group_id: SYNTHETIC_DEMO_BUSINESS_ID,
      created_at: AS_OF
    }
  ];
  const locations = source.locations.map((loc) => ({
    id: loc.id,
    company_entity_id: SYNTHETIC_DEMO_ENTITY_ID,
    name: loc.name,
    location_type: locType(loc.type)
  }));
  const users = [
    {
      id: "u-owner",
      name: "Demo Owner",
      phone: "9000000099",
      email: "demo-owner@satvaseekr.local",
      role: "owner",
      default_company_entity_id: SYNTHETIC_DEMO_ENTITY_ID,
      created_at: AS_OF
    }
  ];
  const entityAccess = [
    {
      id: `access-${SYNTHETIC_DEMO_ENTITY_ID}-u-owner`,
      user_id: "u-owner",
      company_entity_id: SYNTHETIC_DEMO_ENTITY_ID,
      permissions: { view: true, edit: true, approve: true }
    }
  ];
  const parties = [
    ...source.suppliers.map((s) => ({
      id: s.id,
      name: s.name,
      party_type: "supplier",
      phone: null,
      location: s.city,
      notes: "Synthetic purchase supplier",
      created_at: AS_OF,
      supplier_code: s.supplier_code,
      metadata: { is_synthetic: true, entity_role: s.entity_role }
    })),
    ...source.external_workers.map((w) => ({
      id: w.id,
      name: w.name,
      party_type: workTypeToParty(w.primary_work),
      phone: null,
      location: null,
      notes: `Synthetic external worker \xB7 ${w.primary_work}`,
      created_at: AS_OF,
      metadata: { is_synthetic: true, entity_role: w.entity_role, primary_work: w.primary_work }
    })),
    ...source.customers.map((c) => ({
      id: c.id,
      name: c.name,
      party_type: "customer",
      phone: null,
      location: null,
      notes: "Synthetic customer",
      created_at: AS_OF,
      metadata: { is_synthetic: true }
    }))
  ];
  const itemById = new Map(source.item_master.map((i) => [i.id, i]));
  const itemMasters = source.item_master.map((item) => ({
    id: item.id,
    business_id: SYNTHETIC_DEMO_BUSINESS_ID,
    item_name: item.name,
    business_item_code: item.internal_code,
    barcode: item.internal_code,
    item_type: item.category.toLowerCase(),
    inventory_class: item.category.toLowerCase() === "fabric" ? "raw" : "finished",
    category: item.category,
    supplier_id: item.supplier_id,
    supplier_name: source.suppliers.find((s) => s.id === item.supplier_id)?.name || null,
    supplier_item_code: item.supplier_item_code,
    default_unit: item.unit,
    default_rate: item.purchase_rate_inr,
    last_purchase_rate: item.purchase_rate_inr,
    cost_rate: item.purchase_rate_inr,
    sale_rate: item.suggested_sale_rate_inr,
    retail_rate: item.suggested_sale_rate_inr,
    current_stock_quantity: null,
    reorderable: true,
    fabric: item.material,
    colour: item.color,
    style: item.design_style,
    status: "active",
    notes: "Synthetic demo item master",
    created_at: AS_OF,
    updated_at: AS_OF
  }));
  const products = source.product_passports.map((pp) => {
    const item = itemById.get(pp.item_id);
    return {
      id: pp.id,
      title: item.name,
      product_type: item.category.toLowerCase(),
      category: item.category,
      status: "in_stock",
      origin_entity_id: SYNTHETIC_DEMO_ENTITY_ID,
      current_entity_id: SYNTHETIC_DEMO_ENTITY_ID,
      current_location_id: pp.initial_location_id,
      item_master_id: item.id,
      business_product_code: item.internal_code,
      barcode: item.internal_code,
      barcode_value: item.internal_code,
      supplier_id: pp.purchase_supplier_id,
      supplier_item_code: item.supplier_item_code,
      supplier_item_description: item.name,
      supplier_code: source.suppliers.find((s) => s.id === pp.purchase_supplier_id)?.supplier_code || null,
      code_generation_status: "generated",
      created_at: `${pp.received_on}T10:00:00.000Z`,
      updated_at: AS_OF,
      color_note: item.color,
      price_band: "demo",
      qr_payload: `/products/${pp.id}?source=scan`
    };
  });
  const productVersions = products.map((product) => {
    const snap = source.inventory_snapshot.find((s) => s.product_passport_id === product.id);
    return {
      id: `ver-${product.id}-1`,
      product_passport_id: product.id,
      version_number: 1,
      stage: "ready_for_sale",
      name: product.title,
      quantity: snap?.owned_qty || 0,
      unit: "pcs",
      original_quantity: snap?.owned_qty || 0,
      available_quantity: snap?.internal_available_qty || 0,
      issued_quantity: snap?.external_worker_qty || 0,
      created_at: product.created_at,
      created_by: "u-owner",
      notes: "Synthetic demo passport version"
    };
  });
  const inventoryUnits = [];
  for (const snap of source.inventory_snapshot) {
    const item = itemById.get(snap.item_id);
    const rate = item?.purchase_rate_inr || 0;
    for (const [locationId, qty] of Object.entries(snap.locations || {})) {
      if (!qty) continue;
      inventoryUnits.push({
        id: `unit-${snap.product_passport_id}-${locationId}`,
        product_id: snap.product_passport_id,
        company_entity_id: SYNTHETIC_DEMO_ENTITY_ID,
        location_id: locationId,
        sku: item?.internal_code || snap.product_passport_id,
        quantity: qty,
        status: "in_stock",
        cost_price: rate,
        selling_price: item?.suggested_sale_rate_inr || rate,
        received_date: snap.received_on,
        created_at: `${snap.received_on}T10:00:00.000Z`
      });
    }
    for (const [workerId, qty] of Object.entries(snap.external_workers || {})) {
      if (!qty) continue;
      inventoryUnits.push({
        id: `unit-${snap.product_passport_id}-ext-${workerId}`,
        product_id: snap.product_passport_id,
        company_entity_id: SYNTHETIC_DEMO_ENTITY_ID,
        location_id: "LOC-MAIN",
        sku: item?.internal_code || snap.product_passport_id,
        quantity: qty,
        status: "in_production",
        cost_price: rate,
        selling_price: item?.suggested_sale_rate_inr || rate,
        received_date: snap.received_on,
        created_at: `${snap.received_on}T10:00:00.000Z`
      });
    }
  }
  const purchases = [];
  const purchaseLines = [];
  for (const pur of source.purchase_entries) {
    if (pur.status !== "finalized" && pur.status !== "submitted") continue;
    let subtotal = 0;
    let tax = 0;
    for (const line of pur.lines) {
      const lineSub = line.quantity * line.rate_inr;
      const lineTax = lineSub * (Number(line.tax_percent_demo || 0) / 100);
      subtotal += lineSub;
      tax += lineTax;
      purchaseLines.push({
        id: `${pur.id}-${line.product_passport_id}`,
        purchase_entry_id: pur.id,
        product_id: line.product_passport_id,
        item_master_id: line.item_id,
        raw_description: itemById.get(line.item_id)?.name || line.supplier_item_code,
        normalized_description: itemById.get(line.item_id)?.name || line.supplier_item_code,
        supplier_item_code: line.supplier_item_code,
        mapped_product_passport_id: line.product_passport_id,
        quantity: line.quantity,
        unit: line.unit,
        rate: line.rate_inr,
        gst_rate: line.tax_percent_demo,
        line_total: lineSub + lineTax,
        is_new_product: false
      });
    }
    purchases.push({
      id: pur.id,
      company_entity_id: SYNTHETIC_DEMO_ENTITY_ID,
      supplier_id: pur.supplier_id,
      invoice_number: pur.supplier_invoice_number,
      invoice_date: pur.invoice_date,
      gstin_supplier: null,
      gstin_buyer: null,
      hsn_summary: {},
      subtotal: Math.round(subtotal),
      tax_total: Math.round(tax),
      total: Math.round(subtotal + tax),
      status: "confirmed",
      source_media_id: null,
      raw_ocr_payload: { source: "manual_demo_fixture", document_id: pur.document_id },
      created_by: "u-owner",
      created_at: `${pur.invoice_date}T11:00:00.000Z`
    });
  }
  const saleEntries = [];
  const saleLines = [];
  for (const sale of source.sales_invoices) {
    if (sale.status !== "finalized" && sale.status !== "submitted") continue;
    const taxTotal = sale.lines.reduce((sum, line) => sum + (Number(line.tax_inr) || 0), 0);
    const subtotal = sale.lines.reduce((sum, line) => sum + (Number(line.net_before_tax_inr) || 0), 0);
    saleEntries.push({
      id: sale.id,
      company_entity_id: SYNTHETIC_DEMO_ENTITY_ID,
      customer_id: sale.customer_id,
      customer_passport_id: `cp-${sale.customer_id}`,
      salesperson_id: "u-owner",
      invoice_number: sale.id,
      sale_date: sale.invoice_date,
      subtotal,
      discount_total: 0,
      tax_total: taxTotal,
      total: sale.grand_total_inr,
      status: "confirmed",
      payment_mode: sale.payment_mode,
      payment_amount: sale.payment_status === "paid" ? sale.grand_total_inr : null,
      created_at: `${sale.invoice_date}T15:00:00.000Z`
    });
    sale.lines.forEach((line, index) => {
      saleLines.push({
        id: `${sale.id}-L${index + 1}`,
        sale_entry_id: sale.id,
        product_id: line.product_passport_id,
        quantity: line.quantity,
        selling_price: line.unit_sale_rate_inr,
        discount: 0,
        gst_rate: line.tax_percent_demo,
        line_total: line.net_before_tax_inr + line.tax_inr
      });
    });
  }
  const jobs = [];
  const jobIssueSlips = [];
  for (const job of source.job_issues) {
    const status = jobStatus(job.status, job.outstanding_qty);
    jobs.push({
      id: job.id,
      product_id: job.product_passport_id,
      stage: workTypeToStage(job.work_type),
      assigned_party_id: job.worker_id,
      instructions_text: job.work_type,
      due_date: job.due_on,
      status,
      quoted_rate: null,
      agreed_rate: null,
      created_by: "u-owner",
      created_at: `${job.issued_on}T09:00:00.000Z`,
      completed_at: status === "completed" ? `${job.due_on}T18:00:00.000Z` : null
    });
    jobIssueSlips.push({
      id: `jis-${job.id}`,
      job_id: job.id,
      slip_number: job.id,
      issued_to_party_id: job.worker_id,
      product_id: job.product_passport_id,
      quantity: job.issued_qty,
      instructions: job.work_type,
      expected_return_date: job.due_on,
      issued_by: "u-owner",
      issue_date: job.issued_on,
      created_at: `${job.issued_on}T09:00:00.000Z`,
      work_type: job.work_type
    });
  }
  const jobReceives = source.job_receives.map((recv) => ({
    id: recv.id,
    job_issue_id: recv.job_issue_id,
    received_by_person_id: "person-u-owner-demo",
    received_date: recv.received_on,
    status: "received",
    created_at: `${recv.received_on}T16:00:00.000Z`
  }));
  const movements = source.inventory_movements.map((mov) => ({
    id: mov.id,
    product_id: mov.product_passport_id,
    from_entity_id: mov.source ? SYNTHETIC_DEMO_ENTITY_ID : null,
    to_entity_id: mov.destination ? SYNTHETIC_DEMO_ENTITY_ID : null,
    from_location_id: mov.source || null,
    to_location_id: mov.destination || null,
    movement_type: mapMovementType(mov.event_type),
    quantity: mov.quantity,
    reason: mov.notes || mov.event_type,
    authorized_by: "u-owner",
    related_document_id: mov.transaction_id,
    created_at: `${mov.date}T12:00:00.000Z`
  }));
  const customerPassports = source.customers.map((c) => ({
    id: `cp-${c.id}`,
    customer_id: c.id,
    business_group_id: SYNTHETIC_DEMO_BUSINESS_ID,
    display_name: c.name,
    primary_phone: null,
    status: "active",
    otp_verified_at: null,
    preferred_budget_min: null,
    preferred_budget_max: null,
    preferred_categories: [],
    preferred_colours: [],
    preferred_fabrics: [],
    preferred_occasions: [],
    fit_notes: null,
    style_notes: null,
    internal_notes: "Synthetic demo customer",
    created_at: AS_OF,
    updated_at: AS_OF
  }));
  const purchaseReturns = source.purchase_returns.filter((r) => r.status === "finalized" || r.status === "submitted").map((r) => ({
    id: r.id,
    purchase_entry_id: r.original_purchase_id,
    product_id: r.product_passport_id,
    supplier_id: r.supplier_id,
    quantity: r.quantity,
    unit: "pcs",
    reason: r.reason,
    status: "posted",
    total_amount: 0,
    created_at: `${r.return_date}T12:00:00.000Z`
  }));
  const salesReturns = source.sales_returns.filter((r) => r.status === "finalized" || r.status === "submitted").map((r) => ({
    id: r.id,
    sale_id: r.original_sale_id,
    product_id: r.product_passport_id,
    customer_id: r.customer_id,
    customer_passport_id: `cp-${r.customer_id}`,
    reason: r.return_reason,
    condition: r.condition,
    refund_amount: 0,
    status: "posted",
    created_at: `${r.return_date}T12:00:00.000Z`
  }));
  const personProfiles = [
    {
      id: "person-u-owner-demo",
      linked_user_id: "u-owner",
      linked_external_party_id: null,
      business_group_id: SYNTHETIC_DEMO_BUSINESS_ID,
      name: "Demo Owner",
      photo_url: null,
      phone: "9000000099",
      email: "demo-owner@satvaseekr.local",
      profile_type: "internal_user",
      role_label: "owner",
      role_category: "owner",
      role_preset: "owner",
      entity_id: SYNTHETIC_DEMO_ENTITY_ID,
      access_level: "full",
      status: "active",
      joined_or_added_date: SYNTHETIC_DEMO_AS_OF,
      notes: "Synthetic demo owner",
      payment_terms: null,
      metadata: { is_synthetic: true },
      created_at: AS_OF,
      updated_at: AS_OF
    }
  ];
  return {
    businessGroup,
    companyEntities,
    locations,
    analyticsAsOf: AS_OF,
    manifest: source.manifest,
    users,
    entityAccess,
    parties,
    products,
    itemMasters,
    productVersions,
    inventoryUnits,
    movements,
    purchases,
    purchaseLines,
    saleEntries,
    saleLines,
    jobs,
    jobIssueSlips,
    jobReceives,
    customerPassports,
    purchaseReturns,
    salesReturns,
    personProfiles,
    media: [],
    components: [],
    qcRecords: [],
    accounting: [],
    activeUserId: "u-owner",
    activeEntityId: SYNTHETIC_DEMO_ENTITY_ID
  };
}

// satvaseekr_demo_seed/demo_manifest.json
var demo_manifest_default = {
  as_of: "2026-09-22",
  business_id: "demo-palki-2026",
  synthetic: true,
  counts: {
    locations: 4,
    purchase_suppliers: 10,
    external_workers: 8,
    customers: 60,
    item_masters: 94,
    product_passports: 94,
    purchase_invoices: 36,
    godown_transfers: 31,
    job_issues: 38,
    job_receives: 18,
    sales_invoices: 93,
    purchase_returns: 7,
    sales_returns: 9,
    inventory_movements: 372,
    customer_requests: 5,
    chat_projects: 2,
    chat_conversations: 5
  },
  expected_owner_metrics: {
    total_owned_inventory_value_inr: 7859500,
    owned_inventory_units: 831,
    inventory_ageing_90d_value_inr: 2025200,
    inventory_ageing_90d_batch_count: 33,
    open_job_count: 25,
    overdue_job_count: 8,
    due_next_7_days_count: 9,
    items_with_external_workers: 39,
    sales_this_month_inr: 1855543,
    sales_today_inr: 254219,
    customers_with_completed_sales: 34,
    sales_invoices: 93,
    supplier_ageing_value_inr: {
      "DEMO-SUP-0004": 38e4,
      "DEMO-SUP-0010": 281600,
      "DEMO-SUP-0001": 123800,
      "DEMO-SUP-0005": 95100,
      "DEMO-SUP-0002": 53300,
      "DEMO-SUP-0007": 174200,
      "DEMO-SUP-0003": 173300,
      "DEMO-SUP-0008": 453500,
      "DEMO-SUP-0009": 98900,
      "DEMO-SUP-0006": 191500
    },
    inventory_value_by_category_inr: {
      Dupatta: 330300,
      Blouse: 189400,
      Lehenga: 4842900,
      Kurta: 391400,
      Saree: 1826700,
      Fabric: 278800
    }
  }
};

// scripts/validate-demo-oracle.ts
function toInput(bundle) {
  return {
    businessId: bundle.businessGroup.id,
    products: bundle.products || [],
    inventoryUnits: bundle.inventoryUnits || [],
    movements: bundle.movements || [],
    itemMasters: bundle.itemMasters || [],
    parties: bundle.parties || [],
    saleEntries: bundle.saleEntries || [],
    saleLines: bundle.saleLines || [],
    purchases: bundle.purchases || [],
    purchaseLines: bundle.purchaseLines || [],
    jobs: bundle.jobs || [],
    jobIssueSlips: bundle.jobIssueSlips || [],
    customerPassports: bundle.customerPassports || [],
    asOf: new Date(bundle.analyticsAsOf)
  };
}
function report(label, expected, actual, tol = 1) {
  const ok = Math.abs(expected - actual) <= tol;
  const mark = ok ? "OK" : "DIFF";
  console.log(`  [${mark}] ${label}: expected=${expected} actual=${actual}`);
  return ok;
}
function main() {
  console.log("Synthetic demo oracle validation");
  console.log(`  business=${SYNTHETIC_DEMO_BUSINESS_ID} as_of=${SYNTHETIC_DEMO_AS_OF}`);
  const bundle = buildSyntheticDemoBundle();
  import_strict.default.equal(bundle.businessGroup.id, SYNTHETIC_DEMO_BUSINESS_ID);
  import_strict.default.equal(bundle.businessGroup.is_demo, true);
  import_strict.default.equal(bundle.locations.length, demo_manifest_default.counts.locations);
  import_strict.default.equal(bundle.parties?.filter((p) => p.party_type === "supplier").length, demo_manifest_default.counts.purchase_suppliers);
  import_strict.default.equal(
    bundle.parties?.filter((p) => p.metadata?.entity_role === "external_worker" || (p.notes || "").includes("external worker")).length,
    demo_manifest_default.counts.external_workers
  );
  import_strict.default.equal(bundle.parties?.filter((p) => p.party_type === "customer").length, demo_manifest_default.counts.customers);
  import_strict.default.equal(bundle.itemMasters?.length, demo_manifest_default.counts.item_masters);
  import_strict.default.equal(bundle.products?.length, demo_manifest_default.counts.product_passports);
  import_strict.default.equal(bundle.purchases?.length, demo_manifest_default.counts.purchase_invoices);
  import_strict.default.equal(bundle.jobs?.length, demo_manifest_default.counts.job_issues);
  import_strict.default.equal(bundle.saleEntries?.length, demo_manifest_default.counts.sales_invoices);
  import_strict.default.equal(bundle.movements?.length, demo_manifest_default.counts.inventory_movements);
  const input = toInput(bundle);
  const inventory = getInventorySummary(input);
  const ageing = getInventoryAgeing(input, 90);
  const production = getProductionSummary(input);
  const sales = getSalesSummary(input);
  const customers = getCustomerSummary(input);
  const expected = demo_manifest_default.expected_owner_metrics;
  console.log("\nOwner metrics vs demo_manifest.json:");
  const checks = [
    report("total_owned_inventory_value_inr", expected.total_owned_inventory_value_inr, Math.round(inventory.totalValue)),
    report("owned_inventory_units", expected.owned_inventory_units, inventory.totalUnits),
    report("inventory_ageing_90d_value_inr", expected.inventory_ageing_90d_value_inr, Math.round(ageing.totalValue)),
    report("inventory_ageing_90d_batch_count", expected.inventory_ageing_90d_batch_count, ageing.productCount),
    report("open_job_count", expected.open_job_count, production.openJobs),
    report("overdue_job_count", expected.overdue_job_count, production.overdueJobs),
    report("due_next_7_days_count", expected.due_next_7_days_count, production.dueThisWeek),
    report("items_with_external_workers", expected.items_with_external_workers, production.itemsOutside),
    report("sales_this_month_inr", expected.sales_this_month_inr, Math.round(sales.monthTotal)),
    report("sales_today_inr", expected.sales_today_inr, Math.round(sales.todayTotal)),
    report("customers_with_completed_sales", expected.customers_with_completed_sales, customers.topByValue.length),
    report("sales_invoices", expected.sales_invoices, (bundle.saleEntries || []).length)
  ];
  console.log("\nCategory inventory value:");
  for (const [name, value] of Object.entries(expected.inventory_value_by_category_inr)) {
    const row = inventory.byCategory.find((c) => c.name === name);
    report(`category:${name}`, value, Math.round(row?.value || 0));
  }
  const failed = checks.filter((ok) => !ok).length;
  if (failed) {
    console.error(`
${failed} metric check(s) differed from oracle \u2014 see DIFF lines above.`);
    process.exitCode = 1;
  } else {
    console.log("\nAll primary Owner metrics match the oracle.");
  }
}
main();

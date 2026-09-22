/**
 * Isolated Owner analytics demo overlay.
 * Used only when live inventory cannot yet demonstrate ageing drill-downs.
 * Never hard-code analytical claims in UI components — derive via OwnerAnalyticsService.
 */
import type * as T from "@/lib/os-types";
import type { OwnerAnalyticsInput } from "@/lib/owner/analytics";

const DEMO_FLAG = "satvaseekr-owner-demo-overlay";

export function isOwnerDemoOverlayEnabled() {
  if (typeof process !== "undefined" && process.env.NEXT_PUBLIC_OWNER_ANALYTICS_DEMO === "0") {
    return false;
  }
  if (typeof process !== "undefined" && process.env.NEXT_PUBLIC_OWNER_ANALYTICS_DEMO === "1") {
    return true;
  }
  // Demonstration data is opt-in; sparse business records must stay sparse.
  return false;
}

type DemoSku = {
  id: string;
  title: string;
  category: string;
  colour: string;
  fabric: string;
  supplierId: string;
  qty: number;
  rate: number;
  daysAgo: number;
};

const DEMO_SKUS: DemoSku[] = [
  { id: "demo-own-maroon-chanderi", title: "Maroon Chanderi Saree", category: "saree", colour: "Maroon", fabric: "Chanderi", supplierId: "party-supplier", qty: 12, rate: 4500, daysAgo: 120 },
  { id: "demo-own-brown-dupatta", title: "Brown Silk Dupatta", category: "dupatta", colour: "Brown", fabric: "Silk", supplierId: "party-supplier", qty: 8, rate: 3000, daysAgo: 110 },
  { id: "demo-own-navy-saree", title: "Navy Banarasi Saree", category: "saree", colour: "Navy", fabric: "Banarasi", supplierId: "party-supplier", qty: 10, rate: 6200, daysAgo: 105 },
  { id: "demo-own-wine-saree", title: "Wine Organza Saree", category: "saree", colour: "Wine", fabric: "Organza", supplierId: "party-supplier", qty: 7, rate: 5100, daysAgo: 98 },
  { id: "demo-own-black-blouse", title: "Black Embroidered Blouse", category: "blouse", colour: "Black", fabric: "Silk", supplierId: "party-tailor", qty: 15, rate: 1800, daysAgo: 95 },
  { id: "demo-own-dark-green-saree", title: "Dark Green Soft Silk", category: "saree", colour: "Dark green", fabric: "Soft silk", supplierId: "party-supplier", qty: 9, rate: 4800, daysAgo: 130 },
  { id: "demo-own-charcoal-dupatta", title: "Charcoal Tissue Dupatta", category: "dupatta", colour: "Charcoal", fabric: "Tissue", supplierId: "party-supplier", qty: 11, rate: 2200, daysAgo: 100 },
  { id: "demo-own-fabric-maroon", title: "Maroon Raw Silk Fabric", category: "fabric", colour: "Maroon", fabric: "Raw silk", supplierId: "party-supplier", qty: 42, rate: 850, daysAgo: 115 },
  { id: "demo-own-pastel-blue", title: "Pastel Blue Chanderi", category: "saree", colour: "Pastel blue", fabric: "Chanderi", supplierId: "party-supplier", qty: 4, rate: 4600, daysAgo: 28 },
  { id: "demo-own-ivory-organza", title: "Ivory Organza Saree", category: "saree", colour: "Ivory", fabric: "Organza", supplierId: "party-karigar", qty: 5, rate: 5400, daysAgo: 22 },
  { id: "demo-own-peach-dupatta", title: "Peach Georgette Dupatta", category: "dupatta", colour: "Peach", fabric: "Georgette", supplierId: "party-supplier", qty: 14, rate: 1600, daysAgo: 18 },
  { id: "demo-own-lilac-blouse", title: "Lilac Soft Blouse", category: "blouse", colour: "Lilac", fabric: "Cotton silk", supplierId: "party-tailor", qty: 10, rate: 1400, daysAgo: 15 },
];

function daysAgoIso(days: number, asOf = new Date()) {
  return new Date(asOf.getTime() - days * 86_400_000).toISOString();
}

/** Build synthetic records tagged for Owner demo analytics. */
export function seedOwnerAnalyticsDemoData(asOf = new Date()): Pick<
  OwnerAnalyticsInput,
  "products" | "inventoryUnits" | "itemMasters" | "movements" | "saleEntries" | "saleLines" | "jobs" | "jobIssueSlips" | "parties" | "purchases" | "purchaseLines" | "customerPassports" | "media"
> {
  const products: T.Product[] = [];
  const inventoryUnits: T.InventoryUnit[] = [];
  const itemMasters: T.ItemMaster[] = [];
  const movements: T.InventoryMovement[] = [];
  const saleEntries: T.SaleEntry[] = [];
  const saleLines: T.SaleLineItem[] = [];
  const media: T.ProductMedia[] = [];

  // Extra suppliers for concentration story
  const parties: T.ExternalParty[] = [
    {
      id: "party-meera-fabrics",
      name: "Meera Fabrics",
      party_type: "supplier",
      phone: "9810099001",
      location: "Surat",
      supplier_code: "MF",
      notes: "Owner demo supplier",
      created_at: daysAgoIso(200, asOf),
    },
    {
      id: "party-shivam-silks",
      name: "Shivam Silks",
      party_type: "supplier",
      phone: "9810099002",
      location: "Varanasi",
      supplier_code: "SS",
      notes: "Owner demo supplier",
      created_at: daysAgoIso(200, asOf),
    },
  ];

  const extraSkus: DemoSku[] = [
    ...DEMO_SKUS,
    ...Array.from({ length: 28 }).map((_, index) => {
      const suppliers = ["party-supplier", "party-meera-fabrics", "party-shivam-silks"] as const;
      const categories = ["saree", "dupatta", "blouse", "fabric"] as const;
      const colours = ["Maroon", "Brown", "Navy", "Black", "Wine", "Pastel mint", "Cream"] as const;
      const category = categories[index % categories.length];
      const colour = colours[index % colours.length];
      const supplierId = suppliers[index % suppliers.length];
      const daysAgo = 90 + (index % 40);
      return {
        id: `demo-own-bulk-${index + 1}`,
        title: `${colour} ${category === "fabric" ? "Fabric Lot" : category[0].toUpperCase() + category.slice(1)} ${index + 1}`,
        category,
        colour,
        fabric: category === "saree" ? "Silk" : "Mixed",
        supplierId,
        qty: 3 + (index % 8),
        rate: category === "fabric" ? 700 + index * 20 : 1800 + index * 120,
        daysAgo,
      } satisfies DemoSku;
    }),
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
      updated_at: received,
    } as T.ItemMaster);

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
      price_band: "demo",
    } as T.Product);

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
      created_at: received,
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
      created_at: received,
    });
  }

  // Recent pastel sales to support "pastel moving faster" factual comparison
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
      created_at: `${saleDate}T10:00:00.000Z`,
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
      line_total: sku.rate * 2,
    });
  });

  // Overdue production jobs for Owner overview
  const jobs: T.ProductionJob[] = Array.from({ length: 8 }).map((_, index) => ({
    id: `demo-job-overdue-${index + 1}`,
    product_id: extraSkus[index % extraSkus.length].id,
    stage: "karigar",
    assigned_party_id: index % 2 === 0 ? "party-karigar" : "party-tailor",
    instructions_text: "Owner demo overdue job",
    due_date: daysAgoIso(16 + (index % 10), asOf).slice(0, 10),
    status: "in_progress",
    quoted_rate: 2000,
    agreed_rate: 2000,
    created_by: "u-production",
    created_at: daysAgoIso(30, asOf),
  } as T.ProductionJob));

  const jobIssueSlips: T.JobIssueSlip[] = jobs.map((job, index) => ({
    id: `demo-jis-${index + 1}`,
    job_id: job.id,
    slip_number: `JIS-D-${index + 1}`,
    issued_to_party_id: job.assigned_party_id,
    product_id: job.product_id,
    quantity: 2 + (index % 3),
    instructions: "Owner demo issue",
    expected_return_date: job.due_date,
    issued_by: "u-warehouse",
    issue_date: daysAgoIso(25, asOf).slice(0, 10),
    created_at: daysAgoIso(25, asOf),
  } as T.JobIssueSlip));

  const purchases: T.PurchaseEntry[] = [
    {
      id: "demo-pur-ageing-1",
      company_entity_id: "ent-advayam",
      supplier_id: "party-supplier",
      invoice_number: "RT-DEMO-90",
      invoice_date: daysAgoIso(120, asOf).slice(0, 10),
      gstin_supplier: "07AAACR1111A1Z5",
      gstin_buyer: "07AADCA1111A1Z1",
      hsn_summary: {},
      subtotal: 280000,
      tax_total: 33600,
      total: 313600,
      status: "confirmed",
      created_by: "u-warehouse",
      created_at: daysAgoIso(120, asOf),
    } as T.PurchaseEntry,
    {
      id: "demo-pur-ageing-2",
      company_entity_id: "ent-advayam",
      supplier_id: "party-meera-fabrics",
      invoice_number: "MF-DEMO-44",
      invoice_date: daysAgoIso(100, asOf).slice(0, 10),
      gstin_supplier: null,
      gstin_buyer: "07AADCA1111A1Z1",
      hsn_summary: {},
      subtotal: 120000,
      tax_total: 14400,
      total: 134400,
      status: "confirmed",
      created_by: "u-warehouse",
      created_at: daysAgoIso(100, asOf),
    } as T.PurchaseEntry,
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
    media,
  };
}

export function mergeOwnerDemoOverlay(base: OwnerAnalyticsInput): OwnerAnalyticsInput {
  if (!isOwnerDemoOverlayEnabled()) return base;
  if (base.businessId === "demo-palki-2026") return base;

  // Skip overlay when real ageing already tells a story
  const realAged = base.inventoryUnits.filter((unit) => {
    if (unit.status !== "in_stock" && unit.status !== "reserved") return false;
    const received = unit.received_date || unit.created_at;
    if (!received) return false;
    const days = Math.floor((Date.now() - Date.parse(received)) / 86_400_000);
    return days >= 90;
  });
  if (realAged.length >= 12) return base;

  const demo = seedOwnerAnalyticsDemoData(base.asOf || new Date());
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(DEMO_FLAG, "1");
    } catch {
      // ignore
    }
  }

  return {
    ...base,
    products: [...base.products, ...demo.products],
    inventoryUnits: [...base.inventoryUnits, ...demo.inventoryUnits],
    itemMasters: [...base.itemMasters, ...demo.itemMasters],
    movements: [...base.movements, ...demo.movements],
    saleEntries: [...base.saleEntries, ...demo.saleEntries],
    saleLines: [...base.saleLines, ...demo.saleLines],
    jobs: [...base.jobs, ...demo.jobs],
    jobIssueSlips: [...base.jobIssueSlips, ...demo.jobIssueSlips],
    parties: [...base.parties, ...demo.parties],
    purchases: [...base.purchases, ...demo.purchases],
    purchaseLines: [...base.purchaseLines, ...demo.purchaseLines],
    customerPassports: [...base.customerPassports, ...demo.customerPassports],
    media: [...(base.media || []), ...(demo.media || [])],
  };
}

export function isUsingOwnerDemoOverlay() {
  if (!isOwnerDemoOverlayEnabled()) return false;
  if (typeof window === "undefined") return false;
  try {
    return window.sessionStorage.getItem(DEMO_FLAG) === "1";
  } catch {
    return false;
  }
}

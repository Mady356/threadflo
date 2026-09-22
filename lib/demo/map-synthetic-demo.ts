/**
 * Maps schema-neutral satvaseekr_synthetic_demo.json → Satvaseekr OS in-memory records.
 * Controlled demo-only import: source transactions + matching movements + snapshot-derived stock.
 * Does NOT replay domain services (would double-generate movements).
 */
import type * as T from "@/lib/os-types";
import type { TemporaryLocalData } from "@/services/data/temporaryLocalDataStore";
import {
  SYNTHETIC_DEMO_AS_OF,
  SYNTHETIC_DEMO_BUSINESS_ID,
  SYNTHETIC_DEMO_ENTITY_ID,
  assertSyntheticDemoTenant,
} from "@/lib/demo/synthetic-tenant";
import fixture from "@/satvaseekr_demo_seed/satvaseekr_synthetic_demo.json";

type Fixture = typeof fixture;

const AS_OF = `${SYNTHETIC_DEMO_AS_OF}T12:00:00.000Z`;

function locType(raw: string): T.InventoryLocation["location_type"] {
  if (raw === "godown") return "godown";
  if (raw === "store") return "shop_floor";
  if (raw === "display") return "display";
  if (raw === "quarantine") return "other";
  return "other";
}

function workTypeToParty(primary: string): T.PartyType {
  const t = primary.toLowerCase();
  if (t.includes("dye")) return "dyer";
  if (t.includes("stitch") || t.includes("tailor") || t.includes("blouse")) return "tailor";
  if (t.includes("finish")) return "finisher";
  if (t.includes("embroid") || t.includes("zari") || t.includes("karigar")) return "karigar";
  return "jobber";
}

function workTypeToStage(work: string): T.JobStage {
  const t = work.toLowerCase();
  if (t.includes("dye")) return "dyer";
  if (t.includes("stitch") || t.includes("tailor")) return "tailor";
  if (t.includes("finish")) return "finishing";
  if (t.includes("qc")) return "qc";
  return "karigar";
}

function mapMovementType(event: string): T.MovementType {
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

function jobStatus(raw: string, outstanding: number): T.JobStatus {
  if (raw === "completed" || outstanding <= 0) return "completed";
  if (raw === "partial" || raw === "in_progress") return "in_progress";
  return "in_progress";
}

export type SyntheticDemoBundle = TemporaryLocalData & {
  businessGroup: T.BusinessGroup & { is_demo: true; description?: string };
  companyEntities: T.CompanyEntity[];
  locations: T.InventoryLocation[];
  analyticsAsOf: string;
  manifest: Fixture["manifest"];
};

export function buildSyntheticDemoBundle(source: Fixture = fixture as Fixture): SyntheticDemoBundle {
  assertSyntheticDemoTenant(source.business?.id || SYNTHETIC_DEMO_BUSINESS_ID, "buildSyntheticDemoBundle");
  if (!source.business?.is_demo) {
    throw new Error("Fixture business.is_demo must be true");
  }

  const businessGroup: SyntheticDemoBundle["businessGroup"] = {
    id: SYNTHETIC_DEMO_BUSINESS_ID,
    name: source.business.name,
    business_type: "synthetic demo retail + production",
    created_at: AS_OF,
    is_demo: true,
    description: source.business.description,
  };

  const companyEntities: T.CompanyEntity[] = [
    {
      id: SYNTHETIC_DEMO_ENTITY_ID,
      name: "Demo Main Store",
      legal_name: source.business.name,
      entity_type: "retail",
      gstin: null,
      owner_user_id: "u-owner",
      parent_group_id: SYNTHETIC_DEMO_BUSINESS_ID,
      created_at: AS_OF,
    },
  ];

  const locations: T.InventoryLocation[] = source.locations.map((loc) => ({
    id: loc.id,
    company_entity_id: SYNTHETIC_DEMO_ENTITY_ID,
    name: loc.name,
    location_type: locType(loc.type),
  }));

  // Keep demo users pointing at the demo entity for access checks
  const users: T.User[] = [
    {
      id: "u-owner",
      name: "Demo Owner",
      phone: "9000000099",
      email: "demo-owner@satvaseekr.local",
      role: "owner",
      default_company_entity_id: SYNTHETIC_DEMO_ENTITY_ID,
      created_at: AS_OF,
    },
  ];
  const entityAccess: T.EntityAccess[] = [
    {
      id: `access-${SYNTHETIC_DEMO_ENTITY_ID}-u-owner`,
      user_id: "u-owner",
      company_entity_id: SYNTHETIC_DEMO_ENTITY_ID,
      permissions: { view: true, edit: true, approve: true },
    },
  ];

  const parties: T.ExternalParty[] = [
    ...source.suppliers.map((s) => ({
      id: s.id,
      name: s.name,
      party_type: "supplier" as const,
      phone: null,
      location: s.city,
      notes: "Synthetic purchase supplier",
      created_at: AS_OF,
      supplier_code: s.supplier_code,
      metadata: { is_synthetic: true, entity_role: s.entity_role },
    })),
    ...source.external_workers.map((w) => ({
      id: w.id,
      name: w.name,
      party_type: workTypeToParty(w.primary_work),
      phone: null,
      location: null,
      notes: `Synthetic external worker · ${w.primary_work}`,
      created_at: AS_OF,
      metadata: { is_synthetic: true, entity_role: w.entity_role, primary_work: w.primary_work },
    })),
    ...source.customers.map((c) => ({
      id: c.id,
      name: c.name,
      party_type: "customer" as const,
      phone: null,
      location: null,
      notes: "Synthetic customer",
      created_at: AS_OF,
      metadata: { is_synthetic: true },
    })),
  ];

  const itemById = new Map(source.item_master.map((i) => [i.id, i]));

  const itemMasters: T.ItemMaster[] = source.item_master.map((item) => ({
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
    updated_at: AS_OF,
  }));

  const products: T.Product[] = source.product_passports.map((pp) => {
    const item = itemById.get(pp.item_id)!;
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
      qr_payload: `/products/${pp.id}?source=scan`,
    };
  });

  const productVersions: T.ProductVersion[] = products.map((product) => {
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
      notes: "Synthetic demo passport version",
    };
  });

  // Stock from snapshot only (not by replaying movements)
  const inventoryUnits: T.InventoryUnit[] = [];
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
        created_at: `${snap.received_on}T10:00:00.000Z`,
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
        created_at: `${snap.received_on}T10:00:00.000Z`,
      });
    }
  }

  const purchases: T.PurchaseEntry[] = [];
  const purchaseLines: T.PurchaseLineItem[] = [];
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
        is_new_product: false,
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
      created_at: `${pur.invoice_date}T11:00:00.000Z`,
    });
  }

  const saleEntries: T.SaleEntry[] = [];
  const saleLines: T.SaleLineItem[] = [];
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
      created_at: `${sale.invoice_date}T15:00:00.000Z`,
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
        line_total: line.net_before_tax_inr + line.tax_inr,
      });
    });
  }

  const jobs: T.ProductionJob[] = [];
  const jobIssueSlips: T.JobIssueSlip[] = [];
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
      completed_at: status === "completed" ? `${job.due_on}T18:00:00.000Z` : null,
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
      work_type: job.work_type,
    });
  }

  const jobReceives: T.JobReceive[] = source.job_receives.map((recv) => ({
    id: recv.id,
    job_issue_id: recv.job_issue_id,
    received_by_person_id: "person-u-owner-demo",
    received_date: recv.received_on,
    status: "received" as const,
    created_at: `${recv.received_on}T16:00:00.000Z`,
  }));

  const movements: T.InventoryMovement[] = source.inventory_movements.map((mov) => ({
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
    created_at: `${mov.date}T12:00:00.000Z`,
  }));

  const customerPassports: T.CustomerPassport[] = source.customers.map((c) => ({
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
    updated_at: AS_OF,
  }));

  const purchaseReturns: T.PurchaseReturn[] = source.purchase_returns
    .filter((r) => r.status === "finalized" || r.status === "submitted")
    .map((r) => ({
      id: r.id,
      purchase_entry_id: r.original_purchase_id,
      product_id: r.product_passport_id,
      supplier_id: r.supplier_id,
      quantity: r.quantity,
      unit: "pcs",
      reason: r.reason,
      status: "posted",
      total_amount: 0,
      created_at: `${r.return_date}T12:00:00.000Z`,
    }));

  const salesReturns: T.SalesReturn[] = source.sales_returns
    .filter((r) => r.status === "finalized" || r.status === "submitted")
    .map((r) => ({
      id: r.id,
      sale_id: r.original_sale_id,
      product_id: r.product_passport_id,
      customer_id: r.customer_id,
      customer_passport_id: `cp-${r.customer_id}`,
      reason: r.return_reason,
      condition: r.condition,
      refund_amount: 0,
      status: "posted" as const,
      created_at: `${r.return_date}T12:00:00.000Z`,
    }));

  const personProfiles: T.PersonProfile[] = [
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
      updated_at: AS_OF,
    },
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
    activeEntityId: SYNTHETIC_DEMO_ENTITY_ID,
  };
}

export function getSyntheticFixtureManifest() {
  return (fixture as Fixture).manifest;
}

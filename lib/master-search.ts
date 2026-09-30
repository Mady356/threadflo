import {firstBy,groupBy} from '@/lib/index-rows';
import type { AppRole } from "@/lib/auth-types";
import { canAccessFunction, type FunctionGrant, type FunctionKey } from "@/lib/function-access";
import type * as T from "@/lib/os-types";

export type MasterSearchResultType = "item_master" | "product_passport" | "customer" | "supplier" | "external_worker" | "invoice" | "job_issue" | "location";
export type MasterSearchAction = { label: string; href: string; functionKey?: FunctionKey };
export type MasterSearchResult = {
  id: string;
  type: MasterSearchResultType;
  title: string;
  subtitle: string;
  currentState?: string | null;
  href: string;
  keywords: string[];
  suggestedAction: MasterSearchAction;
  allowedActions: MasterSearchAction[];
};

export type MasterSearchData = {
  products: T.Product[];
  itemMasters: T.ItemMaster[];
  productVersions: T.ProductVersion[];
  inventoryUnits: T.InventoryUnit[];
  parties: T.ExternalParty[];
  customerPassports: T.CustomerPassport[];
  purchases: T.PurchaseEntry[];
  purchaseLines: T.PurchaseLineItem[];
  jobs: T.ProductionJob[];
  jobIssueSlips: T.JobIssueSlip[];
  locations: T.InventoryLocation[];
  personProfiles: T.PersonProfile[];
};

const normalize = (value: unknown) => String(value || "").trim().toLowerCase();
const action = (label: string, href: string, functionKey?: FunctionKey): MasterSearchAction => ({ label, href, functionKey });
const formatWorkerType = (value: string) => value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());

export function buildMasterSearchIndex(data: MasterSearchData, role: AppRole, grants: FunctionGrant[] = []): MasterSearchResult[] {
  const can = (key: FunctionKey) => canAccessFunction(role, key, grants);
  const visible = (actions: MasterSearchAction[]) => actions.filter((entry) => !entry.functionKey || can(entry.functionKey));
  const results: MasterSearchResult[] = [];
  const versions=new Map<string,T.ProductVersion>();for(const row of data.productVersions){const old=versions.get(row.product_passport_id);if(!old||row.version_number>old.version_number)versions.set(row.product_passport_id,row);}
  const units=firstBy(data.inventoryUnits.filter(r=>!['sold','written_off'].includes(r.status)),r=>r.product_id);
  const locations=firstBy(data.locations,r=>r.id),items=firstBy(data.itemMasters,r=>r.id),parties=firstBy(data.parties,r=>r.id),jobs=firstBy(data.jobs,r=>r.id),products=firstBy(data.products,r=>r.id);
  const activeJobs=data.jobs.filter(j=>!['completed','cancelled'].includes(j.status)),jobsByProduct=firstBy(activeJobs,j=>j.product_id),jobsByParty=groupBy(activeJobs,j=>j.assigned_party_id);
  const people=firstBy(data.personProfiles,r=>r.linked_external_party_id),lines=groupBy(data.purchaseLines,r=>r.purchase_entry_id);

  data.products.forEach((product) => {
    const version = versions.get(product.id);
    const unit = units.get(product.id);
    const location = locations.get(version?.location || product.current_location_id || unit?.location_id || "");
    const item = items.get(product.item_master_id||"");
    const activeJob = jobsByProduct.get(product.id);
    const currentHolder = activeJob ? parties.get(activeJob.assigned_party_id||"") : null;
    const saleReady = Boolean(version && ["finished_good", "ready_for_sale"].includes(version.stage) && !["sold", "out_of_stock"].includes(product.status));
    const available = Boolean(unit && unit.quantity > 0 && !["sold", "written_off"].includes(unit.status));
    const issueable = Boolean(version && ["raw_fabric", "dyed_fabric", "embroidered_fabric", "correction"].includes(version.stage) && !activeJob && available);
    const stateActions: MasterSearchAction[] = [];
    if (role === "production" || ["owner", "admin", "manager"].includes(role)) {
      if (activeJob && ["sent", "acknowledged", "in_progress"].includes(activeJob.status)) stateActions.push(action("Receive work", `/production/job-receive?job=${activeJob.id}&product=${product.id}`, "receive_work"));
      if (activeJob && ["returned", "correction_needed"].includes(activeJob.status)) stateActions.push(action("QC check", `/production/qc-correction?job=${activeJob.id}&product=${product.id}`, "qc_check"));
      if (issueable) stateActions.push(action("Create job issue", `/production/job-issue?product=${product.id}`, "create_job_issue"));
    }
    if (role === "sales" || ["owner", "admin", "manager"].includes(role)) {
      if (saleReady && available) stateActions.push(action("Add to cart", `/sales?view=browse&product=${product.id}`, "add_to_cart"));
    }
    if (available) stateActions.push(action("Transfer location", `/production/godown-transfer?product=${product.id}`, "godown_transfer"));
    if (product.business_product_code || product.barcode_value || product.barcode) stateActions.push(action("Print barcode", `/print/barcode/${product.id}`, "print_barcode"));
    stateActions.push(action("Open Product Passport", `/products/${product.id}`, "view_product_passport"));
    const productActions = visible(stateActions);
    results.push({
      id: product.id, type: "product_passport", title: product.title,
      subtitle: product.business_product_code || product.barcode_value || product.id,
      currentState: [version?.stage || product.status, currentHolder ? `With ${currentHolder.name}` : location?.name, unit ? `${unit.quantity} ${version?.unit || "pcs"}` : null].filter(Boolean).join(" · "),
      href: `/products/${product.id}`,
      keywords: [product.id, product.title, product.business_product_code, product.barcode_value, product.barcode, product.palki_sku, product.supplier_item_code, product.supplier_code, product.designer_code, product.category_code, product.design_number, product.piece_serial, product.category, product.product_type, product.color_note, version?.stage, location?.name, item?.item_name, item?.hsn_sac].map(normalize),
      suggestedAction: productActions[0] || action("View record", `/products/${product.id}`), allowedActions: productActions,
    });
  });

  data.itemMasters.forEach((item) => {
    const supplier = parties.get(item.supplier_id||"");
    const itemActions = visible([
      action("View Item Master", `/inventory/items/${item.id}`),
      action("Edit item", `/inventory/items/${item.id}`, "item_master_edit"),
      action("Create reorder task", `/inventory/items/${item.id}`, "assign_task"),
    ]);
    results.push({
      id: item.id, type: "item_master", title: item.item_name,
      subtitle: [item.supplier_item_code, supplier?.name || item.supplier_name].filter(Boolean).join(" · ") || "Item Master",
      currentState: `${item.current_stock_quantity || 0} ${item.default_unit || "units"} in stock · ${item.status}`,
      href: `/inventory/items/${item.id}`,
      keywords: [item.id, item.item_name, item.business_item_code, item.barcode, item.supplier_item_code, item.supplier_item_description, item.item_group, item.inventory_class, item.category, item.category_code, item.hsn_sac, item.default_unit, item.fabric, item.colour, item.size, item.style, item.work_style, item.embroidery, item.occasion, item.brand, item.print_design_type, supplier?.name, supplier?.supplier_code].map(normalize),
      suggestedAction: itemActions[0] || action("View Item Master", `/inventory/items/${item.id}`), allowedActions: itemActions,
    });
  });

  if (["owner", "admin", "manager", "sales"].includes(role)) data.customerPassports.forEach((customer) => {
    const actions = visible([action("Open Customer Passport", `/sales/customers/${customer.id}`), action("Open Sales", `/sales?customer=${customer.id}`, "add_to_cart")]);
    results.push({ id: customer.id, type: "customer", title: customer.display_name, subtitle: customer.primary_phone || "Customer", currentState: customer.status, href: `/sales/customers/${customer.id}`, keywords: [customer.display_name, customer.primary_phone, ...customer.preferred_categories, ...customer.preferred_colours, ...customer.preferred_fabrics].map(normalize), suggestedAction: actions[0], allowedActions: actions });
  });

  if (["owner", "admin", "manager", "purchase"].includes(role)) data.parties.filter((party) => ["supplier", "manufacturer"].includes(party.party_type)).forEach((party) => {
    const person = people.get(party.id);
    const href = person ? `/profiles/${person.id}` : "/profiles";
    const actions = [action("Open supplier profile", href, "view_person_passport"), action("New purchase entry", `/purchase?tab=purchases&supplier=${party.id}`, "purchase_entry")].filter((entry) => !entry.functionKey || can(entry.functionKey));
    results.push({ id: party.id, type: "supplier", title: party.name, subtitle: [party.supplier_code, party.gstin].filter(Boolean).join(" · ") || "Supplier", currentState: party.location || null, href, keywords: [party.name, party.phone, party.gstin, party.location, party.supplier_code, ...(party.known_supplier_prefixes || [])].map(normalize), suggestedAction: actions[0] || action("Open profiles", "/profiles"), allowedActions: actions });
  });

  if (["owner", "admin", "manager", "production"].includes(role)) data.parties.filter((party) => ["karigar", "tailor", "dyer", "finisher", "embroiderer", "jobber", "external_workshop"].includes(party.party_type)).forEach((party) => {
    const person = people.get(party.id);
    const href = person ? `/profiles/${person.id}` : "/profiles";
    const activeJobs = (jobsByParty.get(party.id)||[]);
    const actions = visible([action("Open worker ledger", href, "view_external_worker_ledger"), action("Create job issue", `/production/job-issue?party=${party.id}`, "assign_external_worker")]);
    results.push({ id: party.id, type: "external_worker", title: party.name, subtitle: formatWorkerType(party.party_type), currentState: `${activeJobs.length} active job${activeJobs.length === 1 ? "" : "s"}${party.location ? ` · ${party.location}` : ""}`, href, keywords: [party.name, party.phone, party.location, party.party_type, party.notes].map(normalize), suggestedAction: actions[0] || action("Open profiles", "/profiles"), allowedActions: actions });
  });

  if (["owner", "admin", "manager", "purchase"].includes(role)) data.purchases.forEach((purchase) => {
    const supplier = parties.get(purchase.supplier_id);
    const lineKeywords = (lines.get(purchase.id)||[]).flatMap((line) => [line.supplier_item_code, line.raw_description, line.hsn_code]);
    const actions = [action("Open purchase ledger", "/purchase?tab=purchases"), action("Review invoice", `/purchase?tab=purchases&purchase=${purchase.id}`, "invoice_review")].filter((entry) => !entry.functionKey || can(entry.functionKey));
    results.push({ id: purchase.id, type: "invoice", title: purchase.invoice_number || "Purchase invoice", subtitle: supplier?.name || "Supplier invoice", currentState: `${purchase.status} · Rs ${purchase.total.toLocaleString("en-IN")}`, href: "/purchase?tab=purchases", keywords: [purchase.id, purchase.invoice_number, purchase.gstin_supplier, supplier?.name, supplier?.supplier_code, ...lineKeywords].map(normalize), suggestedAction: actions[0], allowedActions: actions });
  });

  if (["owner", "admin", "manager", "production"].includes(role)) data.jobIssueSlips.forEach((slip) => {
    const job = jobs.get(slip.job_id);
    const party = parties.get(slip.issued_to_party_id);
    const product = products.get(slip.product_id||"");
    const actions = visible([action("Receive work", `/production/job-receive?issue=${slip.id}`, "job_receive"), action("Open Product Passport", `/products/${slip.product_id}?tab=production`, "view_product_passport")]);
    results.push({ id: slip.id, type: "job_issue", title: slip.slip_number, subtitle: [product?.title, party?.name].filter(Boolean).join(" · "), currentState: `${job?.status || "issued"}${slip.expected_return_date ? ` · due ${slip.expected_return_date}` : ""}`, href: `/production/job-receive?issue=${slip.id}`, keywords: [slip.id, slip.slip_number, slip.work_type, party?.name, product?.title, product?.business_product_code].map(normalize), suggestedAction: actions[0], allowedActions: actions });
  });

  data.locations.forEach((location) => {
    const actions = visible([action("Open stock at location", `/inventory?location=${location.id}`), action("Transfer stock", `/production/godown-transfer?to=${location.id}`, "godown_transfer")]);
    results.push({ id: location.id, type: "location", title: location.name, subtitle: "Location / godown", currentState: location.location_type.replaceAll("_", " "), href: `/inventory?location=${location.id}`, keywords: [location.id, location.name, location.location_type].map(normalize), suggestedAction: actions[0], allowedActions: actions });
  });

  return results;
}

export function searchMasterRecords(data: MasterSearchData, query: string, role: AppRole, grants: FunctionGrant[] = [], limit = 12) {
  const needle = normalize(query);
  if (!needle) return [];
  return buildMasterSearchIndex(data, role, grants)
    .map((result) => ({ result, score: result.keywords.reduce((score, keyword) => score + (keyword === needle ? 8 : keyword.startsWith(needle) ? 4 : keyword.includes(needle) ? 1 : 0), 0) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.result.title.localeCompare(b.result.title))
    .slice(0, limit)
    .map((entry) => entry.result);
}

export function resolveMasterRecordByCode(data: MasterSearchData, rawValue: string, role: AppRole, grants: FunctionGrant[] = []) {
  const needle = normalize(rawValue);
  return buildMasterSearchIndex(data, role, grants).find((result) => result.keywords.some((keyword) => keyword === needle)) || null;
}

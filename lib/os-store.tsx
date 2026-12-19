"use client";
import { businessDateOf, businessToday } from "@/lib/threadflo/business-calendar";
import {useBusinessNamingRule} from '@/lib/threadflo/use-business-naming';
import {businessNamingParts} from '@/lib/threadflo/item-naming';
import React, { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { OSStoreContext, requestStoreLoad, storeReady } from "@/lib/os-store-provider";
import { readLargeCache, writeLargeCache } from "@/lib/client-cache";
import { catalogueStep, deriveCatalogue } from "@/lib/operational/derive-catalogue";
import { usePathname } from "next/navigation";
import { useAuth } from "@/lib/auth";
import * as seed from "@/lib/os-data";
import type * as T from "@/lib/os-types";
import { extractInvoiceFields, extractProductPhotoFields } from "@/lib/os-ai";
import {
  generateBusinessProductCode,
  getCategoryMasterCode,
  getDesignerMasterCode,
  getNextPieceSerial,
  getProductBarcodeValue,
  getProductDisplayCode,
  getSupplierMasterCode,
  normalizeBusinessCodePart,
} from "@/lib/business-product-codes";
import { getClientActivePhase } from "@/lib/phase-utils";
import { createProductId, productCodesFromId } from "@/lib/product-ids";
import { loadTemporaryLocalData, saveTemporaryLocalData } from "@/services/data/temporaryLocalDataStore";
import { mapPersonaRoleToAppRole, type WorkItem } from "@/lib/work-items";
import { isAppRole } from "@/lib/auth-access";
import type { AppRole } from "@/lib/auth-types";
import { FUNCTION_KEYS, functionGrantsFromPermissions, getFunctionsForUser, type FunctionKey } from "@/lib/function-access";
import { appRoleForPerson, findEligiblePeopleForWorkItem, getDashboardTypeForPerson, getFunctionAccessForPerson, normalizePersonProfileType } from "@/lib/person-layout";
import { getOperationalForm, type OperationalFormKey } from "@/lib/operational-form-registry";
import { mapFormSubmissionToAnalytics, submitOperationalForm as runOperationalFormPipeline } from "@/lib/operational-form-pipeline";
import { getReportDefinitionsForForm } from "@/lib/report-registry";
import { isWorkerOperationalFormKey } from "@/lib/operational-workflows";
import { createOperationalEvent, operationalEventToLogInput } from "@/lib/operational-events";
import type { OperationalEvent } from "@/lib/operational-events-types";
import { recordFieldProvenance, type RecordFieldProvenanceInput } from "@/lib/field-provenance";
import { enqueueAccountingSync } from "@/lib/integrations/accounting/client-enqueue";
import type { FieldProvenance } from "@/lib/os-foundation-types";
import { interactionEventType } from "@/lib/customer-interaction-foundation";
import type { InvoiceLineType, StructuredInvoiceSummary } from "@/lib/invoice-classification";
import {
  isOperationalBackendPreferred,
} from "@/lib/operational/backend-client";
import {
  commitOperationalMutation,
  newIdempotencyKey,
  refreshOperationalCache,
} from "@/lib/operational/commit";
import {
  hydrateOperationalFromServer,
  isDemoClient,
  isServerBackedClient,
  persistDemoOperationalState,
} from "@/lib/operational/hydrate";
import { setOperationalSnapshotComplete } from "@/lib/operational/snapshot-status";
import type { TemporaryLocalData } from "@/services/data/temporaryLocalDataStore";
import {
  applyGodownTransfer,
  applyJobIssue,
  applyJobReceive,
  applyPurchaseInward,
  applyPurchaseReturn,
  applySale,
  applySalesReturn,
  isDuplicatePurchaseKey,
  remainingReturnableQuantity,
  type InventoryUnitLike,
} from "@/lib/inventory/domain";
import {
  buildItemMastersFromRecords,
  findItemMasterForReference,
  getItemMasterId,
  isItemMasterProductLine,
  linkMovementsToItemMasters,
  linkProductsToItemMasters,
  linkPurchaseLinesToItemMasters,
} from "@/lib/item-master";
import { buildInternalItemCodePlan } from "@/lib/worker-item-details";
import { lineAmounts, parseInvoice, reviewInvoice, type Invoice } from "@/lib/vision/contracts";

type LogInput = { entity_type: string; entity_id?: string | null; event_type: string; actor_user_id?: string | null; source: string; raw_payload: Record<string, unknown>; normalized_payload?: Record<string, unknown> | null; notes?: string | null };
type CreateInwardProductInput = {
  title: string;
  category: string;
  product_type?: string;
  item_type?: "fabric_raw_material" | "finished_good" | "component" | "sample";
  price: number;
  quantity: number;
  unit?: string;
  supplier_id?: string;
  supplier_item_code?: string | null;
  supplier_item_description?: string | null;
  item_master_id?: string | null;
  designer_id?: string | null;
  designer_code?: string | null;
  design_number?: string | null;
  piece_serial?: string | null;
  business_product_code_override?: string | null;
  location_id?: string;
  color_note?: string;
  notes?: string;
  media_url?: string | null;
  ocr_media_url?: string | null;
  media_type?: T.ProductMedia["media_type"];
  media_purpose?: T.MediaPurpose;
  file_name?: string | null;
  mime_type?: string | null;
  run_ocr?: boolean;
};
type CreateExternalPartyInput = {
  name: string;
  party_type: T.PartyType;
  phone?: string | null;
  gstin?: string | null;
  location?: string | null;
  supplier_code?: string | null;
  designer_code?: string | null;
  default_payment_terms?: string | null;
  known_supplier_prefixes?: string[] | null;
  notes?: string | null;
  capability?: string | null;
};
type CreateUserProfileInput = {
  name: string;
  role: string;
  phone?: string | null;
  email?: string | null;
  default_company_entity_id?: string | null;
};
type UpdatePersonAccessInput = {
  role_preset?: string;
  department?: string | null;
  assigned_location_id?: string | null;
  function_access?: FunctionKey[];
  allowed_modules?: string[];
  field_visibility?: Record<string, boolean>;
  search_enabled?: boolean;
  scan_enabled?: boolean;
};
type PurchaseEntryLineInput = {
  supplier_code?: string;
  supplier_item_code?: string | null;
  supplier_item_description?: string | null;
  raw_description: string;
  category: string;
  product_id?: string | null;
  item_master_id?: string | null;
  internal_code?: string | null;
  quantity: number;
  unit: string;
  rate: number;
  hsn_code?: string | null;
  gst_rate?: number | null;
  location_id?: string | null;
  /** When true, create a distinct physical batch instead of merging stock. */
  is_new_product?: boolean;
};
type PurchaseEntryAttachmentInput = {
  media_url: string;
  media_type: T.ProductMedia["media_type"];
  purpose: T.MediaPurpose;
  file_name?: string | null;
};
type VoucherAdjustments = { charges: number; tax?: number; round: number; tcs: number; tds: number };
type CreatePurchaseEntryInput = {
  voucher_adjustments?: VoucherAdjustments;
  supplier_id: string;
  company_entity_id?: string;
  invoice_number?: string | null;
  invoice_date?: string | null;
  gstin_supplier?: string | null;
  gstin_buyer?: string | null;
  lines: PurchaseEntryLineInput[];
  attachments?: PurchaseEntryAttachmentInput[];
  notes?: string | null;
  ocr_payload?: Record<string, unknown> | null;
  reviewed_invoice?: Invoice;
  create_missing_passports?: boolean;
  /** Durable key for staging/production backend retries. */
  idempotency_key?: string | null;
};
type PurchaseReturnEntryInput = {
  location_id?: string;
  purchase_entry_id: string;
  item_code: string;
  reason: string;
  quantity: number;
  media_url?: string | null;
  media_type?: T.ProductMedia["media_type"];
  file_name?: string | null;
};
type ProductVersionInvoiceInput = {
  supplier_id: string;
  invoice_number?: string | null;
  invoice_date?: string | null;
  quantity: number;
  unit: string;
  rate?: number | null;
  gst_rate?: number | null;
  hsn_code?: string | null;
  notes?: string | null;
  media?: WorkflowMediaInput | null;
};
type InvoiceMappingLineInput = {
  line_type?: InvoiceLineType;
  description: string;
  supplier_item_code?: string | null;
  supplier_item_description?: string | null;
  quantity: number;
  unit: string;
  rate?: number | null;
  gst_rate?: number | null;
  hsn_code?: string | null;
  total?: number | null;
  charge_type?: string | null;
  confidence?: string | null;
  needs_review?: boolean;
  mapping_status?: T.PurchaseLineMappingStatus;
  allocations?: Array<{
    product_id?: string | null;
    product_version_id?: string | null;
    create_new?: boolean;
    name?: string | null;
    item_type?: "fabric_raw_material" | "finished_good" | "component" | "sample";
    category?: string | null;
    location_id?: string | null;
    quantity: number;
    unit: string;
  }>;
};
type CreateMappedInvoiceInput = {
  supplier_id?: string | null;
  supplier_name?: string | null;
  gstin_supplier?: string | null;
  invoice_number?: string | null;
  invoice_date?: string | null;
  total_amount?: number | null;
  tax_amount?: number | null;
  media?: WorkflowMediaInput | null;
  ocr_payload?: Record<string, unknown> | null;
  invoice_summary?: StructuredInvoiceSummary | null;
  lines: InvoiceMappingLineInput[];
};
type LinkExistingInvoiceInput = {
  purchase_entry_id: string;
  purchase_line_item_id?: string | null;
};
type ProductVersionReturnInput = {
  quantity: number;
  unit: string;
  reason: string;
  notes?: string | null;
  media?: WorkflowMediaInput | null;
};
type DebitNoteEntryInput = {
  purchase_entry_id: string;
  item_code: string;
  reason: string;
  quantity: number;
  amount?: number | null;
  media_url?: string | null;
  media_type?: T.ProductMedia["media_type"];
  file_name?: string | null;
};
type WorkflowMediaInput = {
  media_url: string;
  media_type: T.ProductMedia["media_type"];
  file_name?: string | null;
  notes?: string | null;
};
type JobIssueLineInput = {
  item_code: string;
  quantity: number;
  unit: string;
  rate: number;
  source_version_id?: string | null;
  expected_next_stage?: T.ProductVersionStage | null;
  line_notes?: string | null;
};
type JobIssueEntryInput = {
  from_location_id?: string;
  party_id: string;
  stage: T.JobStage;
  source_version_id?: string | null;
  expected_next_stage?: T.ProductVersionStage | null;
  work_type?: string | null;
  expected_return_date?: string | null;
  instructions: string;
  design_intent?: string | null;
  lines: JobIssueLineInput[];
  media?: WorkflowMediaInput[];
};
type JobReceiveEntryInput = {
  issue_slip_id: string;
  output_title: string;
  output_category: string;
  received_location_id: string;
  quantity_received: number;
  quantity_rejected: number;
  karigar_quoted_rate: number;
  owner_agreed_rate: number;
  rate_cut_reason?: string | null;
  quality_status?: string | null;
  notes?: string | null;
  returned_slip_media?: WorkflowMediaInput | null;
  returned_product_media?: WorkflowMediaInput | null;
  line_receives?: Array<{
    job_issue_line_item_id?: string | null;
    product_passport_id: string;
    source_product_version_id?: string | null;
    quantity_received: number;
    quantity_rejected: number;
    unit: string;
    qc_status: string;
    quoted_rate: number;
    agreed_rate?: number | null;
    returned_stage: T.ProductVersionStage;
    notes?: string | null;
  }>;
};
type GodownTransferEntryInput = {
  item_code: string;
  from_location_id?: string | null;
  to_location_id: string;
  quantity: number;
  reason: string;
};
type TaxReturnPreparationInput = {
  period_start: string;
  period_end: string;
  return_status?: string | null;
};
type FinishedGoodsTaggingInput = {
  source_product_id: string;
  finished_title: string;
  category: string;
  location_id: string;
  fabric_cost: number;
  karigar_cost: number;
  dyeing_cost: number;
  finishing_cost: number;
  overhead_cost: number;
  final_rate: number;
  supplier_id?: string | null;
  supplier_code?: string | null;
  designer_id?: string | null;
  designer_code?: string | null;
  category_code?: string | null;
  design_number?: string | null;
  piece_serial?: string | null;
  business_product_code_override?: string | null;
  notes?: string | null;
  photo?: WorkflowMediaInput | null;
};
type FinishProductVersionInput = {
  finished_title: string;
  location_id: string;
  final_rate: number;
  supplier_id?: string | null;
  supplier_code?: string | null;
  designer_id?: string | null;
  designer_code?: string | null;
  category?: string | null;
  category_code?: string | null;
  design_number?: string | null;
  piece_serial?: string | null;
  business_product_code_override?: string | null;
  notes?: string | null;
  photo?: WorkflowMediaInput | null;
};
type SaleLineInput = {
  product_id: string;
  quantity: number;
  rate: number;
  discount: number;
  hsn_code?: string | null;
  gst_rate?: number | null;
};
type CreateSaleEntryInput = {
  customer_id?: string;
  location_id?: string;
  sale_date?: string;
  voucher_adjustments?: VoucherAdjustments;
  customer_name: string;
  customer_phone: string;
  occasion?: string | null;
  age_range?: string | null;
  looking_for?: string | null;
  sale_channel: "retail" | "wholesale";
  lines: SaleLineInput[];
  notes?: string | null;
  note_media?: WorkflowMediaInput | null;
  payment_amount: number;
  payment_mode: string;
  transport_mode?: string | null;
  alteration_requested?: boolean;
  alteration_notes?: string | null;
};
type SalesReturnEntryInput = {
  location_id?: string;
  sale_id: string;
  product_id: string;
  reason: string;
  condition: string;
  refund_amount: number;
  quantity?: number;
  media?: WorkflowMediaInput | null;
};
type CustomerPassportInput = {
  name?: string | null;
  phone?: string | null;
  status?: T.CustomerStatus;
  notes?: string | null;
};
type CustomerPassportUpdateInput = Partial<Pick<T.CustomerPassport, "display_name" | "primary_phone" | "preferred_budget_min" | "preferred_budget_max" | "preferred_categories" | "preferred_colours" | "preferred_fabrics" | "preferred_occasions" | "fit_notes" | "style_notes" | "internal_notes" | "status">>;
type CustomerInteractionInput = {
  customer_passport_id?: string | null;
  product_id: string;
  interaction_type: T.InteractionType;
  reason?: string | null;
  notes?: string | null;
  occasion?: string | null;
  linked_cart_id?: string | null;
  linked_sale_id?: string | null;
};
type PassportSaleInput = {
  customer_passport_id?: string | null;
  product_id: string;
  sale_price: number;
  discount: number;
  occasion?: string | null;
  payment_status?: "paid" | "pending_payment";
};
type DiscountRequestInput = {
  customer_passport_id?: string | null;
  product_id: string;
  requested_price: number;
  reason: string;
};
type PassportAlterationInput = {
  customer_passport_id?: string | null;
  product_id: string;
  sale_id?: string | null;
  instructions: string;
  charging_decision: T.AlterationRequest["charging_decision"];
};
type PassportSalesReturnInput = {
  customer_passport_id?: string | null;
  sale_id: string;
  product_id: string;
  reason: string;
  inventory_status_after_return: "Back to stock" | "Needs alteration" | "Damaged" | "Write-off";
};
type VisualAttributeInput = {
  product_passport_id: string;
  product_version_id?: string | null;
  attribute_group: string;
  attribute_key: string;
  attribute_value: string;
  source?: T.VisualAttributeSource;
  confidence?: number | null;
  approved?: boolean;
  evidence_media_ids?: string[] | null;
  notes?: string | null;
};
type VisualComponentInput = {
  product_passport_id: string;
  product_version_id?: string | null;
  component_type: string;
  component_name: string;
  description?: string | null;
  colour_family?: string | null;
  fabric?: string | null;
  work_type?: string | null;
  embroidery_type?: string | null;
  pattern_type?: string | null;
  motif_type?: string | null;
  placement_notes?: string | null;
  density_score?: number | null;
  media_id?: string | null;
  source?: T.VisualAttributeSource;
  confidence?: number | null;
  evidence_media_ids?: string[] | null;
  notes?: string | null;
};
type AlterationEntryInput = {
  sale_id?: string | null;
  product_id: string;
  customer_id?: string | null;
  instructions: string;
  request_type: string;
  assigned_party_id?: string | null;
  charging_decision: T.AlterationRequest["charging_decision"];
  media?: WorkflowMediaInput | null;
};
type Store = ReturnType<typeof useBuildStore>;
const id = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
const generatedEvidenceImage = (purpose: string) => `data:image/svg+xml;utf8,${encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" width="900" height="675" viewBox="0 0 900 675">
  <rect width="900" height="675" fill="#F7F3EA"/>
  <rect x="48" y="48" width="804" height="579" rx="36" fill="#FFFFFF"/>
  <rect x="92" y="96" width="716" height="328" rx="24" fill="#3F6F5A" opacity="0.16"/>
  <text x="450" y="280" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-size="42" font-weight="700" fill="#211E19">Workflow Evidence</text>
  <text x="450" y="336" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-size="24" font-weight="600" fill="#3F6F5A">${purpose.replaceAll("_", " ")}</text>
  <circle cx="315" cy="498" r="34" fill="#3F6F5A" opacity="0.28"/>
  <circle cx="450" cy="498" r="34" fill="#9A7A43" opacity="0.45"/>
  <circle cx="585" cy="498" r="34" fill="#963A2F" opacity="0.25"/>
</svg>`)}`

const roleCategoryForRole = (role: string): T.PersonRoleCategory => {
  if (["owner", "admin", "manager", "designer", "production_manager"].includes(role)) return "owner";
  if (role === "warehouse") return "warehouse";
  if (["karigar", "tailor", "dyer", "finisher"].includes(role)) return "production_partner";
  if (role === "salesperson") return "salesperson";
  if (role === "accounts") return "accounts";
  if (["supplier", "manufacturer"].includes(role)) return "supplier_manufacturer";
  return "viewer";
};

const roleCategoryForParty = (partyType: T.PartyType): T.PersonRoleCategory => {
  if (["karigar", "tailor", "dyer", "finisher", "embroiderer", "jobber", "external_workshop"].includes(partyType)) return "production_partner";
  if (["supplier", "manufacturer"].includes(partyType)) return "supplier_manufacturer";
  if (partyType === "customer") return "salesperson";
  return "viewer";
};

const accessLevelForRole = (role: string) => {
  if (["owner", "admin"].includes(role)) return "full";
  if (["manager", "purchase", "production_manager", "designer"].includes(role)) return "operations";
  if (role === "accounts") return "accounts";
  if (role === "warehouse") return "operations";
  if (["karigar", "tailor", "dyer", "finisher"].includes(role)) return "assigned_work_only";
  if (role === "salesperson") return "sales_floor";
  if (["supplier", "manufacturer"].includes(role)) return "supplier_portal";
  return "read_only";
};

const personAvatar = (name: string) => `data:image/svg+xml;utf8,${encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 400 400">
  <rect width="400" height="400" rx="96" fill="#F7F3EA"/>
  <circle cx="200" cy="164" r="74" fill="#3F6F5A" opacity="0.24"/>
  <path d="M82 352c18-78 71-122 118-122s100 44 118 122" fill="#3F6F5A" opacity="0.18"/>
  <text x="200" y="220" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-size="88" font-weight="800" fill="#211E19">${name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase()}</text>
</svg>`)}` 

const migrateProductsForBusinessCodes = (items: T.Product[]) => {
  const seededById = new Map(seed.products.map((product) => [product.id, product]));
  return items.map((product) => {
    if (product.business_product_code) return product;
    const seeded = seededById.get(product.id);
    if (!seeded?.business_product_code) return { ...product, code_generation_status: product.code_generation_status || "incomplete" as const };
    return {
      ...product,
      business_product_code: seeded.business_product_code,
      supplier_item_code: product.supplier_item_code || seeded.supplier_item_code || null,
      supplier_item_description: product.supplier_item_description || seeded.supplier_item_description || null,
      supplier_code: product.supplier_code || seeded.supplier_code || null,
      designer_id: product.designer_id || seeded.designer_id || null,
      designer_code: product.designer_code || seeded.designer_code || null,
      category_code: product.category_code || seeded.category_code || null,
      design_number: product.design_number || seeded.design_number || null,
      piece_serial: product.piece_serial || seeded.piece_serial || null,
      barcode: seeded.business_product_code,
      barcode_value: seeded.business_product_code,
      qr_payload: product.qr_payload || seeded.qr_payload || `/products/${encodeURIComponent(product.id)}?source=scan`,
      code_generation_status: product.code_generation_status || "generated",
    };
  });
};

function useBuildStore() {
  const authSession=useAuth();
  const pathname=usePathname();
  const hydrationScope=`${authSession.user?.id||""}:${authSession.user?.businessId||""}`;
  const liveBusiness = authSession.user?.source === 'supabase' || process.env.NEXT_PUBLIC_OPERATIONAL_BACKEND === 'supabase' || (process.env.NODE_ENV === 'production' && !isDemoClient());
  const initialData = useMemo(() => liveBusiness ? null : loadTemporaryLocalData(), [liveBusiness]);
  const businessNamingRule = useBusinessNamingRule();
  const baseline = liveBusiness ? {...Object.fromEntries(Object.entries(seed).map(([key,value])=>[key,Array.isArray(value)?[]:value])),businessGroup:{id:authSession.user?.businessId || '',name:authSession.user?.businessName || '',business_type:'',created_at:''}} as typeof seed : seed;
  // Start false on both server and client so server-backed forms cannot initialize
  // against the bundled demo tenant before the authenticated snapshot arrives.
  const [operationalHydrated, setOperationalHydrated] = useState(false);
  const [purchaseBranchesLoaded, setPurchaseBranchesLoaded] = useState(false);
  const [operationalLoadError, setOperationalLoadError] = useState("");
  const [hydrationAttempt, setHydrationAttempt] = useState(0);
  const isSyntheticDemo = Boolean(
    isDemoClient() ||
      (initialData?.isSyntheticDemo &&
        initialData.businessGroup?.is_demo &&
        initialData.businessGroup.id === "demo-palki-2026"),
  );
  const initialActiveUserId = authSession.user?.id || initialData?.activeUserId || "";
  const baseCompanyEntities = isSyntheticDemo && initialData?.companyEntities?.length
    ? initialData.companyEntities
    : baseline.companyEntities;
  const baseLocations = isSyntheticDemo && initialData?.locations?.length
    ? initialData.locations
    : baseline.locations;
  const baseBusinessGroup = isSyntheticDemo && initialData?.businessGroup
    ? initialData.businessGroup
    : baseline.businessGroup;
  const baseUsers = isSyntheticDemo && initialData?.users?.length ? initialData.users : (initialData?.users ?? baseline.users);
  const initialActiveEntityId = initialData?.activeEntityId
    ?? baseUsers.find((u) => u.id === initialActiveUserId)?.default_company_entity_id
    ?? baseCompanyEntities[0]?.id;
  const [businessGroup, setBusinessGroup] = useState(baseBusinessGroup);
  const [companyEntities, setCompanyEntities] = useState(baseCompanyEntities);
  const [users, setUsers] = useState<T.User[]>(baseUsers);
  const [entityAccess, setEntityAccess] = useState<T.EntityAccess[]>(
    isSyntheticDemo && initialData?.entityAccess?.length
      ? initialData.entityAccess
      : (initialData?.entityAccess ?? baseline.entityAccess),
  );
  const [parties, setParties] = useState<T.ExternalParty[]>(initialData?.parties ?? baseline.parties);
  const [locations, setLocations] = useState(baseLocations);
  const [analyticsAsOf] = useState<string | null>(
    isSyntheticDemo || isDemoClient()
      ? (initialData?.analyticsAsOf || "2026-09-22T12:00:00.000Z")
      : null,
  );
  const initialPurchases = initialData?.purchases ?? baseline.purchases;
  const initialPurchaseLines = initialData?.purchaseLines ?? baseline.purchaseLines;
  const initialInventoryUnits = initialData?.inventoryUnits ?? baseline.inventoryUnits;
  const [initialRecords] = useState(() => {
  const initialProductsBase = initialData?.products ? migrateProductsForBusinessCodes(initialData.products) : baseline.products;
  const initialItemMasters = isSyntheticDemo && initialData?.itemMasters?.length
    ? initialData.itemMasters
    : buildItemMastersFromRecords({
        businessId: baseBusinessGroup.id,
        existing: initialData?.itemMasters ?? [],
        products: initialProductsBase,
        purchases: initialPurchases,
        purchaseLines: initialPurchaseLines,
        inventoryUnits: initialInventoryUnits,
        parties: initialData?.parties ?? baseline.parties,
      });
  const initialProducts = isSyntheticDemo
    ? initialProductsBase
    : linkProductsToItemMasters(initialProductsBase, initialItemMasters);
  const linkedInitialPurchaseLines = isSyntheticDemo
    ? initialPurchaseLines
    : linkPurchaseLinesToItemMasters(initialPurchaseLines, initialPurchases, initialProducts, initialItemMasters);
  return {initialProducts, initialItemMasters, linkedInitialPurchaseLines};
  });
  const {initialProducts, initialItemMasters, linkedInitialPurchaseLines} = initialRecords;
  const [products, setProducts] = useState<T.Product[]>(initialProducts);
  const [itemMasters, setItemMasters] = useState<T.ItemMaster[]>(initialItemMasters);
  const knownItemMasterIds = useRef(new Set(initialItemMasters.map((item) => item.id)));
  const [productVersions, setProductVersions] = useState<T.ProductVersion[]>(initialData?.productVersions ?? baseline.productVersions);
  const [components, setComponents] = useState<T.ProductComponent[]>(initialData?.components ?? baseline.components);
  const [visualFingerprints, setVisualFingerprints] = useState<T.ProductVisualFingerprint[]>(initialData?.visualFingerprints ?? []);
  const [visualAttributes, setVisualAttributes] = useState<T.ProductVisualAttribute[]>(initialData?.visualAttributes ?? []);
  const [visualComponents, setVisualComponents] = useState<T.ProductVisualComponent[]>(initialData?.visualComponents ?? []);
  const [visualEmbeddings, setVisualEmbeddings] = useState<T.ProductVisualEmbedding[]>(initialData?.visualEmbeddings ?? []);
  const [visualSuggestions, setVisualSuggestions] = useState<T.ProductVisualSuggestion[]>(initialData?.visualSuggestions ?? []);
  const [media, setMedia] = useState<T.ProductMedia[]>(initialData?.media ?? baseline.media);
  const [purchases, setPurchases] = useState<T.PurchaseEntry[]>(initialPurchases);
  const [purchaseLines, setPurchaseLines] = useState<T.PurchaseLineItem[]>(linkedInitialPurchaseLines);
  const [purchaseLineAllocations, setPurchaseLineAllocations] = useState<T.PurchaseLineItemAllocation[]>(initialData?.purchaseLineAllocations ?? []);
  const [supplierDocuments, setSupplierDocuments] = useState<T.SupplierDocument[]>(initialData?.supplierDocuments ?? []);
  const [inventoryUnits, setInventoryUnits] = useState<T.InventoryUnit[]>(initialInventoryUnits);
  const [movements, setMovements] = useState<T.InventoryMovement[]>(linkMovementsToItemMasters(initialData?.movements ?? baseline.movements, initialProducts));
  const [designs] = useState(baseline.designs);
  const [khakas] = useState(baseline.khakas);
  const [jobs, setJobs] = useState<T.ProductionJob[]>(initialData?.jobs ?? baseline.jobs);
  const [qcRecords, setQcRecords] = useState<T.QCRecord[]>(initialData?.qcRecords ?? baseline.qcRecords);
  const [saleEntries, setSaleEntries] = useState<T.SaleEntry[]>(initialData?.saleEntries ?? baseline.saleEntries);
  const [saleLines, setSaleLines] = useState<T.SaleLineItem[]>(initialData?.saleLines ?? baseline.saleLines);
  const [salesReturns, setSalesReturns] = useState<T.SalesReturn[]>(initialData?.salesReturns ?? []);
  const [interactions, setInteractions] = useState<T.CustomerInteraction[]>(initialData?.interactions ?? baseline.interactions);
  const [customerPassports, setCustomerPassports] = useState<T.CustomerPassport[]>(initialData?.customerPassports ?? baseline.customerPassports);
  const [customerPreferences, setCustomerPreferences] = useState<T.CustomerPreference[]>(initialData?.customerPreferences ?? baseline.customerPreferences);
  const [customerAuthIdentities, setCustomerAuthIdentities] = useState<T.CustomerAuthIdentity[]>(initialData?.customerAuthIdentities ?? baseline.customerAuthIdentities);
  const [customerCarts, setCustomerCarts] = useState<T.CustomerCart[]>(initialData?.customerCarts ?? []);
  const [customerCartItems, setCustomerCartItems] = useState<T.CustomerCartItem[]>(initialData?.customerCartItems ?? []);
  const [discountRequests, setDiscountRequests] = useState<T.DiscountRequest[]>(initialData?.discountRequests ?? baseline.discountRequests);
  const [orders, setOrders] = useState<T.OrderRequest[]>(initialData?.orders ?? baseline.orders);
  const [orderItems] = useState(baseline.orderItems);
  const [boards, setBoards] = useState<T.MessageBoard[]>(initialData?.boards ?? baseline.boards);
  const [boardMessages, setBoardMessages] = useState<T.BoardMessage[]>(initialData?.boardMessages ?? baseline.boardMessages);
  const [accounting, setAccounting] = useState<T.AccountingTransaction[]>(initialData?.accounting ?? baseline.accounting);
  const [legacy, setLegacy] = useState<T.LegacyERPRecord[]>(initialData?.legacy ?? baseline.legacy);
  const [rawEvents, setRawEvents] = useState<T.RawDataEvent[]>(initialData?.rawEvents ?? baseline.rawEvents);
  const [activity, setActivity] = useState<T.ActivityLog[]>(initialData?.activity ?? baseline.activity);
  const [jobIssueSlips, setJobIssueSlips] = useState<T.JobIssueSlip[]>(initialData?.jobIssueSlips ?? []);
  const [jobIssueLineItems, setJobIssueLineItems] = useState<T.JobIssueLineItem[]>(initialData?.jobIssueLineItems ?? []);
  const [jobReceives, setJobReceives] = useState<T.JobReceive[]>(initialData?.jobReceives ?? []);
  const [jobReceiveLines, setJobReceiveLines] = useState<T.JobReceiveLine[]>(initialData?.jobReceiveLines ?? []);
  const [productionOutputs, setProductionOutputs] = useState<T.ProductionOutput[]>(initialData?.productionOutputs ?? []);
  const [productionOutputInputs, setProductionOutputInputs] = useState<T.ProductionOutputInput[]>(initialData?.productionOutputInputs ?? []);
  const [jobReceiveRecords, setJobReceiveRecords] = useState<T.JobReceiveRecord[]>(initialData?.jobReceiveRecords ?? []);
  const [finishedGoodsTags, setFinishedGoodsTags] = useState<T.FinishedGoodsTag[]>(initialData?.finishedGoodsTags ?? []);
  const [printQueue, setPrintQueue] = useState<T.PrintQueueItem[]>(initialData?.printQueue ?? []);
  const [generatedReports, setGeneratedReports] = useState<T.GeneratedReport[]>(initialData?.generatedReports ?? []);
  const [alterationRequests, setAlterationRequests] = useState<T.AlterationRequest[]>(initialData?.alterationRequests ?? []);
  const [workItems, setWorkItems] = useState<WorkItem[]>(initialData?.workItems ?? []);
  const [operationalEvents, setOperationalEvents] = useState<OperationalEvent[]>(initialData?.operationalEvents ?? []);
  const [fieldProvenance, setFieldProvenance] = useState<FieldProvenance[]>(initialData?.fieldProvenance ?? []);
  const [purchaseReturns, setPurchaseReturns] = useState<T.PurchaseReturn[]>(initialData?.purchaseReturns ?? []);
  const [debitCreditNotes, setDebitCreditNotes] = useState<T.DebitCreditNote[]>(initialData?.debitCreditNotes ?? []);
  const initialPeople = (initialData?.personProfiles ?? baseline.personProfiles).map((profile) => {
    const linkedUser = (initialData?.users ?? baseline.users).find((user) => user.id === profile.linked_user_id);
    const profileType = normalizePersonProfileType(profile);
    const rolePreset = profile.role_preset || (profileType === "external_worker" ? "external_worker" : linkedUser?.role || profile.role_label);
    const base: T.PersonProfile = {
      ...profile,
      email: profile.email || linkedUser?.email || null,
      profile_type: profileType,
      role_preset: rolePreset,
      department: profile.department || (rolePreset === "warehouse" ? "inventory" : rolePreset === "salesperson" ? "sales" : rolePreset === "production_manager" ? "production" : rolePreset === "designer" ? "catalogue" : rolePreset),
      assigned_location_id: profile.assigned_location_id || null,
      function_access: profile.function_access || [],
      allowed_forms: profile.allowed_forms || [],
      allowed_actions: profile.allowed_actions || [],
      allowed_modules: profile.allowed_modules || [],
      field_visibility: profile.field_visibility || {},
      record_scope: profile.record_scope || {},
      default_landing_page: profile.default_landing_page ?? (profileType === "internal_user" ? "/my-work" : null),
      visible_sections: profile.visible_sections || [],
      quick_actions: profile.quick_actions || [],
      search_enabled: profile.search_enabled ?? profileType === "internal_user",
      scan_enabled: profile.scan_enabled ?? (profileType === "internal_user" && ["owner", "admin", "warehouse", "production_manager", "salesperson", "designer"].includes(rolePreset)),
      work_types: profile.work_types || [],
      rate_history: profile.rate_history || [],
    };
    return { ...base, dashboard_type: getDashboardTypeForPerson(base) };
  });
  const [personProfiles, setPersonProfiles] = useState<T.PersonProfile[]>(initialPeople);
  const [personDocuments, setPersonDocuments] = useState<T.PersonDocument[]>(initialData?.personDocuments ?? baseline.personDocuments);
  const [personCapabilities, setPersonCapabilities] = useState<T.PersonCapability[]>(initialData?.personCapabilities ?? baseline.personCapabilities);
  const [personAssignments, setPersonAssignments] = useState<T.PersonAssignment[]>(initialData?.personAssignments ?? baseline.personAssignments);
  const [personPerformanceSnapshots, setPersonPerformanceSnapshots] = useState<T.PersonPerformanceSnapshot[]>(initialData?.personPerformanceSnapshots ?? baseline.personPerformanceSnapshots);
  const [activeUserId, setActiveUserId] = useState(initialActiveUserId);
  const [activeEntityId, setActiveEntityId] = useState(initialActiveEntityId);
  const activeUser = users.find((u) => u.id === (liveBusiness ? authSession.user?.id : activeUserId)) || {
    id: authSession.user?.id || '', name: authSession.user?.name || authSession.user?.email || '', email:authSession.user?.email || '',phone:'',role:authSession.user?.role || 'viewer',default_company_entity_id:'',created_at:'',
  };
  const defaultEntity = companyEntities.find((e) => e.id === activeEntityId) || companyEntities[0] || {id:'',name:'',legal_name:'',entity_type:'retail' as const,owner_user_id:'',created_at:''};
  const defaultStockLocation = locations.find((l) => l.company_entity_id === defaultEntity?.id && ["godown", "shop_floor", "display"].includes(l.location_type)) || locations[0];
  const retailEntity = companyEntities.find((e) => e.entity_type === "retail") || defaultEntity;
  const retailLocation = locations.find((l) => l.company_entity_id === retailEntity?.id && ["shop_floor", "display"].includes(l.location_type)) || defaultStockLocation;
  const personForUser = (userId?: string | null) => userId ? personProfiles.find((profile) => profile.linked_user_id === userId) || null : null;
  const personForParty = (partyId?: string | null) => partyId ? personProfiles.find((profile) => profile.linked_external_party_id === partyId) || null : null;
  const personIdForActor = (actorUserId?: string | null) => personForUser(actorUserId)?.id || null;
  const versionsByProduct = useMemo(() => {
    const groups = new Map<string, typeof productVersions>();
    for (const version of productVersions) {
      const rows = groups.get(version.product_passport_id) || [];
      rows.push(version); groups.set(version.product_passport_id, rows);
    }
    groups.forEach(rows => rows.sort((a, b) => a.version_number - b.version_number));
    return groups;
  }, [productVersions]);
  const getProductVersions = (productId: string) => [...(versionsByProduct.get(productId) || [])];
  const getCurrentProductVersion = (productId: string) => versionsByProduct.get(productId)?.at(-1) || null;
  const stageForInwardItem = (itemType: CreateInwardProductInput["item_type"], category: string): T.ProductVersionStage => {
    if (itemType === "sample") return "ready_for_sale";
    if (itemType === "finished_good") return "finished_good";
    if (itemType === "component") return "embroidered_fabric";
    if (itemType === "fabric_raw_material" || category.toLowerCase().includes("fabric")) return "raw_fabric";
    return "ready_for_sale";
  };
  useEffect(() => {
    // Server-backed modes: do not treat localStorage as operational SoT.
    // Keep local snapshot only for offline recovery / local synthetic demo.
    if (isServerBackedClient() && !isSyntheticDemo) return;
    saveTemporaryLocalData({
      isSyntheticDemo: isSyntheticDemo || undefined,
      businessGroup: isSyntheticDemo ? businessGroup : undefined,
      companyEntities: isSyntheticDemo ? companyEntities : undefined,
      locations: isSyntheticDemo ? locations : undefined,
      analyticsAsOf: analyticsAsOf || undefined,
      users,
      entityAccess,
      parties,
      products,
      itemMasters,
      productVersions,
      components,
      visualFingerprints,
      visualAttributes,
      visualComponents,
      visualEmbeddings,
      visualSuggestions,
      media,
      purchases,
      purchaseLines,
      purchaseLineAllocations,
      supplierDocuments,
      inventoryUnits,
      movements,
      jobs,
      qcRecords,
      saleEntries,
      saleLines,
      salesReturns,
      interactions,
      customerPassports,
      customerPreferences,
      customerAuthIdentities,
      customerCarts,
      customerCartItems,
      discountRequests,
      orders,
      boards,
      boardMessages,
      accounting,
      legacy,
      rawEvents,
      activity,
      operationalEvents,
      fieldProvenance,
      jobIssueSlips,
      jobIssueLineItems,
      jobReceives,
      jobReceiveLines,
      productionOutputs,
      productionOutputInputs,
      jobReceiveRecords,
      finishedGoodsTags,
      printQueue,
      generatedReports,
      alterationRequests,
      workItems,
      purchaseReturns,
      debitCreditNotes,
      personProfiles,
      personDocuments,
      personCapabilities,
      personAssignments,
      personPerformanceSnapshots,
      activeUserId,
      activeEntityId,
    });
  }, [
    isSyntheticDemo,
    businessGroup,
    companyEntities,
    locations,
    analyticsAsOf,
    users,
    entityAccess,
    parties,
    products,
    itemMasters,
    productVersions,
    components,
    visualFingerprints,
    visualAttributes,
    visualComponents,
    visualEmbeddings,
    visualSuggestions,
    media,
    purchases,
    purchaseLines,
    purchaseLineAllocations,
    supplierDocuments,
    inventoryUnits,
    movements,
    jobs,
    qcRecords,
    saleEntries,
    saleLines,
    salesReturns,
    interactions,
    customerPassports,
    customerPreferences,
    customerAuthIdentities,
    customerCarts,
    customerCartItems,
    discountRequests,
    orders,
    boards,
    boardMessages,
    accounting,
    legacy,
    rawEvents,
    activity,
    operationalEvents,
    fieldProvenance,
    jobIssueSlips,
    jobIssueLineItems,
    jobReceives,
    jobReceiveLines,
    productionOutputs,
    productionOutputInputs,
    jobReceiveRecords,
    finishedGoodsTags,
    printQueue,
    generatedReports,
    alterationRequests,
    workItems,
    purchaseReturns,
    debitCreditNotes,
    personProfiles,
    personDocuments,
    personCapabilities,
    personAssignments,
    personPerformanceSnapshots,
    activeUserId,
    activeEntityId,
  ]);

  // Hydrate from Postgres (demo snapshot or operational query) on mount + focus.
  const applyOperationalSnapshot = (data: TemporaryLocalData) => {
    if (data.users) setUsers(data.users);
    if (data.personProfiles) setPersonProfiles(data.personProfiles);
    if (data.entityAccess) setEntityAccess(data.entityAccess);
    if (data.activeUserId) setActiveUserId(data.activeUserId);
    if (data.companyEntities) setPurchaseBranchesLoaded(true);
    if (data.businessGroup) setBusinessGroup(data.businessGroup);
    if (data.companyEntities) {
      setCompanyEntities(data.companyEntities);
      setActiveEntityId((current) => data.companyEntities!.some((e) => e.id === current) ? current : data.companyEntities![0]?.id || "");
    }
    if (data.locations) setLocations(data.locations);
    if (data.parties) setParties(data.parties);

    const nextProducts = data.products;
    const nextPurchases = data.purchases;
    const nextPurchaseLines = data.purchaseLines;
    const nextUnits = data.inventoryUnits;
    const nextParties = data.parties;
    if (nextProducts) {
      const catalogue = deriveCatalogue({
        businessId: data.businessGroup?.id || businessGroup.id,
        products: nextProducts,
        itemMasters: data.itemMasters,
        purchases: nextPurchases,
        purchaseLines: nextPurchaseLines,
        inventoryUnits: nextUnits,
        parties: nextParties,
      });
      setItemMasters(catalogue.itemMasters);
      setProducts(catalogue.products);
      if (catalogue.purchaseLines) setPurchaseLines(catalogue.purchaseLines);
    } else if (data.itemMasters) {
      setItemMasters(data.itemMasters);
    }
    if (data.productVersions) setProductVersions(data.productVersions);
    if (data.inventoryUnits) setInventoryUnits(data.inventoryUnits);
    if (data.movements) setMovements(data.movements);
    if (data.purchases) setPurchases(data.purchases);
    if (data.purchaseLines && !nextProducts) setPurchaseLines(data.purchaseLines);
    if (data.saleEntries) setSaleEntries(data.saleEntries);
    if (data.saleLines) setSaleLines(data.saleLines);
    if (data.salesReturns) setSalesReturns(data.salesReturns);
    if (data.jobs) setJobs(data.jobs);
    if (data.jobIssueSlips) setJobIssueSlips(data.jobIssueSlips);
    if (data.jobReceives) setJobReceives(data.jobReceives);
    if (data.jobReceiveRecords) setJobReceiveRecords(data.jobReceiveRecords);
    if (data.customerPassports) setCustomerPassports(data.customerPassports);
    if (data.purchaseReturns) setPurchaseReturns(data.purchaseReturns);
    if (data.media) setMedia(data.media);
    if (data.accounting) setAccounting(data.accounting);
  };

  const usesOperationalBackend = () => isOperationalBackendPreferred() && !isSyntheticDemo;

  /** Seed demo ids must never be sent as claimedBusinessId against staging JWT membership. */
  const claimedOperationalBusinessId = () => {
    const id = String(businessGroup?.id || "");
    if (!id || id.startsWith("grp-") || id.startsWith("ent-") || id.startsWith("loc-")) return null;
    return id;
  };

  const refreshOperationalFromServer = async () => {
    const result = await refreshOperationalCache(hydrationScope);
    if (!result.ok || !result.data) {
      throw new Error(result.error || "Failed to refresh operational data from server.");
    }
    if (result.requestSeq < appliedSnapshotSeq.current) return result;
    appliedSnapshotSeq.current = result.requestSeq;
    setOperationalSnapshotComplete(result.complete !== false);
    applyOperationalSnapshot(result.data);
    void writeLargeCache(`snapshot:v2:${hydrationScope}`, { data: result.data, complete: result.complete !== false });
    return result;
  };

  const lastHydratedAt = useRef(0);
  const appliedSnapshotSeq = useRef(0);
  const currentHydrationScope = useRef(hydrationScope);
  currentHydrationScope.current = hydrationScope;
  const snapshotCacheApplied = useRef(false);
  useEffect(() => {
    if (!isServerBackedClient()) {
      setOperationalHydrated(true);
      return;
    }
    const screenSpecific = pathname === "/purchase" || pathname === "/sales" || pathname === "/sales/record-sale" || pathname === "/production" || pathname === "/intelligence" || /^\/products\/[^/]+\/passport$/.test(pathname);
    if (screenSpecific && !isDemoClient()) setOperationalHydrated(true);
    if(authSession.status!=="authenticated"||!authSession.user?.businessId)return;
    setOperationalLoadError("");
    let cancelled = false;
    const snapshotCacheKey = `snapshot:v2:${hydrationScope}`;
    // Open forms from this account's last snapshot on the device while the fresh one loads.
    if (!lastHydratedAt.current && !snapshotCacheApplied.current) {
      void readLargeCache<{ data: TemporaryLocalData; complete: boolean }>(snapshotCacheKey).then((cached) => {
        if (cancelled || !cached?.data || lastHydratedAt.current || snapshotCacheApplied.current) return;
        snapshotCacheApplied.current = true;
        setOperationalSnapshotComplete(cached.complete);
        applyOperationalSnapshot(cached.data);
        setOperationalHydrated(true);
      });
    }
    const apply = async () => {
      // Commits refresh explicitly; focus/navigation only re-download the full snapshot occasionally.
      if (lastHydratedAt.current && Date.now() - lastHydratedAt.current < 60000) return;
      try {
        const result = await hydrateOperationalFromServer(hydrationScope);
        // Moving to another screen re-runs this effect but keeps the same account. A snapshot
        // for this account that arrives afterwards is still applied, rather than discarded and
        // downloaded again by the next screen. A different account never receives it.
        if (cancelled && currentHydrationScope.current !== hydrationScope) return;
        if (!result.ok || !result.data) { lastHydratedAt.current = 0; setOperationalLoadError("Your records could not be loaded. Check your connection and retry."); return; }
        // A refresh after a commit may already have applied a newer snapshot.
        if (result.requestSeq < appliedSnapshotSeq.current) return;
        appliedSnapshotSeq.current = result.requestSeq;
        lastHydratedAt.current = Date.now();
        setOperationalLoadError("");
        setOperationalSnapshotComplete(result.complete !== false);
        applyOperationalSnapshot(result.data);
        setOperationalHydrated(true);
        void writeLargeCache(snapshotCacheKey, { data: result.data, complete: result.complete !== false });
      } catch {
        if (cancelled) return;
        setOperationalLoadError("Your records could not be loaded. Check your connection and retry.");
        lastHydratedAt.current = 0;
      }
    };
    // Screen-specific homes load their own bounded data first. Warm the snapshot once
    // they are idle so the forms opened from them do not wait for it. The first idle moment
    // comes while the home's own requests are still in flight, so wait for those first:
    // the snapshot download and its processing otherwise delayed the first Sales results.
    const browser = window as Window & { requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    const deferred = screenSpecific && !isDemoClient();
    let idleId: number | undefined;
    const timerId = deferred ? window.setTimeout(() => {
      idleId = browser.requestIdleCallback?.(() => void apply(), { timeout: 3000 });
      if (idleId === undefined) void apply();
    }, 2000) : undefined;
    if (!deferred) void apply();
    const onFocus = () => { void apply(); };
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      if (idleId !== undefined) browser.cancelIdleCallback?.(idleId);
      if (timerId !== undefined) window.clearTimeout(timerId);
      window.removeEventListener("focus", onFocus);
    };
  }, [hydrationAttempt,authSession.status,hydrationScope,authSession.user?.businessId,pathname]);

  // Demo deployment: persist committed operational state to Postgres snapshot (debounced).
  useEffect(() => {
    if (!isDemoClient() || !isSyntheticDemo) return;
    const handle = window.setTimeout(() => {
      void persistDemoOperationalState({
        isSyntheticDemo: true,
        businessGroup,
        companyEntities,
        locations,
        analyticsAsOf: analyticsAsOf || undefined,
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
        salesReturns,
        jobs,
        jobIssueSlips,
        jobReceives,
        jobReceiveRecords,
        customerPassports,
        purchaseReturns,
        media,
        accounting,
        activeUserId,
        activeEntityId,
      });
    }, 1200);
    return () => window.clearTimeout(handle);
  }, [
    isSyntheticDemo,
    parties,
    products,
    inventoryUnits,
    movements,
    purchases,
    saleEntries,
    jobs,
    salesReturns,
    purchaseReturns,
  ]);

  const nextStageForJob = (stage: T.JobStage): T.ProductVersionStage => {
    if (stage === "dyer") return "dyed_fabric";
    if (stage === "karigar") return "embroidered_fabric";
    if (stage === "tailor") return "stitched_garment";
    if (stage === "finishing") return "finished_good";
    if (stage === "qc") return "correction";
    return "embroidered_fabric";
  };

  const logEvent = (input: LogInput) => {
    const created_at = new Date().toISOString();
    const active_phase = getClientActivePhase();
    const actor_person_profile_id = personIdForActor(input.actor_user_id);
    const raw: T.RawDataEvent = {
      id: id("raw"),
      created_at,
      active_phase,
      ...input,
      raw_payload: { ...input.raw_payload, active_phase, actor_person_profile_id },
      normalized_payload: { ...(input.normalized_payload ?? {}), active_phase, actor_person_profile_id },
    };
    const act: T.ActivityLog = {
      id: id("act"),
      entity_type: input.entity_type,
      entity_id: input.entity_id,
      action: input.event_type,
      actor_user_id: input.actor_user_id,
      summary: input.notes || input.event_type.replaceAll("_", " "),
      created_at,
      active_phase,
    };
    setRawEvents((x) => [raw, ...x]);
    setActivity((x) => [act, ...x]);
    return raw;
  };

  const emitOperationalEvent = (input: {
    eventType: string;
    title: string;
    description?: string | null;
    linkedRecords?: Parameters<typeof createOperationalEvent>[0]["linkedRecords"];
    createdByUserId?: string | null;
    assignedUserId?: string | null;
    assignedRole?: string | null;
    beforeState?: Record<string, unknown> | null;
    afterState?: Record<string, unknown> | null;
    metadata?: Record<string, unknown> | null;
    source?: string | null;
  }) => {
    const event = createOperationalEvent({
      businessId: businessGroup.id,
      eventType: input.eventType,
      title: input.title,
      description: input.description,
      linkedRecords: input.linkedRecords,
      createdByUserId: input.createdByUserId || activeUser.id,
      assignedUserId: input.assignedUserId,
      assignedRole: input.assignedRole,
      beforeState: input.beforeState,
      afterState: input.afterState,
      metadata: input.metadata,
      source: input.source,
    });
    setOperationalEvents((current) => [event, ...current]);
    logEvent(operationalEventToLogInput(event));
    return event;
  };

  useEffect(() => {
    const step = catalogueStep({
      businessId: businessGroup.id,
      itemMasters,
      products,
      purchases,
      purchaseLines,
      inventoryUnits,
      parties,
    });
    const rebuilt = step.itemMasters, linkedProducts = step.products, linkedLines = step.purchaseLines;
    const linkedMovements = linkMovementsToItemMasters(movements, linkedProducts);

    if (JSON.stringify(rebuilt) !== JSON.stringify(itemMasters)) setItemMasters(rebuilt);
    if (JSON.stringify(linkedProducts) !== JSON.stringify(products)) setProducts(linkedProducts);
    if (JSON.stringify(linkedLines) !== JSON.stringify(purchaseLines)) setPurchaseLines(linkedLines);
    if (JSON.stringify(linkedMovements) !== JSON.stringify(movements)) setMovements(linkedMovements);

    rebuilt.forEach((item) => {
      if (knownItemMasterIds.current.has(item.id)) return;
      knownItemMasterIds.current.add(item.id);
      logEvent({
        entity_type: "item_master",
        entity_id: item.id,
        event_type: "item_master_created",
        actor_user_id: activeUser.id,
        source: "inventory_item_master_sync",
        raw_payload: item as unknown as Record<string, unknown>,
        normalized_payload: { supplier_id: item.supplier_id, supplier_item_code: item.supplier_item_code, category: item.category },
        notes: `Item Master created for ${item.item_name}`,
      });
    });
    linkedLines.forEach((line) => {
      const previous = purchaseLines.find((entry) => entry.id === line.id);
      if (!line.item_master_id || previous?.item_master_id) return;
      logEvent({ entity_type: "purchase_line_item", entity_id: line.id, event_type: "item_linked_to_invoice_line", actor_user_id: activeUser.id, source: "inventory_item_master_sync", raw_payload: { purchase_line_id: line.id, item_master_id: line.item_master_id }, normalized_payload: { item_master_id: line.item_master_id, purchase_entry_id: line.purchase_entry_id }, notes: "Invoice line linked to Item Master" });
    });
    linkedProducts.forEach((product) => {
      const previous = products.find((entry) => entry.id === product.id);
      if (!product.item_master_id || previous?.item_master_id) return;
      logEvent({ entity_type: "product", entity_id: product.id, event_type: "product_passport_created_from_item", actor_user_id: activeUser.id, source: "inventory_item_master_sync", raw_payload: { product_id: product.id, item_master_id: product.item_master_id }, normalized_payload: { item_master_id: product.item_master_id }, notes: "Product Passport linked to Item Master" });
    });
    linkedMovements.forEach((movement) => {
      const previous = movements.find((entry) => entry.id === movement.id);
      if (!movement.item_master_id || previous?.item_master_id || movement.movement_type !== "inward") return;
      logEvent({ entity_type: "inventory_movement", entity_id: movement.id, event_type: "inventory_inward_created", actor_user_id: activeUser.id, source: "inventory_item_master_sync", raw_payload: movement as unknown as Record<string, unknown>, normalized_payload: { product_id: movement.product_id, item_master_id: movement.item_master_id, quantity: movement.quantity }, notes: "Inventory inward linked to Item Master" });
    });
    // State reconciliation deliberately depends on operational record collections.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessGroup.id, parties, products, purchases, purchaseLines, inventoryUnits, movements, itemMasters]);

  const trackFieldProvenance = (input: Omit<RecordFieldProvenanceInput, "businessId">) => {
    const row = recordFieldProvenance({ ...input, businessId: businessGroup.id });
    setFieldProvenance((current) => [row, ...current]);
    return row;
  };

  const switchActiveUser = (userId: string) => {
    const nextUser = users.find((user) => user.id === userId);
    if (!nextUser || liveBusiness) return;
    setActiveUserId(userId);
    if (nextUser.default_company_entity_id) setActiveEntityId(nextUser.default_company_entity_id);
  };

  const addPhotoEvidence = (input: Partial<T.ProductMedia> & { purpose: T.MediaPurpose }) => {
    // TODO: Production media must use durable storage such as Supabase Storage, S3, or Cloudinary.
    // The generated/local fallback keeps development workflows usable but is not a production photo store.
    const item: T.ProductMedia = { id: id("media"), media_type: "image", media_url: generatedEvidenceImage(input.purpose), uploaded_by: "u-warehouse", uploaded_at: new Date().toISOString(), notes: "Evidence attached to workflow action", ...input } as T.ProductMedia;
    setMedia((x) => [item, ...x]);
    logEvent({ entity_type: input.product_id ? "product" : input.entity_type || "media", entity_id: input.product_id || input.entity_id || item.id, event_type: "photo_evidence_added", actor_user_id: item.uploaded_by, source: "photo_upload", raw_payload: item, normalized_payload: { media_id: item.id, purpose: item.purpose }, notes: `Photo added: ${item.purpose}` });
    return item.id;
  };

  const ensureVisualFingerprint = (productId: string, productVersionId?: string | null) => {
    const existing = visualFingerprints.find((item) => item.product_passport_id === productId && (productVersionId ? item.product_version_id === productVersionId : true));
    if (existing) return existing;
    const product = products.find((item) => item.id === productId);
    const created_at = new Date().toISOString();
    const fingerprint: T.ProductVisualFingerprint = {
      id: id("vfp"),
      product_passport_id: productId,
      product_version_id: productVersionId || getCurrentProductVersion(productId)?.id || null,
      product_type: product?.product_type || null,
      primary_category: product?.category || null,
      fabric: product?.product_type?.toLowerCase().includes("fabric") ? product.product_type : null,
      colour_family: product?.color_note || null,
      colour_notes: product?.color_note || null,
      occasion: null,
      style_tags: [],
      work_type: null,
      embroidery_type: null,
      print_type: null,
      weave_type: null,
      texture_notes: null,
      drape_notes: null,
      density_score: null,
      contrast_score: null,
      harmony_score: null,
      extraction_status: "not_started",
      component_status: "not_started",
      embedding_status: "not_started",
      ai_preview_status: "not_generated",
      catalogue_photo_status: "photo_needed",
      design_completion_status: "empty",
      created_at,
      updated_at: created_at,
    };
    setVisualFingerprints((current) => [fingerprint, ...current]);
    return fingerprint;
  };

  const fingerprintPatchForAttribute = (attribute: VisualAttributeInput): Partial<T.ProductVisualFingerprint> => {
    const key = attribute.attribute_key;
    if (key === "product_type") return { product_type: attribute.attribute_value };
    if (key === "category") return { primary_category: attribute.attribute_value };
    if (key === "fabric_type") return { fabric: attribute.attribute_value };
    if (key === "colour_family") return { colour_family: attribute.attribute_value };
    if (key === "exact_colour_note") return { colour_notes: attribute.attribute_value };
    if (key === "occasion") return { occasion: attribute.attribute_value };
    if (key === "work_type") return { work_type: attribute.attribute_value };
    if (key === "embroidery_type") return { embroidery_type: attribute.attribute_value };
    if (key === "print_type") return { print_type: attribute.attribute_value };
    if (key === "weave_type") return { weave_type: attribute.attribute_value };
    if (key === "texture") return { texture_notes: attribute.attribute_value };
    if (key === "drape") return { drape_notes: attribute.attribute_value };
    if (key === "ai_preview_status") return { ai_preview_status: attribute.attribute_value as T.AIPreviewStatus };
    if (key === "catalogue_photo_status") return { catalogue_photo_status: attribute.attribute_value as T.CataloguePhotoStatus };
    if (key === "style_tags") return { style_tags: attribute.attribute_value.split(",").map((item) => item.trim()).filter(Boolean) };
    return {};
  };

  const upsertVisualAttribute = (input: VisualAttributeInput) => {
    const value = input.attribute_value.trim();
    if (!input.product_passport_id || !input.attribute_group || !input.attribute_key || !value) return null;
    const created_at = new Date().toISOString();
    const fingerprint = ensureVisualFingerprint(input.product_passport_id, input.product_version_id || null);
    const existing = visualAttributes.find((item) =>
      item.product_passport_id === input.product_passport_id &&
      item.product_version_id === (input.product_version_id || null) &&
      item.attribute_group === input.attribute_group &&
      item.attribute_key === input.attribute_key,
    );
    const approved = input.approved ?? ["owner", "admin"].includes(activeUser.role);
    const row: T.ProductVisualAttribute = {
      id: existing?.id || id("vattr"),
      product_passport_id: input.product_passport_id,
      product_version_id: input.product_version_id || null,
      visual_fingerprint_id: fingerprint.id,
      attribute_group: input.attribute_group,
      attribute_key: input.attribute_key,
      attribute_value: value,
      source: input.source || "manual",
      confidence: input.confidence ?? (input.source === "manual" || !input.source ? 1 : null),
      approved,
      approved_by: approved ? activeUser.id : null,
      evidence_media_ids: input.evidence_media_ids || existing?.evidence_media_ids || null,
      notes: input.notes || existing?.notes || null,
      created_at: existing?.created_at || created_at,
      updated_at: created_at,
    };
    setVisualAttributes((current) => existing ? current.map((item) => item.id === existing.id ? row : item) : [row, ...current]);
    const fingerprintPatch = fingerprintPatchForAttribute({ ...input, attribute_value: value });
    setVisualFingerprints((current) => current.map((item) => item.id === fingerprint.id ? { ...item, ...fingerprintPatch, extraction_status: item.extraction_status === "not_started" ? "draft" : item.extraction_status, design_completion_status: item.design_completion_status === "empty" ? "draft" : item.design_completion_status, updated_at: created_at } : item));
    logEvent({ entity_type: "product", entity_id: input.product_passport_id, event_type: "design_dna_attribute_saved", actor_user_id: activeUser.id, source: "design_dna", raw_payload: row as unknown as Record<string, unknown>, normalized_payload: { attribute_group: row.attribute_group, attribute_key: row.attribute_key, source: row.source, approved: row.approved }, notes: `${row.attribute_key.replaceAll("_", " ")} saved in Visual Fingerprint` });
    return row;
  };

  const approveVisualAttribute = (attributeId: string) => {
    const existing = visualAttributes.find((item) => item.id === attributeId);
    if (!existing) return null;
    const updated_at = new Date().toISOString();
    const row = { ...existing, approved: true, approved_by: activeUser.id, updated_at };
    setVisualAttributes((current) => current.map((item) => item.id === attributeId ? row : item));
    logEvent({ entity_type: "product", entity_id: row.product_passport_id, event_type: "design_dna_attribute_approved", actor_user_id: activeUser.id, source: "design_dna", raw_payload: row as unknown as Record<string, unknown>, normalized_payload: { attribute_key: row.attribute_key }, notes: `${row.attribute_key.replaceAll("_", " ")} approved` });
    return row;
  };

  const addVisualComponent = (input: VisualComponentInput) => {
    if (!input.product_passport_id || !input.component_type || !input.component_name.trim()) return null;
    const created_at = new Date().toISOString();
    const fingerprint = ensureVisualFingerprint(input.product_passport_id, input.product_version_id || null);
    const row: T.ProductVisualComponent = {
      id: id("vcomp"),
      product_passport_id: input.product_passport_id,
      product_version_id: input.product_version_id || null,
      visual_fingerprint_id: fingerprint.id,
      component_type: input.component_type,
      component_name: input.component_name.trim(),
      description: input.description || null,
      colour_family: input.colour_family || null,
      fabric: input.fabric || null,
      work_type: input.work_type || null,
      embroidery_type: input.embroidery_type || null,
      pattern_type: input.pattern_type || null,
      motif_type: input.motif_type || null,
      placement_notes: input.placement_notes || null,
      density_score: input.density_score ?? null,
      media_id: input.media_id || null,
      source: input.source || "manual",
      confidence: input.confidence ?? (input.source === "manual" || !input.source ? 1 : null),
      approved: ["owner", "admin"].includes(activeUser.role),
      approved_by: ["owner", "admin"].includes(activeUser.role) ? activeUser.id : null,
      evidence_media_ids: input.evidence_media_ids || null,
      approval_status: ["owner", "admin"].includes(activeUser.role) ? "approved" : "needs_review",
      notes: input.notes || null,
      sort_order: visualComponents.filter((component) => component.product_passport_id === input.product_passport_id).length + 1,
      created_at,
      updated_at: created_at,
    };
    setVisualComponents((current) => [row, ...current]);
    setVisualFingerprints((current) => current.map((item) => item.id === fingerprint.id ? { ...item, component_status: "in_progress", design_completion_status: item.design_completion_status === "empty" ? "draft" : item.design_completion_status, updated_at: created_at } : item));
    logEvent({ entity_type: "product", entity_id: input.product_passport_id, event_type: "design_dna_component_created", actor_user_id: activeUser.id, source: "design_dna", raw_payload: row as unknown as Record<string, unknown>, normalized_payload: { component_type: row.component_type, approved: row.approved }, notes: `${row.component_name} component added` });
    return row;
  };

  const updateVisualComponent = (componentId: string, updates: Partial<VisualComponentInput> & { approval_status?: T.VisualApprovalStatus; approved?: boolean }) => {
    const existing = visualComponents.find((item) => item.id === componentId);
    if (!existing) return null;
    const updated_at = new Date().toISOString();
    const row: T.ProductVisualComponent = {
      ...existing,
      ...updates,
      component_name: updates.component_name?.trim() || existing.component_name,
      approved: updates.approved ?? existing.approved,
      approved_by: updates.approved ? activeUser.id : existing.approved_by,
      updated_at,
    };
    setVisualComponents((current) => current.map((item) => item.id === componentId ? row : item));
    logEvent({ entity_type: "product", entity_id: row.product_passport_id, event_type: "design_dna_component_updated", actor_user_id: activeUser.id, source: "design_dna", raw_payload: row as unknown as Record<string, unknown>, normalized_payload: { component_type: row.component_type, approval_status: row.approval_status }, notes: `${row.component_name} component updated` });
    return row;
  };

  const approveVisualComponent = (componentId: string) => updateVisualComponent(componentId, { approved: true, approval_status: "approved" });

  const addDesignEvidence = (input: { product_id: string; product_version_id?: string | null; evidence_role: string; typed_media_type: T.ProductMediaType; caption?: string | null; customer_facing?: boolean }) => {
    const mediaId = addPhotoEvidence({
      product_id: input.product_id,
      product_version_id: input.product_version_id || getCurrentProductVersion(input.product_id)?.id || null,
      purpose: input.typed_media_type === "catalogue_candidate" || input.typed_media_type === "final_catalogue_photo" || input.typed_media_type === "ai_preview" ? "catalog" : "product_photo",
      typed_media_type: input.typed_media_type,
      evidence_role: input.evidence_role,
      approval_status: "needs_review",
      customer_facing: input.customer_facing || false,
      catalogue_approved: false,
      uploaded_by: activeUser.id,
      caption: input.caption || null,
      notes: input.caption || input.evidence_role.replaceAll("_", " "),
    });
    logEvent({ entity_type: "product", entity_id: input.product_id, event_type: "design_dna_evidence_uploaded", actor_user_id: activeUser.id, source: "design_dna", raw_payload: { media_id: mediaId, ...input }, normalized_payload: { media_id: mediaId, evidence_role: input.evidence_role }, notes: `${input.evidence_role.replaceAll("_", " ")} evidence added` });
    return mediaId;
  };

  const updateProductMedia = (mediaId: string, updates: Partial<T.ProductMedia>) => {
    const existing = media.find((item) => item.id === mediaId);
    if (!existing) return null;
    const row = { ...existing, ...updates, updated_at: new Date().toISOString() };
    setMedia((current) => current.map((item) => item.id === mediaId ? row : item));
    logEvent({ entity_type: "media", entity_id: mediaId, event_type: "product_media_updated", actor_user_id: activeUser.id, source: "design_dna", raw_payload: row as unknown as Record<string, unknown>, normalized_payload: { product_id: row.product_id || null, approval_status: row.approval_status || null, typed_media_type: row.typed_media_type || null }, notes: "Product media updated" });
    return row;
  };

  const approveProductMedia = (mediaId: string, customerFacing = false) => {
    const row = updateProductMedia(mediaId, { approval_status: "approved", customer_facing: customerFacing, catalogue_approved: customerFacing });
    if (row?.product_id && customerFacing) {
      const fingerprint = ensureVisualFingerprint(row.product_id, row.product_version_id || null);
      setVisualFingerprints((current) => current.map((item) => item.id === fingerprint.id ? { ...item, catalogue_photo_status: "approved", ai_preview_status: row.typed_media_type === "ai_preview" ? "approved" : item.ai_preview_status, updated_at: new Date().toISOString() } : item));
    }
    return row;
  };

  const rejectProductMedia = (mediaId: string) => updateProductMedia(mediaId, { approval_status: "rejected", customer_facing: false, catalogue_approved: false });

  const approveDesignDna = (productId: string) => {
    const fingerprint = ensureVisualFingerprint(productId, getCurrentProductVersion(productId)?.id || null);
    const updated_at = new Date().toISOString();
    const row = { ...fingerprint, extraction_status: "approved" as T.VisualFingerprintStatus, component_status: "approved" as T.VisualComponentStatus, design_completion_status: "approved" as T.DesignCompletionStatus, updated_at };
    setVisualFingerprints((current) => current.map((item) => item.id === fingerprint.id ? row : item));
    logEvent({ entity_type: "product", entity_id: productId, event_type: "design_dna_approved", actor_user_id: activeUser.id, source: "design_dna", raw_payload: row as unknown as Record<string, unknown>, normalized_payload: { design_completion_status: row.design_completion_status }, notes: "Visual Fingerprint profile approved" });
    return row;
  };

  const rejectVisualSuggestion = (suggestionId: string) => {
    const suggestion = visualSuggestions.find((item) => item.id === suggestionId);
    if (!suggestion) return null;
    const row = { ...suggestion, status: "rejected" as const, updated_at: new Date().toISOString() };
    setVisualSuggestions((current) => current.map((item) => item.id === suggestionId ? row : item));
    logEvent({ entity_type: "product", entity_id: row.product_passport_id, event_type: "design_dna_suggestion_rejected", actor_user_id: activeUser.id, source: "design_dna", raw_payload: row as unknown as Record<string, unknown>, normalized_payload: { suggestion_type: row.suggestion_type }, notes: "Visual Fingerprint suggestion rejected" });
    return row;
  };

  const acceptVisualSuggestion = (suggestionId: string, edits?: Partial<T.ProductVisualSuggestion>) => {
    const suggestion = visualSuggestions.find((item) => item.id === suggestionId);
    if (!suggestion) return null;
    const merged = { ...suggestion, ...edits };
    if (merged.suggestion_type === "attribute" && merged.attribute_group && merged.attribute_key && merged.attribute_value) {
      upsertVisualAttribute({
        product_passport_id: merged.product_passport_id,
        product_version_id: merged.product_version_id || null,
        attribute_group: merged.attribute_group,
        attribute_key: merged.attribute_key,
        attribute_value: merged.attribute_value,
        source: "ai_extracted",
        confidence: merged.confidence ?? null,
        approved: false,
        evidence_media_ids: merged.evidence_media_ids || null,
        notes: merged.notes || null,
      });
    }
    if (merged.suggestion_type === "component" && merged.component_type && merged.component_name) {
      addVisualComponent({
        product_passport_id: merged.product_passport_id,
        product_version_id: merged.product_version_id || null,
        component_type: merged.component_type,
        component_name: merged.component_name,
        description: merged.description || null,
        source: "ai_extracted",
        confidence: merged.confidence ?? null,
        evidence_media_ids: merged.evidence_media_ids || null,
        notes: merged.notes || null,
      });
    }
    const row = { ...merged, status: "accepted" as const, updated_at: new Date().toISOString() };
    setVisualSuggestions((current) => current.map((item) => item.id === suggestionId ? row : item));
    logEvent({ entity_type: "product", entity_id: row.product_passport_id, event_type: "design_dna_suggestion_accepted", actor_user_id: activeUser.id, source: "design_dna", raw_payload: row as unknown as Record<string, unknown>, normalized_payload: { suggestion_type: row.suggestion_type }, notes: "Visual Fingerprint suggestion accepted for review" });
    return row;
  };

  const createExternalParty = (input: CreateExternalPartyInput) => {
    const created_at = new Date().toISOString();
    const name = input.name.trim();
    if (!name) return null;
    const supplierCode = input.supplier_code || (input.party_type === "supplier" || input.party_type === "manufacturer" ? getSupplierMasterCode({ name, party_type: input.party_type }) : null);
    const designerCode = input.designer_code || (input.party_type === "other" ? getDesignerMasterCode({ name }) : null);
    const profile: T.ExternalParty = {
      id: id("party"),
      name,
      party_type: input.party_type,
      phone: input.phone?.trim() || null,
      gstin: input.gstin?.trim() || null,
      location: input.location?.trim() || null,
      supplier_code: supplierCode || null,
      designer_code: designerCode || null,
      known_supplier_prefixes: input.known_supplier_prefixes || null,
      default_payment_terms: input.default_payment_terms || null,
      metadata: { source: "profiles_form", supplier_code: supplierCode || null, designer_code: designerCode || null },
      notes: [input.notes?.trim(), input.capability?.trim() ? `Capability: ${input.capability.trim()}` : ""].filter(Boolean).join("\n"),
      created_at,
    };
    const board: T.MessageBoard = {
      id: id("board"),
      company_entity_id: activeEntityId,
      external_party_id: profile.id,
      board_name: profile.name,
      board_type: "internal",
      visibility: "private_internal",
      created_by: activeUser.id,
      created_at,
    };
    const message: T.BoardMessage = {
      id: id("msg"),
      board_id: board.id,
      sender_user_id: activeUser.id,
      message_type: "system",
      text: `${profile.name} profile created`,
      created_at,
    };
    const externalWorker = ["karigar", "tailor", "dyer", "finisher", "embroiderer", "jobber", "external_workshop"].includes(profile.party_type);
    const profileType: T.PersonProfileType = externalWorker ? "external_worker" : profile.party_type === "supplier" || profile.party_type === "manufacturer" ? "supplier" : profile.party_type === "customer" ? "customer" : "other";
    const personProfileBase: T.PersonProfile = {
      id: id("person"),
      linked_user_id: null,
      linked_external_party_id: profile.id,
      business_group_id: businessGroup.id,
      name: profile.name,
      photo_url: personAvatar(profile.name),
      phone: profile.phone || null,
      email: null,
      profile_type: profileType,
      role_label: profile.party_type === "customer" ? "customer" : `${profile.party_type} contact`,
      role_preset: externalWorker ? "external_worker" : profile.party_type,
      role_category: roleCategoryForParty(profile.party_type),
      department: externalWorker ? "production" : profile.party_type === "supplier" || profile.party_type === "manufacturer" ? "purchase" : null,
      entity_id: null,
      assigned_location_id: null,
      access_level: profile.party_type === "customer" ? "relationship_record" : "external_profile",
      function_access: [],
      allowed_forms: [],
      allowed_actions: [],
      allowed_modules: [],
      field_visibility: {},
      record_scope: { linked_external_party_id: profile.id },
      default_landing_page: null,
      visible_sections: [],
      quick_actions: [],
      search_enabled: false,
      scan_enabled: false,
      status: "active",
      joined_or_added_date: businessDateOf(created_at),
      notes: profile.notes,
      payment_terms: ["karigar", "tailor", "dyer", "finisher", "embroiderer", "jobber", "external_workshop"].includes(profile.party_type) ? "Settlement after receive and owner approval." : profile.party_type === "supplier" ? "As per purchase invoice and agreed credit days." : null,
      supplier_code: supplierCode || null,
      designer_code: designerCode || null,
      work_types: input.capability?.trim() ? [input.capability.trim()] : [],
      default_rate: null,
      rate_history: [],
      payment_pending: null,
      metadata: { source: "profiles_form", party_type: profile.party_type, supplier_code: supplierCode || null, designer_code: designerCode || null },
      created_at,
      updated_at: created_at,
    };
    const personProfile: T.PersonProfile = { ...personProfileBase, dashboard_type: getDashboardTypeForPerson(personProfileBase) };
    const capability: T.PersonCapability | null = input.capability?.trim() ? {
      id: id("pcap"),
      person_profile_id: personProfile.id,
      capability_type: profile.party_type,
      capability_name: input.capability.trim(),
      notes: null,
      created_at,
    } : null;
    const gstDocument: T.PersonDocument | null = profile.gstin ? {
      id: id("pdoc"),
      person_profile_id: personProfile.id,
      document_type: "gstin",
      document_number: profile.gstin,
      media_id: null,
      verified: false,
      created_at,
    } : null;
    setParties((current) => [profile, ...current]);
    setPersonProfiles((current) => [personProfile, ...current]);
    if (capability) setPersonCapabilities((current) => [capability, ...current]);
    if (gstDocument) setPersonDocuments((current) => [gstDocument, ...current]);
    setBoards((current) => [board, ...current]);
    setBoardMessages((current) => [message, ...current]);
    logEvent({
      entity_type: "external_party",
      entity_id: profile.id,
      event_type: "profile_created",
      actor_user_id: activeUser.id,
      source: "profiles",
      raw_payload: { profile, board, person_profile: personProfile },
      normalized_payload: { party_type: profile.party_type, board_id: board.id, person_profile_id: personProfile.id },
      notes: `${profile.name} added to profiles`,
    });
    return profile;
  };

  const updateExternalParty = (partyId: string, patch: Partial<Pick<T.ExternalParty, "name" | "phone" | "gstin" | "location" | "notes" | "supplier_code" | "designer_code" | "default_payment_terms" | "known_supplier_prefixes" | "metadata">>) => {
    const updatedAt = new Date().toISOString();
    let updated: T.ExternalParty | null = null;
    setParties((current) => current.map((party) => {
      if (party.id !== partyId) return party;
      updated = {
        ...party,
        ...patch,
        name: patch.name?.trim() || party.name,
        phone: patch.phone !== undefined ? patch.phone?.trim() || null : party.phone,
        gstin: patch.gstin !== undefined ? patch.gstin?.trim() || null : party.gstin,
        location: patch.location !== undefined ? patch.location?.trim() || null : party.location,
        supplier_code: patch.supplier_code !== undefined ? patch.supplier_code?.trim() || null : party.supplier_code,
        designer_code: patch.designer_code !== undefined ? patch.designer_code?.trim() || null : party.designer_code,
        default_payment_terms: patch.default_payment_terms !== undefined ? patch.default_payment_terms?.trim() || null : party.default_payment_terms,
        notes: patch.notes !== undefined ? patch.notes?.trim() || "" : party.notes,
        metadata: { ...(party.metadata || {}), ...(patch.metadata || {}), updated_at: updatedAt },
      };
      return updated;
    }));
    setPersonProfiles((current) => current.map((person) => {
      if (person.linked_external_party_id !== partyId) return person;
      return {
        ...person,
        name: patch.name?.trim() || person.name,
        phone: patch.phone !== undefined ? patch.phone?.trim() || null : person.phone,
        supplier_code: patch.supplier_code !== undefined ? patch.supplier_code?.trim() || null : person.supplier_code,
        designer_code: patch.designer_code !== undefined ? patch.designer_code?.trim() || null : person.designer_code,
        notes: patch.notes !== undefined ? patch.notes?.trim() || "" : person.notes,
        updated_at: updatedAt,
      };
    }));
    if (updated) {
      logEvent({
        entity_type: "external_party",
        entity_id: partyId,
        event_type: "profile_updated",
        actor_user_id: activeUser.id,
        source: "master_details",
        raw_payload: patch as Record<string, unknown>,
        normalized_payload: { party_id: partyId },
        notes: "Supplier/customer details updated from Master",
      });
    }
    return updated;
  };

  const createUserProfile = (input: CreateUserProfileInput) => {
    if (liveBusiness) return null; // A local-only record must never pretend to be a saved staff account.
    const created_at = new Date().toISOString();
    const name = input.name.trim();
    if (!name) return null;
    const entityId = input.default_company_entity_id || activeEntityId;
    const user: T.User = {
      id: id("u"),
      name,
      role: input.role || "viewer",
      phone: input.phone?.trim() || "",
      email: input.email?.trim() || "",
      default_company_entity_id: entityId,
      created_at,
    };
    const personProfileBase: T.PersonProfile = {
      id: id("person"),
      linked_user_id: user.id,
      linked_external_party_id: null,
      business_group_id: businessGroup.id,
      name: user.name,
      photo_url: personAvatar(user.name),
      phone: user.phone || null,
      email: user.email || null,
      profile_type: "internal_user",
      role_label: user.role,
      role_preset: user.role,
      role_category: roleCategoryForRole(user.role),
      department: user.role === "warehouse" ? "inventory" : user.role === "salesperson" ? "sales" : user.role === "production_manager" ? "production" : user.role === "designer" ? "catalogue" : user.role,
      entity_id: entityId,
      assigned_location_id: null,
      access_level: accessLevelForRole(user.role),
      function_access: [],
      allowed_forms: [],
      allowed_actions: [],
      allowed_modules: [],
      field_visibility: {},
      record_scope: { company_entity_id: entityId },
      default_landing_page: "/my-work",
      visible_sections: [],
      quick_actions: [],
      search_enabled: true,
      scan_enabled: ["owner", "admin", "warehouse", "production_manager", "salesperson", "designer"].includes(user.role),
      status: "active",
      joined_or_added_date: businessDateOf(created_at),
      notes: `${user.name} uses the ${user.role.replaceAll("_", " ")} workspace.`,
      payment_terms: null,
      metadata: { source: "staff_form" },
      created_at,
      updated_at: created_at,
    };
    const personProfile: T.PersonProfile = { ...personProfileBase, dashboard_type: getDashboardTypeForPerson(personProfileBase) };
    const roleFunctions = getFunctionAccessForPerson(personProfile, null);
    const access: T.EntityAccess = {
      id: `access-${entityId}-${user.id}`,
      user_id: user.id,
      company_entity_id: entityId,
      permissions: { view: true, edit: user.role !== "viewer", approve: ["owner", "admin"].includes(user.role), ...Object.fromEntries(roleFunctions.map((key) => [key, true])) },
    };
    const idDocument: T.PersonDocument = {
      id: id("pdoc"),
      person_profile_id: personProfile.id,
      document_type: "id_card",
      document_number: `${user.role.toUpperCase().replaceAll("_", "-")}-${Date.now()}`,
      media_id: null,
      verified: true,
      created_at,
    };
    setUsers((current) => [user, ...current]);
    setEntityAccess((current) => [access, ...current]);
    setPersonProfiles((current) => [personProfile, ...current]);
    setPersonDocuments((current) => [idDocument, ...current]);
    logEvent({
      entity_type: "user",
      entity_id: user.id,
      event_type: "user_profile_created",
      actor_user_id: activeUser.id,
      source: "profiles",
      raw_payload: { user, access, person_profile: personProfile },
      normalized_payload: { role: user.role, default_company_entity_id: entityId, person_profile_id: personProfile.id },
      notes: `${user.name} login profile added`,
    });
    return user;
  };

  const updatePersonAccess = (personProfileId: string, input: UpdatePersonAccessInput) => {
    const existing = personProfiles.find((person) => person.id === personProfileId);
    if (!existing || normalizePersonProfileType(existing) !== "internal_user" || !existing.linked_user_id) return null;
    const actorPerson = personForUser(activeUser.id);
    const actorPermission = entityAccess.find((entry) => entry.user_id === activeUser.id && entry.company_entity_id === activeEntityId);
    const actorFunctions = actorPerson ? getFunctionsForUser(appRoleForPerson(actorPerson), functionGrantsFromPermissions(actorPermission?.permissions)) : [];
    if (!["owner", "admin"].includes(activeUser.role) && !actorFunctions.includes("manage_permissions")) return null;

    const updatedAt = new Date().toISOString();
    const rolePreset = input.role_preset || existing.role_preset || existing.role_label;
    const nextBase: T.PersonProfile = {
      ...existing,
      role_label: rolePreset,
      role_preset: rolePreset,
      role_category: roleCategoryForRole(rolePreset),
      department: input.department === undefined ? existing.department : input.department,
      assigned_location_id: input.assigned_location_id === undefined ? existing.assigned_location_id : input.assigned_location_id,
      function_access: input.function_access || existing.function_access || [],
      allowed_modules: input.allowed_modules || existing.allowed_modules || [],
      field_visibility: input.field_visibility || existing.field_visibility || {},
      search_enabled: input.search_enabled ?? existing.search_enabled ?? true,
      scan_enabled: input.scan_enabled ?? existing.scan_enabled ?? false,
      updated_at: updatedAt,
    };
    const updated: T.PersonProfile = { ...nextBase, dashboard_type: getDashboardTypeForPerson({ ...nextBase, dashboard_type: undefined }) };
    const allowedFunctions = new Set(updated.function_access || []);
    setPersonProfiles((current) => current.map((person) => person.id === personProfileId ? updated : person));
    setUsers((current) => current.map((user) => user.id === existing.linked_user_id ? { ...user, role: rolePreset } : user));
    setEntityAccess((current) => {
      const entityId = updated.entity_id || activeEntityId;
      const index = current.findIndex((entry) => entry.user_id === existing.linked_user_id && entry.company_entity_id === entityId);
      const currentPermissions = index >= 0 ? current[index].permissions : { view: true };
      const permissions: Record<string, boolean> = { ...currentPermissions };
      FUNCTION_KEYS.forEach((key) => { permissions[key] = allowedFunctions.has(key); });
      const row: T.EntityAccess = index >= 0
        ? { ...current[index], permissions }
        : { id: `access-${entityId}-${existing.linked_user_id}`, user_id: existing.linked_user_id!, company_entity_id: entityId, permissions };
      return index >= 0 ? current.map((entry, entryIndex) => entryIndex === index ? row : entry) : [row, ...current];
    });
    logEvent({
      entity_type: "person_profile",
      entity_id: personProfileId,
      event_type: "person_access_updated",
      actor_user_id: activeUser.id,
      source: "people_access_panel",
      raw_payload: { before: existing, after: updated },
      normalized_payload: { role_preset: rolePreset, function_access: updated.function_access, dashboard_type: updated.dashboard_type },
      notes: `Access updated for ${updated.name}`,
    });
    return updated;
  };

  const createPurchaseDraft = () => {
    if (liveBusiness) throw Error('Start a purchase from Purchase → Enter manually or upload the supplier invoice.');
    const mediaId = addPhotoEvidence({ entity_type: "purchase_entry", entity_id: null, purpose: "invoice", uploaded_by: "u-warehouse", notes: "Invoice evidence created from purchase draft" });
    const pur: T.PurchaseEntry = { id: id("pur"), company_entity_id: defaultEntity.id, supplier_id: "party-supplier", invoice_number: "NEW-DRAFT", invoice_date: businessToday(), gstin_supplier: "07AAACR1111A1Z5", gstin_buyer: defaultEntity.gstin, hsn_summary: { "5407": 12 }, subtotal: 12000, tax_total: 1440, total: 13440, status: "pending_review", source_media_id: mediaId, raw_ocr_payload: {}, created_by: activeUser.id, created_at: new Date().toISOString() };
    const category = "saree";
    const productId = createProductId(products, defaultEntity.id, category, category);
    const codes = productCodesFromId(productId);
    const product: T.Product = { id: productId, title: "Manual inward product", product_type: category, category, status: "pending_inward", origin_entity_id: defaultEntity.id, current_entity_id: defaultEntity.id, current_location_id: defaultStockLocation.id, parent_product_id: null, advayam_design_id: null, palki_sku: codes.palkiSku, barcode: codes.barcode, supplier_id: "party-supplier", created_at: pur.created_at, updated_at: pur.created_at, color_note: "manual note", price_band: "₹8k-₹15k" };
    const line: T.PurchaseLineItem = { id: id("pl"), purchase_entry_id: pur.id, product_id: product.id, raw_description: product.title, normalized_description: product.title, supplier_code: "SUP-NEW", internal_code: codes.internalCode, quantity: 1, unit: "pcs", rate: 12000, hsn_code: "5407", gst_rate: 12, line_total: 13440, is_new_product: true };
    setProducts((x) => [product, ...x]); setPurchases((x) => [pur, ...x]); setPurchaseLines((x) => [line, ...x]);
    logEvent({ entity_type: "purchase_entry", entity_id: pur.id, event_type: "purchase_draft_created", actor_user_id: "u-warehouse", source: "inward", raw_payload: { pur, line }, normalized_payload: { status: pur.status }, notes: "Purchase draft created from invoice photo/manual entry" });
  };

  const confirmPurchase = (purchaseId: string) => {
    const pur = purchases.find((p) => p.id === purchaseId); if (!pur) return;
    if (pur.status === "confirmed") {
      // Idempotent: already confirmed purchases must not create duplicate stock.
      return;
    }
    const created_at = new Date().toISOString();
    setPurchases((x) => x.map((p) => p.id === purchaseId ? { ...p, status: "confirmed" } : p));
    let workingUnits: InventoryUnitLike[] = inventoryUnits as InventoryUnitLike[];
    const newMovements: T.InventoryMovement[] = [];
    purchaseLines.filter((l) => l.purchase_entry_id === purchaseId && l.product_id).forEach((line) => {
      const locationId = line.location_id || defaultStockLocation.id;
      const inward = applyPurchaseInward(workingUnits, {
        productId: line.product_id!,
        companyEntityId: pur.company_entity_id,
        locationId,
        quantity: line.quantity,
        rate: line.rate,
        sellingPrice: Math.round(line.rate * 1.6),
        receivedDate: pur.invoice_date || businessDateOf(created_at),
        createdAt: created_at,
        sku: line.internal_code || line.supplier_code || id("SKU"),
        barcode: line.internal_code || null,
        newBatch: Boolean(line.is_new_product),
        nextId: () => id("unit"),
      });
      workingUnits = inward.units;
      newMovements.push({
        id: id("mov"),
        product_id: line.product_id!,
        from_entity_id: null,
        to_entity_id: pur.company_entity_id,
        from_location_id: null,
        to_location_id: locationId,
        movement_type: "inward",
        quantity: line.quantity,
        reason: `Purchase confirmed${inward.merged ? " (stock merged)" : ""}`,
        authorized_by: activeUser.id,
        related_document_id: pur.id,
        created_at,
      });
    });
    setInventoryUnits(workingUnits as T.InventoryUnit[]);
    if (newMovements.length) setMovements((x) => [...newMovements, ...x]);
    setProducts((x) => x.map((p) => {
      const line = purchaseLines.find((l) => l.purchase_entry_id === purchaseId && l.product_id === p.id);
      if (!line) return p;
      return { ...p, status: "in_stock", current_entity_id: pur.company_entity_id, current_location_id: line.location_id || defaultStockLocation.id, updated_at: created_at };
    }));
    setAccounting((x) => [{ id: id("acct"), company_entity_id: pur.company_entity_id, transaction_type: "purchase", related_entity_type: "purchase_entry", related_entity_id: pur.id, transaction_date: pur.invoice_date || businessDateOf(created_at), debit_account: "Stock", credit_account: "Supplier", amount: pur.total, gst_fields: { gstin_supplier: pur.gstin_supplier, gstin_buyer: pur.gstin_buyer, hsn_summary: pur.hsn_summary, taxable_value: pur.subtotal, tax_total: pur.tax_total, total: pur.total }, export_status: "not_exported", created_at }, ...x]);
    logEvent({ entity_type: "purchase_entry", entity_id: pur.id, event_type: "purchase_confirmed", actor_user_id: "u-warehouse", source: "inward", raw_payload: pur, normalized_payload: { status: "confirmed" }, notes: "Purchase confirmed, inventory and accounting created" });
  };

  const applyInvoiceOCR = async (purchaseId: string) => {
    const pur = purchases.find((p) => p.id === purchaseId); if (!pur) return;
    const sourceMedia = media.find((m) => m.id === pur.source_media_id);
    const result = await extractInvoiceFields(
      sourceMedia?.id || pur.source_media_id || "manual-invoice",
      sourceMedia?.media_url,
      sourceMedia?.notes,
      { businessGroupId: businessGroup.id, actorUserId: activeUser.id },
    );
    setPurchases((x) => x.map((p) => p.id === purchaseId ? {
      ...p,
      invoice_number: result.invoice_number || p.invoice_number,
      invoice_date: result.invoice_date || p.invoice_date,
      gstin_supplier: result.gstin_supplier || p.gstin_supplier,
      gstin_buyer: result.gstin_buyer || p.gstin_buyer,
      hsn_summary: result.hsn_summary || p.hsn_summary,
      subtotal: typeof result.subtotal === "number" ? result.subtotal : p.subtotal,
      tax_total: typeof result.tax_total === "number" ? result.tax_total : p.tax_total,
      total: typeof result.total === "number" ? result.total : p.total,
      raw_ocr_payload: result as unknown as Record<string, unknown>,
    } : p));
    logEvent({
      entity_type: "purchase_entry",
      entity_id: pur.id,
      event_type: result.status === "extracted" ? "invoice_ocr_extracted" : "invoice_ocr_review_requested",
      actor_user_id: "u-warehouse",
      source: "ocr_vision",
      raw_payload: result as unknown as Record<string, unknown>,
      normalized_payload: { media_id: result.media_id, status: result.status, confidence: result.confidence, review_required: true },
      notes: result.status === "extracted" ? "OCR assist extracted invoice fields for human review" : "OCR assist kept purchase in manual review mode",
    });
  };

  const createPurchaseEntryFromInvoice = async (input: CreatePurchaseEntryInput) => {
    // Vision remains evidence until the canonical purchase handler validates it.
    const reviewedInvoice = input.reviewed_invoice ? parseInvoice(input.reviewed_invoice) : null;
    if (reviewedInvoice) {
      const blockers = reviewInvoice(reviewedInvoice).filter(issue => issue.field !== "confidence" && !issue.field.endsWith(".hsn_sac") && issue.message !== "Quantity and rate need review");
      if (blockers.length) throw new Error(blockers[0].message);
      if (input.lines.length !== reviewedInvoice.items.length) throw new Error("Invoice line count changed. Review again.");
    }
    const duplicateKey = isDuplicatePurchaseKey(purchases, {
      supplierId: input.supplier_id,
      invoiceNumber: input.invoice_number,
      extractionId: input.ocr_payload?.extraction_id ? String(input.ocr_payload.extraction_id) : null,
    });
    if (duplicateKey === "duplicate_extraction") throw new Error("This extracted invoice has already been saved.");
    if (duplicateKey === "duplicate_supplier_invoice") {
      throw new Error(`Duplicate purchase: invoice ${input.invoice_number} is already posted for this supplier.`);
    }
    const created_at = new Date().toISOString();
    const companyEntityId = input.company_entity_id || defaultEntity.id;
    const supplier = parties.find((p) => p.id === input.supplier_id);
    const supplierCode = getSupplierMasterCode(supplier || null);
    const cleanLines = input.lines.filter((line) => line.raw_description.trim() || line.supplier_code?.trim());
    const purchaseId = id("pur");
    const sourceMediaId = input.attachments?.[0]?.media_url ? id("media") : null;
    const newProducts: T.Product[] = [];
    const newProductVersions: T.ProductVersion[] = [];
    let workingUnits: InventoryUnitLike[] = inventoryUnits as InventoryUnitLike[];
    const newMovements: T.InventoryMovement[] = [];
    const lines: T.PurchaseLineItem[] = cleanLines.map((entryLine, lineIndex) => {
      const itemMaster = itemMasters.find((item) => (
        (!!entryLine.item_master_id && item.id === entryLine.item_master_id) ||
        (!!entryLine.internal_code && [item.id, item.business_item_code, item.barcode].includes(entryLine.internal_code)) ||
        (!!entryLine.supplier_item_code && item.supplier_id === input.supplier_id && item.supplier_item_code === entryLine.supplier_item_code)
      )) || null;
      const locationId = entryLine.location_id || defaultStockLocation.id;
      let existingProduct = [...products, ...newProducts].find((product) => (
        (!!entryLine.product_id && product.id === entryLine.product_id) ||
        (!!itemMaster && product.item_master_id === itemMaster.id) ||
        (!!entryLine.internal_code && [product.id, product.barcode, product.palki_sku, product.business_product_code, product.barcode_value].includes(entryLine.internal_code)) ||
        (!!entryLine.supplier_item_code && product.supplier_id === input.supplier_id && product.supplier_item_code === entryLine.supplier_item_code)
      ));
      if (!existingProduct && itemMaster && input.create_missing_passports) {
        const productId = id("prod");
        existingProduct = {
          id: productId, item_master_id: itemMaster.id, title: itemMaster.item_name,
          product_type: itemMaster.item_type, category: itemMaster.category, status: "in_stock",
          origin_entity_id: companyEntityId, current_entity_id: companyEntityId, current_location_id: locationId,
          supplier_id: input.supplier_id, supplier_item_code: itemMaster.supplier_item_code,
          color_note: itemMaster.colour || "", price_band: "", created_at, updated_at: created_at,
        };
        newProducts.push(existingProduct);
        newProductVersions.push({ id: id("ver"), product_passport_id: productId, version_number: 1, stage: itemMaster.inventory_class === "finished" ? "finished_good" : "raw_fabric", name: itemMaster.item_name, location: locationId, quantity: entryLine.quantity, unit: entryLine.unit, original_quantity: entryLine.quantity, available_quantity: entryLine.quantity, issued_quantity: 0, consumed_quantity: 0, created_at, created_by: activeUser.id });
      }
      if (!existingProduct) {
        throw new Error("Purchase Entry cannot create products. Create or link the product in Master first, then post the purchase line.");
      }
      if (!existingProduct.item_master_id && !itemMaster) {
        throw new Error("Selected product is not linked to Item Master. Link it in Master before posting Purchase Entry.");
      }
      const productId = existingProduct.id;
      const codes = productCodesFromId(productId);
      const quantity = Number.isFinite(entryLine.quantity) && entryLine.quantity > 0 ? entryLine.quantity : 1;
      const rate = Number.isFinite(entryLine.rate) && entryLine.rate >= 0 ? entryLine.rate : 0;
      const gstRate = Number.isFinite(entryLine.gst_rate || 0) ? Number(entryLine.gst_rate || 0) : 0;
      const reviewedLine = reviewedInvoice?.items[lineIndex];
      if (reviewedLine && (quantity !== reviewedLine.quantity || rate !== reviewedLine.rate)) throw new Error("Invoice values changed. Review again.");
      const amounts = reviewedLine ? lineAmounts(reviewedLine) : null;
      const taxable = amounts?.taxable ?? Math.round(quantity * rate * 100) / 100;
      const lineTotal = amounts?.total ?? Math.round((taxable + (taxable * gstRate / 100)) * 100) / 100;
      const productVersionId = getCurrentProductVersion(productId)?.id || newProductVersions.find(v => v.product_passport_id === productId)?.id || null;
      const linkedItemMasterId = existingProduct.item_master_id || itemMaster?.id || null;

      const inward = applyPurchaseInward(workingUnits, {
        productId,
        companyEntityId,
        locationId,
        quantity,
        rate,
        sellingPrice: rate ? Math.round(rate * 1.6) : null,
        receivedDate: input.invoice_date || businessDateOf(created_at),
        createdAt: created_at,
        sku: getProductDisplayCode(existingProduct) || codes.palkiSku || codes.internalCode,
        barcode: getProductBarcodeValue(existingProduct) || codes.barcode,
        newBatch: Boolean(entryLine.is_new_product),
        nextId: () => id("unit"),
      });
      workingUnits = inward.units;
      newMovements.push({
        id: id("mov"),
        product_id: productId,
        item_master_id: linkedItemMasterId,
        from_entity_id: null,
        to_entity_id: companyEntityId,
        from_location_id: null,
        to_location_id: locationId,
        movement_type: "inward",
        quantity,
        reason: `Purchase entry ${input.invoice_number || purchaseId}${inward.merged ? " (stock merged)" : ""}`,
        authorized_by: activeUser.id,
        related_document_id: purchaseId,
        created_at,
      });

      return {
        id: id("pl"),
        purchase_entry_id: purchaseId,
        product_id: productId,
        product_version_id: productVersionId,
        item_master_id: linkedItemMasterId,
        raw_description: entryLine.raw_description,
        normalized_description: existingProduct?.title || entryLine.raw_description,
        supplier_code: supplierCode || entryLine.supplier_code || null,
        supplier_item_code: entryLine.supplier_item_code || entryLine.supplier_code || null,
        supplier_item_description: entryLine.supplier_item_description || entryLine.raw_description || null,
        internal_code: getProductDisplayCode(existingProduct) || codes.internalCode,
        mapped_product_passport_id: productId,
        mapped_business_product_code: existingProduct.business_product_code || existingProduct.barcode_value || existingProduct.barcode || null,
        quantity,
        unit: entryLine.unit || "pcs",
        rate,
        hsn_code: entryLine.hsn_code || null,
        gst_rate: gstRate,
        line_total: lineTotal,
        is_new_product: false,
        linked_previous_product_id: existingProduct.id,
        location_id: locationId,
      };
    });
    const subtotal = reviewedInvoice ? Math.round(reviewedInvoice.items.reduce((sum, line) => sum + lineAmounts(line).taxable, 0) * 100) / 100 : Math.round(lines.reduce((sum, line) => sum + line.quantity * line.rate, 0) * 100) / 100;
    const lineTaxTotal = reviewedInvoice ? Math.round(reviewedInvoice.items.reduce((sum, line) => sum + lineAmounts(line).tax, 0) * 100) / 100 : Math.round(lines.reduce((sum, line) => sum + (line.quantity * line.rate * Number(line.gst_rate || 0) / 100), 0) * 100) / 100;
    const adjustment = input.voucher_adjustments;
    const tax_total = Math.round((lineTaxTotal + Number(adjustment?.tax || 0)) * 100) / 100;
    const total = Math.round((subtotal + tax_total + (adjustment ? adjustment.charges + adjustment.round + adjustment.tcs - adjustment.tds : (reviewedInvoice?.totals.rounding ?? 0))) * 100) / 100;
    const hsn_summary = lines.reduce<Record<string, number>>((summary, line) => {
      const key = line.hsn_code || "needs_review";
      summary[key] = line.gst_rate || 0;
      return summary;
    }, {});
    const purchase: T.PurchaseEntry = {
      id: purchaseId,
      company_entity_id: companyEntityId,
      supplier_id: input.supplier_id,
      invoice_number: input.invoice_number || `PE-${Date.now()}`,
      invoice_date: input.invoice_date || businessDateOf(created_at),
      gstin_supplier: input.gstin_supplier || supplier?.gstin || null,
      gstin_buyer: input.gstin_buyer || companyEntities.find((entity) => entity.id === companyEntityId)?.gstin || null,
      hsn_summary,
      subtotal,
      tax_total,
      total,
      status: "confirmed",
      source_media_id: sourceMediaId,
      raw_ocr_payload: input.ocr_payload || { source: "purchase_entry_form", review_required: true, attachments: input.attachments?.map((attachment) => attachment.file_name || attachment.purpose) || [] },
      created_by: activeUser.id,
      created_at,
    };
    const mediaItems: T.ProductMedia[] = (input.attachments || []).map((attachment, index) => ({
      id: index === 0 && sourceMediaId ? sourceMediaId : id("media"),
      entity_type: "purchase_entry",
      entity_id: purchaseId,
      media_type: attachment.media_type,
      media_url: attachment.media_url,
      purpose: attachment.purpose,
      uploaded_by: activeUser.id,
      uploaded_at: created_at,
      notes: attachment.file_name ? `Purchase attachment: ${attachment.file_name}` : "Purchase attachment",
    }));
    const accountingRow: T.AccountingTransaction = {
      id: id("acct"),
      company_entity_id: companyEntityId,
      transaction_type: "purchase",
      related_entity_type: "purchase_entry",
      related_entity_id: purchaseId,
      transaction_date: purchase.invoice_date || businessDateOf(created_at),
      debit_account: "Stock",
      credit_account: supplier?.name || "Supplier",
      amount: total,
      gst_fields: { gstin_supplier: purchase.gstin_supplier, gstin_buyer: purchase.gstin_buyer, hsn_summary, taxable_value: subtotal + Number(adjustment?.charges || 0), tax_total, total },
      export_status: "not_exported",
      created_at,
    };
    const notificationBoard = boards.find((b) => b.external_party_id === input.supplier_id) || boards.find((b) => b.board_type === "internal") || boards[0];
    const notificationMessage: T.BoardMessage | null = notificationBoard ? {
      id: id("msg"),
      board_id: notificationBoard.id,
      sender_user_id: activeUser.id,
      message_type: "text",
      text: `Purchase entry recorded: ${purchase.invoice_number} · ${supplier?.name || "Supplier"} · ${lines.length} items · Rs ${total.toLocaleString("en-IN")}`,
      linked_product_id: lines[0]?.product_id || null,
      linked_order_id: null,
      linked_job_id: null,
      created_at,
    } : null;

    if (usesOperationalBackend()) {
      const commit = await commitOperationalMutation({
        operation: "purchase_inward",
        idempotencyKey: input.idempotency_key || newIdempotencyKey("purchase_inward", `${input.supplier_id}:${purchase.invoice_number}`),
        payload: {
          company_entity_id: companyEntityId,
          supplier_id: input.supplier_id,
          invoice_number: purchase.invoice_number,
          invoice_date: purchase.invoice_date,
          subtotal,
          tax_total,
          total,
          lines: lines.map((line) => ({
            product_id: line.product_id,
            item_master_id: line.item_master_id,
            location_id: line.location_id || defaultStockLocation.id,
            quantity: line.quantity,
            rate: line.rate,
            unit: line.unit,
            hsn_code: line.hsn_code,
            gst_rate: line.gst_rate,
            line_total: line.line_total,
            raw_description: line.raw_description,
            internal_code: line.internal_code,
            sku: line.internal_code,
            barcode: line.mapped_business_product_code,
          })),
        },
        claimedBusinessId: claimedOperationalBusinessId(),
      });
      await refreshOperationalFromServer();
      if (mediaItems.length) setMedia((current) => [...mediaItems, ...current]);
      if (notificationMessage) setBoardMessages((current) => [notificationMessage, ...current]);
      logEvent({
        entity_type: "purchase_entry",
        entity_id: String(commit.result?.purchaseId || purchaseId),
        event_type: "purchase_entry_posted",
        actor_user_id: activeUser.id,
        source: reviewedInvoice ? String(input.ocr_payload?.created_from || "invoice_capture") : "purchase_entry",
        raw_payload: { purchase_id: commit.result?.purchaseId, line_count: lines.length, backend: true },
        normalized_payload: { purchase_id: commit.result?.purchaseId, line_count: lines.length, backend_committed: true },
        notes: "Purchase entry committed to operational backend",
      });
      return {
        purchaseId: String(commit.result?.purchaseId || purchaseId),
        lineCount: lines.length,
        newProductCount: newProducts.length,
        accountingId: accountingRow.id,
        notificationBoardId: notificationBoard?.id || null,
        barcodeProductIds: lines.map((line) => line.product_id).filter(Boolean) as string[],
      };
    }

    setProducts((current) => [...newProducts, ...current]);
    setProductVersions((current) => [...newProductVersions, ...current]);
    setPurchases((current) => [purchase, ...current]);
    setPurchaseLines((current) => [...lines, ...current]);
    setInventoryUnits(workingUnits as T.InventoryUnit[]);
    setMovements((current) => [...newMovements, ...current]);
    setMedia((current) => [...mediaItems, ...current]);
    setAccounting((current) => [accountingRow, ...current]);
    if (notificationMessage) setBoardMessages((current) => [notificationMessage, ...current]);
    logEvent({
      entity_type: "purchase_entry",
      entity_id: purchaseId,
      event_type: "purchase_entry_posted",
      actor_user_id: activeUser.id,
      source: reviewedInvoice ? String(input.ocr_payload?.created_from || "invoice_capture") : "purchase_entry",
      raw_payload: reviewedInvoice ? { purchase_id: purchaseId, document_id: input.ocr_payload?.document_id, extraction_id: input.ocr_payload?.extraction_id, line_count: lines.length } : { purchase, lines, accounting: accountingRow, attachments: mediaItems, notification: notificationMessage },
      normalized_payload: { purchase_id: purchaseId, line_count: lines.length, new_products: newProducts.length, accounting_created: true, accounting_export_status: "not_exported", notification_created: Boolean(notificationMessage), created_from: input.ocr_payload?.created_from || "manual", document_id: input.ocr_payload?.document_id || null, extraction_id: input.ocr_payload?.extraction_id || null },
      notes: "Accounting-style purchase entry posted with inventory, media, and board notification",
    });
    return {
      purchaseId,
      lineCount: lines.length,
      newProductCount: newProducts.length,
      accountingId: accountingRow.id,
      notificationBoardId: notificationBoard?.id || null,
      barcodeProductIds: lines.map((line) => line.product_id).filter(Boolean) as string[],
    };
  };

  const createInwardProduct = async (input: CreateInwardProductInput) => {
    const created_at = new Date().toISOString();
    const category = input.category.trim() || "saree";
    const productId = createProductId(products, defaultEntity.id, category, input.product_type || category);
    const codes = productCodesFromId(productId);
    const purchaseId = id("pur");
    const mediaId = input.media_url ? id("media") : null;
    const supplierId = input.supplier_id || parties.find((p) => p.party_type === "supplier")?.id || parties[0]?.id || "party-unknown";
    const locationId = input.location_id || defaultStockLocation.id;
    const mediaType = input.media_type || (input.mime_type === "application/pdf" ? "pdf" : "image");
    const quantity = Number.isFinite(input.quantity) && input.quantity > 0 ? input.quantity : 1;
    const rate = Number.isFinite(input.price) && input.price >= 0 ? input.price : 0;
    const supplier = parties.find((p) => p.id === supplierId) || null;
    const designer = input.designer_id ? users.find((user) => user.id === input.designer_id) || personProfiles.find((profile) => profile.id === input.designer_id) || null : null;
    const supplierCode = getSupplierMasterCode(supplier);
    const designerCode = input.designer_code || getDesignerMasterCode(designer);
    const categoryCodeValue = getCategoryMasterCode(category, input.product_type || category);
    const suggestedPieceSerial = input.piece_serial || getNextPieceSerial({
      supplierCode,
      designerCode,
      categoryCode: categoryCodeValue,
      designNumber: input.design_number,
      existingProductCodes: products.map((product) => product.business_product_code || product.barcode_value || product.barcode),
    });
    const generatedBusinessCode = generateBusinessProductCode({
      namingRule: businessNamingRule,
      namingParts: businessNamingRule ? businessNamingParts(businessNamingRule,{whoId:supplier?.id || designer?.id,who:supplier?.name || designer?.name || businessGroup.name,product:category,design:input.design_number || input.supplier_item_code,colour:input.color_note}) : undefined,
      supplierCode,
      designerCode,
      categoryCode: categoryCodeValue,
      designNumber: input.design_number,
      pieceSerial: suggestedPieceSerial,
      manualOverride: input.business_product_code_override,
      existingProductCodes: products.map((product) => product.business_product_code || product.barcode_value || product.barcode),
    });
    if (!generatedBusinessCode.code || generatedBusinessCode.duplicate) throw Error(generatedBusinessCode.errors.join(' '));
    const businessProductCode = generatedBusinessCode.code;
    const gstRate = 12;
    const subtotal = Math.round(rate * quantity * 100) / 100;
    const tax_total = Math.round(subtotal * gstRate) / 100;
    const total = Math.round((subtotal + tax_total) * 100) / 100;
    const title = input.title.trim() || "New inward product";
    const unitName = input.unit || (input.item_type === "fabric_raw_material" || category.toLowerCase().includes("fabric") ? "mtr" : "pcs");
    const itemStage = stageForInwardItem(input.item_type, category);
    const productVersionId = id("ver");

    let ocrPayload: Record<string, unknown> = { status: "not_requested", review_required: true };
    let resolvedTitle = title;
    let resolvedColor = input.color_note || "manual review";
    let resolvedCategory = category;
    let resolvedNotes = input.notes || "";

    if (input.run_ocr && (input.ocr_media_url || input.media_url)) {
      const ocrResult = await extractProductPhotoFields(
        mediaId || id("media-ocr"),
        input.ocr_media_url || input.media_url,
        input.file_name || null,
        {
          businessGroupId: businessGroup.id,
          actorUserId: activeUser.id,
          fileName: input.file_name,
          mimeType: input.mime_type,
        },
      );
      ocrPayload = ocrResult as unknown as Record<string, unknown>;
      if (ocrResult.status === "extracted" && ocrResult.product_attributes) {
        const attrs = ocrResult.product_attributes;
        resolvedTitle = String(attrs.item_type || attrs.category || attrs.suggested_title || resolvedTitle);
        if (attrs.category) resolvedCategory = String(attrs.category);
        resolvedColor = [attrs.color, attrs.fabric, attrs.work_type].filter(Boolean).map(String).join(" · ") || resolvedColor;
        const attrNotes = [attrs.suggested_notes, attrs.visible_text, attrs.motif, attrs.condition].filter(Boolean).map(String).join(" · ");
        if (attrNotes) resolvedNotes = [resolvedNotes, attrNotes].filter(Boolean).join("\n");
      }
      logEvent({
        entity_type: "media",
        entity_id: mediaId || "ocr-draft",
        event_type: ocrResult.status === "extracted" ? "product_photo_ocr_extracted" : "product_photo_ocr_review_requested",
        actor_user_id: activeUser.id,
        source: "ocr_vision",
        raw_payload: ocrResult as unknown as Record<string, unknown>,
        normalized_payload: { status: ocrResult.status, confidence: ocrResult.confidence, review_required: true },
        notes: "Product photo OCR assist captured for human review",
      });
    }

    const product: T.Product = {
      id: productId,
      title: resolvedTitle,
      product_type: input.product_type || (input.item_type === "fabric_raw_material" ? "fabric" : resolvedCategory),
      category: resolvedCategory,
      status: "in_stock",
      origin_entity_id: defaultEntity.id,
      current_entity_id: defaultEntity.id,
      current_location_id: locationId,
      item_master_id: input.item_master_id || null,
      parent_product_id: null,
      advayam_design_id: null,
      palki_sku: codes.palkiSku,
      barcode: codes.barcode,
      business_product_code: businessProductCode,
      supplier_item_code: input.supplier_item_code || input.file_name || null,
      supplier_item_description: input.supplier_item_description || resolvedTitle,
      supplier_id: supplierId,
      supplier_code: supplierCode || null,
      designer_id: input.designer_id || null,
      designer_code: designerCode || null,
      category_code: categoryCodeValue,
      design_number: input.design_number || null,
      piece_serial: suggestedPieceSerial || null,
      barcode_value: businessProductCode || codes.internalCode,
      qr_payload: `/products/${encodeURIComponent(productId)}?source=scan`,
      code_generation_status: generatedBusinessCode.status,
      created_at,
      updated_at: created_at,
      color_note: resolvedColor,
      price_band: rate ? `₹${Math.round(rate).toLocaleString("en-IN")}` : "Price pending",
    };
    const purchase: T.PurchaseEntry = {
      id: purchaseId,
      company_entity_id: defaultEntity.id,
      supplier_id: supplierId,
      invoice_number: `INW-${Date.now()}`,
      invoice_date: businessDateOf(created_at),
      gstin_supplier: parties.find((p) => p.id === supplierId)?.gstin || null,
      gstin_buyer: defaultEntity.gstin,
      hsn_summary: { needs_review: true },
      subtotal,
      tax_total,
      total,
      status: "confirmed",
      source_media_id: mediaId,
      raw_ocr_payload: { ...ocrPayload, document_role: "inventory_intake" },
      created_by: activeUser.id,
      created_at,
    };
    const line: T.PurchaseLineItem = {
      id: id("pl"),
      purchase_entry_id: purchaseId,
      product_id: productId,
      product_version_id: productVersionId,
      item_master_id: input.item_master_id || null,
      raw_description: resolvedTitle,
      normalized_description: resolvedTitle,
      supplier_code: supplierCode || input.file_name || "MANUAL",
      supplier_item_code: input.supplier_item_code || input.file_name || null,
      supplier_item_description: input.supplier_item_description || resolvedTitle,
      internal_code: businessProductCode || codes.internalCode,
      mapped_product_passport_id: productId,
      mapped_business_product_code: businessProductCode,
      quantity,
      unit: unitName,
      rate,
      hsn_code: "needs_review",
      gst_rate: gstRate,
      line_total: purchase.total,
      is_new_product: true,
    };
    const unit: T.InventoryUnit = {
      id: id("unit"),
      product_id: productId,
      company_entity_id: defaultEntity.id,
      location_id: locationId,
      sku: businessProductCode || codes.palkiSku || codes.internalCode,
      barcode: businessProductCode || codes.barcode,
      quantity,
      status: "in_stock",
      cost_price: rate,
      selling_price: rate ? Math.round(rate * 1.6) : null,
      received_date: purchase.invoice_date,
      created_at,
    };
    const productVersion: T.ProductVersion = {
      id: productVersionId,
      product_passport_id: productId,
      version_number: 1,
      stage: itemStage,
      name: resolvedTitle,
      photo_url: input.media_url || null,
      location: locationId,
      quantity,
      unit: unitName,
      original_quantity: quantity,
      available_quantity: quantity,
      issued_quantity: 0,
      consumed_quantity: 0,
      created_at,
      created_by: activeUser.id,
      source_version_id: null,
      linked_job_issue_id: null,
      linked_job_receive_id: null,
      notes: resolvedNotes || (itemStage === "raw_fabric" ? "Raw fabric intake created first passport version." : "Inventory intake created first passport version."),
    };
    const movement: T.InventoryMovement = {
      id: id("mov"),
      product_id: productId,
      item_master_id: input.item_master_id || null,
      from_entity_id: null,
      to_entity_id: defaultEntity.id,
      from_location_id: null,
      to_location_id: locationId,
      movement_type: "inward",
      quantity,
      reason: "Product added from upload/manual inward",
      authorized_by: activeUser.id,
      related_document_id: purchaseId,
      created_at,
    };
    const accountingRow: T.AccountingTransaction = {
      id: id("acct"),
      company_entity_id: defaultEntity.id,
      transaction_type: "purchase",
      related_entity_type: "purchase_entry",
      related_entity_id: purchaseId,
      transaction_date: purchase.invoice_date || businessDateOf(created_at),
      debit_account: "Stock",
      credit_account: "Supplier",
      amount: purchase.total,
      gst_fields: { gstin_supplier: purchase.gstin_supplier, gstin_buyer: purchase.gstin_buyer, hsn_summary: purchase.hsn_summary, taxable_value: purchase.subtotal, tax_total: purchase.tax_total, total: purchase.total },
      export_status: "not_exported",
      created_at,
    };
    const notificationBoard = boards.find((b) => b.external_party_id === supplierId) || boards.find((b) => b.board_type === "internal") || boards[0];
    const notificationMessage: T.BoardMessage | null = notificationBoard ? {
      id: id("msg"),
      board_id: notificationBoard.id,
      sender_user_id: activeUser.id,
      message_type: "text",
      text: `New product recorded: ${product.title} · Code ${businessProductCode || codes.internalCode} · Barcode ${businessProductCode || codes.barcode} · Qty ${quantity}`,
      linked_product_id: productId,
      linked_order_id: null,
      linked_job_id: null,
      created_at,
    } : null;
    if (mediaId && input.media_url) {
      const mediaItem: T.ProductMedia = {
        id: mediaId,
        product_id: productId,
        entity_type: "purchase_entry",
        entity_id: purchaseId,
        media_type: mediaType,
        media_url: input.media_url,
        purpose: input.media_purpose || "inward_photo",
        uploaded_by: activeUser.id,
        uploaded_at: created_at,
        notes: input.file_name ? `Uploaded file: ${input.file_name}` : "Uploaded evidence",
      };
      setMedia((x) => [mediaItem, ...x]);
      logEvent({
        entity_type: "product",
        entity_id: productId,
        event_type: "photo_evidence_added",
        actor_user_id: activeUser.id,
        source: "real_upload",
        raw_payload: { media_id: mediaId, file_name: input.file_name, mime_type: input.mime_type, purpose: mediaItem.purpose },
        normalized_payload: { media_id: mediaId, purpose: mediaItem.purpose, media_type: mediaType },
        notes: "Uploaded file attached as product and inward evidence",
      });
    }
    setProducts((x) => [product, ...x]);
    setProductVersions((x) => [productVersion, ...x]);
    setPurchases((x) => [purchase, ...x]);
    setPurchaseLines((x) => [line, ...x]);
    setInventoryUnits((x) => [unit, ...x]);
    setMovements((x) => [movement, ...x]);
    setAccounting((x) => [accountingRow, ...x]);
    if (notificationMessage) setBoardMessages((x) => [notificationMessage, ...x]);
    logEvent({
      entity_type: "purchase_entry",
      entity_id: purchaseId,
      event_type: "purchase_confirmed",
      actor_user_id: activeUser.id,
      source: "upload_manual_inward",
      raw_payload: { product, purchase, line, movement, accounting: accountingRow, notification: notificationMessage, file_name: input.file_name, ocr_status: ocrPayload.status || "not_requested" },
      normalized_payload: { product_id: productId, product_version_id: productVersion.id, stage: productVersion.stage, status: "confirmed", inventory_created: true, accounting_created: true, notification_created: Boolean(notificationMessage), ocr_status: ocrPayload.status || "not_requested" },
      notes: "Product added, inward confirmed, stock and accounting created",
    });
    logEvent({
      entity_type: "product",
      entity_id: productId,
      event_type: "product_passport_created",
      actor_user_id: activeUser.id,
      source: "inventory_master",
      raw_payload: { product, product_version: productVersion },
      normalized_payload: { product_id: productId, product_version_id: productVersion.id, stage: productVersion.stage },
      notes: "Product Passport created from Inventory Master intake",
    });
    logEvent({
      entity_type: "product_version",
      entity_id: productVersion.id,
      event_type: "product_version_created",
      actor_user_id: activeUser.id,
      source: "inventory_master",
      raw_payload: productVersion as unknown as Record<string, unknown>,
      normalized_payload: { product_id: productId, stage: productVersion.stage, quantity, unit: unitName },
      notes: "First product version created at stock inward",
    });
    logEvent({
      entity_type: "inventory_movement",
      entity_id: movement.id,
      event_type: "stock_inward_created",
      actor_user_id: activeUser.id,
      source: "inventory_master",
      raw_payload: movement as unknown as Record<string, unknown>,
      normalized_payload: { product_id: productId, product_version_id: productVersion.id, quantity, unit: unitName },
      notes: "Stock inward created from Inventory Master",
    });
    return {
      productId,
      purchaseId,
      ocrStatus: "not_requested",
      internalCode: codes.internalCode,
      businessProductCode,
      barcode: businessProductCode || codes.barcode,
      palkiSku: codes.palkiSku,
      mediaId,
      productVersionId: productVersion.id,
      inventoryUnitId: unit.id,
      movementId: movement.id,
      accountingId: accountingRow.id,
      notificationBoardId: notificationBoard?.id || null,
    };
  };

  const createItemMaster = (input: Partial<T.ItemMaster> & { item_name: string }) => {
    const created_at = new Date().toISOString();
    const supplier = input.supplier_id ? parties.find((party) => party.id === input.supplier_id) : null;
    const item: T.ItemMaster = {
      id: id("im"),
      business_id: businessGroup.id,
      item_name: input.item_name.trim(),
      business_item_code: input.business_item_code || null,
      barcode: input.barcode || null,
      item_type: input.item_type || "item",
      inventory_class: input.inventory_class || null,
      item_group: input.item_group || null,
      category: input.category || "Uncategorised",
      category_code: input.category_code || null,
      supplier_id: input.supplier_id || null,
      supplier_name: input.supplier_name || supplier?.name || null,
      supplier_item_code: input.supplier_item_code || null,
      supplier_item_description: input.supplier_item_description || null,
      hsn_sac: input.hsn_sac || null,
      default_unit: input.default_unit || "pcs",
      default_rate: input.default_rate ?? null,
      last_purchase_rate: input.last_purchase_rate ?? input.default_rate ?? null,
      last_purchase_date: input.last_purchase_date || null,
      average_purchase_rate: input.average_purchase_rate ?? null,
      total_purchased_quantity: input.total_purchased_quantity ?? 0,
      current_stock_quantity: input.current_stock_quantity ?? 0,
      reorderable: input.reorderable ?? false,
      reorder_level: input.reorder_level ?? null,
      preferred_location_id: input.preferred_location_id || null,
      lot_item: input.lot_item ?? false,
      batch_barcode: input.batch_barcode ?? false,
      service_item: input.service_item ?? false,
      fabric: input.fabric || null,
      colour: input.colour || null,
      size: input.size || null,
      style: input.style || null,
      work_style: input.work_style || null,
      party_item_name: input.party_item_name || null,
      catalogue: input.catalogue || null,
      neck: input.neck || null,
      sleeve: input.sleeve || null,
      brand: input.brand || null,
      performance: input.performance || null,
      embroidery: input.embroidery || null,
      occasion: input.occasion || null,
      print_design_type: input.print_design_type || null,
      cost_rate: input.cost_rate ?? null,
      sale_rate: input.sale_rate ?? null,
      retail_rate: input.retail_rate ?? null,
      gst_inclusive_retail_rate: input.gst_inclusive_retail_rate ?? null,
      notes: input.notes || null,
      status: input.status || "active",
      created_at,
      updated_at: created_at,
    };
    setItemMasters((current) => [item, ...current]);
    knownItemMasterIds.current.add(item.id);
    logEvent({ entity_type: "item_master", entity_id: item.id, event_type: "item_master_created", actor_user_id: activeUser.id, source: "master_item_form", raw_payload: item as unknown as Record<string, unknown>, normalized_payload: { supplier_id: item.supplier_id, supplier_item_code: item.supplier_item_code, category: item.category }, notes: `Item Master created: ${item.item_name}` });
    return item;
  };

  const updateItemMaster = (itemMasterId: string, patch: Partial<Pick<T.ItemMaster, "item_name" | "business_item_code" | "barcode" | "barcode_generated" | "label_printed" | "supplier_item_code" | "item_type" | "inventory_class" | "item_group" | "category" | "category_code" | "hsn_sac" | "default_unit" | "default_rate" | "reorderable" | "reorder_level" | "preferred_location_id" | "lot_item" | "batch_barcode" | "service_item" | "fabric" | "colour" | "size" | "style" | "work_style" | "party_item_name" | "catalogue" | "neck" | "sleeve" | "brand" | "performance" | "embroidery" | "occasion" | "print_design_type" | "cost_rate" | "sale_rate" | "retail_rate" | "gst_inclusive_retail_rate" | "notes" | "status">>) => {
    const existing = itemMasters.find((item) => item.id === itemMasterId);
    if (!existing) return null;
    if ((existing.business_item_code && patch.business_item_code !== undefined && patch.business_item_code !== existing.business_item_code) || (existing.barcode && patch.barcode !== undefined && patch.barcode !== existing.barcode)) throw Error('Existing codes and barcodes cannot be changed.');
    const updated = { ...existing, ...patch, updated_at: new Date().toISOString() };
    setItemMasters((current) => current.map((item) => item.id === itemMasterId ? updated : item));
    if (patch.item_name !== undefined || patch.colour !== undefined) {
      setProducts(current => current.map(product => product.item_master_id === itemMasterId ? {
        ...product,
        title: patch.item_name?.trim() || product.title,
        color_note: patch.colour !== undefined ? patch.colour || "" : product.color_note,
        updated_at: updated.updated_at,
      } : product));
    }
    if (patch.sale_rate !== undefined) {
      const linkedProducts = new Set(products.filter(product => product.item_master_id === itemMasterId).map(product => product.id));
      setInventoryUnits(current => current.map(unit => linkedProducts.has(unit.product_id) ? {...unit, selling_price: patch.sale_rate} : unit));
    }
    logEvent({ entity_type: "item_master", entity_id: itemMasterId, event_type: "item_master_updated", actor_user_id: activeUser.id, source: "inventory_item_master", raw_payload: patch as Record<string, unknown>, normalized_payload: { status: updated.status, reorderable: updated.reorderable, reorder_level: updated.reorder_level }, notes: `Item Master updated: ${updated.item_name}` });
    if (patch.reorder_level !== undefined || patch.reorderable !== undefined) {
      logEvent({ entity_type: "item_master", entity_id: itemMasterId, event_type: "reorder_level_updated", actor_user_id: activeUser.id, source: "inventory_item_master", raw_payload: { reorderable: updated.reorderable, reorder_level: updated.reorder_level }, normalized_payload: { reorderable: updated.reorderable, reorder_level: updated.reorder_level }, notes: `Reorder settings updated for ${updated.item_name}` });
    }
    return updated;
  };

  const createItemReorderRequest = (itemMasterId: string, requestedQuantity?: number | null) => {
    const item = itemMasters.find((entry) => entry.id === itemMasterId);
    if (!item || !["owner", "admin", "accounts"].includes(activeUser.role)) return null;
    const existing = workItems.find((work) => work.linked_item_master_id === itemMasterId && work.type === "reorder_item" && !["done", "cancelled"].includes(work.status));
    if (existing) return existing;
    const supplier = parties.find((party) => party.id === item.supplier_id);
    const created_at = new Date().toISOString();
    const quantity = requestedQuantity && requestedQuantity > 0
      ? requestedQuantity
      : item.reorder_level && item.reorder_level > Number(item.current_stock_quantity || 0)
        ? item.reorder_level - Number(item.current_stock_quantity || 0)
        : null;
    const work: WorkItem = {
      id: id("work"),
      business_id: businessGroup.id,
      assigned_role: "purchase",
      module: "purchase",
      type: "reorder_item",
      title: `Reorder ${item.item_name}${supplier ? ` from ${supplier.name}` : ""}`,
      description: quantity ? `Prepare a reorder for ${quantity} ${item.default_unit || "units"}.` : "Review quantity and prepare a supplier reorder.",
      linked_item_master_id: item.id,
      linked_supplier_id: item.supplier_id || null,
      status: "open",
      priority: Number(item.current_stock_quantity || 0) <= 0 ? "high" : "normal",
      created_at,
      updated_at: created_at,
      source: "persisted",
    };
    setWorkItems((current) => [work, ...current]);
    logEvent({ entity_type: "item_master", entity_id: item.id, event_type: "item_reorder_requested", actor_user_id: activeUser.id, source: "inventory_reorder", raw_payload: work as unknown as Record<string, unknown>, normalized_payload: { work_item_id: work.id, supplier_id: item.supplier_id, requested_quantity: quantity }, notes: work.title });
    return work;
  };

  const createProductPassportFromItem = async (itemMasterId: string, input?: { quantity?: number; location_id?: string | null }) => {
    const item = itemMasters.find((entry) => entry.id === itemMasterId);
    if (!item) return null;
    const result = await createInwardProduct({
      title: item.item_name,
      category: item.category,
      product_type: item.item_type,
      item_type: item.item_type.toLowerCase().includes("fabric") ? "fabric_raw_material" : "finished_good",
      price: Number(item.last_purchase_rate || item.default_rate || 0),
      quantity: input?.quantity && input.quantity > 0 ? input.quantity : 1,
      unit: item.default_unit || "pcs",
      supplier_id: item.supplier_id || undefined,
      supplier_item_code: item.supplier_item_code,
      supplier_item_description: item.supplier_item_description || item.item_name,
      item_master_id: item.id,
      location_id: input?.location_id || item.preferred_location_id || undefined,
      notes: `Product Passport created from Item Master ${item.id}.`,
    });
    if (!result) return null;
    setProducts((current) => current.map((product) => product.id === result.productId ? { ...product, item_master_id: item.id } : product));
    logEvent({ entity_type: "product", entity_id: result.productId, event_type: "product_passport_created_from_item", actor_user_id: activeUser.id, source: "inventory_item_master", raw_payload: { product_id: result.productId, item_master_id: item.id }, normalized_payload: { item_master_id: item.id, quantity: input?.quantity || 1 }, notes: `Product Passport created from ${item.item_name}` });
    return result;
  };

  const generateItemInternalCode = async (itemMasterId: string): Promise<{ ok: boolean; code?: string; errors?: string[] }> => {
    const item = itemMasters.find((entry) => entry.id === itemMasterId);
    if (!item) return { ok: false, errors: ["Item Master not found."] };
    const existingLinkedProducts = products.filter((product) => product.item_master_id === item.id);
    const issued = Array.from(new Set(existingLinkedProducts.map(product=>product.business_product_code).filter(Boolean)));
    if (issued.length>1 && !item.business_item_code) return {ok:false,errors:['Linked items have different issued codes. Review the catalogue before assigning a design code.']};
    if (!item.business_item_code && issued[0]) {
      setItemMasters(current=>current.map(entry=>entry.id===item.id?{...entry,business_item_code:issued[0]}:entry));
      return {ok:true,code:issued[0]};
    }
    let repairedProductId: string | null = null;
    if (Number(item.current_stock_quantity || 0) > 0 && existingLinkedProducts.length === 0) {
      const repaired = await createProductPassportFromItem(item.id, {
        quantity: item.current_stock_quantity || 1,
        location_id: item.preferred_location_id || null,
      });
      if (!repaired) return { ok: false, errors: ["Could not create the linked backend item record required for stock tracking."] };
      repairedProductId = repaired.productId;
    }
    const supplier = item.supplier_id
      ? parties.find((party) => party.id === item.supplier_id) || null
      : parties.find((party) => party.name === item.supplier_name) || null;
    const existingCodes = [
      ...itemMasters.filter((entry) => entry.id !== item.id).flatMap((entry) => [entry.business_item_code, entry.barcode]),
      ...products.filter((product) => product.item_master_id !== item.id).flatMap((product) => [product.business_product_code, product.barcode_value, product.barcode]),
    ];
    const plan = buildInternalItemCodePlan({ item, supplier, existingCodes, namingRule: businessNamingRule });
    if (!plan.code || plan.errors.length) return { ok: false, errors: plan.errors.length ? plan.errors : ["Could not generate a complete internal code."] };
    const updatedAt = new Date().toISOString();
    setItemMasters((current) => current.map((entry) => entry.id === item.id ? {
      ...entry,
      business_item_code: plan.code,
      category_code: entry.category_code || plan.parts.categoryCode,
      updated_at: updatedAt,
    } : entry));
    setProducts((current) => current.map((product) => (
      product.item_master_id === item.id || product.id === repairedProductId
        ? {
          ...product,
          business_product_code: product.business_product_code || plan.code,
          supplier_id: product.supplier_id || item.supplier_id || undefined,
          supplier_item_code: product.supplier_item_code || item.supplier_item_code || null,
          supplier_code: product.supplier_code || plan.parts.supplierCode,
          designer_code: product.designer_code || plan.parts.brandCode,
          category_code: product.category_code || plan.parts.categoryCode,
          design_number: product.design_number || plan.parts.designNumber,
          piece_serial: product.piece_serial || plan.parts.pieceSerial,
          qr_payload: product.qr_payload || `/products/${encodeURIComponent(product.id)}?source=scan`,
          code_generation_status: "generated",
          updated_at: updatedAt,
        }
        : product
    )));
    logEvent({
      entity_type: "item_master",
      entity_id: item.id,
      event_type: "internal_code_generated",
      actor_user_id: activeUser.id,
      source: "worker_item_details",
      raw_payload: { item_master_id: item.id, code: plan.code, parts: plan.parts },
      normalized_payload: { item_master_id: item.id, internal_code: plan.code, backend_product_repaired: Boolean(repairedProductId) },
      notes: `Internal code generated for ${item.item_name}`,
    });
    return { ok: true, code: plan.code };
  };

  const generateItemBarcode = async (itemMasterId: string): Promise<{ ok: boolean; barcode?: string; errors?: string[] }> => {
    const item = itemMasters.find((entry) => entry.id === itemMasterId);
    if (!item) return { ok: false, errors: ["Item Master not found."] };
    let internalCode = item.business_item_code || null;
    if (!internalCode) {
      const generated = await generateItemInternalCode(item.id);
      if (!generated.ok || !generated.code) return { ok: false, errors: generated.errors || ["Internal code is required before barcode generation."] };
      internalCode = generated.code;
    }
    if (item.barcode) return {ok:true,barcode:item.barcode};
    const issued = Array.from(new Set(products.filter(product=>product.item_master_id===item.id).map(product=>product.barcode_value || product.barcode).filter(Boolean)));
    if (issued.length>1) return {ok:false,errors:['Linked items have different issued barcodes. Use their original labels.']};
    const barcode = issued[0] || `UF-${item.id}`;
    if (!barcode) return { ok: false, errors: ["Internal code is incomplete. Barcode was not generated."] };
    const duplicateItem = itemMasters.find((entry) => entry.id !== item.id && normalizeBusinessCodePart(entry.barcode) === barcode);
    const duplicateProduct = products.find((product) => product.item_master_id !== item.id && [product.barcode, product.barcode_value].some((value) => normalizeBusinessCodePart(value) === barcode));
    if (duplicateItem || duplicateProduct) return { ok: false, errors: ["This barcode value is already used by another item."] };
    const updatedAt = new Date().toISOString();
    setItemMasters((current) => current.map((entry) => entry.id === item.id ? {
      ...entry,
      business_item_code: internalCode,
      barcode,
      barcode_generated: true,
      label_printed: false,
      updated_at: updatedAt,
    } : entry));
    setProducts((current) => current.map((product) => product.item_master_id === item.id ? {
      ...product,
      business_product_code: product.business_product_code || internalCode,
      barcode: product.barcode || barcode,
      barcode_value: product.barcode_value || product.barcode || barcode,
      barcode_generated: true,
      label_printed: false,
      code_generation_status: product.code_generation_status || "generated",
      updated_at: updatedAt,
    } : product));
    logEvent({
      entity_type: "item_master",
      entity_id: item.id,
      event_type: "barcode_generated",
      actor_user_id: activeUser.id,
      source: "worker_item_details",
      raw_payload: { item_master_id: item.id, barcode, internal_code: internalCode },
      normalized_payload: { item_master_id: item.id, barcode, label_printed: false },
      notes: `Barcode generated for ${item.item_name}`,
    });
    return { ok: true, barcode };
  };

  const markItemLabelPrinted = (input: { itemMasterId?: string | null; productId?: string | null }): { ok: boolean } => {
    const product = input.productId ? products.find((entry) => entry.id === input.productId) || null : null;
    const itemMasterId = input.itemMasterId || product?.item_master_id || null;
    const updatedAt = new Date().toISOString();
    if (itemMasterId) {
      setItemMasters((current) => current.map((entry) => entry.id === itemMasterId ? { ...entry, label_printed: true, updated_at: updatedAt } : entry));
    }
    setProducts((current) => current.map((entry) => (
      (input.productId && entry.id === input.productId) || (itemMasterId && entry.item_master_id === itemMasterId)
        ? { ...entry, label_printed: true, updated_at: updatedAt }
        : entry
    )));
    logEvent({
      entity_type: itemMasterId ? "item_master" : "product",
      entity_id: itemMasterId || input.productId || null,
      event_type: "barcode_label_printed",
      actor_user_id: activeUser.id,
      source: "barcode_label_print",
      raw_payload: input,
      normalized_payload: { item_master_id: itemMasterId, product_id: input.productId || null },
      notes: "Barcode label marked printed",
    });
    return { ok: true };
  };

  const moveInventory = (productId: string, movement_type: T.MovementType, toEntity = retailEntity?.id, toLocation = retailLocation?.id) => {
    const product = products.find((p) => p.id === productId); if (!product) return;
    const mov: T.InventoryMovement = { id: id("mov"), product_id: productId, from_entity_id: product.current_entity_id, to_entity_id: toEntity, from_location_id: product.current_location_id, to_location_id: toLocation, movement_type, quantity: 1, reason: movement_type === "inter_entity_sale" ? "Entity transfer, pricing pending" : "Stock moved", authorized_by: activeUser.id, created_at: new Date().toISOString() };
    const currentVersion = getCurrentProductVersion(productId);
    const nextStatus = movement_type === "sale" ? "sold" : movement_type === "return" ? "returned" : movement_type === "write_off" ? "written_off" : movement_type === "inter_entity_sale" ? "transferred" : product.status;
    const soldVersion: T.ProductVersion | null = movement_type === "sale" && currentVersion ? {
      ...currentVersion,
      id: id("ver"),
      version_number: getProductVersions(productId).length + 1,
      stage: "sold",
      location: toLocation,
      quantity: 1,
      available_quantity: 0,
      issued_quantity: currentVersion.issued_quantity || 0,
      consumed_quantity: currentVersion.consumed_quantity || 0,
      created_at: mov.created_at,
      created_by: activeUser.id,
      source_version_id: currentVersion.id,
      linked_job_issue_id: null,
      linked_job_receive_id: null,
      notes: "Sold from catalogue or sale entry.",
    } : null;
    setMovements((x) => [mov, ...x]);
    setProducts((x) => x.map((p) => p.id === productId ? { ...p, current_entity_id: toEntity, current_location_id: toLocation, status: nextStatus, palki_sku: p.palki_sku, updated_at: mov.created_at } : p));
    setInventoryUnits((x) => x.map((u) => u.product_id === productId ? { ...u, company_entity_id: toEntity, location_id: toLocation, status: movement_type === "write_off" ? "written_off" : movement_type === "sale" ? "sold" : "transferred" } : u));
    setProductVersions((x) => soldVersion ? [soldVersion, ...x] : x.map((version) => version.id === currentVersion?.id ? { ...version, location: toLocation } : version));
    if (movement_type === "inter_entity_sale") setAccounting((x) => [{ id: id("acct"), company_entity_id: toEntity, transaction_type: "inter_entity_sale", related_entity_type: "inventory_movement", related_entity_id: mov.id, transaction_date: businessDateOf(mov.created_at), amount: 0, gst_fields: { warning: "Transfer price pending owner confirmation" }, export_status: "not_exported", created_at: mov.created_at }, ...x]);
    logEvent({ entity_type: "inventory_movement", entity_id: mov.id, event_type: movement_type === "sale" ? "sale_recorded" : "inventory_moved", actor_user_id: activeUser.id, source: "inventory", raw_payload: mov, normalized_payload: { movement_type, lineage_retained: true, product_version_id: soldVersion?.id || currentVersion?.id || null }, notes: `Inventory moved: ${movement_type}` });
  };

  const updateJob = (jobId: string, patch: Partial<T.ProductionJob>) => {
    const job = jobs.find((j) => j.id === jobId); if (!job) return;
    if (patch.payment_ready && !job.quality_status) patch.payment_ready = false;
    setJobs((x) => x.map((j) => j.id === jobId ? { ...j, ...patch } : j));
    logEvent({ entity_type: "production_job", entity_id: jobId, event_type: "job_updated", actor_user_id: activeUser.id, source: "production", raw_payload: patch, normalized_payload: patch, notes: "Work updated with human workflow evidence" });
  };

  const findProductForCode = (itemCode: string) => {
    const code = itemCode.trim().toLowerCase();
    if (!code) return null;
    return products.find((product) => [
      product.id,
      product.barcode,
      product.palki_sku,
      product.business_product_code,
      product.barcode_value,
      product.supplier_item_code,
    ].some((value) => String(value || "").toLowerCase() === code)) || null;
  };

  const createWorkflowMedia = (
    input: WorkflowMediaInput | null | undefined,
    purpose: T.MediaPurpose,
    entity_type: string,
    entity_id: string,
    product_id?: string | null
  ) => {
    if (!input?.media_url) return null;
    const created_at = new Date().toISOString();
    const mediaItem: T.ProductMedia = {
      id: id("media"),
      product_id: product_id || null,
      entity_type,
      entity_id,
      media_type: input.media_type,
      media_url: input.media_url,
      purpose,
      uploaded_by: activeUser.id,
      uploaded_at: created_at,
      notes: input.notes || input.file_name || `${purpose.replaceAll("_", " ")} evidence`,
    };
    setMedia((current) => [mediaItem, ...current]);
    return mediaItem.id;
  };

  const findBoardForParty = (partyId?: string | null) => boards.find((board) => board.external_party_id === partyId) || boards[0] || null;

  const queuePrint = (input: Omit<T.PrintQueueItem, "id" | "requested_by" | "requested_at" | "status">) => {
    const item: T.PrintQueueItem = { id: id("pq"), status: "queued", requested_by: activeUser.id, requested_at: new Date().toISOString(), ...input };
    setPrintQueue((current) => [item, ...current]);
    return item;
  };

  const registerGeneratedReports = ({
    formKey,
    sourceRecordType,
    sourceRecordId,
    linkedIds,
    summary,
  }: {
    formKey: OperationalFormKey;
    sourceRecordType: string;
    sourceRecordId: string;
    linkedIds?: Parameters<typeof emitOperationalEvent>[0]["linkedRecords"];
    summary?: Record<string, unknown> | null;
  }) => {
    if (!isWorkerOperationalFormKey(formKey)) return [] as T.GeneratedReport[];
    const createdAt = new Date().toISOString();
    const definitions = getReportDefinitionsForForm(formKey);
    if (!definitions.length) return [] as T.GeneratedReport[];
    const existingForSource = generatedReports.filter((report) => report.source_record_id === sourceRecordId && report.source_form_key === formKey);
    const reports = definitions.map((definition) => {
      const previousVersions = existingForSource.filter((report) => report.report_type === definition.reportType);
      const row: T.GeneratedReport = {
        id: id("rep"),
        business_id: businessGroup.id,
        report_type: definition.reportType,
        report_label: definition.label,
        source_form_key: formKey,
        source_record_type: sourceRecordType || definition.sourceRecordType,
        source_record_id: sourceRecordId,
        product_passport_id: linkedIds?.linked_product_passport_id || null,
        item_master_id: linkedIds?.linked_item_master_id || null,
        supplier_id: linkedIds?.linked_supplier_id || null,
        customer_id: linkedIds?.linked_customer_passport_id || null,
        module: definition.module,
        file_path: null,
        file_format: "metadata",
        version: previousVersions.length + 1,
        generation_status: "generated",
        generation_error: null,
        visibility: definition.module === "sales" ? "internal" : "owner_accounts",
        created_by_user_id: activeUser.id,
        created_at: createdAt,
        checksum: null,
        summary: summary || null,
      };
      return row;
    });
    setGeneratedReports((current) => [...reports, ...current]);
    return reports;
  };

  const createMappedPurchaseInvoice = (input: CreateMappedInvoiceInput) => {
    const created_at = new Date().toISOString();
    const cleanLines = input.lines.filter((line) => line.description.trim() || line.allocations?.length);
    if (!cleanLines.length) return null;
    let supplier = input.supplier_id ? parties.find((party) => party.id === input.supplier_id) || null : null;
    const supplierName = input.supplier_name?.trim();
    if (!supplier && supplierName) supplier = parties.find((party) => party.party_type === "supplier" && party.name.toLowerCase() === supplierName.toLowerCase()) || null;
    const createdSupplier: T.ExternalParty | null = !supplier && supplierName ? {
      id: id("party"),
      name: supplierName,
      party_type: "supplier",
      phone: null,
      gstin: input.gstin_supplier || null,
      location: null,
      notes: "Created from supplier invoice mapping.",
      created_at,
    } : null;
    const supplierId = supplier?.id || createdSupplier?.id || "supplier-pending";
    const supplierForCodes = supplier || createdSupplier || null;
    const supplierCode = getSupplierMasterCode(supplierForCodes);
    const purchaseId = id("pur");
    const mediaId = createWorkflowMedia(input.media, "invoice", "purchase_entry", purchaseId, null);
    const newProducts: T.Product[] = [];
    const newVersions: T.ProductVersion[] = [];
    const newUnits: T.InventoryUnit[] = [];
    const newMovements: T.InventoryMovement[] = [];
    const newAllocations: T.PurchaseLineItemAllocation[] = [];
    const newDocuments: T.SupplierDocument[] = [];

    const purchaseLinesFromInvoice: T.PurchaseLineItem[] = cleanLines.map((line) => {
      const lineType = line.line_type || "product";
      const isProductLine = lineType === "product" && line.mapping_status !== "ignored";
      const quantity = isProductLine && Number.isFinite(line.quantity) && line.quantity > 0 ? line.quantity : 1;
      const rate = Number.isFinite(Number(line.rate || 0)) ? Number(line.rate || 0) : 0;
      const gstRate = Number.isFinite(Number(line.gst_rate || 0)) ? Number(line.gst_rate || 0) : 0;
      const taxable = Math.round(quantity * rate * 100) / 100;
      const lineTotal = Number.isFinite(Number(line.total || 0)) && Number(line.total || 0) !== 0
        ? Number(line.total)
        : isProductLine
          ? Math.round((taxable + taxable * gstRate / 100) * 100) / 100
          : Math.abs(Number(line.total || line.rate || 0));
      const purchaseLineId = id("pl");
      const allocations = isProductLine ? (line.allocations || []) : [];
      const mappedAllocations = allocations.map((allocation) => {
        let product = allocation.product_id ? products.find((item) => item.id === allocation.product_id) || newProducts.find((item) => item.id === allocation.product_id) || null : null;
        let version = allocation.product_version_id ? productVersions.find((item) => item.id === allocation.product_version_id) || newVersions.find((item) => item.id === allocation.product_version_id) || null : null;
        const allocationQuantity = Number.isFinite(allocation.quantity) && allocation.quantity > 0 ? allocation.quantity : quantity;
        const allocationUnit = allocation.unit || line.unit || "pcs";
        const locationId = allocation.location_id || version?.location || product?.current_location_id || defaultStockLocation.id;
        const shouldCreate = allocation.create_new || !product;

        if (shouldCreate) {
          const category = allocation.category?.trim() || line.description.split(/\s+/)[0]?.toLowerCase() || "fabric";
          const productId = createProductId([...products, ...newProducts], defaultEntity.id, category, category);
          const codes = productCodesFromId(productId);
          const categoryCodeValue = getCategoryMasterCode(category, category);
          const generatedBusinessCode = generateBusinessProductCode({
      namingRule: businessNamingRule,
      namingParts: businessNamingRule ? businessNamingParts(businessNamingRule,{whoId:supplierForCodes?.id,who:supplierForCodes?.name || supplierName,product:category,design:line.supplier_item_code,colour:''}) : undefined,
            supplierCode,
            categoryCode: categoryCodeValue,
            existingProductCodes: [...products, ...newProducts].map((item) => item.business_product_code || item.barcode_value || item.barcode),
          });
          if (!generatedBusinessCode.code || generatedBusinessCode.duplicate) throw Error(generatedBusinessCode.errors.join(' '));
          const businessProductCode = generatedBusinessCode.code;
          const itemType = allocation.item_type || (category.toLowerCase().includes("fabric") ? "fabric_raw_material" : "finished_good");
          const stage = stageForInwardItem(itemType, category);
          product = {
            id: productId,
            title: allocation.name?.trim() || line.description.trim() || "Invoice item",
            product_type: itemType === "fabric_raw_material" ? "fabric" : category,
            category,
            status: "in_stock",
            origin_entity_id: defaultEntity.id,
            current_entity_id: defaultEntity.id,
            current_location_id: locationId,
            parent_product_id: null,
            advayam_design_id: null,
            palki_sku: codes.palkiSku,
            barcode: codes.barcode,
            business_product_code: businessProductCode,
            supplier_item_code: line.supplier_item_code || null,
            supplier_item_description: line.supplier_item_description || line.description.trim() || null,
            supplier_id: supplierId,
            supplier_code: supplierCode || null,
            designer_id: null,
            designer_code: null,
            category_code: categoryCodeValue,
            design_number: null,
            piece_serial: null,
            barcode_value: businessProductCode || codes.internalCode,
            qr_payload: `/products/${encodeURIComponent(productId)}?source=scan`,
            code_generation_status: generatedBusinessCode.status,
            created_at,
            updated_at: created_at,
            color_note: "Invoice mapped",
            price_band: rate ? `₹${Math.round(rate).toLocaleString("en-IN")}` : "Price pending",
          };
          version = {
            id: id("ver"),
            product_passport_id: product.id,
            version_number: 1,
            stage,
            name: product.title,
            photo_url: null,
            location: locationId,
            quantity: allocationQuantity,
            unit: allocationUnit,
            original_quantity: allocationQuantity,
            available_quantity: allocationQuantity,
            issued_quantity: 0,
            consumed_quantity: 0,
            created_at,
            created_by: activeUser.id,
            source_version_id: null,
            linked_job_issue_id: null,
            linked_job_receive_id: null,
            notes: "Created from mapped supplier invoice line.",
          };
          newProducts.push(product);
          newVersions.push(version);
          newUnits.push({
            id: id("unit"),
            product_id: product.id,
            company_entity_id: defaultEntity.id,
            location_id: locationId,
            sku: businessProductCode || codes.palkiSku || codes.internalCode,
            barcode: businessProductCode || codes.barcode,
            quantity: allocationQuantity,
            status: "in_stock",
            cost_price: rate,
            selling_price: rate ? Math.round(rate * 1.6) : null,
            received_date: input.invoice_date || businessDateOf(created_at),
            created_at,
          });
          newMovements.push({
            id: id("mov"),
            product_id: product.id,
            from_entity_id: null,
            to_entity_id: defaultEntity.id,
            from_location_id: null,
            to_location_id: locationId,
            movement_type: "inward",
            quantity: allocationQuantity,
            reason: `Mapped supplier invoice ${input.invoice_number || purchaseId}`,
            authorized_by: activeUser.id,
            related_document_id: purchaseId,
            created_at,
          });
        }

        if (!product) return null;
        version = version || getCurrentProductVersion(product.id);
        if (!version) return null;
        const allocatedAmount = lineTotal && quantity ? Math.round((lineTotal * allocationQuantity / quantity) * 100) / 100 : null;
        const row: T.PurchaseLineItemAllocation = {
          id: id("pla"),
          purchase_line_item_id: purchaseLineId,
          product_passport_id: product.id,
          product_version_id: version.id,
          allocated_quantity: allocationQuantity,
          allocated_unit: allocationUnit,
          allocated_amount: allocatedAmount,
          allocation_type: shouldCreate ? "created_new" : allocations.length > 1 ? "split" : "linked_existing",
          created_at,
        };
        newAllocations.push(row);
        newDocuments.push({
          id: id("sdoc"),
          document_type: "purchase_invoice",
          purchase_entry_id: purchaseId,
          purchase_line_item_id: purchaseLineId,
          product_passport_id: product.id,
          product_version_id: version.id,
          media_id: mediaId,
          status: "needs_review",
          created_at,
        });
        return { product, version, allocation: row };
      }).filter(Boolean) as Array<{ product: T.Product; version: T.ProductVersion; allocation: T.PurchaseLineItemAllocation }>;

      const direct = mappedAllocations.length === 1 ? mappedAllocations[0] : null;
      const mappedQuantity = mappedAllocations.reduce((sum, row) => sum + row.allocation.allocated_quantity, 0);
      const mappingStatus: T.PurchaseLineMappingStatus = !isProductLine || line.mapping_status === "ignored"
        ? "ignored"
        : line.mapping_status === "needs_review"
          ? "needs_review"
          : mappedAllocations.length > 1
            ? "split"
            : mappedAllocations.length === 1
              ? "mapped"
              : "needs_review";
      if (isProductLine && mappedQuantity > quantity) throw new Error(`Allocated quantity exceeds invoice line quantity for ${line.description}.`);
      return {
        id: purchaseLineId,
        purchase_entry_id: purchaseId,
        product_id: direct?.product.id || null,
        product_version_id: direct?.version.id || null,
        raw_description: line.description.trim() || "Invoice line",
        normalized_description: direct?.product.title || line.description.trim() || null,
        supplier_code: supplierCode || null,
        supplier_item_code: line.supplier_item_code || null,
        supplier_item_description: line.supplier_item_description || line.description.trim() || null,
        internal_code: direct ? getProductDisplayCode(direct.product) : null,
        mapped_product_passport_id: direct?.product.id || null,
        mapped_business_product_code: direct?.product.business_product_code || null,
        quantity,
        unit: line.unit || "pcs",
        rate,
        hsn_code: line.hsn_code || null,
        gst_rate: gstRate,
        line_total: lineTotal,
        is_new_product: Boolean(direct && newProducts.some((product) => product.id === direct.product.id)),
        linked_previous_product_id: direct?.product.id || null,
        location_id: direct?.version.location || defaultStockLocation.id,
        mapping_status: mappingStatus,
      };
    });

    const productLines = purchaseLinesFromInvoice.filter((_, index) => {
      const source = cleanLines[index];
      return (source.line_type || "product") === "product" && source.mapping_status !== "ignored";
    });
    const subtotal = Math.round(productLines.reduce((sum, line) => sum + line.quantity * line.rate, 0) * 100) / 100;
    const tax_total = Number.isFinite(Number(input.tax_amount || 0)) && Number(input.tax_amount || 0) > 0
      ? Number(input.tax_amount)
      : Math.round(purchaseLinesFromInvoice.reduce((sum, line) => sum + (line.quantity * line.rate * Number(line.gst_rate || 0) / 100), 0) * 100) / 100;
    const total = Number.isFinite(Number(input.total_amount || 0)) && Number(input.total_amount || 0) > 0 ? Number(input.total_amount) : Math.round((subtotal + tax_total) * 100) / 100;
    const hasNeedsReview = purchaseLinesFromInvoice.some((line) => !["mapped", "split", "ignored"].includes(line.mapping_status || "needs_review"));
    const purchase: T.PurchaseEntry = {
      id: purchaseId,
      company_entity_id: defaultEntity.id,
      supplier_id: supplierId,
      invoice_number: input.invoice_number?.trim() || `INV-${Date.now()}`,
      invoice_date: input.invoice_date || businessDateOf(created_at),
      gstin_supplier: input.gstin_supplier || supplier?.gstin || createdSupplier?.gstin || null,
      gstin_buyer: defaultEntity.gstin,
      hsn_summary: purchaseLinesFromInvoice.reduce<Record<string, number>>((summary, line) => {
        summary[line.hsn_code || "needs_review"] = Number(line.gst_rate || 0);
        return summary;
      }, {}),
      subtotal,
      tax_total,
      total,
      status: hasNeedsReview ? "pending_review" : "confirmed",
      source_media_id: mediaId,
      raw_ocr_payload: {
        ...(input.ocr_payload || { source: "invoice_mapping", review_required: true }),
        invoice_lines: cleanLines.map((line) => ({
          line_type: line.line_type || "product",
          description: line.description,
          supplier_item_code: line.supplier_item_code || null,
          charge_type: line.charge_type || null,
          confidence: line.confidence || null,
          needs_review: line.needs_review || false,
          quantity: line.quantity,
          unit: line.unit,
          rate: line.rate ?? null,
          total: line.total ?? null,
          mapping_status: line.mapping_status || null,
        })),
        invoice_summary: input.invoice_summary || null,
      },
      created_by: activeUser.id,
      created_at,
    };
    const accountingRow: T.AccountingTransaction = {
      id: id("acct"),
      company_entity_id: purchase.company_entity_id,
      transaction_type: "purchase",
      related_entity_type: "purchase_entry",
      related_entity_id: purchase.id,
      transaction_date: purchase.invoice_date || businessDateOf(created_at),
      debit_account: "Stock",
      credit_account: supplier?.name || createdSupplier?.name || "Supplier",
      amount: total,
      gst_fields: { gstin_supplier: purchase.gstin_supplier, gstin_buyer: purchase.gstin_buyer, hsn_summary: purchase.hsn_summary, taxable_value: subtotal, tax_total, total },
      export_status: "not_exported",
      created_at,
    };
    if (createdSupplier) setParties((current) => [createdSupplier, ...current]);
    setProducts((current) => [...newProducts, ...current.map((product) => newAllocations.some((allocation) => allocation.product_passport_id === product.id) ? { ...product, supplier_id: product.supplier_id || supplierId, updated_at: created_at } : product)]);
    setProductVersions((current) => [...newVersions, ...current]);
    setInventoryUnits((current) => [...newUnits, ...current]);
    setMovements((current) => [...newMovements, ...current]);
    setPurchases((current) => [purchase, ...current]);
    setPurchaseLines((current) => [...purchaseLinesFromInvoice, ...current]);
    setPurchaseLineAllocations((current) => [...newAllocations, ...current]);
    setSupplierDocuments((current) => [...newDocuments, ...current]);
    setAccounting((current) => [accountingRow, ...current]);
    logEvent({ entity_type: "purchase_entry", entity_id: purchase.id, event_type: "purchase_entry_created", actor_user_id: activeUser.id, source: "invoice_reader_mapping", raw_payload: { purchase, lines: purchaseLinesFromInvoice, allocations: newAllocations, supplier_documents: newDocuments }, normalized_payload: { line_count: purchaseLinesFromInvoice.length, allocation_count: newAllocations.length, new_products: newProducts.length, status: purchase.status }, notes: "Supplier invoice saved from invoice reader and line mapping" });
    newAllocations.forEach((allocation) => logEvent({ entity_type: "product_version", entity_id: allocation.product_version_id, event_type: "purchase_invoice_linked_to_product_version", actor_user_id: activeUser.id, source: "invoice_reader_mapping", raw_payload: allocation as unknown as Record<string, unknown>, normalized_payload: { purchase_id: purchase.id, purchase_line_item_id: allocation.purchase_line_item_id, product_id: allocation.product_passport_id, product_version_id: allocation.product_version_id, quantity: allocation.allocated_quantity }, notes: "Invoice line allocation linked to Product Passport version" }));
    newMovements.forEach((movement) => logEvent({ entity_type: "inventory_movement", entity_id: movement.id, event_type: "stock_inward_created", actor_user_id: activeUser.id, source: "invoice_reader_mapping", raw_payload: movement as unknown as Record<string, unknown>, normalized_payload: { product_id: movement.product_id, quantity: movement.quantity }, notes: "Stock inward created from mapped invoice line" }));
    if (mediaId) logEvent({ entity_type: "media", entity_id: mediaId, event_type: "supplier_document_uploaded", actor_user_id: activeUser.id, source: "invoice_reader_mapping", raw_payload: { media_id: mediaId, purchase_id: purchase.id }, normalized_payload: { document_type: "purchase_invoice", purchase_id: purchase.id }, notes: "Supplier invoice document uploaded" });
    emitOperationalEvent({
      eventType: mediaId ? "invoice_uploaded" : "invoice_confirmed",
      title: `Supplier invoice ${purchase.invoice_number || purchase.id} saved`,
      linkedRecords: { linked_invoice_id: purchase.id, linked_supplier_id: supplierId },
      source: "invoice_reader_mapping",
      afterState: { status: purchase.status, line_count: purchaseLinesFromInvoice.length },
    });
    newProducts.forEach((product) => {
      emitOperationalEvent({
        eventType: "product_created_from_invoice",
        title: `Product Passport ${product.title} created from invoice`,
        linkedRecords: { linked_product_passport_id: product.id, linked_invoice_id: purchase.id, linked_supplier_id: supplierId },
        source: "invoice_reader_mapping",
      });
      emitOperationalEvent({
        eventType: "product_created",
        title: `Product Passport ${product.title} created from invoice`,
        linkedRecords: { linked_product_passport_id: product.id, linked_invoice_id: purchase.id, linked_supplier_id: supplierId },
        source: "invoice_reader_mapping",
      });
      if (product.supplier_item_code) {
        trackFieldProvenance({
          entityType: "product",
          entityId: product.id,
          fieldName: "supplier_item_code",
          valueSnapshot: product.supplier_item_code,
          sourceType: "supplier_invoice",
          sourceRecordId: purchase.id,
          createdByUserId: activeUser.id,
        });
        emitOperationalEvent({
          eventType: "supplier_item_code_mapped",
          title: `Supplier item code mapped for ${product.title}`,
          linkedRecords: { linked_product_passport_id: product.id, linked_invoice_id: purchase.id },
          source: "invoice_reader_mapping",
        });
      }
      if (product.business_product_code) {
        trackFieldProvenance({
          entityType: "product",
          entityId: product.id,
          fieldName: "business_product_code",
          valueSnapshot: product.business_product_code,
          sourceType: "supplier_invoice",
          sourceRecordId: purchase.id,
          createdByUserId: activeUser.id,
        });
      }
    });
    newAllocations.forEach((allocation) => {
      emitOperationalEvent({
        eventType: "invoice_line_linked",
        title: "Invoice line linked to Product Passport",
        linkedRecords: {
          linked_product_passport_id: allocation.product_passport_id,
          linked_product_version_id: allocation.product_version_id,
          linked_invoice_id: purchase.id,
          linked_invoice_line_id: allocation.purchase_line_item_id,
        },
        source: "invoice_reader_mapping",
      });
    });
    cleanLines
      .filter((line) => line.line_type && ["charge", "tax", "discount", "roundoff", "total"].includes(line.line_type))
      .forEach((line) => {
        emitOperationalEvent({
          eventType: "invoice_charge_recorded",
          title: `${line.line_type} recorded: ${line.description}`,
          linkedRecords: { linked_invoice_id: purchase.id, linked_supplier_id: supplierId },
          source: "invoice_reader_mapping",
          afterState: { line_type: line.line_type, amount: line.total ?? line.rate ?? null, charge_type: line.charge_type ?? null },
        });
      });
    return { purchaseId: purchase.id, lineCount: purchaseLinesFromInvoice.length, allocationCount: newAllocations.length, createdProductIds: newProducts.map((product) => product.id), mediaId };
  };

  const getSupplierDocumentsForVersion = (productVersionId?: string | null) => {
    const version = productVersionId ? productVersions.find((item) => item.id === productVersionId) || null : null;
    const productId = version?.product_passport_id || null;
    const visibleInvoicePurchase = (purchase?: T.PurchaseEntry | null) => {
      if (!purchase) return false;
      if ((purchase.raw_ocr_payload as Record<string, unknown> | null | undefined)?.document_role === "inventory_intake") return false;
      if ((purchase.invoice_number || "").startsWith("INW-")) return false;
      return true;
    };
    const allocatedLineIds = new Set(purchaseLineAllocations
      .filter((allocation) => {
        if (productVersionId && allocation.product_version_id === productVersionId) return true;
        return Boolean(productId && allocation.product_passport_id === productId);
      })
      .map((allocation) => allocation.purchase_line_item_id));
    const invoiceLines = purchaseLines.filter((line) => {
      if (allocatedLineIds.has(line.id)) return true;
      if (productVersionId && line.product_version_id === productVersionId) return true;
      return Boolean(productId && line.product_id === productId);
    }).filter((line) => visibleInvoicePurchase(purchases.find((purchase) => purchase.id === line.purchase_entry_id)));
    const invoiceLineIds = new Set(invoiceLines.map((line) => line.id));
    const invoiceIds = new Set(invoiceLines.map((line) => line.purchase_entry_id));
    const invoices = purchases
      .filter((purchase) => invoiceIds.has(purchase.id) && visibleInvoicePurchase(purchase))
      .map((purchase) => ({
        purchase,
        lines: invoiceLines.filter((line) => line.purchase_entry_id === purchase.id),
        media: media.filter((item) => item.entity_type === "purchase_entry" && item.entity_id === purchase.id),
      }));
    const returns = purchaseReturns
      .filter((ret) => {
        if (productVersionId && ret.product_version_id === productVersionId) return true;
        if (productId && ret.product_id === productId) return true;
        return Boolean(ret.purchase_line_id && invoiceLineIds.has(ret.purchase_line_id));
      })
      .map((ret) => ({
        returnRow: ret,
        media: media.filter((item) => item.entity_type === "purchase_return" && item.entity_id === ret.id),
      }));
    const documents = supplierDocuments.filter((document) => {
      if (productVersionId && document.product_version_id === productVersionId) return true;
      if (productId && document.product_passport_id === productId) return true;
      if (document.purchase_line_item_id && invoiceLineIds.has(document.purchase_line_item_id)) return true;
      return Boolean(document.purchase_entry_id && invoiceIds.has(document.purchase_entry_id));
    });
    return { version, invoices, returns, documents };
  };

  const addPurchaseInvoiceToVersion = (productVersionId: string, input: ProductVersionInvoiceInput) => {
    const version = productVersions.find((item) => item.id === productVersionId);
    if (!version) return null;
    const product = products.find((item) => item.id === version.product_passport_id);
    if (!product) return null;
    const created_at = new Date().toISOString();
    const supplier = parties.find((party) => party.id === input.supplier_id) || parties.find((party) => party.party_type === "supplier") || parties[0];
    if (!supplier && !input.media?.media_url) return null;
    const supplierId = supplier?.id || input.supplier_id || "supplier-pending";
    const quantity = Number.isFinite(input.quantity) && input.quantity > 0 ? input.quantity : version.quantity;
    const rate = Number.isFinite(input.rate || 0) && Number(input.rate || 0) >= 0 ? Number(input.rate || 0) : 0;
    const gstRate = Number.isFinite(input.gst_rate || 0) ? Number(input.gst_rate || 0) : 0;
    const subtotal = Math.round(quantity * rate * 100) / 100;
    const tax_total = Math.round((subtotal * gstRate / 100) * 100) / 100;
    const total = Math.round((subtotal + tax_total) * 100) / 100;
    const purchaseId = id("pur");
    const lineId = id("pl");
    const mediaId = createWorkflowMedia(input.media, "invoice", "purchase_entry", purchaseId, product.id);
    const purchase: T.PurchaseEntry = {
      id: purchaseId,
      company_entity_id: product.current_entity_id || defaultEntity.id,
      supplier_id: supplierId,
      invoice_number: input.invoice_number?.trim() || `PENDING-${Date.now()}`,
      invoice_date: input.invoice_date || businessDateOf(created_at),
      gstin_supplier: supplier?.gstin || null,
      gstin_buyer: defaultEntity.gstin,
      hsn_summary: { [input.hsn_code || "needs_review"]: gstRate },
      subtotal,
      tax_total,
      total,
      status: "pending_review",
      source_media_id: mediaId,
      raw_ocr_payload: { source: "product_passport_supplier_documents", review_required: true, notes: input.notes || null },
      created_by: activeUser.id,
      created_at,
    };
    const line: T.PurchaseLineItem = {
      id: lineId,
      purchase_entry_id: purchaseId,
      product_id: product.id,
      product_version_id: productVersionId,
      raw_description: product.title,
      normalized_description: version.name || product.title,
      supplier_code: product.supplier_code || null,
      supplier_item_code: product.supplier_item_code || null,
      supplier_item_description: product.supplier_item_description || product.title,
      internal_code: getProductDisplayCode(product),
      mapped_product_passport_id: product.id,
      mapped_business_product_code: product.business_product_code || null,
      quantity,
      unit: input.unit || version.unit,
      rate,
      hsn_code: input.hsn_code || null,
      gst_rate: gstRate,
      line_total: total,
      is_new_product: false,
      linked_previous_product_id: product.id,
      location_id: version.location || product.current_location_id || defaultStockLocation.id,
    };
    const accountingRow: T.AccountingTransaction = {
      id: id("acct"),
      company_entity_id: purchase.company_entity_id,
      transaction_type: "purchase",
      related_entity_type: "purchase_entry",
      related_entity_id: purchase.id,
      transaction_date: purchase.invoice_date || businessDateOf(created_at),
      debit_account: "Stock",
      credit_account: supplier?.name || "Supplier",
      amount: total,
      gst_fields: { gstin_supplier: purchase.gstin_supplier, gstin_buyer: purchase.gstin_buyer, hsn_code: input.hsn_code || "needs_review", taxable_value: subtotal, tax_total, total },
      export_status: "not_exported",
      created_at,
    };
    setPurchases((current) => [purchase, ...current]);
    setPurchaseLines((current) => [line, ...current]);
    setAccounting((current) => [accountingRow, ...current]);
    setProducts((current) => current.map((item) => item.id === product.id ? { ...item, supplier_id: supplierId, updated_at: created_at } : item));
    logEvent({ entity_type: "purchase_entry", entity_id: purchase.id, event_type: "purchase_entry_created", actor_user_id: activeUser.id, source: "product_passport_supplier_documents", raw_payload: { purchase, line, accounting: accountingRow, media_id: mediaId }, normalized_payload: { product_id: product.id, product_version_id: productVersionId, status: purchase.status }, notes: "Purchase invoice added inside Product Passport" });
    logEvent({ entity_type: "product_version", entity_id: productVersionId, event_type: "purchase_invoice_linked_to_product_version", actor_user_id: activeUser.id, source: "product_passport_supplier_documents", raw_payload: { purchase_id: purchase.id, purchase_line_id: line.id }, normalized_payload: { product_id: product.id, product_version_id: productVersionId }, notes: "Supplier invoice linked to product version" });
    if (mediaId) logEvent({ entity_type: "media", entity_id: mediaId, event_type: "supplier_document_uploaded", actor_user_id: activeUser.id, source: "product_passport_supplier_documents", raw_payload: { media_id: mediaId, purchase_id: purchase.id }, normalized_payload: { product_id: product.id, product_version_id: productVersionId, document_type: "purchase_invoice" }, notes: "Supplier invoice media uploaded" });
    return { purchaseId: purchase.id, purchaseLineId: line.id, accountingId: accountingRow.id, mediaId };
  };

  const linkExistingInvoiceToVersion = (productVersionId: string, input: LinkExistingInvoiceInput) => {
    const version = productVersions.find((item) => item.id === productVersionId);
    if (!version) return null;
    const product = products.find((item) => item.id === version.product_passport_id);
    const purchase = purchases.find((item) => item.id === input.purchase_entry_id);
    if (!product || !purchase) return null;
    const line = input.purchase_line_item_id
      ? purchaseLines.find((item) => item.id === input.purchase_line_item_id)
      : purchaseLines.find((item) => item.purchase_entry_id === purchase.id && (!item.product_id || item.product_id === product.id)) || purchaseLines.find((item) => item.purchase_entry_id === purchase.id);
    if (!line) return null;
    const created_at = new Date().toISOString();
    setPurchaseLines((current) => current.map((item) => item.id === line.id ? {
      ...item,
      product_id: product.id,
      product_version_id: productVersionId,
      internal_code: item.internal_code || getProductDisplayCode(product),
      mapped_product_passport_id: product.id,
      mapped_business_product_code: product.business_product_code || null,
      supplier_item_code: item.supplier_item_code || product.supplier_item_code || null,
      supplier_item_description: item.supplier_item_description || product.supplier_item_description || version.name,
      linked_previous_product_id: product.id,
      normalized_description: item.normalized_description || version.name,
    } : item));
    setProducts((current) => current.map((item) => item.id === product.id ? { ...item, supplier_id: purchase.supplier_id, updated_at: created_at } : item));
    logEvent({ entity_type: "product_version", entity_id: productVersionId, event_type: "purchase_invoice_linked_to_product_version", actor_user_id: activeUser.id, source: "product_passport_supplier_documents", raw_payload: { purchase_id: purchase.id, purchase_line_id: line.id }, normalized_payload: { product_id: product.id, product_version_id: productVersionId }, notes: "Existing invoice linked to Product Passport version" });
    return { purchaseId: purchase.id, purchaseLineId: line.id };
  };

  const addPurchaseReturnToVersion = (productVersionId: string, input: ProductVersionReturnInput) => {
    const version = productVersions.find((item) => item.id === productVersionId);
    if (!version) return null;
    const product = products.find((item) => item.id === version.product_passport_id);
    if (!product) return null;
    const available = version.available_quantity ?? version.quantity;
    const quantity = Number.isFinite(input.quantity) ? Number(input.quantity) : 0;
    if (quantity <= 0 || quantity > available) return null;
    const docs = getSupplierDocumentsForVersion(productVersionId);
    const invoice = docs.invoices[0]?.purchase || null;
    const line = docs.invoices[0]?.lines[0] || purchaseLines.find((item) => item.product_id === product.id);
    const supplierId = invoice?.supplier_id || product.supplier_id || parties.find((party) => party.party_type === "supplier")?.id || parties[0]?.id || "supplier-pending";
    const created_at = new Date().toISOString();
    const rate = line?.rate || 0;
    const gstRate = Number(line?.gst_rate || 0);
    const subtotal = Math.round(quantity * rate * 100) / 100;
    const tax_total = Math.round((subtotal * gstRate / 100) * 100) / 100;
    const total = Math.round((subtotal + tax_total) * 100) / 100;
    const returnId = id("pret");
    const mediaId = createWorkflowMedia(input.media, "other", "purchase_return", returnId, product.id);
    const returnRow: T.PurchaseReturn = {
      id: returnId,
      purchase_entry_id: invoice?.id || `unlinked-${product.id}`,
      supplier_id: supplierId,
      reason: input.reason,
      status: "pending_review",
      total_amount: total,
      product_id: product.id,
      product_version_id: productVersionId,
      purchase_line_id: line?.id || null,
      supplier_code: line?.supplier_code || null,
      internal_code: product.id,
      quantity,
      unit: input.unit || version.unit,
      rate,
      hsn_code: line?.hsn_code || null,
      gst_rate: line?.gst_rate || null,
      source_media_id: mediaId,
      created_at,
    };
    const accountingRow: T.AccountingTransaction = {
      id: id("acct"),
      company_entity_id: product.current_entity_id || defaultEntity.id,
      transaction_type: "return",
      related_entity_type: "purchase_return",
      related_entity_id: returnRow.id,
      transaction_date: businessDateOf(created_at),
      debit_account: parties.find((party) => party.id === supplierId)?.name || "Supplier",
      credit_account: "Purchase Return / Stock",
      amount: total,
      gst_fields: { original_purchase_entry_id: invoice?.id || null, product_id: product.id, product_version_id: productVersionId, taxable_value: subtotal, tax_total, total, hsn_code: line?.hsn_code || null, gst_rate: line?.gst_rate || null },
      export_status: "not_exported",
      created_at,
    };
    returnRow.accounting_id = accountingRow.id;
    const movement: T.InventoryMovement = {
      id: id("mov"),
      product_id: product.id,
      from_entity_id: product.current_entity_id || defaultEntity.id,
      to_entity_id: null,
      from_location_id: version.location || product.current_location_id || defaultStockLocation.id,
      to_location_id: null,
      movement_type: "return",
      quantity,
      reason: `Return to supplier: ${input.reason}`,
      authorized_by: activeUser.id,
      related_document_id: returnRow.id,
      created_at,
    };
    setInventoryUnits(
      applyPurchaseReturn(inventoryUnits as InventoryUnitLike[], {
        productId: product.id,
        quantity,
      }) as T.InventoryUnit[],
    );
    setProductVersions((current) => current.map((item) => item.id === productVersionId ? { ...item, available_quantity: Math.max(0, available - quantity), notes: [item.notes, `Returned ${quantity} ${input.unit || item.unit} to supplier: ${input.reason}`].filter(Boolean).join("\n") } : item));
    setProducts((current) => current.map((item) => item.id === product.id ? { ...item, status: available - quantity <= 0 ? "returned" : item.status, updated_at: created_at } : item));
    setPurchaseReturns((current) => [returnRow, ...current]);
    setAccounting((current) => [accountingRow, ...current]);
    setMovements((current) => [movement, ...current]);
    logEvent({ entity_type: "purchase_return", entity_id: returnRow.id, event_type: "purchase_return_created", actor_user_id: activeUser.id, source: "product_passport_supplier_documents", raw_payload: { return: returnRow, accounting: accountingRow, movement, media_id: mediaId, notes: input.notes || null }, normalized_payload: { product_id: product.id, product_version_id: productVersionId, quantity, remaining_quantity: Math.max(0, available - quantity) }, notes: "Purchase return created from Product Passport" });
    logEvent({ entity_type: "product_version", entity_id: productVersionId, event_type: "purchase_return_linked_to_product_version", actor_user_id: activeUser.id, source: "product_passport_supplier_documents", raw_payload: { return_id: returnRow.id, purchase_entry_id: returnRow.purchase_entry_id }, normalized_payload: { product_id: product.id, product_version_id: productVersionId }, notes: "Purchase return linked to product version" });
    logEvent({ entity_type: "inventory_movement", entity_id: movement.id, event_type: "stock_returned_to_supplier", actor_user_id: activeUser.id, source: "product_passport_supplier_documents", raw_payload: movement as unknown as Record<string, unknown>, normalized_payload: { product_id: product.id, product_version_id: productVersionId, quantity }, notes: "Stock quantity returned to supplier" });
    if (mediaId) logEvent({ entity_type: "media", entity_id: mediaId, event_type: "supplier_document_uploaded", actor_user_id: activeUser.id, source: "product_passport_supplier_documents", raw_payload: { media_id: mediaId, return_id: returnRow.id }, normalized_payload: { product_id: product.id, product_version_id: productVersionId, document_type: "purchase_return" }, notes: "Purchase return media uploaded" });
    return { returnId: returnRow.id, movementId: movement.id, accountingId: accountingRow.id, mediaId, remainingQuantity: Math.max(0, available - quantity) };
  };

  const createJobIssueSlip = (jobId: string) => {
    const job = jobs.find((j) => j.id === jobId) || jobs[0];
    if (!job) return null;
    const created_at = new Date().toISOString();
    const slip: T.JobIssueSlip = {
      id: id("jis"),
      job_id: job.id,
      slip_number: `JIS-${Date.now()}`,
      issued_to_party_id: job.assigned_party_id,
      product_id: job.product_id,
      component_id: job.component_id,
      quantity: 1,
      instructions: job.instructions_text || "Work as instructed. Return with slip and product photo.",
      expected_return_date: job.due_date,
      issued_by: activeUser.id,
      issue_date: businessDateOf(created_at),
      printable_url: `/print/job-issue/${job.id}`,
      created_at,
    };
    setJobIssueSlips((x) => [slip, ...x]);
    queuePrint({ document_type: "job_issue_slip", document_id: slip.id, printable_url: `/print/job-issue/${slip.id}`, copies: 1, notes: "Job issue slip ready to print" });
    logEvent({ entity_type: "job_issue_slip", entity_id: slip.id, event_type: "job_issue_created", actor_user_id: activeUser.id, source: "production", raw_payload: slip as unknown as Record<string, unknown>, normalized_payload: { job_id: job.id, product_id: job.product_id, printable_url: slip.printable_url }, notes: "Job issue slip created" });
    return slip;
  };

  const createJobIssueEntry = async (input: JobIssueEntryInput) => {
    const created_at = new Date().toISOString();
    const resolvedLines = input.lines
      .map((line) => ({ line, product: findProductForCode(line.item_code) }))
      .filter((item): item is { line: JobIssueLineInput; product: T.Product } => Boolean(item.product));
    if (!resolvedLines.length) return null;
    const firstProduct = resolvedLines[0].product;
    const sourceVersion = input.source_version_id
      ? productVersions.find((version) => version.id === input.source_version_id) || getCurrentProductVersion(firstProduct.id)
      : getCurrentProductVersion(firstProduct.id);
    const expectedNextStage = input.expected_next_stage || nextStageForJob(input.stage);
    const job: T.ProductionJob = {
      id: id("job"),
      product_id: firstProduct.id,
      component_id: null,
      stage: input.stage,
      assigned_party_id: input.party_id,
      instructions_text: input.instructions,
      due_date: input.expected_return_date || null,
      status: "sent",
      quoted_rate: null,
      agreed_rate: null,
      quality_status: null,
      created_by: activeUser.id,
      created_at,
    };
    const movementsForLines: T.InventoryMovement[] = resolvedLines.map(({ line, product }) => ({
      id: id("mov"),
      product_id: product.id,
      from_entity_id: product.current_entity_id,
      to_entity_id: defaultEntity.id,
      from_location_id: input.from_location_id || product.current_location_id || defaultStockLocation.id,
      to_location_id: locations.find((location) => location.location_type === "transit")?.id || defaultStockLocation.id,
      movement_type: "job_issue",
      quantity: Number.isFinite(line.quantity) && line.quantity > 0 ? line.quantity : 1,
      reason: `Issued to ${parties.find((party) => party.id === input.party_id)?.name || "worker"} for ${input.stage}`,
      authorized_by: activeUser.id,
      related_document_id: job.id,
      created_at,
    }));
    const slipLines: T.JobIssueLine[] = resolvedLines.map(({ line, product }, index) => {
      const productVersion = line.source_version_id
        ? productVersions.find((version) => version.id === line.source_version_id) || getCurrentProductVersion(product.id)
        : product.id === firstProduct.id ? sourceVersion : getCurrentProductVersion(product.id);
      return {
        id: id("jil"),
        product_id: product.id,
        item_code: getProductDisplayCode(product),
        description: product.title,
        quantity: Number.isFinite(line.quantity) && line.quantity > 0 ? line.quantity : 1,
        unit: line.unit || "pcs",
        rate: Number.isFinite(line.rate) ? line.rate : inventoryUnits.find((unit) => unit.product_id === product.id)?.cost_price || 0,
        from_location_id: input.from_location_id || product.current_location_id || null,
        movement_id: movementsForLines[index]?.id,
        source_version_id: productVersion?.id || null,
        expected_next_stage: line.expected_next_stage || expectedNextStage,
      };
    });
    const lineItems: T.JobIssueLineItem[] = slipLines.map((line) => {
      const source = productVersions.find((version) => version.id === line.source_version_id) || getCurrentProductVersion(line.product_id);
      return {
        id: id("jili"),
        job_issue_id: job.id,
        product_passport_id: line.product_id,
        source_product_version_id: source?.id || line.source_version_id || "",
        item_name: line.description,
        source_stage: source?.stage || "raw_fabric",
        quantity_issued: line.quantity,
        unit: line.unit,
        expected_next_stage: line.expected_next_stage || expectedNextStage,
        line_notes: resolvedLines.find((item) => item.product.id === line.product_id)?.line.line_notes || null,
        status: "issued",
        created_at,
        updated_at: created_at,
      };
    });
    const slip: T.JobIssueSlip = {
      id: id("jis"),
      job_id: job.id,
      slip_number: `JIS-${Date.now()}`,
      issued_to_party_id: input.party_id,
      product_id: firstProduct.id,
      component_id: null,
      quantity: resolvedLines.reduce((sum, item) => sum + (Number.isFinite(item.line.quantity) ? item.line.quantity : 1), 0),
      instructions: input.instructions,
      expected_return_date: input.expected_return_date || null,
      issued_by: activeUser.id,
      issue_date: businessDateOf(created_at),
      printable_url: `/print/job-issue/${job.id}`,
      created_at,
      design_intent: input.design_intent || input.instructions,
      design_media_ids: [],
      lines: slipLines,
      line_items: lineItems,
      source_version_id: sourceVersion?.id || null,
      expected_next_stage: expectedNextStage,
      work_type: input.work_type || input.stage,
    };
    let workingUnits: InventoryUnitLike[] = inventoryUnits as InventoryUnitLike[];
    for (const { line, product } of resolvedLines) {
      const qty = Number.isFinite(line.quantity) && line.quantity > 0 ? line.quantity : 1;
      const toLoc = movementsForLines.find((movement) => movement.product_id === product.id)?.to_location_id || defaultStockLocation.id;
      workingUnits = applyJobIssue(workingUnits, {
        productId: product.id,
        quantity: qty,
        fromLocationId: input.from_location_id || product.current_location_id || defaultStockLocation.id,
        toLocationId: toLoc,
        companyEntityId: defaultEntity.id,
        createdAt: created_at,
        nextId: () => id("unit"),
      });
    }
    const mediaIds = (input.media || [])
      .map((item) => createWorkflowMedia(item, item.media_type === "voice" ? "job_issue" : "job_issue", "job_issue_slip", slip.id, firstProduct.id))
      .filter((item): item is string => Boolean(item));
    slip.design_media_ids = mediaIds;
    const board = findBoardForParty(input.party_id);
    const message: T.BoardMessage | null = board ? {
      id: id("msg"),
      board_id: board.id,
      sender_user_id: activeUser.id,
      message_type: mediaIds.length ? "document" : "text",
      text: `Job issue posted: ${slip.slip_number} · ${resolvedLines.length} item(s) · ${input.instructions}`,
      media_id: mediaIds[0] || null,
      linked_product_id: firstProduct.id,
      linked_job_id: job.id,
      created_at,
    } : null;
    slip.board_message_id = message?.id || null;
    const printItem = queuePrint({ document_type: "job_issue_slip", document_id: slip.id, printable_url: `/print/job-issue/${slip.id}`, copies: 1, notes: "Job issue slip ready to print" });

    if (usesOperationalBackend()) {
      let firstResult: Record<string, unknown> | null = null;
      for (const { line, product } of resolvedLines) {
        const qty = Number.isFinite(line.quantity) && line.quantity > 0 ? line.quantity : 1;
        const toLoc = movementsForLines.find((movement) => movement.product_id === product.id)?.to_location_id || defaultStockLocation.id;
        const commit = await commitOperationalMutation({
          operation: "job_issue",
          idempotencyKey: (input as { idempotency_key?: string }).idempotency_key
            ? `${(input as { idempotency_key?: string }).idempotency_key}:${product.id}`
            : newIdempotencyKey("job_issue", `${product.id}:${input.party_id}:${qty}:${slip.slip_number}`),
          payload: {
            product_id: product.id,
            from_location_id: input.from_location_id ||
              inventoryUnits.find((unit) => unit.product_id === product.id && Number(unit.quantity || 0) > 0)?.location_id
              || product.current_location_id
              || defaultStockLocation.id,
            to_location_id: toLoc,
            company_entity_id: defaultEntity.id,
            quantity: qty,
            party_id: input.party_id,
            stage: input.stage,
            instructions: input.instructions,
            expected_return_date: input.expected_return_date || null,
            slip_number: slip.slip_number,
            reason: `Issued to ${parties.find((party) => party.id === input.party_id)?.name || "worker"} for ${input.stage}`,
          },
          claimedBusinessId: claimedOperationalBusinessId(),
        });
        if (!firstResult) firstResult = commit.result || null;
      }
      await refreshOperationalFromServer();
      if (message) setBoardMessages((current) => [message, ...current]);
      logEvent({ entity_type: "job_issue_slip", entity_id: String(firstResult?.slipId || slip.id), event_type: "job_issue_created", actor_user_id: activeUser.id, source: "production_job_issue", raw_payload: { backend: true, result: firstResult }, normalized_payload: { job_id: firstResult?.jobId, line_count: resolvedLines.length, backend_committed: true }, notes: "Job issue committed to operational backend" });
      return { slipId: String(firstResult?.slipId || slip.id), jobId: String(firstResult?.jobId || job.id), slipNumber: slip.slip_number, printQueueId: printItem.id, notificationBoardId: board?.id || null };
    }

    setJobs((current) => [job, ...current]);
    setJobIssueSlips((current) => [slip, ...current]);
    setJobIssueLineItems((current) => [...lineItems, ...current]);
    setMovements((current) => [...movementsForLines, ...current]);
    setProductVersions((current) => current.map((version) => {
      const line = slip.lines?.find((item) => item.source_version_id === version.id);
      if (!line) return version;
      const issued = (version.issued_quantity || 0) + line.quantity;
      return { ...version, issued_quantity: issued, available_quantity: Math.max(0, (version.available_quantity ?? version.quantity) - line.quantity), notes: version.notes || "Issued to work." };
    }));
    setProducts((current) => current.map((product) => {
      const issued = resolvedLines.find((item) => item.product.id === product.id);
      if (!issued) return product;
      return {
        ...product,
        status: "in_production",
        current_entity_id: defaultEntity.id,
        current_location_id: movementsForLines.find((movement) => movement.product_id === product.id)?.to_location_id || product.current_location_id,
        updated_at: created_at,
      };
    }));
    setInventoryUnits(workingUnits as T.InventoryUnit[]);
    if (message) setBoardMessages((current) => [message, ...current]);
    logEvent({ entity_type: "job_issue_slip", entity_id: slip.id, event_type: "job_issue_created", actor_user_id: activeUser.id, source: "production_job_issue", raw_payload: { job, slip, movements: movementsForLines, media_ids: mediaIds, notification: message }, normalized_payload: { job_id: job.id, line_count: resolvedLines.length, source_version_id: slip.source_version_id, expected_next_stage: slip.expected_next_stage, notification_created: Boolean(message) }, notes: "Job issue created from stored item/version with inventory movement" });
    lineItems.forEach((lineItem) => logEvent({ entity_type: "job_issue_line_item", entity_id: lineItem.id, event_type: "job_issue_line_created", actor_user_id: activeUser.id, source: "production_job_issue", raw_payload: lineItem as unknown as Record<string, unknown>, normalized_payload: { job_issue_id: job.id, product_id: lineItem.product_passport_id, source_product_version_id: lineItem.source_product_version_id, quantity: lineItem.quantity_issued, unit: lineItem.unit }, notes: "Job issue line created for exact product version" }));
    movementsForLines.forEach((movement) => logEvent({ entity_type: "inventory_movement", entity_id: movement.id, event_type: "stock_issued_to_work", actor_user_id: activeUser.id, source: "production_job_issue", raw_payload: movement as unknown as Record<string, unknown>, normalized_payload: { product_id: movement.product_id, quantity: movement.quantity, movement_type: movement.movement_type }, notes: "Stock issued to work from multi-line slip" }));
    if (sourceVersion) logEvent({ entity_type: "product_version", entity_id: sourceVersion.id, event_type: "fabric_quantity_issued", actor_user_id: activeUser.id, source: "production_job_issue", raw_payload: { source_version: sourceVersion, slip }, normalized_payload: { product_id: firstProduct.id, quantity: slip.quantity, available_quantity: Math.max(0, (sourceVersion.available_quantity ?? sourceVersion.quantity) - slip.quantity) }, notes: "Stored item quantity issued to work" });
    emitOperationalEvent({
      eventType: "job_issue_created",
      title: `Job issue ${slip.slip_number} created`,
      linkedRecords: {
        linked_product_passport_id: firstProduct.id,
        linked_product_version_id: sourceVersion?.id || null,
        linked_job_issue_id: slip.id,
        linked_person_profile_id: personIdForActor(activeUser.id),
      },
      assignedRole: "production",
      source: "production_job_issue",
    });
    emitOperationalEvent({
      eventType: "sent_to_production",
      title: `${firstProduct.title} sent to production`,
      linkedRecords: { linked_product_passport_id: firstProduct.id, linked_job_issue_id: slip.id },
      source: "production_job_issue",
    });
    return { slipId: slip.id, jobId: job.id, slipNumber: slip.slip_number, printQueueId: printItem.id, notificationBoardId: board?.id || null };
  };

  const receiveJob = async (jobId: string, input?: Partial<T.JobReceiveRecord>) => {
    const job = jobs.find((j) => j.id === jobId) || jobs[0];
    if (!job) return null;
    const slip = jobIssueSlips.find((item) => item.job_id === job.id) || jobIssueSlips.find((item) => item.product_id === job.product_id);
    if (slip) {
      const created = await createJobReceiveEntry({
        issue_slip_id: slip.id,
        quantity_received: input?.quantity_received ?? slip.quantity ?? 1,
        quantity_rejected: input?.quantity_rejected ?? 0,
        received_location_id: defaultStockLocation.id,
        output_title: products.find((p) => p.id === job.product_id)?.title || "Received work",
        output_category: products.find((p) => p.id === job.product_id)?.category || "saree",
        karigar_quoted_rate: input?.karigar_quoted_rate ?? job.quoted_rate ?? 0,
        owner_agreed_rate: input?.owner_agreed_rate ?? job.agreed_rate ?? input?.karigar_quoted_rate ?? job.quoted_rate ?? 0,
        quality_status: input?.quality_status || "needs_review",
        rate_cut_reason: input?.rate_cut_reason || null,
        notes: input?.notes || "Received via canonical job receive path",
        line_receives: [{
          product_passport_id: job.product_id,
          source_product_version_id: slip.source_version_id || getCurrentProductVersion(job.product_id)?.id || null,
          quantity_received: input?.quantity_received ?? slip.quantity ?? 1,
          quantity_rejected: input?.quantity_rejected ?? 0,
          unit: "pcs",
          qc_status: input?.quality_status || "needs_review",
          quoted_rate: input?.karigar_quoted_rate ?? job.quoted_rate ?? 0,
          agreed_rate: input?.owner_agreed_rate ?? job.agreed_rate ?? 0,
          returned_stage: "ready_for_sale",
          notes: input?.notes || null,
        }],
      });
      if (created) {
        return {
          id: created.receiveId,
          job_id: job.id,
          issue_slip_id: slip.id,
          received_by: activeUser.id,
          received_date: businessToday(),
          quantity_received: input?.quantity_received ?? slip.quantity ?? 1,
          quantity_rejected: input?.quantity_rejected ?? 0,
          quality_status: input?.quality_status || "needs_review",
          karigar_quoted_rate: input?.karigar_quoted_rate ?? job.quoted_rate ?? 0,
          owner_agreed_rate: input?.owner_agreed_rate ?? job.agreed_rate ?? 0,
          rate_difference: 0,
          created_at: new Date().toISOString(),
        } as T.JobReceiveRecord;
      }
    }
    throw new Error("Job receive requires an issue slip. Use the Job Receive form against the originating Job Issue.");
  };

  const createJobReceiveEntry = async (input: JobReceiveEntryInput) => {
    const created_at = new Date().toISOString();
    const slip = jobIssueSlips.find((item) => item.id === input.issue_slip_id || item.slip_number === input.issue_slip_id);
    if (!slip) return null;
    const job = jobs.find((item) => item.id === slip.job_id);
    if (!job) return null;
    const resolveOperationalLocationId = (candidate?: string | null) => {
      if (candidate && locations.some((location) => location.id === candidate)) return candidate;
      return defaultStockLocation?.id || locations[0]?.id || "";
    };
    const receivedLocationId = resolveOperationalLocationId(input.received_location_id);
    if (!receivedLocationId) throw new Error("Job receive requires a valid destination location.");
    const parentProduct = products.find((item) => item.id === slip.product_id);
    const sourceVersion = slip.source_version_id ? productVersions.find((version) => version.id === slip.source_version_id) || null : getCurrentProductVersion(slip.product_id);
    const outputStage = slip.expected_next_stage || nextStageForJob(job.stage);
    const outputProductId = createProductId(products, defaultEntity.id, input.output_category, input.output_category);
    const outputCodes = productCodesFromId(outputProductId);
    const outputProduct: T.Product = {
      id: outputProductId,
      title: input.output_title || `${input.output_category} new`,
      product_type: input.output_category,
      category: input.output_category,
      status: "wip_received",
      origin_entity_id: defaultEntity.id,
      current_entity_id: defaultEntity.id,
      current_location_id: receivedLocationId,
      parent_product_id: parentProduct?.id || null,
      advayam_design_id: parentProduct?.advayam_design_id || null,
      palki_sku: outputCodes.palkiSku,
      barcode: outputCodes.barcode,
      supplier_id: job.assigned_party_id,
      created_at,
      updated_at: created_at,
      color_note: parentProduct?.color_note || "WIP receive",
      price_band: `Cost Rs ${input.owner_agreed_rate}`,
    };
    const passportProductId = parentProduct?.id || outputProduct.id;
    const slipMediaId = createWorkflowMedia(input.returned_slip_media, "job_receive", "job_receive_record", "pending", parentProduct?.id);
    const productMediaId = createWorkflowMedia(input.returned_product_media, "job_receive", "job_receive_record", "pending", passportProductId);
    const accountingRow: T.AccountingTransaction = {
      id: id("acct"),
      company_entity_id: defaultEntity.id,
      transaction_type: "cost_entry",
      related_entity_type: "job_receive_record",
      related_entity_id: "pending",
      transaction_date: businessDateOf(created_at),
      debit_account: "WIP / Jobwork Cost",
      credit_account: parties.find((party) => party.id === job.assigned_party_id)?.name || "External Party",
      amount: input.owner_agreed_rate,
      gst_fields: { issue_slip_id: slip.id, quoted_rate: input.karigar_quoted_rate, agreed_rate: input.owner_agreed_rate, rate_difference: input.karigar_quoted_rate - input.owner_agreed_rate, consumed_lines: slip.lines || [] },
      export_status: "not_exported",
      created_at,
    };
    const record: T.JobReceiveRecord = {
      id: id("jrr"),
      job_id: job.id,
      issue_slip_id: slip.id,
      received_by: activeUser.id,
      received_date: businessDateOf(created_at),
      quantity_received: Number.isFinite(input.quantity_received) && input.quantity_received > 0 ? input.quantity_received : 1,
      quantity_rejected: Number.isFinite(input.quantity_rejected) ? input.quantity_rejected : 0,
      returned_slip_media_id: slipMediaId,
      returned_product_media_id: productMediaId,
      quality_status: input.quality_status || "needs_review",
      karigar_quoted_rate: input.karigar_quoted_rate,
      owner_agreed_rate: input.owner_agreed_rate,
      rate_difference: input.karigar_quoted_rate - input.owner_agreed_rate,
      rate_cut_reason: input.rate_cut_reason || (input.karigar_quoted_rate > input.owner_agreed_rate ? "Owner finalized lower work rate" : null),
      approved_by: activeUser.id,
      notes: input.notes || "Job receive posted against issue slip. Input material consumption mapped to WIP output.",
      output_product_id: outputProduct.id,
      source_version_id: sourceVersion?.id || null,
      output_version_id: "pending",
      output_stage: outputStage,
      output_internal_code: outputCodes.internalCode,
      output_barcode: outputCodes.barcode,
      output_title: outputProduct.title,
      output_category: outputProduct.category,
      received_location_id: receivedLocationId,
      accounting_id: accountingRow.id,
      created_at,
    };
    const versionCount = getProductVersions(passportProductId).length;
    const returnedVersion: T.ProductVersion = {
      id: id("ver"),
      product_passport_id: passportProductId,
      version_number: versionCount + 1,
      stage: outputStage,
      name: input.output_title || parentProduct?.title || outputProduct.title,
      photo_url: input.returned_product_media?.media_url || null,
      location: receivedLocationId,
      quantity: record.quantity_received,
      unit: slip.lines?.[0]?.unit || "pcs",
      original_quantity: sourceVersion?.original_quantity ?? sourceVersion?.quantity ?? record.quantity_received,
      available_quantity: record.quantity_received,
      issued_quantity: 0,
      consumed_quantity: sourceVersion ? Math.max(0, (sourceVersion.consumed_quantity || 0) + record.quantity_received) : 0,
      created_at,
      created_by: activeUser.id,
      source_version_id: sourceVersion?.id || null,
      linked_job_issue_id: slip.id,
      linked_job_receive_id: record.id,
      notes: input.notes || `Returned from ${job.stage} as ${outputStage.replaceAll("_", " ")}.`,
    };
    record.output_version_id = returnedVersion.id;
    record.output_product_id = passportProductId;
    const issueLineItemsForSlip: T.JobIssueLineItem[] = slip.line_items?.length
      ? slip.line_items
      : jobIssueLineItems.filter((line) => line.job_issue_id === job.id).length
        ? jobIssueLineItems.filter((line) => line.job_issue_id === job.id)
        : (slip.lines || []).map((line) => ({
          id: id("jili"),
          job_issue_id: job.id,
          product_passport_id: line.product_id,
          source_product_version_id: line.source_version_id || getCurrentProductVersion(line.product_id)?.id || "",
          item_name: line.description,
          source_stage: productVersions.find((version) => version.id === line.source_version_id)?.stage || "raw_fabric",
          quantity_issued: line.quantity,
          unit: line.unit,
          expected_next_stage: line.expected_next_stage || outputStage,
          line_notes: null,
          status: "issued" as const,
          created_at: slip.created_at,
          updated_at: slip.created_at,
        }));
    // Hydrated slips may lack nested lines — fall back to slip header product/qty.
    const resolvedIssueLines: T.JobIssueLineItem[] = issueLineItemsForSlip.length
      ? issueLineItemsForSlip
      : [{
        id: id("jili"),
        job_issue_id: job.id,
        product_passport_id: slip.product_id,
        source_product_version_id: slip.source_version_id || getCurrentProductVersion(slip.product_id)?.id || "",
        item_name: parentProduct?.title || slip.product_id,
        source_stage: "raw_fabric",
        quantity_issued: Number(slip.quantity || input.quantity_received || 1),
        unit: "pcs",
        expected_next_stage: outputStage,
        line_notes: null,
        status: "issued" as const,
        created_at: slip.created_at || created_at,
        updated_at: slip.created_at || created_at,
      }];
    const lineInputs = input.line_receives?.length
      ? input.line_receives
      : resolvedIssueLines.map((line, index) => ({
        job_issue_line_item_id: line.id,
        product_passport_id: line.product_passport_id,
        source_product_version_id: line.source_product_version_id,
        quantity_received: resolvedIssueLines.length === 1 && Number.isFinite(input.quantity_received) && input.quantity_received > 0
          ? input.quantity_received
          : (index === 0 && Number.isFinite(input.quantity_received) && input.quantity_received > 0
            ? input.quantity_received
            : line.quantity_issued),
        quantity_rejected: resolvedIssueLines.length === 1 && Number.isFinite(input.quantity_rejected)
          ? Math.max(0, input.quantity_rejected)
          : 0,
        unit: line.unit,
        qc_status: input.quality_status || "needs_review",
        quoted_rate: input.karigar_quoted_rate,
        agreed_rate: input.owner_agreed_rate,
        returned_stage: line.expected_next_stage || outputStage,
        notes: line.line_notes || input.notes || null,
      }));
    // Outstanding qty against prior receives for this issue must stay non-negative.
    for (const lineInput of lineInputs) {
      const issueLine = resolvedIssueLines.find((item) => item.id === lineInput.job_issue_line_item_id)
        || resolvedIssueLines.find((item) => item.product_passport_id === lineInput.product_passport_id);
      const issuedQty = Number(issueLine?.quantity_issued ?? slip.quantity ?? 0);
      const priorReceived = jobReceiveLines
        .filter((row) => {
          if (lineInput.job_issue_line_item_id && row.job_issue_line_item_id === lineInput.job_issue_line_item_id) return true;
          const header = jobReceives.find((h) => h.id === row.job_receive_id);
          return header?.job_issue_id === job.id && row.product_passport_id === lineInput.product_passport_id;
        })
        .reduce((sum, row) => sum + Math.max(0, Number(row.quantity_received) || 0) + Math.max(0, Number(row.quantity_rejected) || 0), 0);
      const requesting = Math.max(0, Number(lineInput.quantity_received) || 0) + Math.max(0, Number(lineInput.quantity_rejected) || 0);
      const outstanding = Math.max(0, issuedQty - priorReceived);
      if (requesting > outstanding) {
        throw new Error(`Cannot receive ${requesting}: only ${outstanding} outstanding against job issue ${slip.slip_number}.`);
      }
    }
    const additionalLineVersions: T.ProductVersion[] = lineInputs.slice(1).map((line) => {
      const source = productVersions.find((version) => version.id === line.source_product_version_id) || getCurrentProductVersion(line.product_passport_id);
      const productForLine = products.find((item) => item.id === line.product_passport_id);
      return {
        id: id("ver"),
        product_passport_id: line.product_passport_id,
        version_number: getProductVersions(line.product_passport_id).length + 1,
        stage: line.returned_stage,
        name: productForLine?.title || "Returned work",
        photo_url: input.returned_product_media?.media_url || null,
        location: receivedLocationId,
        quantity: line.quantity_received,
        unit: line.unit,
        original_quantity: source?.original_quantity ?? source?.quantity ?? line.quantity_received,
        available_quantity: line.quantity_received,
        issued_quantity: 0,
        consumed_quantity: source ? Math.max(0, (source.consumed_quantity || 0) + line.quantity_received) : 0,
        created_at,
        created_by: activeUser.id,
        source_version_id: source?.id || line.source_product_version_id || null,
        linked_job_issue_id: slip.id,
        linked_job_receive_id: record.id,
        notes: line.notes || `Returned from ${job.stage} as ${line.returned_stage.replaceAll("_", " ")}.`,
      };
    });
    const allReturnedVersions = [returnedVersion, ...additionalLineVersions];
    const receiveHeader: T.JobReceive = {
      id: id("jrecv"),
      job_issue_id: job.id,
      received_by_person_id: personForUser(activeUser.id)?.id || null,
      received_date: record.received_date,
      status: lineInputs.length >= resolvedIssueLines.length ? "received" : "partially_received",
      created_at,
    };
    const receiveLines: T.JobReceiveLine[] = lineInputs.map((line, index) => {
      const returned = allReturnedVersions[index] || returnedVersion;
      return {
        id: id("jrl"),
        job_receive_id: receiveHeader.id,
        job_issue_line_item_id: line.job_issue_line_item_id || resolvedIssueLines[index]?.id || "",
        product_passport_id: line.product_passport_id,
        source_product_version_id: line.source_product_version_id || returned.source_version_id || "",
        returned_product_version_id: returned.id,
        quantity_received: line.quantity_received,
        quantity_rejected: line.quantity_rejected,
        unit: line.unit,
        qc_status: line.qc_status,
        quoted_rate: line.quoted_rate,
        agreed_rate: line.agreed_rate ?? null,
        notes: line.notes || null,
        returned_photo_url: input.returned_product_media?.media_url || null,
        created_at,
      };
    });
    const productionOutputRows: T.ProductionOutput[] = receiveLines.map((line) => {
      const returned = allReturnedVersions.find((version) => version.id === line.returned_product_version_id);
      return {
        id: id("pout"),
        job_receive_id: receiveHeader.id,
        output_product_passport_id: line.product_passport_id,
        output_product_version_id: line.returned_product_version_id,
        output_name: returned?.name || products.find((product) => product.id === line.product_passport_id)?.title || "Returned output",
        output_stage: returned?.stage || outputStage,
        quantity: line.quantity_received,
        unit: line.unit,
      };
    });
    const productionInputRows: T.ProductionOutputInput[] = receiveLines.map((line, index) => ({
      id: id("poin"),
      production_output_id: productionOutputRows[index]?.id || "",
      source_product_passport_id: line.product_passport_id,
      source_product_version_id: line.source_product_version_id,
      quantity_consumed: line.quantity_received,
      unit: line.unit,
    }));
    accountingRow.related_entity_id = record.id;
    setMedia((current) => current.map((item) => [slipMediaId, productMediaId].includes(item.id) ? { ...item, entity_id: record.id } : item));
    const movement: T.InventoryMovement = { id: id("mov"), product_id: passportProductId, from_entity_id: defaultEntity.id, to_entity_id: defaultEntity.id, from_location_id: locations.find((location) => location.location_type === "transit")?.id || null, to_location_id: receivedLocationId, movement_type: "job_receive", quantity: record.quantity_received, reason: `Received WIP output against ${slip.slip_number}`, authorized_by: activeUser.id, related_document_id: record.id, created_at };
    const additionalMovements: T.InventoryMovement[] = receiveLines.slice(1).map((line) => ({ id: id("mov"), product_id: line.product_passport_id, from_entity_id: defaultEntity.id, to_entity_id: defaultEntity.id, from_location_id: locations.find((location) => location.location_type === "transit")?.id || null, to_location_id: receivedLocationId, movement_type: "job_receive", quantity: line.quantity_received, reason: `Received line against ${slip.slip_number}`, authorized_by: activeUser.id, related_document_id: record.id, created_at }));
    const board = findBoardForParty(job.assigned_party_id);
    const message: T.BoardMessage | null = board ? {
      id: id("msg"),
      board_id: board.id,
      sender_user_id: activeUser.id,
      message_type: productMediaId ? "image" : "text",
      text: `Job receive posted: ${slip.slip_number} · ${outputProduct.title} · ${outputCodes.internalCode} · quoted Rs ${input.karigar_quoted_rate.toLocaleString("en-IN")} · agreed Rs ${input.owner_agreed_rate.toLocaleString("en-IN")}`,
      media_id: productMediaId,
      linked_product_id: passportProductId,
      linked_job_id: job.id,
      created_at,
    } : null;
    record.board_message_id = message?.id || null;
    const printItem = queuePrint({ document_type: "job_receive_record", document_id: record.id, printable_url: `/print/job-receive/${record.id}`, copies: 1, notes: "Job receive record ready to print" });
    queuePrint({ document_type: "barcode_label", document_id: passportProductId, printable_url: `/print/barcode/${passportProductId}`, copies: record.quantity_received, notes: "WIP barcode label ready to print" });
    const receivedProductIds = new Set(receiveLines.map((line) => line.product_passport_id));

    if (usesOperationalBackend()) {
      if (!receiveLines.length) {
        throw new Error("Job receive has no lines to commit. Select a job issue with issued quantity.");
      }
      let firstResult: Record<string, unknown> | null = null;
      for (const line of receiveLines) {
        const commit = await commitOperationalMutation({
          operation: "job_receive",
          idempotencyKey: (input as { idempotency_key?: string }).idempotency_key
            ? `${(input as { idempotency_key?: string }).idempotency_key}:${line.product_passport_id}`
            : newIdempotencyKey("job_receive", `${slip.id}:${line.product_passport_id}:${line.quantity_received}`),
          payload: {
            product_id: line.product_passport_id,
            received_location_id: receivedLocationId,
            // Prefer the issued product's current location; server also resolves in_production rows.
            from_location_id: resolveOperationalLocationId(parentProduct?.current_location_id) || receivedLocationId,
            company_entity_id: defaultEntity.id,
            quantity_received: line.quantity_received,
            quantity_rejected: line.quantity_rejected,
            job_id: job.id,
            issue_slip_id: slip.id,
            quality_status: input.quality_status || "needs_review",
            karigar_quoted_rate: input.karigar_quoted_rate,
            owner_agreed_rate: input.owner_agreed_rate,
            agreed_rate: line.agreed_rate ?? input.owner_agreed_rate,
            notes: input.notes || null,
            received_date: record.received_date,
          },
          claimedBusinessId: claimedOperationalBusinessId(),
        });
        if (!firstResult) firstResult = commit.result || null;
      }
      await refreshOperationalFromServer();
      if (message) setBoardMessages((current) => [message, ...current]);
      logEvent({ entity_type: "job_receive_record", entity_id: String(firstResult?.receiveId || record.id), event_type: "job_receipt_created", actor_user_id: activeUser.id, source: "production_job_receive", raw_payload: { backend: true, result: firstResult }, normalized_payload: { issue_slip_id: slip.id, product_id: passportProductId, backend_committed: true }, notes: "Job receive committed to operational backend" });
      return {
        receiveId: String(firstResult?.receiveId || record.id),
        jobId: job.id,
        outputProductId: passportProductId,
        outputVersionId: returnedVersion.id,
        internalCode: outputCodes.internalCode,
        barcode: outputCodes.barcode,
        accountingId: accountingRow.id,
        printQueueId: printItem.id,
        notificationBoardId: board?.id || null,
      };
    }

    setProducts((current) => parentProduct
      ? current.map((item) => receivedProductIds.has(item.id) ? { ...item, status: "wip_received", current_entity_id: defaultEntity.id, current_location_id: receivedLocationId, updated_at: created_at } : item)
      : [outputProduct, ...current]);
    setProductVersions((current) => [
      ...allReturnedVersions,
      ...current.map((version) => version.id === sourceVersion?.id ? { ...version, consumed_quantity: returnedVersion.consumed_quantity, available_quantity: Math.max(0, (version.available_quantity ?? version.quantity) - record.quantity_received) } : version),
    ]);
    // Consume issued (in_production) units, then add received on-hand units — avoid double-counting stock.
    setInventoryUnits(
      applyJobReceive(inventoryUnits as InventoryUnitLike[], {
        lines: receiveLines.map((line) => {
          const product = products.find((item) => item.id === line.product_passport_id);
          return {
            productId: line.product_passport_id,
            quantityReceived: line.quantity_received,
            locationId: receivedLocationId,
            companyEntityId: defaultEntity.id,
            sku: product?.palki_sku || product?.barcode || line.product_passport_id,
            barcode: product?.barcode || null,
            costPrice: line.agreed_rate ?? line.quoted_rate,
            receivedDate: record.received_date,
          };
        }),
        createdAt: created_at,
        nextId: () => id("unit"),
      }) as T.InventoryUnit[],
    );
    setMovements((current) => [movement, ...additionalMovements, ...current]);
    setAccounting((current) => [accountingRow, ...current]);
    setJobReceiveRecords((current) => [record, ...current]);
    setJobReceives((current) => [receiveHeader, ...current]);
    setJobReceiveLines((current) => [...receiveLines, ...current]);
    setProductionOutputs((current) => [...productionOutputRows, ...current]);
    setProductionOutputInputs((current) => [...productionInputRows, ...current]);
    setJobIssueLineItems((current) => current.map((line) => {
      const receivedLine = receiveLines.find((item) => item.job_issue_line_item_id === line.id);
      if (!receivedLine) return line;
      const fullyReceived = receivedLine.quantity_received + receivedLine.quantity_rejected >= line.quantity_issued;
      return { ...line, status: fullyReceived ? "received" : "partially_received", updated_at: created_at };
    }));
    setJobIssueSlips((current) => current.map((item) => item.id === slip.id ? { ...item, line_items: (item.line_items || resolvedIssueLines).map((line) => {
      const receivedLine = receiveLines.find((row) => row.job_issue_line_item_id === line.id);
      return receivedLine ? { ...line, status: receivedLine.quantity_received + receivedLine.quantity_rejected >= line.quantity_issued ? "received" : "partially_received", updated_at: created_at } : line;
    }) } : item));
    setJobs((current) => current.map((item) => item.id === job.id ? { ...item, status: receiveHeader.status === "received" ? "returned" : "in_progress", quoted_rate: input.karigar_quoted_rate, agreed_rate: input.owner_agreed_rate, quality_status: record.quality_status, completed_at: receiveHeader.status === "received" ? created_at : null } : item));
    if (message) setBoardMessages((current) => [message, ...current]);
    logEvent({ entity_type: "job_receive_record", entity_id: record.id, event_type: "job_receipt_created", actor_user_id: activeUser.id, source: "production_job_receive", raw_payload: { record, output_product: outputProduct, product_version: returnedVersion, accounting: accountingRow, movement, notification: message }, normalized_payload: { issue_slip_id: slip.id, product_id: passportProductId, output_version_id: returnedVersion.id, output_stage: outputStage, accounting_created: true, notification_created: Boolean(message) }, notes: "Job receive created a new Product Passport version" });
    receiveLines.forEach((line) => logEvent({ entity_type: "job_receive_line", entity_id: line.id, event_type: "job_receive_line_created", actor_user_id: activeUser.id, source: "production_job_receive", raw_payload: line as unknown as Record<string, unknown>, normalized_payload: { job_receive_id: receiveHeader.id, job_issue_line_item_id: line.job_issue_line_item_id, product_id: line.product_passport_id, returned_product_version_id: line.returned_product_version_id }, notes: "Job receive line created for exact product version" }));
    allReturnedVersions.forEach((version) => logEvent({ entity_type: "product_version", entity_id: version.id, event_type: "product_version_created", actor_user_id: activeUser.id, source: "production_job_receive", raw_payload: version as unknown as Record<string, unknown>, normalized_payload: { product_id: version.product_passport_id, source_version_id: version.source_version_id || null, stage: version.stage }, notes: "Returned work preserved as next product version" }));
    [movement, ...additionalMovements].forEach((row) => logEvent({ entity_type: "inventory_movement", entity_id: row.id, event_type: "stock_received_from_work", actor_user_id: activeUser.id, source: "production_job_receive", raw_payload: row as unknown as Record<string, unknown>, normalized_payload: { product_id: row.product_id, quantity: row.quantity, movement_type: row.movement_type }, notes: "Stock received from work by line" }));
    logEvent({ entity_type: "job_receive_record", entity_id: record.id, event_type: "quoted_rate_recorded", actor_user_id: activeUser.id, source: "production_job_receive", raw_payload: { quoted_rate: input.karigar_quoted_rate }, normalized_payload: { quoted_rate: input.karigar_quoted_rate }, notes: "Karigar quoted rate recorded" });
    logEvent({ entity_type: "job_receive_record", entity_id: record.id, event_type: "agreed_rate_recorded", actor_user_id: activeUser.id, source: "production_job_receive", raw_payload: { agreed_rate: input.owner_agreed_rate }, normalized_payload: { agreed_rate: input.owner_agreed_rate }, notes: "Owner agreed rate recorded" });
    if (input.karigar_quoted_rate !== input.owner_agreed_rate) logEvent({ entity_type: "job_receive_record", entity_id: record.id, event_type: "rate_cut_recorded", actor_user_id: activeUser.id, source: "production_job_receive", raw_payload: { quoted_rate: input.karigar_quoted_rate, agreed_rate: input.owner_agreed_rate, reason: record.rate_cut_reason }, normalized_payload: { rate_difference: record.rate_difference }, notes: "Rate difference recorded without overwriting quote" });
    return { receiveId: record.id, jobId: job.id, outputProductId: passportProductId, outputVersionId: returnedVersion.id, internalCode: outputCodes.internalCode, barcode: outputCodes.barcode, accountingId: accountingRow.id, printQueueId: printItem.id, notificationBoardId: board?.id || null };
  };

  const createGodownTransferEntry = async (input: GodownTransferEntryInput) => {
    const created_at = new Date().toISOString();
    const product = findProductForCode(input.item_code);
    if (!product) return null;
    const fromLocation = input.from_location_id || product.current_location_id || defaultStockLocation.id;
    const quantity = Number.isFinite(input.quantity) && input.quantity > 0 ? input.quantity : 1;
    const toEntityId = locations.find((location) => location.id === input.to_location_id)?.company_entity_id || product.current_entity_id;
    const board = boards.find((item) => item.company_entity_id === toEntityId) || boards[0] || null;
    const message: T.BoardMessage | null = board ? {
      id: id("msg"),
      board_id: board.id,
      sender_user_id: activeUser.id,
      message_type: "text",
      text: `Godown transfer posted: ${product.id} · ${locations.find((location) => location.id === fromLocation)?.name || "Source"} to ${locations.find((location) => location.id === input.to_location_id)?.name || "Destination"} · Qty ${quantity}`,
      linked_product_id: product.id,
      created_at,
    } : null;

    if (usesOperationalBackend()) {
      const commit = await commitOperationalMutation({
        operation: "godown_transfer",
        idempotencyKey: (input as { idempotency_key?: string }).idempotency_key || newIdempotencyKey("godown_transfer", `${product.id}:${fromLocation}:${input.to_location_id}:${quantity}`),
        payload: {
          product_id: product.id,
          from_location_id: fromLocation,
          to_location_id: input.to_location_id,
          company_entity_id: toEntityId,
          quantity,
          reason: input.reason || "Godown transfer",
        },
        claimedBusinessId: claimedOperationalBusinessId(),
      });
      await refreshOperationalFromServer();
      const movementId = String(commit.result?.movementId || id("mov"));
      const printItem = queuePrint({ document_type: "godown_transfer", document_id: movementId, printable_url: `/print/godown-transfer/${movementId}`, copies: 1, notes: "Godown transfer slip ready to print" });
      if (message) setBoardMessages((current) => [message, ...current]);
      logEvent({ entity_type: "inventory_movement", entity_id: movementId, event_type: "godown_transfer_posted", actor_user_id: activeUser.id, source: "godown_transfer", raw_payload: { movementId, notification: message, backend: true }, normalized_payload: { product_id: product.id, from_location_id: fromLocation, to_location_id: input.to_location_id, backend_committed: true }, notes: "Godown transfer committed to operational backend" });
      return { movementId, productId: product.id, printQueueId: printItem.id, notificationBoardId: board?.id || null };
    }

    const movement: T.InventoryMovement = {
      id: id("mov"),
      product_id: product.id,
      from_entity_id: product.current_entity_id,
      to_entity_id: toEntityId,
      from_location_id: fromLocation,
      to_location_id: input.to_location_id,
      movement_type: "transfer",
      quantity,
      reason: input.reason || "Godown transfer",
      authorized_by: activeUser.id,
      related_document_id: null,
      created_at,
    };
    applyGodownTransfer(inventoryUnits as InventoryUnitLike[], {productId: product.id, fromLocationId: fromLocation, toLocationId: input.to_location_id, toEntityId, quantity, createdAt: created_at, nextId: () => id("validation")});
    const printItem = queuePrint({ document_type: "godown_transfer", document_id: movement.id, printable_url: `/print/godown-transfer/${movement.id}`, copies: 1, notes: "Godown transfer slip ready to print" });
    setMovements((current) => [movement, ...current]);
    setProducts((current) => current.map((item) => item.id === product.id ? { ...item, current_entity_id: movement.to_entity_id || item.current_entity_id, current_location_id: input.to_location_id, updated_at: created_at } : item));
    setInventoryUnits(
      (current) => applyGodownTransfer(current as InventoryUnitLike[], {
        productId: product.id,
        fromLocationId: fromLocation,
        toLocationId: input.to_location_id,
        toEntityId: movement.to_entity_id || product.current_entity_id,
        quantity: movement.quantity,
        createdAt: created_at,
        nextId: () => id("unit"),
      }) as T.InventoryUnit[],
    );
    const currentVersion = getCurrentProductVersion(product.id);
    if (currentVersion) setProductVersions((current) => current.map((version) => version.id === currentVersion.id ? { ...version, location: input.to_location_id } : version));
    if (message) setBoardMessages((current) => [message, ...current]);
    logEvent({ entity_type: "inventory_movement", entity_id: movement.id, event_type: "godown_transfer_posted", actor_user_id: activeUser.id, source: "godown_transfer", raw_payload: { movement, notification: message }, normalized_payload: { product_id: product.id, from_location_id: fromLocation, to_location_id: input.to_location_id, notification_created: Boolean(message) }, notes: "Godown transfer posted from sheet entry" });
    return { movementId: movement.id, productId: product.id, printQueueId: printItem.id, notificationBoardId: board?.id || null };
  };

  const prepareTaxReturn = (input: TaxReturnPreparationInput) => {
    const periodStart = input.period_start;
    const periodEnd = input.period_end;
    if (!periodStart || !periodEnd) throw new Error("Tax Return requires a reporting period.");
    const created_at = new Date().toISOString();
    const purchaseRows = purchases.filter((purchase) => {
      const date = purchase.invoice_date || businessDateOf(purchase.created_at);
      return date >= periodStart && date <= periodEnd;
    });
    const salesRows = saleEntries.filter((sale) => sale.sale_date >= periodStart && sale.sale_date <= periodEnd);
    const purchaseReturnRows = purchaseReturns.filter((row) => businessDateOf(row.created_at) >= periodStart && businessDateOf(row.created_at) <= periodEnd);
    const salesReturnRows = salesReturns.filter((row) => businessDateOf(row.created_at) >= periodStart && businessDateOf(row.created_at) <= periodEnd);
    const purchaseTaxable = purchaseRows.reduce((sum, row) => sum + Number(row.subtotal || 0), 0);
    const purchaseTax = purchaseRows.reduce((sum, row) => sum + Number(row.tax_total || 0), 0);
    const salesTaxable = salesRows.reduce((sum, row) => sum + Number(row.subtotal || 0), 0);
    const salesTax = salesRows.reduce((sum, row) => sum + Number(row.tax_total || 0), 0);
    const returnTaxAdjustment = [...purchaseReturnRows, ...salesReturnRows].reduce((sum, row) => sum + Number("total_amount" in row ? row.total_amount || 0 : row.refund_amount || 0), 0);
    const reportId = id("taxprep");
    const summary = {
      reportId,
      periodStart,
      periodEnd,
      status: input.return_status || "draft",
      purchaseCount: purchaseRows.length,
      salesCount: salesRows.length,
      purchaseReturnCount: purchaseReturnRows.length,
      salesReturnCount: salesReturnRows.length,
      purchaseTaxable,
      purchaseTax,
      salesTaxable,
      salesTax,
      estimatedNetTax: Math.max(0, salesTax - purchaseTax),
      returnTaxAdjustment,
      statutoryFilingStatus: "not_filed",
      created_at,
    };
    logEvent({
      entity_type: "tax_return_preparation",
      entity_id: reportId,
      event_type: "tax_return_prepared",
      actor_user_id: activeUser.id,
      source: "tax_return",
      raw_payload: summary,
      normalized_payload: { period_start: periodStart, period_end: periodEnd, purchase_tax: purchaseTax, sales_tax: salesTax, statutory_filing_status: "not_filed" },
      notes: "Internal tax-return preparation created from structured purchase and sales records. No statutory filing was performed.",
    });
    return summary;
  };

  const createFinishedGoodsTagging = (input: FinishedGoodsTaggingInput) => {
    const created_at = new Date().toISOString();
    const source = products.find((item) => item.id === input.source_product_id) || products[0];
    if (!source) return null;
    const finishedProductId = createProductId(products, defaultEntity.id, input.category || source.category, input.category || source.product_type);
    const codes = productCodesFromId(finishedProductId);
    const supplier = input.supplier_id
      ? parties.find((party) => party.id === input.supplier_id) || null
      : parties.find((party) => party.id === source.supplier_id) || null;
    const designer = input.designer_id
      ? users.find((user) => user.id === input.designer_id) ||
        personProfiles.find((profile) => profile.id === input.designer_id) ||
        parties.find((party) => party.id === input.designer_id) ||
        null
      : null;
    const supplierCode = input.supplier_code || source.supplier_code || getSupplierMasterCode(supplier);
    const designerCode = input.designer_code || source.designer_code || getDesignerMasterCode(designer);
    const categoryCodeValue = input.category_code || source.category_code || getCategoryMasterCode(input.category || source.category, input.category || source.product_type);
    const pieceSerial = input.piece_serial || getNextPieceSerial({
      supplierCode,
      designerCode,
      categoryCode: categoryCodeValue,
      designNumber: input.design_number,
      existingProductCodes: products.map((product) => product.business_product_code || product.barcode_value || product.barcode),
    });
    const generatedBusinessCode = generateBusinessProductCode({
      namingRule: businessNamingRule,
      namingParts: businessNamingRule ? businessNamingParts(businessNamingRule,{whoId:designer?.id || supplier?.id,who:designer?.name || supplier?.name || businessGroup.name,product:input.category || source.category,design:input.design_number,colour:source.color_note}) : undefined,
      supplierCode,
      designerCode,
      categoryCode: categoryCodeValue,
      designNumber: input.design_number,
      pieceSerial,
      manualOverride: input.business_product_code_override,
      existingProductCodes: products.map((product) => product.business_product_code || product.barcode_value || product.barcode),
    });
    if (!generatedBusinessCode.code || generatedBusinessCode.duplicate) return null;
    const businessProductCode = generatedBusinessCode.code;
    const totalCost = Math.round((input.fabric_cost + input.karigar_cost + input.dyeing_cost + input.finishing_cost + input.overhead_cost) * 100) / 100;
    const finalRate = Number.isFinite(input.final_rate) && input.final_rate > 0 ? input.final_rate : totalCost;
    const finishedProduct: T.Product = {
      id: finishedProductId,
      title: input.finished_title || source.title,
      product_type: input.category || source.product_type,
      category: input.category || source.category,
      status: "in_stock",
      origin_entity_id: source.origin_entity_id || defaultEntity.id,
      current_entity_id: locations.find((location) => location.id === input.location_id)?.company_entity_id || defaultEntity.id,
      current_location_id: input.location_id,
      parent_product_id: source.id,
      advayam_design_id: source.advayam_design_id || null,
      palki_sku: codes.palkiSku,
      barcode: businessProductCode,
      business_product_code: businessProductCode,
      supplier_id: input.supplier_id || source.supplier_id || null,
      supplier_code: supplierCode || null,
      designer_id: input.designer_id || null,
      designer_code: designerCode || null,
      category_code: categoryCodeValue,
      design_number: input.design_number || null,
      piece_serial: pieceSerial,
      barcode_value: businessProductCode,
      qr_payload: `/products/${encodeURIComponent(finishedProductId)}?source=scan`,
      code_generation_status: generatedBusinessCode.status,
      created_at,
      updated_at: created_at,
      color_note: source.color_note,
      price_band: `Rs ${finalRate.toLocaleString("en-IN")}`,
    };
    const photoId = createWorkflowMedia(input.photo, "product_photo", "finished_goods_tag", "pending", finishedProduct.id);
    const unit: T.InventoryUnit = { id: id("unit"), product_id: finishedProduct.id, company_entity_id: finishedProduct.current_entity_id, location_id: input.location_id, sku: businessProductCode, barcode: businessProductCode, quantity: 1, status: "in_stock", cost_price: totalCost, selling_price: finalRate, received_date: businessDateOf(created_at), created_at };
    const movement: T.InventoryMovement = { id: id("mov"), product_id: finishedProduct.id, from_entity_id: source.current_entity_id, to_entity_id: finishedProduct.current_entity_id, from_location_id: source.current_location_id || null, to_location_id: input.location_id, movement_type: "job_receive", quantity: 1, reason: `Finished goods tagged from ${source.id}`, authorized_by: activeUser.id, related_document_id: null, created_at };
    const accountingRow: T.AccountingTransaction = { id: id("acct"), company_entity_id: finishedProduct.current_entity_id, transaction_type: "cost_entry", related_entity_type: "finished_goods_tag", related_entity_id: "pending", transaction_date: businessDateOf(created_at), debit_account: "Finished Goods Stock", credit_account: "WIP / Production Cost", amount: totalCost, gst_fields: { source_product_id: source.id, finished_product_id: finishedProduct.id, fabric_cost: input.fabric_cost, karigar_cost: input.karigar_cost, dyeing_cost: input.dyeing_cost, finishing_cost: input.finishing_cost, overhead_cost: input.overhead_cost, total_cost: totalCost, final_rate: finalRate, markup_amount: finalRate - totalCost }, export_status: "not_exported", created_at };
    const printItem = queuePrint({ document_type: "barcode_label", document_id: finishedProduct.id, printable_url: `/print/barcode/${finishedProduct.id}`, copies: 1, notes: "Finished goods barcode ready to print" });
    const tag: T.FinishedGoodsTag = { id: id("fgt"), source_product_id: source.id, finished_product_id: finishedProduct.id, stock_unit_id: unit.id, location_id: input.location_id, fabric_cost: input.fabric_cost, karigar_cost: input.karigar_cost, dyeing_cost: input.dyeing_cost, finishing_cost: input.finishing_cost, overhead_cost: input.overhead_cost, total_cost: totalCost, markup_amount: finalRate - totalCost, final_rate: finalRate, photo_media_id: photoId, accounting_id: accountingRow.id, print_queue_id: printItem.id, approved_by: activeUser.id, created_at, notes: input.notes || "Finished goods tagged after owner pricing approval" };
    const sourceVersion = getCurrentProductVersion(source.id);
    const finishedVersion: T.ProductVersion = { id: id("ver"), product_passport_id: finishedProduct.id, version_number: 1, stage: "ready_for_sale", name: finishedProduct.title, photo_url: input.photo?.media_url || null, location: input.location_id, quantity: 1, unit: "pcs", original_quantity: 1, available_quantity: 1, issued_quantity: 0, consumed_quantity: 0, created_at, created_by: activeUser.id, source_version_id: sourceVersion?.id || null, linked_job_issue_id: null, linked_job_receive_id: null, notes: "Finished good tagged and ready for sale." };
    accountingRow.related_entity_id = tag.id;
    setMedia((current) => current.map((item) => item.id === photoId ? { ...item, entity_id: tag.id } : item));
    setProducts((current) => [finishedProduct, ...current.map((item) => item.id === source.id ? { ...item, status: "completed", updated_at: created_at } : item)]);
    setProductVersions((current) => [finishedVersion, ...current]);
    setInventoryUnits((current) => [unit, ...current.map((item) => item.product_id === source.id ? { ...item, status: "transferred" as const } : item)]);
    setMovements((current) => [movement, ...current]);
    setAccounting((current) => [accountingRow, ...current]);
    setFinishedGoodsTags((current) => [tag, ...current]);
    logEvent({ entity_type: "finished_goods_tag", entity_id: tag.id, event_type: "finished_goods_tagged", actor_user_id: activeUser.id, source: "finished_goods_tagging", raw_payload: { tag, product: finishedProduct, unit, movement, accounting: accountingRow, print_queue: printItem }, normalized_payload: { source_product_id: source.id, finished_product_id: finishedProduct.id, business_product_code: businessProductCode, barcode: businessProductCode, total_cost: totalCost, final_rate: finalRate, accounting_created: true, print_queued: true }, notes: "Finished goods stock entry created with final barcode and cost sheet" });
    logEvent({ entity_type: "product_version", entity_id: finishedVersion.id, event_type: "product_version_created", actor_user_id: activeUser.id, source: "finished_goods_tagging", raw_payload: finishedVersion as unknown as Record<string, unknown>, normalized_payload: { product_id: finishedProduct.id, stage: finishedVersion.stage, source_version_id: sourceVersion?.id || null }, notes: "Finished goods tagging created a ready-for-sale version" });
    return { tagId: tag.id, productId: finishedProduct.id, internalCode: codes.internalCode, businessProductCode, barcode: businessProductCode, stockUnitId: unit.id, accountingId: accountingRow.id, printQueueId: printItem.id };
  };

  const tagProductVersionFinished = (productId: string, versionId: string, input: FinishProductVersionInput) => {
    const product = products.find((item) => item.id === productId);
    const sourceVersion = productVersions.find((item) => item.id === versionId) || getCurrentProductVersion(productId);
    if (!product || !sourceVersion || !input.location_id || !Number.isFinite(input.final_rate) || input.final_rate <= 0) return null;
    const created_at = new Date().toISOString();
    const codes = productCodesFromId(product.id);
    const supplier = input.supplier_id
      ? parties.find((party) => party.id === input.supplier_id) || null
      : parties.find((party) => party.id === product.supplier_id) || null;
    const designer = input.designer_id
      ? users.find((user) => user.id === input.designer_id) ||
        personProfiles.find((profile) => profile.id === input.designer_id) ||
        parties.find((party) => party.id === input.designer_id) ||
        null
      : null;
    const supplierCode = input.supplier_code || product.supplier_code || getSupplierMasterCode(supplier);
    const designerCode = input.designer_code || product.designer_code || getDesignerMasterCode(designer);
    const categoryName = input.category || product.category;
    const categoryCodeValue = input.category_code || product.category_code || getCategoryMasterCode(categoryName, product.product_type);
    const pieceSerial = input.piece_serial || product.piece_serial || getNextPieceSerial({
      supplierCode,
      designerCode,
      categoryCode: categoryCodeValue,
      designNumber: input.design_number || product.design_number,
      existingProductCodes: products.map((item) => item.business_product_code || item.barcode_value || item.barcode),
    });
    const generatedBusinessCode = generateBusinessProductCode({
      namingRule: businessNamingRule,
      namingParts: businessNamingRule ? businessNamingParts(businessNamingRule,{whoId:designer?.id || supplier?.id,who:designer?.name || supplier?.name || businessGroup.name,product:categoryName,design:input.design_number || product.design_number,colour:product.color_note}) : undefined,
      supplierCode,
      designerCode,
      categoryCode: categoryCodeValue,
      designNumber: input.design_number || product.design_number,
      pieceSerial,
      manualOverride: input.business_product_code_override,
      existingProductCodes: products.map((item) => item.business_product_code || item.barcode_value || item.barcode),
      currentCode: product.business_product_code,
    });
    if (!generatedBusinessCode.code || generatedBusinessCode.duplicate) return null;
    const businessProductCode = generatedBusinessCode.code;
    const issuedBarcode = product.barcode_value || product.barcode || `UF-${crypto.randomUUID()}`;
    const existingUnit = inventoryUnits.find((unit) => unit.product_id === product.id);
    const totalCost = existingUnit?.cost_price || accounting.filter((row) => row.related_entity_id === product.id).reduce((sum, row) => sum + row.amount, 0) || 0;
    const photoId = createWorkflowMedia(input.photo, "product_photo", "finished_goods_tag", "pending", product.id);
    const readyVersion: T.ProductVersion = {
      id: id("ver"),
      product_passport_id: product.id,
      version_number: getProductVersions(product.id).length + 1,
      stage: "ready_for_sale",
      name: input.finished_title || product.title,
      photo_url: input.photo?.media_url || sourceVersion.photo_url || null,
      location: input.location_id,
      quantity: sourceVersion.available_quantity ?? sourceVersion.quantity,
      unit: sourceVersion.unit || "pcs",
      original_quantity: sourceVersion.original_quantity ?? sourceVersion.quantity,
      available_quantity: sourceVersion.available_quantity ?? sourceVersion.quantity,
      issued_quantity: 0,
      consumed_quantity: sourceVersion.consumed_quantity || 0,
      created_at,
      created_by: activeUser.id,
      source_version_id: sourceVersion.id,
      linked_job_issue_id: null,
      linked_job_receive_id: null,
      notes: input.notes || "Tagged as finished good and made ready for sale.",
    };
    const unit: T.InventoryUnit = existingUnit
      ? { ...existingUnit, location_id: input.location_id, company_entity_id: product.current_entity_id || defaultEntity.id, sku: businessProductCode, barcode: existingUnit?.barcode || issuedBarcode, status: "in_stock", selling_price: input.final_rate }
      : { id: id("unit"), product_id: product.id, company_entity_id: product.current_entity_id || defaultEntity.id, location_id: input.location_id, sku: businessProductCode, barcode: issuedBarcode, quantity: readyVersion.quantity, status: "in_stock", cost_price: totalCost || null, selling_price: input.final_rate, received_date: businessDateOf(created_at), created_at };
    const movement: T.InventoryMovement = {
      id: id("mov"),
      product_id: product.id,
      from_entity_id: product.current_entity_id,
      to_entity_id: product.current_entity_id || defaultEntity.id,
      from_location_id: product.current_location_id || sourceVersion.location || null,
      to_location_id: input.location_id,
      movement_type: "adjustment",
      quantity: readyVersion.quantity,
      reason: "Finished goods tagged and made ready for sale",
      authorized_by: activeUser.id,
      related_document_id: readyVersion.id,
      created_at,
    };
    const accountingRow: T.AccountingTransaction = {
      id: id("acct"),
      company_entity_id: product.current_entity_id || defaultEntity.id,
      transaction_type: "cost_entry",
      related_entity_type: "finished_goods_tag",
      related_entity_id: "pending",
      transaction_date: businessDateOf(created_at),
      debit_account: "Finished Goods Stock",
      credit_account: "WIP / Production Cost",
      amount: totalCost,
      gst_fields: { product_id: product.id, product_version_id: readyVersion.id, final_rate: input.final_rate, source_version_id: sourceVersion.id },
      export_status: "not_exported",
      created_at,
    };
    const printItem = queuePrint({ document_type: "barcode_label", document_id: product.id, printable_url: `/print/barcode/${product.id}`, copies: 1, notes: "Finished goods barcode ready to print" });
    const tag: T.FinishedGoodsTag = {
      id: id("fgt"),
      source_product_id: product.id,
      finished_product_id: product.id,
      stock_unit_id: unit.id,
      location_id: input.location_id,
      fabric_cost: totalCost,
      karigar_cost: 0,
      dyeing_cost: 0,
      finishing_cost: 0,
      overhead_cost: 0,
      total_cost: totalCost,
      markup_amount: input.final_rate - totalCost,
      final_rate: input.final_rate,
      photo_media_id: photoId,
      accounting_id: accountingRow.id,
      print_queue_id: printItem.id,
      approved_by: activeUser.id,
      created_at,
      notes: input.notes || "Finished on production passport.",
    };
    accountingRow.related_entity_id = tag.id;
    setMedia((current) => current.map((item) => item.id === photoId ? { ...item, entity_id: tag.id } : item));
    setProducts((current) => current.map((item) => item.id === product.id ? {
      ...item,
      title: input.finished_title || item.title,
      category: categoryName,
      status: "in_stock",
      current_location_id: input.location_id,
      palki_sku: item.palki_sku,
      barcode: item.barcode || issuedBarcode,
      business_product_code: businessProductCode,
      supplier_id: input.supplier_id || item.supplier_id || null,
      supplier_code: supplierCode || null,
      designer_id: input.designer_id || item.designer_id || null,
      designer_code: designerCode || null,
      category_code: categoryCodeValue,
      design_number: input.design_number || item.design_number || null,
      piece_serial: pieceSerial,
      barcode_value: item.barcode_value || item.barcode || issuedBarcode,
      qr_payload: `/products/${encodeURIComponent(item.id)}?source=scan`,
      code_generation_status: generatedBusinessCode.status,
      price_band: `Rs ${input.final_rate.toLocaleString("en-IN")}`,
      updated_at: created_at,
    } : item));
    setProductVersions((current) => [readyVersion, ...current]);
    setInventoryUnits((current) => existingUnit ? current.map((item) => item.id === existingUnit.id ? unit : item) : [unit, ...current]);
    setMovements((current) => [movement, ...current]);
    setAccounting((current) => [accountingRow, ...current]);
    setFinishedGoodsTags((current) => [tag, ...current]);
    logEvent({ entity_type: "finished_goods_tag", entity_id: tag.id, event_type: "finished_good_tagged", actor_user_id: activeUser.id, source: "production_passport", raw_payload: { tag, product_id: product.id, product_version: readyVersion, inventory_unit: unit, movement, accounting: accountingRow, business_product_code: businessProductCode }, normalized_payload: { product_id: product.id, product_version_id: readyVersion.id, business_product_code: businessProductCode, source_version_id: sourceVersion.id, final_rate: input.final_rate, print_queued: true }, notes: "Product Passport version tagged as ready for sale" });
    logEvent({ entity_type: "product_version", entity_id: readyVersion.id, event_type: "product_version_created", actor_user_id: activeUser.id, source: "production_passport", raw_payload: readyVersion as unknown as Record<string, unknown>, normalized_payload: { product_id: product.id, stage: readyVersion.stage, source_version_id: sourceVersion.id }, notes: "Ready-for-sale version added to existing Product Passport" });
    return { tagId: tag.id, productId: product.id, productVersionId: readyVersion.id, businessProductCode, barcode: issuedBarcode, stockUnitId: unit.id, accountingId: accountingRow.id, printQueueId: printItem.id };
  };

  const createPurchaseReturn = (purchaseId?: string) => {
    const purchase = purchases.find((p) => p.id === purchaseId) || purchases[0];
    if (!purchase) return null;
    const created_at = new Date().toISOString();
    const ret: T.PurchaseReturn = { id: id("pret"), purchase_entry_id: purchase.id, supplier_id: purchase.supplier_id, reason: "Quality/quantity mismatch", status: "draft", total_amount: Math.round((purchase.total || 0) * 0.1), created_at };
    setPurchaseReturns((x) => [ret, ...x]);
    logEvent({ entity_type: "purchase_return", entity_id: ret.id, event_type: "purchase_return_created", actor_user_id: activeUser.id, source: "purchase", raw_payload: ret as unknown as Record<string, unknown>, normalized_payload: { purchase_entry_id: purchase.id, status: ret.status }, notes: "Purchase return created against supplier invoice" });
    return ret;
  };

  const findPurchaseLineForCode = (purchaseId: string, itemCode: string) => {
    const code = itemCode.trim().toLowerCase();
    const lines = purchaseLines.filter((line) => line.purchase_entry_id === purchaseId);
    return lines.find((line) => {
      const product = products.find((item) => item.id === line.product_id);
      return [
        line.product_id,
        line.internal_code,
        line.supplier_code,
        line.supplier_item_code,
        line.mapped_business_product_code,
        product?.id,
        product?.barcode,
        product?.palki_sku,
        product?.business_product_code,
        product?.barcode_value,
        product?.supplier_item_code,
      ].some((value) => String(value || "").toLowerCase() === code);
    }) || lines[0];
  };

  const createPurchaseReturnEntry = async (input: PurchaseReturnEntryInput & { purchase_id?: string }) => {
    const created_at = new Date().toISOString();
    const purchaseId = input.purchase_entry_id || input.purchase_id || "";
    const purchase = purchases.find((entry) => entry.id === purchaseId);
    if (!purchase) return null;
    const line = findPurchaseLineForCode(purchase.id, input.item_code);
    if (!line) return null;
    const supplier = parties.find((party) => party.id === purchase.supplier_id);
    const product = products.find((item) => item.id === line.product_id);
    const priorReturned = purchaseReturns
      .filter((ret) => ret.purchase_line_id === line.id && ["posted", "pending_review"].includes(ret.status))
      .reduce((sum, ret) => sum + Math.max(0, Number(ret.quantity) || 0), 0);
    const returnable = remainingReturnableQuantity(line.quantity, priorReturned);
    const requested = Number.isFinite(input.quantity) && input.quantity > 0 ? input.quantity : 1;
    if (returnable <= 0) throw new Error(`Nothing left to return on purchase line ${line.id}.`);
    const quantity = Math.min(requested, returnable);
    if (requested > returnable) {
      throw new Error(`Cannot return ${requested}: only ${returnable} remaining on original purchase line.`);
    }
    const taxable = Math.round(quantity * line.rate * 100) / 100;
    const tax = Math.round(((taxable * Number(line.gst_rate || 0)) / 100) * 100) / 100;
    const total = Math.round((taxable + tax) * 100) / 100;
    const mediaId = input.media_url ? id("media") : null;
    const returnRow: T.PurchaseReturn = {
      id: id("pret"),
      purchase_entry_id: purchase.id,
      supplier_id: purchase.supplier_id,
      reason: input.reason || "Purchase return",
      status: "posted",
      total_amount: total,
      product_id: line.product_id || null,
      purchase_line_id: line.id,
      supplier_code: line.supplier_code || null,
      internal_code: line.internal_code || product?.barcode || line.product_id || null,
      quantity,
      unit: line.unit,
      rate: line.rate,
      hsn_code: line.hsn_code || null,
      gst_rate: line.gst_rate || null,
      source_media_id: mediaId,
      created_at,
    };
    const companyEntityId = (purchase.company_entity_id && companyEntities.some((e) => e.id === purchase.company_entity_id))
      ? purchase.company_entity_id
      : defaultEntity.id;
    const locationId = (() => {
      const candidate = input.location_id || product?.current_location_id || defaultStockLocation.id;
      if (candidate && locations.some((location) => location.id === candidate)) return candidate;
      return defaultStockLocation?.id || locations[0]?.id || "";
    })();
    const accountingRow: T.AccountingTransaction = {
      id: id("acct"),
      company_entity_id: companyEntityId,
      transaction_type: "return",
      related_entity_type: "purchase_return",
      related_entity_id: returnRow.id,
      transaction_date: businessDateOf(created_at),
      debit_account: supplier?.name || "Supplier",
      credit_account: "Purchase Return / Stock",
      amount: total,
      gst_fields: { original_purchase_entry_id: purchase.id, supplier_code: line.supplier_code, internal_code: returnRow.internal_code, taxable_value: taxable, tax_total: tax, total, hsn_code: line.hsn_code, gst_rate: line.gst_rate, original_quantity: line.quantity, previously_returned: priorReturned, remaining_returnable: returnable - quantity },
      export_status: "not_exported",
      created_at,
    };
    returnRow.accounting_id = accountingRow.id;
    const movement: T.InventoryMovement | null = line.product_id ? {
      id: id("mov"),
      product_id: line.product_id,
      from_entity_id: purchase.company_entity_id,
      to_entity_id: null,
      from_location_id: locationId,
      to_location_id: null,
      movement_type: "return",
      quantity,
      reason: `Return to supplier: ${returnRow.reason}`,
      authorized_by: activeUser.id,
      related_document_id: returnRow.id,
      created_at,
    } : null;
    const mediaItem: T.ProductMedia | null = mediaId && input.media_url ? {
      id: mediaId,
      product_id: line.product_id || null,
      entity_type: "purchase_return",
      entity_id: returnRow.id,
      media_type: input.media_type || "image",
      media_url: input.media_url,
      purpose: "other",
      uploaded_by: activeUser.id,
      uploaded_at: created_at,
      notes: input.file_name ? `Purchase return proof: ${input.file_name}` : "Purchase return proof",
    } : null;
    const board = boards.find((item) => item.external_party_id === purchase.supplier_id) || boards[0];
    const message: T.BoardMessage | null = board ? {
      id: id("msg"),
      board_id: board.id,
      sender_user_id: activeUser.id,
      message_type: "text",
      text: `Purchase return posted: ${purchase.invoice_number} · ${returnRow.internal_code || line.raw_description} · Qty ${quantity} · Rs ${total.toLocaleString("en-IN")} · ${returnRow.reason}`,
      linked_product_id: line.product_id || null,
      linked_order_id: null,
      linked_job_id: null,
      media_id: mediaId,
      created_at,
    } : null;

    if (usesOperationalBackend()) {
      if (!line.product_id) throw new Error("Purchase return requires a linked product.");
      if (!locationId) throw new Error("Purchase return requires a valid stock location.");
      const commit = await commitOperationalMutation({
        operation: "purchase_return",
        idempotencyKey: (input as { idempotency_key?: string }).idempotency_key || newIdempotencyKey("purchase_return", `${purchase.id}:${line.id}:${quantity}`),
        payload: {
          product_id: line.product_id,
          location_id: locationId,
          company_entity_id: companyEntityId,
          quantity,
          purchase_entry_id: purchase.id,
          supplier_id: purchase.supplier_id,
          reason: returnRow.reason,
          total_amount: total,
        },
        claimedBusinessId: claimedOperationalBusinessId(),
      });
      await refreshOperationalFromServer();
      if (mediaItem) setMedia((current) => [mediaItem, ...current]);
      if (message) setBoardMessages((current) => [message, ...current]);
      logEvent({ entity_type: "purchase_return", entity_id: String(commit.result?.returnId || returnRow.id), event_type: "purchase_return_posted", actor_user_id: activeUser.id, source: "purchase_returns", raw_payload: { backend: true, result: commit.result }, normalized_payload: { purchase_entry_id: purchase.id, product_id: line.product_id, backend_committed: true }, notes: "Purchase return committed to operational backend" });
      return { returnId: String(commit.result?.returnId || returnRow.id), accountingId: accountingRow.id, mediaId, notificationBoardId: board?.id || null, productId: line.product_id || null };
    }

    if (line.product_id) applyPurchaseReturn(inventoryUnits.filter(unit => unit.location_id === locationId) as InventoryUnitLike[], {productId: line.product_id, quantity});
    setPurchaseReturns((current) => [returnRow, ...current]);
    setAccounting((current) => [accountingRow, ...current]);
    if (movement) setMovements((current) => [movement, ...current]);
    if (mediaItem) setMedia((current) => [mediaItem, ...current]);
    if (message) setBoardMessages((current) => [message, ...current]);
    if (line.product_id) {
      setInventoryUnits(
        (current) => [...applyPurchaseReturn(current.filter(unit => unit.location_id === locationId) as InventoryUnitLike[], {
          productId: line.product_id!,
          quantity,
        }), ...current.filter(unit => unit.location_id !== locationId)] as T.InventoryUnit[],
      );
      setProducts((current) => current.map((item) => {
        if (item.id !== line.product_id) return item;
        const stillOwned = (inventoryUnits as InventoryUnitLike[])
          .filter((u) => u.product_id === line.product_id && ["in_stock", "reserved", "in_production"].includes(u.status))
          .reduce((sum, u) => sum + Math.max(0, Number(u.quantity) || 0), 0) - quantity;
        return { ...item, status: stillOwned <= 0 ? "returned" : item.status, updated_at: created_at };
      }));
    }
    logEvent({ entity_type: "purchase_return", entity_id: returnRow.id, event_type: "purchase_return_posted", actor_user_id: activeUser.id, source: "purchase_returns", raw_payload: { return: returnRow, accounting: accountingRow, movement, media: mediaItem, notification: message }, normalized_payload: { purchase_entry_id: purchase.id, product_id: line.product_id, movement_id: movement?.id || null, accounting_created: true, notification_created: Boolean(message), remaining_returnable: returnable - quantity }, notes: "Purchase return accounting and inventory movement posted" });
    return { returnId: returnRow.id, accountingId: accountingRow.id, mediaId, notificationBoardId: board?.id || null, productId: line.product_id || null };
  };

  const createDebitCreditNote = (note_type: "debit" | "credit", related_entity_type = "purchase_entry", related_entity_id?: string) => {
    const purchase = purchases[0];
    const partyId = purchase?.supplier_id || parties[0]?.id || "party-unknown";
    const created_at = new Date().toISOString();
    const note: T.DebitCreditNote = { id: id(note_type === "debit" ? "dn" : "cn"), note_type, related_entity_type, related_entity_id: related_entity_id || purchase?.id || "manual", party_id: partyId, amount: 500, reason: note_type === "debit" ? "Supplier rate/quality adjustment" : "Customer/supplier credit adjustment", gst_fields: { needs_review: true }, status: "draft", created_at };
    setDebitCreditNotes((x) => [note, ...x]);
    logEvent({ entity_type: "debit_credit_note", entity_id: note.id, event_type: note_type === "debit" ? "debit_note_created" : "credit_note_created", actor_user_id: activeUser.id, source: "accounting", raw_payload: note as unknown as Record<string, unknown>, normalized_payload: { note_type, amount: note.amount, status: note.status }, notes: `${note_type === "debit" ? "Debit" : "Credit"} note created` });
    return note;
  };

  const createDebitNoteEntry = (input: DebitNoteEntryInput) => {
    const created_at = new Date().toISOString();
    const purchase = purchases.find((entry) => entry.id === input.purchase_entry_id) || purchases[0];
    if (!purchase) return null;
    const line = findPurchaseLineForCode(purchase.id, input.item_code);
    if (!line) return null;
    const supplier = parties.find((party) => party.id === purchase.supplier_id);
    const product = products.find((item) => item.id === line.product_id);
    const quantity = Number.isFinite(input.quantity) && input.quantity > 0 ? input.quantity : 1;
    const taxable = typeof input.amount === "number" && input.amount > 0 ? input.amount : Math.round(quantity * line.rate * 100) / 100;
    const tax = Math.round(((taxable * Number(line.gst_rate || 0)) / 100) * 100) / 100;
    const total = Math.round((taxable + tax) * 100) / 100;
    const mediaId = input.media_url ? id("media") : null;
    const note: T.DebitCreditNote = {
      id: id("dn"),
      note_type: "debit",
      related_entity_type: "purchase_entry",
      related_entity_id: purchase.id,
      party_id: purchase.supplier_id,
      amount: total,
      reason: input.reason || "Supplier debit adjustment",
      gst_fields: { original_purchase_entry_id: purchase.id, supplier_code: line.supplier_code, internal_code: line.internal_code, taxable_value: taxable, tax_total: tax, total, hsn_code: line.hsn_code, gst_rate: line.gst_rate },
      status: "posted",
      product_id: line.product_id || null,
      purchase_entry_id: purchase.id,
      supplier_code: line.supplier_code || null,
      internal_code: line.internal_code || product?.barcode || line.product_id || null,
      quantity,
      unit: line.unit,
      rate: line.rate,
      source_media_id: mediaId,
      created_at,
    };
    const accountingRow: T.AccountingTransaction = {
      id: id("acct"),
      company_entity_id: purchase.company_entity_id,
      transaction_type: "debit_note",
      related_entity_type: "debit_note",
      related_entity_id: note.id,
      transaction_date: businessDateOf(created_at),
      debit_account: supplier?.name || "Supplier",
      credit_account: "Purchase Adjustment",
      amount: total,
      gst_fields: note.gst_fields,
      export_status: "not_exported",
      created_at,
    };
    note.accounting_id = accountingRow.id;
    const mediaItem: T.ProductMedia | null = mediaId && input.media_url ? {
      id: mediaId,
      product_id: line.product_id || null,
      entity_type: "debit_note",
      entity_id: note.id,
      media_type: input.media_type || "image",
      media_url: input.media_url,
      purpose: "other",
      uploaded_by: activeUser.id,
      uploaded_at: created_at,
      notes: input.file_name ? `Debit note proof: ${input.file_name}` : "Debit note proof",
    } : null;
    const board = boards.find((item) => item.external_party_id === purchase.supplier_id) || boards[0];
    const message: T.BoardMessage | null = board ? {
      id: id("msg"),
      board_id: board.id,
      sender_user_id: activeUser.id,
      message_type: "text",
      text: `Debit note posted: ${purchase.invoice_number} · ${note.internal_code || line.raw_description} · Rs ${total.toLocaleString("en-IN")} · ${note.reason}`,
      linked_product_id: line.product_id || null,
      linked_order_id: null,
      linked_job_id: null,
      media_id: mediaId,
      created_at,
    } : null;
    setDebitCreditNotes((current) => [note, ...current]);
    setAccounting((current) => [accountingRow, ...current]);
    if (mediaItem) setMedia((current) => [mediaItem, ...current]);
    if (message) setBoardMessages((current) => [message, ...current]);
    logEvent({ entity_type: "debit_credit_note", entity_id: note.id, event_type: "debit_note_posted", actor_user_id: activeUser.id, source: "purchase_debit_note", raw_payload: { note, accounting: accountingRow, media: mediaItem, notification: message }, normalized_payload: { purchase_entry_id: purchase.id, product_id: line.product_id, accounting_created: true, notification_created: Boolean(message) }, notes: "Debit note accounting entry posted" });
    return { noteId: note.id, accountingId: accountingRow.id, mediaId, notificationBoardId: board?.id || null, productId: line.product_id || null };
  };

  const createAlterationRequest = (productId?: string) => {
    const product = products.find((p) => p.id === productId) || products[0];
    if (!product) return null;
    const created_at = new Date().toISOString();
    const mediaId = addPhotoEvidence({ product_id: product.id, purpose: "alteration", uploaded_by: activeUser.id });
    const req: T.AlterationRequest = { id: id("alt"), sale_id: saleEntries[0]?.id || null, product_id: product.id, customer_id: interactions.find((i) => i.product_id === product.id)?.customer_id || null, request_type: "fitting adjustment", instructions: "Customer alteration request. Confirm measurement before sending out.", media_id: mediaId, charging_decision: "customer_pays", status: "open", linked_production_job_id: null, created_at };
    setAlterationRequests((x) => [req, ...x]);
    logEvent({ entity_type: "alteration_request", entity_id: req.id, event_type: "alteration_request_created", actor_user_id: activeUser.id, source: "sales", raw_payload: req as unknown as Record<string, unknown>, normalized_payload: { product_id: product.id, status: req.status, charging_decision: req.charging_decision }, notes: "Alteration request linked to product/customer flow" });
    return req;
  };

  const createAlterationEntry = (input: AlterationEntryInput) => {
    const product = products.find((p) => p.id === input.product_id) || products[0];
    if (!product) return null;
    const created_at = new Date().toISOString();
    const mediaId = createWorkflowMedia(input.media, "alteration", "alteration_request", "pending", product.id);
    const req: T.AlterationRequest = {
      id: id("alt"),
      sale_id: input.sale_id || null,
      product_id: product.id,
      customer_id: input.customer_id || null,
      request_type: input.request_type || "customization",
      instructions: input.instructions,
      media_id: mediaId,
      charging_decision: input.charging_decision,
      status: "open",
      linked_production_job_id: null,
      party_grn_number: `GRN-${Date.now()}`,
      party_out_number: null,
      assigned_party_id: input.assigned_party_id || companyEntities.find((entity) => entity.entity_type === "production")?.id || null,
      created_at,
    };
    setMedia((current) => current.map((item) => item.id === mediaId ? { ...item, entity_id: req.id } : item));
    setAlterationRequests((current) => [req, ...current]);
    const board = boards.find((item) => item.company_entity_id === defaultEntity.id) || boards[0] || null;
    if (board) setBoardMessages((current) => [{ id: id("msg"), board_id: board.id, sender_user_id: activeUser.id, message_type: mediaId ? "document" : "text", text: `Alteration/customization request: ${product.title} · ${req.instructions} · ${req.party_grn_number}`, media_id: mediaId, linked_product_id: product.id, created_at }, ...current]);
    queuePrint({ document_type: "alteration_request", document_id: req.id, printable_url: `/print/alteration-request/${req.id}`, copies: 1, notes: "Alteration request ready to print" });
    logEvent({ entity_type: "alteration_request", entity_id: req.id, event_type: "alteration_request_posted", actor_user_id: activeUser.id, source: "sales_alteration", raw_payload: req as unknown as Record<string, unknown>, normalized_payload: { sale_id: req.sale_id, product_id: product.id, party_grn_number: req.party_grn_number }, notes: "Alteration/customization request posted with party GRN tracking" });
    return { alterationId: req.id, grnNumber: req.party_grn_number, printUrl: `/print/alteration-request/${req.id}` };
  };

  const normalizeCustomerPhone = (phone?: string | null) => String(phone || "").replace(/[^\d+]/g, "").trim();

  const customerPassportForCustomer = (customerId?: string | null) => customerId ? customerPassports.find((passport) => passport.customer_id === customerId) || null : null;

  const getCustomerPassport = (passportId?: string | null) => {
    if (!passportId) return null;
    return customerPassports.find((passport) => passport.id === passportId || passport.customer_id === passportId) || null;
  };

  const createCustomer = (input: CustomerPassportInput) => {
    const created_at = new Date().toISOString();
    const cleanPhone = normalizeCustomerPhone(input.phone);
    const cleanName = String(input.name || "").trim();
    if (!cleanName && !cleanPhone) return null;
    const existingCustomer = cleanPhone ? parties.find((party) => party.party_type === "customer" && normalizeCustomerPhone(party.phone) === cleanPhone) : null;
    const existingPassport = existingCustomer ? customerPassportForCustomer(existingCustomer.id) : null;
    if (existingCustomer && existingPassport) return { customer: existingCustomer, passport: existingPassport };
    const customer: T.ExternalParty = existingCustomer || {
      id: id("cust"),
      name: cleanName || "Walk-in customer",
      party_type: "customer",
      phone: cleanPhone || null,
      location: null,
      notes: input.notes || "",
      created_at,
    };
    const passport: T.CustomerPassport = {
      id: id("cp"),
      customer_id: customer.id,
      business_group_id: businessGroup.id,
      display_name: customer.name,
      primary_phone: customer.phone || null,
      status: input.status || (customer.phone ? "active" : "walk_in"),
      otp_verified_at: null,
      preferred_budget_min: null,
      preferred_budget_max: null,
      preferred_categories: [],
      preferred_colours: [],
      preferred_fabrics: [],
      preferred_occasions: [],
      fit_notes: null,
      style_notes: null,
      internal_notes: input.notes || null,
      created_at,
      updated_at: created_at,
    };
    if (!existingCustomer) {
      setParties((current) => [customer, ...current]);
      setPersonProfiles((current) => [{
        id: id("person"),
        linked_user_id: null,
        linked_external_party_id: customer.id,
        business_group_id: businessGroup.id,
        name: customer.name,
        photo_url: personAvatar(customer.name),
        phone: customer.phone || null,
        role_label: "customer",
        role_category: "salesperson",
        entity_id: defaultEntity.id,
        access_level: "relationship_record",
        status: "active",
        joined_or_added_date: businessDateOf(created_at),
        notes: customer.notes,
        payment_terms: null,
        metadata: { source: "customer_passport" },
        created_at,
        updated_at: created_at,
      }, ...current]);
    }
    setCustomerPassports((current) => [passport, ...current]);
    const authPhone = customer.phone;
    if (authPhone) setCustomerAuthIdentities((current) => [{
      id: id("cauth"),
      customer_id: customer.id,
      phone: authPhone,
      otp_verified_at: null,
      auth_provider_user_id: null,
      created_at,
    }, ...current]);
    logEvent({ entity_type: "customer_passport", entity_id: passport.id, event_type: "customer_passport_created", actor_user_id: activeUser.id, source: "sales_customer", raw_payload: { customer, passport }, normalized_payload: { customer_id: customer.id, customer_passport_id: passport.id, status: passport.status }, notes: "Customer Passport created" });
    return { customer, passport };
  };

  const getOrCreateCustomerPassport = (customerId?: string | null) => {
    const existing = customerPassportForCustomer(customerId);
    if (existing) return existing;
    const customer = parties.find((party) => party.id === customerId && party.party_type === "customer");
    if (!customer) return null;
    return createCustomer({ name: customer.name, phone: customer.phone, status: "active", notes: customer.notes })?.passport || null;
  };

  const updateCustomerPassport = (passportId: string, input: CustomerPassportUpdateInput) => {
    const passport = getCustomerPassport(passportId);
    if (!passport) return null;
    const updated: T.CustomerPassport = { ...passport, ...input, updated_at: new Date().toISOString() };
    setCustomerPassports((current) => current.map((item) => item.id === passport.id ? updated : item));
    if (input.display_name || input.primary_phone) {
      setParties((current) => current.map((party) => party.id === passport.customer_id ? { ...party, name: input.display_name || party.name, phone: input.primary_phone ?? party.phone } : party));
    }
    logEvent({ entity_type: "customer_passport", entity_id: passport.id, event_type: "customer_passport_updated", actor_user_id: activeUser.id, source: "sales_customer", raw_payload: input as Record<string, unknown>, normalized_payload: { customer_id: passport.customer_id }, notes: "Customer Passport updated" });
    return updated;
  };

  const addCustomerPreference = (customerPassportId: string, preference_type: string, preference_value: string, source: T.CustomerPreferenceSource = "salesperson") => {
    if (!customerPassports.some((passport) => passport.id === customerPassportId) || !preference_value.trim()) return null;
    const preference: T.CustomerPreference = { id: id("pref"), customer_passport_id: customerPassportId, preference_type, preference_value: preference_value.trim(), source, confidence: source === "inferred" ? 0.7 : 1, created_at: new Date().toISOString() };
    setCustomerPreferences((current) => [preference, ...current]);
    logEvent({ entity_type: "customer_preference", entity_id: preference.id, event_type: "customer_preference_added", actor_user_id: activeUser.id, source: "sales_customer", raw_payload: preference as unknown as Record<string, unknown>, normalized_payload: { customer_passport_id: customerPassportId, preference_type, preference_value }, notes: "Customer preference added" });
    return preference;
  };

  const inferPreferenceFromInteraction = (passportId: string | null | undefined, productId: string, interactionType: T.InteractionType) => {
    if (!passportId || !["liked", "asked_similar", "shortlisted", "carted"].includes(interactionType)) return;
    const product = products.find((item) => item.id === productId);
    if (!product) return;
    const candidates = [
      ["category", product.category],
      ["colour", product.color_note],
      ["budget", product.price_band],
    ] as const;
    candidates.forEach(([type, value]) => {
      if (value && !customerPreferences.some((pref) => pref.customer_passport_id === passportId && pref.preference_type === type && pref.preference_value === value)) {
        addCustomerPreference(passportId, type, value, "inferred");
      }
    });
  };

  const recordCustomerInteraction = (input: CustomerInteractionInput) => {
    const product = products.find((item) => item.id === input.product_id);
    if (!product) return null;
    const passport = getCustomerPassport(input.customer_passport_id);
    if (!passport && ["liked", "rejected", "asked_similar", "shortlisted", "carted", "removed_from_cart"].includes(input.interaction_type)) return null;
    const created_at = new Date().toISOString();
    const version = getCurrentProductVersion(product.id);
    const interaction: T.CustomerInteraction = {
      id: id("ci"),
      customer_id: passport?.customer_id || null,
      customer_passport_id: passport?.id || null,
      product_id: product.id,
      product_version_id: version?.id || null,
      salesperson_id: activeUser.id,
      interaction_type: input.interaction_type,
      reason: input.reason || null,
      occasion: input.occasion || null,
      notes: input.notes || null,
      linked_cart_id: input.linked_cart_id || null,
      linked_sale_id: input.linked_sale_id || null,
      created_at,
    };
    setInteractions((current) => [interaction, ...current]);
    inferPreferenceFromInteraction(passport?.id, product.id, input.interaction_type);
    const eventType = input.interaction_type === "shown" ? "product_shown" : input.interaction_type === "liked" ? "product_liked" : input.interaction_type === "rejected" ? "product_rejected" : input.interaction_type === "asked_similar" ? "asked_similar_recorded" : "customer_interaction_recorded";
    logEvent({ entity_type: "customer_interaction", entity_id: interaction.id, event_type: eventType, actor_user_id: activeUser.id, source: "sales_workspace", raw_payload: interaction as unknown as Record<string, unknown>, normalized_payload: { customer_passport_id: interaction.customer_passport_id || null, product_id: product.id, interaction_type: input.interaction_type }, notes: `Customer ${input.interaction_type}` });
    emitOperationalEvent({
      eventType: interactionEventType(input.interaction_type),
      title: `Customer ${input.interaction_type} recorded`,
      linkedRecords: {
        linked_product_passport_id: product.id,
        linked_product_version_id: version?.id || null,
        linked_customer_passport_id: passport?.id || null,
        linked_cart_id: input.linked_cart_id || null,
        linked_sale_id: input.linked_sale_id || null,
      },
      source: "sales_workspace",
      afterState: { interaction_type: input.interaction_type, reason: input.reason || null },
    });
    return interaction;
  };

  const getActiveCustomerCart = (customerPassportId?: string | null) => {
    if (!customerPassportId) return null;
    return customerCarts.find((cart) => cart.customer_passport_id === customerPassportId && cart.status === "active") || null;
  };

  const addProductToCustomerCartForPassport = (passport: T.CustomerPassport, productId: string) => {
    const product = products.find((item) => item.id === productId);
    if (!passport || !product) return null;
    const created_at = new Date().toISOString();
    setCustomerPassports((current) => current.some((item) => item.id === passport.id) ? current : [passport, ...current]);
    const existingCart = getActiveCustomerCart(passport.id);
    const cart: T.CustomerCart = existingCart || { id: id("cart"), customer_passport_id: passport.id, status: "active", created_at, updated_at: created_at };
    const version = getCurrentProductVersion(product.id);
    const existingItem = customerCartItems.find((item) => item.customer_cart_id === cart.id && item.product_passport_id === product.id && item.status === "active");
    if (!existingCart) setCustomerCarts((current) => [cart, ...current]);
    else setCustomerCarts((current) => current.map((item) => item.id === cart.id ? { ...item, updated_at: created_at } : item));
    if (existingItem) return { cart, item: existingItem, interaction: null };
    const cartItem: T.CustomerCartItem = {
      id: id("cartitem"),
      customer_cart_id: cart.id,
      product_passport_id: product.id,
      product_version_id: version?.id || null,
      status: "active",
      added_by: "salesperson",
      created_at,
    };
    setCustomerCartItems((current) => [cartItem, ...current]);
    const interaction: T.CustomerInteraction = { id: id("ci"), customer_id: passport.customer_id, customer_passport_id: passport.id, product_id: product.id, product_version_id: version?.id || null, salesperson_id: activeUser.id, interaction_type: "carted", notes: "Added to internal cart / shortlist.", created_at };
    setInteractions((current) => [interaction, ...current]);
    inferPreferenceFromInteraction(passport.id, product.id, "carted");
    logEvent({ entity_type: "customer_cart_item", entity_id: cartItem.id, event_type: "customer_cart_item_added", actor_user_id: activeUser.id, source: "sales_workspace", raw_payload: { cart, cartItem }, normalized_payload: { customer_passport_id: passport.id, product_id: product.id }, notes: "Product added to customer cart / shortlist" });
    return { cart, item: cartItem, interaction };
  };

  const addProductToCustomerCart = (customerPassportId: string, productId: string) => {
    const passport = getCustomerPassport(customerPassportId);
    if (!passport) return null;
    return addProductToCustomerCartForPassport(passport, productId);
  };

  const removeProductFromCustomerCart = (customerPassportId: string, productId: string) => {
    const passport = getCustomerPassport(customerPassportId);
    if (!passport) return null;
    const cart = getActiveCustomerCart(passport.id);
    if (!cart) return null;
    const existingItem = customerCartItems.find((item) => item.customer_cart_id === cart.id && item.product_passport_id === productId && item.status === "active");
    if (!existingItem) return null;
    const updated: T.CustomerCartItem = { ...existingItem, status: "removed" };
    const updated_at = new Date().toISOString();
    setCustomerCartItems((current) => current.map((item) => item.id === existingItem.id ? updated : item));
    setCustomerCarts((current) => current.map((item) => item.id === cart.id ? { ...item, updated_at } : item));
    const interaction = recordCustomerInteraction({ customer_passport_id: passport.id, product_id: productId, interaction_type: "removed_from_cart", notes: "Removed from internal cart / shortlist." });
    logEvent({ entity_type: "customer_cart_item", entity_id: existingItem.id, event_type: "customer_cart_item_removed", actor_user_id: activeUser.id, source: "sales_workspace", raw_payload: updated as unknown as Record<string, unknown>, normalized_payload: { customer_passport_id: passport.id, product_id: productId }, notes: "Product removed from customer cart / shortlist" });
    return { cart, item: updated, interaction };
  };

  const currentSellingPrice = (productId: string) => {
    const unit = inventoryUnits.find((item) => item.product_id === productId);
    return unit?.selling_price || Number(products.find((product) => product.id === productId)?.price_band.match(/\d+/)?.[0] || 0) * 1000 || 10000;
  };

  const recordPassportSale = (input: PassportSaleInput) => {
    const product = products.find((item) => item.id === input.product_id);
    if (!product || input.sale_price <= 0) return null;
    const passport = getCustomerPassport(input.customer_passport_id) || createCustomer({ name: "Walk-in customer", status: "walk_in" })?.passport || null;
    if (!passport) return null;
    const customer = parties.find((party) => party.id === passport.customer_id) || null;
    const created_at = new Date().toISOString();
    const version = getCurrentProductVersion(product.id);
    const taxable = Math.max(0, input.sale_price - input.discount);
    const tax = Math.round(taxable * 0.05 * 100) / 100;
    const total = Math.round((taxable + tax) * 100) / 100;
    const sale: T.SaleEntry = {
      id: id("sale"),
      company_entity_id: product.current_entity_id || retailEntity.id,
      customer_id: passport.customer_id,
      customer_passport_id: passport.id,
      salesperson_id: activeUser.id,
      invoice_number: `SALE-${Date.now()}`,
      sale_date: businessDateOf(created_at),
      subtotal: input.sale_price,
      discount_total: input.discount,
      tax_total: tax,
      total,
      status: input.payment_status === "pending_payment" ? "draft" : "confirmed",
      discount_approval_status: input.discount > 0 ? "requested" : "not_required",
      created_at,
      sale_channel: "retail",
      customer_name: passport.display_name,
      customer_phone: passport.primary_phone || customer?.phone || null,
      occasion: input.occasion || null,
      payment_amount: input.payment_status === "pending_payment" ? 0 : total,
      payment_mode: input.payment_status === "pending_payment" ? "pending" : "cash",
    };
    const line: T.SaleLineItem = { id: id("sl"), sale_entry_id: sale.id, product_id: product.id, quantity: 1, selling_price: input.sale_price, discount: input.discount, hsn_code: "6214", gst_rate: 5, line_total: total, item_code: getProductDisplayCode(product), unit: version?.unit || "pcs" };
    const accountingRow: T.AccountingTransaction = { id: id("acct"), company_entity_id: sale.company_entity_id, transaction_type: "sale", related_entity_type: "sale_entry", related_entity_id: sale.id, transaction_date: sale.sale_date, debit_account: passport.display_name, credit_account: "Sales", amount: total, gst_fields: { customer_passport_id: passport.id, product_id: product.id, taxable_value: taxable, tax_total: tax, total }, export_status: "not_exported", created_at };
    setSaleEntries((current) => [sale, ...current]);
    setSaleLines((current) => [line, ...current]);
    setAccounting((current) => [accountingRow, ...current]);
    setProducts((current) => current.map((item) => item.id === product.id ? { ...item, status: "sold", updated_at: created_at } : item));
    setInventoryUnits((current) => current.map((unit) => unit.product_id === product.id ? { ...unit, status: "sold" as const } : unit));
    if (version) setProductVersions((current) => [{
      ...version,
      id: id("ver"),
      version_number: getProductVersions(product.id).length + 1,
      stage: "sold",
      available_quantity: 0,
      source_version_id: version.id,
      created_at,
      created_by: activeUser.id,
      notes: `Sold to ${passport.display_name}.`,
    }, ...current]);
    setMovements((current) => [{ id: id("mov"), product_id: product.id, from_entity_id: sale.company_entity_id, to_entity_id: sale.company_entity_id, from_location_id: product.current_location_id || null, to_location_id: null, movement_type: "sale", quantity: 1, reason: `Sale ${sale.invoice_number}`, authorized_by: activeUser.id, related_document_id: sale.id, created_at }, ...current]);
    const interaction: T.CustomerInteraction = { id: id("ci"), customer_id: passport.customer_id, customer_passport_id: passport.id, product_id: product.id, product_version_id: version?.id || null, salesperson_id: activeUser.id, interaction_type: "sold", occasion: input.occasion || null, notes: `Sold for Rs ${total.toLocaleString("en-IN")}`, created_at };
    setInteractions((current) => [interaction, ...current]);
    logEvent({ entity_type: "sale_entry", entity_id: sale.id, event_type: "sale_recorded", actor_user_id: activeUser.id, source: "sales_workspace", raw_payload: { sale, line, interaction, accounting: accountingRow }, normalized_payload: { customer_passport_id: passport.id, product_id: product.id, product_version_id: version?.id || null, total }, notes: "Sale recorded from Sales workspace" });
    return { sale, line, interaction };
  };

  const createDiscountRequest = (input: DiscountRequestInput) => {
    const product = products.find((item) => item.id === input.product_id);
    if (!product || input.requested_price <= 0 || !input.reason.trim()) return null;
    const originalPrice = currentSellingPrice(product.id);
    const created_at = new Date().toISOString();
    const passport = getCustomerPassport(input.customer_passport_id);
    const request: T.DiscountRequest = {
      id: id("disc"),
      product_id: product.id,
      product_version_id: getCurrentProductVersion(product.id)?.id || null,
      customer_id: passport?.customer_id || null,
      customer_passport_id: passport?.id || null,
      salesperson_id: activeUser.id,
      original_price: originalPrice,
      requested_price: input.requested_price,
      discount_percent: originalPrice ? Math.round(((originalPrice - input.requested_price) / originalPrice) * 10000) / 100 : 0,
      reason: input.reason.trim(),
      status: "pending",
      approved_by: null,
      created_at,
      updated_at: created_at,
    };
    setDiscountRequests((current) => [request, ...current]);
    logEvent({ entity_type: "discount_request", entity_id: request.id, event_type: "discount_approval_requested", actor_user_id: activeUser.id, source: "sales_workspace", raw_payload: request as unknown as Record<string, unknown>, normalized_payload: { product_id: product.id, customer_passport_id: request.customer_passport_id, status: request.status }, notes: "Discount approval requested" });
    return request;
  };

  const decideDiscountRequest = (discountRequestId: string, status: T.DiscountRequestStatus) => {
    const request = discountRequests.find((item) => item.id === discountRequestId);
    if (!request) return null;
    const updated: T.DiscountRequest = { ...request, status, approved_by: activeUser.id, updated_at: new Date().toISOString() };
    setDiscountRequests((current) => current.map((item) => item.id === request.id ? updated : item));
    logEvent({ entity_type: "discount_request", entity_id: request.id, event_type: status === "approved" ? "discount_approved" : "discount_rejected", actor_user_id: activeUser.id, source: "sales_workspace", raw_payload: updated as unknown as Record<string, unknown>, normalized_payload: { status }, notes: `Discount ${status}` });
    return updated;
  };

  const createPassportAlteration = (input: PassportAlterationInput) => {
    const passport = getCustomerPassport(input.customer_passport_id);
    const product = products.find((item) => item.id === input.product_id);
    if (!product || !input.instructions.trim()) return null;
    const created_at = new Date().toISOString();
    const alteration: T.AlterationRequest = { id: id("alt"), sale_id: input.sale_id || null, product_id: product.id, customer_id: passport?.customer_id || null, customer_passport_id: passport?.id || null, request_type: "alteration", instructions: input.instructions.trim(), media_id: null, charging_decision: input.charging_decision, status: "requested", linked_production_job_id: null, created_at };
    setAlterationRequests((current) => [alteration, ...current]);
    logEvent({ entity_type: "alteration_request", entity_id: alteration.id, event_type: "alteration_request_created", actor_user_id: activeUser.id, source: "sales_workspace", raw_payload: alteration as unknown as Record<string, unknown>, normalized_payload: { customer_passport_id: alteration.customer_passport_id || null, product_id: product.id }, notes: "Alteration request created from Sales workspace" });
    return alteration;
  };

  const createPassportSalesReturn = (input: PassportSalesReturnInput) => {
    const sale = saleEntries.find((entry) => entry.id === input.sale_id);
    const product = products.find((item) => item.id === input.product_id);
    if (!sale || !product || !input.reason.trim()) return null;
    const created_at = new Date().toISOString();
    const passport = getCustomerPassport(input.customer_passport_id || sale.customer_passport_id);
    const ret: T.SalesReturn = { id: id("sret"), sale_id: sale.id, product_id: product.id, customer_id: passport?.customer_id || sale.customer_id || null, customer_passport_id: passport?.id || null, reason: input.reason.trim(), condition: input.inventory_status_after_return, refund_amount: sale.total, status: "posted", created_at };
    setSalesReturns((current) => [ret, ...current]);
    setSaleEntries((current) => current.map((entry) => entry.id === sale.id ? { ...entry, status: "returned" } : entry));
    setProducts((current) => current.map((item) => item.id === product.id ? { ...item, status: input.inventory_status_after_return === "Damaged" ? "damaged" : "returned", updated_at: created_at } : item));
    setMovements((current) => [{ id: id("mov"), product_id: product.id, from_entity_id: sale.company_entity_id, to_entity_id: sale.company_entity_id, from_location_id: null, to_location_id: product.current_location_id || defaultStockLocation.id, movement_type: "return", quantity: 1, reason: `Sales return: ${input.reason}`, authorized_by: activeUser.id, related_document_id: ret.id, created_at }, ...current]);
    logEvent({ entity_type: "sales_return", entity_id: ret.id, event_type: "sales_return_created", actor_user_id: activeUser.id, source: "sales_workspace", raw_payload: ret as unknown as Record<string, unknown>, normalized_payload: { customer_passport_id: ret.customer_passport_id || null, product_id: product.id, inventory_status_after_return: input.inventory_status_after_return }, notes: "Sales return created from Sales workspace" });
    return ret;
  };

  const startCustomerOtpLogin = (phone: string) => {
    const cleanPhone = normalizeCustomerPhone(phone);
    if (!cleanPhone) return { configured: false, error: "Phone is required." };
    logEvent({ entity_type: "customer_auth", entity_id: cleanPhone, event_type: "customer_otp_requested", actor_user_id: activeUser.id, source: "customer_portal", raw_payload: { phone: cleanPhone }, normalized_payload: { configured: false }, notes: "Customer OTP requested; provider not configured" });
    return { configured: false, error: "OTP provider is not configured." };
  };

  const verifyCustomerOtp = (phone: string) => {
    const cleanPhone = normalizeCustomerPhone(phone);
    logEvent({ entity_type: "customer_auth", entity_id: cleanPhone || null, event_type: "customer_otp_verification_unavailable", actor_user_id: activeUser.id, source: "customer_portal", raw_payload: { phone: cleanPhone }, normalized_payload: { configured: false }, notes: "Customer OTP verification unavailable without provider" });
    return { configured: false, error: "OTP provider is not configured." };
  };

  const createSaleEntry = async (input: CreateSaleEntryInput) => {
    const created_at = new Date().toISOString();
    const phone = input.customer_phone.trim();
    const saleLocation = input.location_id || defaultStockLocation.id;
    const saleEntity = locations.find(location => location.id === saleLocation)?.company_entity_id || defaultEntity.id;
    const existingCustomer = parties.find((party) => party.party_type === "customer" && (input.customer_id ? party.id === input.customer_id : Boolean(phone) && party.phone === phone));
    const customer: T.ExternalParty = existingCustomer || {
      id: id("cust"),
      name: input.customer_name || "Walk-in customer",
      party_type: "customer",
      phone,
      location: null,
      notes: [input.occasion, input.age_range, input.looking_for].filter(Boolean).join(" · "),
      created_at,
    };
    const customerPersonProfile: T.PersonProfile | null = existingCustomer ? null : {
      id: id("person"),
      linked_user_id: null,
      linked_external_party_id: customer.id,
      business_group_id: businessGroup.id,
      name: customer.name,
      photo_url: personAvatar(customer.name),
      phone: customer.phone || null,
      role_label: "customer",
      role_category: "salesperson",
      entity_id: saleEntries[0]?.company_entity_id || defaultEntity.id,
      access_level: "relationship_record",
      status: "active",
      joined_or_added_date: businessDateOf(created_at),
      notes: customer.notes,
      payment_terms: null,
      metadata: { source: "sale_entry", occasion: input.occasion || null },
      created_at,
      updated_at: created_at,
    };
    const existingCustomerPassport = existingCustomer ? customerPassportForCustomer(existingCustomer.id) : null;
    const saleCustomerPassport: T.CustomerPassport = existingCustomerPassport || {
      id: id("cp"),
      customer_id: customer.id,
      business_group_id: businessGroup.id,
      display_name: customer.name,
      primary_phone: customer.phone || null,
      status: customer.phone ? "active" : "walk_in",
      otp_verified_at: null,
      preferred_budget_min: null,
      preferred_budget_max: null,
      preferred_categories: input.looking_for ? [input.looking_for] : [],
      preferred_colours: [],
      preferred_fabrics: [],
      preferred_occasions: input.occasion ? [input.occasion] : [],
      fit_notes: null,
      style_notes: null,
      internal_notes: customer.notes,
      created_at,
      updated_at: created_at,
    };
    const lineRows: T.SaleLineItem[] = input.lines.map((line) => {
      const product = products.find((item) => item.id === line.product_id);
      const taxable = Math.max(0, line.quantity * line.rate - line.discount);
      const tax = Math.round(((taxable * Number(line.gst_rate ?? 5)) / 100) * 100) / 100;
      return { id: id("sl"), sale_entry_id: "pending", product_id: line.product_id, quantity: line.quantity, selling_price: line.rate, discount: line.discount, hsn_code: line.hsn_code || "6214", gst_rate: line.gst_rate ?? 5, line_total: Math.round((taxable + tax) * 100) / 100, item_code: product?.id || line.product_id, unit: "pcs" };
    });
    const subtotal = Math.round(lineRows.reduce((sum, line) => sum + line.quantity * line.selling_price, 0) * 100) / 100;
    const discountTotal = Math.round(lineRows.reduce((sum, line) => sum + line.discount, 0) * 100) / 100;
    const lineTotal = Math.round(lineRows.reduce((sum, line) => sum + line.line_total, 0) * 100) / 100;
    const adjustment = input.voucher_adjustments;
    const total = Math.round((lineTotal + (adjustment ? adjustment.charges + Number(adjustment.tax || 0) + adjustment.round + adjustment.tcs - adjustment.tds : 0)) * 100) / 100;
    const taxTotal = Math.round((lineTotal - subtotal + discountTotal + Number(adjustment?.tax || 0)) * 100) / 100;
    // Reject sale lines that exceed available on-hand stock before mutating.
    for (const line of lineRows) {
      const available = inventoryUnits
        .filter((unit) => unit.product_id === line.product_id && unit.location_id === saleLocation && ["in_stock", "reserved"].includes(unit.status))
        .reduce((sum, unit) => sum + Math.max(0, Number(unit.quantity) || 0), 0);
      if (line.quantity > available) {
        throw new Error(`Insufficient stock for sale: need ${line.quantity}, available ${available} (${line.product_id}).`);
      }
    }

    if (usesOperationalBackend()) {
      const commit = await commitOperationalMutation({
        operation: "sale",
        idempotencyKey: (input as { idempotency_key?: string }).idempotency_key || newIdempotencyKey("sale", `${customer.phone || customer.name}:${total}:${lineRows.map((l) => l.product_id).join(",")}`),
        payload: {
          company_entity_id: saleEntity,
          customer_name: customer.name,
          invoice_number: `SALE-${Date.now()}`,
          sale_date: input.sale_date || businessDateOf(created_at),
          total,
          default_location_id: saleLocation,
          lines: lineRows.map((line) => ({
            product_id: line.product_id,
            quantity: line.quantity,
            rate: line.selling_price,
            discount: line.discount,
            line_total: line.line_total,
            location_id: saleLocation,
          })),
        },
        claimedBusinessId: claimedOperationalBusinessId(),
      });
      await refreshOperationalFromServer();
      if (!existingCustomer) {
        setParties((current) => [customer, ...current]);
        if (customerPersonProfile) setPersonProfiles((current) => [customerPersonProfile, ...current]);
      }
      if (!existingCustomerPassport) setCustomerPassports((current) => [saleCustomerPassport, ...current]);
      const saleId = String(commit.result?.saleId || id("sale"));
      const invoiceNumber = String(commit.result?.invoiceNumber || `SALE-${Date.now()}`);
      const printItem = queuePrint({ document_type: "sale_invoice", document_id: saleId, printable_url: `/print/sale-invoice/${saleId}`, copies: 1, notes: "Sale invoice ready to print/share" });
      logEvent({ entity_type: "sale_entry", entity_id: saleId, event_type: "sale_recorded", actor_user_id: activeUser.id, source: "sales_entry", raw_payload: { backend: true, result: commit.result }, normalized_payload: { customer_id: customer.id, total, backend_committed: true }, notes: "Sale committed to operational backend" });
      return { saleId, invoiceNumber, accountingId: null, paymentAccountingId: null, printQueueId: printItem.id, customerId: customer.id, alterationId: null };
    }

    if (!existingCustomer) {
      setParties((current) => [customer, ...current]);
      if (customerPersonProfile) setPersonProfiles((current) => [customerPersonProfile, ...current]);
    }
    if (!existingCustomerPassport) setCustomerPassports((current) => [saleCustomerPassport, ...current]);
    const mediaId = createWorkflowMedia(input.note_media, "customer_fitting", "sale_entry", "pending", lineRows[0]?.product_id);
    const sale: T.SaleEntry = { id: id("sale"), company_entity_id: saleEntity, customer_id: customer.id, customer_passport_id: saleCustomerPassport.id, salesperson_id: activeUser.id, invoice_number: `SALE-${Date.now()}`, sale_date: input.sale_date || businessDateOf(created_at), subtotal, discount_total: discountTotal, tax_total: taxTotal, total, status: "confirmed", discount_approval_status: discountTotal > 0 ? "requested" : "not_required", discount_approved_by: null, discount_approved_at: null, created_at, sale_channel: input.sale_channel, customer_name: customer.name, customer_phone: customer.phone, occasion: input.occasion || null, age_range: input.age_range || null, looking_for: input.looking_for || null, notes: input.notes || null, source_media_id: mediaId, payment_amount: input.payment_amount, payment_mode: input.payment_mode, e_invoice_required: true, e_way_bill_required: total > 50000 && input.transport_mode !== "hand", accounting_id: null };
    lineRows.forEach((line) => { line.sale_entry_id = sale.id; });
    const accountingSale: T.AccountingTransaction = { id: id("acct"), company_entity_id: sale.company_entity_id, transaction_type: "sale", related_entity_type: "sale_entry", related_entity_id: sale.id, transaction_date: sale.sale_date, debit_account: customer.name, credit_account: "Sales", amount: total, gst_fields: { taxable_value: subtotal - discountTotal + Number(adjustment?.charges || 0), tax_total: taxTotal, total, e_invoice_required: true, e_way_bill_required: sale.e_way_bill_required, channel: input.sale_channel, line_count: lineRows.length }, export_status: "not_exported", created_at };
    const paymentRow: T.AccountingTransaction | null = input.payment_amount > 0 ? { id: id("acct"), company_entity_id: sale.company_entity_id, transaction_type: "payment", related_entity_type: "sale_entry", related_entity_id: sale.id, transaction_date: sale.sale_date, debit_account: input.payment_mode || "Cash/Bank", credit_account: customer.name, amount: input.payment_amount, gst_fields: { payment_mode: input.payment_mode, sale_total: total, balance: total - input.payment_amount }, export_status: "not_exported", created_at } : null;
    sale.accounting_id = accountingSale.id;
    const board = boards.find((item) => item.external_party_id === customer.id) || boards.find((item) => item.company_entity_id === sale.company_entity_id) || boards[0] || null;
    const message: T.BoardMessage | null = board ? { id: id("msg"), board_id: board.id, sender_user_id: activeUser.id, message_type: mediaId ? "document" : "text", text: `Sale recorded: ${sale.invoice_number} · ${customer.name} · ${lineRows.length} item(s) · Rs ${total.toLocaleString("en-IN")} · paid Rs ${input.payment_amount.toLocaleString("en-IN")}`, media_id: mediaId, linked_product_id: lineRows[0]?.product_id || null, created_at } : null;
    sale.board_message_id = message?.id || null;
    setMedia((current) => current.map((item) => item.id === mediaId ? { ...item, entity_id: sale.id } : item));
    setSaleEntries((current) => [sale, ...current]);
    setSaleLines((current) => [...lineRows, ...current]);
    setAccounting((current) => [accountingSale, ...(paymentRow ? [paymentRow] : []), ...current]);
    const soldQtyByProduct = new Map<string, number>();
    for (const line of lineRows) {
      soldQtyByProduct.set(line.product_id, (soldQtyByProduct.get(line.product_id) || 0) + (Number(line.quantity) || 0));
    }
    const nextUnits = applySale(
      inventoryUnits.filter(unit => unit.location_id === saleLocation) as InventoryUnitLike[],
      lineRows.map((line) => ({ productId: line.product_id, quantity: line.quantity })),
    ) as T.InventoryUnit[];
    nextUnits.push(...inventoryUnits.filter(unit => unit.location_id !== saleLocation));
    setInventoryUnits(nextUnits);
    setProducts((current) => current.map((product) => {
      if (!soldQtyByProduct.has(product.id)) return product;
      const stillOnHand = nextUnits
        .filter((unit) => unit.product_id === product.id && ["in_stock", "reserved"].includes(unit.status))
        .reduce((sum, unit) => sum + Math.max(0, Number(unit.quantity) || 0), 0);
      return { ...product, status: stillOnHand <= 0 ? "sold" : product.status, updated_at: created_at };
    }));
    const soldVersions: T.ProductVersion[] = lineRows
      .map((line): T.ProductVersion | null => {
        const currentVersion = getCurrentProductVersion(line.product_id);
        if (!currentVersion) return null;
        const sourceVersions = getProductVersions(line.product_id);
        const soldVersion: T.ProductVersion = {
          ...currentVersion,
          id: id("ver"),
          version_number: sourceVersions.length + 1,
          stage: "sold" as const,
          quantity: line.quantity,
          available_quantity: 0,
          created_at,
          created_by: activeUser.id,
          source_version_id: currentVersion.id,
          linked_job_issue_id: null,
          linked_job_receive_id: null,
          notes: `Sold on ${sale.invoice_number}.`,
        };
        return soldVersion;
      })
      .filter((version): version is T.ProductVersion => version !== null);
    if (soldVersions.length) setProductVersions((current) => [...soldVersions, ...current]);
    setMovements((current) => [...lineRows.map((line) => ({ id: id("mov"), product_id: line.product_id, from_entity_id: sale.company_entity_id, to_entity_id: sale.company_entity_id, from_location_id: saleLocation, to_location_id: null, movement_type: "sale" as const, quantity: line.quantity, reason: `Sale ${sale.invoice_number}`, authorized_by: activeUser.id, related_document_id: sale.id, created_at })), ...current]);
    setInteractions((current) => [...lineRows.map((line) => ({ id: id("ci"), customer_id: customer.id, customer_passport_id: saleCustomerPassport.id, product_id: line.product_id, product_version_id: getCurrentProductVersion(line.product_id)?.id || null, salesperson_id: activeUser.id, interaction_type: "sold" as const, occasion: input.occasion || null, notes: input.notes || null, created_at })), ...current]);
    if (message) setBoardMessages((current) => [message, ...current]);
    const printItem = queuePrint({ document_type: "sale_invoice", document_id: sale.id, printable_url: `/print/sale-invoice/${sale.id}`, copies: 1, notes: "Sale invoice ready to print/share" });
    let alterationResult: ReturnType<typeof createAlterationEntry> | null = null;
    if (input.alteration_requested && lineRows[0]) alterationResult = createAlterationEntry({ sale_id: sale.id, product_id: lineRows[0].product_id, customer_id: customer.id, instructions: input.alteration_notes || input.notes || "Customer customization request", request_type: "customization", charging_decision: "customer_pays", media: input.note_media });
    logEvent({ entity_type: "sale_entry", entity_id: sale.id, event_type: "sale_recorded", actor_user_id: activeUser.id, source: "sales_entry", raw_payload: { sale, lines: lineRows, payment: paymentRow, notification: message, alteration: alterationResult, customer_person_profile: customerPersonProfile }, normalized_payload: { customer_id: customer.id, person_profile_id: customerPersonProfile?.id || personForParty(customer.id)?.id || null, total, paid: input.payment_amount, e_invoice_required: true, e_way_bill_required: sale.e_way_bill_required, print_queued: true }, notes: "Sale entry, payment, customer session, and invoice queue created" });
    return { saleId: sale.id, invoiceNumber: sale.invoice_number, accountingId: accountingSale.id, paymentAccountingId: paymentRow?.id || null, printQueueId: printItem.id, customerId: customer.id, alterationId: alterationResult?.alterationId || null };
  };

  const updateDiscountApproval = (saleId: string, status: "approved" | "rejected") => {
    const sale = saleEntries.find((entry) => entry.id === saleId);
    if (!sale) return null;
    const decidedAt = new Date().toISOString();
    const updated: T.SaleEntry = {
      ...sale,
      discount_approval_status: status,
      discount_approved_by: activeUser.id,
      discount_approved_at: decidedAt,
    };
    setSaleEntries((current) => current.map((entry) => entry.id === saleId ? updated : entry));
    logEvent({
      entity_type: "sale_entry",
      entity_id: saleId,
      event_type: status === "approved" ? "discount_approved" : "discount_rejected",
      actor_user_id: activeUser.id,
      source: "sales_discount",
      raw_payload: { sale_id: saleId, previous_status: sale.discount_approval_status || "requested" },
      normalized_payload: { discount_approval_status: status, decided_at: decidedAt },
      notes: status === "approved" ? "Discount approved" : "Discount rejected",
    });
    return updated;
  };

  const createSalesReturnEntry = async (input: SalesReturnEntryInput) => {
    const created_at = new Date().toISOString();
    const sale = saleEntries.find((entry) => entry.id === input.sale_id);
    const product = products.find((item) => item.id === input.product_id);
    if (!sale || !product) return null;
    const originalLine = saleLines.find((line) => line.sale_entry_id === sale.id && line.product_id === product.id);
    if (!originalLine) throw new Error("This item is not on the selected sale.");
    const originalQty = Math.max(0, Number(originalLine?.quantity) || 0);
    const priorReturned = salesReturns
      .filter((ret) => ret.sale_id === sale.id && ret.product_id === product.id && ret.status === "posted")
      .reduce((sum, ret) => sum + Math.max(0, Number(ret.quantity) || 0), 0);
    const returnable = remainingReturnableQuantity(originalQty || 1, priorReturned);
    const requested = Number.isFinite(input.quantity) && (input.quantity as number) > 0 ? Number(input.quantity) : (originalQty || 1);
    if (returnable <= 0) throw new Error(`Nothing left to return on sale ${sale.invoice_number || sale.id}.`);
    if (requested > returnable) throw new Error(`Cannot return ${requested}: only ${returnable} remaining on original sale.`);
    const quantity = requested;
    const locationId = (() => {
      const candidate = input.location_id || product.current_location_id || defaultStockLocation.id;
      if (candidate && locations.some((location) => location.id === candidate)) return candidate;
      return defaultStockLocation?.id || locations[0]?.id || "";
    })();
    if (!locationId) throw new Error("Sales return requires a valid destination location.");

    if (usesOperationalBackend()) {
      const commit = await commitOperationalMutation({
        operation: "sales_return",
        idempotencyKey: (input as { idempotency_key?: string }).idempotency_key || newIdempotencyKey("sales_return", `${sale.id}:${product.id}:${quantity}`),
        payload: {
          product_id: product.id,
          location_id: locationId,
          company_entity_id: (sale.company_entity_id && companyEntities.some((e) => e.id === sale.company_entity_id))
            ? sale.company_entity_id
            : defaultEntity.id,
          quantity,
          sale_id: sale.id,
          reason: input.reason,
          condition: input.condition,
          refund_amount: input.refund_amount,
        },
        claimedBusinessId: claimedOperationalBusinessId(),
      });
      await refreshOperationalFromServer();
      const returnId = String(commit.result?.returnId || id("sret"));
      queuePrint({ document_type: "sales_return", document_id: returnId, printable_url: `/print/sales-return/${returnId}`, copies: 1, notes: "Sales return ready to print" });
      logEvent({ entity_type: "sales_return", entity_id: returnId, event_type: "sales_return_posted", actor_user_id: activeUser.id, source: "sales_returns", raw_payload: { backend: true, result: commit.result }, normalized_payload: { sale_id: sale.id, product_id: product.id, quantity, backend_committed: true }, notes: "Sales return committed to operational backend" });
      return { returnId, accountingId: null, productId: product.id };
    }

    const mediaId = createWorkflowMedia(input.media, "other", "sales_return", "pending", product.id);
    const ret: T.SalesReturn = { id: id("sret"), sale_id: sale.id, product_id: product.id, customer_id: sale.customer_id || null, reason: input.reason, condition: input.condition, refund_amount: input.refund_amount, quantity, status: "posted", source_media_id: mediaId, created_at };
    const accountingRow: T.AccountingTransaction = { id: id("acct"), company_entity_id: sale.company_entity_id, transaction_type: "return", related_entity_type: "sales_return", related_entity_id: ret.id, transaction_date: businessDateOf(created_at), debit_account: "Sales Return", credit_account: sale.customer_name || "Customer", amount: input.refund_amount, gst_fields: { original_sale_id: sale.id, product_id: product.id, reason: input.reason, condition: input.condition, original_quantity: originalQty, previously_returned: priorReturned, remaining_returnable: returnable - quantity, quantity }, export_status: "not_exported", created_at };
    ret.accounting_id = accountingRow.id;
    setMedia((current) => current.map((item) => item.id === mediaId ? { ...item, entity_id: ret.id } : item));
    setSalesReturns((current) => [ret, ...current]);
    setAccounting((current) => [accountingRow, ...current]);
    const fullyReturned = returnable - quantity <= 0 && saleLines.filter((line) => line.sale_entry_id === sale.id).every((line) => {
      if (line.product_id === product.id) return true;
      const otherPrior = salesReturns.filter((r) => r.sale_id === sale.id && r.product_id === line.product_id && r.status === "posted").reduce((s, r) => s + Math.max(0, Number(r.quantity) || 0), 0);
      return remainingReturnableQuantity(line.quantity, otherPrior) <= 0;
    });
    setSaleEntries((current) => current.map((entry) => entry.id === sale.id ? { ...entry, status: fullyReturned ? "returned" : entry.status } : entry));
    setInventoryUnits(
      (current) => applySalesReturn(current as InventoryUnitLike[], {
        productId: product.id,
        quantity,
        locationId,
        companyEntityId: sale.company_entity_id,
        sku: product.palki_sku || product.barcode || product.id,
        barcode: product.barcode || null,
        costPrice: originalLine?.selling_price ?? null,
        createdAt: created_at,
        nextId: () => id("unit"),
      }) as T.InventoryUnit[],
    );
    setProducts((current) => current.map((item) => item.id === product.id ? { ...item, status: "in_stock", updated_at: created_at } : item));
    setMovements((current) => [{ id: id("mov"), product_id: product.id, from_entity_id: sale.company_entity_id, to_entity_id: sale.company_entity_id, from_location_id: null, to_location_id: locationId, movement_type: "return", quantity, reason: `Sales return: ${input.reason}`, authorized_by: activeUser.id, related_document_id: ret.id, created_at }, ...current]);
    queuePrint({ document_type: "sales_return", document_id: ret.id, printable_url: `/print/sales-return/${ret.id}`, copies: 1, notes: "Sales return ready to print" });
    logEvent({ entity_type: "sales_return", entity_id: ret.id, event_type: "sales_return_posted", actor_user_id: activeUser.id, source: "sales_returns", raw_payload: { return: ret, accounting: accountingRow }, normalized_payload: { sale_id: sale.id, product_id: product.id, refund_amount: input.refund_amount, quantity, remaining_returnable: returnable - quantity, accounting_created: true }, notes: "Sales return posted with inventory and accounting impact" });
    return { returnId: ret.id, accountingId: accountingRow.id, productId: product.id };
  };

  const logQC = (productId: string, jobId?: string, input?: { issue_type?: string; severity?: T.QCRecord["severity"]; description?: string; responsible_person_id?: string | null }) => {
    const rec: T.QCRecord = {
      id: id("qc"),
      product_id: productId,
      production_job_id: jobId,
      issue_type: input?.issue_type || "human QC check",
      severity: input?.severity || "medium",
      description: input?.description || "Manual quality check required before payment.",
      media_id: addPhotoEvidence({ product_id: productId, purpose: "job_receive", uploaded_by: activeUser.id }),
      detected_by: activeUser.id,
      resolution_status: "open",
      resolution_notes: input?.responsible_person_id ? `Responsible person: ${input.responsible_person_id}` : null,
      created_at: new Date().toISOString(),
    };
    setQcRecords((x) => [rec, ...x]);
    logEvent({ entity_type: "qc_record", entity_id: rec.id, event_type: "correction_created", actor_user_id: activeUser.id, source: "qc", raw_payload: rec, normalized_payload: { resolution_status: "open", product_id: productId, job_id: jobId || null }, notes: "Human QC correction created" });
    return rec;
  };

  const addInteraction = (productId: string, interaction_type: T.InteractionType, reason?: string) => {
    const passport = customerPassports[0] || createCustomer({ name: "Walk-in customer", status: "walk_in" })?.passport || null;
    if (interaction_type === "sold") {
      return recordPassportSale({ customer_passport_id: passport?.id || null, product_id: productId, sale_price: currentSellingPrice(productId), discount: 0, occasion: "wedding", payment_status: "paid" })?.interaction || null;
    }
    return recordCustomerInteraction({ customer_passport_id: passport?.id || null, product_id: productId, interaction_type, reason, occasion: "wedding", notes: "Catalog quick action" });
  };

  const addBoardMessage = (boardId: string, text: string, linked_product_id?: string) => {
    const msg: T.BoardMessage = { id: id("msg"), board_id: boardId, sender_user_id: activeUser.id, message_type: "text", text, linked_product_id, created_at: new Date().toISOString() };
    setBoardMessages((x) => [msg, ...x]);
    logEvent({ entity_type: "message_board", entity_id: boardId, event_type: "board_message_added", actor_user_id: activeUser.id, source: "message_board", raw_payload: msg, normalized_payload: { linked_product_id }, notes: "Internal board message saved, not sent externally" });
  };

  const updateOrder = (orderId: string, status: T.OrderRequest["status"]) => {
    setOrders((x) => x.map((o) => o.id === orderId ? { ...o, status } : o));
    logEvent({ entity_type: "order_request", entity_id: orderId, event_type: `order_${status}`, actor_user_id: activeUser.id, source: "orders", raw_payload: { status }, normalized_payload: { status }, notes: `Order marked ${status}` });
  };

  const linkLegacy = (legacyId: string, productId: string) => {
    setLegacy((x) => x.map((l) => l.id === legacyId ? { ...l, linked_product_id: productId, enrichment_status: "partially_enriched" } : l));
    logEvent({ entity_type: "legacy_erp_record", entity_id: legacyId, event_type: "legacy_linked", actor_user_id: activeUser.id, source: "legacy_archive", raw_payload: { legacyId, productId }, normalized_payload: { enrichment_status: "partially_enriched" }, notes: "Legacy row linked but not treated as source of truth" });
  };

  const submitOperationalForm = async <T = unknown>(formKey: OperationalFormKey, payload: Record<string, unknown>) => {
    const mappedRole = mapPersonaRoleToAppRole(activeUser.role);
    const role: AppRole = isAppRole(String(mappedRole)) ? String(mappedRole) as AppRole : "viewer";
    const permissionRecord = entityAccess.find((entry) => entry.user_id === activeUser.id && entry.company_entity_id === activeEntityId);
    const actor = { id: activeUser.id, role, businessId: businessGroup.id, grants: functionGrantsFromPermissions(permissionRecord?.permissions) };
    const durablePayload = {
      ...payload,
      idempotency_key: String(payload.idempotency_key || newIdempotencyKey(formKey, `${activeUser.id}:${Date.now()}`)),
    };
    const result = await runOperationalFormPipeline<T>({ formKey, payload: durablePayload, actor }, async (handler, rawPayload) => {
      let primaryRecord: unknown = null;
      let linkedIds: Parameters<typeof emitOperationalEvent>[0]["linkedRecords"] = {};
      let linkedRecords: Record<string, unknown> = {};

      if (handler === "createPurchaseEntryFromInvoice") {
        const created = await createPurchaseEntryFromInvoice(rawPayload as unknown as CreatePurchaseEntryInput);
        primaryRecord = created;
        linkedIds = { linked_invoice_id: created.purchaseId, linked_product_passport_id: created.barcodeProductIds[0] || null };
        linkedRecords = { product_ids: created.barcodeProductIds };
      } else if (handler === "createInwardProduct") {
        const created = await createInwardProduct(rawPayload as unknown as CreateInwardProductInput);
        if (!created) throw new Error("Inward product could not be created.");
        primaryRecord = created;
        linkedIds = {
          linked_invoice_id: created.purchaseId,
          linked_product_passport_id: created.productId,
          linked_product_version_id: created.productVersionId,
          linked_inventory_movement_id: created.movementId,
          linked_item_master_id: (rawPayload.item_master_id as string) || null,
        };
      } else if (handler === "confirmPurchase") {
        const purchaseId = String(rawPayload.purchase_id || "");
        confirmPurchase(purchaseId);
        primaryRecord = purchases.find((purchase) => purchase.id === purchaseId) || { id: purchaseId };
        linkedIds = { linked_invoice_id: purchaseId };
      } else if (handler === "recordBarcodePrinted") {
        const productId = String(rawPayload.product_id || "");
        const product = products.find((entry) => entry.id === productId);
        if (!product) throw new Error("Product not found for barcode printing.");
        primaryRecord = { product_id: product.id, barcode: getProductBarcodeValue(product) };
        linkedIds = { linked_product_passport_id: product.id, linked_item_master_id: product.item_master_id || null };
      } else if (handler === "createGodownTransferEntry") {
        const created = await createGodownTransferEntry(rawPayload as unknown as GodownTransferEntryInput);
        if (!created) throw new Error("Stock transfer could not be created.");
        primaryRecord = created;
        linkedIds = { linked_product_passport_id: created.productId, linked_inventory_movement_id: created.movementId };
      } else if (handler === "createJobIssueEntry") {
        const created = await createJobIssueEntry(rawPayload as unknown as JobIssueEntryInput);
        if (!created) throw new Error("Job issue could not be created.");
        const firstLine = (rawPayload.lines as JobIssueLineInput[])[0];
        const product = firstLine ? findProductForCode(firstLine.item_code) : null;
        primaryRecord = created;
        linkedIds = { linked_product_passport_id: product?.id || null, linked_job_issue_id: created.slipId };
      } else if (handler === "createJobReceiveEntry") {
        const created = await createJobReceiveEntry(rawPayload as unknown as JobReceiveEntryInput);
        if (!created) throw new Error("Job receive could not be created.");
        primaryRecord = created;
        linkedIds = { linked_product_passport_id: created.outputProductId, linked_product_version_id: created.outputVersionId, linked_job_issue_id: String(rawPayload.issue_slip_id || "") };
      } else if (handler === "createFinishedGoodsTagging") {
        const created = createFinishedGoodsTagging(rawPayload as unknown as FinishedGoodsTaggingInput);
        if (!created) throw new Error("Finished good could not be created.");
        primaryRecord = created;
        linkedIds = { linked_product_passport_id: created.productId, linked_inventory_movement_id: created.stockUnitId };
      } else if (handler === "createPurchaseReturnEntry") {
        const created = await createPurchaseReturnEntry(rawPayload as unknown as PurchaseReturnEntryInput);
        if (!created) throw new Error("Purchase return could not be created.");
        primaryRecord = created;
        linkedIds = { linked_invoice_id: String(rawPayload.purchase_entry_id || ""), linked_product_passport_id: created.productId || null };
      } else if (handler === "logQC") {
        const jobId = String(rawPayload.job_id || "");
        const productId = String(rawPayload.product_id || jobs.find((job) => job.id === jobId)?.product_id || "");
        const created = logQC(productId, jobId, rawPayload as { issue_type?: string; severity?: T.QCRecord["severity"]; description?: string; responsible_person_id?: string | null });
        if (!created) throw new Error("QC record could not be created.");
        primaryRecord = created;
        linkedIds = { linked_product_passport_id: productId, linked_job_issue_id: jobIssueSlips.find((slip) => slip.job_id === jobId)?.id || null };
      } else if (handler === "addProductToCustomerCart") {
        const customerPassportId = String(rawPayload.customer_passport_id || "");
        const productId = String(rawPayload.product_id || "");
        const suppliedPassport = rawPayload.customer_passport as T.CustomerPassport | undefined;
        const created = suppliedPassport ? addProductToCustomerCartForPassport(suppliedPassport, productId) : addProductToCustomerCart(customerPassportId, productId);
        if (!created) throw new Error("Cart item could not be created.");
        primaryRecord = created;
        linkedIds = { linked_product_passport_id: productId, linked_customer_passport_id: customerPassportId, linked_cart_id: created.cart.id };
      } else if (handler === "createSaleEntry") {
        const created = await createSaleEntry(rawPayload as unknown as CreateSaleEntryInput);
        if (!created) throw new Error("Sale could not be created.");
        primaryRecord = created;
        const firstLine = (rawPayload.lines as CreateSaleEntryInput["lines"])[0];
        linkedIds = { linked_product_passport_id: firstLine?.product_id || null, linked_sale_id: created.saleId, linked_customer_passport_id: customerPassports.find((passport) => passport.customer_id === created.customerId)?.id || null };
      } else if (handler === "createSalesReturnEntry") {
        const created = await createSalesReturnEntry(rawPayload as unknown as SalesReturnEntryInput);
        if (!created) throw new Error("Sales return could not be created.");
        primaryRecord = created;
        linkedIds = { linked_product_passport_id: created.productId, linked_sale_id: String(rawPayload.sale_id || "") };
      } else if (handler === "prepareTaxReturn") {
        const created = prepareTaxReturn(rawPayload as unknown as TaxReturnPreparationInput);
        primaryRecord = created;
        linkedIds = {};
      } else if (handler === "createAlterationEntry") {
        const created = createAlterationEntry(rawPayload as unknown as AlterationEntryInput);
        if (!created) throw new Error("Alteration could not be created.");
        primaryRecord = created;
        linkedIds = { linked_product_passport_id: String(rawPayload.product_id || ""), linked_sale_id: String(rawPayload.sale_id || "") || null };
      } else if (handler === "updateItemMaster") {
        const itemMasterId = String(rawPayload.item_master_id || "");
        const created = updateItemMaster(itemMasterId, rawPayload.patch as Parameters<typeof updateItemMaster>[1]);
        if (!created) throw new Error("Item Master could not be updated.");
        primaryRecord = created;
        linkedIds = { linked_item_master_id: itemMasterId };
      } else if (handler === "createItemReorderRequest") {
        const itemMasterId = String(rawPayload.item_master_id || "");
        const created = createItemReorderRequest(itemMasterId, rawPayload.requested_quantity == null ? null : Number(rawPayload.requested_quantity));
        if (!created) throw new Error("Reorder task could not be created.");
        primaryRecord = created;
        linkedIds = { linked_item_master_id: itemMasterId, linked_task_id: created.id, linked_supplier_id: created.linked_supplier_id || null };
      } else {
        throw new Error(`No operational handler is registered for ${handler}.`);
      }
      return { primaryRecord: primaryRecord as T, linkedRecords, linkedIds };
    });

    const analytics = mapFormSubmissionToAnalytics({ formKey, primaryRecord: result.primaryRecord, linkedRecords: result.linkedRecords, linkedIds: result.linkedIds, currentUserId: activeUser.id });
    const definition = getOperationalForm(formKey);
    const formEvent = emitOperationalEvent({
      eventType: result.eventType,
      title: `${definition.label} submitted`,
      linkedRecords: { ...analytics.linkedRecords, linked_person_profile_id: analytics.linkedRecords.linked_person_profile_id || personIdForActor(activeUser.id) },
      afterState: { form_key: formKey, primary_record: result.primaryRecord as unknown, analytics_targets: analytics.analyticsTargets, ...(payload.voucher_document ? { voucher_document: payload.voucher_document } : {}) },
      metadata: analytics.eventMetadata,
      source: "operational_form_pipeline",
    });
    const primary = result.primaryRecord as Record<string, unknown>;
    const sourceRecordId = String(
      primary.id ||
      primary.purchaseId ||
      primary.slipId ||
      primary.receiveId ||
      primary.movementId ||
      primary.saleId ||
      primary.returnId ||
      primary.reportId ||
      formEvent.id,
    );
    const generatedForSubmission = registerGeneratedReports({
      formKey,
      sourceRecordType: definition.primary_record_type,
      sourceRecordId,
      linkedIds: analytics.linkedRecords,
      summary: {
        operational_event_id: formEvent.id,
        analytics_targets: analytics.analyticsTargets,
        source_form_key: formKey,
      },
    });
    if (generatedForSubmission.length) {
      emitOperationalEvent({
        eventType: "generated_reports_created",
        title: `${generatedForSubmission.length} report record${generatedForSubmission.length === 1 ? "" : "s"} registered`,
        linkedRecords: analytics.linkedRecords,
        afterState: { report_ids: generatedForSubmission.map((report) => report.id), source_form_key: formKey, source_record_id: sourceRecordId },
        source: "report_registry",
      });
    }

    const nextItems: WorkItem[] = [];
    const now = new Date().toISOString();
    const addNextItem = (item: Omit<WorkItem, "business_id" | "created_at" | "updated_at" | "status" | "source">) => {
      const product = item.linked_product_passport_id ? products.find((entry) => entry.id === item.linked_product_passport_id) : null;
      const eligiblePeople = findEligiblePeopleForWorkItem({
        workItemType: item.type,
        businessId: businessGroup.id,
        location: product?.current_location_id || null,
        department: item.assigned_role || item.module,
        explicitPersonId: null,
        people: personProfiles,
        users,
        entityAccess,
      });
      const row: WorkItem = {
        ...item,
        assigned_user_id: item.assigned_user_id || eligiblePeople[0]?.linked_user_id || null,
        business_id: businessGroup.id,
        status: "open",
        created_at: now,
        updated_at: now,
        source: "persisted",
      };
      nextItems.push(row);
    };
    if (analytics.nextWorkflowRule === "assign_barcode_inward") {
      const created = result.primaryRecord as unknown as { purchaseId?: string; barcodeProductIds?: string[] };
      (created.barcodeProductIds || []).forEach((productId) => addNextItem({ id: `work-barcode-${created.purchaseId}-${productId}`, assigned_role: "inventory", module: "inventory", type: "barcode_inward", title: "Print barcode and verify inward stock", description: "Purchase was posted. Print the label and verify the receiving location.", linked_product_passport_id: productId, linked_invoice_id: created.purchaseId || null, priority: "normal" }));
    }
    if (analytics.nextWorkflowRule === "assign_receive_work") {
      const created = result.primaryRecord as unknown as { slipId?: string };
      addNextItem({ id: `work-receive-${created.slipId}`, assigned_role: "production", module: "production", type: "receive_work", title: "Receive issued production work", description: "Work has been issued and must be received against the same slip.", linked_product_passport_id: result.linkedIds?.linked_product_passport_id || null, linked_job_issue_id: created.slipId || null, priority: "normal", due_date: String(payload.expected_return_date || "") || null });
    }
    if (analytics.nextWorkflowRule === "assign_qc") {
      const created = result.primaryRecord as unknown as { receiveId?: string; outputProductId?: string };
      addNextItem({ id: `work-qc-${created.receiveId}`, assigned_role: "production", module: "production", type: "qc_check", title: "Complete QC check", description: "Received work is waiting for a quality decision.", linked_product_passport_id: created.outputProductId || result.linkedIds?.linked_product_passport_id || null, priority: "high" });
    }
    if (analytics.nextWorkflowRule === "compute_after_label") {
      const productId = String(payload.product_id || "");
      const version = getCurrentProductVersion(productId);
      if (version && ["raw_fabric", "dyed_fabric", "embroidered_fabric"].includes(version.stage)) addNextItem({ id: `work-production-${productId}`, assigned_role: "production", module: "production", type: "send_to_production", title: "Review item for production", description: "The product label is ready. Review the next production checkpoint.", linked_product_passport_id: productId, priority: "normal" });
    }
    if (nextItems.length) {
      setWorkItems((current) => [...nextItems.filter((item) => !current.some((existing) => existing.id === item.id && !["done", "cancelled"].includes(existing.status))), ...current]);
      nextItems.forEach((item) => emitOperationalEvent({ eventType: "task_assigned", title: item.title, linkedRecords: { linked_product_passport_id: item.linked_product_passport_id || null, linked_item_master_id: item.linked_item_master_id || null, linked_job_issue_id: item.linked_job_issue_id || null, linked_invoice_id: item.linked_invoice_id || null, linked_task_id: item.id }, assignedRole: item.assigned_role, assignedUserId: item.assigned_user_id || null, source: "operational_form_pipeline" }));
    }

    // Accounting outbox — blocked for synthetic demo tenants; never blocks ops.
    try {
      if (businessGroup.is_demo || isSyntheticDemo) {
        // Demo org must never enqueue real accounting / payment sync.
      } else {
      const primary = result.primaryRecord as { id?: string; purchaseId?: string; saleId?: string; returnId?: string } | null;
      if (formKey === "sales_invoice" && (primary?.id || primary?.saleId)) {
        enqueueAccountingSync({
          entityType: "sales_invoice",
          entityId: String(primary.id || primary.saleId),
          payloadSnapshot: { id: primary.id || primary.saleId, ...payload },
        });
      }
      if ((formKey === "purchase_entry") && (primary?.id || primary?.purchaseId)) {
        enqueueAccountingSync({
          entityType: "purchase_entry",
          entityId: String(primary.purchaseId || primary.id),
          payloadSnapshot: { id: primary.purchaseId || primary.id, ...payload },
        });
      }
      if (formKey === "sales_return" && (primary?.id || primary?.returnId)) {
        enqueueAccountingSync({
          entityType: "sales_return",
          entityId: String(primary.returnId || primary.id),
          payloadSnapshot: { id: primary.returnId || primary.id, ...payload },
        });
      }
      if (formKey === "purchase_return" && (primary?.id || primary?.returnId)) {
        enqueueAccountingSync({
          entityType: "purchase_return",
          entityId: String(primary.returnId || primary.id),
          payloadSnapshot: { id: primary.returnId || primary.id, ...payload },
        });
      }
      }
    } catch {
      // ignore — accounting must not affect operational success
    }

    return { ...result, operationalEventId: formEvent.id, nextWorkItemIds: nextItems.map((item) => item.id) };
  };

  return { businessNamingRule, businessGroup, isSyntheticDemo, purchaseBranchesLoaded, operationalHydrated, operationalLoadError, retryOperationalLoad: () => { lastHydratedAt.current = 0; setHydrationAttempt(current => current + 1); }, analyticsAsOf, activeUser, activeUserId, activeEntityId, setActiveEntityId, switchActiveUser, companyEntities, users, entityAccess, parties, locations, products, itemMasters, productVersions, getProductVersions, getCurrentProductVersion, components, visualFingerprints, visualAttributes, visualComponents, visualEmbeddings, visualSuggestions, media, purchases, purchaseLines, purchaseLineAllocations, supplierDocuments, inventoryUnits, movements, designs, khakas, jobs, qcRecords, saleEntries, saleLines, salesReturns, interactions, customerPassports, customerPreferences, customerAuthIdentities, customerCarts, customerCartItems, discountRequests, orders, orderItems, boards, boardMessages, accounting, legacy, rawEvents, activity, operationalEvents, fieldProvenance, jobIssueSlips, jobIssueLineItems, jobReceives, jobReceiveLines, productionOutputs, productionOutputInputs, jobReceiveRecords, finishedGoodsTags, printQueue, generatedReports, alterationRequests, workItems, purchaseReturns, debitCreditNotes, personProfiles, personDocuments, personCapabilities, personAssignments, personPerformanceSnapshots, personForUser, personForParty, personIdForActor, logEvent, emitOperationalEvent, submitOperationalForm, trackFieldProvenance, addPhotoEvidence, upsertVisualAttribute, approveVisualAttribute, addVisualComponent, updateVisualComponent, approveVisualComponent, addDesignEvidence, updateProductMedia, approveProductMedia, rejectProductMedia, approveDesignDna, acceptVisualSuggestion, rejectVisualSuggestion, createExternalParty, updateExternalParty, createUserProfile, updatePersonAccess, createPurchaseDraft, createInwardProduct, createItemMaster, updateItemMaster, generateItemInternalCode, generateItemBarcode, markItemLabelPrinted, createItemReorderRequest, createProductPassportFromItem, createPurchaseEntryFromInvoice, createMappedPurchaseInvoice, confirmPurchase, applyInvoiceOCR, getSupplierDocumentsForVersion, addPurchaseInvoiceToVersion, linkExistingInvoiceToVersion, addPurchaseReturnToVersion, moveInventory, updateJob, logQC, createJobIssueSlip, createJobIssueEntry, receiveJob, createJobReceiveEntry, createGodownTransferEntry, createFinishedGoodsTagging, tagProductVersionFinished, createPurchaseReturn, createPurchaseReturnEntry, createDebitCreditNote, createDebitNoteEntry, createAlterationRequest, createAlterationEntry, createCustomer, getCustomerPassport, getOrCreateCustomerPassport, updateCustomerPassport, addCustomerPreference, recordCustomerInteraction, getActiveCustomerCart, addProductToCustomerCartForPassport, addProductToCustomerCart, removeProductFromCustomerCart, recordPassportSale, createDiscountRequest, decideDiscountRequest, createPassportAlteration, createPassportSalesReturn, startCustomerOtpLogin, verifyCustomerOtp, createSaleEntry, updateDiscountApproval, createSalesReturnEntry, prepareTaxReturn, addInteraction, addBoardMessage, updateOrder, linkLegacy };
}

/** Mounted by OSStoreProvider once this chunk loads; publishes the store to its context. */
// Memoized: publishing a value re-renders the provider, which must not re-render this.
export const OSStoreRuntime = React.memo(function OSStoreRuntime({ onValue }: { onValue: (value: Store) => void }) {
  const store = useBuildStore();
  useLayoutEffect(() => { onValue(store); });
  return null;
});
export function useOSStore(): Store {
  const v = useContext(OSStoreContext) as Store | null;
  if (v) return v;
  // Screens render only after sign-in in the browser; suspend until the store chunk is ready.
  if (typeof window === "undefined") throw new Error("useOSStore is client-only");
  requestStoreLoad();
  throw storeReady;
}

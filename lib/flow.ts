import type * as T from "@/lib/os-types";
import { getProductBarcodeValue } from "@/lib/business-product-codes";
import { daysSince, formatHumanLabel } from "@/lib/os-format";

export type FlowStageId =
  | "intake"
  | "review"
  | "coding"
  | "inventory"
  | "work_issue"
  | "work_receive"
  | "quality_check"
  | "finished_goods"
  | "sales"
  | "accounts_review"
  | "closed";

export type FlowPriority = "urgent" | "watch" | "normal" | "done";

export type FlowInput = {
  products: T.Product[];
  media: T.ProductMedia[];
  purchases: T.PurchaseEntry[];
  purchaseLines: T.PurchaseLineItem[];
  inventoryUnits: T.InventoryUnit[];
  movements: T.InventoryMovement[];
  jobs: T.ProductionJob[];
  qcRecords: T.QCRecord[];
  saleEntries: T.SaleEntry[];
  saleLines: T.SaleLineItem[];
  interactions: T.CustomerInteraction[];
  accounting: T.AccountingTransaction[];
  users: T.User[];
  parties: T.ExternalParty[];
  locations: T.InventoryLocation[];
};

export type FlowWorkItem = {
  id: string;
  kind: "product" | "purchase" | "job" | "sale" | "accounting";
  entityId: string;
  productId?: string | null;
  title: string;
  subtitle: string;
  stage: FlowStageId;
  nextStage?: FlowStageId | null;
  assignedRole: string;
  assignedUserId?: string | null;
  assignedPartyId?: string | null;
  assignedPartyType?: string | null;
  assignedTo: string;
  priority: FlowPriority;
  status: string;
  dueDate?: string | null;
  ageDays: number;
  evidenceCount: number;
  reviewRequired: boolean;
  blockedReason?: string | null;
  href: string;
  actionHref: string;
  actionLabel: string;
  locationName?: string | null;
  partyName?: string | null;
  amount?: number | null;
};

export const FLOW_STAGES: Array<{
  id: FlowStageId;
  label: string;
  shortLabel: string;
  purpose: string;
  defaultRole: string;
}> = [
  { id: "intake", label: "Intake", shortLabel: "Intake", purpose: "New product, invoice, or photo captured.", defaultRole: "warehouse" },
  { id: "review", label: "Review", shortLabel: "Review", purpose: "Only items flagged for human checking.", defaultRole: "designer" },
  { id: "coding", label: "Coding", shortLabel: "Coding", purpose: "Internal code, barcode, category, and basic stock details.", defaultRole: "warehouse" },
  { id: "inventory", label: "Inventory", shortLabel: "Stock", purpose: "Physically held in a location and ready for next movement.", defaultRole: "warehouse" },
  { id: "work_issue", label: "Work Issue", shortLabel: "Issue", purpose: "Sent to karigar, tailor, dyer, or finisher.", defaultRole: "production_manager" },
  { id: "work_receive", label: "Work Receive", shortLabel: "Receive", purpose: "Returned work needs receive details and costing.", defaultRole: "production_manager" },
  { id: "quality_check", label: "Quality Check", shortLabel: "QC", purpose: "Human quality result before cost/payment/final stock.", defaultRole: "production_manager" },
  { id: "finished_goods", label: "Finished Goods", shortLabel: "Finished", purpose: "Coded, photographed, priced, and ready for store/catalogue.", defaultRole: "warehouse" },
  { id: "sales", label: "Sales", shortLabel: "Sales", purpose: "Shown, reserved, sold, returned, or altered.", defaultRole: "salesperson" },
  { id: "accounts_review", label: "Accounts Review", shortLabel: "Accounts", purpose: "GST, HSN, rate cut, transfer price, and export checks.", defaultRole: "accounts" },
  { id: "closed", label: "Closed", shortLabel: "Closed", purpose: "Lifecycle step is complete but history remains traceable.", defaultRole: "viewer" },
];

export const FLOW_STAGE_INDEX = FLOW_STAGES.reduce<Record<FlowStageId, number>>((acc, stage, index) => {
  acc[stage.id] = index;
  return acc;
}, {} as Record<FlowStageId, number>);

const managerRoles = new Set(["owner", "admin"]);
const roleAliases: Record<string, string[]> = {
  owner: ["owner", "admin", "warehouse", "designer", "production_manager", "salesperson", "accounts"],
  admin: ["admin", "warehouse", "designer", "production_manager", "salesperson", "accounts"],
  warehouse: ["warehouse"],
  designer: ["designer"],
  merchandiser: ["designer"],
  production_manager: ["production_manager"],
  salesperson: ["salesperson"],
  accounts: ["accounts"],
  karigar: ["karigar"],
  tailor: ["tailor"],
  dyer: ["dyer"],
  finisher: ["finisher"],
  viewer: [],
};

const firstUserByRole = (users: T.User[], role: string) => users.find((user) => user.role === role) || users.find((user) => managerRoles.has(user.role));
const productMediaCount = (input: FlowInput, productId?: string | null) => input.media.filter((item) => item.product_id === productId || item.entity_id === productId).length;
const productPhotoCount = (input: FlowInput, productId?: string | null) => input.media.filter((item) => item.product_id === productId && ["product_photo", "catalog", "finished_product"].includes(item.purpose)).length;
const productActiveJob = (input: FlowInput, productId: string) => input.jobs.find((job) => job.product_id === productId && !["completed", "cancelled"].includes(job.status));
const productReturnedJob = (input: FlowInput, productId: string) => input.jobs.find((job) => job.product_id === productId && job.status === "returned");
const productOpenQc = (input: FlowInput, productId: string) => input.qcRecords.find((qc) => qc.product_id === productId && !["resolved", "accepted_with_discount"].includes(qc.resolution_status));
const productLatestMovement = (input: FlowInput, productId: string) => input.movements.filter((movement) => movement.product_id === productId).sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at))[0];
const productInventory = (input: FlowInput, productId: string) => input.inventoryUnits.find((unit) => unit.product_id === productId);
const productSaleLine = (input: FlowInput, productId: string) => input.saleLines.find((line) => line.product_id === productId);
const productAccountingWarning = (input: FlowInput, productId: string) => {
  const saleLine = productSaleLine(input, productId);
  const relatedIds = new Set([
    ...input.purchaseLines.filter((line) => line.product_id === productId).map((line) => line.purchase_entry_id),
    ...input.movements.filter((movement) => movement.product_id === productId).map((movement) => movement.id),
    saleLine?.sale_entry_id,
  ].filter(Boolean));
  return input.accounting.find((row) => relatedIds.has(row.related_entity_id) && (row.export_status === "not_exported" || row.amount === 0 || Boolean(row.gst_fields?.warning)));
};

function assignment(input: FlowInput, role: string) {
  const user = firstUserByRole(input.users, role);
  return {
    assignedRole: role,
    assignedUserId: user?.id || null,
    assignedTo: user ? `${user.name} · ${formatHumanLabel(user.role)}` : formatHumanLabel(role),
  };
}

function stageAction(stage: FlowStageId) {
  switch (stage) {
    case "intake": return { href: "/purchase", label: "Open Intake" };
    case "review": return { href: "/flow?scope=my", label: "Review" };
    case "coding": return { href: "/purchase", label: "Code / Barcode" };
    case "inventory": return { href: "/inventory?tab=movement", label: "Move Stock" };
    case "work_issue": return { href: "/production?tab=issue", label: "Issue Work" };
    case "work_receive": return { href: "/production?tab=receive", label: "Receive Work" };
    case "quality_check": return { href: "/production?tab=receive", label: "Record QC" };
    case "finished_goods": return { href: "/production?tab=finished", label: "Tag Finished" };
    case "sales": return { href: "/sales?tab=catalogue", label: "Open Catalogue" };
    case "accounts_review": return { href: "/accounting?tab=gst", label: "Review Accounts" };
    case "closed": return { href: "/products", label: "View History" };
  }
}

function priorityFrom(ageDays: number, stage: FlowStageId, blocked?: string | null): FlowPriority {
  if (stage === "closed") return "done";
  if (blocked || ageDays > 5 || stage === "quality_check" || stage === "accounts_review") return "urgent";
  if (ageDays > 2 || stage === "review" || stage === "work_receive") return "watch";
  return "normal";
}

function itemForProduct(input: FlowInput, product: T.Product): FlowWorkItem {
  const activeJob = productActiveJob(input, product.id);
  const returnedJob = productReturnedJob(input, product.id);
  const qc = productOpenQc(input, product.id);
  const inventory = productInventory(input, product.id);
  const latestMovement = productLatestMovement(input, product.id);
  const accountingWarning = productAccountingWarning(input, product.id);
  const saleLine = productSaleLine(input, product.id);
  const sale = saleLine ? input.saleEntries.find((entry) => entry.id === saleLine.sale_entry_id) : null;
  const missingPhoto = productPhotoCount(input, product.id) === 0;
  const missingBarcode = !getProductBarcodeValue(product);
  const stage: FlowStageId =
    product.status === "sold" || sale?.status === "confirmed" ? "closed" :
    accountingWarning ? "accounts_review" :
    qc || product.status === "qc_pending" || (returnedJob && !returnedJob.quality_status) ? "quality_check" :
    returnedJob ? "work_receive" :
    activeJob ? "work_issue" :
    missingPhoto || product.status === "pending_review" ? "review" :
    missingBarcode ? "coding" :
    product.status === "ready" || product.status === "finished_goods" ? "finished_goods" :
    product.current_entity_id && latestMovement?.movement_type === "inter_entity_sale" ? "sales" :
    inventory?.status === "in_stock" || product.status === "in_stock" || product.status === "reserved" ? "inventory" :
    "intake";
  const role =
    stage === "review" ? "designer" :
    stage === "coding" || stage === "intake" || stage === "inventory" || stage === "finished_goods" ? "warehouse" :
    stage === "work_issue" || stage === "work_receive" || stage === "quality_check" ? "production_manager" :
    stage === "sales" ? "salesperson" :
    stage === "accounts_review" ? "accounts" :
    "viewer";
  const blockedReason =
    accountingWarning?.amount === 0 ? "Transfer price pending" :
    accountingWarning?.gst_fields?.warning ? String(accountingWarning.gst_fields.warning) :
    qc ? qc.issue_type :
    missingPhoto ? "Product photo needed" :
    missingBarcode ? "Barcode or SKU needed" :
    null;
  const ageDays = daysSince(activeJob?.created_at || latestMovement?.created_at || product.updated_at || product.created_at);
  const assign = assignment(input, role);
  const action = stageAction(stage);
  const location = input.locations.find((loc) => loc.id === product.current_location_id);
  const party = activeJob ? input.parties.find((candidate) => candidate.id === activeJob.assigned_party_id) : input.parties.find((candidate) => candidate.id === product.supplier_id);
  const partyRole = party && ["karigar", "tailor", "dyer", "finisher"].includes(party.party_type) ? party.party_type : null;
  return {
    id: `product-${product.id}`,
    kind: "product",
    entityId: product.id,
    productId: product.id,
    title: product.title,
    subtitle: [product.category, location?.name, party?.name].filter(Boolean).join(" · "),
    stage,
    nextStage: stage === "intake" ? (missingPhoto ? "review" : "coding") : FLOW_STAGES[FLOW_STAGE_INDEX[stage] + 1]?.id || null,
    status: product.status,
    dueDate: activeJob?.due_date || null,
    ageDays,
    evidenceCount: productMediaCount(input, product.id),
    reviewRequired: Boolean(missingPhoto || qc || accountingWarning || product.status === "pending_review"),
    blockedReason,
    href: `/products/${product.id}`,
    actionHref: action.href,
    actionLabel: action.label,
    locationName: location?.name || null,
    partyName: party?.name || null,
    assignedPartyId: activeJob?.assigned_party_id || null,
    assignedPartyType: partyRole,
    amount: inventory?.selling_price || inventory?.cost_price || null,
    priority: priorityFrom(ageDays, stage, blockedReason),
    ...assign,
  };
}

function purchaseItems(input: FlowInput): FlowWorkItem[] {
  return input.purchases
    .filter((purchase) => purchase.status !== "confirmed" && purchase.status !== "cancelled")
    .map((purchase) => {
      const lines = input.purchaseLines.filter((line) => line.purchase_entry_id === purchase.id);
      const unresolved = lines.some((line) => !line.product_id || line.hsn_code === "needs_review" || !line.hsn_code);
      const role = unresolved ? "designer" : "warehouse";
      const stage: FlowStageId = unresolved || purchase.status === "pending_review" ? "review" : "coding";
      const assign = assignment(input, role);
      const action = stageAction(stage);
      const supplier = input.parties.find((party) => party.id === purchase.supplier_id);
      const ageDays = daysSince(purchase.created_at);
      return {
        id: `purchase-${purchase.id}`,
        kind: "purchase",
        entityId: purchase.id,
        productId: lines[0]?.product_id || null,
        title: purchase.invoice_number ? `Purchase ${purchase.invoice_number}` : "Purchase entry",
        subtitle: `${supplier?.name || "Supplier"} · ${lines.length || 0} line(s)`,
        stage,
        nextStage: unresolved ? "review" : "coding",
        status: purchase.status,
        dueDate: null,
        ageDays,
        evidenceCount: purchase.source_media_id ? 1 : 0,
        reviewRequired: unresolved || purchase.status === "pending_review",
        blockedReason: unresolved ? "Line item, HSN, or product match needs review" : null,
        href: "/purchase?tab=purchases",
        actionHref: action.href,
        actionLabel: action.label,
        locationName: null,
        partyName: supplier?.name || null,
        amount: purchase.total,
        priority: priorityFrom(ageDays, stage, unresolved ? "Purchase review needed" : null),
        ...assign,
      };
    });
}

function jobItems(input: FlowInput): FlowWorkItem[] {
  return input.jobs
    .filter((job) => !["completed", "cancelled"].includes(job.status))
    .map((job) => {
      const product = input.products.find((candidate) => candidate.id === job.product_id);
      const stage: FlowStageId = job.status === "returned" ? (job.quality_status ? "work_receive" : "quality_check") : "work_issue";
      const assign = assignment(input, "production_manager");
      const action = stageAction(stage);
      const party = input.parties.find((candidate) => candidate.id === job.assigned_party_id);
      const partyRole = party && ["karigar", "tailor", "dyer", "finisher"].includes(party.party_type) ? party.party_type : null;
      const dueDate = job.due_date || null;
      const overdue = Boolean(dueDate && new Date(dueDate).getTime() < Date.now() && job.status !== "completed");
      const ageDays = daysSince(job.created_at);
      return {
        id: `job-${job.id}`,
        kind: "job",
        entityId: job.id,
        productId: job.product_id,
        title: product?.title || "Production job",
        subtitle: `${formatHumanLabel(job.stage)} · ${party?.name || "Assigned party"}`,
        stage,
        nextStage: stage === "work_issue" ? "work_receive" : stage === "work_receive" ? "quality_check" : "finished_goods",
        status: job.status,
        dueDate,
        ageDays,
        evidenceCount: productMediaCount(input, job.product_id),
        reviewRequired: stage === "quality_check",
        blockedReason: overdue ? "Overdue job" : stage === "quality_check" ? "Quality result required" : null,
        href: product ? `/products/${product.id}` : "/production",
        actionHref: action.href,
        actionLabel: action.label,
        locationName: null,
        partyName: party?.name || null,
        assignedPartyId: job.assigned_party_id,
        assignedPartyType: partyRole,
        amount: job.agreed_rate || job.quoted_rate || null,
        priority: priorityFrom(ageDays, stage, overdue ? "Overdue job" : null),
        ...assign,
      };
    });
}

function saleItems(input: FlowInput): FlowWorkItem[] {
  return input.saleEntries
    .filter((sale) => sale.status === "draft" || sale.status === "returned")
    .map((sale) => {
      const line = input.saleLines.find((candidate) => candidate.sale_entry_id === sale.id);
      const product = line ? input.products.find((candidate) => candidate.id === line.product_id) : null;
      const stage: FlowStageId = sale.status === "draft" ? "sales" : "accounts_review";
      const role = stage === "sales" ? "salesperson" : "accounts";
      const assign = assignment(input, role);
      const action = stageAction(stage);
      const ageDays = daysSince(sale.created_at);
      return {
        id: `sale-${sale.id}`,
        kind: "sale",
        entityId: sale.id,
        productId: product?.id || null,
        title: sale.invoice_number || "Sale entry",
        subtitle: `${sale.customer_name || "Customer"} · ${product?.title || "Products"}`,
        stage,
        nextStage: stage === "sales" ? "accounts_review" : "closed",
        status: sale.status,
        dueDate: null,
        ageDays,
        evidenceCount: product ? productMediaCount(input, product.id) : 0,
        reviewRequired: sale.status === "draft",
        blockedReason: sale.status === "draft" ? "Sale confirmation pending" : "Return accounting impact",
        href: "/sales?tab=record",
        actionHref: action.href,
        actionLabel: action.label,
        locationName: null,
        partyName: sale.customer_name || null,
        amount: sale.total,
        priority: priorityFrom(ageDays, stage, "Sale review"),
        ...assign,
      };
    });
}

function accountingItems(input: FlowInput): FlowWorkItem[] {
  return input.accounting
    .filter((row) => row.export_status === "not_exported" || row.amount === 0 || Boolean(row.gst_fields?.warning))
    .map((row) => {
      const assign = assignment(input, "accounts");
      const action = stageAction("accounts_review");
      const ageDays = daysSince(row.created_at);
      return {
        id: `accounting-${row.id}`,
        kind: "accounting",
        entityId: row.id,
        productId: null,
        title: `${formatHumanLabel(row.transaction_type)} review`,
        subtitle: `${row.debit_account || "Account"} → ${row.credit_account || "Review"} · Rs ${row.amount.toLocaleString("en-IN")}`,
        stage: "accounts_review",
        nextStage: "closed",
        status: row.export_status,
        dueDate: null,
        ageDays,
        evidenceCount: 0,
        reviewRequired: true,
        blockedReason: row.amount === 0 ? "Amount or transfer price pending" : row.gst_fields?.warning ? String(row.gst_fields.warning) : "Export pending",
        href: "/accounting?tab=gst",
        actionHref: action.href,
        actionLabel: action.label,
        locationName: null,
        partyName: null,
        amount: row.amount,
        priority: priorityFrom(ageDays, "accounts_review", "Accounting review"),
        ...assign,
      };
    });
}

export function buildFlowItems(input: FlowInput) {
  const base = [
    ...input.products.map((product) => itemForProduct(input, product)),
    ...purchaseItems(input),
    ...jobItems(input),
    ...saleItems(input),
    ...accountingItems(input),
  ];

  const seen = new Set<string>();
  return base
    .filter((item) => {
      const key = `${item.kind}-${item.entityId}-${item.stage}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => {
      const priority = { urgent: 0, watch: 1, normal: 2, done: 3 };
      return priority[a.priority] - priority[b.priority] || FLOW_STAGE_INDEX[a.stage] - FLOW_STAGE_INDEX[b.stage] || b.ageDays - a.ageDays;
    });
}

export function groupFlowItems(items: FlowWorkItem[]) {
  return FLOW_STAGES.map((stage) => ({
    ...stage,
    items: items.filter((item) => item.stage === stage.id),
  }));
}

export function canRoleWorkItem(role: string, item: FlowWorkItem) {
  const allowed = roleAliases[role] || [];
  return allowed.includes(item.assignedRole) || managerRoles.has(role);
}

export function canUserWorkItem(user: T.User, item: FlowWorkItem) {
  if (managerRoles.has(user.role)) return true;
  if (user.external_party_id && item.assignedPartyId === user.external_party_id) return true;
  if (["karigar", "tailor", "dyer", "finisher"].includes(user.role)) return item.assignedPartyType === user.role;
  return canRoleWorkItem(user.role, item);
}

export function flowSummary(items: FlowWorkItem[]) {
  return {
    total: items.length,
    urgent: items.filter((item) => item.priority === "urgent").length,
    review: items.filter((item) => item.stage === "review").length,
    mine: (role: string) => items.filter((item) => canRoleWorkItem(role, item) && item.stage !== "closed").length,
    blocked: items.filter((item) => item.blockedReason).length,
  };
}

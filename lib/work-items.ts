import type { AppRole } from "@/lib/auth-types";
import type * as T from "@/lib/os-types";
import { SEED_CUSTOMER_PASSPORT_IDS, SEED_DEMO_RECORD_IDS } from "@/lib/os-data";

export type WorkModule = "purchase" | "production" | "inventory" | "sales" | "visual_fingerprint";
export type WorkItemStatus = "open" | "in_progress" | "blocked" | "done" | "cancelled";
export type WorkItemPriority = "low" | "normal" | "high" | "urgent";

export type WorkItem = {
  id: string;
  business_id: string;
  assigned_user_id?: string | null;
  assigned_role?: AppRole | null;
  module: WorkModule;
  type: string;
  title: string;
  description: string;
  linked_product_passport_id?: string | null;
  linked_item_master_id?: string | null;
  linked_customer_passport_id?: string | null;
  linked_supplier_id?: string | null;
  linked_job_issue_id?: string | null;
  linked_invoice_id?: string | null;
  status: WorkItemStatus;
  priority: WorkItemPriority;
  due_date?: string | null;
  created_at: string;
  updated_at: string;
  completed_at?: string | null;
  source?: "persisted" | "derived";
};

export type WorkUserContext = {
  id: string;
  role: AppRole | string;
  businessId?: string | null;
  externalPartyId?: string | null;
};

export type WorkItemView = "open" | "today" | "overdue" | "done";

export type WorkItemFilters = {
  view: WorkItemView;
  module?: WorkItemFiltersModule | "all";
  priority?: WorkItemPriority | "all";
  query?: string;
};

export type WorkItemFiltersModule = WorkModule;

export type WorkOperationalData = {
  products: T.Product[];
  purchases: T.PurchaseEntry[];
  jobs: T.ProductionJob[];
  jobIssueSlips: T.JobIssueSlip[];
  customerCarts: T.CustomerCart[];
  customerCartItems: T.CustomerCartItem[];
  customerPassports: T.CustomerPassport[];
  parties: T.ExternalParty[];
  media: T.ProductMedia[];
  productVersions: T.ProductVersion[];
  discountRequests: T.DiscountRequest[];
  alterationRequests: T.AlterationRequest[];
};

export type GetMyWorkItemsInput = {
  currentUser: WorkUserContext;
  workItems: WorkItem[];
  viewMode?: "mine" | "team";
  includeSeedData?: boolean;
} & WorkOperationalData;

export type DeriveWorkItemsInput = {
  currentUser: WorkUserContext;
  includeSeedData?: boolean;
} & WorkOperationalData;

export type WorkItemPrimaryAction = {
  label: string;
  href: string;
  disabledReason?: string;
};

const OPEN_STATUSES = new Set<WorkItemStatus>(["open", "in_progress", "blocked"]);
const TEAM_ROLES = new Set(["owner", "admin", "manager"]);

function startOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function parseDate(value?: string | null) {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function isSeedRecord(id: string) {
  return SEED_DEMO_RECORD_IDS.has(id);
}

export function mapPersonaRoleToAppRole(role: string): AppRole | string {
  const map: Record<string, AppRole> = {
    owner: "owner",
    admin: "admin",
    manager: "manager",
    operations_manager: "manager",
    purchase: "purchase",
    inventory: "inventory",
    production: "production",
    sales: "sales",
    catalogue: "production",
    warehouse: "inventory",
    designer: "production",
    production_manager: "production",
    karigar: "production",
    tailor: "production",
    dyer: "production",
    finisher: "production",
    salesperson: "sales",
    accounts: "purchase",
    supplier: "purchase",
    manufacturer: "production",
    viewer: "viewer",
  };
  return map[role] || role;
}

export function isWorkItemVisible(item: WorkItem, user: WorkUserContext, viewMode: "mine" | "team" = "mine") {
  if (viewMode === "team" && TEAM_ROLES.has(String(user.role))) return true;
  if (item.assigned_user_id && item.assigned_user_id === user.id) return true;
  if (item.assigned_role && item.assigned_role === user.role) return true;
  if (item.assigned_role && item.assigned_role === mapPersonaRoleToAppRole(String(user.role))) return true;
  return false;
}

export function stableDerivedWorkId(parts: string[]) {
  return `derived-${parts.join("-")}`;
}

export function deriveWorkItemsFromOperationalRecords(input: DeriveWorkItemsInput): WorkItem[] {
  const {
    products,
    purchases,
    jobs,
    jobIssueSlips,
    customerCarts,
    customerCartItems,
    customerPassports,
    parties,
    media,
    productVersions,
    discountRequests,
    alterationRequests,
    includeSeedData = false,
  } = input;

  const now = new Date().toISOString();
  const today = startOfDay(new Date());
  const businessId = input.currentUser.businessId || "local-business";
  const items: WorkItem[] = [];

  const allow = (id: string) => includeSeedData || !isSeedRecord(id);

  purchases.forEach((purchase) => {
    if (!allow(purchase.id)) return;
    if (purchase.status !== "pending_review") return;
    items.push({
      id: stableDerivedWorkId(["purchase-review", purchase.id]),
      business_id: businessId,
      assigned_user_id: purchase.created_by,
      assigned_role: "purchase",
      module: "purchase",
      type: "invoice_needs_review",
      title: "Invoice needs review",
      description: purchase.invoice_number
        ? `Review supplier invoice ${purchase.invoice_number} before confirming stock.`
        : "Review uploaded purchase invoice before confirming stock.",
      linked_invoice_id: purchase.id,
      linked_supplier_id: purchase.supplier_id,
      status: "open",
      priority: "high",
      due_date: purchase.invoice_date || null,
      created_at: purchase.created_at,
      updated_at: purchase.created_at,
      source: "derived",
    });
  });

  products.forEach((product) => {
    if (!allow(product.id)) return;
    if (!product.business_product_code || product.code_generation_status === "incomplete") {
      items.push({
        id: stableDerivedWorkId(["product-code", product.id]),
        business_id: businessId,
        assigned_role: "purchase",
        module: "purchase",
        type: "complete_product_code",
        title: "Complete product code",
        description: `Assign the final business code for ${product.title}.`,
        linked_product_passport_id: product.id,
        status: "open",
        priority: "normal",
        created_at: product.created_at || now,
        updated_at: product.updated_at || now,
        source: "derived",
      });
    }

    const version = productVersions
      .filter((entry) => entry.product_passport_id === product.id)
      .sort((a, b) => b.version_number - a.version_number)[0];
    const readyForSale = version && ["finished_good", "ready_for_sale"].includes(version.stage);
    const hasCataloguePhoto = media.some((entry) => entry.product_id === product.id && ["final_catalogue_photo", "catalogue_candidate"].includes(entry.media_type));
    if (readyForSale && !hasCataloguePhoto) {
      items.push({
        id: stableDerivedWorkId(["catalogue-photo", product.id]),
        business_id: businessId,
        assigned_role: "sales",
        module: "visual_fingerprint",
        type: "catalogue_photo_needed",
        title: "Add catalogue photo",
        description: `${product.title} is ready for sale but needs a catalogue photo.`,
        linked_product_passport_id: product.id,
        status: "open",
        priority: "normal",
        created_at: product.updated_at || product.created_at || now,
        updated_at: product.updated_at || product.created_at || now,
        source: "derived",
      });
    }
  });

  jobs.forEach((job) => {
    if (!allow(job.id)) return;
    if (["completed", "cancelled"].includes(job.status)) return;

    const party = parties.find((entry) => entry.id === job.assigned_party_id);
    const slip = jobIssueSlips.find((entry) => entry.job_id === job.id);
    const due = parseDate(job.due_date);
    const overdue = due ? due < today : false;
    const dueToday = due ? due.getTime() === today.getTime() : false;

    if (["sent", "acknowledged", "in_progress"].includes(job.status)) {
      items.push({
        id: stableDerivedWorkId(["job-receive", job.id]),
        business_id: businessId,
        assigned_user_id: input.currentUser.externalPartyId === job.assigned_party_id ? input.currentUser.id : null,
        assigned_role: overdue ? "production" : "production",
        module: "production",
        type: overdue ? "overdue_job_receive" : "job_receive_due",
        title: overdue
          ? `Overdue production receive${party ? ` from ${party.name}` : ""}`
          : `Receive work${party ? ` from ${party.name}` : ""}`,
        description: job.instructions_text || "Production work is waiting to be received.",
        linked_product_passport_id: job.product_id,
        linked_job_issue_id: slip?.id || null,
        status: overdue ? "blocked" : "open",
        priority: overdue ? "urgent" : dueToday ? "high" : "normal",
        due_date: job.due_date || null,
        created_at: job.created_at,
        updated_at: job.created_at,
        source: "derived",
      });
    }

    if (job.status === "correction_needed") {
      items.push({
        id: stableDerivedWorkId(["job-correction", job.id]),
        business_id: businessId,
        assigned_role: "production",
        module: "production",
        type: "correction_work_needed",
        title: "Correction work needed",
        description: job.instructions_text || "QC flagged correction work on this job.",
        linked_product_passport_id: job.product_id,
        linked_job_issue_id: slip?.id || null,
        status: "open",
        priority: "high",
        due_date: job.due_date || null,
        created_at: job.created_at,
        updated_at: job.created_at,
        source: "derived",
      });
    }
  });

  customerCarts.forEach((cart) => {
    if (!allow(cart.id)) return;
    if (cart.status !== "active") return;
    const activeItems = customerCartItems.filter((item) => item.customer_cart_id === cart.id && item.status === "active");
    if (!activeItems.length) return;
    const passport = customerPassports.find((entry) => entry.id === cart.customer_passport_id);
    items.push({
      id: stableDerivedWorkId(["cart-checkout", cart.id]),
      business_id: businessId,
      assigned_role: "sales",
      module: "sales",
      type: "cart_pending_checkout",
      title: "Complete checkout",
      description: passport
        ? `${activeItems.length} item(s) waiting in ${passport.display_name}'s cart.`
        : `${activeItems.length} item(s) waiting in an active customer cart.`,
      linked_customer_passport_id: cart.customer_passport_id,
      status: "open",
      priority: "normal",
      created_at: cart.updated_at,
      updated_at: cart.updated_at,
      source: "derived",
    });
  });

  discountRequests.forEach((request) => {
    if (!allow(request.id)) return;
    if (request.status !== "pending") return;
    items.push({
      id: stableDerivedWorkId(["discount-approval", request.id]),
      business_id: businessId,
      assigned_role: "owner",
      module: "sales",
      type: "discount_approval_needed",
      title: "Discount approval needed",
      description: "A salesperson requested discount approval before checkout.",
      linked_product_passport_id: request.product_id,
      linked_customer_passport_id: request.customer_passport_id || null,
      status: "open",
      priority: "high",
      created_at: request.created_at,
      updated_at: request.created_at,
      source: "derived",
    });
  });

  alterationRequests.forEach((request) => {
    if (!allow(request.id)) return;
    if (["completed", "cancelled"].includes(request.status)) return;
    items.push({
      id: stableDerivedWorkId(["alteration", request.id]),
      business_id: businessId,
      assigned_role: "sales",
      module: "sales",
      type: "alteration_pending",
      title: "Alteration pending",
      description: request.instructions || "Customer alteration request needs follow-up.",
      linked_product_passport_id: request.product_id,
      linked_customer_passport_id: request.customer_passport_id || null,
      status: "open",
      priority: "normal",
      created_at: request.created_at,
      updated_at: request.created_at,
      source: "derived",
    });
  });

  return items;
}

export function getMyWorkItems(input: GetMyWorkItemsInput): WorkItem[] {
  const derived = deriveWorkItemsFromOperationalRecords({
    ...input,
    currentUser: input.currentUser,
    includeSeedData: input.includeSeedData ?? false,
  });

  const merged = new Map<string, WorkItem>();
  [...input.workItems, ...derived].forEach((item) => {
    const existing = merged.get(item.id);
    if (!existing || item.source === "persisted") merged.set(item.id, item);
  });

  return Array.from(merged.values())
    .filter((item) => isWorkItemVisible(item, input.currentUser, input.viewMode || "mine"))
    .sort((a, b) => {
      const priorityOrder = { urgent: 0, high: 1, normal: 2, low: 3 };
      const priorityDiff = priorityOrder[a.priority] - priorityOrder[b.priority];
      if (priorityDiff !== 0) return priorityDiff;
      return new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
    });
}

export function filterWorkItemsByView(items: WorkItem[], filters: WorkItemFilters): WorkItem[] {
  const today = startOfDay(new Date());
  const query = filters.query?.trim().toLowerCase() || "";

  return items.filter((item) => {
    if (filters.module && filters.module !== "all" && item.module !== filters.module) return false;
    if (filters.priority && filters.priority !== "all" && item.priority !== filters.priority) return false;

    const due = parseDate(item.due_date);
    if (filters.view === "done") return item.status === "done" || item.status === "cancelled";
    if (item.status === "done" || item.status === "cancelled") return false;

    if (filters.view === "today") {
      if (!due) return false;
      return due.getTime() === today.getTime();
    }

    if (filters.view === "overdue") {
      if (!due) return false;
      return due < today && OPEN_STATUSES.has(item.status);
    }

    return OPEN_STATUSES.has(item.status);
  }).filter((item) => {
    if (!query) return true;
    return [item.title, item.description, item.type, item.module]
      .join(" ")
      .toLowerCase()
      .includes(query);
  });
}

export function getWorkItemPrimaryAction(
  item: WorkItem,
  context?: { productTitle?: string | null; customerName?: string | null },
): WorkItemPrimaryAction {
  const productId = item.linked_product_passport_id;
  const source = "source=my-work";

  if (item.module === "purchase") {
    if (productId) {
      return { label: "Open purchase tab", href: `/products/${encodeURIComponent(productId)}?tab=purchase&${source}` };
    }
    if (item.linked_invoice_id) {
      return { label: "Review purchase", href: `/purchase?focus=${encodeURIComponent(item.linked_invoice_id)}&${source}` };
    }
    return { label: "Go to Purchase", href: `/purchase?${source}` };
  }

  if (item.module === "production") {
    if (productId) {
      return { label: item.type.includes("receive") ? "Receive work" : "Open production tab", href: `/products/${encodeURIComponent(productId)}?tab=production&${source}` };
    }
    if (item.linked_job_issue_id) {
      return { label: "Open job issue", href: `/production?issue=${encodeURIComponent(item.linked_job_issue_id)}&${source}` };
    }
    return { label: "Go to Production", href: `/production?${source}` };
  }

  if (item.module === "inventory") {
    if (productId) {
      return { label: "Open inventory tab", href: `/products/${encodeURIComponent(productId)}?tab=inventory&${source}` };
    }
    return { label: "Go to Inventory", href: `/inventory?${source}` };
  }

  if (item.module === "visual_fingerprint") {
    if (productId) {
      return { label: "Open Visual Fingerprint", href: `/products/${encodeURIComponent(productId)}?tab=visual-fingerprint&${source}` };
    }
    return { label: "Go to Products", href: `/products?${source}` };
  }

  if (item.linked_customer_passport_id) {
    return {
      label: context?.customerName ? `Open ${context.customerName}` : "Open customer",
      href: `/sales/customers/${encodeURIComponent(item.linked_customer_passport_id)}?${source}`,
    };
  }

  if (productId) {
    return { label: "Open product", href: `/products/${encodeURIComponent(productId)}?tab=sales&${source}` };
  }

  return { label: "Go to Sales", href: `/sales?${source}` };
}

export function getVisibleCustomerPassports(
  passports: T.CustomerPassport[],
  options: { isInternalMode: boolean },
) {
  if (options.isInternalMode) return passports;
  return passports.filter((passport) => !SEED_CUSTOMER_PASSPORT_IDS.has(passport.id));
}

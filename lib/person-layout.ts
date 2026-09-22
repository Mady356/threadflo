import type { AppRole } from "@/lib/auth-types";
import type { FunctionKey } from "@/lib/function-access";
import { FUNCTION_KEYS, getFunctionsForUser } from "@/lib/function-access";
import type { OperationalFormDefinition } from "@/lib/operational-form-registry";
import { operationalForms } from "@/lib/operational-form-registry";
import type { EntityAccess, PersonDashboardType, PersonProfile, PersonProfileType, User } from "@/lib/os-types";
import type { PersonaNavItem } from "@/lib/persona-types";
import type { WorkItem } from "@/lib/work-items";
import { mapPersonaRoleToAppRole } from "@/lib/work-items";

export type MyWorkSection =
  | "approvals"
  | "overdue"
  | "blocked"
  | "owner_attention"
  | "assigned_work"
  | "department_queue"
  | "team_overview"
  | "external_due"
  | "required_forms"
  | "quick_actions"
  | "recently_submitted"
  | "search_scan"
  | "exceptions";

export type PersonQuickAction = {
  key: string;
  label: string;
  href: string;
  required_function?: FunctionKey;
};

export type PersonMyWorkLayout = {
  dashboard_type: PersonDashboardType;
  title: string;
  description: string;
  visible_sections: MyWorkSection[];
  quick_actions: PersonQuickAction[];
  allowed_forms: OperationalFormDefinition[];
  allowed_modules: string[];
  show_search: boolean;
  show_scan: boolean;
  show_team_overview: boolean;
  show_approvals: boolean;
  show_analytics: boolean;
  field_visibility: Record<string, boolean>;
};

const EXTERNAL_WORKER_TYPES = new Set(["karigar", "tailor", "dyer", "finisher", "embroiderer", "jobber", "external_workshop"]);
const WORKER_FORM_KEYS = new Set([
  "purchase_entry",
  "invoice_review",
  "supplier_item_mapping",
  "product_intake",
  "purchase_return",
  "barcode_printing",
  "inward_stock",
  "godown_transfer",
  "branch_transfer",
  "physical_stock_verification",
  "opening_stock",
  "closing_stock",
  "stock_adjustment",
  "job_issue",
  "assign_external_worker",
  "print_issue_slip",
  "job_receive",
  "qc_check",
  "correction_rework",
  "consume_material",
  "upload_job_photo",
  "finished_good_creation",
]);

function roleValue(person: PersonProfile) {
  return String(person.role_preset || person.role_label || "viewer").toLowerCase();
}

export function normalizePersonProfileType(person: PersonProfile): PersonProfileType {
  if (person.profile_type) return person.profile_type;
  const partyType = String(person.metadata?.party_type || person.metadata?.external_party_type || "").toLowerCase();
  if (EXTERNAL_WORKER_TYPES.has(partyType) || person.role_category === "production_partner") return "external_worker";
  if (partyType === "supplier" || partyType === "manufacturer" || person.role_category === "supplier_manufacturer") return "supplier";
  if (partyType === "customer" || roleValue(person) === "customer") return "customer";
  if (person.linked_user_id) return "internal_user";
  return "other";
}

export function getDashboardTypeForPerson(person: PersonProfile): PersonDashboardType {
  if (normalizePersonProfileType(person) === "external_worker") return "external_worker_profile_layout";
  const role = roleValue(person);
  const department = String(person.department || "").toLowerCase();
  if (["owner", "admin"].includes(role)) return "owner_admin_dashboard";
  if (["sales", "salesperson"].includes(role) || department === "sales") return "sales_dashboard";
  return "warehouse_dashboard";
}

export function appRoleForPerson(person: PersonProfile): AppRole {
  const dashboard = getDashboardTypeForPerson(person);
  if (dashboard === "owner_admin_dashboard") return roleValue(person) === "admin" ? "admin" : "owner";
  if (dashboard === "sales_dashboard") return "sales";
  if (dashboard === "external_worker_profile_layout") return "production";
  if (dashboard === "warehouse_dashboard") return "manager";
  const mapped = mapPersonaRoleToAppRole(roleValue(person));
  return ["owner", "admin", "manager", "purchase", "production", "inventory", "sales", "viewer"].includes(String(mapped)) ? mapped as AppRole : "viewer";
}

export function getFunctionAccessForPerson(person: PersonProfile, access?: EntityAccess | null): FunctionKey[] {
  const role = appRoleForPerson(person);
  const dashboard = getDashboardTypeForPerson(person);
  const roleFunctions: FunctionKey[] = dashboard === "external_worker_profile_layout"
      ? ["view_product_passport"]
      : dashboard === "warehouse_dashboard"
        ? getFunctionsForUser(role).filter((key) => !["sales_entry", "add_to_cart", "checkout", "customer_followup", "request_discount", "request_catalogue_photo", "show_similar_products", "alteration_request", "return_request", "approve_discount", "approve_rate", "view_analytics", "manage_permissions", "override_records", "record_external_worker_payment_later"].includes(key))
        : getFunctionsForUser(role);
  const explicit = new Set((person.function_access || []).filter((key): key is FunctionKey => (FUNCTION_KEYS as readonly string[]).includes(key)));
  const grants = access?.permissions || {};
  const values = new Set(roleFunctions);
  explicit.forEach((key) => values.add(key));
  Object.entries(grants).forEach(([key, allowed]) => {
    if (!(FUNCTION_KEYS as readonly string[]).includes(key)) return;
    if (!allowed) values.delete(key as FunctionKey);
    else values.add(key as FunctionKey);
  });
  return Array.from(values);
}

const QUICK_ACTIONS: Record<PersonDashboardType, PersonQuickAction[]> = {
  owner_admin_dashboard: [
    { key: "assign_task", label: "Assign task", href: "/profiles", required_function: "assign_task" },
    { key: "product_ledger", label: "Product Ledger", href: "/products", required_function: "view_product_ledger" },
    { key: "people", label: "People", href: "/profiles", required_function: "manage_people" },
    { key: "item_master", label: "Item Master", href: "/inventory?tab=item-master", required_function: "item_master_edit" },
    { key: "analytics", label: "Analytics", href: "/inventory?tab=analysis", required_function: "view_analytics" },
  ],
  operations_manager_dashboard: [
    { key: "job_issue", label: "Create job issue", href: "/production/job-issue", required_function: "create_job_issue" },
    { key: "receive_work", label: "Receive work", href: "/production/job-receive", required_function: "receive_work" },
    { key: "transfer", label: "Transfer location", href: "/production/godown-transfer", required_function: "godown_transfer" },
    { key: "invoice_review", label: "Review invoice", href: "/purchase?tab=purchases", required_function: "review_invoice" },
  ],
  purchase_dashboard: [
    { key: "upload_invoice", label: "Upload supplier invoice", href: "/purchase?open=invoice", required_function: "upload_invoice" },
    { key: "invoice_review", label: "Review invoice", href: "/purchase?tab=purchases", required_function: "review_invoice" },
    { key: "purchase_entry", label: "Purchase entry", href: "/purchase?tab=purchases", required_function: "purchase_entry" },
    { key: "product_intake", label: "Product intake", href: "/purchase?open=product", required_function: "product_intake" },
  ],
  warehouse_dashboard: [
    { key: "inward_stock", label: "Inward stock", href: "/inventory", required_function: "inward_stock" },
    { key: "print_barcode", label: "Print barcode", href: "/inventory", required_function: "print_barcode" },
    { key: "transfer", label: "Godown transfer", href: "/production/godown-transfer", required_function: "godown_transfer" },
    { key: "stock_verification", label: "Stock verification", href: "/inventory", required_function: "stock_verification" },
  ],
  production_manager_dashboard: [
    { key: "job_issue", label: "Create job issue", href: "/production/job-issue", required_function: "create_job_issue" },
    { key: "receive_work", label: "Receive work", href: "/production/job-receive", required_function: "receive_work" },
    { key: "qc", label: "QC check", href: "/production/qc-correction", required_function: "qc_check" },
    { key: "workers", label: "External workers", href: "/profiles?type=external_worker", required_function: "view_external_worker_ledger" },
  ],
  sales_dashboard: [
    { key: "browse", label: "Browse sale-ready products", href: "/sales?view=browse", required_function: "browse_sale_products" },
    { key: "cart", label: "Open cart", href: "/sales?view=cart", required_function: "add_to_cart" },
    { key: "checkout", label: "Checkout", href: "/sales?view=cart", required_function: "checkout" },
    { key: "customers", label: "Customers", href: "/customers", required_function: "customer_followup" },
  ],
  catalogue_designer_dashboard: [
    { key: "products", label: "Find product", href: "/products", required_function: "view_product_passport" },
    { key: "fingerprint", label: "Visual Fingerprint", href: "/products", required_function: "edit_visual_fingerprint" },
    { key: "catalogue", label: "Catalogue readiness", href: "/sales?view=browse", required_function: "approve_catalogue_ready" },
  ],
  accounts_dashboard_later: [],
  external_worker_profile_layout: [],
};

const SECTION_LAYOUTS: Record<PersonDashboardType, MyWorkSection[]> = {
  owner_admin_dashboard: ["approvals", "overdue", "blocked", "owner_attention", "search_scan", "quick_actions", "team_overview", "recently_submitted", "exceptions"],
  operations_manager_dashboard: ["overdue", "blocked", "department_queue", "search_scan", "quick_actions", "team_overview", "external_due", "recently_submitted", "exceptions"],
  purchase_dashboard: ["assigned_work", "search_scan", "required_forms", "quick_actions", "recently_submitted"],
  warehouse_dashboard: ["assigned_work", "search_scan", "required_forms", "quick_actions", "recently_submitted"],
  production_manager_dashboard: ["overdue", "assigned_work", "external_due", "search_scan", "required_forms", "quick_actions", "recently_submitted", "exceptions"],
  sales_dashboard: ["assigned_work", "search_scan", "required_forms", "quick_actions", "recently_submitted"],
  catalogue_designer_dashboard: ["assigned_work", "search_scan", "required_forms", "quick_actions", "recently_submitted"],
  accounts_dashboard_later: ["assigned_work", "search_scan", "recently_submitted"],
  external_worker_profile_layout: ["assigned_work", "recently_submitted"],
};

const LAYOUT_COPY: Record<PersonDashboardType, { title: string; description: string }> = {
  owner_admin_dashboard: { title: "Owner control", description: "Approvals, exceptions, delegated work, and team activity across the operating system." },
  operations_manager_dashboard: { title: "Operations control", description: "Overdue work, department queues, external due-backs, and workflow exceptions." },
  purchase_dashboard: { title: "Purchase work", description: "Invoices, supplier mapping, intake, and hand-off tasks assigned to you." },
  warehouse_dashboard: { title: "Warehouse work", description: "Inward stock, labels, transfers, verification, and location issues assigned to you." },
  production_manager_dashboard: { title: "Production work", description: "Issue, receive, QC, correction, and external-worker due-back control." },
  sales_dashboard: { title: "Sales work", description: "Carts, customer follow-ups, checkout, discounts, alterations, and returns." },
  catalogue_designer_dashboard: { title: "Catalogue work", description: "Product photography, taxonomy, Visual Fingerprint, and catalogue readiness." },
  accounts_dashboard_later: { title: "Accounts work", description: "Accounting functions are not enabled in this phase." },
  external_worker_profile_layout: { title: "Assigned work", description: "Only work explicitly linked to this external profile is shown." },
};

const DEFAULT_FIELD_VISIBILITY: Record<PersonDashboardType, Record<string, boolean>> = {
  owner_admin_dashboard: { all: true },
  operations_manager_dashboard: { operational: true, supplier_cost: false, gross_margin: false, owner_notes: false },
  purchase_dashboard: { purchase_rate: true, supplier_cost: true, supplier_payment: false, gross_margin: false, customer_private_notes: false, owner_notes: false },
  warehouse_dashboard: { inventory: true, supplier_cost: false, purchase_rate: false, worker_payment: false, gross_margin: false, customer_private_notes: false, owner_notes: false, internal_qc_photos: false },
  production_manager_dashboard: { production: true, karigar_rate: false, worker_payment: false, gross_margin: false, customer_private_notes: false, owner_notes: false },
  sales_dashboard: { sales: true, supplier_cost: false, purchase_rate: false, karigar_rate: false, worker_payment: false, gross_margin: false, net_margin: false, supplier_payment: false, internal_qc_photos: false, owner_notes: false },
  catalogue_designer_dashboard: { visual: true, supplier_cost: false, purchase_rate: false, karigar_rate: false, worker_payment: false, gross_margin: false, supplier_payment: false, customer_private_notes: false, owner_notes: false },
  accounts_dashboard_later: { accounting_ledger: true, supplier_payment: true, worker_payment: true },
  external_worker_profile_layout: { assigned_work: true, own_rate: true, supplier_cost: false, gross_margin: false, customer_private_notes: false, owner_notes: false },
};

export function getMyWorkLayoutForPerson({
  personProfile,
  functionAccess,
}: {
  personProfile: PersonProfile;
  functionAccess: FunctionKey[];
  workItems: WorkItem[];
  recentlySubmittedForms: unknown[];
}): PersonMyWorkLayout {
  const dashboard = getDashboardTypeForPerson(personProfile);
  const allowed = new Set(functionAccess);
  const profileForms = personProfile.allowed_forms;
  const forms = operationalForms.filter((form) => {
    if (profileForms?.length && !profileForms.includes(form.form_key)) return false;
    return form.allowed_functions.some((key) => allowed.has(key));
  });
  const actions = QUICK_ACTIONS[dashboard].filter((action) => !action.required_function || allowed.has(action.required_function));
  const moduleSet = new Set<string>(forms.map((form) => form.module));
  actions.forEach((action) => {
    const moduleName = action.href.split("?")[0].split("/").filter(Boolean)[0];
    if (moduleName) moduleSet.add(moduleName);
  });
  const allowedModules = personProfile.allowed_modules?.length ? personProfile.allowed_modules : Array.from(moduleSet);
  const sections = personProfile.visible_sections?.length ? personProfile.visible_sections as MyWorkSection[] : SECTION_LAYOUTS[dashboard];
  const copy = LAYOUT_COPY[dashboard];
  return {
    dashboard_type: dashboard,
    title: copy.title,
    description: copy.description,
    visible_sections: sections,
    quick_actions: actions,
    allowed_forms: forms,
    allowed_modules: allowedModules,
    show_search: personProfile.search_enabled ?? dashboard !== "external_worker_profile_layout",
    show_scan: personProfile.scan_enabled ?? ["warehouse_dashboard", "production_manager_dashboard", "sales_dashboard", "catalogue_designer_dashboard", "operations_manager_dashboard", "owner_admin_dashboard"].includes(dashboard),
    show_team_overview: ["owner_admin_dashboard", "operations_manager_dashboard"].includes(dashboard),
    show_approvals: dashboard === "owner_admin_dashboard" || allowed.has("approve_rate") || allowed.has("approve_discount"),
    show_analytics: allowed.has("view_analytics"),
    field_visibility: { ...DEFAULT_FIELD_VISIBILITY[dashboard], ...(personProfile.field_visibility || {}) },
  };
}

function nav(href: string, label: string, icon: PersonaNavItem["icon"]): PersonaNavItem {
  return { href, label, icon };
}

/**
 * Satvaseekr has exactly two product experiences on one backend:
 * - "analytics": owner (and senior operational heads explicitly granted analytics)
 * - "os": every other internal operational user
 */
export type SatvaseekrExperience = "analytics" | "os";
export type SatvaseekrProductExperience = "owner" | "salesperson" | "worker";

export function getProductExperienceForPerson(person: PersonProfile): SatvaseekrProductExperience {
  const dashboard = getDashboardTypeForPerson(person);
  if (dashboard === "owner_admin_dashboard") return "owner";
  if (dashboard === "sales_dashboard") return "salesperson";
  return "worker";
}

export function getExperienceForPerson(person: PersonProfile, functionAccess: FunctionKey[]): SatvaseekrExperience {
  return getProductExperienceForPerson(person) === "owner" && functionAccess.includes("view_analytics") ? "analytics" : "os";
}

export function getLandingRouteForPerson(person: PersonProfile, functionAccess: FunctionKey[]): string {
  const experience = getProductExperienceForPerson(person);
  if (experience === "owner") return "/owner";
  if (experience === "salesperson") return "/sales";
  return "/my-work";
}

/** Desktop Owner Workspace intelligence navigation (not Worker operational forms). */
export function getOwnerWorkspaceNavigation(): PersonaNavItem[] {
  return [
    nav("/owner", "Overview", "home"),
    nav("/owner/inventory", "Inventory", "inventory"),
    nav("/owner/sales", "Sales", "sales"),
    nav("/owner/production", "Production", "production"),
    nav("/owner/customers", "Customers", "customers"),
    nav("/owner/suppliers", "Suppliers", "purchases"),
    nav("/owner/ask", "Ask Satvaseekr", "messages"),
  ];
}

/** Owner Workspace access: Owner/Admin dashboards, or explicit open flag for demos. */
export function canAccessOwnerWorkspace(person: PersonProfile | null | undefined): boolean {
  if (typeof process !== "undefined" && process.env.NEXT_PUBLIC_OWNER_OPEN === "1") {
    return true;
  }
  if (!person) return false;
  return getProductExperienceForPerson(person) === "owner";
}

/**
 * Primary navigation. Analytics users get exactly the four intelligence
 * sections; OS users get no sidebar navigation (the OS top form nav is their
 * navigation).
 */
export function getNavigationForPerson(person: PersonProfile, functionAccess: FunctionKey[]): PersonaNavItem[] {
  const experience = getProductExperienceForPerson(person);
  if (experience === "owner") {
    return getOwnerWorkspaceNavigation();
  }
  if (experience === "salesperson") return [nav("/sales", "Sales", "sales")];
  return [
    nav("/my-work", "My Work", "work"),
    nav("/master", "Master", "products"),
  ];
}

const SENSITIVE_FIELDS = new Set(["supplier_cost", "purchase_rate", "karigar_rate", "worker_payment", "gross_margin", "net_margin", "supplier_payment", "customer_private_notes", "owner_notes", "internal_qc_photos", "accounting_ledger"]);

export function canPersonViewField(person: PersonProfile, fieldKey: string): boolean {
  const visibility = { ...DEFAULT_FIELD_VISIBILITY[getDashboardTypeForPerson(person)], ...(person.field_visibility || {}) };
  if (visibility.all) return true;
  if (fieldKey in visibility) return Boolean(visibility[fieldKey]);
  return !SENSITIVE_FIELDS.has(fieldKey);
}

const REQUIRED_FUNCTION_BY_WORK_TYPE: Record<string, FunctionKey> = {
  invoice_needs_review: "review_invoice",
  review_invoice: "review_invoice",
  supplier_item_mapping: "supplier_item_mapping",
  complete_product_code: "item_master_edit",
  barcode_inward: "print_barcode",
  inward_stock: "inward_stock",
  send_to_production: "create_job_issue",
  job_receive_due: "receive_work",
  overdue_job_receive: "receive_work",
  receive_work: "receive_work",
  qc_check: "qc_check",
  correction_work_needed: "create_correction",
  discount_approval_needed: "approve_discount",
  rate_approval_needed: "approve_rate",
  cart_pending_checkout: "checkout",
  catalogue_photo_needed: "upload_catalogue_photo",
  alteration_pending: "alteration_request",
  reorder_item: "purchase_entry",
};

export function findEligiblePeopleForWorkItem({
  workItemType,
  businessId,
  location,
  department,
  explicitPersonId,
  people,
  users,
  entityAccess,
}: {
  workItemType: string;
  businessId: string;
  location?: string | null;
  department?: string | null;
  explicitPersonId?: string | null;
  people: PersonProfile[];
  users: User[];
  entityAccess: EntityAccess[];
}): PersonProfile[] {
  const explicit = explicitPersonId ? people.find((person) => person.id === explicitPersonId && person.status === "active") : null;
  if (explicit) return [explicit];
  const requiredFunction = REQUIRED_FUNCTION_BY_WORK_TYPE[workItemType];
  const internal = people.filter((person) => person.business_group_id === businessId && person.status === "active" && normalizePersonProfileType(person) === "internal_user" && person.linked_user_id);
  const eligible = internal.filter((person) => {
    if (!requiredFunction) return true;
    const user = users.find((entry) => entry.id === person.linked_user_id);
    const access = entityAccess.find((entry) => entry.user_id === person.linked_user_id && (!person.entity_id || entry.company_entity_id === person.entity_id));
    const functions = getFunctionAccessForPerson({ ...person, role_preset: person.role_preset || user?.role || person.role_label }, access);
    return functions.includes(requiredFunction);
  });
  const score = (person: PersonProfile) => {
    let value = 0;
    if (department && String(person.department || "").toLowerCase() === department.toLowerCase()) value += 4;
    if (location && person.assigned_location_id === location) value += 3;
    if (["owner", "admin"].includes(roleValue(person))) value -= 1;
    return value;
  };
  const ranked = eligible.sort((a, b) => score(b) - score(a));
  if (ranked.length) return ranked;
  return internal.filter((person) => ["owner", "admin"].includes(roleValue(person)));
}

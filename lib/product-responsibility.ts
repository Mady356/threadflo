import type * as T from "@/lib/os-types";
import type { ProductCurrentResponsibility } from "@/lib/os-foundation-types";

export type ProductResponsibilityInput = {
  productPassport: T.Product;
  productVersions?: T.ProductVersion[];
  jobIssues?: T.JobIssueSlip[];
  jobs?: T.ProductionJob[];
  inventoryMovements?: T.InventoryMovement[];
  purchaseInvoices?: T.PurchaseEntry[];
  purchaseLines?: T.PurchaseLineItem[];
  salesCarts?: T.CustomerCart[];
  cartItems?: T.CustomerCartItem[];
  salesRecords?: T.SaleEntry[];
  saleLines?: T.SaleLineItem[];
  profiles?: T.PersonProfile[];
  customers?: T.CustomerPassport[];
  parties?: T.ExternalParty[];
  locations?: T.InventoryLocation[];
};

function parseDate(value?: string | null) {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function getProductCurrentResponsibility(input: ProductResponsibilityInput): ProductCurrentResponsibility {
  const {
    productPassport,
    productVersions = [],
    jobIssues = [],
    jobs = [],
    purchaseInvoices = [],
    purchaseLines = [],
    salesCarts = [],
    cartItems = [],
    salesRecords = [],
    saleLines = [],
    profiles = [],
    customers = [],
    parties = [],
    locations = [],
  } = input;

  const productId = productPassport.id;
  const currentVersion = [...productVersions].filter((v) => v.product_passport_id === productId).sort((a, b) => a.version_number - b.version_number).at(-1) || null;
  const activeJob = jobs.find((job) => job.product_id === productId && ["sent", "acknowledged", "in_progress", "correction_needed"].includes(job.status));
  const activeIssue = jobIssues.find((issue) => issue.product_id === productId);
  const pendingPurchase = purchaseLines
    .filter((line) => (line.mapped_product_passport_id === productId || line.product_id === productId) && line.mapping_status !== "mapped" && line.mapping_status !== "ignored")
    .map((line) => purchaseInvoices.find((purchase) => purchase.id === line.purchase_entry_id))
    .find(Boolean);
  const activeCartItem = cartItems.find((item) => item.product_passport_id === productId && item.status === "active");
  const activeCart = activeCartItem ? salesCarts.find((cart) => cart.id === activeCartItem.customer_cart_id && cart.status === "active") : null;
  const saleLine = saleLines.find((line) => line.product_id === productId);
  const sale = saleLine ? salesRecords.find((entry) => entry.id === saleLine.sale_entry_id && entry.status === "confirmed") : null;

  if (sale) {
    const customer = customers.find((row) => row.id === sale.customer_passport_id);
    return {
      current_holder_name: customer?.display_name || sale.customer_name || "Customer",
      current_owner_role: "sales",
      current_responsibility_label: `Sold to ${customer?.display_name || sale.customer_name || "customer"}`,
      responsibility_reason: `Sale record ${sale.invoice_number || sale.id}`,
      linked_record_type: "sale_entry",
      linked_record_id: sale.id,
      since_date: sale.sale_date,
      is_overdue: false,
      confidence: "definite",
    };
  }

  if (activeCart && activeCartItem) {
    const customer = customers.find((row) => row.id === activeCart.customer_passport_id);
    return {
      current_holder_name: customer?.display_name || "Customer cart",
      current_owner_role: "sales",
      current_responsibility_label: customer ? `With ${customer.display_name} in cart` : "In active customer cart",
      responsibility_reason: `Cart ${activeCart.id}`,
      linked_record_type: "customer_cart",
      linked_record_id: activeCart.id,
      since_date: activeCartItem.created_at,
      is_overdue: false,
      confidence: "definite",
    };
  }

  if (activeJob || activeIssue) {
    const party = parties.find((row) => row.id === (activeJob?.assigned_party_id || activeIssue?.issued_to_party_id));
    const profile = profiles.find((row) => row.linked_external_party_id === party?.id);
    const due = activeJob?.due_date || activeIssue?.expected_return_date || null;
    const dueDate = parseDate(due);
    const isOverdue = dueDate ? dueDate.getTime() < Date.now() : false;
    return {
      current_holder_profile_id: profile?.id || null,
      current_holder_name: party?.name || profile?.name || "Assigned worker",
      current_owner_role: "production",
      current_responsibility_label: party ? `With ${party.name} for production work` : "In active production",
      responsibility_reason: activeIssue ? `Job issue ${activeIssue.slip_number || activeIssue.id}` : `Production job ${activeJob?.id}`,
      linked_record_type: activeIssue ? "job_issue_slip" : "production_job",
      linked_record_id: activeIssue?.id || activeJob?.id || null,
      since_date: activeIssue?.issue_date || activeJob?.created_at || null,
      due_date: due,
      is_overdue: isOverdue,
      confidence: party || profile ? "definite" : "inferred",
    };
  }

  if (pendingPurchase) {
    return {
      current_owner_role: "purchase",
      current_responsibility_label: "With Purchase team for invoice review",
      responsibility_reason: `Purchase ${pendingPurchase.invoice_number || pendingPurchase.id} needs mapping`,
      linked_record_type: "purchase_entry",
      linked_record_id: pendingPurchase.id,
      since_date: pendingPurchase.created_at,
      is_overdue: pendingPurchase.status === "pending_review",
      confidence: "definite",
    };
  }

  const location = locations.find((row) => row.id === (currentVersion?.location || productPassport.current_location_id));
  if (location) {
    const ready = currentVersion?.stage === "ready_for_sale" || ["ready_for_sale", "in_stock", "ready"].includes(String(productPassport.status));
    return {
      current_holder_name: location.name,
      current_owner_role: "warehouse",
      current_responsibility_label: ready ? `In ${location.name}, ready for sale` : `In ${location.name}`,
      responsibility_reason: "Current stock location",
      linked_record_type: "inventory_location",
      linked_record_id: location.id,
      since_date: currentVersion?.created_at || productPassport.updated_at,
      is_overdue: false,
      confidence: "definite",
    };
  }

  if (!productPassport.current_location_id && !currentVersion?.location) {
    return {
      current_responsibility_label: "Location missing",
      responsibility_reason: "No location or holder record found",
      is_overdue: true,
      confidence: "unknown",
    };
  }

  return {
    current_responsibility_label: "No current responsibility assigned",
    responsibility_reason: "No active job, cart, sale, or location record found",
    is_overdue: false,
    confidence: "unknown",
  };
}

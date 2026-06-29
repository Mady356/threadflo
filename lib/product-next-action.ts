import type { ProductPassportLifecycleState } from "@/lib/product-passport-lifecycle";
import type { OwnerAttentionItem, ProductCurrentResponsibility, ProductNextAction, ProductNextActionType, TrackingRole } from "@/lib/os-foundation-types";

const hrefFor = (productId: string, tab: string, milestone: string) => `/products/${productId}?tab=${tab}&milestone=${milestone}`;

function mapLifecycleToActionType(label: string): ProductNextActionType {
  const normalized = label.toLowerCase();
  if (normalized.includes("product code")) return "complete_code";
  if (normalized.includes("barcode") || normalized.includes("label")) return "print_label";
  if (normalized.includes("production")) return "send_production";
  if (normalized.includes("receive")) return "receive_work";
  if (normalized.includes("rate")) return "approve_rate";
  if (normalized.includes("catalogue")) return "add_catalogue_photo";
  if (normalized.includes("cart")) return "add_to_cart";
  if (normalized.includes("checkout")) return "checkout";
  if (normalized.includes("sale")) return "review_sale";
  if (normalized.includes("qc")) return "resolve_qc";
  if (normalized.includes("location")) return "assign_location";
  if (normalized.includes("supplier")) return "map_supplier_code";
  return "other";
}

function ownerRoleForAction(type: ProductNextActionType, role?: TrackingRole): string | null {
  if (type === "complete_code" || type === "map_supplier_code" || type === "review_invoice") return "purchase";
  if (type === "send_production" || type === "receive_work" || type === "approve_rate" || type === "resolve_qc") return "production";
  if (type === "print_label" || type === "assign_location") return "warehouse";
  if (type === "add_catalogue_photo") return role === "designer" ? "designer" : "production";
  if (type === "add_to_cart" || type === "checkout" || type === "review_sale") return "sales";
  return null;
}

export function getProductNextAction(input: {
  productPassportId: string;
  lifecycleState: ProductPassportLifecycleState;
  currentResponsibility?: ProductCurrentResponsibility;
  ownerAttentionItems?: OwnerAttentionItem[];
  role?: TrackingRole;
}): ProductNextAction {
  const { productPassportId, lifecycleState, currentResponsibility, ownerAttentionItems = [], role } = input;
  const urgent = ownerAttentionItems.find((item) => item.severity === "urgent" || item.severity === "high");

  if (urgent?.reason === "qc_failed" || urgent?.reason === "qc_pending") {
    return {
      next_action_label: "Resolve QC issue",
      next_action_type: "resolve_qc",
      next_action_owner_role: "production",
      next_action_href: hrefFor(productPassportId, "production", "qc"),
      next_action_tab: "production",
      next_action_milestone: "qc",
    };
  }

  if (urgent?.reason === "invoice_line_unmapped") {
    return {
      next_action_label: "Map supplier item code",
      next_action_type: "map_supplier_code",
      next_action_owner_role: "purchase",
      next_action_href: hrefFor(productPassportId, "purchase", "supplier-code"),
      next_action_tab: "purchase",
      next_action_milestone: "supplier-code",
    };
  }

  if (urgent?.reason === "location_missing") {
    return {
      next_action_label: "Assign location",
      next_action_type: "assign_location",
      next_action_owner_role: "warehouse",
      next_action_href: hrefFor(productPassportId, "inventory", "location"),
      next_action_tab: "inventory",
      next_action_milestone: "location",
    };
  }

  const type = mapLifecycleToActionType(lifecycleState.nextAction);
  const ownerRole = ownerRoleForAction(type, role) || currentResponsibility?.current_owner_role || null;

  return {
    next_action_label: lifecycleState.nextAction,
    next_action_type: type,
    next_action_owner_role: ownerRole,
    next_action_due_date: currentResponsibility?.due_date || null,
    next_action_href: lifecycleState.nextActionHref,
    next_action_tab: lifecycleState.currentMajorTab,
    next_action_milestone: lifecycleState.currentMilestone,
    disabled_reason: lifecycleState.blockedMilestones.includes(`${lifecycleState.currentMajorTab}:${lifecycleState.currentMilestone}`)
      ? "Current milestone is blocked by missing prerequisites"
      : null,
  };
}

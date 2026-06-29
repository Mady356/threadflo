import type * as T from "@/lib/os-types";
import type { CustomerInteractionReason } from "@/lib/os-foundation-types";

export type RecordCustomerInteractionInput = {
  customerPassportId?: string | null;
  customerId?: string | null;
  productPassportId: string;
  productVersionId?: string | null;
  salesUserId: string;
  interactionType: T.InteractionType;
  reason?: CustomerInteractionReason | null;
  occasion?: string | null;
  notes?: string | null;
  linkedCartId?: string | null;
  linkedSaleId?: string | null;
  createdAt?: string;
};

export function recordCustomerInteraction(input: RecordCustomerInteractionInput): T.CustomerInteraction {
  return {
    id: `ci-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    customer_id: input.customerId || null,
    customer_passport_id: input.customerPassportId || null,
    product_id: input.productPassportId,
    product_version_id: input.productVersionId || null,
    salesperson_id: input.salesUserId,
    interaction_type: input.interactionType,
    reason: input.reason || null,
    occasion: input.occasion || null,
    notes: input.notes || null,
    created_at: input.createdAt || new Date().toISOString(),
  };
}

export function getCustomerInteractionsForProduct(interactions: T.CustomerInteraction[], productPassportId: string) {
  return interactions
    .filter((row) => row.product_id === productPassportId)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export function getCustomerInteractionsForCustomer(interactions: T.CustomerInteraction[], customerPassportId: string) {
  return interactions
    .filter((row) => row.customer_passport_id === customerPassportId || row.customer_id === customerPassportId)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export function interactionEventType(interactionType: T.InteractionType) {
  const map: Partial<Record<T.InteractionType, string>> = {
    shown: "customer_shown",
    liked: "customer_liked",
    rejected: "customer_rejected",
    shortlisted: "customer_liked",
    carted: "added_to_cart",
    removed_from_cart: "removed_from_cart",
    sold: "sold",
    returned: "returned",
  };
  return map[interactionType] || "customer_shown";
}

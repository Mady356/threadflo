import type { InventoryAgeingSummary } from "@/lib/owner/types";
import type { RecommendedAction } from "@/lib/owner/types";

export function buildAgeingRecommendedActions(ageing: InventoryAgeingSummary): RecommendedAction[] {
  const productIds = ageing.products.slice(0, 20).map((p) => p.productId);
  const topSupplier = ageing.bySupplier[0];

  return [
    {
      id: "action-transfer-ageing",
      type: "transfer_stock",
      label: "Move ageing products to another location",
      description: "Opens Worker godown transfer with ageing items available to select.",
      entityIds: productIds,
      actionMode: "open_worker_form",
      supported: true,
      href: `/transfer?from=owner&insight=inventory_ageing&productIds=${encodeURIComponent(productIds.slice(0, 8).join(","))}`,
      formKey: "godown_transfer",
    },
    {
      id: "action-view-customers",
      type: "view_customers",
      label: "Reach out to previous customers",
      description: "Review customers who bought similar categories.",
      actionMode: "open_record",
      supported: true,
      href: "/owner/customers",
    },
    {
      id: "action-view-supplier",
      type: "review_supplier",
      label: topSupplier
        ? `Review purchasing from ${topSupplier.name}`
        : "Review supplier purchasing",
      description: "Opens supplier concentration for ageing stock.",
      entityIds: topSupplier ? [topSupplier.id] : undefined,
      actionMode: "open_record",
      supported: true,
      href: topSupplier ? `/profiles/${topSupplier.id}` : "/owner/suppliers",
    },
    {
      id: "action-discount-campaign",
      type: "create_discount",
      label: "Run a targeted discount",
      description: "Campaign builder is not enabled yet.",
      entityIds: productIds,
      actionMode: "future_action",
      supported: false,
    },
    {
      id: "action-create-collection",
      type: "create_collection",
      label: "Create a curated collection",
      description: "Collection builder is not enabled yet.",
      actionMode: "future_action",
      supported: false,
    },
  ];
}

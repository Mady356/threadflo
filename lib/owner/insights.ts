import {
  formatAgeingHeadline,
  getBusinessToday,
  getInventoryAgeing,
  getInventorySummary,
  getProductionSummary,
  getSalesSummary,
  getSalesVelocity,
  type OwnerAnalyticsInput,
} from "@/lib/owner/analytics";
import { buildAgeingRecommendedActions } from "@/lib/owner/actions";
import { formatOwnerInr, formatOwnerPct } from "@/lib/owner/format";
import type { OwnerInsight, RecommendedAction } from "@/lib/owner/types";

export function buildOwnerInsights(input: OwnerAnalyticsInput): OwnerInsight[] {
  const generatedAt = (input.asOf || new Date()).toISOString();
  const insights: OwnerInsight[] = [];
  const ageing = getInventoryAgeing(input, 90);
  const inventory = getInventorySummary(input);
  const production = getProductionSummary(input);
  const sales = getSalesSummary(input);
  const velocity = getSalesVelocity(input, 30);
  const today = getBusinessToday(input);

  if (ageing.productCount > 0 && ageing.totalValue > 0) {
    const headline = formatAgeingHeadline(ageing);
    insights.push({
      id: "insight-inventory-ageing-90",
      businessId: input.businessId,
      domain: "inventory",
      type: "inventory_ageing",
      title: headline.title,
      summary: headline.summary,
      severity: ageing.totalValue >= 100_000 ? "important" : "attention",
      metric: {
        value: ageing.totalValue,
        unit: "INR",
        formatted: formatOwnerInr(ageing.totalValue),
      },
      supportingEntityIds: ageing.products.slice(0, 47).map((p) => p.productId),
      explanationAvailable: true,
      recommendedActions: buildAgeingRecommendedActions(ageing),
      generatedAt,
      href: "/owner/insights/insight-inventory-ageing-90",
    });
  }

  if (production.overdueJobs > 0 || production.itemsOutside > 0) {
    const overdueDeep = production.overdueJobs;
    insights.push({
      id: "insight-production-overdue",
      businessId: input.businessId,
      domain: "production",
      type: "production_overdue",
      title: production.itemsOutside > 0
        ? `${production.itemsOutside} items are outside the store with external workers`
        : `${production.overdueJobs} production jobs are overdue`,
      summary: overdueDeep > 0
        ? `${overdueDeep} job${overdueDeep === 1 ? "" : "s"} past due date`
        : `${production.openJobs} open jobs currently tracked`,
      severity: overdueDeep >= 5 ? "important" : "attention",
      metric: {
        value: production.overdueJobs || production.itemsOutside,
        formatted: String(production.overdueJobs || production.itemsOutside),
      },
      explanationAvailable: true,
      recommendedActions: [
        {
          id: "action-review-production",
          type: "review_production",
          label: "Review production",
          description: "Open Worker production workspace",
          actionMode: "open_worker_form",
          supported: true,
          href: "/production",
        },
      ] satisfies RecommendedAction[],
      generatedAt,
      href: "/owner/production",
    });
  }

  const darkAgeing = ageing.byColour.find((row) => /dark/i.test(row.name));
  const pastelSales = velocity.filter((row) => {
    const product = input.products.find((p) => p.id === row.productId);
    const colour = `${product?.color_note || ""} ${input.itemMasters.find((m) => m.id === product?.item_master_id)?.colour || ""}`;
    return /pastel|ivory|peach|lilac|cream|mint|blush/i.test(colour);
  });
  const darkSales = velocity.filter((row) => {
    const product = input.products.find((p) => p.id === row.productId);
    const colour = `${product?.color_note || ""} ${input.itemMasters.find((m) => m.id === product?.item_master_id)?.colour || ""}`;
    return /maroon|brown|black|navy|dark|wine|charcoal/i.test(colour);
  });
  const pastelQty = pastelSales.reduce((sum, row) => sum + row.quantity, 0);
  const darkQty = darkSales.reduce((sum, row) => sum + row.quantity, 0);

  if (pastelQty > 0 && pastelQty > darkQty) {
    const lift = darkQty > 0
      ? Math.round(((pastelQty - darkQty) / darkQty) * 100)
      : null;
    insights.push({
      id: "insight-sales-pastel-velocity",
      businessId: input.businessId,
      domain: "sales",
      type: "category_velocity",
      title: lift != null
        ? `Pastel / light shades sold ${lift}% more units than darker shades in the last 30 days`
        : `Pastel / light shades accounted for more recent unit sales than darker shades`,
      summary: `Pastel/light: ${pastelQty} pcs · Darker: ${darkQty} pcs (last 30 days)`,
      severity: "info",
      comparison: lift != null
        ? { value: lift, direction: "up", period: "30 days", formatted: `+${lift}%` }
        : undefined,
      explanationAvailable: true,
      recommendedActions: [
        {
          id: "action-explore-sales",
          type: "explore_sales",
          label: "Explore sales",
          actionMode: "open_record",
          supported: true,
          href: "/owner/sales",
        },
      ],
      generatedAt,
      href: "/owner/sales",
    });
  } else if (darkAgeing && darkAgeing.percentage >= 40) {
    insights.push({
      id: "insight-inventory-dark-concentration",
      businessId: input.businessId,
      domain: "inventory",
      type: "colour_concentration",
      title: `${formatOwnerPct(darkAgeing.percentage)} of ageing stock is in darker shades`,
      summary: `${formatOwnerInr(darkAgeing.value)} associated with ${darkAgeing.name.toLowerCase()} colours`,
      severity: "info",
      explanationAvailable: true,
      generatedAt,
      href: "/owner/inventory/ageing?days=90",
    });
  }

  if (!insights.length && inventory.totalValue > 0) {
    insights.push({
      id: "insight-inventory-healthy",
      businessId: input.businessId,
      domain: "inventory",
      type: "inventory_summary",
      title: `Inventory on hand is ${formatOwnerInr(inventory.totalValue)}`,
      summary: `${inventory.productCount} products · slow-moving share ${formatOwnerPct(inventory.slowShare)}`,
      severity: "info",
      explanationAvailable: false,
      generatedAt,
      href: "/owner/inventory",
    });
  }

  if (!insights.length && sales.monthTotal > 0) {
    insights.push({
      id: "insight-sales-month",
      businessId: input.businessId,
      domain: "sales",
      type: "sales_summary",
      title: `Sales this month: ${formatOwnerInr(sales.monthTotal)}`,
      summary: `${sales.itemsSold} items · avg ticket ${formatOwnerInr(sales.averageTicket, { compact: false })}`,
      severity: "info",
      explanationAvailable: false,
      generatedAt,
      href: "/owner/sales",
    });
  }

  if (today.ageingSharePct >= 20) {
    const ageingInsight = insights.find((i) => i.id === "insight-inventory-ageing-90");
    if (ageingInsight) ageingInsight.severity = "important";
  }

  return insights;
}

export function getInsightById(input: OwnerAnalyticsInput, insightId: string) {
  return buildOwnerInsights(input).find((insight) => insight.id === insightId) || null;
}

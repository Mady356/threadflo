import { getInventoryAgeing, getOverdueJobs, getSalesVelocity, type OwnerAnalyticsInput } from "@/lib/owner/analytics";
import { formatOwnerInr, formatOwnerPct } from "@/lib/owner/format";
import { getInsightById } from "@/lib/owner/insights";
import type { InsightExplanation } from "@/lib/owner/types";

/**
 * Grounded explanation builder.
 * Converts calculated facts into natural language without inventing causation.
 */
export function buildInsightExplanation(
  input: OwnerAnalyticsInput,
  insightId: string,
): InsightExplanation | null {
  const insight = getInsightById(input, insightId);
  if (!insight) return null;

  if (insight.type === "inventory_ageing" || insightId === "insight-inventory-ageing-90") {
    const ageing = getInventoryAgeing(input, 90);
    const topCategory = ageing.byCategory[0];
    const topSupplier = ageing.bySupplier[0];
    const topTwoSuppliers = ageing.bySupplier.slice(0, 2);
    const twoShare = topTwoSuppliers.reduce((sum, row) => sum + row.percentage, 0);
    const dark = ageing.byColour.find((row) => /dark/i.test(row.name));
    const keyReasons: string[] = [];
    if (topCategory) {
      keyReasons.push(`Large concentration in ${topCategory.name} (${formatOwnerPct(topCategory.percentage)} of ageing value)`);
    }
    if (dark && dark.percentage >= 30) {
      keyReasons.push(`Darker colours represent ${formatOwnerPct(dark.percentage)} of ageing value`);
    }
    if (topTwoSuppliers.length >= 2) {
      keyReasons.push(`${formatOwnerPct(twoShare)} of ageing value is linked to ${topTwoSuppliers.map((s) => s.name).join(" and ")}`);
    } else if (topSupplier) {
      keyReasons.push(`${topSupplier.name} accounts for ${formatOwnerPct(topSupplier.percentage)} of ageing value`);
    }
    keyReasons.push(`${ageing.productCount} products · ${ageing.pieceCount} pcs have not moved in ${ageing.days}+ days`);

    const analysisParts = [
      `Satvaseekr calculated ${formatOwnerInr(ageing.totalValue)} across ${ageing.productCount} products with no recorded movement for ${ageing.days}+ days.`,
      topCategory
        ? `The largest share is associated with ${topCategory.name.toLowerCase()} (${formatOwnerPct(topCategory.percentage)}).`
        : null,
      topSupplier
        ? `Supplier concentration is highest with ${topSupplier.name} (${formatOwnerPct(topSupplier.percentage)}).`
        : null,
      dark
        ? `Colour patterns associated with this stock skew toward ${dark.name.toLowerCase()} (${formatOwnerPct(dark.percentage)}).`
        : null,
    ].filter(Boolean);

    return {
      insightId,
      question: "Why is this stock slow-moving?",
      analysis: analysisParts.join(" "),
      keyReasons,
      caveats: [
        "These patterns are associated with the ageing stock.",
        "Satvaseekr does not claim a single external cause (seasonality, fashion demand, or customer intent) unless that data is recorded in the system.",
      ],
      supporting: {
        byCategory: ageing.byCategory,
        bySupplier: ageing.bySupplier,
        byColour: ageing.byColour,
      },
    };
  }

  if (insight.type === "production_overdue") {
    const overdue = getOverdueJobs(input);
    const deep = overdue.filter((job) => job.daysOverdue >= 14);
    const byParty = new Map<string, number>();
    for (const job of overdue) {
      byParty.set(job.partyName, (byParty.get(job.partyName) || 0) + 1);
    }
    const topParty = Array.from(byParty.entries()).sort((a, b) => b[1] - a[1])[0];
    return {
      insightId,
      question: "Why are these jobs overdue?",
      analysis: [
        `${overdue.length} open jobs are past their due date.`,
        deep.length ? `${deep.length} have been overdue for more than 14 days.` : null,
        topParty ? `The largest share is currently with ${topParty[0]} (${topParty[1]} jobs).` : null,
      ].filter(Boolean).join(" "),
      keyReasons: [
        `${overdue.length} jobs past due`,
        deep.length ? `${deep.length} overdue >14 days` : "Due dates are recorded on job issues",
        topParty ? `${topParty[0]} holds ${topParty[1]} overdue jobs` : "External parties hold open work",
      ],
      caveats: [
        "Overdue status is based on recorded due dates and job status only.",
      ],
      supporting: {
        byCategory: [],
        bySupplier: topParty
          ? [{ id: topParty[0], name: topParty[0], value: topParty[1], percentage: 100 }]
          : [],
        byColour: [],
      },
    };
  }

  if (insight.type === "category_velocity" || insight.type === "colour_concentration") {
    const velocity = getSalesVelocity(input, 30);
    return {
      insightId,
      question: "What does recent sales movement show?",
      analysis: insight.summary,
      keyReasons: velocity.slice(0, 4).map((row) => `${row.title}: ${row.quantity} pcs in 30 days`),
      caveats: [
        "This compares recorded unit sales only. It does not predict future demand.",
      ],
      supporting: {
        byCategory: [],
        bySupplier: [],
        byColour: [],
      },
    };
  }

  return {
    insightId,
    question: insight.title,
    analysis: insight.summary,
    keyReasons: [],
    caveats: ["Limited supporting dimensions are available for this insight."],
    supporting: { byCategory: [], bySupplier: [], byColour: [] },
  };
}

/** Structured facts for Ask Satvaseekr / LLM context builders. */
export function buildOwnerAskContext(input: OwnerAnalyticsInput, insightId?: string) {
  const ageing = getInventoryAgeing(input, 90);
  return {
    inventoryAgeingValue: ageing.totalValue,
    ageingProducts: ageing.productCount,
    ageingPieces: ageing.pieceCount,
    topCategory: ageing.byCategory[0]
      ? { name: ageing.byCategory[0].name, percentage: ageing.byCategory[0].percentage }
      : null,
    topSupplier: ageing.bySupplier[0]
      ? { name: ageing.bySupplier[0].name, percentage: ageing.bySupplier[0].percentage }
      : null,
    colourShares: ageing.byColour.slice(0, 4),
    insightId: insightId || null,
    generatedAt: ageing.generatedAt,
  };
}

import { buildOwnerAskContext } from "@/lib/owner/explain";
import { formatOwnerInr, formatOwnerPct } from "@/lib/owner/format";
import type { OwnerAnalyticsInput } from "@/lib/owner/analytics";

export type OwnerAskMessage = {
  id: string;
  role: "owner" | "satvaseekr";
  text: string;
  followUps?: string[];
  createdAt: string;
};

/**
 * Grounded Ask responses from calculated facts (no LLM inventing numbers).
 * Owner pushback is acknowledged as unverified business context unless saved.
 */
export function answerOwnerQuestion(
  input: OwnerAnalyticsInput,
  question: string,
  opts?: { insightId?: string },
): OwnerAskMessage {
  const q = question.trim().toLowerCase();
  const ctx = buildOwnerAskContext(input, opts?.insightId);
  const now = new Date().toISOString();

  const pushback = /(wedding|season|lead time|you're ignoring|you are ignoring|disagree|wrong)/i.test(question);
  if (pushback) {
    return {
      id: `ask-${Date.now()}`,
      role: "satvaseekr",
      text: [
        "Understood — that changes how we should weigh the risk.",
        "Satvaseekr has not verified wedding-season demand or supplier lead times unless those facts are stored in your records.",
        "I can keep the calculated stock and sales numbers as-is, and treat your note as owner business context for this decision.",
      ].join(" "),
      followUps: [
        "Save this as business context",
        "Show the calculated ageing facts again",
        "What actions are still available?",
      ],
      createdAt: now,
    };
  }

  if (/not moving|ageing|slow|why.*stock|inventory/i.test(q) || opts?.insightId?.includes("ageing")) {
    const lines = [
      `Based on current inventory and movement records:`,
      `• ${formatOwnerInr(ctx.inventoryAgeingValue)} across ${ctx.ageingProducts} products (${ctx.ageingPieces} pcs) has not moved in 90+ days`,
      ctx.topCategory
        ? `• ${ctx.topCategory.name} account for ${formatOwnerPct(ctx.topCategory.percentage)} of that ageing value`
        : null,
      ctx.topSupplier
        ? `• ${ctx.topSupplier.name} is linked to ${formatOwnerPct(ctx.topSupplier.percentage)} of ageing value`
        : null,
      ctx.colourShares[0]
        ? `• Colour share associated with ageing stock: ${ctx.colourShares.map((c) => `${c.name} ${formatOwnerPct(c.percentage)}`).join(", ")}`
        : null,
    ].filter(Boolean);

    return {
      id: `ask-${Date.now()}`,
      role: "satvaseekr",
      text: lines.join("\n"),
      followUps: [
        "Should I discount these?",
        "Show similar products selling faster",
        "Which customers bought similar products?",
        "How much capital is tied up here?",
      ],
      createdAt: now,
    };
  }

  if (/discount/i.test(q)) {
    return {
      id: `ask-${Date.now()}`,
      role: "satvaseekr",
      text: "A targeted discount can free capital, but Satvaseekr does not auto-create campaigns yet. You can transfer stock, review suppliers, or open customer records from Recommended Actions. Discount campaign execution is marked as a future action.",
      followUps: ["Show recommended actions", "Open transfer for ageing items"],
      createdAt: now,
    };
  }

  if (/reorder|selling fastest|what.*sell/i.test(q)) {
    return {
      id: `ask-${Date.now()}`,
      role: "satvaseekr",
      text: "Open Sales in Owner Workspace for fastest-moving products derived from recorded sale lines. Satvaseekr will not invent Instagram or fashion-trend forecasts.",
      followUps: ["Open sales overview", "Why is inventory ageing?"],
      createdAt: now,
    };
  }

  if (/overdue|jobs|production/i.test(q)) {
    return {
      id: `ask-${Date.now()}`,
      role: "satvaseekr",
      text: "Production insights are based on job due dates and open issue slips. Open Production in Owner Workspace to review overdue jobs, then Act through Worker production forms.",
      followUps: ["Open production overview", "Review overdue jobs"],
      createdAt: now,
    };
  }

  if (/capital|tied up|value/i.test(q)) {
    return {
      id: `ask-${Date.now()}`,
      role: "satvaseekr",
      text: ctx.ageingProducts
        ? `${formatOwnerInr(ctx.inventoryAgeingValue)} of inventory value is currently in 90+ day ageing stock (${ctx.ageingProducts} products).`
        : "Not enough ageing inventory is calculated yet from movement history.",
      followUps: ["Why is inventory ageing?", "View ageing items"],
      createdAt: now,
    };
  }

  return {
    id: `ask-${Date.now()}`,
    role: "satvaseekr",
    text: [
      "I can explain facts Satvaseekr has calculated from your purchases, inventory, sales, and production records.",
      ctx.ageingProducts
        ? `Right now, ${formatOwnerInr(ctx.inventoryAgeingValue)} is in 90+ day ageing stock across ${ctx.ageingProducts} products.`
        : "Inventory ageing will appear once purchases, transfers, and sales build movement history.",
    ].join(" "),
    followUps: [
      "Why is inventory ageing?",
      "What is selling fastest?",
      "Which jobs are overdue?",
      "What should I reorder?",
    ],
    createdAt: now,
  };
}

const ASK_STORAGE_KEY = "satvaseekr-owner-ask-history";

export function loadOwnerAskHistory(): OwnerAskMessage[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(ASK_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveOwnerAskHistory(messages: OwnerAskMessage[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(ASK_STORAGE_KEY, JSON.stringify(messages.slice(-40)));
  } catch {
    // preference only
  }
}

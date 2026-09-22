import { buildOwnerAskContext } from "@/lib/owner/explain";
import { formatOwnerInr, formatOwnerPct } from "@/lib/owner/format";
import type { OwnerAnalyticsInput } from "@/lib/owner/analytics";
import { getCustomerSales, getInventoryAgeing, getOverdueJobs } from "@/lib/owner/analytics";
import type { AiEntityRef, AiSuggestedAction } from "@/lib/owner/chat-store";

export type OwnerAskMessage = {
  id: string;
  role: "owner" | "satvaseekr";
  text: string;
  followUps?: string[];
  references?: AiEntityRef[];
  suggested_actions?: AiSuggestedAction[];
  createdAt: string;
};

export type PageAskContext = {
  route?: string;
  domain?: string;
  filters?: Record<string, unknown>;
  selected_entity_ids?: string[];
  productId?: string;
  customerId?: string;
};

/**
 * Grounded Ask responses from calculated facts (no LLM inventing numbers).
 */
export function answerOwnerQuestion(
  input: OwnerAnalyticsInput,
  question: string,
  opts?: { insightId?: string; pageContext?: PageAskContext },
): OwnerAskMessage {
  const q = question.trim().toLowerCase();
  const ctx = buildOwnerAskContext(input, opts?.insightId);
  const now = new Date().toISOString();
  const ageing = getInventoryAgeing(input, 90);
  const page = opts?.pageContext;

  const pushback = /(wedding|season|lead time|you're ignoring|you are ignoring|disagree|wrong)/i.test(question);
  if (pushback) {
    return {
      id: `ask-${Date.now()}`,
      role: "satvaseekr",
      text: "Understood — that changes how we should weigh the risk. Satvaseekr has not verified seasonal demand or supplier lead times unless those facts are stored in your records. I can keep the calculated numbers as-is and treat your note as owner business context.",
      followUps: ["Show the calculated ageing facts again", "What actions are still available?"],
      createdAt: now,
    };
  }

  if (page?.productId || /this (product|item|stock)|hasn't this moved|has not moved/i.test(q)) {
    const productId = page?.productId || ageing.products[0]?.productId;
    const row = ageing.products.find((p) => p.productId === productId);
    if (!row && page?.productId) return { id: `ask-${Date.now()}`, role: "satvaseekr", text: "This selected product is not in the current 90+ day ageing results. Open its Product Passport to inspect stock and movement history.", references: [{ type: "product", id: page.productId, label: input.products.find(p => p.id === page.productId)?.title || "Selected product" }], createdAt: now };
    if (row) {
      return {
        id: `ask-${Date.now()}`,
        role: "satvaseekr",
        text: [
          `${row.title} (${row.code}) has ${row.quantity} ${row.unit} on hand worth ${formatOwnerInr(row.value, { compact: false })}.`,
          `No recorded movement for ${row.daysAged} days.`,
          `Category: ${row.category}. Supplier: ${row.supplierName}.`,
          "These are associations from purchase and movement records — not an external demand forecast.",
        ].join(" "),
        references: [
          { type: "product", id: row.productId, label: row.title, href: `/products/${row.productId}` },
          row.supplierId
            ? { type: "supplier", id: row.supplierId, label: row.supplierName }
            : null,
        ].filter(Boolean) as AiEntityRef[],
        suggested_actions: [
          {
            id: "transfer",
            label: "Create transfer",
            href: `/transfer?from=owner&productIds=${encodeURIComponent(row.productId)}`,
            supported: true,
          },
          {
            id: "view-ageing",
            label: "View ageing items",
            href: "/owner/inventory/ageing?days=90",
            supported: true,
          },
        ],
        followUps: ["What should I do?", "Show similar products selling faster"],
        createdAt: now,
      };
    }
  }

  if (/not moving|ageing|slow|why.*stock|inventory|what should i do/i.test(q) || page?.domain === "inventory") {
    const topProducts = ageing.products.slice(0, 5);
    const lines = [
      `Based on inventory and movement records:`,
      `• ${formatOwnerInr(ctx.inventoryAgeingValue)} across ${ctx.ageingProducts} products (${ctx.ageingPieces} pcs) has not moved in 90+ days`,
      ctx.topCategory
        ? `• ${ctx.topCategory.name} account for ${formatOwnerPct(ctx.topCategory.percentage)} of that ageing value`
        : null,
      ctx.topSupplier
        ? `• ${ctx.topSupplier.name} is linked to ${formatOwnerPct(ctx.topSupplier.percentage)} of ageing value`
        : null,
    ].filter(Boolean);

    return {
      id: `ask-${Date.now()}`,
      role: "satvaseekr",
      text: lines.join("\n"),
      references: topProducts.map((p) => ({
        type: "product" as const,
        id: p.productId,
        label: p.title,
        href: `/products/${p.productId}`,
      })),
      suggested_actions: [
        {
          id: "view-items",
          label: "View ageing products",
          href: "/owner/inventory/items?days=90",
          supported: true,
        },
        {
          id: "transfer",
          label: "Create transfer",
          href: `/transfer?from=owner&productIds=${encodeURIComponent(topProducts.slice(0, 4).map((p) => p.productId).join(","))}`,
          supported: true,
        },
        {
          id: "report",
          label: "Open ageing report",
          href: "/owner/reports/inventory_ageing",
          supported: true,
        },
      ],
      followUps: ["Should I discount these?", "Show similar products selling faster", "How much capital is tied up here?"],
      createdAt: now,
    };
  }

  if (/customer|bought|mrs |sharma|show her/i.test(q) || page?.domain === "customers" || page?.customerId) {
    const customerId = page?.customerId;
    const passport = customerId
      ? input.customerPassports.find((c) => c.id === customerId || c.customer_id === customerId)
      : input.customerPassports[0];
    const sales = passport || customerId ? getCustomerSales(input, passport?.id || customerId!) : [];
    const lines = passport
      ? [
          `${passport.display_name}: ${sales.length} recorded sale(s), total ${formatOwnerInr(sales.reduce((sum, s) => sum + (Number(s.total) || 0), 0), { compact: false })}.`,
          passport.preferred_categories?.length
            ? `Preferred categories on file: ${passport.preferred_categories.join(", ")}.`
            : "No preference fields beyond purchase history are recorded yet.",
        ]
      : ["No customer passport data is available yet."];

    return {
      id: `ask-${Date.now()}`,
      role: "satvaseekr",
      text: lines.join(" "),
      references: passport
        ? [{ type: "customer", id: passport.id, label: passport.display_name, href: `/sales/customers/${passport.id}` }]
        : [],
      followUps: ["What has she bought before?", "Open customer passport"],
      createdAt: now,
    };
  }

  if (/overdue|jobs|production/i.test(q) || page?.domain === "production") {
    const overdue = getOverdueJobs(input);
    return {
      id: `ask-${Date.now()}`,
      role: "satvaseekr",
      text: overdue.length
        ? `${overdue.length} open jobs are past due. Largest concentration is with ${overdue[0]?.partyName || "external workers"}.`
        : "No overdue production jobs are calculated from current due dates.",
      references: overdue.slice(0, 5).map((job) => ({
        type: "job" as const,
        id: job.id,
        label: job.productTitle,
      })),
      suggested_actions: [
        { id: "prod", label: "Open production", href: "/production", supported: true },
        { id: "report", label: "Job ageing report", href: "/owner/reports/production_ageing", supported: true },
      ],
      createdAt: now,
    };
  }

  if (/discount/i.test(q)) {
    return {
      id: `ask-${Date.now()}`,
      role: "satvaseekr",
      text: "Discount campaigns are not executable from Owner yet. You can transfer stock, review suppliers, or open customer records from supported actions.",
      suggested_actions: [
        { id: "transfer", label: "Create transfer", href: "/transfer?from=owner", supported: true },
      ],
      createdAt: now,
    };
  }

  return {
    id: `ask-${Date.now()}`,
    role: "satvaseekr",
    text: [
      "I can explain facts Satvaseekr has calculated from purchases, inventory, sales, and production.",
      ctx.ageingProducts
        ? `Right now, ${formatOwnerInr(ctx.inventoryAgeingValue)} is in 90+ day ageing stock across ${ctx.ageingProducts} products.`
        : "Inventory ageing will appear once purchases, transfers, and sales build movement history.",
      page?.domain ? `Current page context: ${page.domain}.` : null,
    ].filter(Boolean).join(" "),
    followUps: ["Why is inventory ageing?", "Which jobs are overdue?", "What is selling fastest?"],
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

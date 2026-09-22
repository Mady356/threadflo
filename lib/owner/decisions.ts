import type { OwnerDecision, OwnerDecisionResponse } from "@/lib/owner/types";

const STORAGE_KEY = "satvaseekr-owner-decisions";

function readAll(): OwnerDecision[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeAll(rows: OwnerDecision[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(rows.slice(0, 100)));
  } catch {
    // local scaffold until Supabase owner_decisions is wired
  }
}

export function listOwnerDecisions(businessId?: string): OwnerDecision[] {
  const rows = readAll();
  return businessId ? rows.filter((row) => row.business_id === businessId) : rows;
}

export function recordOwnerDecision(input: {
  businessId: string;
  insightId?: string | null;
  recommendationType: string;
  recommendationPayload?: Record<string, unknown> | null;
  ownerResponse: OwnerDecisionResponse;
  ownerReason?: string | null;
  finalAction?: string | null;
}): OwnerDecision {
  const decision: OwnerDecision = {
    id: `odec-${Date.now()}`,
    business_id: input.businessId,
    insight_id: input.insightId || null,
    recommendation_type: input.recommendationType,
    recommendation_payload: input.recommendationPayload || null,
    owner_response: input.ownerResponse,
    owner_reason: input.ownerReason || null,
    final_action: input.finalAction || null,
    created_at: new Date().toISOString(),
    resolved_at: input.ownerResponse === "deferred" ? null : new Date().toISOString(),
    outcome_tracking_status: input.ownerResponse === "rejected" ? "none" : "pending",
  };
  writeAll([decision, ...readAll()]);
  return decision;
}

export function seedDemoOwnerDecision(businessId: string): OwnerDecision | null {
  const existing = listOwnerDecisions(businessId);
  if (existing.length) return existing[0];
  return recordOwnerDecision({
    businessId,
    insightId: "insight-inventory-ageing-90",
    recommendationType: "reorder_buffer",
    recommendationPayload: { suggested_qty: 8, product: "Blue Chanderi Saree" },
    ownerResponse: "modified",
    ownerReason: "Increased buffer ahead of wedding season",
    finalAction: "Ordered 12 pieces",
  });
}

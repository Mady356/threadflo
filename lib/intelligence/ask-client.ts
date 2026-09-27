import type { AiEntityRef } from "@/lib/owner/chat-store";

export type ServerAsk = {
  text: string;
  references?: Array<{ type: string; id: string; label: string; href?: string }>;
  conversationId: string;
  productId: string | null;
  usedKnowledge: boolean;
  usedLedger: boolean;
};

export async function askThreadfloServer(input: { question: string; productId?: string; conversationId?: string; businessId?: string }): Promise<ServerAsk | null> {
  try {
    const response = await fetch("/api/intelligence/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
    if (!response.ok) return null;
    return await response.json() as ServerAsk;
  } catch {
    return null;
  }
}

const ENTITY = new Set(["product", "customer", "supplier", "worker", "job", "report"]);

export function entityRefs(references: ServerAsk["references"]): AiEntityRef[] | undefined {
  return references?.filter((ref) => ENTITY.has(ref.type)).map((ref) => ({ type: ref.type as AiEntityRef["type"], id: ref.id, label: ref.label }));
}

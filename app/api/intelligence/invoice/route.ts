import { NextResponse } from "next/server";
import { openKnowledgeStore } from "@/lib/intelligence/knowledge-runtime";
import { requireBusiness } from "@/lib/server/visual-request";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { businessId?: string; documentId?: string; lines?: Array<{ productId?: string; draftId?: string; code?: string; quantity?: number; rate?: number; description?: string }> } | null;
  const access = await requireBusiness(body?.businessId || null);
  if (access.error || !access.businessId) return NextResponse.json({ error: "Sign in to attach this invoice." }, { status: access.error || 401 });
  const store = await openKnowledgeStore();
  let stored = 0;
  for (const line of body?.lines || []) {
    if (!line.productId) continue;
    if (line.draftId) await store.rebindProduct(access.businessId, line.draftId, line.productId);
    await store.add({ businessId: access.businessId, productId: line.productId, attribute: "supplier_item_code", value: line.code || null, sourceKind: "document_extraction", sourceRecordId: body?.documentId || null, verificationStatus: "unreviewed" });
    await store.add({ businessId: access.businessId, productId: line.productId, attribute: "last_purchase_quantity", value: line.quantity == null ? null : String(line.quantity), sourceKind: "document_extraction", sourceRecordId: body?.documentId || null, verificationStatus: "unreviewed" });
    await store.add({ businessId: access.businessId, productId: line.productId, attribute: "last_purchase_rate", value: line.rate == null ? null : String(line.rate), sourceKind: "document_extraction", sourceRecordId: body?.documentId || null, verificationStatus: "unreviewed" });
    stored += 1;
  }
  return NextResponse.json({ stored });
}

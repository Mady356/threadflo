import { NextResponse } from "next/server";
import { openKnowledgeStore } from "@/lib/intelligence/knowledge-runtime";
import { semanticClaimDrafts, validateSemanticPayload } from "@/lib/intelligence/semantic";
import { requireBusiness } from "@/lib/server/visual-request";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { businessId?: string; productId?: string; imageId?: string; proposals?: unknown; modelId?: string; modelVersion?: string; modelOutput?: string } | null;
  if (!body?.productId) return NextResponse.json({ error: "A product is required." }, { status: 400 });
  const access = await requireBusiness(body.businessId || null);
  if (access.error) return NextResponse.json({ error: "Sign in to save a suggestion." }, { status: access.error });
  const reading = validateSemanticPayload({ status: "ready", modelId: body.modelId, modelVersion: body.modelVersion, modelOutput: body.modelOutput, proposals: body.proposals });
  const drafts = semanticClaimDrafts(reading);
  if (!drafts.length) return NextResponse.json({ stored: 0, rejected: 0, reason: reading.error || "No usable suggestion." });
  const store = await openKnowledgeStore();
  const existing = await store.resolve(access.businessId!, body.productId);
  let stored = 0;
  let rejected = 0;
  for (const draft of drafts) {
    if (draft.verificationStatus !== "rejected" && existing.facts[draft.attribute]?.status === "verified") continue;
    await store.add({
      businessId: access.businessId!,
      productId: body.productId,
      attribute: draft.attribute,
      value: draft.value,
      sourceKind: draft.sourceKind,
      sourceImageId: body.imageId || null,
      modelId: reading.modelId,
      modelVersion: reading.modelVersion,
      originalPrediction: draft.originalPrediction,
      modelOutput: draft.modelOutput,
      rejectionReason: draft.rejectionReason,
      verificationStatus: draft.verificationStatus,
    });
    if (draft.verificationStatus === "rejected") rejected += 1;
    else if (draft.value) stored += 1;
  }
  return NextResponse.json({ stored, rejected, rejections: reading.rejections });
}

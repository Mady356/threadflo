import { NextResponse } from "next/server";
import { VISION_LAB_BUSINESS } from "@/lib/server/visual-access";
import { saveCorrection } from "@/lib/server/visual-store";
import { isUuid } from "@/lib/server/visual-hosted";
import { hostedVisualWrites, requireBusiness } from "@/lib/server/visual-request";
import { imageCorrectionOutcome } from "@/lib/intelligence/knowledge";
import { openKnowledgeStore } from "@/lib/intelligence/knowledge-runtime";
import { hostedImageOwned } from "@/lib/server/visual-supabase-mirror";
import { imageRecord } from "@/lib/server/visual-store";

const ATTRIBUTES: Record<string, string> = {
  visualCollar: "neckline",
  visualType: "category",
  visualColorName: "dominant_color",
  visualDecoration: "decorative_style",
  visualFabric: "fabric_composition",
  label: "component_label",
  mask: "region_mask",
};

export const runtime = "nodejs";

export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { correctedValue?: unknown; originalValue?: unknown; businessId?: string; productId?: string; imageId?: string; lineId?: string; field?: string; regionId?: string; source?: string; reviewer?: string; modelId?: string; modelVersion?: string } | null;
  if (!body || (typeof body.correctedValue !== "string" && typeof body.correctedValue !== "object") || body.correctedValue == null) {
    return NextResponse.json({ durable: false, error: "Correction is incomplete." }, { status: 400 });
  }
  const access = await requireBusiness(body.businessId || null);
  if (access.error === 403) return NextResponse.json({ durable: false, error: "You do not have permission to save this correction." }, { status: 403 });
  if (hostedVisualWrites() && !access.businessId) return NextResponse.json({ durable: false, hosted: false, error: "Sign in to save this correction." }, { status: 401 });
  const businessId = access.businessId || VISION_LAB_BUSINESS;
  const correctedValue = typeof body.correctedValue === "string" ? body.correctedValue : JSON.stringify(body.correctedValue);
  const record = await saveCorrection({
    businessId,
    productId: body.productId || null,
    imageId: body.imageId || null,
    lineId: body.lineId || "",
    field: body.field || "label",
    regionId: body.regionId || "",
    originalValue: typeof body.originalValue === "string" ? body.originalValue : "",
    correctedValue,
    source: body.source || "purchase",
    reviewer: body.reviewer || "",
    reviewerUserId: access.userId,
    modelId: body.modelId || "",
    modelVersion: body.modelVersion || "",
  });
  const productId = body.productId || (body.lineId ? `draft:${body.lineId}` : "");
  const imageId = body.imageId || "";
  const originalPrediction = typeof body.originalValue === "string" ? body.originalValue : null;
  const imageAvailable = imageId ? Boolean(await imageRecord(businessId, imageId)) || await hostedImageOwned(businessId, imageId) : false;
  const imageOutcome = imageCorrectionOutcome(Boolean(imageId), imageAvailable);
  let knowledgeId: string | null = null;
  let knowledgeError: string | null = null;
  if (productId) {
    try {
      const claim = await (await openKnowledgeStore()).correct({
        businessId,
        productId,
        attribute: ATTRIBUTES[body.field || "label"] || body.field || "label",
        value: correctedValue,
        originalPrediction,
        sourceImageId: imageOutcome.imageLinked ? imageId : null,
        sourceRecordId: body.regionId || null,
        modelId: body.modelId || null,
        modelVersion: body.modelVersion || null,
        verifiedBy: body.reviewer || access.userId,
      });
      knowledgeId = claim.id;
    } catch {
      knowledgeError = "The correction could not be stored. The original suggestion is unchanged.";
    }
  }
  if (knowledgeError) {
    return NextResponse.json({ durable: false, hosted: record.hosted, verified: false, knowledgeId: null, imageLinked: false, originalPrediction, error: knowledgeError }, { status: 503 });
  }
  if (imageOutcome.error) {
    return NextResponse.json({ durable: true, hosted: record.hosted, verified: false, knowledgeId, imageLinked: false, originalPrediction, error: imageOutcome.error }, { status: imageOutcome.status });
  }
  const visualSubject = isUuid(body.imageId) || isUuid(body.regionId);
  if (hostedVisualWrites() && visualSubject && !record.hosted) {
    return NextResponse.json({ durable: Boolean(knowledgeId), hosted: false, verified: false, knowledgeId, imageLinked: imageOutcome.imageLinked, originalPrediction, error: "The verified correction was saved. The photograph review copy could not be updated. You can try again." }, { status: knowledgeId ? 200 : 503 });
  }
  return NextResponse.json({
    durable: true,
    hosted: record.hosted,
    stored: record.hosted ? "supabase" : "server",
    verified: false,
    id: record.id,
    knowledgeId,
    reason: record.hosted ? undefined : "Saved on this server, separate from the model prediction. Supabase is not configured, so it is not in the hosted database.",
  });
}

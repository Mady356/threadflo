import { NextResponse } from "next/server";
import { VISION_LAB_BUSINESS } from "@/lib/server/visual-access";
import { saveCorrection } from "@/lib/server/visual-store";
import { hostedVisualWrites, requireBusiness } from "@/lib/server/visual-request";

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
  if (hostedVisualWrites() && !record.hosted) {
    return NextResponse.json({ durable: false, hosted: false, verified: false, error: "The correction could not be saved to the hosted store." }, { status: 503 });
  }
  return NextResponse.json({
    durable: true,
    hosted: record.hosted,
    stored: record.hosted ? "supabase" : "server",
    verified: false,
    id: record.id,
    reason: record.hosted ? undefined : "Saved on this server, separate from the model prediction. Supabase is not configured, so it is not in the hosted database.",
  });
}

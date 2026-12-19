import { NextResponse } from "next/server";
import {
  captureActor,
  clothingProfile,
  saveProfile,
  captureDB,
  captureCheck,
} from "@/lib/server/smart-capture";
import { AuthError } from "@/lib/server/auth";
import { captureBody, captureError } from "@/lib/server/capture-http";
import { passportAccess } from "@/lib/server/shared-passport";
import { capMatchEnabled } from "@/lib/server/cap-match-scope";
import { reviewCap } from "@/lib/vision/caps/decision";
import { UUID } from "@/lib/server/sales-workspace";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, { params }: Context) {
  try {
    const actor = await captureActor(request);
    const profile = await clothingProfile(actor, (await params).id);
    const enabled = capMatchEnabled(actor.businessId, profile.entity_id);
    const assetId = new URL(request.url).searchParams.get("asset");
    let runId = null;
    if (enabled && assetId && UUID.test(assetId)) {
      const latest = captureCheck(
        await captureDB()
          .from("capture_runs")
          .select("id,status")
          .eq("business_id", actor.businessId)
          .eq("profile_id", profile.id)
          .eq("user_id", actor.userId)
          .eq("profile_shape->>capQueryAssetId", assetId)
          .order("created_at", { ascending: false })
          .limit(1),
      );
      if (latest[0] && ["queued", "processing"].includes(latest[0].status))
        runId = latest[0].id;
    }
    return NextResponse.json(
      { enabled, runId },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return captureError(error);
  }
}
export async function POST(request: Request, { params }: Context) {
  try {
    const actor = await captureActor(request),
      row = await clothingProfile(actor, (await params).id);
    if (
      row.target_type === "product" &&
      !(await passportAccess(actor, row.target_id)).canEdit
    )
      throw new AuthError("Catalogue editing is not permitted.", 403);
    const body = await captureBody(request);
    if (
      !UUID.test(body.runId) ||
      !UUID.test(body.assetId) ||
      !UUID.test(body.operationId) ||
      !Number.isSafeInteger(body.revision) ||
      (body.productId !== null && !UUID.test(body.productId))
    )
      throw new AuthError("Invalid cap review.", 400);
    if (body.productId !== null) {
      const { product } = await passportAccess(actor, body.productId);
      if (product.current_entity_id !== row.entity_id)
        throw new AuthError("Reference moved to a different branch.", 409);
    }
    const apply = (document: typeof row.document) => {
      try {
        return reviewCap(
          document,
          body,
          actor.userId,
          new Date().toISOString(),
        );
      } catch (error) {
        throw new AuthError(
          error instanceof Error ? error.message : "Review changed.",
          409,
        );
      }
    };
    const next = apply(row.document);
    if (next !== row.document) {
      try {
        await saveProfile(actor, row, next);
      } catch (error) {
        const latest = await clothingProfile(actor, row.id);
        if (apply(latest.document) !== latest.document) throw error;
      }
    }
    return NextResponse.json({ saved: true });
  } catch (error) {
    return captureError(error);
  }
}

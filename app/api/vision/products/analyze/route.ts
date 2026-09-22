import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { productImageAnalysisService, visionModel, type Taxonomy } from "@/lib/server/vision-provider";
import { boundedBody, documentFor, downloadFiles, visionContext, visionError, VisionError } from "@/lib/server/vision-storage";
import { PROMPT_VERSION } from "@/lib/vision/contracts";
export const maxDuration = 120;
export async function POST(request: Request) {
  try {
    const ctx = await visionContext(request);
    const body = await (await boundedBody(request, 64 * 1024)).json();
    if (typeof body.image_id !== "string" || typeof body.item_id !== "string" || body.item_id.length > 160) throw new VisionError("Choose an item and its photo.");
    // Current Item Master is local-store backed. Accept only bounded, explicit master
    // vocabulary snapshots; do not pretend this is a server-authoritative taxonomy.
    const taxonomy: Taxonomy = {};
    for (const key of ["item_type", "category", "fabric", "colour", "print_design_type", "work_style", "occasion"]) {
      const values: unknown = body.taxonomy?.[key];
      if (Array.isArray(values)) taxonomy[key] = Array.from(new Set(values.filter((v): v is string => typeof v === "string" && v.length > 0 && v.length <= 100))).sort().slice(0, 100);
    }
    for (const key of Object.keys(taxonomy)) if (!taxonomy[key].length) delete taxonomy[key];
    if (!Object.keys(taxonomy).length) throw new VisionError("Add Item Master taxonomy values before requesting suggestions.");
    const doc = await documentFor(ctx, body.image_id);
    if (doc.kind !== "product_photo") throw new VisionError("Use a product photo, not an invoice.");
    const key = { business_id: ctx.businessId, image_id: doc.id, item_id: body.item_id, schema_version: `product_photo_v1:${visionModel()}:${PROMPT_VERSION}`, taxonomy_hash: createHash("sha256").update(JSON.stringify(taxonomy)).digest("hex") };
    const existing = await ctx.db.from("item_image_analyses").select("*").match(key).maybeSingle();
    if (existing.data) {
      if (existing.data.status === "processing") throw new VisionError("This photo is already being analyzed. Try again shortly.", 409);
      if (existing.data.status !== "failed") return NextResponse.json(existing.data, { headers: { "Cache-Control": "no-store" } });
      throw new VisionError("This photo could not be analyzed. You can keep the photo and enter attributes manually.");
    }
    const { data: analysis, error } = await ctx.db.from("item_image_analyses").insert({ ...key, prompt_version: PROMPT_VERSION, model: visionModel(), status: "processing" }).select("*").single();
    if (error || !analysis) throw new VisionError("Analysis is already running or temporarily unavailable.", 409);
    try {
      const suggestions = await productImageAnalysisService.analyze((await downloadFiles(ctx, doc))[0], taxonomy);
      const { data, error: saveError } = await ctx.db.from("item_image_analyses").update({ suggested_attributes_json: suggestions, status: "needs_review" }).eq("id", analysis.id).eq("business_id", ctx.businessId).select("*").single();
      if (saveError) throw new Error("Could not retain suggestions");
      return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
    } catch {
      await ctx.db.from("item_image_analyses").update({ status: "failed" }).eq("id", analysis.id).eq("business_id", ctx.businessId);
      throw new VisionError("Photo saved. We couldn’t suggest attributes; you can enter them manually.", 503);
    }
  } catch (error) { return visionError(error); }
}

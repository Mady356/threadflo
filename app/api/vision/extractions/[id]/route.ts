import { after, NextResponse } from "next/server";
import { runExtraction } from "@/lib/server/vision-jobs";
import { visionContext, visionError, VisionError } from "@/lib/server/vision-storage";
import { toUnifiedDocumentStatus } from "@/lib/vision/states";
export const maxDuration = 120;
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await visionContext(request);
    const id = (await params).id;
    const { data, error } = await ctx.db.from("document_extractions").select("id,document_id,status,normalized_extraction_json,provenance_json,review_issues_json,error,started_at,created_at,attempts").eq("id", id).eq("business_id", ctx.businessId).single();
    if (error || !data) throw new VisionError("Extraction not found", 404);
    if (["queued", "processing"].includes(data.status) && Date.now() - Date.parse(data.started_at || data.created_at) > 180000) {
      await ctx.db.from("document_extractions").update({ status: "failed", error: "Reading took too long. Please retry." }).eq("id", id).eq("business_id", ctx.businessId).eq("status", data.status);
      data.status = "failed"; data.error = "Reading took too long. Please retry.";
    }
    const unified = { ...data, unified_status: toUnifiedDocumentStatus(String(data.status)) };
    return NextResponse.json(unified, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return visionError(error); }
}
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await visionContext(request);
    const id = (await params).id;
    // Explicit retry only. Polling never charges for a new model invocation.
    const { data, error } = await ctx.db.from("document_extractions").update({ status: "queued", error: null }).eq("id", id).eq("business_id", ctx.businessId).eq("status", "failed").lt("attempts", 3).select("id").maybeSingle();
    if (error || !data) throw new VisionError("This extraction cannot be retried now.");
    after(() => runExtraction(ctx, id));
    return NextResponse.json({ id, status: "queued" }, { status: 202 });
  } catch (error) { return visionError(error); }
}

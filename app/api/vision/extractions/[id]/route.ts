import { after, NextResponse } from "next/server";
import { runExtraction } from "@/lib/server/vision-jobs";
import { documentFor, visionContext, visionError, VisionError } from "@/lib/server/vision-storage";
import { toUnifiedDocumentStatus } from "@/lib/vision/states";
import {captureActor} from '@/lib/server/smart-capture';
import {ingestionStatus} from '@/lib/server/invoice-ingestion';
import {retryCapture} from '@/lib/server/capture-runs';
import {scheduleInvoiceRun} from '@/lib/server/invoice-dispatch';
export const maxDuration = 120;
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await visionContext(request);
    const id = (await params).id;
    const ingestion=await ctx.db.from('invoice_ingestions').select('id').eq('id',id).eq('business_id',ctx.businessId).maybeSingle();
    if(ingestion.data){const state=await ingestionStatus(await captureActor(request),id);return NextResponse.json({...state,status:state.extractionStatus==='completed'?'needs_review':state.extractionStatus},{headers:{'Cache-Control':'private, no-store'}});}
    const { data, error } = await ctx.db.from("document_extractions").select("id,document_id,status,normalized_extraction_json,provenance_json,review_issues_json,error,started_at,created_at,attempts").eq("id", id).eq("business_id", ctx.businessId).single();
    if (error || !data) throw new VisionError("Extraction not found", 404);
    await documentFor(ctx, data.document_id);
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
    const ingestion=await ctx.db.from('invoice_ingestions').select('id').eq('id',id).eq('business_id',ctx.businessId).maybeSingle();
    if(ingestion.data){const actor=await captureActor(request);await ingestionStatus(actor,id);const run=await retryCapture(actor,id);scheduleInvoiceRun(run,after);return NextResponse.json({id,status:run.status},{status:202});}
    const { data: original } = await ctx.db.from("document_extractions").select("document_id").eq("id", id).eq("business_id", ctx.businessId).maybeSingle();
    if (!original) throw new VisionError("Extraction not found", 404);
    await documentFor(ctx, original.document_id);
    const { data, error } = await ctx.db.from("document_extractions").update({ status: "queued", error: null }).eq("id", id).eq("business_id", ctx.businessId).eq("status", "failed").lt("attempts", 3).select("id").maybeSingle();
    if (error || !data) throw new VisionError("This extraction cannot be retried now.");
    after(() => runExtraction(ctx, id));
    return NextResponse.json({ id, status: "queued" }, { status: 202 });
  } catch (error) { return visionError(error); }
}

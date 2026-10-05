import { invoiceProvenance, PROMPT_VERSION, reviewInvoice, SCHEMA_VERSION } from "@/lib/vision/contracts";
import { createHash } from "node:crypto";
import { documentExtractionService, visionModel } from "./vision-provider";
import { documentFor, downloadFiles, VisionError, type VisionContext } from "./vision-storage";

export async function queueExtraction(ctx: VisionContext, documentId: string) {
  const doc = await documentFor(ctx, documentId);
  if (doc.kind !== "purchase_invoice") throw new VisionError("This file is not a purchase invoice.");
  if(doc.document_hash?.startsWith('ingestion:')){
    const {data,error}=await ctx.db.from('document_extractions').select('*').eq('id',documentId).eq('business_id',ctx.businessId).single();
    if(error||!data)throw new VisionError('Ingestion extraction unavailable',409);
    // Existing ingestion owns the only OCR identity. Do not create a legacy job.
    return data;
  }
  if (!process.env.OPENAI_API_KEY) throw new VisionError("Invoice reading is not configured yet. You can enter this purchase manually.", 503);
  const { data: assets, error: assetError } = await ctx.db.from("vision_document_assets").select("page_index,object_path")
    .eq("business_id", ctx.businessId).eq("document_id", documentId).eq("variant", "processed").order("page_index");
  if (assetError) throw new Error("Processed document lookup unavailable");
  const revision = assets?.length ? createHash("sha256").update(JSON.stringify(assets)).digest("hex").slice(0, 16) : "original";
  const key = { business_id: ctx.businessId, document_id: documentId, schema_version: SCHEMA_VERSION, prompt_version: `${PROMPT_VERSION}:${revision}`, model: visionModel() };
  const { error } = await ctx.db.from("document_extractions").upsert({ ...key, status: "queued" }, { onConflict: "business_id,document_id,schema_version,prompt_version,model", ignoreDuplicates: true });
  if (error) throw new Error("Could not queue extraction");
  const { data } = await ctx.db.from("document_extractions").select("*").match(key).single();
  if (!data) throw new Error("Could not find extraction");
  return data;
}
export async function runExtraction(ctx: VisionContext, id: string) {
  const ingestion=await ctx.db.from('invoice_ingestions').select('id').eq('id',id).eq('business_id',ctx.businessId).maybeSingle();
  if(ingestion.data)return; // Executed exclusively through the fenced invoice worker.
  // Atomic claim protects against repeated taps and concurrent requests.
  const { data: pending } = await ctx.db.from("document_extractions").select("attempts").eq("id", id).eq("business_id", ctx.businessId).eq("status", "queued").maybeSingle();
  if (!pending || pending.attempts >= 3) return;
  const { data: job } = await ctx.db.from("document_extractions").update({ status: "processing", started_at: new Date().toISOString(), attempts: pending.attempts + 1 }).eq("id", id).eq("business_id", ctx.businessId).eq("status", "queued").eq("attempts", pending.attempts).select("*").maybeSingle();
  if (!job) return;
  try {
    const doc = await documentFor(ctx, job.document_id);
    const invoice = await documentExtractionService.extract(await downloadFiles(ctx, doc, true));
    const issues = reviewInvoice(invoice);
    const { error } = await ctx.db.from("document_extractions").update({
      status: issues.length ? "needs_review" : "ready", raw_extraction_json: invoice, normalized_extraction_json: invoice,
      provenance_json: invoiceProvenance(invoice), review_issues_json: issues, overall_confidence: invoice.confidence.overall, completed_at: new Date().toISOString(),
    }).eq("id", id).eq("business_id", ctx.businessId).eq("status", "processing");
    if (error) throw new Error("Could not save extraction");
    await ctx.db.from("vision_events").insert({ business_id: ctx.businessId, document_id: doc.id, event_name: "extraction_success" });
  } catch {
    await ctx.db.from("document_extractions").update({ status: "failed", error: "We couldn’t read this invoice clearly. Try a clearer photo, a different file, or enter manually.", completed_at: new Date().toISOString() }).eq("id", id).eq("business_id", ctx.businessId).eq("status", "processing");
    await ctx.db.from("vision_events").insert({ business_id: ctx.businessId, document_id: job.document_id, event_name: "extraction_failed" });
  }
}

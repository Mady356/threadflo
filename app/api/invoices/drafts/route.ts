import { NextResponse } from "next/server";
import { boundedBody, documentFor, visionContext, visionError, VisionError } from "@/lib/server/vision-storage";
import { parseInvoice, type Invoice } from "@/lib/vision/contracts";
import { draftPostingKey, draftProvenance } from "@/lib/vision/draft-review";

export const runtime = "nodejs";
const uuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const json = (value: unknown) => NextResponse.json(value, { headers: { "Cache-Control": "no-store" } });

async function committed(ctx: Awaited<ReturnType<typeof visionContext>>, id: string) {
  const result = await ctx.db.from("operational_idempotency_keys").select("response_snapshot")
    .eq("business_id", ctx.businessId).eq("operation", "purchase_inward")
    .eq("idempotency_key", draftPostingKey(id)).eq("status", "committed").maybeSingle();
  if (result.error) throw new Error("Could not check posting status");
  return result.data;
}

export async function GET(request: Request) {
  try {
    const ctx = await visionContext(request);
    const url = new URL(request.url);
    const id = url.searchParams.get("id");
    if (id) {
      if (!uuid(id)) throw new VisionError("Draft not found", 404);
      const { data, error } = await ctx.db.from("draft_purchases").select("*").eq("business_id", ctx.businessId).eq("created_by", ctx.userId).eq("id", id).single();
      if (error || !data) throw new VisionError("Draft not found", 404);
      const posted = await committed(ctx, id);
      const doc = data.document_id ? await documentFor(ctx, data.document_id) : null;
      return json({ draft: { ...data, status: posted ? "posted" : data.status }, document: doc ? {
        id: doc.id, files: doc.files.map((file, i) => ({ name: file.name, mime: file.mime, url: `/api/vision/documents/${doc.id}?page=${i}` })),
      } : undefined });
    }
    const requested = Number(url.searchParams.get("limit") || 50);
    const limit = Number.isFinite(requested) ? Math.max(1, Math.min(100, Math.floor(requested))) : 50;
    const { data, error } = await ctx.db.from("draft_purchases")
      .select("id,invoice_json,supplier_id,status,created_at,updated_at,revision")
      .eq("business_id", ctx.businessId).eq("created_by", ctx.userId).in("status", ["draft", "ready"])
      .order("updated_at", { ascending: false }).limit(limit);
    if (error) throw new Error("Drafts unavailable");
    return json({ drafts: data || [] });
  } catch (error) { return visionError(error); }
}

export async function POST(request: Request) {
  try {
    const ctx = await visionContext(request);
    const body = await (await boundedBody(request, 1024 * 1024)).json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new VisionError("Invalid draft payload");
    if (!uuid(body.id)) throw new VisionError("A stable draft identifier is required");
    const { data: existing, error: readError } = await ctx.db.from("draft_purchases").select("id,revision,status")
      .eq("id", body.id).eq("business_id", ctx.businessId).eq("created_by", ctx.userId).maybeSingle();
    if (readError) throw new Error("Draft unavailable");
    if (existing && (existing.status === "posted" || await committed(ctx, body.id))) throw new VisionError("This draft has already been posted. Reopen it to see its status.", 409);
    let invoice: Invoice;
    try { invoice = parseInvoice(body.invoice); } catch { throw new VisionError("Invalid invoice fields. Correct their format before saving."); }
    if (body.document_id) {
      const doc = await documentFor(ctx, body.document_id);
      if (doc.kind !== "purchase_invoice") throw new VisionError("Choose a purchase invoice");
    }
    let original: Invoice | null = null;
    if (body.extraction_id) {
      if (!uuid(body.extraction_id) || !body.document_id) throw new VisionError("Invalid extraction reference");
      const { data, error } = await ctx.db.from("document_extractions").select("normalized_extraction_json")
        .eq("id", body.extraction_id).eq("document_id", body.document_id).eq("business_id", ctx.businessId).single();
      if (error || !data) throw new VisionError("Extraction not found", 404);
      original = data.normalized_extraction_json ? parseInvoice(data.normalized_extraction_json) : null;
    }
    if (body.supplier_id) {
      if (!uuid(body.supplier_id)) throw new VisionError("Save the supplier before linking it");
      const { data: group, error: groupError } = await ctx.db.from("business_groups").select("id")
        .or(`auth_business_id.eq.${ctx.businessId},id.eq.${ctx.businessId}`).maybeSingle();
      if (groupError) throw new Error("Supplier lookup unavailable");
      const { data, error } = await ctx.db.from("external_parties").select("id").eq("id", body.supplier_id)
        .eq("business_group_id", group?.id || ctx.businessId).eq("party_type", "supplier").maybeSingle();
      if (error || !data) throw new VisionError("Supplier not found", 404);
    }
    const links = body.links || {};
    if (typeof links !== "object" || Array.isArray(links) || Object.entries(links).some(([key, value]) =>
      !/^\d+$/.test(key) || Number(key) >= invoice.items.length || typeof value !== "string" || value.length > 150)) throw new VisionError("Invalid item links");
    const row = { document_id: body.document_id || null, extraction_id: body.extraction_id || null,
      supplier_id: body.supplier_id || null, invoice_json: invoice, links_json: links,
      provenance_json: draftProvenance(invoice, original), updated_at: new Date().toISOString() };
    if (existing && body.revision !== existing.revision) throw new VisionError("This draft changed in another tab. Reopen it before editing.", 409);
    const query = existing
      ? ctx.db.from("draft_purchases").update({ ...row, revision: existing.revision + 1 }).eq("id", body.id).eq("business_id", ctx.businessId).eq("created_by", ctx.userId).eq("revision", body.revision).in("status", ["draft", "ready"])
      : ctx.db.from("draft_purchases").insert({ ...row, id: body.id, business_id: ctx.businessId, created_by: ctx.userId });
    const { data, error } = await query.select("id,revision").maybeSingle();
    if (error?.code === "23505" || (!error && !data)) throw new VisionError("Draft changed. Reopen it before saving again.", 409);
    if (error || !data) throw new Error("Could not save draft");
    return json({ ...data, provenance: row.provenance_json });
  } catch (error) { return visionError(error); }
}

/** Only a verified operational commit may close a draft. Client flags are not trusted. */
export async function PATCH(request: Request) {
  try {
    const ctx = await visionContext(request);
    const body = await (await boundedBody(request, 4096)).json();
    if (!uuid(body?.id)) throw new VisionError("Invalid draft");
    const { data: draft, error: readError } = await ctx.db.from("draft_purchases").select("id")
      .eq("id", body.id).eq("business_id", ctx.businessId).eq("created_by", ctx.userId).maybeSingle();
    if (readError || !draft) throw new VisionError("Draft not found", 404);
    if (!await committed(ctx, body.id)) throw new VisionError("No confirmed purchase exists for this draft", 409);
    const { error } = await ctx.db.from("draft_purchases").update({ status: "posted", updated_at: new Date().toISOString() })
      .eq("id", body.id).eq("business_id", ctx.businessId).eq("created_by", ctx.userId);
    if (error) throw new Error("Could not update draft status");
    return json({ ok: true });
  } catch (error) { return visionError(error); }
}

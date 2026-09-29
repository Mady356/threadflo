import { NextResponse } from "next/server";
import { visionContext, visionError, VisionError } from "@/lib/server/vision-storage";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const ctx = await visionContext(request);
    const url = new URL(request.url);
    const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit") || 50)));
    const db = createSupabaseAdminClient();
    const { data, error } = await db.from("draft_purchases")
      .select("id,document_id,extraction_id,supplier_id,status,created_at")
      .eq("business_id", ctx.businessId)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) throw new Error("Drafts unavailable");
    return NextResponse.json({ drafts: data || [] }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return visionError(error); }
}

export async function POST(request: Request) {
  try {
    const ctx = await visionContext(request);
    const body = await request.json().catch(() => null) as { document_id?: string; extraction_id?: string; supplier_id?: string; invoice?: unknown; links?: unknown } | null;
    if (!body || typeof body !== "object") throw new VisionError("Invalid draft payload", 400);
    const db = createSupabaseAdminClient();
    const insert = {
      business_id: ctx.businessId,
      document_id: body.document_id || null,
      extraction_id: body.extraction_id || null,
      supplier_id: body.supplier_id || null,
      invoice_json: body.invoice || {},
      links_json: body.links || {},
      created_by: ctx.userId,
      status: "draft",
    };
    const { data, error } = await db.from("draft_purchases").insert(insert).select("id,created_at").single();
    if (error || !data) throw new Error("Could not save draft");
    return NextResponse.json({ id: data.id }, { status: 201 });
  } catch (error) { return visionError(error); }
}

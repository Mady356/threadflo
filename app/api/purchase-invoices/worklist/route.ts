import { NextResponse } from "next/server";
import {
  requireOperationalActor,
  assertOperationRole,
} from "@/lib/server/operational/authz";
import { allowedEntities, UUID } from "@/lib/server/sales-workspace";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { assertCaptureAccess } from "@/lib/server/capture-access";
export async function GET(request: Request) {
  try {
    const actor = await requireOperationalActor();
    assertOperationRole(actor.role, "purchase_inward");
    const entity = new URL(request.url).searchParams.get("entity") || "";
    if (!UUID.test(entity) || !(await allowedEntities(actor)).includes(entity))
      throw new AuthError("Branch unavailable.", 403);
    const db = createSupabaseAdminClient();
    await assertCaptureAccess(db,actor,entity,'invoice');
    const results = await Promise.all([
      db
        .from("voucher_drafts")
        .select("draft_key,saved_at,document")
        .eq("business_id", actor.businessId)
        .eq("user_id", actor.userId)
        .eq("document->>form", "pe")
        .eq("document->h->>company_entity_id", entity)
        .order("updated_at", { ascending: false })
        .limit(200),
      db
        .from("purchase_invoice_receipts")
        .select("document,stage,purchase_id,draft_id,received_at")
        .eq("business_id", actor.businessId)
        .eq("document->h->>company_entity_id", entity)
        .order("received_at", { ascending: false })
        .limit(200),
      db
        .from("purchase_draft_discards")
        .select("draft_id,draft_key")
        .eq("business_id", actor.businessId)
        .eq("user_id", actor.userId),
      db.from('purchase_photo_cleanup').select('draft_id,status,error').eq('business_id',actor.businessId).eq('user_id',actor.userId).neq('status','completed').limit(50),
    ]);
    if (results.slice(0,3).some((r) => r.error))
      throw new AuthError(
        "Purchase records unavailable. Verify migration 042 and retry. Device drafts are retained.",
        503,
      );
    return NextResponse.json(
      {
        drafts: results[0].data,
        receipts: results[1].data,
        discarded: results[2].data?.map((r) => r.draft_id),
        cleanup:(results[3].data||[]).map(r=>({...r,key:results[2].data?.find(d=>d.draft_id===r.draft_id)?.draft_key})),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return authErrorResponse(e);
  }
}

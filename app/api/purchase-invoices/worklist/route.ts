import { NextResponse } from "next/server";
import {
  requireOperationalActor,
  assertOperationRole,
} from "@/lib/server/operational/authz";
import { allowedEntities, UUID } from "@/lib/server/sales-workspace";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { captureScope } from "@/lib/server/smart-capture";
export async function GET(request: Request) {
  try {
    const actor = await requireOperationalActor();
    assertOperationRole(actor.role, "purchase_inward");
    const entity = new URL(request.url).searchParams.get("entity") || "";
    if (!UUID.test(entity) || !(await allowedEntities(actor)).includes(entity))
      throw new AuthError("Branch unavailable.", 403);
    await captureScope(actor, entity, "invoice");
    const db = createSupabaseAdminClient();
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
        .select("draft_id")
        .eq("business_id", actor.businessId)
        .eq("user_id", actor.userId),
    ]);
    if (results.some((r) => r.error))
      throw new AuthError(
        "Purchase records unavailable. Verify migration 042 and retry. Device drafts are retained.",
        503,
      );
    return NextResponse.json(
      {
        drafts: results[0].data,
        receipts: results[1].data,
        discarded: results[2].data?.map((r) => r.draft_id),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return authErrorResponse(e);
  }
}

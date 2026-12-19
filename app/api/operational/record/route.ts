import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { instrumentRoute } from "@/lib/server/performance";
import { requireOperationalActor } from "@/lib/server/operational/authz";
import { loadOperationalSnapshot, type SnapshotScope } from "@/lib/server/operational/load-snapshot";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { UUID } from "@/lib/server/sales-workspace";

/**
 * One transaction record and everything its screen shows, for records outside
 * the device's working set (the device snapshot holds the most recent records
 * only). GET ?id=<record id>: a purchase, sale, job issue slip, job receipt,
 * purchase or sales return, or godown transfer. Answers in the operational
 * snapshot's shape, with the same visibility rules, so /r/<id> renders it
 * exactly as it renders a record from the device.
 */
async function resolveScope(groupId: string, id: string): Promise<SnapshotScope | null> {
  const db = createSupabaseAdminClient();
  const one = async (table: string, columns: string, groupColumn: string | null = "business_group_id") => {
    let query = db.from(table).select(columns).eq("id", id);
    if (groupColumn) query = query.eq(groupColumn, groupId);
    const res = await query.maybeSingle();
    if (res.error && !/does not exist|schema cache/i.test(res.error.message || "")) throw new AuthError("Record unavailable.", 503);
    return (res.data || null) as Record<string, string> | null;
  };
  if (await one("purchase_entries", "id")) return { purchases: [id] };
  if (await one("sale_entries", "id")) return { sales: [id] };
  if (await one("inventory_movements", "id")) return { movements: [id] };
  // Child records: loadOperationalSnapshot re-checks the parent's business, so
  // a child id from another business resolves to an empty slice.
  const slip = (await one("job_issue_slips", "job_id", null)) || (await one("job_receive_records", "job_id", null));
  if (slip?.job_id) return { jobs: [slip.job_id] };
  const purchaseReturn = await one("purchase_returns", "purchase_entry_id", null);
  if (purchaseReturn?.purchase_entry_id) return { purchases: [purchaseReturn.purchase_entry_id] };
  const salesReturn = await one("sales_returns", "sale_id", null);
  if (salesReturn?.sale_id) return { sales: [salesReturn.sale_id] };
  return null;
}

async function handleGET(request: Request) {
  try {
    const actor = await requireOperationalActor();
    const id = new URL(request.url).searchParams.get("id") || "";
    if (!UUID.test(id)) throw new AuthError("Check the record link.", 400);
    const scope = await resolveScope(actor.businessGroupId, id);
    if (!scope) throw new AuthError("Record not found.", 404);
    const snapshot = await loadOperationalSnapshot(actor, { scope });
    return NextResponse.json({ ok: true, complete: snapshot.complete, data: snapshot.data }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return error instanceof AuthError ? authErrorResponse(error) : NextResponse.json({ error: "Record unavailable. Try again." }, { status: 503 });
  }
}

export const GET = instrumentRoute("operational-record", handleGET);

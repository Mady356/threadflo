import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getBridgeStore } from "./store";
import { connectionScope } from "./connection-scope";
import { BridgeError } from "./service";
import type { BridgeContext, ErpConnectionRow, SyncJobRow } from "./types";
/** Read only. It never queues an export, applies a receipt or changes stock. */
export async function financialStatus(
  ctx: BridgeContext,
  visitId: unknown,
  db = createSupabaseAdminClient(),
) {
  if (!ctx.canManage || !["owner", "admin"].includes(ctx.role || ""))
    throw new BridgeError("Owner or admin required.", 403);
  const id = String(visitId || "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new BridgeError("Choose a sale.");
  const v = await db
    .from("sales_visits")
    .select("id,company_entity_id,status")
    .eq("business_id", ctx.businessId)
    .eq("id", id)
    .single();
  if (v.error || v.data.status !== "confirmed")
    throw new BridgeError("Confirmed sale not found.", 404);
  const s = getBridgeStore(),
    cs = await s.select<ErpConnectionRow>("erp_connections", {
      business_id: ctx.businessId,
      provider: "tally",
      disconnected_at: null,
    }),
    bindings = await s.select<{
      connection_id: string;
      connection_scope: string;
      company_entity_id: string;
      enabled: boolean;
    }>("bridge_automation", {
      business_id: ctx.businessId,
      company_entity_id: v.data.company_entity_id,
    });
  const candidates = cs.filter((c) =>
    bindings.some(
      (b) =>
        b.connection_id === c.id && b.connection_scope === connectionScope(c),
    ),
  );
  if (candidates.length !== 1) return { items: [], configured: false };
  const c = candidates[0];
  const [receipts, resolutions] = await Promise.all([
    db
      .from("sales_receipts")
      .select("id,amount,mode,status")
      .eq("visit_id", id),
    db
      .from("sales_return_resolutions")
      .select("return_id,amount")
      .eq("visit_id", id),
  ]);
  if (receipts.error || resolutions.error)
    throw new BridgeError("Could not read saved accounting status.", 503);
  const records = [
    ...(receipts.data || []).map((r) => ({
      ...r,
      title: r.mode === "Refund" ? "Refund" : "Customer receipt",
      verified: r.status === "erp_verified",
    })),
    ...(resolutions.data || []).map((r) => ({
      id: r.return_id,
      amount: r.amount,
      title: "Sales return",
      verified: false,
    })),
  ];
  const ids = records.map((r) => r.id).filter(Boolean),
    outbox = ids.length
      ? await s.select<{
          record_id: string;
          status: string;
          error: string | null;
          sync_job_id: string | null;
        }>(
          "bridge_financial_outbox",
          {
            business_id: ctx.businessId,
            connection_id: c.id,
            connection_scope: connectionScope(c),
            record_id: ids,
          },
          { limit: 200 },
        )
      : [];
  const jobIds = outbox.flatMap((o) => (o.sync_job_id ? [o.sync_job_id] : [])),
    jobs = jobIds.length
      ? await s.select<SyncJobRow>("sync_jobs", {
          business_id: ctx.businessId,
          connection_id: c.id,
          id: jobIds,
        })
      : [];
  return {
    configured: true,
    items: records.map((r) => {
      const o = outbox.find((o) => o.record_id === r.id),
        j = jobs.find((j) => j.id === o?.sync_job_id);
      return {
        id: r.id,
        title: r.title,
        amount: Number(r.amount),
        status: r.verified
          ? "verified"
          : j?.status || o?.status || "not_queued",
        error: j?.error_message || o?.error || null,
      };
    }),
  };
}

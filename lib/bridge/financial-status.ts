import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getBridgeStore } from "./store";
import { cloudBinding, cloudRecordStatuses } from "./zoho/status";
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
    .select("id,company_entity_id,status,total")
    .eq("business_id", ctx.businessId)
    .eq("id", id)
    .single();
  if (v.error || v.data.status !== "confirmed")
    throw new BridgeError("Confirmed sale not found.", 404);
  const sale = await db.from("sale_entries").select("invoice_number")
    .eq("company_entity_id", v.data.company_entity_id).eq("sales_visit_id", id).maybeSingle();
  if (sale.error) throw new BridgeError("Could not read the original invoice.", 503);
  const reference = sale.data?.invoice_number || "";
  const s = getBridgeStore(),
    cs = await s.select<ErpConnectionRow>("erp_connections", {
      business_id: ctx.businessId,
      provider: "tally",
      disconnected_at: null,
    }, { columns: "id,provider,connection_mode,device_id,config,display_name" }),
    bindings = await s.select<{
      connection_id: string;
      connection_scope: string;
      company_entity_id: string;
      enabled: boolean;
    }>("bridge_automation", {
      business_id: ctx.businessId,
      company_entity_id: v.data.company_entity_id,
    }, { columns: "connection_id,connection_scope,company_entity_id,enabled" });
  const candidates = cs.filter((c) =>
    bindings.some(
      (b) =>
        b.connection_id === c.id && b.connection_scope === connectionScope(c),
    ),
  );
  if (candidates.length !== 1) {
    const cloud = await cloudBinding(ctx, v.data.company_entity_id, db);
    if (!cloud) return { items: [], configured: false };
    const [r, s] = await Promise.all([
      db
        .from("sales_receipts")
        .select("id,amount,mode,status")
        .eq("visit_id", id),
      db
        .from("sales_return_resolutions")
        .select("return_id,amount")
        .eq("visit_id", id),
    ]);
    if (r.error || s.error)
      throw new BridgeError("Saved accounting records are unavailable", 503);
    const records = [
      {
        id,
        amount: Number(v.data.total),
        title: "Sales invoice",
        verified: false,
      },
      ...(r.data || []).map((x) => ({
        id: x.id,
        amount: Number(x.amount),
        title: x.mode === "Refund" ? "Refund" : "Customer receipt",
        verified: x.status === "erp_verified",
      })),
      ...(s.data || []).map((x) => ({
        id: x.return_id,
        amount: Number(x.amount),
        title: "Sales return",
        verified: false,
      })),
    ];
    const saved = await cloudRecordStatuses(
      ctx,
      cloud,
      records.map((x) => x.id),
      db,
    );
    return {
      configured: true,
      provider: "Zoho Books",
      invoice: { reference, company: cloud.name, status: saved.find(row => row.record_id === id)?.status || "not_queued", error: saved.find(row => row.record_id === id)?.error || null },
      items: records.map((r) => ({
        id: r.id,
        title: r.title,
        amount: r.amount,
        status: r.verified
          ? "verified"
          : saved.find((s) => s.record_id === r.id)?.status || "not_queued",
        error: saved.find((s) => s.record_id === r.id)?.error || null,
      })),
    };
  }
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
          { columns: "record_id,status,error,sync_job_id", limit: 200 },
        )
      : [];
  const jobIds = outbox.flatMap((o) => (o.sync_job_id ? [o.sync_job_id] : [])),
    jobs = jobIds.length
      ? await s.select<SyncJobRow>("sync_jobs", {
          business_id: ctx.businessId,
          connection_id: c.id,
          id: jobIds,
        }, { columns: "id,status,error_message" })
      : [];
  const scope = { business_id: ctx.businessId, connection_id: c.id, connection_scope: connectionScope(c) };
  const [invoice] = await s.select<{ status: string; sync_job_id: string | null; error: string | null }>(
    "bridge_sale_outbox", { ...scope, visit_id: id }, { columns: "status,sync_job_id,error", limit: 1 });
  const [write] = invoice?.sync_job_id ? await s.select<SyncJobRow>("sync_jobs", {
    ...scope, id: invoice.sync_job_id, entity_id: id, entity_type: "automatic_sale", operation: "create_sale",
  }, { columns: "id,status,error_message", limit: 1 }) : [];
  const [checking] = write?.status === "failed" ? await s.select<SyncJobRow>("sync_jobs", {
    ...scope, entity_type: "tally_reconciliation", entity_id: write.id, status: ["queued", "running"],
  }, { columns: "id,status,error_message", limit: 1 }) : [];
  const invoiceStatus = checking ? "checking" : write?.status || (invoice?.sync_job_id ? "unknown" : invoice?.status) || "not_queued";
  return {
    configured: true,
    provider: "TallyPrime",
    invoice: { reference, company: typeof c.config.company === "string" ? c.config.company : "", status: invoiceStatus, error: write?.error_message || invoice?.error || null },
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

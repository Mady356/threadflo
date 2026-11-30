import { requireSourceMigration, sourceMigrationEnabled } from "./access";
import { accountingToday } from "@/lib/threadflo/accounting-date";
import { randomUUID } from "node:crypto";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { BridgeContext } from "../types";
import { getAccountingConnection } from "@/lib/integrations/accounting/repository";
import { zohoApi } from "@/lib/integrations/accounting/providers/zoho-books/session";
import { evidenceHash, type HistoryRecord } from "./history";
import { zohoHistoryRecord, zohoHistoryResources } from "./zoho-history";
import { migrationRpc, publishShopHistory } from "./service";
import { startShopImport, approveShopImport } from "../shop-import";
import type { AccountingConnection } from "@/lib/integrations/accounting/types";
import type { ZohoApi } from "@/lib/integrations/accounting/providers/zoho-books/session";
type ReaderOptions = {
  connection: AccountingConnection;
  api: ZohoApi;
  budgetMs?: number;
};
type DB = ReturnType<typeof createSupabaseAdminClient>;
export const zohoManifest = (organization: string) => ({
  counts: {},
  adapter: "zoho-books-v3-durable-details-v1",
  organization,
  unavailable: [
    "native_job_work_api",
    "manufacturing_lineage",
    "verified_physical_stock_by_custody",
    "tally_only_groups_batches_units",
  ],
  coverage:
    "Exact Books detail fields and native references. Physical stock and custom manufacturing need separate verification.",
});
/** Each GET and its checkpoint are separate. No accounting mutation is reachable from this reader. */
export async function pumpZohoHistory(
  ctx: BridgeContext,
  captureId: string,
  db = createSupabaseAdminClient(),
  budgetMs = 18000,
  options?: ReaderOptions,
) {
  await requireSourceMigration(ctx.businessId, db);
  const connection =
    options?.connection || (await getAccountingConnection(ctx.businessId));
  const capture = await db
    .from("bridge_history_captures")
    .select("*")
    .eq("business_id", ctx.businessId)
    .eq("id", captureId)
    .single();
  if (capture.error) throw Error("The saved source capture is unavailable");
  const savedCompany = await db
    .from("bridge_migration_companies")
    .select("*")
    .eq("business_id", ctx.businessId)
    .eq("id", capture.data.company_id)
    .single();
  if (savedCompany.error) throw Error("The pinned company is unavailable");
  const company = savedCompany.data;
  if (
    !connection ||
    connection.id !== company.connection_id ||
    connection.provider_organization_id !== company.native_company_id
  )
    throw Error(
      "The source organization changed; reconnect and review before reading",
    );
  const api = options?.api || zohoApi(connection),
    deadline = Date.now() + budgetMs;
  while (Date.now() < deadline) {
    const state = await migrationRpc(db, "bridge_zoho_read_advance", {
      p_business: ctx.businessId,
      p_actor: ctx.userId,
      p_capture: captureId,
    });
    if (["published", "conflict"].includes(state))
      return { captureId, status: state };
    const [task] = await migrationRpc(db, "bridge_zoho_read_claim", {
      p_business: ctx.businessId,
      p_actor: ctx.userId,
      p_capture: captureId,
    });
    if (!task) return { captureId, status: state };
    try {
      const q = task.query;
      let record: HistoryRecord | null = null,
        ids: { id: string }[] = [],
        more = false,
        reply: unknown;
      if (q.mode === "company") {
        const body = await api.get("/organizations"),
          rows = body.organizations?.filter(
            (r: Record<string, unknown>) =>
              String(r.organization_id) === company.native_company_id,
          );
        if (!Array.isArray(rows) || rows.length !== 1)
          throw Error("Zoho company identity is unavailable or ambiguous");
        reply = rows[0];
        record = {
          dataset: "company",
          nativeType: "organization",
          sourceId: company.native_company_id,
          version: evidenceHash(reply),
          name: String(rows[0].name || company.native_company_id),
          kind: "master",
          date: null,
          created: null,
          identityQuality: "native",
          cancelled: false,
          links: [],
          unavailable: [],
          payload: rows[0],
        };
      } else {
        const descriptor = zohoHistoryResources.find(
          (r) => r[0] === q.resource,
        );
        if (!descriptor) throw Error("Unsupported native resource");
        const [path, object, idKey] = descriptor;
        if (q.mode === "list") {
          const body = await api.get(`/${path}`, {
              page: q.page,
              per_page: 200,
            }),
            rows = body[path];
          if (
            !Array.isArray(rows) ||
            typeof body.page_context?.has_more_page !== "boolean"
          )
            throw Error("Zoho list completeness is unavailable");
          ids = rows.map((r) => ({ id: String(r[idKey] || "") }));
          more = body.page_context.has_more_page;
          // Preserve source order as evidence; a second-pass movement is a review, never a partial snapshot.
          reply = { rows, more };
        } else {
          const body = await api.get(`/${path}/${q.nativeId}`);
          let payload = body[object];
          if (Array.isArray(payload))
            payload = payload.length === 1 ? payload[0] : null;
          if (!payload || String(payload[idKey]) !== q.nativeId)
            throw Error("Zoho native detail identity changed");
          reply = payload;
          record = zohoHistoryRecord(descriptor, payload);
          const kinds: Record<string, string[]> = {
            invoice: ["sale"],
            bill: ["purchase"],
            payment: ["receipt"],
            vendorpayment: ["supplier_payment"],
            creditnote: ["sales_return"],
            vendor_credit: ["purchase_return"],
          };
          const own = await db
            .from("bridge_cloud_operations")
            .select("operation_key,evidence")
            .eq("business_id", ctx.businessId)
            .eq("connection_id", connection.id)
            .eq("organization_id", company.native_company_id)
            .eq("remote_id", q.nativeId)
            .eq("status", "completed");
          if (own.error)
            throw Error("Verified cloud write evidence is unavailable");
          if (
            own.data.some(
              (o) =>
                kinds[object]?.includes(o.operation_key.split(":")[0]) &&
                o.evidence?.nativeHash === record!.payloadHash,
            )
          )
            record.origin = "threadflo_verified";
        }
      }
      await migrationRpc(db, "bridge_zoho_read_stage", {
        p_business: ctx.businessId,
        p_actor: ctx.userId,
        p_task: task.id,
        p_claim: task.claim_token,
        p_hash: evidenceHash(reply),
        p_ids: ids,
        p_record: record,
        p_has_more: more,
      });
    } catch (e) {
      // GETs may be retried; data drift and malformed/native permission failures remain explicit.
      const text = e instanceof Error ? e.message : "Source read failed",
        transient =
          /timeout|network|fetch failed|429|rate limit|temporar|502|503|504/i.test(
            text,
          );
      const updated = await db
        .from("bridge_zoho_read_tasks")
        .update({
          status: "pending",
          claim_token: null,
          lease_until: transient
            ? new Date(Date.now() + 30000).toISOString()
            : null,
        })
        .eq("id", task.id)
        .eq("claim_token", task.claim_token);
      if (updated.error)
        throw Error("The source read checkpoint could not be retained");
      await db
        .from("bridge_history_captures")
        .update({
          issue: transient
            ? "Source read paused after a temporary provider error. The saved checkpoint will retry."
            : "Source identity, permission or data changed. Review the source before starting a fresh capture.",
        })
        .eq("business_id", ctx.businessId)
        .eq("id", captureId);
      if (!transient)
        await db
          .from("bridge_history_captures")
          .update({ status: "conflict" })
          .eq("id", captureId)
          .eq("business_id", ctx.businessId)
          .eq("status", "reading");
      throw e;
    }
  }
  return { captureId, status: "reading" };
}
export async function startZohoHistory(
  ctx: BridgeContext,
  requestId: string,
  db = createSupabaseAdminClient(),
  options?: ReaderOptions,
) {
  await requireSourceMigration(ctx.businessId, db);
  const c =
    options?.connection || (await getAccountingConnection(ctx.businessId));
  if (!c || c.status !== "connected" || !c.provider_organization_id)
    throw Error("Connect and select the Zoho Books organization first");
  const company = await migrationRpc(db, "bridge_migration_company", {
    p_business: ctx.businessId,
    p_actor: ctx.userId,
    p_connection: c.id,
    p_provider: "zoho_books",
  });
  const old = await db
    .from("bridge_history_captures")
    .select("id,company_id,status")
    .eq("business_id", ctx.businessId)
    .eq("id", requestId)
    .maybeSingle();
  if (old.error) throw Error("Source capture is unavailable");
  if (old.data) {
    if (old.data.company_id !== company)
      throw Error("Source capture belongs to a different organization");
    if (old.data.status !== "reading")
      return { captureId: requestId, status: old.data.status };
  } else {
    await migrationRpc(db, "bridge_history_start", {
      p_business: ctx.businessId,
      p_actor: ctx.userId,
      p_company: company,
      p_capture: requestId,
      p_source_run: null,
      p_manifest: zohoManifest(c.provider_organization_id),
    });
  }
  const tasks = [
    {
      task_key: "company",
      query: { mode: "company", nativeId: c.provider_organization_id },
    },
    ...zohoHistoryResources.map((r) => ({
      task_key: `${r[0]}:list:1`,
      query: { mode: "list", resource: r[0], page: 1 },
    })),
  ];
  const insert = await db.from("bridge_zoho_read_tasks").upsert(
    tasks.map((t) => ({
      ...t,
      business_id: ctx.businessId,
      company_id: company,
      capture_id: requestId,
      phase: 1,
    })),
    { onConflict: "capture_id,phase,task_key", ignoreDuplicates: true },
  );
  if (insert.error) throw Error("Could not retain the source read plan");
  return pumpZohoHistory(
    ctx,
    requestId,
    db,
    options?.budgetMs ?? 18000,
    options,
  );
}
function readerContext(m: Record<string, any>): BridgeContext {
  return {
    businessId: m.business_id,
    userId: m.read_approved_by,
    userName: "Approved source reader",
    businessName: "",
    canManage: true,
    canOperate: true,
    role: "owner",
  };
}
/** Opt-in source reads, never payment posting or opening activation. At most one company per call. */
export async function pumpScheduledSourceReads(
  provider: "tally" | "zoho_books",
  device?: { id: string; business_id: string },
  db = createSupabaseAdminClient(),
) {
  let query = db
    .from("bridge_migration_companies")
    .select("*")
    .eq("provider", provider)
    .eq("read_enabled", true)
    .order("next_read_at")
    .limit(10);
  if (device) query = query.eq("business_id", device.business_id);
  const rows =
    provider === "zoho_books"
      ? await db.rpc("bridge_active_migration_cloud_companies", {
          p_business: device?.business_id || null,
          p_kind: "reads",
          p_limit: 10,
        })
      : await query;
  if (rows.error) return;
  for (let m of rows.data) {
    if (!await sourceMigrationEnabled(m.business_id, db)) continue;
    if (provider === "tally" && device) {
      const c = await db
        .from("erp_connections")
        .select("device_id")
        .eq("id", m.connection_id)
        .eq("business_id", m.business_id)
        .single();
      if (c.error || c.data.device_id !== device.id) continue;
    }
    try {
      if (!m.read_run_id) {
        if (!m.next_read_at || Date.parse(m.next_read_at) > Date.now())
          continue;
        m = await migrationRpc(db, "bridge_claim_migration_read", {
          p_business: m.business_id,
          p_company: m.id,
        });
        if (!m) continue;
      }
      const ctx = readerContext(m);
      let done = false;
      if (provider === "zoho_books") {
        const result = await startZohoHistory(ctx, m.read_run_id, db);
        done = result.status === "published";
        if (result.status === "conflict")
          throw Error(
            "Source changed or coverage is unavailable; review before another read",
          );
      } else {
        const prior = await db
          .from("bridge_shop_runs")
          .select("as_of")
          .eq("business_id", m.business_id)
          .eq("id", m.read_run_id)
          .maybeSingle();
        await startShopImport(
          ctx,
          m.connection_id,
          m.read_run_id,
          prior.data?.as_of || accountingToday(),
        );
        const run = await db
          .from("bridge_shop_runs")
          .select("status,report_hash")
          .eq("business_id", m.business_id)
          .eq("id", m.read_run_id)
          .single();
        if (run.error) throw Error("Tally source read is unavailable");
        if (run.data.status === "ready")
          await approveShopImport(
            ctx,
            m.connection_id,
            m.read_run_id,
            run.data.report_hash,
          );
        if (["ready", "approved", "conflict"].includes(run.data.status))
          done =
            (await publishShopHistory(ctx, m.connection_id, m.read_run_id, db))
              .status !== "reading";
        if (
          run.data.status === "failed" ||
          (run.data.status === "conflict" && !done)
        )
          throw Error("Tally source capture requires review");
      }
      if (done)
        await db
          .from("bridge_migration_companies")
          .update({ read_run_id: null, read_error: null })
          .eq("id", m.id)
          .eq("read_run_id", m.read_run_id);
    } catch {
      await db
        .from("bridge_migration_companies")
        .update({
          read_error:
            "Read check needs review. Existing operational stock and money were not changed.",
        })
        .eq("id", m.id);
    }
    return;
  }
}

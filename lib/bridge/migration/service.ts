import { requireSourceMigration } from "./access";
import { randomUUID } from "node:crypto";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { BridgeError } from "../service";
import type { BridgeContext } from "../types";
import { shopDatasets, type ShopDataset } from "../erp/tally-shop";
import { scalarText } from "../erp/xml";
import { tallyHistory, type HistoryRecord } from "./history";
import { getAccountingConnection } from "@/lib/integrations/accounting/repository";
import { zohoApi } from "@/lib/integrations/accounting/providers/zoho-books/session";
import { verifyTallyWrite } from "../erp/tally-readback";
import { expectedShopVoucher } from "../shop-reconciliation";
import { createPrintJob } from "../service";
type Database = ReturnType<typeof createSupabaseAdminClient>;
function owner(ctx: BridgeContext) {
  if (!ctx.canManage || !ctx.userId)
    throw new BridgeError("Owner or admin required.", 403);
}
export async function migrationRpc(
  db: Database,
  name: string,
  args: Record<string, unknown>,
) {
  const r = await db.rpc(name, args);
  if (r.error) {
    const message = r.error.message || "";
    const reasons: [RegExp, string][] = [
      [
        /source_original_amount_mismatch/,
        "Use the amount recorded on this exact native bill. The opening due, prior settlements and prior adjustments must reconcile to that original amount.",
      ],
      [
        /branch_authority_already_active/,
        "This branch already has an approved opening authority. Reconcile it instead of importing another set of balances or stock.",
      ],
      [
        /bill_reference_ambiguous|original_bill_ambiguous/,
        "More than one native original uses this party's bill reference. Resolve that reference in the source before approving or allocating money.",
      ],
      [
        /source_original_party_changed/,
        "The original bill's party identity changed. Review its native party link before continuing.",
      ],
      [
        /currency_unsupported/,
        "This flow requires verified INR source amounts. Keep other currencies for review before activation or allocation.",
      ],
      [
        /scope|outside_business|owner_required/,
        "Verify your business, branch and pinned source company before continuing.",
      ],
      [
        /insufficient|balance_changed|exceeds|reserved|post_pending/,
        "The available stock or bill balance changed. Refresh and reconcile before continuing.",
      ],
      [
        /identity_reused|operation_changed|replay_conflict/,
        "This saved operation has different facts. Review its original result before starting another operation.",
      ],
      [
        /stale|latest_capture|superseded|snapshot_changed/,
        "A newer source snapshot or review is available. Reload and verify the current facts.",
      ],
      [
        /physical_identity|prepared_labels/,
        "Use verified existing identities, or prepare and attach permanent labels to aggregate stock first.",
      ],
      [
        /unresolved|need_review|unverified|required|unsupported/,
        "Some source or opening facts still need verification. Review the original evidence and resolve unavailable fields before continuing.",
      ],
    ];
    const friendly =
      reasons.find(([pattern]) => pattern.test(message))?.[1] ||
      "This review could not be completed safely. Check the current source and opening facts.";
    throw new BridgeError(friendly, 409, message.match(/^[a-z_]+$/)?.[0]);
  }
  return r.data;
}
/** Existing two-pass Tally snapshot remains the acquisition authority. No extra ERP read or write. */
async function publishShopHistoryPage(
  ctx: BridgeContext,
  connectionId: string,
  runId: string,
  db = createSupabaseAdminClient(),
) {
  owner(ctx);
  await requireSourceMigration(ctx.businessId, db);
  const company = await migrationRpc(db, "bridge_migration_company", {
    p_business: ctx.businessId,
    p_actor: ctx.userId,
    p_connection: connectionId,
    p_provider: "tally",
  });
  const run = await db
    .from("bridge_shop_runs")
    .select("status,report,as_of")
    .eq("business_id", ctx.businessId)
    .eq("connection_id", connectionId)
    .eq("id", runId)
    .single();
  if (
    run.error ||
    !(
      run.data?.status === "approved" ||
      (["ready", "conflict"].includes(run.data?.status) &&
        run.data?.report?.sourceCapture?.complete === true)
    )
  )
    throw new BridgeError(
      "A complete stable source snapshot is required. Read drift must be resolved before publication.",
      409,
    );
  const counts = Object.fromEntries(
    Object.keys(shopDatasets).map((k) => [
      k,
      Number(run.data.report?.counts?.[k] || 0),
    ]),
  );
  await migrationRpc(db, "bridge_history_start", {
    p_business: ctx.businessId,
    p_actor: ctx.userId,
    p_company: company,
    p_capture: runId,
    p_source_run: runId,
    p_manifest: {
      counts,
      asOf: run.data.as_of,
      adapter: "tally-xml-collection-v2",
      coverage:
        "Source-returned fields only; native subtype coverage requires provider acceptance",
      unavailable: [
        "original_xml_bytes",
        "unrecorded_workflows",
        "unverified_item_classification",
      ],
    },
  });
  const deadline = Date.now() + 18000;
  const voucherTypes = new Map<string, string>();
  for (let offset = 0; ; offset += 100) {
    const page = await db
      .from("bridge_shop_records")
      .select("name,data")
      .eq("business_id", ctx.businessId)
      .eq("run_id", runId)
      .eq("dataset", "voucher_types")
      .order("source_id")
      .range(offset, offset + 99);
    if (page.error) throw Error("Voucher type evidence is unavailable");
    for (const r of page.data)
      voucherTypes.set(r.name, scalarText(r.data.PARENT) || "");
    if (page.data.length < 100) break;
  }
  for (const dataset of Object.keys(shopDatasets) as ShopDataset[]) {
    const last = await db
      .from("bridge_history_capture_rows")
      .select("source_id")
      .eq("business_id", ctx.businessId)
      .eq("capture_id", runId)
      .eq("dataset", dataset)
      .order("source_id", { ascending: false })
      .limit(1);
    if (last.error) throw Error("Source checkpoint is unavailable");
    let cursor = last.data[0]?.source_id;
    for (;;) {
      if (Date.now() > deadline) return { captureId: runId, status: "reading" };
      let query = db
        .from("bridge_shop_records")
        .select("source_id,source_version,master_id,name,data")
        .eq("business_id", ctx.businessId)
        .eq("run_id", runId)
        .eq("dataset", dataset)
        .order("source_id")
        .limit(100);
      if (cursor) query = query.gt("source_id", cursor);
      const page = await query;
      if (page.error) throw Error("Source evidence is unavailable");
      const records = page.data.map((r) =>
        tallyHistory(
          dataset,
          {
            sourceId: r.source_id,
            version: r.source_version,
            masterId: r.master_id,
            name: r.name,
            data: r.data,
          },
          voucherTypes,
        ),
      );
      const writes = new Map<string, string[]>();
      const ids = records
        .map(
          (r) =>
            scalarText(r.payload.REMOTEGUID) ||
            scalarText(r.payload["@_REMOTEID"]) ||
            "",
        )
        .filter((id) =>
          /^threadflo-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            id,
          ),
        )
        .map((id) => id.slice(9));
      let bytes = 0;
      if (ids.length)
        for (let offset = 0; ; offset += 20) {
          const jobs = await db
            .from("sync_jobs")
            .select("request")
            .eq("business_id", ctx.businessId)
            .eq("connection_id", connectionId)
            .eq("is_idempotent", false)
            .eq("status", "completed")
            .in("entity_id", ids)
            .order("id")
            .range(offset, offset + 19);
          if (jobs.error) throw Error("Verified write evidence is unavailable");
          bytes += Buffer.byteLength(JSON.stringify(jobs.data));
          if (bytes > 64000000)
            throw Error("Write evidence exceeds the safe review limit");
          for (const job of jobs.data) {
            if (!job.request.body) continue;
            const expected = expectedShopVoucher(job.request.body);
            if (expected)
              writes.set(expected.remoteId, [
                ...(writes.get(expected.remoteId) || []),
                job.request.body,
              ]);
          }
          if (jobs.data.length < 20) break;
        }
      for (const record of records) {
        const native = record.payload,
          remote =
            scalarText(native.REMOTEGUID) || scalarText(native["@_REMOTEID"]),
          candidates = remote ? writes.get(remote) : undefined;
        if (candidates?.length === 1) {
          try {
            verifyTallyWrite(candidates[0], {
              remoteId: remote,
              type: record.nativeType,
              date: scalarText(native.DATE),
              party: scalarText(native.PARTYLEDGERNAME),
              cancelled: scalarText(native.ISCANCELLED),
              native,
              ledgers: [],
              inventory: [],
            });
            record.origin = "threadflo_verified";
          } catch {
            /* Keep mismatches reviewable; never infer success from a prefix. */
          }
        }
      }
      await migrationRpc(db, "bridge_history_stage", {
        p_business: ctx.businessId,
        p_actor: ctx.userId,
        p_capture: runId,
        p_records: records,
      });
      if (page.data.length < 100) break;
      cursor = page.data[page.data.length - 1].source_id;
    }
  }
  return migrationRpc(db, "bridge_history_publish", {
    p_business: ctx.businessId,
    p_actor: ctx.userId,
    p_capture: runId,
  });
}
export async function publishShopHistory(
  ctx: BridgeContext,
  connectionId: string,
  runId: string,
  db = createSupabaseAdminClient(),
) {
  owner(ctx);
  await requireSourceMigration(ctx.businessId, db);
  try {
    return await publishShopHistoryPage(ctx, connectionId, runId, db);
  } catch (error) {
    const code = error instanceof BridgeError ? error.code || "" : "";
    if (
      /superseded|scope_changed|current_capture_required|page_replay_conflict|capture_identity_reused|capture_incomplete/.test(
        code,
      )
    ) {
      await db
        .from("bridge_history_captures")
        .update({
          status: "conflict",
          issue:
            "This source snapshot was superseded, changed or incomplete. Read and review a fresh source snapshot.",
        })
        .eq("business_id", ctx.businessId)
        .eq("id", runId)
        .eq("status", "reading");
    }
    throw error;
  }
}
export async function captureZohoHistory(
  ctx: BridgeContext,
  requestId: string,
  db = createSupabaseAdminClient(),
) {
  owner(ctx);
  await requireSourceMigration(ctx.businessId, db);
  return (await import("./source-reader")).startZohoHistory(ctx, requestId, db);
}
export async function migrationState(
  ctx: BridgeContext,
  companyId?: string,
  search = "",
  db = createSupabaseAdminClient(),
  after?: string,
  documentId?: string,
  billSearch = "",
  billAfter?: string,
) {
  owner(ctx);
  await requireSourceMigration(ctx.businessId, db);
  const companies = await db
    .from("bridge_migration_companies")
    .select("*")
    .eq("business_id", ctx.businessId)
    .order("created_at");
  if (companies.error)
    throw new BridgeError(
      "Apply the BRG-007 migrations before reviewing migration data.",
      503,
    );
  const [branches, connections, heads, cloud] = await Promise.all([
    db
      .from("company_entities")
      .select("id,name,business_groups!inner(auth_business_id)")
      .eq("business_groups.auth_business_id", ctx.businessId),
    db
      .from("erp_connections")
      .select("id,display_name,config")
      .eq("business_id", ctx.businessId)
      .eq("provider", "tally")
      .is("disconnected_at", null),
    db
      .from("bridge_history_tally_sources")
      .select("connection_id,run_id")
      .eq("business_id", ctx.businessId),
    getAccountingConnection(ctx.businessId),
  ]);
  if (branches.error || connections.error || heads.error)
    throw new BridgeError(
      "Migration source configuration is unavailable.",
      503,
    );
  const sources = connections.data.map((c) => ({
    id: c.id,
    provider: "tally",
    name: String(c.config.company || c.display_name),
    runId: heads.data.find((h) => h.connection_id === c.id)?.run_id || null,
  }));
  if (cloud?.status === "connected")
    sources.push({
      id: cloud.id,
      provider: "zoho_books",
      name: cloud.provider_organization_name || "Zoho Books",
      runId: null,
    });
  const configuration = { sources, branches: branches.data };
  const company =
    companies.data.find((c) => c.id === companyId) ||
    (!companyId ? companies.data[0] : undefined);
  if (!company)
    return {
      ...configuration,
      companies: companies.data,
      company: null,
      documents: [],
      changes: [],
      openings: [],
      bills: [],
      events: [],
      applications: [],
      next: null,
      detail: null,
      coverage: null,
      captures: [],
      advances: [],
      billNext: null,
    };
  const [
    documents,
    changes,
    openings,
    bills,
    events,
    applications,
    coverage,
    detail,
    advances,
    captures,
  ] = await Promise.all([
    db.rpc("bridge_history_search", {
      p_business: ctx.businessId,
      p_actor: ctx.userId,
      p_company: company.id,
      p_search: search,
      p_after: after || null,
    }),
    db
      .from("bridge_history_changes")
      .select("*")
      .eq("business_id", ctx.businessId)
      .eq("company_id", company.id)
      .eq("state", "needs_review")
      .order("created_at")
      .limit(100),
    db
      .from("bridge_opening_reviews")
      .select("*,bridge_opening_lines(*)")
      .eq("business_id", ctx.businessId)
      .eq("company_id", company.id)
      .order("created_at", { ascending: false })
      .limit(5),
    db.rpc("bridge_bill_search", {
      p_business: ctx.businessId,
      p_actor: ctx.userId,
      p_company: company.id,
      p_search: billSearch,
      p_after: billAfter || null,
    }),
    db
      .from("bridge_historical_events")
      .select(
        "id,kind,accounting_date,mode,amount_minor,status,error,remote_id",
      )
      .eq("business_id", ctx.businessId)
      .eq("company_id", company.id)
      .order("created_at", { ascending: false })
      .limit(100),
    db
      .from("bridge_advance_applications")
      .select("id,line_id,target_id,side,amount_minor,status,error")
      .eq("business_id", ctx.businessId)
      .eq("company_id", company.id)
      .order("created_at", { ascending: false })
      .limit(100),
    db
      .from("bridge_history_captures")
      .select("manifest,published_at")
      .eq("business_id", ctx.businessId)
      .eq("id", company.head_capture)
      .maybeSingle(),
    documentId
      ? db
          .from("bridge_history_documents")
          .select(
            "*,bridge_history_versions(capture_id,source_version,content_hash,observed_at)",
          )
          .eq("business_id", ctx.businessId)
          .eq("company_id", company.id)
          .eq("id", documentId)
          .single()
      : Promise.resolve({ data: null, error: null }),
    db
      .from("bridge_advance_balances")
      .select("*")
      .eq("business_id", ctx.businessId)
      .eq("company_id", company.id),
    db
      .from("bridge_history_captures")
      .select("id,status,issue,requested_by,source_run,manifest")
      .eq("business_id", ctx.businessId)
      .eq("company_id", company.id)
      .order("created_at", { ascending: false })
      .limit(5),
  ]);
  for (const r of [
    documents,
    changes,
    openings,
    bills,
    events,
    applications,
    coverage,
    detail,
    advances,
    captures,
  ])
    if (r.error)
      throw new BridgeError("Migration evidence is unavailable.", 503);
  const page = documents.data as Record<string, any>[];
  return {
    ...configuration,
    companies: companies.data,
    company,
    documents: page.slice(0, 100).map(({ record: _record, ...d }) => d),
    next: page.length > 100 ? page[99].id : null,
    changes: changes.data,
    openings: openings.data,
    bills: bills.data.slice(0, 100),
    billNext: bills.data.length > 100 ? bills.data[99].line_id : null,
    advances: advances.data,
    captures: captures.data,
    events: events.data,
    applications: applications.data,
    coverage: coverage.data,
    detail: detail.data,
  };
}
export async function migrationCommand(
  ctx: BridgeContext,
  input: Record<string, unknown>,
  db = createSupabaseAdminClient(),
) {
  owner(ctx);
  await requireSourceMigration(ctx.businessId, db);
  const common = { p_business: ctx.businessId, p_actor: ctx.userId };
  if (input.action === "publish_tally")
    return publishShopHistory(
      ctx,
      String(input.connectionId || ""),
      String(input.runId || ""),
      db,
    );
  if (input.action === "read_zoho")
    return captureZohoHistory(ctx, String(input.requestId || randomUUID()), db);
  if (input.action === "preview_correction")
    return (await import("./corrections")).prepareHistoricalCorrection(
      ctx,
      input,
      db,
    );
  if (input.action === "prepare_identity")
    return migrationRpc(db, "bridge_prepare_opening_identification", {
      ...common,
      p_line: input.lineId,
      p_operation: input.operationId,
      p_quantity: input.quantity,
    });
  if (input.action === "print_identity") {
    const plan = await db
      .from("bridge_identification_plans")
      .select("pieces,line_id")
      .eq("business_id", ctx.businessId)
      .eq("id", input.operationId)
      .eq("actor_id", ctx.userId)
      .single();
    if (plan.error)
      throw new BridgeError("Prepare the permanent labels first.", 409);
    const line = await db
      .from("bridge_opening_lines")
      .select("facts")
      .eq("business_id", ctx.businessId)
      .eq("id", plan.data.line_id)
      .single();
    if (line.error)
      throw new BridgeError("The reviewed item is unavailable.", 409);
    return createPrintJob(ctx, {
      kind: "labels",
      labels: plan.data.pieces.map((p: { barcode: string }) => ({
        copies: 1,
        fields: {
          barcode: p.barcode,
          item_name: line.data.facts.productName || "",
          business_name: ctx.businessName,
        },
      })),
      entityType: "opening_identification_plan",
      entityId: String(input.operationId),
      idempotencyKey: `opening-labels:${input.operationId}`,
      title: "Verified opening piece labels",
    });
  }
  if (input.confirm !== true)
    throw new BridgeError(
      "Confirm the verified current facts before continuing.",
    );
  if (input.action === "read_schedule")
    return migrationRpc(db, "bridge_migration_read_schedule", {
      ...common,
      p_company: input.companyId,
      p_enabled: input.enabled,
      p_minutes: input.minutes,
    });
  if (input.action === "save_opening")
    return migrationRpc(db, "bridge_opening_put", {
      ...common,
      p_company: input.companyId,
      p_review: input.reviewId,
      p_entity: input.entityId,
      p_capture: input.captureId,
      p_revision: input.revision,
      p_cutover: input.cutoverAt,
      p_lines: input.lines,
    });
  if (input.action === "activate_opening")
    return migrationRpc(db, "bridge_opening_activate", {
      ...common,
      p_review: input.reviewId,
      p_revision: input.revision,
      p_hash: input.requestHash,
    });
  if (input.action === "identify")
    return migrationRpc(db, "bridge_identify_opening_stock", {
      ...common,
      p_line: input.lineId,
      p_operation: input.operationId,
      p_quantity: input.quantity,
      p_attached: input.labelsAttached,
    });
  if (input.action === "payment")
    return migrationRpc(db, "bridge_historical_payment", {
      ...common,
      p_company: input.companyId,
      p_event: input.eventId,
      p_kind: input.kind,
      p_date: input.date,
      p_mode: input.mode,
      p_allocations: input.allocations,
    });
  if (input.action === "review_change")
    return migrationRpc(db, "bridge_review_history_change", {
      ...common,
      p_change: input.changeId,
      p_hash: input.documentHash,
      p_note: input.note,
    });
  if (input.action === "reconcile_bill")
    return migrationRpc(db, "bridge_reconcile_source_bill", {
      ...common,
      p_line: input.lineId,
      p_capture: input.captureId,
      p_note: input.note,
    });
  if (input.action === "recheck_advance")
    return migrationRpc(db, "bridge_advance_recheck", {
      ...common,
      p_operation: input.operationId,
    });
  if (input.action === "recheck_payment")
    return migrationRpc(db, "bridge_historical_recheck", {
      ...common,
      p_event: input.eventId,
    });
  if (input.action === "receive_opening_custody")
    return migrationRpc(db, "bridge_complete_opening_custody", {
      ...common,
      p_line: input.lineId,
      p_operation: input.operationId,
      p_unchanged: input.cameBack,
      p_outputs: input.outputs,
      p_confirm: true,
    });
  if (input.action === "price")
    return migrationRpc(db, "bridge_set_cohort_price", {
      ...common,
      p_entity: input.entityId,
      p_product: input.productId,
      p_operation: input.operationId,
      p_scope: input.scope,
      p_stock_ids: input.stockIds,
      p_price: input.price,
    });
  if (input.action === "apply_advance")
    return migrationRpc(db, "bridge_apply_opening_advance", {
      ...common,
      p_line: input.lineId,
      p_target: input.targetId,
      p_operation: input.operationId,
      p_amount: input.amountMinor,
    });
  if (input.action === "correction")
    return (await import("./corrections")).recordHistoricalCorrection(
      ctx,
      input,
      db,
    );
  throw new BridgeError("Unknown migration action.");
}

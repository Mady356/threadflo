import { desktopLabelPage, desktopReprintLabels } from "./desktop-print";
import {startShopImport,shopImportState,approveShopImport,importShopMaster} from "./shop-import";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  addPrinter,
  BridgeError,
  createErpConnection,
  listErpConnections,
  listPrinters,
  getSettings,
  detectPrinterProfile,
  removePrinter,
  testPrint,
  disconnectErp,
  syncJobAction,
  readTallyMasterSnapshot,
  readTallyReceipts,
  saveMappings,
  syncErpNow,
  type AgentDevice,
} from "./service";
import type { BridgeContext, ErpConnectionRow, SyncJobRow } from "./types";
import { readZohoStatus } from "./zoho/connection-status";
import { desktopPrintPage, desktopPrintReview, desktopPrinters } from "./desktop-print";
import { connectionScope } from "./connection-scope";
import {
  identityReviewState,
  reviewIdentity,
  canonicalIdentityChoices,
} from "./identity-review";
import { listReceiptEvidence, applyReviewedReceipt } from "./receipt-review";
import { getBridgeStore } from "./store";
import {
  resolvePairedStore,
  tallyMappingFields,
  tallyPaymentMethods,
  type TallyLedger,
} from "./tally-setup";

/** Pairing delegates setup to this device, not arbitrary accounting authority.
 * Recheck the pairing user's current business/role on EVERY request. Revocation
 * is checked by agentRoute before this handler; tenant/device never come from UI.
 */
export async function desktopWorkspace(
  device: AgentDevice,
  body: Record<string, unknown>,
) {
  if (!device.paired_by)
    throw new BridgeError("An owner must register this device.", 403);
  const { data: profile, error } = await createSupabaseAdminClient()
    .from("user_profiles")
    .select("business_id,role,full_name")
    .eq("user_id", device.paired_by)
    .maybeSingle();
  if (error) throw new BridgeError("Unable to verify device permissions.", 503);
  if (
    !profile ||
    profile.business_id !== device.business_id ||
    !["owner", "admin"].includes(profile.role)
  )
    throw new BridgeError(
      "The registering owner no longer authorises this device.",
      403,
    );
  const ctx: BridgeContext = {
    userId: device.paired_by,
    userName: profile.full_name || "Signed-in account",
    businessId: device.business_id,
    businessName: "Threadflo",
    role: profile.role,
    canManage: true,
    canOperate: true,
  };
  const input =
    body.input && typeof body.input === "object"
      ? (body.input as Record<string, unknown>)
      : {};
  if (body.action === "zohoReview") {
    const { desktopZohoReview } = await import("./zoho/desktop");
    return desktopZohoReview(ctx, device.id, input);
  }
  if (body.action === "tallyReview") {
    const s = getBridgeStore();
    const [c] = await s.select<ErpConnectionRow>("erp_connections", {
      business_id: ctx.businessId,
      device_id: device.id,
      id: String(input.id),
      provider: "tally",
      disconnected_at: null,
    });
    if (!c)
      throw new BridgeError("Connection is not assigned to this device.", 403);
    const raw = String(input.payload || "{}");
    if (raw.length > 6000) throw new BridgeError("Review request too large");
    const p = JSON.parse(raw) as Record<string, unknown>;
    if (!p || Array.isArray(p) || typeof p !== "object")
      throw new BridgeError("Invalid review");
    const db = createSupabaseAdminClient();
    const scope = connectionScope(c);
    const pairedStore = async () => {
      const group = await db
        .from("business_groups")
        .select("id")
        .eq("auth_business_id", ctx.businessId)
        .single();
      if (group.error) throw new BridgeError("Store context unavailable.", 503);
      const entities = await db
        .from("company_entities")
        .select("id")
        .eq("business_group_id", group.data.id);
      const bound = await s.select<{ company_entity_id: string }>(
        "bridge_automation",
        { business_id: ctx.businessId, connection_id: c.id },
      );
      const location = device.location_id
        ? await db
            .from("inventory_locations")
            .select("company_entity_id")
            .eq("id", device.location_id)
            .maybeSingle()
        : null;
      if (
        entities.error ||
        location?.error ||
        (device.location_id && !location?.data)
      )
        throw new BridgeError(
          "The paired store is unavailable. Reconnect this computer.",
          409,
        );
      try {
        return resolvePairedStore({
          bound: bound[0]?.company_entity_id,
          location: location?.data?.company_entity_id,
          entities: (entities.data || []).map((e) => e.id),
        });
      } catch (error) {
        throw new BridgeError((error as Error).message, 409);
      }
    };

    switch (input.operation) {
      case "shopMaster": return importShopMaster(ctx,c.id,p);
      case "shopRead": return shopImportState(ctx,c.id,typeof p.runId==='string'?p.runId:undefined,typeof p.dataset==='string'?p.dataset:undefined,typeof p.after==='string'?p.after:undefined,typeof p.search==='string'?p.search:undefined,typeof p.recordId==='string'?p.recordId:undefined);
      case "shopScan": return startShopImport(ctx,c.id,String(p.requestId||''),String(p.asOf||''),p.fromDate === undefined ? undefined : String(p.fromDate));
      case "shopApprove": if(p.confirm!==true)throw new BridgeError('Confirm the reviewed snapshot.');return approveShopImport(ctx,c.id,String(p.runId||''),String(p.reportHash||''));
      case "read": {
        const [identity, receipts, automation, outbox, jobs, mappings, financial, purchases] =
          await Promise.all([
            identityReviewState(ctx, c.id),
            listReceiptEvidence(ctx, c.id),
            s.select("bridge_automation", {
              business_id: ctx.businessId,
              connection_id: c.id,
              connection_scope: scope,
            }),
            s.select(
              "bridge_sale_outbox",
              { business_id: ctx.businessId, connection_id: c.id },
              {
                limit: 50,
                order: [{ column: "created_at", ascending: false }],
              },
            ),
            s.select(
              "sync_jobs",
              {
                business_id: ctx.businessId,
                connection_id: c.id,
                status: ["failed", "paused"],
              },
              {
                limit: 30,
                order: [{ column: "created_at", ascending: false }],
              },
            ),
            s.select("erp_mappings", {
              business_id: ctx.businessId,
              connection_id: c.id,
            }),
            s.select<{id:string;record_id:string;kind:string;status:string;error:string|null}>("bridge_financial_outbox",{business_id:ctx.businessId,connection_id:c.id,connection_scope:scope},{limit:100,order:[{column:"created_at",ascending:false}]}),
            s.select<{id:string;purchase_id:string;status:string;error:string|null}>("bridge_purchase_outbox",{business_id:ctx.businessId,connection_id:c.id,connection_scope:scope},{limit:50,order:[{column:"created_at",ascending:false}]}),
          ]);
        const [ledgerJob] = await s.select<SyncJobRow>(
          "sync_jobs",
          {
            business_id: ctx.businessId,
            connection_id: c.id,
            connection_scope: scope,
            operation: "get_ledgers",
            status: "completed",
          },
          { limit: 1, order: [{ column: "completed_at", ascending: false }] },
        );
        const setupJobs = await s.select<SyncJobRow>(
          "sync_jobs",
          {
            business_id: ctx.businessId,
            connection_id: c.id,
            connection_scope: scope,
            operation: [
              "health_check",
              "get_customers",
              "get_suppliers",
              "get_items",
              "get_ledgers",
            ],
            status: ["queued", "running", "failed", "paused"],
          },
          { limit: 20, order: [{ column: "created_at", ascending: false }] },
        );
        return {
          identity,
          receipts,
          automation: automation[0] || null,
          outbox:[...outbox,...financial.map(f=>({...f,visit_id:`${f.kind}: ${f.record_id}`})),...purchases.map(p=>({...p,visit_id:`Purchase: ${p.purchase_id}`}))],
          jobs,
          mappings,
          ledgers:
            (ledgerJob?.result?.data as { ledgers?: TallyLedger[] } | undefined)
              ?.ledgers || [],
          ledgerReady: Boolean(ledgerJob),
          setupJobs,
        };
      }
      case "masters":
        await pairedStore();
        return readTallyMasterSnapshot(ctx, c.id);
      case "receipts":
        return readTallyReceipts(ctx, c.id);
      case "search":
        return canonicalIdentityChoices(
          ctx,
          String(p.kind),
          String(p.query || ""),
        );
      case "identity":
        return reviewIdentity(ctx, c.id, p);
      case "paymentMappings": {
        await pairedStore();
        if (p.confirm !== true || !Array.isArray(p.mappings) || p.mappings.length !== tallyPaymentMethods.length)
          throw new BridgeError("Review the exact payment accounts and confirm.");
        const [ledgerJob] = await s.select<SyncJobRow>("sync_jobs", {
          business_id: ctx.businessId, connection_id: c.id, connection_scope: scope,
          operation: "get_ledgers", status: "completed",
        }, { limit: 1, order: [{ column: "completed_at", ascending: false }] });
        const ledgers = (ledgerJob?.result?.data as { ledgers?: TallyLedger[] } | undefined)?.ledgers || [];
        if (!ledgers.length) throw new BridgeError("Read the selected company's ledgers first.", 409);
        const records = p.mappings as { localKey?: string; remoteValue?: string }[];
        const exact = tallyPaymentMethods.map((method) => {
          const matches = records.filter((record) => record?.localKey === method);
          if (matches.length !== 1 || typeof matches[0].remoteValue !== "string" ||
            (matches[0].remoteValue && !ledgers.some((ledger) => ledger.name === matches[0].remoteValue)))
            throw new BridgeError("Choose an exact ledger from the selected Tally company.", 409);
          return { kind: "payment_ledger", localKey: method, remoteValue: matches[0].remoteValue };
        });
        await saveMappings(ctx, c.id, exact);
        return { ok: true };
      }
      case "mappings":
        await saveMappings(ctx, c.id, p.mappings);
        return { ok: true };
      case "createIdentity": {
        if (
          p.confirm !== true ||
          typeof p.recordId !== "string" ||
          typeof p.note !== "string" ||
          p.note.trim().length < 3
        )
          throw new BridgeError(
            "Confirm the new record and add a review reason.",
          );
        const { data, error } = await db.rpc(
          "bridge_create_reviewed_identity",
          {
            p_business: ctx.businessId,
            p_connection: c.id,
            p_actor: ctx.userId,
            p_scope: scope,
            p_record: p.recordId,
            p_note: p.note.trim().slice(0, 1000),
            p_entity: await pairedStore(),
          },
        );
        if (error)
          throw new BridgeError(
            "The new record could not be confirmed. Refresh the review before trying again.",
            409,
          );
        return data;
      }
      case "prepare": {
        await pairedStore();
        const { error } = await db.rpc("bridge_reuse_identity_links", {
          p_business: ctx.businessId,
          p_connection: c.id,
          p_actor: ctx.userId,
          p_scope: scope,
        });
        if (error)
          throw new BridgeError(
            "TallyPrime setup needs the latest Bridge database update.",
            409,
          );
        return { ok: true };
      }
      case "sync":
        return syncErpNow(ctx, c.id);
      case "complete": {
        if (p.confirm !== true)
          throw new BridgeError(
            "Confirm the accounting mappings before connecting.",
          );
        const entity = await pairedStore();
        const [ledgerJob] = await s.select<SyncJobRow>(
          "sync_jobs",
          {
            business_id: ctx.businessId,
            connection_id: c.id,
            connection_scope: scope,
            operation: "get_ledgers",
            status: "completed",
          },
          { limit: 1, order: [{ column: "completed_at", ascending: false }] },
        );
        const ledgers =
          (ledgerJob?.result?.data as { ledgers?: TallyLedger[] } | undefined)
            ?.ledgers || [];
        if (
          !Array.isArray(p.mappings) ||
          p.mappings.length !== tallyMappingFields.length ||
          p.mappings.some(
            (m) =>
              !m ||
              typeof m.kind !== "string" ||
              typeof m.localKey !== "string" ||
              typeof m.remoteValue !== "string" ||
              !tallyMappingFields.some(
                (f) => f.kind === m.kind && f.key === m.localKey,
              ),
          ) ||
          new Set(p.mappings.map((m) => `${m.kind}:${m.localKey}`)).size !==
            tallyMappingFields.length
        )
          throw new BridgeError("Choose the accounting mappings.");
        const mappings = p.mappings as {
          kind: string;
          localKey: string;
          remoteValue: string;
        }[];
        for (const field of tallyMappingFields) {
          const value = mappings.find(
            (m) => m.kind === field.kind && m.localKey === field.key,
          )?.remoteValue;
          if (!value && !("optional" in field))
            throw new BridgeError(`Choose ${field.label.toLowerCase()}.`);
          if (value && !ledgers.some((l) => l.name === value))
            throw new BridgeError(
              "Choose an account read from this Tally company.",
            );
        }
        await saveMappings(ctx, c.id, mappings);
        await reviewIdentity(ctx, c.id, {
          action: "approve_baseline",
          confirm: true,
        });
        const { error } = await db.rpc("bridge_set_automation", {
          p_business: ctx.businessId,
          p_connection: c.id,
          p_actor: ctx.userId,
          p_scope: scope,
          p_enabled: true,
          p_entity: entity,
        });
        if (error)
          throw new BridgeError(
            "TallyPrime setup could not be completed. Refresh to check the connection.",
            409,
          );
        return { ok: true };
      }
      case "automation": {
        if (
          typeof p.enabled !== "boolean" ||
          p.confirm !== true ||
          "entityId" in p
        )
          throw new BridgeError(
            "Explicit confirmation using this computer's paired store is required",
          );
        const { error } = await db.rpc("bridge_set_automation", {
          p_business: ctx.businessId,
          p_connection: c.id,
          p_actor: ctx.userId,
          p_scope: scope,
          p_enabled: p.enabled,
          p_entity: await pairedStore(),
        });
        if (error)
          throw new BridgeError(
            "Complete TallyPrime setup before enabling automatic sync.",
            409,
          );
        return { ok: true };
      }
      case "retryBlocked": {
        if (p.confirm !== true) throw new BridgeError("Confirmation required");
        await s.update(
          "bridge_sale_outbox",
          {
            business_id: ctx.businessId,
            connection_id: c.id,
            connection_scope: scope,
            status: "blocked",
          },
          { status: "pending", error: null },
        );
        for(const table of ["bridge_purchase_outbox","bridge_financial_outbox"] as const)await s.update(table,{business_id:ctx.businessId,connection_id:c.id,connection_scope:scope,status:"blocked"},{status:"pending",check_job_id:null,error:null});
        return { ok: true };
      }
      case "syncJob": {
        if (
          p.confirm !== true ||
          !["reconcile", "retry"].includes(String(p.action))
        )
          throw new BridgeError(
            "Explicit reconciliation confirmation required",
          );
        const [job] = await s.select("sync_jobs", {
          business_id: ctx.businessId,
          connection_id: c.id,
          id: String(p.jobId),
        });
        if (!job)
          throw new BridgeError(
            "Sync job not found for this Tally company.",
            404,
          );
        return syncJobAction(ctx, String(p.jobId), String(p.action));
      }
      case "saleSearch": {
        const { data, error } = await db
          .from("sales_visits")
          .select("id,customer_id,revision,total,paid,returned,document")
          .eq("business_id", ctx.businessId)
          .eq("status", "confirmed")
          .order("updated_at", { ascending: false })
          .limit(50);
        if (error) throw new BridgeError("Could not load sales.", 503);
        return (data || []).map((v) => ({
          id: v.id,
          revision: v.revision,
          total: v.total,
          paid: v.paid,
          customer: v.document?.document?.h?.customer_name || "Walk-in",
          date: v.document?.document?.h?.date,
          branch: v.document?.document?.h?.company_entity_id,
          bill: `SAL-${v.id.slice(0, 8).toUpperCase()}`,
        }));
      }
      case "linkReceipt":
      case "applyReceipt": {
        const [e] = await s.select("bridge_receipt_evidence", {
          business_id: ctx.businessId,
          connection_id: c.id,
          id: String(p.evidenceId),
          connection_scope: scope,
        });
        if (!e || p.confirm !== true)
          throw new BridgeError(
            "Select this company's receipt and explicitly confirm the allocation.",
          );
        if (input.operation === "applyReceipt")
          return applyReviewedReceipt(ctx, String(p.evidenceId), {
            ...p,
            confirmIdentity: true,
          });
        const { error } = await db.rpc("bridge_link_receipt", {
          p_business: ctx.businessId,
          p_evidence: p.evidenceId,
          p_visit: p.visitId,
          p_actor: ctx.userId,
          p_mode: p.mode,
        });
        if (error)
          throw new BridgeError(
            "Link not saved: verify approved customer, exact bill and payment ledger. Existing links cannot be replaced.",
            409,
          );
        return { ok: true };
      }
      default:
        throw new BridgeError("Unsupported review action");
    }
  }
  if (body.action === "printLabelPage") return desktopLabelPage(ctx,device,input);
  if (body.action === "reprintLabels") return desktopReprintLabels(ctx,device,input);
  if (body.action === "printQueue") return desktopPrintPage(device, input.view, input.cursor);
  if (body.action === "printReview") return desktopPrintReview(ctx, device, input);
  if (body.action === "read") {
    const [data, queue, erp, zoho] = await Promise.all([
      listPrinters(ctx),
      desktopPrintPage(device, "pending", "first"),
      listErpConnections(ctx),
      readZohoStatus(ctx.businessId).catch(() => null),
    ]);
    return {
      printers: data.printers.filter((p) => p.deviceId === device.id &&
        (!device.location_id || !p.locationId || p.locationId === device.location_id)),
      ...queue,
      zoho,
      connections: await Promise.all(
        erp.connections
          .filter((c) => c.deviceId === device.id && c.provider === "tally")
          .map(async (c) => {
            const identity = await identityReviewState(ctx, c.id);
            const automation = await getBridgeStore().select<{
              enabled: boolean;
              connection_scope: string;
              mode?: string | null;
            }>("bridge_automation", {
              business_id: ctx.businessId,
              connection_id: c.id,
            });
            const expectedScope = JSON.stringify([c.provider, c.mode, c.deviceId,
              c.config.host ?? "127.0.0.1", c.config.port ?? 9000,
              c.config.company ?? null, c.config.companyGuid ?? c.config.expectedCompanyGuid ?? null]);
            const current = automation.find((row) => row.connection_scope === expectedScope);
            return {
              ...c,
              setupComplete: Boolean(identity.baseline),
              syncEnabled: current?.enabled ?? null,
              checkFirst: current?.mode === "review",
              pendingReview: identity.pending,
            };
          }),
      ),
    };
  }
  if (body.action === "printerAction" || body.action === "printerEdit") {
    const printer = (await desktopPrinters(device)).find((p) => p.id === input.id && !p.archived_at);
    if (!printer)
      throw new BridgeError("Printer is not assigned to this device.", 403);
    if (body.action === "printerEdit") {
      if (typeof input.value !== "string") throw new BridgeError("Choose a valid printer value.");
      const value = input.value.trim();
      let patch: Record<string, unknown>;
      if (input.field === "name" && value && value.length <= 60 && !/[\x00-\x1f]/.test(value)) {
        patch = { display_name: value };
      } else if (input.field === "purpose" && (value === "labels" || value === "documents")) {
        const driver = device.discovered_printers?.find((p) => p.systemName === printer.system_name)?.driver;
        const profile = detectPrinterProfile(printer.system_name, driver, value);
        if (value === "documents" ? profile.language !== "driver" : !["zpl", "tspl"].includes(profile.language)) {
          throw new BridgeError("This printer's installed driver is incompatible with the selected use.", 409);
        }
        const defaults = (await getSettings(ctx.businessId)).defaultPrinters;
        if (value !== printer.purpose && Object.values(defaults).includes(printer.id))
          throw new BridgeError("Choose a replacement default printer in Threadflo before changing the purpose.", 409);
        const unresolved = await getBridgeStore().count("print_jobs", {
          business_id: ctx.businessId, printer_id: printer.id,
          status: ["queued", "held", "claimed", "printing", "failed"], operator_outcome: null,
        });
        if (unresolved) throw new BridgeError("Resolve this printer's pending jobs before changing its purpose.", 409);
        patch = { purpose: value, language: profile.language, profile_id: profile.profileId, dpi: profile.dpi };
      } else throw new BridgeError("Choose a valid printer name or purpose.");
      const [updated] = await getBridgeStore().update("printers", {
        id: printer.id, business_id: device.business_id, device_id: device.id,
        archived_at: null, updated_at: printer.updated_at,
      }, patch);
      if (!updated) throw new BridgeError("Printer changed. Refresh and try again.", 409);
      return { ok: true };
    }
    if (input.operation === "test")
      return { jobId: (await testPrint(ctx, printer.id)).id };
    if (input.operation === "remove") {
      await removePrinter(ctx, printer.id, { preservePending: true, deviceId: device.id });
      return { ok: true };
    }
    throw new BridgeError("Unsupported printer operation.");
  }
  if (body.action === "disconnectErp") {
    const id = String(input.id || "");
    const connection = (
      await getBridgeStore().select("erp_connections", {
        id,
        business_id: device.business_id,
        device_id: device.id,
        disconnected_at: null,
      })
    )[0];
    if (!connection)
      throw new BridgeError("Connection is not assigned to this device.", 403);
    await disconnectErp(ctx, id);
    return { ok: true };
  }
  if (body.action === "addPrinter") {
    const purpose = input.purpose;
    if (purpose !== "labels" && purpose !== "documents")
      throw new BridgeError("Choose label or document printing.");
    const systemName = typeof input.systemName === "string" ? input.systemName.trim() : "";
    const installed = device.discovered_printers?.find((p) => p.systemName === systemName);
    if (!installed)
      throw new BridgeError("Refresh the installed printer list before adding this printer.", 409);
    const profile = detectPrinterProfile(systemName, installed.driver, purpose);
    if (purpose === "documents" ? profile.language !== "driver" : !["zpl", "tspl"].includes(profile.language))
      throw new BridgeError("This printer's installed driver is incompatible with the selected use.", 409);
    const printer = await addPrinter(ctx, { deviceId: device.id, systemName, purpose });
    return { id: printer.id };
  }
  if (body.action === "tallyConnect") {
    const company = String(input.company || "").trim(),
      companyGuid = String(input.companyGuid || "").trim();
    if (
      !company ||
      company.length > 200 ||
      !/^[a-z0-9-]{8,100}$/i.test(companyGuid)
    )
      throw new BridgeError("Choose an identified Tally company.");
    return {
      id: (
        await createErpConnection(ctx, {
          provider: "tally",
          mode: "bridge_local_http",
          deviceId: device.id,
          config: { host: "127.0.0.1", port: 9000, company, companyGuid },
        }, { waitForTallyTarget: true })
      ).id,
      status: "checking",
    };
  }
  throw new BridgeError("Unsupported desktop action.");
}

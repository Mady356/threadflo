import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  addPrinter,
  BridgeError,
  createErpConnection,
  listErpConnections,
  listJobs,
  listPrinters,
  removePrinter,
  testPrint,
  disconnectErp,
  syncJobAction,
  readTallyMasterSnapshot, readTallyReceipts, saveMappings,
  type AgentDevice,
} from "./service";
import type { BridgeContext, ErpConnectionRow } from "./types";
import { connectionScope } from "./connection-scope";
import { identityReviewState, reviewIdentity, canonicalIdentityChoices } from "./identity-review";
import { listReceiptEvidence, applyReviewedReceipt } from "./receipt-review";
import { getBridgeStore } from "./store";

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
    userName: profile.full_name || "Owner",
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
  if (body.action === "tallyReview") {
    const s = getBridgeStore();
    const [c] = await s.select<ErpConnectionRow>("erp_connections",{business_id:ctx.businessId,device_id:device.id,id:String(input.id),provider:"tally",disconnected_at:null});
    if (!c) throw new BridgeError("Connection is not assigned to this device.",403);
    const raw = String(input.payload || "{}");
    if (raw.length>6000) throw new BridgeError("Review request too large");
    const p = JSON.parse(raw) as Record<string,unknown>;
    if (!p || Array.isArray(p) || typeof p!=="object") throw new BridgeError("Invalid review");
    const db = createSupabaseAdminClient();
    const scope = connectionScope(c);
    switch (input.operation) {
      case "read": {
        const [identity,receipts,automation,outbox,jobs,mappings] = await Promise.all([
          identityReviewState(ctx,c.id),listReceiptEvidence(ctx,c.id),
          s.select("bridge_automation",{business_id:ctx.businessId,connection_id:c.id,connection_scope:scope}),
          s.select("bridge_sale_outbox",{business_id:ctx.businessId,connection_id:c.id},{limit:50,order:[{column:"created_at",ascending:false}]}),
          s.select("sync_jobs",{business_id:ctx.businessId,connection_id:c.id,status:["failed","paused"]},{limit:30,order:[{column:"created_at",ascending:false}]}),
          s.select("erp_mappings",{business_id:ctx.businessId,connection_id:c.id}),
        ]);
        const group=await db.from("business_groups").select("id").eq("auth_business_id",ctx.businessId).single();
        if(group.error) throw new BridgeError("Business group unavailable",503);
        const branches=await db.from("company_entities").select("id,name").eq("business_group_id",group.data.id);
        if(branches.error) throw new BridgeError("Branches unavailable",503);
        return {identity,receipts,automation:automation[0]||null,outbox,jobs,mappings,branches:branches.data};
      }
      case "masters": return readTallyMasterSnapshot(ctx,c.id);
      case "receipts": return readTallyReceipts(ctx,c.id);
      case "search": return canonicalIdentityChoices(ctx,String(p.kind),String(p.query||""));
      case "identity": return reviewIdentity(ctx,c.id,p);
      case "mappings": await saveMappings(ctx,c.id,p.mappings);return {ok:true};
      case "automation": {
        if (typeof p.enabled!=="boolean" || p.confirm!==true) throw new BridgeError("Explicit confirmation required");
        const {error} = await db.rpc("bridge_set_automation",{p_business:ctx.businessId,p_connection:c.id,p_actor:ctx.userId,p_scope:scope,p_enabled:p.enabled,p_entity:p.entityId});
        if (error) throw new BridgeError("Approve the complete identity baseline before enabling automation.",409);
        return {ok:true};
      }
      case "retryBlocked": {
        if (p.confirm!==true) throw new BridgeError("Confirmation required");
        await s.update("bridge_sale_outbox",{business_id:ctx.businessId,connection_id:c.id,connection_scope:scope,status:"blocked"},{status:"pending",error:null});
        return {ok:true};
      }
      case "syncJob": {
        if (p.confirm !== true || !["reconcile", "retry"].includes(String(p.action))) throw new BridgeError("Explicit reconciliation confirmation required");
        const [job] = await s.select("sync_jobs", { business_id: ctx.businessId, connection_id: c.id, id: String(p.jobId) });
        if (!job) throw new BridgeError("Sync job not found for this Tally company.", 404);
        return syncJobAction(ctx, String(p.jobId), String(p.action));
      }
      case "saleSearch": {
        const {data,error} = await db.from("sales_visits").select("id,customer_id,revision,total,paid,returned,document").eq("business_id",ctx.businessId).eq("status","confirmed").order("updated_at",{ascending:false}).limit(50);
        if(error) throw new BridgeError("Could not load sales.",503);
        return (data||[]).map(v=>({id:v.id,revision:v.revision,total:v.total,paid:v.paid,customer:v.document?.document?.h?.customer_name||"Walk-in",date:v.document?.document?.h?.date,branch:v.document?.document?.h?.company_entity_id,bill:`SAL-${v.id.slice(0,8).toUpperCase()}`}));
      }
      case "linkReceipt":
      case "applyReceipt": {
        const [e] = await s.select("bridge_receipt_evidence",{business_id:ctx.businessId,connection_id:c.id,id:String(p.evidenceId),connection_scope:scope});
        if(!e || p.confirm!==true) throw new BridgeError("Select this company's receipt and explicitly confirm the allocation.");
        if(input.operation==="applyReceipt") return applyReviewedReceipt(ctx,String(p.evidenceId),{...p,confirmIdentity:true});
        const {error} = await db.rpc("bridge_link_receipt",{p_business:ctx.businessId,p_evidence:p.evidenceId,p_visit:p.visitId,p_actor:ctx.userId,p_mode:p.mode});
        if(error) throw new BridgeError("Link not saved: verify approved customer, exact bill and payment ledger. Existing links cannot be replaced.",409);
        return {ok:true};
      }
      default: throw new BridgeError("Unsupported review action");
    }
  }
  if (body.action === "read") {
    const [data, jobs, erp] = await Promise.all([
      listPrinters(ctx),
      listJobs(ctx, "printing", 100),
      listErpConnections(ctx),
    ]);
    const printerIds = data.printers
      .filter((p) => p.deviceId === device.id)
      .map((p) => p.id);
    const ownJobs = printerIds.length
      ? await getBridgeStore().select<{ id: string }>(
          "print_jobs",
          { business_id: device.business_id, printer_id: printerIds },
          { order: [{ column: "created_at", ascending: false }], limit: 100 },
        )
      : [];
    const ids = new Set(ownJobs.map((job) => job.id));
    return {
      printers: data.printers.filter((p) => p.deviceId === device.id),
      jobs: jobs.filter((job) => ids.has(job.id)),
      connections: erp.connections.filter((c) => c.deviceId === device.id),
    };
  }
  if (body.action === "printerAction") {
    const id = String(input.id || "");
    const printer = (
      await getBridgeStore().select("printers", {
        id,
        business_id: device.business_id,
        device_id: device.id,
        archived_at: null,
      })
    )[0];
    if (!printer)
      throw new BridgeError("Printer is not assigned to this device.", 403);
    if (input.operation === "test")
      return { jobId: (await testPrint(ctx, id)).id };
    if (input.operation === "remove") {
      await removePrinter(ctx, id);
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
    if (!["labels", "documents"].includes(String(input.purpose)))
      throw new BridgeError("Choose label or document printing.");
    return {
      id: (
        await addPrinter(ctx, {
          deviceId: device.id,
          systemName: input.systemName,
          purpose: input.purpose,
        })
      ).id,
    };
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
        })
      ).id,
      status: "checking",
    };
  }
  throw new BridgeError("Unsupported desktop action.");
}

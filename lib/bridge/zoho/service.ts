import {
  createSupabaseAdminClient,
  hasSupabaseAdminClient,
} from "@/lib/supabase/admin";
import { AccountingService } from "@/lib/integrations/accounting/service";
import { getAccountingConnection } from "@/lib/integrations/accounting/repository";
import { zohoApi } from "@/lib/integrations/accounting/providers/zoho-books/session";
import type { AccountingConnection } from "@/lib/integrations/accounting/types";
import { assertAccountingAllowed } from "@/lib/server/environment";
import { BridgeError } from "../service";
import type { BridgeContext } from "../types";
import { CloudReview, type CloudJob } from "./types";
import { cloudPlans } from "./source";
import { verifyRemote, zohoRecord } from "./transport";
import { resource, validateMapping } from "./catalog";
import { captureZohoReceipt } from "./receipts";
import { previewPosting } from "./preview";
import {
  ZOHO_LOCKED_MESSAGE,
  writeScopes,
  zohoWritesUnlocked,
} from "@/lib/integrations/accounting/providers/zoho-books/write-lock";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function cloudOwner(ctx: BridgeContext) {
  if (!ctx.canManage || !["owner", "admin"].includes(ctx.role || ""))
    throw new BridgeError(
      "Only an owner or admin can manage accounting connections",
      403,
    );
}
const unwrap = (r: { data: any; error: any }) => {
  if (r.error)
    throw new CloudReview(
      "Zoho Bridge storage is unavailable; apply migration 081",
    );
  return r.data;
};
async function cloudConnection(ctx: BridgeContext) {
  cloudOwner(ctx);
  const c = await getAccountingConnection(ctx.businessId);
  if (!c || c.status !== "connected" || !c.provider_organization_id)
    throw new CloudReview(
      "Connect Zoho Books and choose an organization first",
    );
  return c;
}
async function groupId(ctx: BridgeContext) {
  const db = createSupabaseAdminClient();
  const r = await db
    .from("business_groups")
    .select("id,is_demo")
    .eq("auth_business_id", ctx.businessId)
    .single();
  const g = unwrap(r);
  if (!g) throw new CloudReview("Business scope unavailable");
  assertAccountingAllowed({ isDemoBusiness: g.is_demo });
  return String(g.id);
}
export async function cloudState(ctx: BridgeContext) {
  cloudOwner(ctx);
  if (!hasSupabaseAdminClient())
    return {
      configured: AccountingService.isZohoConfigured(),
      writesLocked: !zohoWritesUnlocked(),
      connection: null,
      settings: null,
      branches: [],
      jobs: [],
      links: [],
      mappings: [],
      receipts: [],
      setupRequired: true,
    };
  const db = createSupabaseAdminClient(),
    c = await getAccountingConnection(ctx.businessId),
    group = await groupId(ctx);
  const branches = unwrap(
    await db
      .from("company_entities")
      .select("id,name")
      .eq("business_group_id", group)
      .eq("is_active", true)
      .order("name"),
  );
  if (!c)
    return {
      configured: AccountingService.isZohoConfigured(),
      writesLocked: !zohoWritesUnlocked(),
      connection: null,
      settings: null,
      branches,
      jobs: [],
      links: [],
      mappings: [],
      receipts: [],
      setupRequired: false,
    };
  const result = await Promise.all([
    db
      .from("bridge_cloud_settings")
      .select("company_entity_id,organization_id,enabled,reviewed_at")
      .eq("connection_id", c.id)
      .eq("business_id", ctx.businessId)
      .maybeSingle(),
    db
      .from("bridge_cloud_outbox")
      .select("id,kind,record_id,status,error,remote_id,created_at")
      .eq("connection_id", c.id)
      .eq("business_id", ctx.businessId)
      .order("created_at", { ascending: false })
      .limit(50),
    db
      .from("accounting_entity_links")
      .select("id,local_entity_type,local_entity_id,remote_entity_id")
      .eq("connection_id", c.id)
      .eq("business_id", ctx.businessId)
      .limit(200),
    db
      .from("accounting_field_mappings")
      .select("mapping_kind,local_key,remote_id,remote_label")
      .eq("connection_id", c.id)
      .eq("business_id", ctx.businessId)
      .order("local_key")
      .limit(200),
    db
      .from("bridge_cloud_receipt_evidence")
      .select(
        "id,payment_id,invoice_id,amount,payment_date,status,error,visit_id",
      )
      .eq("connection_id", c.id)
      .eq("business_id", ctx.businessId)
      .order("created_at", { ascending: false })
      .limit(50),
  ]);
  const setupRequired = result.some(
    (r) => r.error?.code === "42P01" || r.error?.code === "PGRST205",
  );
  if (!setupRequired) result.forEach(unwrap);
  return {
    configured: AccountingService.isZohoConfigured(),
    writesLocked: !zohoWritesUnlocked(),
    connection: AccountingService.sanitizeConnection(c),
    settings: result[0].data || null,
    branches,
    jobs: result[1].data || [],
    links: result[2].data || [],
    mappings: result[3].data || [],
    receipts: result[4].data || [],
    setupRequired,
  };
}
export async function cloudRead(ctx: BridgeContext, input: URLSearchParams) {
  const c = await cloudConnection(ctx),
    r = resource(input.get("resource") || ""),
    page = Number(input.get("page") || 1),
    q = (input.get("q") || "").trim().slice(0, 120);
  if (!Number.isSafeInteger(page) || page < 1 || page > 1000)
    throw new CloudReview("Invalid page");
  const body = await zohoApi(c).get(r.path, {
    ...r.query,
    page,
    per_page: 50,
    ...(q ? { search_text: q } : {}),
  });
  const data = body[r.key];
  if (!Array.isArray(data))
    throw new CloudReview("Zoho read response is incomplete");
  return {
    rows: data,
    nextPage: body.page_context?.has_more_page === true ? page + 1 : null,
  };
}
export async function cloudLocal(ctx: BridgeContext, input: URLSearchParams, discovery = false) {
  cloudOwner(ctx);
  const type = input.get("kind"),
    table =
      type === "customer"
        ? "customers"
        : type === "supplier"
          ? "external_parties"
          : type === "item"
            ? "products"
            : type === "sales_invoice"
              ? "sale_entries"
              : type === "purchase_entry"
                ? "purchase_entries"
                : null;
  if (!table) throw new CloudReview("Choose a master, invoice or bill");
  const group = await groupId(ctx),
    page = Math.max(0, Number(input.get("page") || 0));
  if (!Number.isSafeInteger(page) || page > 1000)
    throw new CloudReview("Invalid page");
  let query = createSupabaseAdminClient()
    .from(table)
    .select(
      type === "item"
        ? "id,title,internal_code"
        : ["sales_invoice", "purchase_entry"].includes(type || "")
          ? "id,invoice_number,total"
          : discovery ? (type === "supplier" ? "id,name,gstin,metadata" : "id,name,metadata") : "id,name,phone",
    )
    .eq("business_group_id", group)
    .order("id");
  if (type === "supplier") query = query.eq("party_type", "supplier");
  if (["sales_invoice", "purchase_entry"].includes(type || ""))
    query = query.eq("status", "confirmed");
  const q = (input.get("q") || "")
    .trim()
    .slice(0, 120)
    .replace(/[%_\\]/g, "\\$&");
  if (q)
    query = query.ilike(
      type === "item"
        ? "title"
        : ["sales_invoice", "purchase_entry"].includes(type || "")
          ? "invoice_number"
          : "name",
      `%${q}%`,
    );
  const data = unwrap(await query.range(page * 50, page * 50 + 50));
  return {
    rows: data.slice(0, 50),
    nextPage: data.length > 50 ? page + 1 : null,
  };
}
export async function cloudAction(
  ctx: BridgeContext,
  body: Record<string, unknown>,
  device?: { connectionId: string; organizationId: string; commit: (name: string, args: Record<string, unknown>) => Promise<{data: any; error: any}> },
) {
  cloudOwner(ctx);
  assertAccountingAllowed({ reason: "Zoho Bridge setup" });
  const action = String(body.action || ""),
    db = createSupabaseAdminClient();
  if (device && !["configure", "mapping", "link", "retry"].includes(action))
    throw new CloudReview("Unsupported device review");
  const commit = device?.commit ?? ((name: string, args: Record<string, unknown>) => db.rpc(name, args));
  if (action === "disconnect") {
    const existing = await getAccountingConnection(ctx.businessId);
    if (existing) {
      const r = await db
        .from("bridge_cloud_settings")
        .update({ enabled: false, reviewed_at: null })
        .eq("business_id", ctx.businessId)
        .eq("connection_id", existing.id);
      if (r.error && !["42P01", "PGRST205"].includes(r.error.code)) unwrap(r);
      await AccountingService.disconnect(ctx.businessId);
    }
    return { disconnected: true };
  }
  await groupId(ctx);
  const c = await cloudConnection(ctx),
    api = zohoApi(c);
  if (device && (c.id !== device.connectionId || c.provider_organization_id !== device.organizationId))
    throw new CloudReview("The accounting connection changed. Reopen the review.");
  if (action === "test")
    return AccountingService.testConnection(ctx.businessId);
  if (action === "check") {
    const setting = unwrap(
      await db
        .from("bridge_cloud_settings")
        .select("company_entity_id,organization_id")
        .eq("business_id", ctx.businessId)
        .eq("connection_id", c.id)
        .maybeSingle(),
    );
    if (!setting || setting.organization_id !== c.provider_organization_id)
      throw new CloudReview("Save the Threadflo branch for these books first");
    return previewPosting(db, c, ctx.businessId, await groupId(ctx), setting.company_entity_id, api);
  }
  if (action === "configure") {
    if (
      !UUID.test(String(body.entity || "")) ||
      typeof body.enabled !== "boolean" ||
      typeof body.reviewed !== "boolean"
    )
      throw new CloudReview(
        "Choose a branch and explicitly review its mappings",
      );
    if (body.enabled) {
      if (!zohoWritesUnlocked()) throw new CloudReview(ZOHO_LOCKED_MESSAGE);
      if (c.granted_scopes?.length && !writeScopes(c.granted_scopes).length)
        throw new CloudReview(
          "This Zoho sign-in can only read. Reconnect Zoho Books to allow posting.",
        );
      const orgs = await AccountingService.listZohoOrganizations(
          ctx.businessId,
        ),
        org = orgs.find((o) => o.id === c.provider_organization_id);
      if (!org || org.currency_code !== "INR")
        throw new CloudReview(
          "This GST connector supports INR books. Foreign-currency accounting needs a separate reviewed mapping.",
        );
      const mappings = unwrap(
        await db
          .from("accounting_field_mappings")
          .select("*")
          .eq("connection_id", c.id)
          .eq("business_id", ctx.businessId),
      );
      if (
        !["sales", "purchases", "payment:Cash"].every((key) =>
          mappings.some(
            (m: any) => m.mapping_kind === "account" && m.local_key === key,
          ),
        )
      )
        throw new CloudReview(
          "Review sales, purchase and cash accounts before enabling automatic posting",
        );
      for (const m of mappings.filter(
        (m: any) =>
          m.mapping_kind === "account" ||
          (m.mapping_kind === "tax" &&
            /^gst_[0-9.]+_(intra|inter)$/.test(m.local_key)),
      ))
        await validateMapping(api, m.mapping_kind, m.local_key, m.remote_id, Boolean(device));
    }
    return unwrap(
      await commit("bridge_cloud_configure", {
        p_business: ctx.businessId,
        p_actor: ctx.userId,
        p_connection: c.id,
        p_entity: body.entity,
        p_enabled: body.enabled,
        p_reviewed: body.reviewed,
      }),
    );
  }
  if (action === "mapping") {
    const kind = String(body.kind || ""),
      key = String(body.key || ""),
      id = String(body.remoteId || "");
    const validated = await validateMapping(api, kind, key, id, Boolean(device));
    unwrap(
      await commit("bridge_cloud_save_mapping", {
        p_business: ctx.businessId,
        p_actor: ctx.userId,
        p_connection: c.id,
        p_kind: kind,
        p_key: key,
        p_remote: id,
        p_label: validated.label,
      }),
    );
    return { saved: true };
  }
  if (action === "link") {
    const kind = String(body.kind || ""),
      local = String(body.localId || ""),
      remote = String(body.remoteId || "");
    if (
      ![
        "customer",
        "supplier",
        "item",
        "sales_invoice",
        "purchase_entry",
      ].includes(kind) ||
      !UUID.test(local) ||
      !/^\d+$/.test(remote)
    )
      throw new CloudReview("Choose exact local and Zoho identities");
    if (["sales_invoice", "purchase_entry"].includes(kind)) {
      const setting = unwrap(
        await db
          .from("bridge_cloud_settings")
          .select("company_entity_id")
          .eq("business_id", ctx.businessId)
          .eq("connection_id", c.id)
          .single(),
      );
      const group = await groupId(ctx);
      let record: Record<string, any>,
        snapshot: Record<string, any>,
        recordId: string;
      if (kind === "sales_invoice") {
        record = unwrap(
          await db
            .from("sales_visits")
            .select("*")
            .eq("sale_id", local)
            .eq("business_id", ctx.businessId)
            .eq("company_entity_id", setting.company_entity_id)
            .single(),
        );
        recordId = record.id;
        snapshot = record;
      } else {
        record = unwrap(
          await db
            .from("purchase_entries")
            .select("*")
            .eq("id", local)
            .eq("business_group_id", group)
            .eq("company_entity_id", setting.company_entity_id)
            .single(),
        );
        recordId = record.id;
        snapshot = record.raw_ocr_payload?.voucher_document;
      }
      const plans = await cloudPlans(
        {
          id: "review",
          business_id: ctx.businessId,
          connection_id: c.id,
          company_entity_id: setting.company_entity_id,
          organization_id: c.provider_organization_id!,
          kind: kind === "sales_invoice" ? "sale" : "purchase",
          record_id: recordId,
          snapshot,
          claim_token: "",
          status: "review",
        } as CloudJob,
        db,
        api,
      );
      const plan = plans[0];
      const target = zohoRecord(
        await api.get(`${plan.path}/${remote}`),
        plan,
        remote,
      );
      if (["draft", "void", "cancelled"].includes(target.status))
        throw new CloudReview("Choose an existing posted Zoho invoice or bill");
      const reference = String(target.reference_number || "");
      verifyRemote(
        { ...plan, expected: { ...plan.expected, reference } },
        target,
      );
      unwrap(
        await commit("bridge_cloud_save_link", {
          p_business: ctx.businessId,
          p_actor: ctx.userId,
          p_connection: c.id,
          p_kind: kind,
          p_local: local,
          p_remote: remote,
          p_reference: reference,
        }),
      );
      return { saved: true };
    }
    const group = await groupId(ctx),
      localRow = unwrap(
        await db
          .from(
            kind === "item"
              ? "products"
              : kind === "customer"
                ? "customers"
                : "external_parties",
          )
          .select("*")
          .eq("id", local)
          .eq("business_group_id", group)
          .single(),
      );
    if (kind === "supplier" && localRow.party_type !== "supplier")
      throw new CloudReview("Choose a supplier identity");
    const data = await api.get(
        `/${kind === "item" ? "items" : "contacts"}/${remote}`,
      ),
      record = data[kind === "item" ? "item" : "contact"];
    if (
      !record ||
      (device && String(kind==="item" ? record.item_id : record.contact_id) !== remote) ||
      record.status === "inactive" ||
      (kind !== "item" &&
        record.contact_type !== (kind === "supplier" ? "vendor" : "customer"))
    )
      throw new CloudReview(
        "The Zoho identity is inactive or has the wrong type",
      );
    const gst = localRow.gstin || localRow.metadata?.gstin;
    if (
      gst &&
      String(gst).toUpperCase() !== String(record.gst_no || "").toUpperCase()
    )
      throw new CloudReview("GST registrations differ");
    const existing = unwrap(
      await db
        .from("accounting_entity_links")
        .select("*")
        .eq("business_id", ctx.businessId)
        .eq("connection_id", c.id)
        .eq("local_entity_type", kind)
        .eq("local_entity_id", local)
        .maybeSingle(),
    );
    if (existing && existing.remote_entity_id !== remote)
      throw new CloudReview(
        "Existing accounting identities cannot be overwritten; reconcile the original mapping",
      );
    const duplicates = unwrap(
      await db
        .from("accounting_entity_links")
        .select("local_entity_id")
        .eq("business_id", ctx.businessId)
        .eq("connection_id", c.id)
        .eq("local_entity_type", kind)
        .eq("remote_entity_id", remote)
        .neq("local_entity_id", local)
        .limit(1),
    );
    if (duplicates.length)
      throw new CloudReview(
        "This Zoho identity is already linked to another local record",
      );
    unwrap(
      await commit("bridge_cloud_save_link", {
        p_business: ctx.businessId,
        p_actor: ctx.userId,
        p_connection: c.id,
        p_kind: kind,
        p_local: local,
        p_remote: remote,
      }),
    );
    return { saved: true };
  }
  if (action === "retry") {
    if (!UUID.test(String(body.jobId)))
      throw new CloudReview("Choose the original queued record");
    unwrap(
      await commit("bridge_cloud_retry", {
        p_business: ctx.businessId,
        p_actor: ctx.userId,
        p_job: body.jobId,
      }),
    );
    return { queued: true };
  }
  if (action === "capture_receipt")
    return {
      receipt: await captureZohoReceipt(
        db,
        c,
        api,
        String(body.paymentId || ""),
      ),
    };
  if (action === "apply_receipt") {
    if (!UUID.test(String(body.evidenceId)))
      throw new CloudReview("Choose saved payment evidence");
    const evidence = unwrap(
      await db
        .from("bridge_cloud_receipt_evidence")
        .select("*")
        .eq("business_id", ctx.businessId)
        .eq("connection_id", c.id)
        .eq("id", body.evidenceId)
        .single(),
    );
    if (evidence.organization_id !== c.provider_organization_id)
      throw new CloudReview("The receipt belongs to another organization");
    // Re-read the source before applying; this detects remote edits without reposting money.
    await captureZohoReceipt(db, c, api, evidence.payment_id);
    const link = unwrap(
      await db
        .from("accounting_entity_links")
        .select("local_entity_id")
        .eq("connection_id", c.id)
        .eq("business_id", ctx.businessId)
        .eq("local_entity_type", "sales_invoice")
        .eq("remote_entity_id", evidence.invoice_id)
        .single(),
    );
    const visit = unwrap(
      await db
        .from("sales_visits")
        .select("id,revision")
        .eq("business_id", ctx.businessId)
        .eq("sale_id", link.local_entity_id)
        .single(),
    );
    return unwrap(
      await db.rpc("bridge_cloud_apply_receipt", {
        p_business: ctx.businessId,
        p_actor: ctx.userId,
        p_evidence: evidence.id,
        p_mode: String(body.mode || ""),
        p_revision: visit.revision,
      }),
    );
  }
  throw new CloudReview("Unsupported Zoho Bridge action");
}

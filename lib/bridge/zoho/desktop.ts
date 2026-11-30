import { AccountingService } from "@/lib/integrations/accounting/service";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getAccountingConnection } from "@/lib/integrations/accounting/repository";
import { zohoApi } from "@/lib/integrations/accounting/providers/zoho-books/session";
import { assertAccountingAllowed } from "@/lib/server/environment";
import { BridgeError } from "../service";
import type { BridgeContext } from "../types";
import { resource } from "./catalog";
import { cloudAction, cloudLocal, cloudOwner } from "./service";
import { CloudReview } from "./types";
import {
  discoveryResources,
  type DiscoveryRecord,
  type DiscoveryResource,
  type ZohoReviewSession,
} from "./discovery";
const fail = () =>
  new BridgeError(
    "The accounting review changed. Reopen Zoho Books and review the current records.",
    409,
  );
const str = (value: unknown) =>
  typeof value === "string" || typeof value === "number" ? String(value) : "";
function project(
  resourceName: DiscoveryResource,
  row: Record<string, any>,
): DiscoveryRecord {
  if (resourceName === "accounts")
    return {
      id: str(row.account_id),
      name: str(row.account_name),
      type: str(row.account_type),
      detail: str(row.account_type).replaceAll("_", " "),
    };
  if (resourceName === "taxes")
    return {
      id: str(row.tax_id),
      name: str(row.tax_name),
      type: str(row.tax_specific_type),
      rate: row.tax_percentage == null ? undefined : Number(row.tax_percentage),
    };
  if (resourceName === "taxgroups")
    return {
      id: str(row.tax_group_id),
      name: str(row.tax_group_name),
      members: Array.isArray(row.taxes)
        ? row.taxes.map((m: any) => str(m?.tax_id ?? m))
        : [],
    };
  if (resourceName === "items")
    return {
      id: str(row.item_id),
      name: str(row.name),
      code: str(row.sku),
      detail: str(row.sku),
    };
  const gst = str(row.gst_no);
  return {
    id: str(row.contact_id),
    name: str(row.contact_name),
    gst,
    detail: [
      str(row.billing_address?.city),
      gst ? "GSTIN ending " + gst.slice(-3) : "",
    ]
      .filter(Boolean)
      .join(" · "),
  };
}
export async function desktopZohoReview(
  ctx: BridgeContext,
  device: string,
  input: Record<string, unknown>,
) {
  cloudOwner(ctx);
  const operation = String(input.operation),
    raw = String(input.payload || "{}");
  if (raw.length > 6000) throw new BridgeError("Review request too large.");
  let p: Record<string, unknown>;
  try {
    p = JSON.parse(raw);
    if (!p || typeof p !== "object" || Array.isArray(p)) throw Error();
  } catch {
    throw new BridgeError("Invalid review request.");
  }
  const db = createSupabaseAdminClient();
  const invoke = async (action: string, args: Record<string, unknown> = {}) => {
    const { data, error } = await db.rpc("bridge_zoho_device_review", {
      p_business: ctx.businessId,
      p_actor: ctx.userId,
      p_device: device,
      p_grant: typeof p.grant === "string" ? p.grant : null,
      p_action: action,
      p_input: args,
    });
    if (error) throw fail();
    return data as ZohoReviewSession | null;
  };
  const session = await invoke("session");
  if (operation === "session") return session;
  assertAccountingAllowed({ reason: "Zoho device review" });
  if (!session || p.grant !== session.grant || p.revision !== session.revision)
    throw fail();
  if (operation === "select") {
    if (
      p.confirm !== true ||
      !session.organizations.some((o) => o.id === p.organization)
    )
      throw fail();
    // The owner-authorized list is a ceiling. Verify live membership once more
    // before binding an unselected accounting connection to its first books.
    const org = (
      await AccountingService.listZohoOrganizations(ctx.businessId)
    ).find((o) => o.id === p.organization);
    if (!org)
      throw new BridgeError(
        "Zoho access to this organization changed. Review device access in Threadflo.",
        409,
      );
    return invoke("select", {
      revision: session.revision,
      organization: org.id,
      name: org.name,
      currency: org.currency_code,
    });
  }
  if (!session.confirmed) throw fail();
  const check = async <T>(value: T) => {
    if ((await invoke("session"))?.revision !== session.revision) throw fail();
    return value;
  };
  const page = Number(p.page ?? 0);
  if (!Number.isSafeInteger(page) || page < 0 || page >= 1000)
    throw new BridgeError(
      "Page limit reached. Narrow the review in Threadflo.",
      409,
    );
  if (operation === "activity") {
    const q = await db
      .from("bridge_cloud_outbox")
      .select(
        "id,kind,record_id,status,error,created_at,claimed_at,bill:snapshot->h->>bill_no,invoice:snapshot->>invoice_number",
      )
      .eq("business_id", ctx.businessId)
      .eq("connection_id", session.connectionId)
      .eq("organization_id", session.organizationId)
      .eq("company_entity_id", session.entity)
      .order("created_at", { ascending: false })
      .order("id")
      .range(page * 50, page * 50 + 50);
    if (q.error) throw new BridgeError("Could not read sync activity.", 503);
    return check({
      rows: q.data.slice(0, 50).map((j) => ({
        id: j.id,
        kind: j.kind,
        reference: j.bill || j.invoice || j.record_id,
        created: j.created_at,
        status: j.status,
        error: j.error,
        needsMappingReview:
          j.status === "blocked" &&
          /mapp(ing|ed)/i.test(j.error || "") &&
          !(
            Date.parse(session.reviewedAt || "") >
            Date.parse(j.claimed_at || j.created_at)
          ),
      })),
      next: q.data.length > 50 ? page + 1 : null,
    });
  }
  if (operation === "page") {
    const name = p.resource as DiscoveryResource;
    if (!discoveryResources.includes(name))
      throw new BridgeError("Unsupported discovery resource.");
    if (name === "links" || name === "mappings") {
      const q =
        name === "links"
          ? db
              .from("accounting_entity_links")
              .select("local_entity_id,local_entity_type,remote_entity_id")
              .in("local_entity_type", ["item", "customer", "supplier"])
          : db
              .from("accounting_field_mappings")
              .select("mapping_kind,local_key,remote_id,remote_label");
      const { data, error } = await q
        .eq("business_id", ctx.businessId)
        .eq("connection_id", session.connectionId)
        .order(name === "links" ? "local_entity_type" : "mapping_kind")
        .order(name === "links" ? "local_entity_id" : "local_key")
        .range(page * 50, page * 50 + 50);
      if (error) throw new BridgeError("Could not read saved mappings.", 503);
      const rows = (data || []) as Array<Record<string, any>>;
      return check({
        rows: rows.slice(0, 50).map((row) =>
          name === "links"
            ? {
                id: row.local_entity_id,
                type: row.local_entity_type,
                remoteId: row.remote_entity_id,
                name: "",
              }
            : {
                id: row.local_key,
                type: row.mapping_kind,
                remoteId: row.remote_id,
                name: row.remote_label,
              },
        ),
        next: rows.length > 50 ? page + 1 : null,
      });
    }
    if (name.startsWith("local_")) {
      const kind = name.slice(6);
      const { rows, nextPage } = await cloudLocal(
        ctx,
        new URLSearchParams({ kind, page: String(page) }),
        true,
      );
      return check({
        rows: rows.map((row: any) => ({
          id: row.id,
          name: row.title || row.name,
          code: row.internal_code,
          gst: row.gstin || row.metadata?.gstin,
        })),
        next: nextPage,
      });
    }
    const c = await getAccountingConnection(ctx.businessId);
    if (
      !c ||
      c.id !== session.connectionId ||
      c.provider_organization_id !== session.organizationId
    )
      throw fail();
    const r = resource(name),
      api = zohoApi(c),
      body = await api.get(r.path, {
        ...r.query,
        page: page + 1,
        per_page: 50,
      });
    let rows = body[r.key];
    if (
      !Array.isArray(rows) ||
      (typeof body.page_context?.has_more_page !== "boolean" &&
        rows.length >= 50)
    )
      throw new BridgeError(
        "Zoho returned an incomplete page. Review again.",
        409,
      );
    rows = rows.filter(
      (row: any) =>
        row.is_active !== false &&
        row.status !== "inactive" &&
        (!["customers", "suppliers"].includes(name) ||
          !row.contact_type ||
          row.contact_type === (name === "suppliers" ? "vendor" : "customer")),
    );
    if (name === "taxgroups") {
      const detailed = [];
      for (const row of rows) {
        if (!/^\d+$/.test(str(row.tax_group_id))) throw fail();
        detailed.push(
          Array.isArray(row.taxes)
            ? row
            : (await api.get("/settings/taxgroups/" + row.tax_group_id))
                .tax_group,
        );
      }
      rows = detailed;
    }
    const projected = rows.map((row: any) => project(name, row));
    if (
      projected.some(
        (row: DiscoveryRecord) => !/^\d+$/.test(row.id) || !row.name,
      )
    )
      throw new BridgeError("Zoho returned incomplete record identities.", 409);
    return check({
      rows: projected,
      next: body.page_context?.has_more_page === true ? page + 1 : null,
    });
  }
  if (
    p.confirm !== true ||
    !["mapping", "link", "configure", "retry"].includes(operation)
  )
    throw new BridgeError("Explicit confirmation is required.");
  if (operation === "configure" && p.enabled === true && !session.reviewed)
    throw new BridgeError(
      "Approve the accounting setup before enabling sync.",
      409,
    );
  if (
    operation === "link" &&
    !["customer", "supplier", "item"].includes(String(p.kind))
  )
    throw new BridgeError("Choose a master record.");
  let updated: ZohoReviewSession | null = null;
  try {
    await cloudAction(
      ctx,
      { ...p, action: operation, entity: session.entity, reviewed: true },
      {
        connectionId: session.connectionId,
        organizationId: session.organizationId,
        commit: async (name, args) => {
          updated = await invoke(name, { ...args, revision: session.revision });
          return { data: updated, error: null };
        },
      },
    );
  } catch (e) {
    if (e instanceof CloudReview) throw new BridgeError(e.message, 409);
    throw e;
  }
  return updated;
}

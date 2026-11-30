import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { bridgeRoute } from "@/lib/bridge/routes";
import { BridgeError } from "@/lib/bridge/service";
import { cloudOwner } from "@/lib/bridge/zoho/service";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getAccountingConnection } from "@/lib/integrations/accounting/repository";
import { AccountingService } from "@/lib/integrations/accounting/service";
import { assertAccountingAllowed } from "@/lib/server/environment";
import type { BridgeContext } from "@/lib/bridge/types";

async function access(ctx: BridgeContext) {
  cloudOwner(ctx);
  const db = createSupabaseAdminClient();
  const { data: group, error } = await db
    .from("business_groups")
    .select("id,is_demo")
    .eq("auth_business_id", ctx.businessId)
    .single();
  if (error || !group)
    throw new BridgeError("Business scope unavailable.", 403);
  assertAccountingAllowed({ isDemoBusiness: group.is_demo });
  const connection = await getAccountingConnection(ctx.businessId);
  if (
    !connection ||
    !connection.connected_at ||
    connection.status !== "connected"
  )
    throw new BridgeError("Connect Zoho in Threadflo first.", 409);
  const [devices, grants, branches, setting] = await Promise.all([
    db
      .from("bridge_devices")
      .select("id,name,location_id,inventory_locations(company_entity_id)")
      .eq("business_id", ctx.businessId)
      .eq("paired_by", ctx.userId)
      .is("revoked_at", null)
      .order("name"),
    db
      .from("bridge_zoho_device_grants")
      .select(
        "id,device_id,company_entity_id,connected_at,organization_id,connection_id",
      )
      .eq("business_id", ctx.businessId)
      .eq("granted_by", ctx.userId),
    db
      .from("company_entities")
      .select("id,name")
      .eq("business_group_id", group.id)
      .eq("is_active", true)
      .order("name"),
    db
      .from("bridge_cloud_settings")
      .select("company_entity_id")
      .eq("business_id", ctx.businessId)
      .eq("connection_id", connection.id)
      .maybeSingle(),
  ]);
  if ([devices, grants, branches, setting].some((result) => result.error))
    throw new BridgeError("Could not read device access.", 503);
  return {
    db,
    connection,
    choices: (devices.data || []).map((d) => {
      const loc = Array.isArray(d.inventory_locations)
        ? d.inventory_locations[0]
        : d.inventory_locations;
      const eligible = (branches.data || []).filter(
        (b) =>
          (!d.location_id || loc?.company_entity_id === b.id) &&
          (!setting.data || setting.data.company_entity_id === b.id),
      );
      const grant = grants.data?.find((g) => g.device_id === d.id);
      return {
        id: d.id,
        name: d.name,
        branches: eligible,
        grant: grant?.id || null,
        branch:
          grant?.connection_id === connection.id &&
          grant.connected_at === connection.connected_at &&
          grant.organization_id === connection.provider_organization_id
            ? grant.company_entity_id
            : null,
      };
    }),
  };
}
export const GET = bridgeRoute(async (ctx) => {
  const { choices, connection: c } = await access(ctx);
  return NextResponse.json(
    {
      choices,
      connection: c.id,
      organization: c.provider_organization_id,
      organizationName: c.provider_organization_name,
      organizations: (
        await AccountingService.listZohoOrganizations(ctx.businessId).catch(
          () => [],
        )
      ).filter(
        (o) =>
          !c.provider_organization_id || o.id === c.provider_organization_id,
      ),
      connectedAt: c.connected_at,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
});
export const POST = bridgeRoute(async (ctx, body) => {
  const { choices, connection: c, db } = await access(ctx);
  const device = choices.find((d) => d.id === body.device);
  if (
    !device ||
    body.confirm !== true ||
    body.connection !== c.id ||
    body.organization !== c.provider_organization_id ||
    body.connectedAt !== c.connected_at ||
    body.grant !== device.grant
  )
    throw new BridgeError("Device or connection changed. Refresh access.", 409);
  if (body.action === "revoke" && device.grant) {
    const { data, error } = await db
      .from("bridge_zoho_device_grants")
      .delete()
      .eq("id", device.grant)
      .eq("granted_by", ctx.userId)
      .select("id")
      .single();
    if (error || !data)
      throw new BridgeError("Device access changed. Refresh access.", 409);
  } else if (
    body.action === "allow" &&
    device.branches.some((b) => b.id === body.entity)
  ) {
    if (
      !Array.isArray(body.organizations) ||
      !body.organizations.length ||
      body.organizations.some((id) => typeof id !== "string")
    )
      throw new BridgeError(
        "Choose the organizations this computer may select.",
      );
    const permitted = new Set(body.organizations);
    const organizations = (
      await AccountingService.listZohoOrganizations(ctx.businessId)
    ).filter(
      (o) =>
        permitted.has(o.id) &&
        (!c.provider_organization_id || o.id === c.provider_organization_id),
    );
    if (organizations.length !== permitted.size)
      throw new BridgeError(
        "Organization access changed. Refresh access.",
        409,
      );
    const bound = organizations.find(
      (o) => o.id === c.provider_organization_id,
    );
    const row = {
      id: randomUUID(),
      device_id: device.id,
      connection_id: c.id,
      business_id: ctx.businessId,
      granted_by: ctx.userId,
      connected_at: c.connected_at,
      organization_id: c.provider_organization_id,
      currency: bound?.currency_code || null,
      organizations: organizations.map((o) => ({
        id: o.id,
        name: o.name,
        currency: o.currency_code,
      })),
      company_entity_id: body.entity,
      confirmed_at: null,
    };
    const query = device.grant
      ? db.from("bridge_zoho_device_grants").update(row).eq("id", device.grant)
      : db.from("bridge_zoho_device_grants").insert(row);
    const { error } = await query.select("id").single();
    if (error)
      throw new BridgeError("Device access changed. Refresh access.", 409);
  } else throw new BridgeError("Choose an available paired device and store.");
  return { ok: true };
});

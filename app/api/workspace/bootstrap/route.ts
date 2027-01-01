import { NextResponse } from "next/server";
import { releasedBranches } from "@/lib/app-checks/release";
import { picksOn } from "@/lib/picks/release";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { agentOn } from "@/lib/online-agent/release";
import { whatsappOn } from "@/lib/whatsapp/release";
import { instrumentRoute } from "@/lib/server/performance";
import { requireOperationalActor } from "@/lib/server/operational/authz";
import { salesActor } from "@/lib/server/sales-workspace";
import { salesDatabase, salesLocalDB } from "@/lib/server/sales-database";
import { productionActor, productionLocalDB, productionRows } from "@/lib/server/production-workspace";
import { workspaceFlags } from "@/lib/intelligence/ask-switch";
import { agentsForBootstrap } from "@/lib/server/connection-agents/state";

async function handleGET(request: Request) {
  try {
    // Same token-gated, non-production loopback fixture used by Intelligence APIs.
    if (process.env.THREADFLO_INTELLIGENCE_TEST_DATABASE_URL) {
      const {intelligenceLocalDB,intelligenceDB}=await import("@/lib/server/intelligence-database");
      const {intelligenceActor,allowedEntities}=await import("@/lib/server/intelligence-workspace");
      intelligenceLocalDB(); // Fail closed if not the explicit loopback/non-production fixture.
      const actor = await intelligenceActor();
      const ids = await allowedEntities(actor);
      const db = intelligenceDB();
      const [entities, locations, group] = await Promise.all([
        db.from("company_entities").select("id,name,entity_type,gstin").in("id", ids),
        db.from("inventory_locations").select("id,name,company_entity_id,location_type").in("company_entity_id", ids),
        db.from("business_groups").select("id,name,is_demo").eq("id", actor.businessGroupId).maybeSingle(),
      ]);
      if (!ids.length || entities.error || locations.error || group.error) throw new AuthError("Workspace configuration unavailable", 503);
      return NextResponse.json({user:{id:actor.userId,role:actor.role},business:group.data,entities:entities.data,locations:locations.data,activeEntityId:ids[0],flags:workspaceFlags()}, {headers:{"Cache-Control":"private, no-store"}});
    }
    const salesLocal = salesLocalDB();
    const productionLocal = productionLocalDB();
    const actor = salesLocal
      ? await salesActor()
      : productionLocal
        ? await productionActor(request)
        : await requireOperationalActor();
    let entities: any[] = [], locations: any[] = [], group: any = null;
    if (productionLocal) {
      const [groupEntities, grants] = await Promise.all([
        productionRows("company_entities", { business_group_id: actor.businessGroupId }),
        productionRows("entity_access", { user_id: actor.userId }),
      ]);
      entities = ["owner", "admin", "manager"].includes(actor.role)
        ? groupEntities
        : groupEntities.filter((entity) => grants.some((grant) =>
            grant.company_entity_id === entity.id && grant.permissions?.view === true));
      if (!entities.length) throw new AuthError("No authorised branch is available", 403);
      locations = await productionRows("inventory_locations", { company_entity_id: entities.map((row) => row.id) });
      group = { id: actor.businessGroupId, name: "Business", is_demo: actor.isDemo };
    } else {
      const db = salesDatabase();
      const [entityRows, grantRows, groupRow] = await Promise.all([
        db.from("company_entities").select("id,name,entity_type,gstin").eq("business_group_id", actor.businessGroupId).order("name"),
        db.from("entity_access").select("company_entity_id,permissions").eq("user_id", actor.userId),
        db.from("business_groups").select("id,name,is_demo").eq("id", actor.businessGroupId).maybeSingle(),
      ]);
      if (entityRows.error || grantRows.error || groupRow.error)
        throw new AuthError("Workspace configuration unavailable", 503);
      const groupEntities = entityRows.data || [];
      entities = ["owner", "admin", "manager"].includes(actor.role)
        ? groupEntities
        : groupEntities.filter((entity: { id: string }) => (grantRows.data || []).some((grant: any) =>
            grant.company_entity_id === entity.id && grant.permissions?.view === true));
      if (!entities.length) throw new AuthError("No authorised branch is available", 403);
      const permitted = entities.map((entity) => entity.id);
      const locationRows = await db.from("inventory_locations")
        .select("id,name,company_entity_id,location_type").in("company_entity_id", permitted).order("name");
      if (locationRows.error) throw new AuthError("Workspace configuration unavailable", 503);
      locations = locationRows.data || [];
      group = groupRow.data;
    }
    if (!entities.length) throw new AuthError("No authorised branch is available", 403);
    // An unapplied additive settings migration must not take core operations down.
    if (!productionLocal) {
      const defaults = await salesDatabase().from("company_entities").select("id,default_godown_id").in("id", entities.map(entity => entity.id));
      if (!defaults.error) entities = entities.map(entity => ({ ...entity, default_godown_id: (defaults.data || []).find(row => row.id === entity.id && locations.some(location => location.id === row.default_godown_id && location.company_entity_id === entity.id))?.default_godown_id || null }));
    }
    const checksOn = releasedBranches(entities.map((entity) => entity.id));
    // Null while THREADFLO_CONNECTION_AGENTS names nobody: then nothing is asked of the database here.
    const agents = !productionLocal ? await agentsForBootstrap(actor) : null;
    const whatsapp = !productionLocal && !salesLocal && whatsappOn(actor.businessId) ? await (await import("@/lib/whatsapp/server")).partsFor(actor.businessId) : null;
    return NextResponse.json({
      user: { id: actor.userId, role: actor.role },
      business: group || { id: actor.businessGroupId, name: "Business", is_demo: actor.isDemo },
      entities,
      locations,
      activeEntityId: entities[0].id,
      // Server-side switches the browser needs to know about. See lib/intelligence/ask-switch.ts.
      flags: workspaceFlags(),
      ...(checksOn.length ? { checksOn } : {}),
      ...(agents ? { agents } : {}),
      ...(whatsapp ? { whatsapp } : {}),
      ...(picksOn(actor.businessId) ? { picks: true } : {}),
      ...(!productionLocal && !salesLocal && agentOn(actor.businessId) && ["owner", "admin"].includes(actor.role) ? { askedOnline: true } : {}),
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return error instanceof AuthError ? authErrorResponse(error) : NextResponse.json({ error: "Workspace configuration unavailable" }, { status: 503 });
  }
}
export const GET = instrumentRoute("workspace-bootstrap", handleGET);

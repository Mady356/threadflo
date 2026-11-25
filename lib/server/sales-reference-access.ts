import { AuthError } from "./auth";
import { salesActor, allowedEntities, UUID } from "./sales-workspace";
import {
  productionActor,
  productionAccess,
  productionLimitedRows,
} from "./production-workspace";
import { readProductionDemand } from "./production-orders";
/** Production may read evidence in its immutable scoped allocation, or the
 * exact current eligible Make demand it is authorised to review before planning.
 * A client-supplied sourceSnapshot or a Sales role impersonation is not proof. */
export async function orderReferenceReader(
  request: Request,
  target: { entity: string; order: string; line: string; asset: string },
  kind: "photo" | "attachment",
) {
  const params = new URL(request.url).searchParams,
    plan = params.get("productionOrder"),
    item = params.get("productionItem");
  if (params.has("productionDemand")) {
    if (
      params.get("productionDemand") !== "1" ||
      plan !== null ||
      item !== null ||
      !Object.values(target).every((value) => UUID.test(value))
    )
      throw new AuthError("Original instruction not available.", 404);
    const actor = await productionActor(request);
    await productionAccess(actor, target.entity, "save");
    const demand = await readProductionDemand(actor, target.entity),
      source = demand
        .find((row) => row.sourceKind === "order" && row.id === target.order)
        ?.lines?.find((line: { id: string }) => line.id === target.line);
    if (!source || !sourceContainsReference(source, target.asset, kind))
      throw new AuthError(
        "Original instruction not available for eligible planning demand.",
        404,
      );
    return { actor, production: true };
  }
  if (plan !== null || item !== null) {
    if (
      !plan ||
      !item ||
      ![
        plan,
        item,
        target.entity,
        target.order,
        target.line,
        target.asset,
      ].every((value) => UUID.test(value))
    )
      throw new AuthError("Original instruction not available.", 404);
    const actor = await productionActor(request);
    await productionAccess(actor, target.entity, "read");
    const [allocation] = await productionLimitedRows(
      "production_plan_allocations",
      {
        business_id: actor.businessId,
        business_group_id: actor.businessGroupId,
        company_entity_id: target.entity,
        production_order_id: plan,
        production_item_id: item,
        sales_order_id: target.order,
        sales_order_line_id: target.line,
      },
      { columns: "source_snapshot", limit: 1 },
    );
    if (
      !allocation ||
      !sourceContainsReference(allocation.source_snapshot, target.asset, kind)
    )
      throw new AuthError(
        "Original instruction not available for this plan.",
        404,
      );
    return { actor, production: true };
  }
  const actor = await salesActor();
  if (!(await allowedEntities(actor)).includes(target.entity))
    throw new AuthError(
      "Original instruction not available in this store.",
      404,
    );
  return { actor, production: false };
}
export function sourceContainsReference(
  snapshot: Record<string, unknown> | null,
  asset: string,
  kind: "photo" | "attachment",
) {
  if (!snapshot) return false;
  return kind === "photo"
    ? Array.isArray(snapshot.referenceAssets) &&
        snapshot.referenceAssets.includes(asset)
    : Array.isArray(snapshot.attachments) &&
        snapshot.attachments.some(
          (a) =>
            a && typeof a === "object" && (a as { id?: unknown }).id === asset,
        );
}

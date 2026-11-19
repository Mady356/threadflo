import { randomUUID } from "node:crypto";
import { AuthError } from "./auth";
import {
  productionAccess,
  productionLimitedRows,
  productionLocalDB,
} from "./production-workspace";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { hashPayload, type OperationalActor } from "./operational/authz";
import { UUID } from "./sales-workspace";
import { validateOrder, type ProductionOrder } from "@/lib/production/orders";

export async function listProductionOrders(
  a: OperationalActor,
  entity: string,
) {
  await productionAccess(a, entity, "save");
  const rows = await productionLimitedRows(
    "production_orders",
    { business_id: a.businessId, company_entity_id: entity },
    { order: "created_at", ascending: false, limit: 100 },
  );
  return rows.map((row) => row.document as ProductionOrder);
}
/** These are actual persisted customer-work lines, not prototype Sales Orders. */
export async function productionPendingOrders(
  a: OperationalActor,
  entity: string,
) {
  await productionAccess(a, entity, "save");
  const [demand, plans] = await Promise.all([
    productionLimitedRows(
      "sales_orders",
      { business_id: a.businessId, company_entity_id: entity, status: "open" },
      { order: "updated_at", ascending: false, limit: 100 },
    ),
    listProductionOrders(a, entity),
  ]);
  const pendingDemand = demand
    .filter((row) => !plans.some((plan) => plan.sourceOrderId === row.id))
    .map((row) => {
      const order = row.document;
      return {
        id: row.id,
        sourceKind: "order",
        reference: order.reference,
        revision: row.revision,
        customer: order.customer.name,
        neededBy: order.neededBy,
        lines: order.lines
          .filter(
            (line: any) =>
              line.kind === "custom" &&
              line.fulfilment === "Make" &&
              line.quantity - line.invoiced - line.cancelled > 0,
          )
          .map((line: any) => ({
            id: line.id,
            name: line.name,
            quantity: line.quantity - line.invoiced - line.cancelled,
            unit: line.unit,
            instructions: line.instructions,
            instructionVersion: line.instructionVersion,
            referenceCode: line.code,
          })),
      };
    })
    .filter((row) => row.lines.length);
  const visits = await productionLimitedRows(
    "sales_visits",
    {
      business_id: a.businessId,
      company_entity_id: entity,
      status: "confirmed",
    },
    { order: "created_at", ascending: false, limit: 100 },
  );
  if (!visits.length) return pendingDemand;
  const [lines, converted] = await Promise.all([
    productionLimitedRows(
      "sales_visit_lines",
      { visit_id: visits.map((v) => v.id) },
      { limit: 250 },
    ),
    listProductionOrders(a, entity),
  ]);
  return [
    ...pendingDemand,
    ...visits
      .filter((v) => !converted.some((o) => o.sourceVisitId === v.id))
      .map((v) => ({
        id: v.id,
        sourceKind: "visit",
        revision: v.revision,
        customer:
          v.document?.document?.h?.party_name ||
          v.document?.document?.h?.customer_name ||
          "Customer work",
        lines: lines
          .filter(
            (l) =>
              l.visit_id === v.id &&
              l.task_id &&
              Number(l.handed) === 0 &&
              Number(l.returned) === 0,
          )
          .map((l) => ({
            id: l.id,
            name: l.snapshot?.name || "Requested item",
            quantity: Number(l.quantity),
            unit: l.snapshot?.unit || "pcs",
          })),
      }))
      .filter((v) => v.lines.length),
  ];
}
export async function saveProductionOrder(
  a: OperationalActor,
  entity: string,
  operation: string,
  order: ProductionOrder,
) {
  await productionAccess(a, entity, "save");
  if (
    !UUID.test(operation) ||
    !order ||
    !UUID.test(order.id) ||
    order.entity !== entity ||
    !Number.isInteger(order.revision) ||
    order.revision < 0 ||
    !["planned", "closed"].includes(order.status)
  )
    throw new AuthError("Invalid planning identity", 400);
  try {
    validateOrder(order);
  } catch (e) {
    throw new AuthError((e as Error).message, 400);
  }
  for (const item of order.items)
    if (
      !UUID.test(item.id) ||
      (item.productId && !UUID.test(item.productId)) ||
      item.instructions.attachmentIds.some((id) => !UUID.test(id))
    )
      throw new AuthError("Invalid planned item identity", 400);
  const productIds = [
    ...new Set(order.items.flatMap((i) => (i.productId ? [i.productId] : []))),
  ];
  const attachments = [
    ...new Set(order.items.flatMap((i) => i.instructions.attachmentIds)),
  ];
  const [products, assets] = await Promise.all([
    productIds.length
      ? productionLimitedRows(
          "products",
          { id: productIds, business_group_id: a.businessGroupId },
          { limit: 100 },
        )
      : [],
    attachments.length
      ? productionLimitedRows(
          "media_assets",
          { id: attachments, business_group_id: a.businessGroupId },
          { limit: 100 },
        )
      : [],
  ]);
  if (
    products.length !== productIds.length ||
    assets.length !== attachments.length ||
    assets.some((asset) => asset.metadata?.entity !== entity)
  )
    throw new AuthError(
      "Product or private instruction is outside this store",
      403,
    );
  if (assets.length) {
    const jobs = [
      ...new Set(assets.map((asset) => String(asset.metadata?.job || ""))),
    ];
    if (
      jobs.some((id) => !UUID.test(id)) ||
      assets.some(
        (asset) => asset.metadata?.salesVisit || asset.purpose !== "job_issue",
      )
    )
      throw new AuthError(
        "Use the original customer-work conversion for Sales references",
        403,
      );
    const authorised = await productionLimitedRows(
      "production_jobs",
      {
        id: jobs,
        business_group_id: a.businessGroupId,
        company_entity_id: entity,
      },
      { limit: 100 },
    );
    if (authorised.length !== jobs.length)
      throw new AuthError("Private instruction source is not authorised", 403);
  }
  if (order.sourceVisitId || order.sourceOrderId)
    throw new AuthError(
      "Use the original customer work conversion; source snapshots cannot be replaced",
      409,
    );
  if (order.revision > 0) {
    const [stored] = await productionLimitedRows(
      "production_orders",
      { id: order.id, business_id: a.businessId, company_entity_id: entity },
      { limit: 1 },
    );
    if (stored?.document?.sourceOrderId)
      throw new AuthError(
        "Linked source snapshots cannot be removed by editing.",
        409,
      );
  }
  return commit(a, entity, operation, order);
}
export async function convertSalesOrder(
  a: OperationalActor,
  entity: string,
  source: string,
  revision: number,
  operation: string,
  workType: string,
) {
  await productionAccess(a, entity, "save");
  if (
    !UUID.test(source) ||
    !UUID.test(operation) ||
    !Number.isInteger(revision) ||
    revision < 1 ||
    typeof workType !== "string" ||
    !workType.trim() ||
    workType.length > 120
  )
    throw new AuthError(
      "Choose a saved Sales Order, revision and work type.",
      400,
    );
  const args = {
    p_business: a.businessId,
    p_group: a.businessGroupId,
    p_entity: entity,
    p_actor: a.userId,
    p_operation: operation,
    p_source: source,
    p_revision: revision,
    p_work_type: workType.trim(),
  };
  const local = productionLocalDB();
  const result = local
    ? await local
        .query(
          "select plan_sales_order($1,$2,$3,$4,$5,$6,$7,$8) result",
          Object.values(args),
        )
        .then((row) => ({ data: row.rows[0].result, error: null }))
        .catch((error) => ({ data: null, error }))
    : await createSupabaseAdminClient().rpc("plan_sales_order", args);
  if (result.error) {
    const message = String(result.error.message);
    if (/source_changed|source_not_open|no_make_demand/.test(message))
      throw new AuthError(
        "Sales Order demand changed. Reload the source before planning.",
        409,
      );
    throw new AuthError(
      "Planning could not be confirmed. Check the original request; migration 093 is required.",
      503,
    );
  }
  return result.data;
}
async function commit(
  a: OperationalActor,
  entity: string,
  operation: string,
  order: ProductionOrder,
) {
  const args = {
    p_business: a.businessId,
    p_group: a.businessGroupId,
    p_entity: entity,
    p_actor: a.userId,
    p_operation: operation,
    p_hash: hashPayload(order),
    p_document: order,
  };
  try {
    const local = productionLocalDB();
    if (local)
      return (
        await local.query(
          "select save_production_order($1,$2,$3,$4,$5,$6,$7) result",
          Object.values(args).map((v) =>
            typeof v === "object" ? JSON.stringify(v) : v,
          ),
        )
      ).rows[0].result;
    const { data, error } = await createSupabaseAdminClient().rpc(
      "save_production_order",
      args,
    );
    if (error) throw error;
    return data;
  } catch (e) {
    const err = e as { code?: string; message?: string };
    throw new AuthError(
      err.code === "40001"
        ? "Planning changed or operation identity was reused. Reload before editing."
        : "Production planning could not be confirmed. Migration 082 is required; retry the identical request.",
      err.code === "40001" ? 409 : 503,
    );
  }
}
export async function convertCustomerWork(
  a: OperationalActor,
  entity: string,
  source: string,
  operation: string,
) {
  await productionAccess(a, entity, "save");
  if (!UUID.test(source) || !UUID.test(operation))
    throw new AuthError("Choose an original customer work order", 400);
  const existing = (await listProductionOrders(a, entity)).find(
    (o) => o.sourceVisitId === source,
  );
  if (existing) return { order: existing, reused: true };
  const [visit] = await productionLimitedRows(
    "sales_visits",
    {
      id: source,
      business_id: a.businessId,
      company_entity_id: entity,
      status: "confirmed",
    },
    { limit: 1 },
  );
  if (!visit) throw new AuthError("Original customer work unavailable", 404);
  const lines = (
    await productionLimitedRows(
      "sales_visit_lines",
      { visit_id: source },
      { limit: 100 },
    )
  ).filter(
    (l) => l.task_id && Number(l.handed) === 0 && Number(l.returned) === 0,
  );
  if (!lines.length)
    throw new AuthError("No outstanding work lines to plan", 409);
  const tasks = await productionLimitedRows(
    "alteration_requests",
    { id: lines.map((l) => l.task_id), business_group_id: a.businessGroupId },
    { limit: 100 },
  );
  const selected = lines.filter(
    (l) =>
      !l.production_job_id &&
      tasks.some(
        (t) => t.id === l.task_id && ["not_started", "open"].includes(t.status),
      ),
  );
  if (!selected.length)
    throw new AuthError(
      "Work has already started. Review its existing issue.",
      409,
    );
  const id = randomUUID(),
    order: ProductionOrder = {
      id,
      entity,
      reference: `PRD/${id.replaceAll("-", "").slice(0, 16).toUpperCase()}`,
      name: "",
      workType: "Customer work",
      due: "",
      revision: 0,
      status: "planned",
      sourceVisitId: source,
      sourceRevision: visit.revision,
      items: selected.map((l) => {
        const t = tasks.find((t) => t.id === l.task_id)!;
        const asset = /^\/api\/sales\/media\?id=([0-9a-f-]{36})$/i.exec(
          String(l.snapshot?.reference || ""),
        )?.[1];
        return {
          id: randomUUID(),
          description: l.snapshot?.name || "Requested item",
          productId: l.product_id || undefined,
          quantity: Number(l.quantity),
          unit: l.snapshot?.unit || "pcs",
          instructions: {
            text: String(
              t.instructions ||
                l.snapshot?.instructions ||
                l.snapshot?.note ||
                "",
            ),
            version: 1,
            sourceLineId: l.id,
            sourceRevision: visit.revision,
            sourceSnapshot: {
              service: l.snapshot?.service,
              instructions: l.snapshot?.instructions,
              measurements: l.snapshot?.measurements,
              reference: l.snapshot?.reference,
              readyDate: l.snapshot?.readyDate,
            },
            attachmentIds: asset ? [asset] : [],
          },
        };
      }),
    };
  const attachmentIds = [
    ...new Set(order.items.flatMap((i) => i.instructions.attachmentIds)),
  ];
  if (attachmentIds.length) {
    const assets = await productionLimitedRows(
      "media_assets",
      { id: attachmentIds, business_group_id: a.businessGroupId },
      { limit: 100 },
    );
    if (
      assets.length !== attachmentIds.length ||
      assets.some(
        (asset) =>
          asset.metadata?.salesVisit !== source ||
          asset.metadata?.entity !== entity,
      )
    )
      throw new AuthError(
        "Original private instructions could not be verified",
        409,
      );
  }
  validateOrder(order);
  return commit(a, entity, operation, order);
}

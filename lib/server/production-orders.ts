import { isConflictCode } from "@/lib/server/conflict-code";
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
import {
  validExecutionAttachments,
  validateOrder,
  type ProductionOrder,
} from "@/lib/production/orders";
import type { OrderAttachment } from "@/lib/threadflo/sales-order-attachments";
import { projectPlanWork } from "@/lib/production/plan-work-state";

async function withActualPlanWork(
  a: OperationalActor,
  entity: string,
  orders: ProductionOrder[],
) {
  if (!orders.length) return orders;
  try {
    const local = productionLocalDB();
    // One bounded entity-scoped read for this whole list, not one request per
    // card. If older rows exceed the bound, absence stays explicitly unknown.
    const rows = local
      ? (
          await local.query(
            "select workspace from production_jobs where business_group_id=$1 and company_entity_id=$2 and workspace->>'status'<>'draft' order by id limit 1001",
            [a.businessGroupId, entity],
          )
        ).rows
      : await createSupabaseAdminClient()
          .from("production_jobs")
          .select("workspace")
          .eq("business_group_id", a.businessGroupId)
          .eq("company_entity_id", entity)
          .neq("workspace->>status", "draft")
          .order("id")
          .range(0, 1000)
          .then(({ data, error }) => {
            if (error) throw error;
            return data || [];
          });
    return projectPlanWork(orders, rows.slice(0, 1000), rows.length <= 1000);
  } catch {
    return projectPlanWork(orders, [], false);
  }
}

export async function productionDemandPage(
  actor: OperationalActor,
  entity: string,
  query: string,
  offset: number,
  id = "",
) {
  await productionAccess(actor, entity, "save");
  if (
    query.length > 200 ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset > 100000 ||
    (id && !UUID.test(id))
  )
    throw new AuthError("Invalid source page.", 400);
  const args = {
      p_business: actor.businessId,
      p_group: actor.businessGroupId,
      p_entity: entity,
      p_id: id || null,
      p_query: query,
      p_offset: offset,
    },
    local = productionLocalDB();
  let rows: any[];
  if (local)
    rows = (
      await local.query(
        "select * from production_demand_page($1,$2,$3,$4,$5,$6)",
        Object.values(args),
      )
    ).rows;
  else {
    const result = await createSupabaseAdminClient().rpc(
      "production_demand_page",
      args,
    );
    if (result.error)
      throw new AuthError(
        "Source selection requires the approved Production demand read migration. Nothing changed.",
        503,
      );
    rows = result.data || [];
  }
  return {
    pending: rows.slice(0, 25).map((row) => row.source),
    next: rows.length > 25 ? offset + 25 : null,
  };
}

export async function productionOrderPage(
  actor: OperationalActor,
  entity: string,
  input: { id?: string; query?: string; state?: string; offset?: number } = {},
) {
  await productionAccess(actor, entity, "save");
  const { id = "", query = "", state = "active", offset = 0 } = input;
  if (
    (id && !UUID.test(id)) ||
    query.length > 200 ||
    !["active", "completed"].includes(state) ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset > 100000
  )
    throw new AuthError("Invalid Production Order page.", 400);
  const args = {
      p_business: actor.businessId,
      p_group: actor.businessGroupId,
      p_entity: entity,
      p_id: id || null,
      p_query: query,
      p_state: state,
      p_offset: offset,
    },
    local = productionLocalDB();
  let rows: { document: ProductionOrder; progress: unknown }[];
  if (local)
    rows = (
      await local.query(
        "select * from public.production_order_progress_page($1,$2,$3,$4,$5,$6,$7)",
        Object.values(args),
      )
    ).rows;
  else {
    const result = await createSupabaseAdminClient().rpc(
      "production_order_progress_page",
      args,
    );
    if (result.error)
      throw new AuthError(
        "Production progress requires the approved read-model migration. No plan was changed.",
        503,
      );
    rows = result.data || [];
  }
  if (id && !rows.length)
    throw new AuthError("Production Order unavailable in this store.", 404);
  return {
    orders: rows.slice(0, 25).map((row) => row.document),
    progress: Object.fromEntries(
      rows.slice(0, 25).map((row) => [row.document.id, row.progress]),
    ),
    next: rows.length > 25 ? offset + 25 : null,
  };
}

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
  return withActualPlanWork(
    a,
    entity,
    rows.map((row) => row.document as ProductionOrder),
  );
}
export async function linkedProductionOrders(
  a: OperationalActor,
  entity: string,
  source: string,
  offset = 0,
) {
  await productionAccess(a, entity, "save");
  if (
    !UUID.test(source) ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset > 100000
  )
    throw new AuthError("Choose the original Sales Order and plan page.", 400);
  const parameters = {
      p_business: a.businessId,
      p_group: a.businessGroupId,
      p_entity: entity,
      p_actor: a.userId,
      p_source: source,
      p_offset: offset,
    },
    local = productionLocalDB();
  try {
    const result = local
      ? {
          data: (
            await local.query(
              "select production_source_plan_page($1,$2,$3,$4,$5,$6) result",
              Object.values(parameters),
            )
          ).rows[0].result,
          error: null,
        }
      : await createSupabaseAdminClient().rpc(
          "production_source_plan_page",
          parameters,
        );
    if (result.error) throw result.error;
    return {
      ...result.data,
      orders: await withActualPlanWork(a, entity, result.data.orders),
    };
  } catch (error) {
    if ((error as { code?: string }).code === "42501")
      throw new AuthError(
        "Linked Production Orders are not available in this store.",
        403,
      );
    throw new AuthError(
      "Could not verify the linked Production Orders. Nothing changed.",
      503,
    );
  }
}
export async function getProductionOrder(
  a: OperationalActor,
  entity: string,
  id: string,
) {
  await productionAccess(a, entity, "save");
  if (!UUID.test(id)) throw new AuthError("Invalid Production Order", 400);
  const [row] = await productionLimitedRows(
    "production_orders",
    { id, business_id: a.businessId, company_entity_id: entity },
    { limit: 1 },
  );
  if (!row)
    throw new AuthError("Production Order unavailable in this store.", 404);
  return row.document as ProductionOrder;
}
/** These are actual persisted customer-work lines, not prototype Sales Orders. */
export async function productionPendingOrders(
  a: OperationalActor,
  entity: string,
) {
  await productionAccess(a, entity, "save");
  return readProductionDemand(a, entity);
}
/** Caller must authorize its module and branch before this scoped read. */
export async function readProductionDemand(
  a: OperationalActor,
  entity: string,
) {
  if (!UUID.test(entity)) throw new AuthError("Invalid planning store", 400);
  const local = productionLocalDB();
  try {
    if (local)
      return (
        await local.query(
          "select production_unplanned_demand($1,$2,$3) result",
          [a.businessId, a.businessGroupId, entity],
        )
      ).rows[0].result as any[];
    const { data, error } = await createSupabaseAdminClient().rpc(
      "production_unplanned_demand",
      {
        p_business: a.businessId,
        p_group: a.businessGroupId,
        p_entity: entity,
      },
    );
    if (error) throw error;
    return data as any[];
  } catch {
    throw new AuthError(
      "Line-level planning requires the approved planning database update. No demand was changed.",
      503,
    );
  }
}
export async function planProductionLines(
  a: OperationalActor,
  body: {
    entity: string;
    operationId: string;
    name: string;
    workType: string;
    due: string;
    preferredWorkerId?: string;
    planLines: {
      orderId: string;
      lineId: string;
      revision: number;
      quantity: number;
      instructions?: string;
      description?: string;
      executionAttachments?: OrderAttachment[];
    }[];
  },
) {
  await productionAccess(a, body.entity, "save");
  if (
    !UUID.test(body.operationId) ||
    (body.preferredWorkerId !== undefined &&
      !UUID.test(body.preferredWorkerId)) ||
    !Array.isArray(body.planLines) ||
    !body.planLines.length ||
    body.planLines.length > 100 ||
    body.planLines.some(
      (line) =>
        !UUID.test(line.orderId) ||
        !UUID.test(line.lineId) ||
        !Number.isInteger(line.revision) ||
        line.revision < 1 ||
        !Number.isFinite(line.quantity) ||
        line.quantity <= 0,
    )
  )
    throw new AuthError(
      "Review original Sales Order lines and quantities.",
      400,
    );
  if (
    typeof body.name !== "string" ||
    !body.name.trim() ||
    body.name.length > 200 ||
    typeof body.workType !== "string" ||
    !body.workType.trim() ||
    body.workType.length > 120 ||
    typeof body.due !== "string" ||
    body.due.length > 10 ||
    body.planLines.some(
      (line) =>
        (line.instructions !== undefined &&
          (typeof line.instructions !== "string" ||
            line.instructions.length > 10000)) ||
        (line.description !== undefined &&
          (typeof line.description !== "string" ||
            !line.description.trim() ||
            line.description.length > 500)) ||
        (line.executionAttachments !== undefined &&
          !validExecutionAttachments(line.executionAttachments)),
    )
  )
    throw new AuthError(
      "Review the plan name, work type and instructions.",
      400,
    );
  const args = {
    p_business: a.businessId,
    p_group: a.businessGroupId,
    p_entity: body.entity,
    p_actor: a.userId,
    p_operation: body.operationId,
    p_name: body.name,
    p_work_type: body.workType,
    p_due: body.due,
    p_lines: body.planLines.map((line) => ({
      orderId: line.orderId,
      lineId: line.lineId,
      revision: line.revision,
      quantity: line.quantity,
      ...(line.instructions !== undefined
        ? { instructions: line.instructions }
        : {}),
      ...(line.description !== undefined
        ? { description: line.description }
        : {}),
      ...(body.preferredWorkerId
        ? { preferredWorkerId: body.preferredWorkerId }
        : {}),
      ...(line.executionAttachments !== undefined
        ? { executionAttachments: line.executionAttachments }
        : {}),
    })),
  };
  const local = productionLocalDB();
  try {
    if (body.planLines.some((line) => line.executionAttachments?.length)) {
      const capability = local
        ? {
            data: (
              await local.query(
                "select production_execution_attachment_version() version",
              )
            ).rows[0].version,
            error: null,
          }
        : await createSupabaseAdminClient().rpc(
            "production_execution_attachment_version",
          );
      if (capability.error || capability.data !== 1)
        throw Error("execution_attachment_update_required");
    }
    if (
      body.preferredWorkerId ||
      body.planLines.some(
        (line) =>
          line.instructions !== undefined || line.description !== undefined,
      )
    ) {
      const capabilityName = body.preferredWorkerId
        ? "production_planned_assignment_version"
        : "production_planned_instruction_version";
      const capability = local
        ? {
            data: (await local.query(`select ${capabilityName}() version`))
              .rows[0].version,
            error: null,
          }
        : await createSupabaseAdminClient().rpc(capabilityName);
      if (capability.error || capability.data !== 1)
        throw Error(
          body.preferredWorkerId
            ? "preferred_worker_update_required"
            : "planned_instruction_update_required",
        );
    }
    if (local)
      return (
        await local.query(
          "select plan_production_lines($1,$2,$3,$4,$5,$6,$7,$8,$9) result",
          Object.values(args).map((value) =>
            typeof value === "object" ? JSON.stringify(value) : value,
          ),
        )
      ).rows[0].result;
    const { data, error } = await createSupabaseAdminClient().rpc(
      "plan_production_lines",
      args,
    );
    if (error) throw error;
    return data;
  } catch (error) {
    const message = (error as Error).message || "";
    const known =
      /source_changed|demand_already_planned|incompatible_batch_lines|invalid_line_plan|invalid_planned_quantity|invalid_plan_instructions|line_not_make_demand|source_not_open_in_store|invalid_preferred_worker|preferred_worker_unavailable|execution_attachment_not_authorised|invalid_execution_attachments/.test(
        message,
      );
    throw new AuthError(
      /invalid_preferred_worker|preferred_worker_unavailable/.test(message)
        ? "The preferred worker is unavailable in this store. Choose an active worker or choose later; no Job Issue was created."
        : known
          ? message.includes("incompatible")
            ? "Choose compatible reference items and units for one batch."
            : "Sales demand changed or the selected quantities are invalid. Reload before planning."
          : "Planning was not confirmed. Retry the original request; the planning migration must be available.",
      known ? 409 : 503,
      known && /^[A-Z0-9]{5}$/.test(String((error as { code?: string }).code || ""))
        ? "production_plan_not_committed" : undefined,
    );
  }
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
    const planAssets = assets.filter((asset) => asset.metadata?.productionPlan);
    const [original] = order.revision
      ? await productionLimitedRows(
          "production_orders",
          {
            id: order.id,
            business_id: a.businessId,
            company_entity_id: entity,
          },
          { limit: 1 },
        )
      : [];
    const attached = new Set<string>(
      (original?.document?.items || []).flatMap(
        (item: any) => item.instructions?.attachmentIds || [],
      ),
    );
    if (
      planAssets.some(
        (asset) =>
          asset.metadata.productionPlan !== order.id ||
          (asset.uploaded_by !== a.userId && !attached.has(asset.id)) ||
          asset.metadata.bucket !== "threadflo-production-private",
      )
    )
      throw new AuthError(
        "Private plan reference is not authorised for this original plan.",
        403,
      );
    const jobAssets = assets.filter((asset) => !asset.metadata?.productionPlan);
    const jobs = [
      ...new Set(jobAssets.map((asset) => String(asset.metadata?.job || ""))),
    ];
    if (
      jobs.some((id) => !UUID.test(id)) ||
      jobAssets.some(
        (asset) => asset.metadata?.salesVisit || asset.purpose !== "job_issue",
      )
    )
      throw new AuthError(
        "Use the original customer-work conversion for Sales references",
        403,
      );
    const authorised = jobs.length
      ? await productionLimitedRows(
          "production_jobs",
          {
            id: jobs,
            business_group_id: a.businessGroupId,
            company_entity_id: entity,
          },
          { limit: 100 },
        )
      : [];
    if (authorised.length !== jobs.length)
      throw new AuthError("Private instruction source is not authorised", 403);
  }
  if (
    order.items.some(
      (item) => item.instructions.executionAttachments?.length,
    ) ||
    order.sourceVisitId ||
    order.sourceOrderId ||
    order.sourceAllocations ||
    order.planningVersion ||
    order.preferredWorkerId !== undefined ||
    order.preferredWorker !== undefined
  )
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
    if (stored?.document?.sourceOrderId || stored?.document?.sourceAllocations)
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
      isConflictCode(err.code)
        ? "Planning changed or operation identity was reused. Reload before editing."
        : "Production planning could not be confirmed. Migration 082 is required; retry the identical request.",
      isConflictCode(err.code) ? 409 : 503,
      isConflictCode(err.code) &&
        !err.message?.includes("operation_payload_changed")
        ? "production_plan_not_committed"
        : undefined,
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

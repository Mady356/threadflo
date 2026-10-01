import { randomUUID, timingSafeEqual } from "node:crypto";
import { Pool } from "pg";
import { AuthError } from "./auth";
import {
  requireOperationalActor,
  hashPayload,
  type OperationalActor,
} from "./operational/authz";
import { allowedEntities, UUID } from "./sales-workspace";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { canAccessFunction, type FunctionKey } from "@/lib/function-access";
import {
  applyProduction,
  type Job,
  type Command,
  type Stock,
} from "@/lib/production/workspace";
let pool: Pool | undefined;
export function productionLocalDB() {
  const url = process.env.THREADFLO_PRODUCTION_TEST_DATABASE_URL;
  if (!url) return null;
  if (
    process.env.NODE_ENV === "production" ||
    !["127.0.0.1", "localhost"].includes(new URL(url).hostname)
  )
    throw Error(
      "Production test adapter requires development and a loopback database",
    );
  return pool || (pool = new Pool({ connectionString: url, max: 4 }));
}
export async function closeProductionDB() {
  await pool?.end();
  pool = undefined;
}
const tables = [
  "production_jobs",
  "production_job_events",
  "inventory_units",
  "inventory_locations",
  "products",
  "external_parties",
  "company_entities",
  "entity_access",
  "operational_idempotency_keys",
  "media_assets",
  "media_links",
  "job_issue_slips",
  "job_receive_records",
] as const;
export async function productionRows(
  table: (typeof tables)[number],
  filters: Record<string, string | string[]> = {},
) {
  const local = productionLocalDB();
  if (local) {
    const entries = Object.entries(filters);
    for (const [key] of entries)
      if (!/^[a-z_]+$/.test(key)) throw Error("Invalid field");
    return (
      await local.query(
        `select * from public.${table}${entries.length ? " where " : ""}${entries.map(([k, v], i) => `${k}${Array.isArray(v) ? ` = any($${i + 1})` : ` = $${i + 1}`}`).join(" and ")}`,
        entries.map(([, v]) => v),
      )
    ).rows;
  }
  const result: any[] = [];
  for (let offset = 0; ; offset += 1000) {
    let query = createSupabaseAdminClient().from(table).select("*");
    for (const [k, v] of Object.entries(filters))
      query = Array.isArray(v) ? query.in(k, v) : query.eq(k, v);
    const { data, error } = await query
      .order(table === "operational_idempotency_keys" ? "created_at" : "id")
      .range(offset, offset + 999);
    if (error)
      throw new AuthError(
        "Production storage is unavailable. Verify the Production workspace migration.",
        503,
      );
    result.push(...(data || []));
    if (!data || data.length < 1000) return result;
  }
}
export async function productionActor(request: Request) {
  if (
    request.method !== "GET" &&
    request.headers.get("origin") &&
    request.headers.get("origin") !== new URL(request.url).origin
  )
    throw new AuthError("Cross-origin request denied", 403);
  if (productionLocalDB()) {
    // Test-only: a random secret injected by the isolated browser harness, never a role supplied by the browser.
    const expected = process.env.THREADFLO_PRODUCTION_TEST_TOKEN || "",
      actual = request.headers.get("x-production-test-token") || "";
    if (
      !expected ||
      actual.length !== expected.length ||
      !timingSafeEqual(Buffer.from(actual), Buffer.from(expected))
    )
      throw new AuthError("Local test authentication required", 401);
    return {
      userId: "00000000-0000-4000-8000-000000000001",
      businessId: "00000000-0000-4000-8000-000000000002",
      businessGroupId: "00000000-0000-4000-8000-000000000003",
      role: "owner",
      isDemo: true,
    } as OperationalActor;
  }
  return requireOperationalActor({ write: request.method !== "GET" });
}
export async function productionScope(
  a: OperationalActor,
  entity: string,
  action = "read",
) {
  const permission: FunctionKey =
    action === "worker"
      ? "create_external_worker"
      : action === "move"
        ? "godown_transfer"
        : action === "receive" || action === "rework_return"
          ? "job_receive"
          : ["accept", "rework", "loss", "reconcile"].includes(action)
            ? "qc_check"
            : action === "payment"
              ? "record_external_worker_payment_later"
              : "job_issue";
  const readable: FunctionKey[] = [
    "job_issue",
    "job_receive",
    "qc_check",
    "godown_transfer",
  ];
  if (
    !(action === "read"
      ? readable.some((key) => canAccessFunction(a.role, key))
      : canAccessFunction(a.role, permission))
  )
    throw new AuthError(
      "This Production action is not permitted for your role",
      403,
    );
  const local = productionLocalDB();
  const groupEntities = local
    ? (
        await productionRows("company_entities", {
          business_group_id: a.businessGroupId,
        })
      ).map((v) => v.id)
    : [];
  const permitted = local
    ? ["owner", "admin", "manager"].includes(a.role)
      ? groupEntities
      : (await productionRows("entity_access", { user_id: a.userId }))
          .filter(
            (g) =>
              g.permissions?.view === true &&
              groupEntities.includes(g.company_entity_id),
          )
          .map((g) => g.company_entity_id)
    : await allowedEntities(a);
  if (!UUID.test(entity) || !permitted.includes(entity))
    throw new AuthError("Branch is not authorised", 403);
  const grants = await productionRows("entity_access", {
    user_id: a.userId,
    company_entity_id: entity,
  });
  if (
    grants.some(
      (g) =>
        g.permissions?.view === false || g.permissions?.[permission] === false,
    )
  )
    throw new AuthError("Branch permission denied", 403);
  return permitted;
}
export async function productionData(a: OperationalActor, entity: string) {
  const permitted = await productionScope(a, entity);
  const [jobs, locations, products, workers, entities] = await Promise.all([
    productionRows("production_jobs", {
      business_group_id: a.businessGroupId,
    }),
    productionRows("inventory_locations", { company_entity_id: permitted }),
    productionRows("products", { business_group_id: a.businessGroupId }),
    productionRows("external_parties", {
      business_group_id: a.businessGroupId,
    }),
    productionRows("company_entities", { id: permitted }),
  ]);
  const stocks = await productionRows("inventory_units", {
    company_entity_id: permitted,
  });
  const operations = await productionRows("operational_idempotency_keys", {
    business_id: a.businessId,
    operation: "production_workspace",
    status: "committed",
  });
  const readJobs = canAccessFunction(a.role, "view_external_worker_ledger");
  return {
    jobs: jobs
      .filter((j) => readJobs && j.workspace && j.company_entity_id === entity)
      .map((j) => j.workspace as Job)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    legacy: jobs
      .filter(
        (j) =>
          readJobs &&
          !j.workspace &&
          (j.company_entity_id === entity ||
            (!j.company_entity_id &&
              ["owner", "admin", "manager"].includes(a.role))),
      )
      .map((j) => ({
        id: j.id,
        stage: j.stage,
        status: j.status,
        product_id: j.product_id,
      })),
    locations,
    products,
    workers: workers.filter(
      (w) =>
        readJobs &&
        ["karigar", "tailor", "dyer", "finisher"].includes(w.party_type),
    ),
    stocks: stocks.map((s) => ({
      ...s,
      quantity: Number(s.quantity),
      metadata: s.metadata || {},
    })) as Stock[],
    entities,
    moves: operations
      .filter(
        (r) =>
          r.response_snapshot?.action === "move" &&
          r.response_snapshot?.entity === entity,
      )
      .map((r) => r.response_snapshot)
      .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt)),
  };
}
export async function productionOperation(
  a: OperationalActor,
  entity: string,
  id: string,
) {
  await productionScope(a, entity);
  if (!UUID.test(id)) throw new AuthError("Invalid operation", 400);
  const [row] = await productionRows("operational_idempotency_keys", {
    business_id: a.businessId,
    operation: "production_workspace",
    idempotency_key: id,
  });
  if (row && row.response_snapshot?.entity !== entity)
    throw new AuthError("Operation not available here", 404);
  if (
    row?.response_snapshot?.job &&
    !canAccessFunction(a.role, "view_external_worker_ledger")
  )
    throw new AuthError("Job history is not permitted for your role", 403);
  return row?.status === "committed"
    ? {
        status: "committed",
        result: row.response_snapshot,
        hash: row.request_hash,
      }
    : { status: "unresolved" };
}
export async function productionCommand(
  a: OperationalActor,
  entity: string,
  c: Command,
) {
  await productionScope(a, entity, c.action);
  if (
    !UUID.test(c.id) ||
    !UUID.test(c.operationId) ||
    !Number.isInteger(c.revision) ||
    c.revision < 0
  )
    throw new AuthError("Invalid operation identity", 400);
  const hash = hashPayload({ entity, command: c });
  const existing = await productionOperation(a, entity, c.operationId);
  if (existing.status === "committed") {
    if (existing.hash !== hash)
      throw new AuthError(
        "Operation identity reused with different inputs",
        409,
      );
    return existing.result;
  }
  const data = await productionData(a, entity),
    current = data.jobs.find((j) => j.id === c.id) || null;
  if (
    !current &&
    c.action !== "save" &&
    c.action !== "move" &&
    c.action !== "worker"
  )
    throw new AuthError("Job not found", 404);
  if (c.document?.entity && c.document.entity !== entity)
    throw new AuthError("Draft branch changed", 403);
  if (
    c.document?.parentId &&
    !data.jobs.some((j) => j.id === c.document?.parentId)
  )
    throw new AuthError("Original job is not authorised in this branch", 403);
  if (
    c.document &&
    (c.document.salesLineId !== current?.salesLineId ||
      c.document.salesVisitId !== current?.salesVisitId ||
      c.document.alterationId !== current?.alterationId)
  )
    throw new AuthError(
      "Sales allocation links can only be created by the confirmed sale and cannot be replaced in a draft.",
      409,
    );
  // Read the whole job's custody before computing completion; missing location access is not zero held stock.
  if (current?.salesLineId) {
    if (c.action === "discard")
      throw new AuthError(
        "Cancel the linked Sales commitment through an authorised amendment; its retained stock must not be abandoned.",
        409,
      );
    if (
      c.document &&
      (c.document.mode !== "same" ||
        c.document.inputs.some(
          (input) =>
            !current.inputs.some(
              (original) =>
                original.stockId === input.stockId &&
                original.quantity === input.quantity,
            ),
        ) ||
        c.document.inputs.length !== current.inputs.length)
    )
      throw new AuthError(
        "Sales work must preserve its original allocated items and quantities.",
        409,
      );
  }
  const allEntities = await productionRows("company_entities", {
    business_group_id: a.businessGroupId,
  });
  const allStocks = await productionRows("inventory_units", {
    company_entity_id: allEntities.map((e) => e.id),
  });
  if (
    current &&
    allStocks.some(
      (s) =>
        s.metadata?.productionJob === current.id &&
        Number(s.quantity) > 0 &&
        !data.locations.some((l) => l.id === s.location_id),
    )
  )
    throw new AuthError(
      "This job has goods at a location you cannot access",
      403,
    );
  let effect;
  try {
    effect = applyProduction(
      current,
      c,
      {
        now: new Date().toISOString(),
        actor: a.userId,
        role: a.role,
        stocks: data.stocks,
        products: data.products,
        locations: data.locations.map((l) => l.id),
        locationEntities: Object.fromEntries(
          data.locations.map((l) => [l.id, l.company_entity_id]),
        ),
        workers: data.workers.map((w) => w.id),
      },
      randomUUID,
    );
  } catch (e) {
    throw new AuthError(
      e instanceof Error ? e.message : "Invalid production action",
      409,
    );
  }
  for (const destination of Array.from(
    new Set(effect.stocks.map((s) => s.after.company_entity_id)),
  ))
    await productionScope(a, destination, c.action);
  if (effect.job) {
    if (
      !Array.isArray(effect.job.references) ||
      effect.job.references.length > 30
    )
      throw new AuthError("Use at most 30 private references", 400);
    for (const url of effect.job.references) {
      const match =
        /^\/api\/(?:production|sales)\/media\?id=([0-9a-f-]{36})$/i.exec(url);
      if (!match || !UUID.test(match[1]))
        throw new AuthError(
          "Reference must be an authorised private Production upload",
          400,
        );
      const [asset] = await productionRows("media_assets", {
        id: match[1],
        business_group_id: a.businessGroupId,
      });
      if (!asset || asset.purpose !== "job_issue")
        throw new AuthError("Reference not found", 404);
      if (
        url.startsWith("/api/sales/") &&
        asset.metadata.salesVisit !== effect.job.salesVisitId
      )
        throw new AuthError("Reference belongs to another sale", 403);
      await productionScope(a, asset.metadata.entity);
    }
  }
  const args = {
    p_business: a.businessId,
    p_group: a.businessGroupId,
    p_actor: a.userId,
    p_entity: entity,
    p_id: c.id,
    p_revision: c.revision,
    p_operation: c.operationId,
    p_hash: hash,
    p_effect: effect,
  };
  const local = productionLocalDB();
  try {
    if (local)
      return (
        await local.query(
          "select commit_production_workspace($1,$2,$3,$4,$5,$6,$7,$8,$9) result",
          Object.values(args).map((v) =>
            v && typeof v === "object" ? JSON.stringify(v) : v,
          ),
        )
      ).rows[0].result;
    const { data: result, error } = await createSupabaseAdminClient().rpc(
      "commit_production_workspace",
      args,
    );
    if (error) throw error;
    return result;
  } catch (e) {
    const err = e as { code?: string; message?: string };
    throw new AuthError(
      err.code === "40001"
        ? "Job or stock changed. Your entries are retained; reload and check quantities."
        : err.message || "Could not commit Production event",
      err.code === "40001" ? 409 : 503,
    );
  }
}

import type { Pool } from "pg";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { AuthError } from "../auth";
import type { OperationalActor } from "./authz";

export const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type BranchGrantFact = {
  company_entity_id: string;
  permissions: Readonly<Record<string, unknown>> | null;
};

type Scope = Pick<OperationalActor, "userId" | "businessGroupId">;
type BranchRow = { id: string; business_group_id: string };
type GrantRow = BranchGrantFact & { user_id: string; business_group_id: string };
type RestGrantRow = Omit<GrantRow, "business_group_id"> & {
  id: string;
  company_entities: { business_group_id: string };
};

const pageSize = 1000;

async function readCompleteRows<Row extends { id: string }>(
  page: (after?: string) => PromiseLike<{ data: Row[] | null; count: number | null; error: unknown }>,
): Promise<Row[]> {
  // A PostgREST response cap can shorten any page. The cursor and exact remaining count show whether the read can continue.
  const rows: Row[] = [];
  let after: string | undefined;
  let total: number | undefined;
  for (;;) {
    const { data, count, error } = await page(after);
    if (error || !Array.isArray(data) || count === null || !Number.isSafeInteger(count) || count < 0) {
      throw new Error("Branch facts page could not be verified");
    }
    total ??= count;
    if (count !== total - rows.length || data.length > count || (count > 0 && !data.length)) {
      throw new Error("Branch facts page is incomplete");
    }
    for (const row of data) {
      if (typeof row?.id !== "string" || !uuidPattern.test(row.id) || (after && row.id <= after)) {
        throw new Error("Branch facts page is out of order");
      }
      after = row.id;
      rows.push(row);
    }
    if (rows.length === total) return rows;
  }
}

async function readSupabaseFacts(scope: Scope, includeGrants: boolean) {
  const db = createSupabaseAdminClient();
  const branches = readCompleteRows<BranchRow>((after) => {
    const query = db.from("company_entities")
      .select("id,business_group_id", { count: "exact" })
      .eq("business_group_id", scope.businessGroupId)
      .order("id")
      .limit(pageSize);
    return after ? query.gt("id", after) : query;
  });
  const grants = includeGrants ? readCompleteRows<RestGrantRow>((after) => {
    const query = db.from("entity_access")
      .select("id,user_id,company_entity_id,permissions,company_entities!inner(business_group_id)", { count: "exact" })
      .eq("user_id", scope.userId)
      .eq("company_entities.business_group_id", scope.businessGroupId)
      .order("id")
      .limit(pageSize);
    return (after ? query.gt("id", after) : query).overrideTypes<RestGrantRow[], { merge: false }>();
  }) : [];
  const [branchRows, grantRows] = await Promise.all([branches, grants]);
  return {
    branchRows,
    grantRows: grantRows.map((grant) => ({
      company_entity_id: grant.company_entity_id,
      permissions: grant.permissions,
      user_id: grant.user_id,
      business_group_id: grant.company_entities?.business_group_id,
    })),
  };
}

async function readLocalFacts(db: Pool, scope: Scope, includeGrants: boolean) {
  const [branches, grants] = await Promise.all([
    db.query<BranchRow>(
      "select id, business_group_id from public.company_entities where business_group_id = $1 order by id",
      [scope.businessGroupId],
    ),
    includeGrants ? db.query<GrantRow>(
      `select grants.company_entity_id, grants.permissions, grants.user_id, branches.business_group_id
       from public.entity_access grants join public.company_entities branches on branches.id = grants.company_entity_id
       where grants.user_id = $1 and branches.business_group_id = $2`,
      [scope.userId, scope.businessGroupId],
    ) : null,
  ]);
  return { branchRows: branches.rows, grantRows: grants?.rows ?? [] };
}

export async function loadBranchFacts(
  scope: Scope,
  options: { includeGrants: boolean; local: Pool | null; unavailableMessage: string },
): Promise<{ groupEntities: string[]; grants: BranchGrantFact[] }> {
  try {
    const { branchRows, grantRows } = options.local
      ? await readLocalFacts(options.local, scope, options.includeGrants)
      : await readSupabaseFacts(scope, options.includeGrants);
    const groupEntities = new Set<string>();
    for (const row of branchRows) {
      if (typeof row?.id !== "string" || !uuidPattern.test(row.id) || row.business_group_id !== scope.businessGroupId || groupEntities.has(row.id)) {
        throw new Error("Branch facts contain an invalid branch row");
      }
      groupEntities.add(row.id);
    }
    const grants = grantRows.map(({ company_entity_id, permissions, user_id, business_group_id }) => {
      if (!groupEntities.has(company_entity_id) || user_id !== scope.userId || business_group_id !== scope.businessGroupId) {
        throw new Error("Branch facts contain a grant outside the requested scope");
      }
      if (permissions !== null && (typeof permissions !== "object" || Array.isArray(permissions))) {
        throw new Error("Branch facts contain invalid grant permissions");
      }
      return { company_entity_id, permissions };
    });
    return { groupEntities: [...groupEntities], grants };
  } catch {
    throw new AuthError(options.unavailableMessage, 503);
  }
}

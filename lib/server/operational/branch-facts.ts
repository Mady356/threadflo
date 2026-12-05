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

const factLimit = 1000;
const readTimeoutMs = 4000;

async function readSupabaseFacts(scope: Scope, includeGrants: boolean) {
  const db = createSupabaseAdminClient();
  const signal = AbortSignal.timeout(readTimeoutMs);
  const requireComplete = async <Row extends { id: string }>(
    read: PromiseLike<{ data: Row[] | null; count: number | null; error: unknown }>,
  ) => {
    const { data, count, error } = await read;
    if (error || !Array.isArray(data) || count !== data.length || data.length > factLimit) {
      throw new Error("Branch facts are unavailable or incomplete");
    }
    let previousId = "";
    for (const row of data) {
      if (typeof row?.id !== "string" || !uuidPattern.test(row.id) || row.id <= previousId) {
        throw new Error("Branch facts are out of order");
      }
      previousId = row.id;
    }
    return data;
  };
  // A single statement per fact set avoids combining grants from different snapshots.
  // A clipped response is unsafe even if later pages report the same count.
  const branches = requireComplete<BranchRow>(db.from("company_entities")
    .select("id,business_group_id", { count: "exact" })
    .eq("business_group_id", scope.businessGroupId)
    .order("id").limit(factLimit).abortSignal(signal).retry(false));
  const grants = includeGrants ? requireComplete(db.from("entity_access")
    .select("id,user_id,company_entity_id,permissions,company_entities!inner(business_group_id)", { count: "exact" })
    .eq("user_id", scope.userId)
    .eq("company_entities.business_group_id", scope.businessGroupId)
    .order("id").limit(factLimit).abortSignal(signal).retry(false)
    .overrideTypes<RestGrantRow[], { merge: false }>()) : [];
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
  const limits = { query_timeout: readTimeoutMs };
  const [branches, grants] = await Promise.all([
    db.query<BranchRow>({
      ...limits,
      text: "select id, business_group_id from public.company_entities where business_group_id = $1 order by id limit $2",
      values: [scope.businessGroupId, factLimit + 1],
    }),
    includeGrants ? db.query<GrantRow>({
      ...limits,
      text: `select grants.company_entity_id, grants.permissions, grants.user_id, branches.business_group_id
       from public.entity_access grants join public.company_entities branches on branches.id = grants.company_entity_id
       where grants.user_id = $1 and branches.business_group_id = $2 limit $3`,
      values: [scope.userId, scope.businessGroupId, factLimit + 1],
    }) : null,
  ]);
  if (branches.rows.length > factLimit || (grants && grants.rows.length > factLimit)) {
    throw new Error("Branch facts exceed the read budget");
  }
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

import { AuthError } from "./auth";
import { requireOperationalActor } from "./operational/authz";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { UUID } from "./sales-workspace";

/** Master administration does not inherit a Purchase/Sales task permission. */
export async function masterAccess(
  request: Request,
  entity: string,
  write = false,
  readAll = false,
) {
  if (
    write &&
    request.headers.get("origin") &&
    request.headers.get("origin") !== new URL(request.url).origin
  )
    throw new AuthError("Request not allowed.", 403);
  const actor = await requireOperationalActor({ write });
  const manager = ["owner", "admin", "manager"].includes(actor.role);
  if (!manager && (write || !readAll))
    throw new AuthError("Ask a manager to maintain these records.", 403);
  if (!UUID.test(entity)) throw new AuthError("Choose a branch.", 400);
  const db = createSupabaseAdminClient();
  const [branch, grants] = await Promise.all([
    db
      .from("company_entities")
      .select("id")
      .eq("id", entity)
      .eq("business_group_id", actor.businessGroupId)
      .maybeSingle(),
    db
      .from("entity_access")
      .select("permissions")
      .eq("user_id", actor.userId)
      .eq("company_entity_id", entity),
  ]);
  if (branch.error || grants.error)
    throw new AuthError("Could not verify branch access.", 503);
  if (
    !branch.data ||
    grants.data?.some(
      (grant) =>
        grant.permissions?.view === false ||
        (write && grant.permissions?.manage_people === false),
    ) ||
    (!manager &&
      !grants.data?.some((grant) => grant.permissions?.view === true))
  )
    throw new AuthError("Branch permission denied.", 403);
  return { actor, db };
}

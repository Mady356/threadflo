import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { BridgeError } from "../service";

type Database = ReturnType<typeof createSupabaseAdminClient>;

/** Enrollment is administered in the database. No session or request flag can grant it. */
export async function sourceMigrationEnabled(businessId: string, database?: Database) {
  if (!businessId) return false;
  try {
    const { data, error } = await (database ?? createSupabaseAdminClient()).rpc(
      "bridge_migration_enabled", { p_business: businessId },
    );
    return !error && data === true;
  } catch {
    return false;
  }
}

export async function requireSourceMigration(businessId: string, database?: Database) {
  if (!await sourceMigrationEnabled(businessId, database))
    throw new BridgeError("Existing business migration is unavailable for this business.", 403);
}

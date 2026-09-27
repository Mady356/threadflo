import { createClient } from "@supabase/supabase-js";
import { assertDatabaseKeysMatchDeployment } from "@/lib/server/environment";
import { assertSupabaseConfigured, getSupabaseServiceRoleKey, getSupabaseUrl } from "@/lib/supabase/config";

export function createSupabaseAdminClient() {
  const serviceRoleKey = getSupabaseServiceRoleKey();
  if (!serviceRoleKey) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY is required for server-side provisioning.");
  }
  assertDatabaseKeysMatchDeployment({ requireServiceKey: true });
  const { url } = assertSupabaseConfigured();
  return createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

export function hasSupabaseAdminClient(): boolean {
  return Boolean(getSupabaseUrl() && getSupabaseServiceRoleKey());
}

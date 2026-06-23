import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseAnonKey, getSupabaseUrl, isSupabaseConfigured } from "@/lib/supabase/config";

let legacyClient: SupabaseClient | null | undefined;

/** Legacy singleton for optional direct DB helpers. Auth uses SSR clients instead. */
export function getLegacySupabaseClient(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  if (legacyClient === undefined) {
    legacyClient = createClient(getSupabaseUrl()!, getSupabaseAnonKey()!);
  }
  return legacyClient;
}

export const supabase = getLegacySupabaseClient();

export { isSupabaseConfigured };

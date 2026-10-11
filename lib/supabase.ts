import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseAnonKey, getSupabaseUrl, isSupabaseConfigured } from "@/lib/supabase/config";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

let legacyClient: SupabaseClient | null | undefined;

/** Legacy singleton for optional direct DB helpers. Auth uses SSR clients instead. */
export function getLegacySupabaseClient(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  // A second browser client uses localStorage rather than SSR cookies, but
  // broadcasts on the same auth channel. Its stale session can log out the UI.
  if (typeof window !== "undefined") return createSupabaseBrowserClient();
  if (legacyClient === undefined) {
    legacyClient = createClient(getSupabaseUrl()!, getSupabaseAnonKey()!, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
  }
  return legacyClient;
}

export const supabase = getLegacySupabaseClient();

export { isSupabaseConfigured };

import { createBrowserClient } from "@supabase/ssr";
import { assertSupabaseConfigured, getAuthCookieOptions } from "@/lib/supabase/config";

let browserClient: ReturnType<typeof createBrowserClient> | null = null;

export function createSupabaseBrowserClient() {
  if (browserClient) return browserClient;
  const { url, anonKey } = assertSupabaseConfigured();
  const cookieOptions = getAuthCookieOptions();
  browserClient = createBrowserClient(url, anonKey, cookieOptions ? { cookieOptions } : undefined);
  return browserClient;
}

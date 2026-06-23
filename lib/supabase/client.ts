import { createBrowserClient } from "@supabase/ssr";
import { assertSupabaseConfigured } from "@/lib/supabase/config";

let browserClient: ReturnType<typeof createBrowserClient> | null = null;

export function createSupabaseBrowserClient() {
  if (browserClient) return browserClient;
  const { url, anonKey } = assertSupabaseConfigured();
  browserClient = createBrowserClient(url, anonKey);
  return browserClient;
}

import { createBrowserClient } from "@supabase/ssr";
import { assertSupabaseConfigured, getAuthCookieOptions } from "@/lib/supabase/config";
import { clearHostOnlyAuthCookies } from "@/lib/auth/cookie-migration";

let browserClient: ReturnType<typeof createBrowserClient> | null = null;

export function createSupabaseBrowserClient() {
  if (browserClient) return browserClient;
  const { url, anonKey } = assertSupabaseConfigured();
  const cookieOptions = getAuthCookieOptions();
  if (typeof document !== "undefined" && typeof window !== "undefined") {
    clearHostOnlyAuthCookies({
      domain: cookieOptions.domain,
      hostname: window.location.hostname,
      projectUrl: url,
      cookieNames: document.cookie.split(";").map(cookie => cookie.trim().split("=")[0]),
      remove: cookie => { document.cookie = cookie; },
    });
  }
  browserClient = createBrowserClient(url, anonKey, cookieOptions ? { cookieOptions } : undefined);
  return browserClient;
}

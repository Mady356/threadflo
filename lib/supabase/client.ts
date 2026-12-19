import { createBrowserClient } from "@supabase/ssr";
import { assertSupabaseConfigured, getAuthCookieOptions, getSupabaseUrl } from "@/lib/supabase/config";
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

/** Erase this browser's credentials when the remote sign-out call is unavailable. */
export function clearBrowserAuthCookies() {
  const url = getSupabaseUrl();
  if (!url) return;
  let host: string;
  try { host = new URL(url).hostname; } catch { return; }
  const key = `sb-${host.split(".")[0]}-auth-token`;
  const { domain, path } = getAuthCookieOptions();
  const secure = location.protocol === "https:" ? "; Secure" : "";
  const names = document.cookie.split(";").map((cookie) => cookie.trim().split("=")[0]);
  for (const name of names) {
    const base = name.replace(/\.\d+$/, "");
    if (base !== key && base !== `${key}-code-verifier` && base !== `${key}-user`) continue;
    const expired = `${name}=; Path=${path}; Max-Age=0; SameSite=Lax${secure}`;
    document.cookie = expired;
    if (domain) document.cookie = `${expired}; Domain=${domain}`;
  }
  try { localStorage.removeItem(key); } catch { /* Storage may be disabled. */ }
}

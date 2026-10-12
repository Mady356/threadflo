import { assertDatabaseKeysMatchDeployment } from "@/lib/server/environment";

export type SupabaseConfigStatus = "configured" | "missing";

export function getSupabaseUrl(): string | undefined {
  return process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || undefined;
}

export function getSupabaseAnonKey(): string | undefined {
  return process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() || undefined;
}

export function getSupabaseServiceRoleKey(): string | undefined {
  return process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || undefined;
}

export function isSupabaseConfigured(): boolean {
  return Boolean(getSupabaseUrl() && getSupabaseAnonKey());
}

export function getSupabaseConfigStatus(): SupabaseConfigStatus {
  return isSupabaseConfigured() ? "configured" : "missing";
}

export function assertSupabaseConfigured(options: { requireServiceKey?: boolean } = {}): { url: string; anonKey: string } {
  const url = getSupabaseUrl();
  const anonKey = getSupabaseAnonKey();
  if (!url || !anonKey) {
    throw new Error("Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.");
  }
  assertDatabaseKeysMatchDeployment(options);
  return { url, anonKey };
}

/**
 * Optional parent domain for the Supabase session cookie (e.g. ".threadflo.in")
 * so one sign-in works on app.threadflo.in and print.threadflo.in. Unset keeps
 * the default host-only cookie.
 */
export function getAuthCookieOptions(): { domain?: string; maxAge: number; path: string; sameSite: "lax" } {
  const domain = process.env.NEXT_PUBLIC_THREADFLO_AUTH_COOKIE_DOMAIN?.trim();
  return {
    ...(domain && /^\.?[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain) ? { domain } : {}),
    maxAge: 30 * 24 * 60 * 60,
    path: "/",
    sameSite: "lax",
  };
}

import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { assertSupabaseConfigured, getAuthCookieOptions } from "@/lib/supabase/config";
import { isTemporaryAuthError } from "@/lib/auth/session-policy";

export async function updateSupabaseSession(request: NextRequest) {
  let response = NextResponse.next({ request });
  const authorization = request.headers.get("authorization") || undefined;
  const bearer = authorization?.startsWith("Bearer ") ? authorization.slice("Bearer ".length).trim() : "";

  try {
    // Keep configuration validation inside the boundary: a missing or mismatched
    // deployment variable must send the user to login, not crash every route.
    const { url, anonKey } = assertSupabaseConfigured();
    const supabase = createServerClient(url, anonKey, {
      cookieOptions: getAuthCookieOptions(),
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet: { name: string; value: string; options: CookieOptions }[]) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => {
            response.cookies.set(name, value, options);
          });
        },
      },
      global: authorization ? { headers: { Authorization: authorization } } : undefined,
    });

    // Verify the access token locally against the project's cached ES256 public key
    // instead of a round trip to the Auth server on every request. Route handlers
    // still validate with the Auth server before reading or writing data.
    const { data: verified, error: claimsError } = bearer
      ? await supabase.auth.getClaims(bearer)
      : await supabase.auth.getClaims();
    const claims = verified?.claims;
    const metadata = (claims?.user_metadata ?? null) as Record<string, unknown> | null;
    // Claims omit confirmation timestamps. Accounts still in the organization
    // signup flow need them for appEntryBlock, so ask the Auth server for those.
    const needsFullUser = Boolean(claims && metadata?.pending_organization === true && metadata?.organization_email_verified !== true);
    if (!claims || needsFullUser) {
      if (!claims && !isTemporaryAuthError(claimsError)) return { response, user: null, unreachable: false };
      const { data: { user }, error } = bearer
        ? await supabase.auth.getUser(bearer)
        : await supabase.auth.getUser();
      return { response, user, unreachable: isTemporaryAuthError(error) };
    }
    const confirmedAt = typeof claims.iat === "number" ? new Date(claims.iat * 1000).toISOString() : new Date().toISOString();
    const user = {
      id: claims.sub,
      email: typeof claims.email === "string" ? claims.email : undefined,
      // A verified session token outside the signup flow implies a confirmed account.
      email_confirmed_at: confirmedAt,
      created_at: confirmedAt,
      user_metadata: metadata ?? {},
    };
    return { response, user, unreachable: false };
  } catch {
    // Host/DNS/network failures must not crash every request.
    return { response: NextResponse.next({ request }), user: null, unreachable: true as const };
  }
}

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

    const { data: { user }, error } = bearer
      ? await supabase.auth.getUser(bearer)
      : await supabase.auth.getUser();
    const unreachable = isTemporaryAuthError(error);
    return { response, user, unreachable };
  } catch {
    // Host/DNS/network failures must not crash every request.
    return { response: NextResponse.next({ request }), user: null, unreachable: true as const };
  }
}

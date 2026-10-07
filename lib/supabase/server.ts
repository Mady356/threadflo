import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { cookies, headers } from "next/headers";
import { assertSupabaseConfigured, getAuthCookieOptions } from "@/lib/supabase/config";

export async function createSupabaseServerClient() {
  const { url, anonKey } = assertSupabaseConfigured();
  const cookieStore = await cookies();
  const headerStore = await headers();
  const authorization = headerStore.get("authorization") || undefined;

  return createServerClient(url, anonKey, {
    cookieOptions: getAuthCookieOptions(),
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet: { name: string; value: string; options: CookieOptions }[]) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options);
          });
        } catch {
          // Server Components may not be able to set cookies; middleware handles refresh.
        }
      },
    },
    // Allow API clients (staging remote tests, mobile) to authenticate via Bearer access token.
    global: authorization ? { headers: { Authorization: authorization } } : undefined,
  });
}

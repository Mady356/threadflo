import { requireOperatorUser } from "@/lib/observability/access";
import { isSupabaseConfigured } from "@/lib/supabase/config";

/**
 * Local-only escape hatch so the preview can be exercised without a Supabase
 * project. It needs all three: a development build, an explicit opt-in flag,
 * and no configured auth backend. The preview serves only synthetic fixtures.
 */
export function localGeographyDemoAllowed(env: Record<string, string | undefined> = process.env, supabaseConfigured = isSupabaseConfigured()) {
  return env.NODE_ENV === "development" && env.THREADFLO_GEOGRAPHY_DEMO === "1" && !supabaseConfigured;
}

export async function geographyPreviewAllowed() {
  if (localGeographyDemoAllowed()) return true;
  return Boolean(await requireOperatorUser());
}

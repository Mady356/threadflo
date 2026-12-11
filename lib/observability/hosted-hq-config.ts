import { PRODUCTION_SUPABASE_REF, STAGING_SUPABASE_REF } from "@/lib/server/environment";

const merchantProjects = new Set([
  PRODUCTION_SUPABASE_REF, STAGING_SUPABASE_REF,
  "sfspqwxkkurnajxywekc", // Merchant pilot staging
  "ddteqtrpqmsmfklgbrov", // Existing merchant integration fixtures
]);

export function isHostedHqDeployment(env: Record<string, string | undefined> = process.env) {
  return env.THREADFLO_HOSTED_HQ === "1" && env.VERCEL_ENV === "preview";
}

export function hostedHqConfig(env: Record<string, string | undefined> = process.env) {
  if (!isHostedHqDeployment(env) || env.SATVASEEKR_APP_ENV !== "staging") return null;
  const ref = env.THREADFLO_HQ_SUPABASE_REF ?? "";
  const origin = env.THREADFLO_ENGINEERING_ORIGIN ?? "";
  if (!/^[a-z0-9]{20}$/.test(ref) || merchantProjects.has(ref) ||
      env.NEXT_PUBLIC_SUPABASE_URL !== `https://${ref}.supabase.co` ||
      !/^https:\/\/[a-z0-9]+(?:[.-][a-z0-9]+)+$/.test(origin) ||
      env.NEXT_PUBLIC_THREADFLO_AUTH_COOKIE_DOMAIN || env.SUPABASE_SERVICE_ROLE_KEY ||
      env.THREADFLO_ENGINEERING_STATE_DIR || env.THREADFLO_BRAIN_MODE ||
      env.THREADFLO_BRAIN_READ_TOKEN || env.THREADFLO_BRAIN_EDITOR_TOKEN ||
      env.THREADFLO_MAP_DESIGN_FIXTURE || env.THREADFLO_SCOPED_CLIENTS) return null;
  return { ref, origin };
}

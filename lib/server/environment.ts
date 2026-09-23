/**
 * Satvaseekr deployment environment — server-authoritative.
 * Never trust client-supplied environment or business id for isolation.
 */
export type SatvaseekrAppEnvironment = "production" | "demo" | "staging" | "development";

export function getAppEnvironment(): SatvaseekrAppEnvironment {
  const raw = (process.env.SATVASEEKR_APP_ENV || process.env.NEXT_PUBLIC_SATVASEEKR_APP_ENV || "").trim().toLowerCase();
  if (raw === "production" || raw === "demo" || raw === "staging" || raw === "development") return raw;
  if (process.env.NODE_ENV === "production") return "production";
  return "development";
}

export function isDemoEnvironment() {
  return getAppEnvironment() === "demo";
}

export function isProductionEnvironment() {
  return getAppEnvironment() === "production";
}

/** Human label for banners / logs — never used for authorization. */
export function getAppEnvironmentLabel() {
  switch (getAppEnvironment()) {
    case "demo":
      return "Demo";
    case "staging":
      return "Staging";
    case "production":
      return "Production";
    default:
      return "Development";
  }
}

/**
 * Guard: refuse to run demo seed/reset outside demo/dev.
 * Staging may seed only when DEMO_SEED_ALLOWED=1 (explicit).
 */
export function assertDemoMutationAllowed(operation: string) {
  const env = getAppEnvironment();
  if (env === "demo" || env === "development") return;
  if (env === "staging" && process.env.DEMO_SEED_ALLOWED === "1") return;
  throw new Error(
    `Refused ${operation}: demo seed/reset is not allowed in ${env}. Use the dedicated demo environment.`,
  );
}

/**
 * Guard: refuse live accounting when this deployment is the demo app,
 * or when the business is flagged demo.
 */
export function assertAccountingAllowed(input: { isDemoBusiness?: boolean; reason?: string }) {
  if (isDemoEnvironment()) {
    throw new Error(`Refused accounting sync: demo environment cannot enqueue live accounting (${input.reason || "demo_env"}).`);
  }
  if (input.isDemoBusiness) {
    throw new Error(`Refused accounting sync: demo business cannot enqueue live accounting (${input.reason || "demo_business"}).`);
  }
}

/**
 * Detect accidental cross-wiring of Supabase URL vs declared environment.
 * Soft warnings only — hard-fail when SATVASEEKR_STRICT_ENV=1.
 */
export function validateEnvironmentDatabaseBinding(): { ok: boolean; warnings: string[] } {
  const env = getAppEnvironment();
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").toLowerCase();
  const expectedHint = (process.env.SATVASEEKR_EXPECTED_DB_HINT || "").toLowerCase();
  const warnings: string[] = [];

  if (expectedHint && url && !url.includes(expectedHint)) {
    warnings.push(`Supabase URL does not contain expected hint "${expectedHint}" for ${env}.`);
  }
  if (env === "production" && (url.includes("demo") || expectedHint.includes("demo"))) {
    warnings.push("Production environment appears bound to a demo-like database URL.");
  }
  if (env === "demo" && (url.includes("prod") || expectedHint.includes("prod"))) {
    warnings.push("Demo environment appears bound to a production-like database URL.");
  }

  if (warnings.length && process.env.SATVASEEKR_STRICT_ENV === "1") {
    return { ok: false, warnings };
  }
  return { ok: true, warnings };
}

export function getOperationalBackendMode(): "supabase" | "local" {
  if (process.env.NEXT_PUBLIC_OPERATIONAL_BACKEND === "supabase") return "supabase";
  if (isDemoEnvironment() && process.env.NEXT_PUBLIC_SUPABASE_URL) return "supabase";
  return "local";
}

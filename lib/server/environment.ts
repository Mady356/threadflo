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

export const PRODUCTION_SUPABASE_REF = "hedaspnaeqwekzdeuukd";
export const STAGING_SUPABASE_REF = "zfxfdnwidxkwbznmnwoy";

function decodeJwtSegment(segment: string): string {
  const b64 = segment.replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  if (typeof Buffer !== "undefined") return Buffer.from(padded, "base64").toString("utf8");
  return atob(padded);
}

/** New Supabase publishable and secret keys are not JWTs, so they carry no project ref. */
export function isOpaqueSupabaseKey(token: string | undefined) {
  return Boolean(token && /^sb_(publishable|secret)_/.test(token));
}

export function supabaseProjectRefFromJwt(token: string | undefined): string | null {
  if (!token || isOpaqueSupabaseKey(token)) return null;
  const segment = token.split(".")[1];
  if (!segment) return null;
  try {
    const json = JSON.parse(decodeJwtSegment(segment)) as { ref?: unknown };
    return typeof json.ref === "string" && json.ref ? json.ref : null;
  } catch {
    return null;
  }
}

export function supabaseProjectRefFromUrl(url: string | undefined): string | null {
  const match = (url || "").match(/https:\/\/([a-z0-9]+)\.supabase\.co/i);
  return match?.[1] || null;
}

/** Refuses mixed or cross-environment Supabase credentials. Does not read secret values into logs. */
export function databaseKeyBindingProblems(input: {
  declaredEnv?: string;
  url?: string;
  anonKey?: string;
  serviceKey?: string;
  nodeEnv?: string;
  vercelEnv?: string;
  nextPhase?: string;
  operationalBackend?: string;
  requireServiceKey?: boolean;
}): string[] {
  const problems: string[] = [];
  const declared = (input.declaredEnv || "").trim().toLowerCase();
  const vercelEnv = (input.vercelEnv || "").trim().toLowerCase();
  const building = input.nextPhase === "phase-production-build";
  const urlRef = supabaseProjectRefFromUrl(input.url);
  const anonOpaque = isOpaqueSupabaseKey(input.anonKey);
  const serviceOpaque = isOpaqueSupabaseKey(input.serviceKey);
  const anonRef = supabaseProjectRefFromJwt(input.anonKey);
  const serviceRef = supabaseProjectRefFromJwt(input.serviceKey);
  const keyRefs = [anonRef, serviceRef].filter((ref): ref is string => Boolean(ref));
  const missingDeclaredOnProductionRuntime = input.nodeEnv === "production"
    && !declared
    && vercelEnv !== "preview"
    && vercelEnv !== "development"
    && !building;
  const productionDeployment = declared === "production"
    || vercelEnv === "production"
    || missingDeclaredOnProductionRuntime;

  if (urlRef && keyRefs.some((ref) => ref !== urlRef)) {
    problems.push("Supabase key project does not match NEXT_PUBLIC_SUPABASE_URL.");
  }
  if (productionDeployment) {
    if (!declared) problems.push("Declared environment is missing.");
    if (urlRef !== PRODUCTION_SUPABASE_REF) problems.push("Supabase URL points to the wrong project.");
    const anonFromAnotherProject = anonOpaque ? false : !anonRef || anonRef !== PRODUCTION_SUPABASE_REF;
    const serviceFromAnotherProject = serviceOpaque ? false : Boolean(serviceRef && serviceRef !== PRODUCTION_SUPABASE_REF);
    const serviceMissing = input.requireServiceKey === true && !serviceOpaque && !serviceRef;
    const keysFromAnotherProject = anonFromAnotherProject
      || serviceFromAnotherProject
      || serviceMissing
      || keyRefs.some((ref) => ref !== PRODUCTION_SUPABASE_REF);
    if (keysFromAnotherProject) problems.push("Configured Supabase keys belong to another project.");
    if (input.operationalBackend !== "supabase") problems.push("The required operational backend is disabled.");
  }
  if (declared === "staging" && (urlRef === PRODUCTION_SUPABASE_REF || keyRefs.includes(PRODUCTION_SUPABASE_REF))) {
    problems.push("Staging must not use production Supabase credentials.");
  }
  if (input.nodeEnv === "development" && (urlRef === PRODUCTION_SUPABASE_REF || keyRefs.includes(PRODUCTION_SUPABASE_REF))) {
    problems.push("Local development must stay on the staging Supabase project.");
  }
  return problems;
}

export function assertDatabaseKeysMatchDeployment(options: { requireServiceKey?: boolean } = {}) {
  const declared = process.env.SATVASEEKR_APP_ENV || process.env.NEXT_PUBLIC_SATVASEEKR_APP_ENV || "";
  const problems = databaseKeyBindingProblems({
    declaredEnv: declared,
    url: process.env.NEXT_PUBLIC_SUPABASE_URL,
    anonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
    nodeEnv: process.env.NODE_ENV,
    vercelEnv: process.env.VERCEL_ENV,
    nextPhase: process.env.NEXT_PHASE,
    operationalBackend: process.env.NEXT_PUBLIC_OPERATIONAL_BACKEND,
    // Middleware, browser auth, and ordinary server clients use the anon key.
    // Only privileged admin clients should require the service-role key.
    requireServiceKey: options.requireServiceKey === true,
  });
  if (problems.length) {
    throw new Error(problems[0]);
  }
}

/**
 * Detect accidental cross-wiring of Supabase URL vs declared environment.
 * Hard-fails when SATVASEEKR_STRICT_ENV=1. Production key mismatches are also refused at client creation.
 */
export function validateEnvironmentDatabaseBinding(): { ok: boolean; warnings: string[] } {
  const env = getAppEnvironment();
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").toLowerCase();
  const expectedHint = (process.env.SATVASEEKR_EXPECTED_DB_HINT || "").toLowerCase();
  const warnings: string[] = [...databaseKeyBindingProblems({
    declaredEnv: process.env.SATVASEEKR_APP_ENV || process.env.NEXT_PUBLIC_SATVASEEKR_APP_ENV || "",
    url: process.env.NEXT_PUBLIC_SUPABASE_URL,
    anonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
  })];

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

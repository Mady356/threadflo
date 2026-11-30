import { CONNECT_CONTRACT_VERSION } from "./contract";

export type IntegrationEnvironment = "research" | "connect";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Unset means the existing research deployment. Connect must opt in. */
export function integrationEnvironment(env: NodeJS.ProcessEnv = process.env): IntegrationEnvironment {
  const value = env.THREADFLO_INTEGRATION_ENVIRONMENT?.trim() || "research";
  if (value !== "research" && value !== "connect") throw new Error(`THREADFLO_INTEGRATION_ENVIRONMENT must be research or connect`);
  return value;
}

export function allowsSyntheticDatabaseHost(hostname: string, env: NodeJS.ProcessEnv = process.env) {
  if (LOOPBACK.has(hostname)) return true;
  return hostname === "db" && integrationEnvironment(env) === "connect" && env.CONNECT_SYNTHETIC === "1" && env.RESEARCH_LIVE_MODE !== "authorized";
}

/**
 * Process boundary between research and Connect. The historical env var
 * RESEARCH_CREDENTIAL_PRIVATE_KEYS still holds the worker key; THREADFLO_KEY_SCOPE
 * says which deployment that key belongs to.
 */
export function assertDatabaseBoundary(url: string, env: NodeJS.ProcessEnv = process.env) {
  const host = new URL(url).hostname;
  const name = integrationEnvironment(env);
  const scope = env.THREADFLO_KEY_SCOPE?.trim();
  if (scope && scope !== name) throw new Error(`THREADFLO_KEY_SCOPE is ${scope}; this process is ${name}`);
  if (name === "connect" && scope !== "connect") throw new Error("Connect requires THREADFLO_KEY_SCOPE=connect");
  if (name === "connect" && env.RESEARCH_LIVE_MODE === "authorized") throw new Error("Connect live provider access is disabled");
  if (env.CONNECT_DATABASE_URL && env.RESEARCH_WORKER_DATABASE_URL && env.CONNECT_DATABASE_URL === env.RESEARCH_WORKER_DATABASE_URL)
    throw new Error("Connect and research cannot share a database URL");
  if (env.RESEARCH_CREDENTIAL_PRIVATE_KEYS && env.CONNECT_CREDENTIAL_PRIVATE_KEYS)
    throw new Error("Set only RESEARCH_CREDENTIAL_PRIVATE_KEYS and mark it with THREADFLO_KEY_SCOPE");
  const dev = env.NODE_ENV === "development" || env.RESEARCH_DEV_IDENTITY === "1";
  if (dev && /(^|\.)supabase\.(co|com)$/.test(host)) throw new Error("Development credentials cannot access a hosted Supabase database");
  if (name === "connect" && env.CONNECT_SYNTHETIC === "1" && env.RESEARCH_LIVE_MODE === "authorized")
    throw new Error("Synthetic Connect cannot fall back to live providers");
}

export const connectContractVersion = CONNECT_CONTRACT_VERSION;

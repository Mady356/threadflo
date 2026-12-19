import { ResearchError, type AdapterManifest, type HttpRequest } from "./contract";
import { allowsSyntheticDatabaseHost, integrationEnvironment } from "./environment";
import { trialRule, type TrialPhase } from "./trial-rules";

/**
 * Fixture-only gate. Until live research is separately authorized, nothing in research may reach a real provider:
 *   - adapters whose manifest is not `synthetic` are refused (web request time and again at worker execution time);
 *   - the real HTTPS transport refuses every request.
 * Live access needs ALL of:
 *   RESEARCH_LIVE_MODE=authorized, RESEARCH_LIVE_AUTHORIZATION_REF=<approval reference>,
 *   RESEARCH_LIVE_PROVIDERS listing the provider id, the same reference recorded in the research store
 *   (store_meta 'live_authorization', checked by the worker), and a process that is not a preview, PR or CI build.
 * It is environment- and database-driven on the server. No UI control can open it.
 */
export function liveStatus(env: NodeJS.ProcessEnv = process.env): { live: boolean; reason: string; reference?: string } {
  if (env.VERCEL_ENV === "preview" || env.VERCEL_GIT_PULL_REQUEST_ID || env.CI) return { live: false, reason: "preview, pull-request and CI builds are fixture-only" };
  if (env.RESEARCH_FIXTURE_TESTING === "1" || env.RESEARCH_SIMULATORS === "1") return { live: false, reason: "explicit fixture mode blocks provider egress" };
  if (env.RESEARCH_LIVE_MODE !== "authorized") return { live: false, reason: "live research is not authorized (fixture-only mode)" };
  const reference = env.RESEARCH_LIVE_AUTHORIZATION_REF?.trim();
  if (!reference) return { live: false, reason: "RESEARCH_LIVE_AUTHORIZATION_REF is missing" };
  return { live: true, reason: "authorized", reference };
}

const refused = (reason: string) => new ResearchError(`Real provider access is disabled: ${reason}.`, "fixture_only", 403);

/**
 * Provider test suites exercise real (non-synthetic) adapters against fixture transports. RESEARCH_FIXTURE_TESTING=1 admits
 * such adapters in a local, non-production, non-hosted process. It never opens the egress gate: the real HTTPS transport
 * still refuses every request, so only an injected fixture transport can answer.
 */
/** Local simulator mode accepts provider-shaped fixtures only on an isolated loopback database. */
export function localSimulatorMode(env: NodeJS.ProcessEnv = process.env) {
  if (env.RESEARCH_SIMULATORS !== "1" || env.NODE_ENV === "production" || env.VERCEL_ENV || env.VERCEL_GIT_PULL_REQUEST_ID) return false;
  const database = env.RESEARCH_WORKER_DATABASE_URL ?? (env.RESEARCH_DEV_IDENTITY === "1" ? env.RESEARCH_WEB_DATABASE_URL : undefined);
  try { return allowsSyntheticDatabaseHost(new URL(database ?? "").hostname, env); }
  catch { return false; }
}

export const fixtureTesting = (env: NodeJS.ProcessEnv = process.env) =>
  localSimulatorMode(env) || (env.RESEARCH_FIXTURE_TESTING === "1" && env.NODE_ENV !== "production" &&
    !env.VERCEL_ENV && !env.VERCEL_GIT_PULL_REQUEST_ID && liveStatus(env).live === false);

export function assertProviderPermitted(manifest: Pick<AdapterManifest, "id" | "synthetic">, env: NodeJS.ProcessEnv = process.env) {
  if (integrationEnvironment(env) === "connect" && manifest.synthetic !== true) throw refused("Connect live provider access is disabled");
  if (manifest.synthetic === true) {
    if (liveStatus(env).live) throw refused("synthetic providers cannot use live access");
    if (env.NODE_ENV === "production" || env.VERCEL_ENV || env.VERCEL_GIT_PULL_REQUEST_ID) throw refused("synthetic provider access is local development only");
    return;
  }
  if (fixtureTesting(env)) return;
  const s = liveStatus(env);
  if (!s.live) throw refused(s.reason);
  const allowed = (env.RESEARCH_LIVE_PROVIDERS ?? "").split(",").map((p) => p.trim()).filter(Boolean);
  if (!allowed.includes(manifest.id)) throw refused(`${manifest.id} is not in RESEARCH_LIVE_PROVIDERS`);
}

/** Worker-side second factor: the approval reference must also be recorded in the research store by an administrator. */
export async function assertLiveRecorded(
  tx: { query: (sql: string, p?: unknown[]) => Promise<{ rows: any[] }> },
  manifest: Pick<AdapterManifest, "id" | "synthetic" | "adapterVersion">,
  tenantId: string,
  testTransport = false,
) {
  assertProviderPermitted(manifest);
  if (manifest.synthetic === true || fixtureTesting()) return;
  const reference = liveStatus().reference;
  const { rows: [policy] } = await tx.query(`select
    (select value from research.store_meta where key = 'live_authorization') as reference,
    exists (select 1 from research.store_meta where key = 'fixture_identity') as fixture,
    research.live_provider_approved($1,$2,$3,$4) as consent`, [tenantId, manifest.id, reference, manifest.adapterVersion]);
  if (!policy?.reference || policy.reference !== reference) throw refused("the live authorization reference is not recorded in the research store");
  if (policy.fixture && !(testTransport && process.env.NODE_ENV !== "production" && !process.env.VERCEL_ENV)) throw refused("fixture stores may only use test transports");
  if (!policy.consent) throw refused("tenant approval or merchant consent has expired, been revoked, or is missing");
  if (policy.fixture) return null;
  const { rows: [trial] } = await tx.query("select * from research.trial_worker_policy($1,$2,$3,$4)", [tenantId, manifest.id, reference, manifest.adapterVersion]);
  if (!trial) throw refused("no current account-specific approval for the authenticated deployment");
  return trial as TrialPolicy;
}

/** The approval service owns these values. Browser input never supplies them. */
export interface TrialPolicy {
  provider: string;
  account_id: string;
  origin: string;
  auth_origin: string | null;
  datasets: string[];
  start_date: string | null;
  end_date: string | null;
  enrollment_open: boolean;
  connection_id: string | null;
  /** Owner-approved reference for a provider whose credential cannot be proven read-only. */
  broad_exception: string | null;
  /** Historical waiver field. The candidate refuses active approvals carrying a waiver. */
  business_exception: string | null;
}

export function assertTrialAccount(policy: TrialPolicy | null | undefined, account: string, connection?: string) {
  if (policy && (account !== policy.account_id || (policy.connection_id && connection !== policy.connection_id)))
    throw refused("the external account or connection is outside the trial approval");
}

const isoDate = (value: unknown): value is string => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
};

export function assertTrialCollection(policy: TrialPolicy | null | undefined, provider: string,
  connection: { id: string; external_account_id: string; credential_epoch: number },
  run: { mode: string; params: { since?: unknown; until?: unknown }; intent_credential_epoch: number },
  dataset: string) {
  if (!policy) return;
  assertTrialAccount(policy, connection.external_account_id, connection.id);
  if (run.intent_credential_epoch !== connection.credential_epoch || !policy.datasets.includes(dataset))
    throw refused("the dataset or credential epoch is outside the trial approval");
  if (provider === "tally.bridge" && run.mode === "full") return;
  // Every OAuth/token trial collects only after the owner binds the verified connection, through a reviewed rule.
  const rule = trialRule(provider);
  if (!rule || !policy.connection_id) throw refused("the collection window or operation is outside the trial approval");
  if (rule.full.includes(dataset) && run.mode === "full") return;
  const end = rule.windowed[dataset];
  const { since, until } = run.params ?? {};
  if (!end || run.mode !== "range" || !isoDate(since) || !isoDate(until) || !policy.start_date || !policy.end_date ||
    (end === "exclusive" ? since >= until : since > until) || since < policy.start_date || until > policy.end_date)
    throw refused("the collection window or operation is outside the trial approval");
}

export function assertTrialOperation(policy: TrialPolicy | null | undefined, kind: string,
  connection?: { id: string; external_account_id: string }) {
  if (!policy) return;
  // OAuth providers enroll through the callback; token providers through the worker connect operation.
  if ((kind === "oauth_connect" || kind === "connect") && policy.enrollment_open) return;
  if (connection && (kind === "health" || kind === "refresh")) {
    assertTrialAccount(policy, connection.external_account_id, connection.id);
    return;
  }
  throw refused("the connection operation is outside the trial approval");
}

/** The adapter's HTTP allowlist and this trial-specific allowlist both apply before transport. */
export function assertTrialRequest(policy: TrialPolicy | null | undefined, phase: TrialPhase, request: HttpRequest,
  window?: { since?: unknown; until?: unknown }, dataset?: string) {
  if (!policy) return;
  if (phase === "enrollment" && !policy.enrollment_open) throw refused("the OAuth enrollment window has closed");
  const rule = trialRule(policy.provider);
  const bounded = window && isoDate(window.since) && isoDate(window.until) ? { since: window.since, until: window.until } : undefined;
  if (rule?.admits(policy, phase, request, new URL(request.url), bounded, dataset)) return;
  throw refused("the provider origin, account or endpoint is outside the trial approval");
}

export function assertEgressPermitted(env: NodeJS.ProcessEnv = process.env) {
  if (env.NODE_ENV !== "production") throw refused("real transport requires an isolated production runtime");
  const s = liveStatus(env);
  if (!s.live) throw refused(s.reason);
}

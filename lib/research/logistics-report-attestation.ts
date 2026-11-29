/** Server-memory provenance check, not a persisted credential or authorization system. */
import type { Credentials } from "./contract";
import { AccessDenied, ResearchError } from "./contract";
import type { Tx } from "./db";

export interface ReportPartitionExpectation {
  accountId: string;
  expectedConnectionId: string | null;
  expectedCredentialEpoch: number | null;
}
type PreparedScope = { actor: string; tenantId: string; provider: string } & ReportPartitionExpectation;
const prepared = new WeakMap<Credentials, PreparedScope>();
export const isReportCohortProvider = (provider: string) => provider === "delhivery" || provider === "delhivery.staging" || provider === "synthetic.delhivery";

export function reportPartitionExpectation(value: unknown): ReportPartitionExpectation {
  const v = value as Partial<ReportPartitionExpectation> | null;
  if (!v || typeof v !== "object" || typeof v.accountId !== "string" || !v.accountId ||
    !(v.expectedConnectionId === null || typeof v.expectedConnectionId === "string" && v.expectedConnectionId.length > 0) ||
    !(v.expectedCredentialEpoch === null || typeof v.expectedCredentialEpoch === "number" && Number.isSafeInteger(v.expectedCredentialEpoch) && v.expectedCredentialEpoch >= 0) ||
    (v.expectedConnectionId === null) !== (v.expectedCredentialEpoch === null))
    throw new AccessDenied("Report partition connection snapshot is missing or invalid; prepare it again from the stored report");
  return { accountId: v.accountId, expectedConnectionId: v.expectedConnectionId, expectedCredentialEpoch: v.expectedCredentialEpoch };
}

/** Web has SELECT-only connection access, so share a transaction-scoped account lock with worker/enqueue paths. */
export async function lockReportAccount(tx: Tx, tenantId: string, provider: string, accountId: string) {
  await tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`research-report-cohort:${JSON.stringify([tenantId, provider, accountId])}`]);
}

export async function assertNoPendingReportConnection(tx: Tx, tenantId: string, provider: string, accountId: string) {
  const pending = (await tx.query(
    "select id from research.connection_ops where tenant_id=$1 and provider=$2 and kind='connect' and status in ('queued','running') and params->'report_partition'->>'accountId'=$3 limit 1",
    [tenantId, provider, accountId])).rows[0];
  if (pending) throw new ResearchError("A report partition connection is pending; wait for the worker before collecting or selecting another partition", "cohort_connection_pending", 409);
}

export async function assertReportConnectionSnapshot(tx: Tx, tenantId: string, provider: string, expected: ReportPartitionExpectation, rowLock = false) {
  const current = (await tx.query(`select id, credential_epoch from research.connections where tenant_id=$1 and provider=$2 and external_account_id=$3${rowLock ? " for update" : ""}`,
    [tenantId, provider, expected.accountId])).rows[0];
  if ((current?.id ?? null) !== expected.expectedConnectionId || (current?.credential_epoch ?? null) !== expected.expectedCredentialEpoch)
    throw new ResearchError("Report partition connection changed after preparation; select the partition again", "cohort_connection_changed", 409);
  if (current) {
    const live = (await tx.query("select id from research.import_runs where connection_id=$1 and status in ('queued','running') limit 1", [current.id])).rows[0];
    if (live) throw new ResearchError("Finish or cancel the current cohort collection before selecting another partition", "cohort_run_active", 409);
  }
}

/** Called only after shared tenant consent, document ownership/hash and report rows were checked. */
export function preparedReportCredentials(credentials: Credentials, scope: PreparedScope): Credentials {
  const expected = reportPartitionExpectation(scope);
  if (!isReportCohortProvider(scope.provider) || credentials.account_id !== expected.accountId) throw new AccessDenied("Report credentials and prepared account differ");
  prepared.set(credentials, { ...scope, ...expected });
  return credentials;
}

/** JSON callers cannot supply this process-local evidence by adding fields to credentials. */
export function assertReportCredentialsPrepared(credentials: Credentials, scope: { actor: string; tenantId: string; provider: string }) {
  const proof = prepared.get(credentials);
  if (!proof || proof.actor !== scope.actor || proof.tenantId !== scope.tenantId || proof.provider !== scope.provider)
    throw new AccessDenied("Delhivery connection requires the authorized stored-report workflow; a supplied AWB list or report JSON is insufficient");
  prepared.delete(credentials);
  const expected = reportPartitionExpectation(proof);
  if (credentials.account_id !== expected.accountId) throw new AccessDenied("Prepared report account changed before connection");
  return expected;
}

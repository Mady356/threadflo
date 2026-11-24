import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import pg from "pg";

// Proposed operator tooling, not authorization. This file has never been run against a hosted database.
export const PROJECT = "hedaspnaeqwekzdeuukd";
export const VERSION = "20261124064921";
export const NAME = "production_stock_security_remediation";
export const SOURCE_SHA256 = "aea64986ddb6181af06ba4510aa78cab917a43f11fe256c8e5c6e83d7af48930";
export const STOCK = "apply_stock_delta(uuid,uuid,uuid,numeric,text[],text,uuid,text,text,numeric)";
const VIEWS = ["product_current_status_view", "stock_by_location_view"];
const sourceUrl = new URL(`../supabase/migrations/${VERSION}_${NAME}.sql`, import.meta.url);
const queryUrl = new URL("../docs/security/security-closeout-catalog.sql", import.meta.url);
export const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
export const canonical = (value: unknown): string => JSON.stringify(value, (_, item) => item && typeof item === "object" && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);
export type Snapshot = Record<string, any>;

export async function reviewedSource() {
  const bytes = await readFile(sourceUrl);
  assert.equal(sha256(bytes), SOURCE_SHA256, "STOP: candidate bytes differ from reviewed SHA-256");
  const source = bytes.toString("utf8"), first = "\nbegin;\n", last = "commit;\n";
  const offset = source.indexOf(first);
  assert(offset >= 0 && source.indexOf(first, offset + 1) === -1 && source.endsWith(last), "STOP: pinned transaction boundaries differ");
  // Only the two outer boundaries are removed. Every intervening byte, including comments, is preserved.
  const body = source.slice(0, offset + 1) + source.slice(offset + first.length, -last.length);
  assert(!/^\s*(begin|commit|rollback)\s*;/gmi.test(body), "STOP: unexpected additional transaction control");
  return { source, body, sourceSha256: SOURCE_SHA256, bodySha256: sha256(body) };
}

export async function snapshot(client: pg.Client): Promise<Snapshot> {
  return (await client.query(await readFile(queryUrl, "utf8"))).rows[0].audit;
}
const stock = (s: Snapshot) => s.functions.find((f: any) => f.signature.replace(/^public\./, "") === STOCK);
const serviceDefaults = (s: Snapshot) => s.defaults.flatMap((d: any) => (d.grants || []).filter((g: any) => g.grantee === "service_role").map((g: any) => ({ owner: d.owner, schema: d.schema, kind: d.kind, ...g })));
const targetedDefault = (d: any) => d.owner === "postgres" && ((d.schema === "*" && d.kind === "f") || (d.schema === "public" && ["f", "r", "S"].includes(d.kind)));
export function checkPreconditions(s: Snapshot) {
  assert(!s.history.some((h: any) => h.version === VERSION), "STOP: migration version already recorded; do not replay or repair");
  assert.equal(s.identity.currentUser, "postgres"); assert.equal(s.identity.sessionUser, "postgres");
  assert.equal(Math.floor(Number(s.identity.versionNum) / 10000), 17, "STOP: target must remain PostgreSQL 17");
  const f = stock(s); assert(f, "STOP: exact stock signature absent");
  assert.equal(f.owner, "postgres"); assert.equal(f.bodyMd5, "c7fa1b6127200d495808b6e7fb565331");
  assert.equal(f.securityDefiner, true); assert.deepEqual(f.config, ["search_path=public"]);
  assert.equal(f.anonExecute, true); assert.equal(f.authenticatedExecute, true); assert.equal(f.serviceExecute, true);
  assert.equal(s.views.length, 2);
  for (const view of s.views) { assert(VIEWS.includes(view.name)); assert.equal(view.owner, "postgres"); assert(!view.options?.includes("security_invoker=true")); assert.equal(view.anonSelect, true); assert.equal(view.authenticatedSelect, true); assert.equal(view.serviceSelect, true); }
  assert(s.historySchema.canInsert && s.historySchema.canSelect && s.historySchema.schemaUsage, "STOP: history permission missing");
  for (const [name, type] of [["version", "text"], ["name", "text"], ["statements", "text[]"]]) assert(s.historySchema.columns.some((c: any) => c.name === name && c.type === type), `STOP: unsupported history column ${name}`);
}
export function checkPostconditions(before: Snapshot, after: Snapshot) {
  for (const key of ["identity", "roles", "memberships", "relations", "policies", "historySchema", "extensions"]) assert.equal(canonical(after[key]), canonical(before[key]), `STOP: unrelated ${key} changed`);
  assert.equal(canonical(after.functions.filter((f: any) => f.signature.replace(/^public\./, "") !== STOCK)), canonical(before.functions.filter((f: any) => f.signature.replace(/^public\./, "") !== STOCK)), "STOP: unrelated function or wrapper changed");
  const f = stock(after), old = stock(before);
  assert.equal(canonical({ ...f, acl: null, anonExecute: null, authenticatedExecute: null }), canonical({ ...old, acl: null, anonExecute: null, authenticatedExecute: null }), "STOP: stock body/mode/owner/config/service changed");
  assert.equal(f.anonExecute, false); assert.equal(f.authenticatedExecute, false); assert.equal(f.serviceExecute, true);
  for (const view of after.views) {
    const previous = before.views.find((v: any) => v.name === view.name);
    assert.equal(view.owner, previous.owner); assert.equal(view.definitionMd5, previous.definitionMd5);
    assert.equal(canonical(view.columns.map(({ acl, ...column }: any) => column)), canonical(previous.columns.map(({ acl, ...column }: any) => column)));
    assert(view.options?.includes("security_invoker=true"));
    for (const p of ["anonSelect", "anonColumnSelect", "authenticatedSelect", "authenticatedColumnSelect"]) assert.equal(view[p], false);
    assert.equal(view.serviceSelect, true);
  }
  assert.equal(canonical(after.defaults.filter((d: any) => !targetedDefault(d))), canonical(before.defaults.filter((d: any) => !targetedDefault(d))), "STOP: unrelated/platform defaults changed");
  assert.equal(canonical(serviceDefaults(after)), canonical(serviceDefaults(before)), "STOP: existing service default grants changed");
  assert(after.defaults.some((d: any) => d.owner === "postgres" && d.schema === "*" && d.kind === "f"), "STOP: global PUBLIC function default remains implicit");
  for (const d of after.defaults.filter(targetedDefault)) for (const g of d.grants || []) assert(!["PUBLIC", "anon", "authenticated"].includes(g.grantee), "STOP: targeted future defaults retain client grant");
  assert.equal(canonical(after.history.filter((h: any) => h.version !== VERSION)), canonical(before.history));
  const recorded = after.history.filter((h: any) => h.version === VERSION);
  assert.equal(recorded.length, 1); assert.equal(recorded[0].name, NAME); assert.equal(recorded[0].statementCount, 1);
}

// The caller owns the connection. Tests call this only on self-created disposable PostgreSQL.
export async function applyAtomically(client: pg.Client, approvedBaseline: Snapshot, testHooks: { beforeCommit?: () => Promise<void> } = {}) {
  const reviewed = await reviewedSource();
  let commitSent = false;
  try {
    await client.query("begin");
    await client.query("set local lock_timeout='5s'; set local statement_timeout='60s'; set local idle_in_transaction_session_timeout='60s'");
    await client.query("select pg_advisory_xact_lock($1::bigint)", [VERSION]);
    const before = await snapshot(client); checkPreconditions(before);
    assert.equal(canonical(before), canonical(approvedBaseline), "STOP: live catalog differs from owner-reviewed baseline");
    await client.query(reviewed.body);
    // Archive the complete original reviewed file (including its boundaries), not a fabricated history backfill.
    await client.query("insert into supabase_migrations.schema_migrations(version,name,statements) values($1,$2,$3::text[])", [VERSION, NAME, [reviewed.source]]);
    const after = await snapshot(client); checkPostconditions(before, after);
    const archived = (await client.query("select statements from supabase_migrations.schema_migrations where version=$1", [VERSION])).rows[0].statements;
    assert.deepEqual(archived, [reviewed.source], "STOP: recorded source bytes do not match reviewed source");
    if (testHooks.beforeCommit) await testHooks.beforeCommit();
    commitSent = true;
    await client.query("commit");
    return { sourceSha256: reviewed.sourceSha256, executedBodySha256: reviewed.bodySha256, before, after };
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    if (commitSent) throw new Error("COMMIT_OUTCOME_UNVERIFIED: stop; reconnect and inspect exact history/source hash and metadata. Never retry blindly.");
    throw error;
  }
}

function argument(name: string) { const at = process.argv.indexOf(name); assert(at >= 0 && process.argv[at + 1] && !process.argv[at + 1].startsWith("--"), `STOP: ${name} required`); return process.argv[at + 1]; }
const required = (value: unknown, label: string) => { assert(typeof value === "string" && value.trim().length >= 3 && !/^(BLOCKED|TODO|REQUIRED|UNKNOWN|UNAPPROVED|NOT[_ ]GRANTED|<)/i.test(value), `STOP: ${label} unresolved`); };
export function validateAuthorization(auth: Record<string, any>, expected: Record<string, string>, now = Date.now()) {
  assert.equal(auth.decision, "AUTHORIZED_PRODUCTION_EXECUTION");
  for (const [key, value] of Object.entries(expected)) assert.equal(auth[key], value, `STOP: authorization ${key} mismatch`);
  for (const key of ["ownerIdentity", "ownerDecisionReference", "deploymentOperator", "verificationOperator", "backupVerificationOperator", "restoreOwner", "backupOrPitrId", "backupVerificationEvidence", "toolApprovalReference", "changeWindowReference"]) required(auth[key], key);
  for (const key of ["ownerApprovedAt", "backupRestorePointAt", "backupVerifiedAt", "windowStartsAt", "windowEndsAt", "projectProofCapturedAt", "baselineCapturedAt"]) assert(Number.isFinite(Date.parse(auth[key])), `STOP: ${key} unresolved`);
  for (const key of ["projectProofCapturedAt", "baselineCapturedAt"]) assert(Date.parse(auth[key]) <= now && now - Date.parse(auth[key]) <= 15 * 60 * 1000, `STOP: ${key} older than 15 minutes or in future`);
  assert(Date.parse(auth.backupRestorePointAt) <= Date.parse(auth.backupVerifiedAt) && Date.parse(auth.backupVerifiedAt) <= now && Date.parse(auth.ownerApprovedAt) <= now);
  assert(Date.parse(auth.windowStartsAt) <= now && now <= Date.parse(auth.windowEndsAt), "STOP: outside authorized change window");
  assert.equal(auth.lockTimeout, "5s"); assert.equal(auth.statementTimeout, "60s");
  assert.equal(auth.historyRepresentation, "one text[] element containing exact reviewed source file including BEGIN/COMMIT");
}
async function cli() {
  assert(process.argv.includes("--capture") !== process.argv.includes("--apply"), "Use exactly one: --capture or --apply. No default execution.");
  const outputPath = argument("--output");
  const projectBytes = await readFile(argument("--project-proof")), proof = JSON.parse(projectBytes.toString("utf8"));
  assert.equal(proof.id, PROJECT); assert.equal(proof.status, "ACTIVE_HEALTHY");
  assert.equal(proof.database?.host, `db.${PROJECT}.supabase.co`); assert.equal(proof.database?.postgres_engine, "17"); assert.equal(proof.region, "ap-southeast-1");
  const proofCapturedAt = argument("--project-proof-captured-at"), proofAge = Date.now() - Date.parse(proofCapturedAt);
  assert(proofAge >= 0 && proofAge <= 15 * 60 * 1000, "STOP: project proof older than 15 minutes or in future");
  assert.equal(process.env.PGHOST, `db.${PROJECT}.supabase.co`, "STOP: exact production direct host required; no pooler/URL fallback");
  assert.equal(process.env.PGPORT, "5432"); assert.equal(process.env.PGDATABASE, "postgres"); assert.equal(process.env.PGUSER, "postgres");
  assert(!process.env.DATABASE_URL && !process.env.PGSERVICE, "STOP: ambiguous connection overrides");
  const ca = await readFile(argument("--ssl-root-cert"), "utf8");
  let auth: Record<string, any> | undefined, baseline: Snapshot | undefined;
  if (process.argv.includes("--apply")) {
    const baselineBytes = await readFile(argument("--baseline")); baseline = JSON.parse(baselineBytes.toString("utf8"));
    const decisionBytes = await readFile(argument("--owner-decision"));
    const parsedAuth: Record<string, any> = JSON.parse(await readFile(argument("--authorization"), "utf8"));
    validateAuthorization(parsedAuth, { projectId: PROJECT, migrationVersion: VERSION, sourceSha256: SOURCE_SHA256, tool: "node-pg-one-transaction-v1", operatorScriptSha256: sha256(await readFile(fileURLToPath(import.meta.url))), catalogQuerySha256: sha256(await readFile(queryUrl)), baselineSha256: sha256(baselineBytes), projectProofSha256: sha256(projectBytes), ownerDecisionSha256: sha256(decisionBytes) });
    assert.equal(parsedAuth.projectProofCapturedAt, proofCapturedAt, "STOP: project proof capture timestamp differs from approved manifest");
    assert.equal(process.env.THREADFLO_AUTHORIZED_OPERATOR_ID, parsedAuth.deploymentOperator, "STOP: operator identity mismatch");
    auth = parsedAuth;
  }
  const client = new pg.Client({ host: process.env.PGHOST, port: 5432, database: "postgres", user: "postgres", ssl: { rejectUnauthorized: true, ca }, connectionTimeoutMillis: 10000, application_name: "threadflo-security-closeout" });
  // Reserve a new evidence path before connecting or mutating; a previous run's evidence is never overwritten.
  await writeFile(outputPath, "", { mode: 0o600, flag: "wx" });
  let commitConfirmed = false;
  try {
    await client.connect();
    if (baseline && auth) {
      const result = await applyAtomically(client, baseline);
      commitConfirmed = true;
      const post = await snapshot(client); checkPostconditions(result.before, post);
      await writeFile(outputPath, JSON.stringify({ appliedAt: new Date().toISOString(), projectId: PROJECT, ...result, postCommit: post }, null, 2) + "\n", { mode: 0o600, flag: "w" });
      console.log("COMMITTED: exact standalone security migration and one history row. Metadata postflight passed. No application operation was invoked.");
    } else {
      await client.query("begin read only"); const catalog = await snapshot(client); await client.query("rollback");
      await writeFile(outputPath, JSON.stringify(catalog, null, 2) + "\n", { mode: 0o600, flag: "w" });
      console.log("CAPTURED: metadata only. No migration executed.");
    }
  } catch (error) {
    if (commitConfirmed) throw new Error("COMMIT_CONFIRMED_POSTFLIGHT_OR_EVIDENCE_FAILED: stop; independently recapture metadata/history and preserve output. Do not reapply.");
    throw error;
  } finally { await client.end().catch(() => undefined); }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) cli().catch(error => { console.error(`STOP: ${error instanceof Error ? error.message.split("\n")[0] : "operator failure"}`); process.exitCode = 1; });

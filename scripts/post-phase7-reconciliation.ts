import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import pg from "pg";
import { PLATFORM, migrationFiles, migrationText, startCluster } from "./vision-real-schema-harness";

// READ-ONLY hosted inputs; all SQL execution below is confined to a newly created loopback cluster.
type Item = Record<string, any>;
type Catalog = Record<string, Item[]>;
const evidence = new URL("../docs/integration/evidence/", import.meta.url);
const load = async (name: string) => JSON.parse(await readFile(new URL(name, evidence), "utf8"));
const hash = (s: string, algorithm = "sha256") => createHash(algorithm).update(s).digest("hex");
const stable = (value: any): any => Array.isArray(value) ? value.map(stable) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map(k => [k, stable(value[k])])) : value;
const encode = (value: any) => JSON.stringify(stable(value));
const ident = (s: string) => `"${s.replaceAll('"', '""')}"`;
const literal = (s: string) => `'${s.replaceAll("'", "''")}'`;
const categories = ["relations", "functions", "columns", "constraints", "indexes", "triggers", "policies", "eventTriggers", "extensions", "views", "defaults"];
const key = (kind: string, row: Item) => kind === "policies" ? `${row.schemaname}.${row.tablename}.${row.policyname}` : ["columns", "constraints", "indexes", "triggers"].includes(kind) ? `${row.table}.${row.name}` : kind === "defaults" ? `${row.owner}.${row.schema}.${row.kind}` : row.key ?? row.name;
function normalize(kind: string, row: Item) {
  const result = { ...row };
  // ACL item order is not privilege semantics. Preserve grantees, grantors, grant options, PUBLIC and owners.
  if (result.acl) result.acl = `{${result.acl.slice(1, -1).split(",").sort().join(",")}}`;
  for (const field of ["roles", "options"]) if (Array.isArray(result[field])) result[field] = [...result[field]].sort();
  if (kind === "views") { delete result.acl; delete result.owner; delete result.options; delete result.anonSelect; delete result.authenticatedSelect; delete result.serviceSelect; }
  return stable(result);
}
function mapped(catalog: Catalog) {
  const result = new Map<string, Item>();
  for (const kind of categories) for (const row of catalog[kind] ?? []) result.set(`${kind}:${key(kind, row)}`, normalize(kind, row));
  return result;
}
function compare(expected: Map<string, Item>, actual: Map<string, Item>, keys = [...new Set([...expected.keys(), ...actual.keys()])]) {
  return keys.map(k => ({ key: k, expected: expected.get(k) ?? null, actual: actual.get(k) ?? null }))
    .filter(row => encode(row.expected) !== encode(row.actual))
    .map(row => ({ ...row, status: row.actual === null ? "ABSENT" : row.expected === null ? "EXTRA" : "DIFFERS" }));
}
async function main() {
const sql = await readFile(new URL("./post-phase7-catalog-query.sql", import.meta.url), "utf8");
const extras = `select
 (select jsonb_agg(jsonb_build_object('name',c.relname,'definition',pg_get_viewdef(c.oid,true))) from pg_class c where c.relnamespace='public'::regnamespace and c.relkind='v') as views,
 (select jsonb_agg(jsonb_build_object('owner',pg_get_userbyid(d.defaclrole),'schema',n.nspname,'kind',d.defaclobjtype,'acl',d.defaclacl::text)) from pg_default_acl d left join pg_namespace n on n.oid=d.defaclnamespace where n.nspname='public' or d.defaclnamespace=0) as defaults`;
async function snapshot(client: pg.Client): Promise<Catalog> {
  const result = (await client.query(sql)).rows[0].audit;
  Object.assign(result, (await client.query(extras)).rows[0]);
  return result;
}
const production = await load("target-fingerprints-0-parsed.json");
const prodCatalog = await load("target-catalog-0-parsed.json");
production.views = prodCatalog.views;
production.defaults = prodCatalog.defaults.filter((row: Item) => row.schema === "public" || row.schema === null);
const productionMap = mapped(production);
const prodHistory = await load("target-history-0-parsed.json");
const submissionEnvelopes = await load("production-migration-envelope-parsed.json");
const timeoutEnvelope = "set local lock_timeout='5s';\nset local statement_timeout='60s';\n";
const testHistory = await load("target-history-1-parsed.json");
const files = await migrationFiles(true);
if (files.length !== 142) throw new Error(`expected frozen 142 migrations, found ${files.length}`);
const cluster = await startCluster("reconciliation_canonical");
if (typeof cluster === "string") throw new Error(cluster);
const client = cluster.client;
const startedAt = new Date().toISOString();
const migrations: Item[] = [];
const changes: Item[] = [];
let main104: Catalog | undefined;
try {
  await client.query(PLATFORM);
  await client.query("set timezone='UTC'");
  let before = mapped(await snapshot(client));
  for (const file of files) {
    const raw = await readFile(file.url, "utf8");
    await client.query(await migrationText(file));
    const current = await snapshot(client);
    const after = mapped(current);
    const delta = compare(after, before);
    const recorded = prodHistory.find((row: Item) => row.name === file.name.replace(/\.sql$/, "") || row.version === file.name.split("_")[0]);
    const envelope = recorded && submissionEnvelopes.find((row: Item) => row.version === recorded.version);
    const wrapped = raw.replace("begin;\n", `begin;\n${timeoutEnvelope}`);
    const observedEnvelope = envelope && wrapped.startsWith(envelope.prefix) && wrapped.endsWith(envelope.suffix);
    const testRecorded = testHistory.find((row: Item) => row.name === file.name.replace(/^\d+_/, "").replace(/\.sql$/, "") && row.version === file.name.split("_")[0]);
    migrations.push({ migration: file.name, localSha256: hash(raw), localMd5: hash(raw, "md5"), localBytes: Buffer.byteLength(raw),
      productionHistory: recorded ?? null, historyRawMd5Match: recorded ? recorded.statements_md5 === hash(raw, "md5") : null,
      historyStatementBytesMinusRaw: recorded ? recorded.statement_bytes - Buffer.byteLength(raw) : null,
      historyTimeoutEnvelopeMd5: recorded && observedEnvelope ? hash(wrapped, "md5") : null,
      historyTimeoutEnvelopeMatch: recorded && observedEnvelope ? hash(wrapped, "md5") === recorded.statements_md5 && Buffer.byteLength(wrapped) === recorded.statement_bytes : null,
      disposableIntegrationHistory: testRecorded ?? null,
      touchedKeys: delta.map(row => row.key), dataBackfillEffects: /\b(insert\s+into|update\s+\w+\s+set|delete\s+from)\b/i.test(raw) ? "UNVERIFIED: SQL contains DML (including possible function bodies); no hosted business rows read" : "UNVERIFIED: metadata evidence does not establish row effects" });
    changes.push({ migration: file.name, delta });
    if (file.name.startsWith("104_")) main104 = current;
    before = after;
    if (migrations.length % 20 === 0 || migrations.length === files.length) console.log(`catalogued ${migrations.length}/${files.length}`);
  }
  const final = await snapshot(client);
  const finalMap = mapped(final);
  for (const row of migrations) {
    row.productionSchemaDifferences = compare(finalMap, productionMap, row.touchedKeys);
    const differences = row.productionSchemaDifferences;
    row.finalExpectedTouchedKeys = row.touchedKeys.length;
    row.productionMatched = row.touchedKeys.length - differences.length;
    row.productionAbsent = differences.filter((d: Item) => d.status === "ABSENT").length;
    row.productionDiffers = differences.filter((d: Item) => d.status !== "ABSENT").length;
    row.productionSchemaState = !row.touchedKeys.length ? "NO_CATALOG_DELTA" : !differences.length ? "PRESENT" : differences.length === row.touchedKeys.length && row.productionAbsent === differences.length ? "ABSENT" : "PARTIAL_OR_DIFFERS";
    row.main104SchemaDifferences = Number(row.migration.split("_")[0]) <= 104 ? compare(mapped(main104!), productionMap, row.touchedKeys) : null;
    row.staging = "BLOCKED (INACTIVE; no direct catalogue inspection)";
    row.requiredAction = Number(row.migration.split("_")[0]) <= 104 ? (differences.length ? "INVESTIGATE observed differences; do not replay historical migration; verify data effects and recorded submission text" : "SCHEMA EFFECTS PRESENT; verify data effects/history; no automatic replay") : "CANDIDATE APPLY in dependency order only after target compatibility, backup and owner authorization; verify data effects";
    if (/^(017_|020_)/.test(row.migration)) row.requiredAction = "DRAFT ADDITIVE GAP PATCH for observed missing accounting objects/index and future training default only; duplicate preflight and separate reviewed migration required; do not replay whole historical migration";
  }
  await mkdir(evidence, { recursive: true });
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const output = { startedAt, finishedAt: new Date().toISOString(), commit, postgres: (await client.query("show server_version")).rows[0].server_version,
    boundaries: { hostedWrites: false, hostedBusinessRowsRead: false, staging: "BLOCKED (INACTIVE)", schemaOnlyReconstruction: true, dataBackfillEffects: "UNVERIFIED" },
    normalization: ["JSON object field order and catalogue row order ignored by stable keys", "ACL item order sorted; grantees, grantors, privilege letters and grant options preserved", "Policy roles and relation options arrays sorted", "View bodies compared separately from relation ACL/owner/options", "No function-body whitespace, ACL content, RLS, policies, constraints, defaults or index definitions normalized away", "Supabase platform schemas/auth/storage roles are stand-ins; pgvector is extensions.vector domain over real[]; platform extensions/event triggers must be evaluated separately"],
    counts: { migrations: migrations.length, numbered: files.filter(f => /^\d{3}_/.test(f.name)).length, timestamped: files.filter(f => /^\d{14}_/.test(f.name)).length, productionHistory: prodHistory.length },
    main104Differences: compare(mapped(main104!), productionMap), finalDifferences: compare(finalMap, productionMap), migrations };
  // Reconstruct only from observed catalogue facts. These destructive reverse-DDL operations are NEVER a release plan:
  // they remove canonical-only objects in an EMPTY disposable schema to reproduce the older captured production shape.
  const target = await cluster.connect("reconciliation_target");
  await target.query(PLATFORM);
  await target.query("set timezone='UTC'");
  for (const file of files.filter(f => Number(f.name.split("_")[0]) <= 104)) await target.query(await migrationText(file));
  const reconstructionSql: string[] = [];
  const execute = async (statement: string) => { await target.query(statement); reconstructionSql.push(statement); };
  await execute("create role supabase_admin nologin noinherit");
  for (const table of ["accounting_sync_attempts", "accounting_posting_policies", "accounting_financial_cache", "accounting_bridge_devices"]) {
    if (production.relations.some((row: Item) => row.key === table)) throw new Error(`reconstruction assumption changed: ${table}`);
    await execute(`drop table public.${ident(table)} cascade`);
  }
  await execute("drop trigger accounting_transactions_outbox on public.accounting_transactions; drop function public.accounting_outbox_from_transaction(); alter table public.accounting_connections drop column is_primary; drop index public.accounting_sync_events_open_uidx; drop index public.intelligence_training_example_version_idx");
  for (const name of ["accounting_connections_provider_check", "accounting_sync_events_status_check"]) {
    const observed = production.constraints.find((row: Item) => row.name === name);
    await execute(`alter table public.${ident(observed.table)} drop constraint ${ident(name)}; alter table public.${ident(observed.table)} add constraint ${ident(name)} ${observed.definition}`);
  }
  const trainingDefault = production.columns.find((row: Item) => row.table === "intelligence_training_examples" && row.name === "data_use").default;
  await execute(`alter table public.intelligence_training_examples alter column data_use set default ${trainingDefault}`);
  for (const row of production.relations) {
    if (!["r", "p"].includes(row.kind)) continue;
    await execute(`alter table public.${ident(row.key)} ${row.rls ? "enable" : "disable"} row level security; alter table public.${ident(row.key)} ${row.forceRls ? "force" : "no force"} row level security`);
  }
  for (const row of prodCatalog.views) {
    await execute(`create or replace view public.${ident(row.name)} as ${row.definition}`);
    if (row.options?.length) await execute(`alter view public.${ident(row.name)} set (${row.options.join(",")})`);
    else await execute(`alter view public.${ident(row.name)} reset (security_invoker, security_barrier)`);
  }
  const autoRls = prodCatalog.functions.find((row: Item) => row.name === "rls_auto_enable");
  await execute(autoRls.definition);
  await execute("create event trigger ensure_rls on ddl_command_end execute function public.rls_auto_enable()");
  const privilege: Record<string, string> = { a: "INSERT", r: "SELECT", w: "UPDATE", d: "DELETE", D: "TRUNCATE", x: "REFERENCES", t: "TRIGGER", m: "MAINTAIN", X: "EXECUTE", U: "USAGE" };
  async function acl(statement: string, raw: string | null, roles: string[]) {
    if (!raw) return; // Captured target objects have explicit ACLs; null owner-only grants would need a separate case.
    await execute(`REVOKE ALL ${statement} FROM ${[...new Set(["public", ...roles])].map(r => r === "public" ? "public" : ident(r)).join(",")}`);
    for (const item of raw.slice(1, -1).split(",")) {
      const [role, grant] = item.split("=");
      const bits = grant.split("/")[0];
      if (bits.includes("*")) throw new Error("grant-option reconstruction requires explicit handling");
      const privileges = [...bits].map(bit => privilege[bit]);
      if (privileges.some(p => !p)) throw new Error(`unknown ACL ${item}`);
      if (privileges.length) await execute(`GRANT ${privileges.join(",")} ${statement} TO ${role ? ident(role) : "public"}`);
    }
  }
  // Make owner/grantor/ACL equality measurable, including pg_trgm's hosted supabase_admin owner.
  const roles = ["postgres", "supabase_admin", "anon", "authenticated", "service_role"];
  for (const row of production.functions) {
    if (!(await target.query("select to_regprocedure($1) present", [`public.${row.key}`])).rows[0].present) throw new Error(`unmodeled public function ${row.key}`);
    await execute(`alter function public.${row.key} owner to ${ident(row.owner)}`);
    await acl(`ON FUNCTION public.${row.key}`, row.acl, roles);
  }
  for (const row of production.relations) await acl(`ON ${row.kind === "S" ? "SEQUENCE" : "TABLE"} public.${ident(row.key)}`, row.acl, roles);
  for (const row of production.defaults) {
    const object = row.kind === "r" ? "TABLES" : row.kind === "f" ? "FUNCTIONS" : row.kind === "S" ? "SEQUENCES" : null;
    if (!object) continue;
    for (const item of row.acl.slice(1, -1).split(",")) {
      const [role, grant] = item.split("=");
      const privileges = [...grant.split("/")[0]].map(bit => privilege[bit]);
      await execute(`alter default privileges for role ${ident(row.owner)} ${row.schema ? `in schema ${ident(row.schema)}` : ""} grant ${privileges.join(",")} on ${object} to ${role ? ident(role) : "public"}`);
    }
  }
  const reconstructed = await snapshot(target);
  const reconstructionDifferences = compare(productionMap, mapped(reconstructed));
  const platformExceptions = new Set(["eventTriggers:issue_graphql_placeholder", "eventTriggers:pgrst_ddl_watch", "eventTriggers:pgrst_drop_watch", "eventTriggers:issue_pg_cron_access", "eventTriggers:issue_pg_net_access", "eventTriggers:issue_pg_graphql_access", "extensions:vector", "extensions:uuid-ossp", "extensions:pg_stat_statements", "extensions:supabase_vault", "constraints:visual_embeddings.visual_embeddings_check"]);
  const platformOnly = (row: Item) => platformExceptions.has(row.key);
  const unmodeledApplicationDifferences = reconstructionDifferences.filter(row => !platformOnly(row));
  if (unmodeledApplicationDifferences.length) {
    await writeFile(new URL("migration-reconciliation-reconstruction-errors.json", evidence), JSON.stringify(unmodeledApplicationDifferences, null, 2));
    throw new Error(`reconstruction has ${unmodeledApplicationDifferences.length} unmodeled application catalogue differences`);
  }
  await target.query(`do $$ declare b uuid:=gen_random_uuid();g uuid:=gen_random_uuid();e uuid:=gen_random_uuid();l uuid:=gen_random_uuid();p uuid:=gen_random_uuid();c uuid:=gen_random_uuid(); begin
   insert into businesses(id,name) values(b,'Reconciliation synthetic business');
   insert into business_groups(id,name,auth_business_id) values(g,'Reconciliation synthetic group',b);
   insert into company_entities(id,name,business_group_id) values(e,'Reconciliation synthetic branch',g);
   insert into inventory_locations(id,name,company_entity_id,business_group_id) values(l,'Reconciliation synthetic room',e,g);
   insert into products(id,title,status,business_group_id,current_entity_id) values(p,'Reconciliation synthetic piece','active',g,e);
   insert into customers(id,name,phone,business_group_id) values(c,'Reconciliation synthetic customer','0000000000',g);
   insert into inventory_units(id,product_id,company_entity_id,location_id,status,quantity,barcode,metadata) values(gen_random_uuid(),p,e,l,'in_stock',1,'RECONCILIATION-SYNTHETIC','{"unit":"pcs"}');
  end $$`);
  const witnessTables = ["businesses", "business_groups", "company_entities", "inventory_locations", "products", "customers", "inventory_units"];
  const witnessColumns = Object.fromEntries(witnessTables.map(table => [table, reconstructed.columns.filter(row => row.table === table).map(row => row.name)]));
  const witness = async () => {
    const result: Item = {};
    for (const table of witnessTables) result[table] = (await target.query(`select count(*)::int count, md5(string_agg(to_jsonb(t)::text,'|' order by to_jsonb(t)::text)) hash from (select ${witnessColumns[table].map(ident).join(",")} from public.${ident(table)}) t`)).rows[0];
    return result;
  };
  const witnessBefore = await witness();
  const securityPath = process.env.THREADFLO_RECONCILIATION_SECURITY_SQL;
  if (!securityPath) throw new Error("THREADFLO_RECONCILIATION_SECURITY_SQL must identify the separately reviewed security-only candidate");
  const securitySql = await readFile(securityPath, "utf8");
  assert.equal(hash(securitySql), "aea64986ddb6181af06ba4510aa78cab917a43f11fe256c8e5c6e83d7af48930", "Only the separately reviewed security candidate is accepted");
  await target.query(securitySql);
  const securityWitness = await witness();
  if (encode(witnessBefore) !== encode(securityWitness)) throw new Error("security candidate changed synthetic witness rows");
  // Candidate gap DDL is a TEST ARTIFACT, not an approved migration. Unique indexes need real-data collision preflight.
  const gapSql = `-- DRAFT LOCAL-TEST-ONLY historical gap patch; not a versioned migration; requires target data preflight and owner approval.\nbegin;\ndo $$ begin
   if exists(select 1 from public.accounting_sync_events where entity_id is not null and status in ('pending','processing','failed','requires_review','awaiting_connection') group by business_id,event_type,entity_id having count(*)>1) then raise exception 'historical_gap_accounting_duplicates_require_review'; end if;
   if exists(select 1 from public.intelligence_training_examples where claim_id is not null and dataset_version is not null group by business_id,claim_id,dataset_version,split having count(*)>1) then raise exception 'historical_gap_training_duplicates_require_review'; end if;
  end $$;\n${await readFile(new URL("../supabase/migrations/017_accounting_outbox.sql", import.meta.url), "utf8")}\ncreate unique index if not exists intelligence_training_example_version_idx on public.intelligence_training_examples (business_id,claim_id,dataset_version,split) where claim_id is not null and dataset_version is not null;\nalter table public.intelligence_training_examples alter column data_use set default 'withheld';\ncommit;\n`;
  await target.query(gapSql);
  const candidateSteps = [{ stage: "security-only", sha256: hash(securitySql), result: "PASS" }, { stage: "draft historical gap DDL (017 accounting + 020 unique index/future default)", sha256: hash(gapSql), result: "PASS" }];
  for (const file of files.filter(f => Number(f.name.split("_")[0]) > 104)) {
    await target.query(await migrationText(file));
    candidateSteps.push({ stage: file.name, sha256: hash(await readFile(file.url, "utf8")), result: "PASS" });
  }
  const witnessAfter = await witness();
  if (encode(witnessBefore) !== encode(witnessAfter)) throw new Error("candidate feature plan changed synthetic existing-column witness rows");
  const postconditions = (await target.query(`select has_function_privilege('anon','public.apply_stock_delta(uuid,uuid,uuid,numeric,text[],text,uuid,text,text,numeric)','EXECUTE') anon_stock, has_function_privilege('authenticated','public.apply_stock_delta(uuid,uuid,uuid,numeric,text[],text,uuid,text,text,numeric)','EXECUTE') authenticated_stock, has_function_privilege('service_role','public.apply_stock_delta(uuid,uuid,uuid,numeric,text[],text,uuid,text,text,numeric)','EXECUTE') service_stock, has_table_privilege('anon','public.stock_by_location_view','SELECT') anon_view, has_table_privilege('authenticated','public.product_current_status_view','SELECT') authenticated_view,
   (select count(*)::int from pg_class c where c.relnamespace='public'::regnamespace and c.relkind in ('r','p') and not c.relrowsecurity) rlsless_tables,
   (select pg_get_functiondef('public.sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure) like '%sales_visit_before_v2_collections%') visit_outer_wrapper,
   (select pg_get_functiondef('public.sales_visit_before_v2_collections(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure) like '%sales_visit_before_v2_custody%') visit_inner_wrapper`)).rows[0];
  if (postconditions.anon_stock || postconditions.authenticated_stock || !postconditions.service_stock || postconditions.anon_view || postconditions.authenticated_view || postconditions.rlsless_tables || !postconditions.visit_outer_wrapper || !postconditions.visit_inner_wrapper) throw new Error(`candidate postconditions failed: ${encode(postconditions)}`);
  const reconstruction: Item = { scope: "Matched captured public application catalogue, except explicit platform/vector limitations; synthetic rows only, no production restore", schemaDifferences: reconstructionDifferences, unmodeledApplicationDifferences, candidateSteps, securityPath, securitySha256: hash(securitySql), postconditions, witnessBefore, witnessAfter, existingColumnWitnessUnchanged: true, dataBackfillVerification: "NOT ESTABLISHED for private production rows", finalDifferenceFromCanonical: compare(finalMap, mapped(await snapshot(target))) };
  await writeFile(new URL("migration-reconciliation-reconstructed.json", evidence), JSON.stringify(reconstructed, null, 2) + "\n");
  await writeFile(new URL("migration-reconciliation-target-overlay.sql", evidence), "-- DISPOSABLE RECONSTRUCTION ONLY. Destructive reverse DDL. NEVER APPLY TO A HOSTED TARGET.\ndo $$ begin if current_database()<>'reconciliation_target' or inet_server_addr()<>'127.0.0.1'::inet then raise exception 'disposable_local_reconstruction_only'; end if; end $$;\n" + reconstructionSql.join(";\n") + ";\n");
  await writeFile(new URL("migration-reconciliation-draft-gap.sql", evidence), gapSql);
  await writeFile(new URL("migration-reconciliation-plan.json", evidence), JSON.stringify(reconstruction, null, 2) + "\n");
  // Execute the corrected connected workflow suite against this precise target-shaped migration plan, not the canonical fixture.
  await target.end();
  const admin = await cluster.connect("postgres");
  await admin.query("create database threadflo_sales_20261001 template reconciliation_target");
  const connectedCommand = "npm run test:sales:connected";
  const connectedLog = execFileSync("npm", ["run", "test:sales:connected"], { encoding: "utf8", env: { ...process.env, THREADFLO_SALES_TEST_DATABASE_URL: `postgresql://postgres@127.0.0.1:${cluster.port}/threadflo_sales_20261001` }, maxBuffer: 4 * 1024 * 1024 });
  await writeFile(new URL("migration-reconciliation-connected.log", evidence), connectedLog);
  reconstruction.connectedSales = { command: connectedCommand, status: "PASS", fixture: "clone of matched application-catalogue reconstruction after security, draft gap patch, and 38 feature steps" };
  reconstruction.completedAt = new Date().toISOString();
  output.finishedAt = reconstruction.completedAt;
  await writeFile(new URL("migration-reconciliation-plan.json", evidence), JSON.stringify(reconstruction, null, 2) + "\n");
  await writeFile(new URL("migration-reconciliation.json", evidence), JSON.stringify(output, null, 2) + "\n");
  await writeFile(new URL("migration-reconciliation-deltas.json", evidence), JSON.stringify(changes, null, 2) + "\n");
  await writeFile(new URL("migration-reconciliation-main104.json", evidence), JSON.stringify(main104, null, 2) + "\n");
  await writeFile(new URL("migration-reconciliation-final.json", evidence), JSON.stringify(final, null, 2) + "\n");
  console.log(JSON.stringify({ migrations: migrations.length, main104Differences: output.main104Differences.length, finalDifferences: output.finalDifferences.length }));
} finally { await cluster.stop(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

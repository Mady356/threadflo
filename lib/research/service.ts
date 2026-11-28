import { withActor, type Db, type Tx } from "./db";
import { AccessDenied, ResearchError } from "./contract";
import { toClientJson } from "./json";
import { maskPayload } from "./sensitive";
import { getAdapter, listAdapters } from "./registry";
import { audit } from "./audit";
import { csvCell } from "./files/tabular";
import { canSeeSensitive } from "./compare";

const declaredSensitive = (provider: string) => { try { return getAdapter(provider).manifest.sensitivePaths; } catch { return []; } };
const masked = (payload: unknown, provider: string) => {
  let identifiers;
  try { identifiers = getAdapter(provider).manifest.identifierSemantics; } catch { /* unregistered providers stay conservatively masked */ }
  return toClientJson(maskPayload(payload, declaredSensitive(provider), "", identifiers));
};

/** Native content versions deduplicate payloads; observations retain each distinct collection context. */
async function observationHistory(tx: Tx, recordId: string, provider: string, unmask: boolean, versionId: string | null = null) {
  const limit = 200;
  const rows = (await tx.query(
    `select id::text, version_id, run_id, observed_at, research.observation_data(id,$4) as provenance, api_version, source_version, source_created_at, source_updated_at, metadata_state
       from research.record_observations where record_id=$1 and ($2::uuid is null or version_id=$2)
       order by observed_at desc, id desc limit $3`, [recordId, versionId, limit + 1, unmask])).rows;
  return { observation_history: rows.slice(0, limit).map((row) => ({ ...row, provenance: unmask ? toClientJson(row.provenance) : masked(row.provenance, provider) })),
    observation_history_truncated: rows.length > limit };
}

export async function whoami(db: Db, actor: string) {
  return withActor(db, actor, async (tx) => {
    const me = (await tx.query("select id, display_name from research.researchers where id = $1 and disabled_at is null", [actor])).rows[0];
    if (!me) throw new AccessDenied("No research access");
    const tenants = (await tx.query(
      `select t.id, t.label, t.consent_reference, t.retention_until, g.scopes, g.expires_at from research.grants g join research.tenants t on t.id = g.tenant_id
        where g.researcher_id = $1 and g.revoked_at is null and (g.expires_at is null or g.expires_at > now()) order by t.label`, [actor])).rows;
    return { researcher: me, tenants };
  });
}

export function providers() {
  return listAdapters().map((a) => ({
    ...a.manifest,
    endpoints: a.manifest.endpoints.map(({ assertReadOnly, ...e }) => ({ ...e, bodyCheck: !!assertReadOnly })),
    implemented: { oauth: !!a.oauth, fetchRecord: !!a.fetchRecord, documents: !!a.fetchDocument, health: !!a.health, revoke: !!a.revoke, discoverDatasets: !!a.discoverDatasets, refreshCredentials: !!a.refreshCredentials },
  }));
}

export function collectorAvailable(db: Db, actor: string, tenantId: string) {
  return withActor(db, actor, async tx =>
    (await tx.query("select research.collector_available($1) as available", [tenantId])).rows[0].available as boolean);
}

export async function tenantOverview(db: Db, actor: string, tenantId: string) {
  return withActor(db, actor, async (tx) => {
    const t = (await tx.query("select id, label, consent_reference, consent_recorded_at, retention_until from research.tenants where id = $1", [tenantId])).rows[0];
    if (!t) throw new AccessDenied();
    const scopes = (await tx.query("select scopes from research.grants where tenant_id = $1 and researcher_id = $2", [tenantId, actor])).rows[0]?.scopes ?? [];
    const connections = (await tx.query(
      `select id, provider, adapter_version, external_account_id, account_host, discovered_datasets, display_name, auth_method, granted_permissions, status, status_reason, revoke_state, credential_expires_at,
              last_validated_at, last_success_at, disconnected_at, created_at from research.connections where tenant_id = $1 order by created_at`, [tenantId])).rows;
    const datasets = (await tx.query(
      `select d.id, d.connection_id, d.dataset_key, d.descriptor, d.last_complete_at, d.last_complete_run_id, d.sync_token,
              (select count(*) from research.source_records r where r.dataset_id = d.id) as records,
              (select count(*) from research.source_records r where r.dataset_id = d.id and r.source_state <> 'present') as non_present,
              (select min(v.source_created_at) from research.record_versions v join research.source_records r on r.id = v.record_id where r.dataset_id = d.id) as earliest_source,
              (select max(v.source_updated_at) from research.record_versions v join research.source_records r on r.id = v.record_id where r.dataset_id = d.id) as latest_source,
              (select row_to_json(x) from (select id, status, mode, retrieved_count, distinct_count, expected_count, pages, issues, error, created_at, finished_at from research.import_runs where id = d.last_run_id) x) as last_run,
              (select count(*) from research.source_records r where r.dataset_id = d.id and d.last_complete_run_id is not null
                  and not exists (select 1 from research.record_observations o where o.record_id = r.id and o.run_id = d.last_complete_run_id)) as absent_from_last_complete
         from research.datasets d where d.tenant_id = $1 order by d.dataset_key`, [tenantId])).rows;
    const runs = (await tx.query(
      `select r.id, r.dataset_id, d.dataset_key, r.connection_id, r.mode, r.status, r.attempt, r.retrieved_count, r.distinct_count, r.expected_count, r.pages, r.versions_created,
              r.issues, r.error, r.cancel_requested, r.created_at, r.started_at, r.finished_at, r.heartbeat_at, r.next_attempt_at,
              case when r.status='running' and r.lease_expires_at <= statement_timestamp() then 'queued'
                   when r.status='running' then 'collecting'
                   when r.status='queued' and r.next_attempt_at > statement_timestamp() and r.pending_since is not null
                        and r.error is null then 'waiting_for_source'
                   when r.status='queued' and r.next_attempt_at > statement_timestamp() then 'waiting_for_retry'
                   else r.status end as activity
         from research.import_runs r join research.datasets d on d.id = r.dataset_id where r.tenant_id = $1 order by r.created_at desc limit 50`, [tenantId])).rows;
    const operations = (await tx.query(
      `select id,kind,provider,status,next_attempt_at,expires_at,
              case when status='running' and lease_expires_at <= statement_timestamp() then 'queued'
                   when status='running' then 'processing'
                   when status='queued' and least(next_attempt_at,expires_at) > statement_timestamp() and error_code is not null then 'waiting_for_retry'
                   else status end as activity
         from research.connection_ops where tenant_id=$1
         order by (status in ('queued','running')) desc, created_at desc limit 10`, [tenantId])).rows;
    return { tenant: t, scopes, connections, datasets, runs, operations };
  });
}

export async function listRecords(db: Db, actor: string, datasetId: string, q: { search?: string; state?: string; page?: number; pageSize?: number }) {
  const pageSize = Math.min(Math.max(q.pageSize ?? 50, 1), 200);
  const page = Math.max(q.page ?? 1, 1);
  return withActor(db, actor, async (tx) => {
    const ds = (await tx.query("select d.id, d.tenant_id, c.provider from research.datasets d join research.connections c on c.id = d.connection_id where d.id = $1", [datasetId])).rows[0];
    if (!ds) throw new AccessDenied();
    const search = q.search?.trim().slice(0, 100) || null;
    // Content search can find records by a hidden value (an email, a phone): only researchers with the sensitive scope may search payloads.
    const contentSearch = !!search && await canSeeSensitive(tx, ds.tenant_id);
    const where = `r.dataset_id = $1 and ($2::text is null or r.external_id ilike '%' || $2 || '%' or ($6 and research.version_data(v.id,'payload',true)::text ilike '%' || $2 || '%')) and ($3::text is null or r.source_state = $3)`;
    const total = Number((await tx.query(`select count(*) as n from research.source_records r join research.record_versions v on v.id = r.current_version_id where ${where.replace("$6", "$4")}`, [datasetId, search, q.state || null, contentSearch])).rows[0].n);
    const rows = (await tx.query(
      `select r.id, r.object_type, r.external_id, r.source_state, r.first_seen_at, r.last_seen_at, v.version_no, v.completeness, v.source_updated_at, research.version_data(v.id,'payload') as payload,
              (select count(*) from research.record_versions x where x.record_id = r.id) as versions
         from research.source_records r join research.record_versions v on v.id = r.current_version_id where ${where}
        order by r.external_id limit $4 offset $5`, [datasetId, search, q.state || null, pageSize, (page - 1) * pageSize, contentSearch])).rows;
    if (search) await audit(tx, actor, ds.tenant_id, "records_searched", datasetId, { length: search.length, content: contentSearch });
    return { total, page, pageSize, searchScope: search ? (contentSearch ? "id_and_content" : "external_id_only") : null, records: rows.map((r) => ({ ...r, payload: masked(r.payload, ds.provider) })) };
  });
}

/** Record detail with full version history. Unmasked payloads need the 'sensitive' scope and are audited. */
export async function recordDetail(db: Db, actor: string, recordId: string, opts: { unmask?: boolean } = {}) {
  return withActor(db, actor, async (tx) => {
    const r = (await tx.query(
      `select r.*, d.dataset_key, c.provider, c.external_account_id, c.display_name as connection_name from research.source_records r
         join research.datasets d on d.id = r.dataset_id join research.connections c on c.id = r.connection_id where r.id = $1`, [recordId])).rows[0];
    if (!r) throw new AccessDenied();
    if (opts.unmask) {
      if (!(await tx.query("select research.can($1, 'sensitive') as ok", [r.tenant_id])).rows[0].ok) throw new AccessDenied("Viewing unmasked values needs the sensitive scope");
    } else await audit(tx, actor, r.tenant_id, "record_viewed", recordId, {});
    const versions = (await tx.query(
      `select v.id, v.version_no, v.completeness, v.payload_hash, v.payload_bytes, v.source_state, v.source_created_at, v.source_updated_at, v.source_version, v.api_version,
              research.version_data(v.id,'changed_paths',$2) as changed_paths, v.previous_version_id, v.out_of_order, v.first_run_id, v.first_observed_at,
              research.version_data(v.id,'provenance',$2) as provenance, research.version_data(v.id,'payload',$2) as payload,
              (select count(*) from research.record_observations o where o.version_id = v.id) as observations,
              (select max(o.observed_at) from research.record_observations o where o.version_id = v.id) as last_observed_at
         from research.record_versions v where v.record_id = $1 order by v.version_no`, [recordId, !!opts.unmask])).rows;
    const view = (p: unknown) => (opts.unmask ? toClientJson(p) : masked(p, r.provider));
    const documents = (await tx.query("select id, filename, media_type, byte_size, sha256, origin, extraction_status, created_at from research.documents where record_id = $1", [recordId])).rows;
    return {
      record: { id: r.id, object_type: r.object_type, external_id: r.external_id, source_state: r.source_state, dataset_key: r.dataset_key, provider: r.provider, account: r.external_account_id,
        connection: r.connection_name, current_version_id: r.current_version_id, first_seen_at: r.first_seen_at, last_seen_at: r.last_seen_at },
      versions: versions.map((v) => ({ ...v, payload: view(v.payload), provenance: view(v.provenance) })),
      ...await observationHistory(tx, recordId, r.provider, !!opts.unmask),
      documents,
      masked: !opts.unmask,
    };
  });
}

export async function listProfiles(db: Db, actor: string, datasetId: string) {
  return withActor(db, actor, async (tx) => (await tx.query(
    `select id, coverage, records_scanned, total_records, dataset_marker, paths, schema_diff, duration_ms, created_at from research.field_profiles where dataset_id = $1 order by created_at desc limit 10`, [datasetId])).rows);
}

export async function comparisonDetail(db: Db, actor: string, comparisonId: string, q: { category?: string; page?: number }) {
  return withActor(db, actor, async (tx) => {
    const c = (await tx.query(`select id,tenant_id,left_dataset_id,right_dataset_id,left_marker,right_marker,summary,duration_ms,created_by,created_at
      from research.comparisons where id = $1`, [comparisonId])).rows[0];
    if (!c) throw new AccessDenied();
    const page = Math.max(q.page ?? 1, 1);
    const unmask = await canSeeSensitive(tx, c.tenant_id);
    c.config = (await tx.query("select research.comparison_config($1,$2) as config", [comparisonId, unmask])).rows[0].config;
    const rows = (await tx.query(
      `select seq, category, left_record_ids, right_record_ids, left_version_ids, right_version_ids, left_observation_ids, right_observation_ids, research.comparison_values(comparison_id,seq,$4) as value from research.comparison_results
        where comparison_id = $1 and ($2::text is null or category = $2) order by seq limit 50 offset $3`, [comparisonId, q.category || null, (page - 1) * 50, unmask])).rows;
    return { comparison: c, rows: rows.map(({ value, ...row }) => ({ ...row, ...value })), page };
  });
}

/** One exact version (used to show the versions a historical comparison actually compared). Masked unless unmask + sensitive scope. */
export async function versionDetail(db: Db, actor: string, versionId: string, opts: { unmask?: boolean } = {}) {
  return withActor(db, actor, async (tx) => {
    const v = (await tx.query(
      `select v.id, v.record_id, v.version_no, v.completeness, v.payload_hash, v.source_state, v.source_updated_at, v.first_observed_at, r.external_id, r.current_version_id, c.provider, r.tenant_id
         from research.record_versions v join research.source_records r on r.id = v.record_id join research.connections c on c.id = r.connection_id where v.id = $1`, [versionId])).rows[0];
    if (!v) throw new AccessDenied();
    const unmask = !!opts.unmask && await canSeeSensitive(tx, v.tenant_id);
    if (opts.unmask && !unmask) throw new AccessDenied("Viewing unmasked values needs the sensitive scope");
    const payload = (await tx.query("select research.version_data($1,'payload',$2) as data", [versionId, unmask])).rows[0].data;
    return { ...v, tenant_id: undefined, isCurrent: v.id === v.current_version_id, payload: unmask ? toClientJson(payload) : masked(payload, v.provider),
      ...await observationHistory(tx, v.record_id, v.provider, unmask, versionId) };
  });
}

export async function listComparisons(db: Db, actor: string, tenantId: string) {
  return withActor(db, actor, async (tx) => {
    const rows = (await tx.query(
      `select c.id, research.comparison_config(c.id) as config, c.summary, c.left_marker, c.right_marker, c.duration_ms, c.created_at from research.comparisons c where c.tenant_id = $1 order by c.created_at desc limit 20`, [tenantId])).rows;
    return rows;
  });
}

export async function listDocuments(db: Db, actor: string, tenantId: string) {
  return withActor(db, actor, async (tx) => (await tx.query(
    `select id, connection_id, record_id, filename, media_type, sha256, byte_size, origin, research.document_info(id)->'provenance' as provenance, extraction_status, research.document_info(id)->'extraction_notes' as extraction_notes, created_at from research.documents where tenant_id = $1 order by created_at desc`, [tenantId])).rows);
}

/** Original bytes are released only by the audited database function. */
export async function downloadDocument(db: Db, actor: string, documentId: string) {
  return withActor(db, actor, async (tx) => {
    const d = (await tx.query("select filename,media_type,content from research.original_document($1,'export')", [documentId])).rows[0];
    if (!d) throw new AccessDenied("Not authorized to download this original. Download needs read, sensitive and export scopes");
    return d as { filename: string; media_type: string; content: Buffer };
  });
}

/** Redacted research report: dataset coverage, profiles and comparison summaries. Always masked; CSV cells formula-safe. */
export async function exportReport(db: Db, actor: string, tenantId: string, format: "json" | "csv") {
  return withActor(db, actor, async (tx) => {
    if (!(await tx.query("select research.can($1, 'export') as ok", [tenantId])).rows[0].ok) throw new AccessDenied("Exports need the export scope");
    const datasets = (await tx.query(
      `select d.id, d.dataset_key, c.provider, c.external_account_id, (select count(*) from research.source_records r where r.dataset_id = d.id) as records, d.last_complete_at
         from research.datasets d join research.connections c on c.id = d.connection_id where d.tenant_id = $1 order by d.dataset_key`, [tenantId])).rows;
    const profiles = (await tx.query(
      `select distinct on (dataset_id) dataset_id, coverage, records_scanned, total_records, paths->'fields' as fields, created_at from research.field_profiles where tenant_id = $1 order by dataset_id, created_at desc`, [tenantId])).rows;
    // Exports leave the system: comparison filter values are always redacted, even for researchers with the sensitive scope.
    const comparisons = (await tx.query("select id, research.comparison_config(id) as config, summary, created_at from research.comparisons where tenant_id = $1 order by created_at desc limit 20", [tenantId])).rows;
    await audit(tx, actor, tenantId, "report_exported", tenantId, { format });
    // Profiles already exclude sensitive top values; strip any remaining value samples for sensitive paths defensively.
    const fieldRows = profiles.flatMap((p) => (p.fields as any[]).map((f) => ({ dataset: datasets.find((d) => d.id === p.dataset_id)?.dataset_key, coverage: p.coverage, ...f, topValues: f.sensitive ? null : f.topValues, min: f.sensitive ? undefined : f.min, max: f.sensitive ? undefined : f.max })));
    if (format === "json") return { contentType: "application/json", body: JSON.stringify({ generated_at: new Date().toISOString(), redacted: true, datasets, fields: fieldRows, comparisons }, null, 2) };
    const header = ["dataset", "coverage", "path", "denominator", "present", "missing", "null", "empty", "distinct", "distinct_exact", "uniqueness", "types", "formats", "identifier_candidate", "sensitive", "top_values"];
    const lines = [header.join(",")].concat(fieldRows.map((f) => [f.dataset, f.coverage, f.path, `${f.denominator.kind}:${f.denominator.value}`, f.inArray ? f.occurrences : f.recordsPresent, f.missingCount, f.nullCount, f.emptyCount,
      f.distinct.value, f.distinct.exact, f.uniqueness?.toFixed(4) ?? "", JSON.stringify(f.types), JSON.stringify(f.formats), f.identifierCandidate ?? "", f.sensitive, f.topValues ? f.topValues.map((t: any) => `${t.value} (${t.count})`).join("; ") : ""].map(csvCell).join(",")));
    return { contentType: "text/csv", body: lines.join("\n") };
  });
}

export async function auditLog(db: Db, actor: string, tenantId: string) {
  return withActor(db, actor, async (tx) => (await tx.query("select id, at, actor, action, target, detail from research.audit_events where tenant_id = $1 order by at desc limit 200", [tenantId])).rows);
}

export async function purge(db: Db, actor: string, tenantId: string, connectionId?: string) {
  return withActor(db, actor, async (tx) => {
    try { return (await tx.query("select research.purge($1, $2) as r", [tenantId, connectionId ?? null])).rows[0].r; }
    catch (e: any) { if (e?.code === "42501") throw new AccessDenied("Deletion needs the delete scope"); throw e; }
  });
}

export function assertUuid(v: unknown, name = "id"): string {
  if (typeof v !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) throw new ResearchError(`invalid ${name}`, "invalid", 422);
  return v;
}

import type { Tx } from "./db";
import { COMPLETENESS_RANK, InvalidProviderResponse, type SourceRecordInput } from "./contract";
import { canonicalJson, changedPaths, isPlainObject, sha256 } from "./json";

export const MAX_RECORD_BYTES = 2 * 1024 * 1024;
export const MAX_OBSERVATION_METADATA_BYTES = 128 * 1024;

export interface PersistScope {
  tenantId: string;
  connectionId: string;
  datasetId: string;
  runId: string | null;
  apiVersion?: string;
}
export interface PersistResult {
  records: number;
  versionsCreated: number;
  unchanged: number;
  outOfOrder: number;
  changedDuringRun: string[];
}

const ts = (v?: string) => {
  if (v === undefined || v === null || v === "") return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new InvalidProviderResponse(`unparseable source timestamp "${String(v).slice(0, 40)}"`);
  return d.toISOString();
};

export function validateRecord(r: SourceRecordInput) {
  if (!r || typeof r !== "object") throw new InvalidProviderResponse("record is not an object");
  if (typeof r.externalId !== "string" || !r.externalId || r.externalId.length > 512) throw new InvalidProviderResponse("record externalId must be a non-empty string ≤ 512 chars");
  if (typeof r.objectType !== "string" || !r.objectType) throw new InvalidProviderResponse("record objectType is required");
  if (!(r.completeness in COMPLETENESS_RANK)) throw new InvalidProviderResponse(`unknown completeness ${String(r.completeness)}`);
  if (r.payload === undefined) throw new InvalidProviderResponse("record payload is required");
  if (r.provenance !== undefined && !isPlainObject(r.provenance)) throw new InvalidProviderResponse("record provenance must be an object");
  if (r.sourceVersion !== undefined && (typeof r.sourceVersion !== "string" || r.sourceVersion.length > 1000)) throw new InvalidProviderResponse("sourceVersion must be a string of at most 1000 characters");
}

/**
 * Persist one page of observations. Rules (docs/integrations/research/06-completeness-and-versioning.md):
 *  - identical content at the same completeness tier → observation only, no new version
 *  - different content → new immutable version with changed paths vs the previous version of that tier
 *  - a lower-completeness observation never replaces richer current evidence
 *  - an observation whose source timestamp is older than the current one is kept but flagged out_of_order and not made current
 *  - deletion/cancellation is recorded only when the provider says so (state), never inferred from absence
 */
export async function persistRecords(tx: Tx, scope: PersistScope, inputs: SourceRecordInput[]): Promise<PersistResult> {
  const result: PersistResult = { records: 0, versionsCreated: 0, unchanged: 0, outOfOrder: 0, changedDuringRun: [] };
  if (!inputs.length) return result;
  // Later duplicates in one page win, but both contents are recorded as versions in order.
  const prepared = inputs.map((r) => {
    validateRecord(r);
    const text = canonicalJson(r.payload);
    if (Buffer.byteLength(text) > MAX_RECORD_BYTES) throw new InvalidProviderResponse(`record ${r.externalId} exceeds ${MAX_RECORD_BYTES} bytes`);
    const updated = ts(r.sourceUpdatedAt), created = ts(r.sourceCreatedAt);
    const metadata = { provenance: r.provenance ?? {}, api_version: scope.apiVersion ?? null, source_version: r.sourceVersion ?? null, source_created_at: created, source_updated_at: updated };
    const metadataText = canonicalJson(metadata);
    if (Buffer.byteLength(metadataText) > MAX_OBSERVATION_METADATA_BYTES) throw new InvalidProviderResponse("observation collection metadata exceeds 128 KiB");
    return { r, text, hash: sha256(text), rank: COMPLETENESS_RANK[r.completeness], updated, created,
      observation: { ...metadata, metadata_hash: sha256(metadataText), metadata_state: "captured" } };
  });

  const keys = [...new Map(prepared.map((p) => [`${p.r.objectType}\u0000${p.r.externalId}`, p])).values()];
  await tx.query(
    `insert into research.source_records(tenant_id, connection_id, dataset_id, object_type, external_id)
     select $1, $2, $3, t, e from unnest($4::text[], $5::text[]) as u(t, e)
     on conflict (dataset_id, object_type, external_id) do nothing`,
    [scope.tenantId, scope.connectionId, scope.datasetId, keys.map((k) => k.r.objectType), keys.map((k) => k.r.externalId)],
  );
  // Lock in a stable order so concurrent writers of overlapping pages cannot deadlock.
  // "= any" on each indexed column keeps this an index scan of (dataset_id, object_type, external_id); exact pairs are filtered below.
  const wanted = new Set(keys.map((k) => `${k.r.objectType}\u0000${k.r.externalId}`));
  const recs = (await tx.query(
    `select s.id, s.object_type, s.external_id, s.current_version_id, s.last_seen_run_id
       from research.source_records s
      where s.dataset_id = $1 and s.object_type = any($2::text[]) and s.external_id = any($3::text[]) order by s.id for update of s`,
    [scope.datasetId, [...new Set(keys.map((k) => k.r.objectType))], keys.map((k) => k.r.externalId)],
  )).rows.filter((r) => wanted.has(`${r.object_type}\u0000${r.external_id}`));
  const byKey = new Map(recs.map((r) => [`${r.object_type}\u0000${r.external_id}`, r]));
  const ids = recs.map((r) => r.id);
  const versions = (await tx.query(
    `select id, record_id, version_no, completeness_rank, payload_hash, source_updated_at, source_state from research.record_versions where record_id = any($1::uuid[]) order by version_no`,
    [ids],
  )).rows;
  const hist = new Map<string, any[]>();
  for (const v of versions) (hist.get(v.record_id) ?? hist.set(v.record_id, []).get(v.record_id)!).push(v);
  const current = new Map<string, any>(recs.map((r) => [r.id, versions.find((v) => v.id === r.current_version_id) ?? null]));

  const newVersions: any[] = [];
  const observations: Array<{ record_id: string; version_id: string; provenance: Record<string, unknown>; api_version: string | null; source_version: string | null; source_created_at: string | null; source_updated_at: string | null; metadata_hash: string; metadata_state: string }> = [];
  type Upd = { current: string | null; state?: { s: string; v: string } };
  const recordUpdates = new Map<string, Upd>();
  // last_seen_run_id advances only after the page. Track each observed tier even on the unchanged fast path.
  const observedInPage = new Map<string, string>();

  for (const p of prepared) {
    const rec = byKey.get(`${p.r.objectType}\u0000${p.r.externalId}`)!;
    const list = hist.get(rec.id) ?? [];
    const sameTier = list.filter((v) => v.completeness_rank === p.rank);
    const latestTier = sameTier.at(-1);
    const cur = current.get(rec.id);
    const state = p.r.state ?? "present";
    const observationKey = `${rec.id}:${p.rank}`;
    const priorInPage = observedInPage.get(observationKey);
    const fingerprint = `${p.hash}:${state}`;
    observedInPage.set(observationKey, fingerprint);
    // Detect contradictions before either unchanged/out-of-order replay can take the existing-version fast path.
    const pageContradiction = !!scope.runId && priorInPage !== undefined && priorInPage !== fingerprint;
    if (pageContradiction) result.changedDuringRun.push(p.r.externalId);
    const isOld = !!(cur && cur.completeness_rank === p.rank && p.updated && cur.source_updated_at && new Date(p.updated) < new Date(cur.source_updated_at));
    result.records++;

    // Same content as the newest version of this tier, or an out-of-order replay of content already held.
    const existing = latestTier && latestTier.payload_hash === p.hash && latestTier.source_state === state ? latestTier
      : isOld ? sameTier.find((v) => v.payload_hash === p.hash && v.source_state === state) : undefined;
    if (existing) {
      observations.push({ record_id: rec.id, version_id: existing.id, ...p.observation });
      result.unchanged++;
      continue;
    }
    if (!pageContradiction && rec.last_seen_run_id === scope.runId && scope.runId && latestTier) result.changedDuringRun.push(p.r.externalId);

    const prevPayload = !latestTier ? undefined : "value" in latestTier ? latestTier.value
      : (await tx.query("select payload from research.record_versions where id = $1", [latestTier.id])).rows[0].payload;
    const v = {
      id: crypto.randomUUID(),
      record_id: rec.id,
      version_no: (list.at(-1)?.version_no ?? 0) + 1,
      completeness: p.r.completeness,
      completeness_rank: p.rank,
      payload: p.text,
      payload_hash: p.hash,
      payload_bytes: Buffer.byteLength(p.text),
      source_state: state,
      source_created_at: p.created,
      source_updated_at: p.updated,
      source_version: p.r.sourceVersion ?? null,
      api_version: scope.apiVersion ?? null,
      changed_paths: prevPayload === undefined ? null : changedPaths(prevPayload, p.r.payload),
      previous_version_id: latestTier?.id ?? null,
      out_of_order: isOld,
      provenance: canonicalJson(p.r.provenance ?? {}),
    };
    newVersions.push(v);
    list.push({ ...v, value: p.r.payload });
    hist.set(rec.id, list);
    observations.push({ record_id: rec.id, version_id: v.id, ...p.observation });
    result.versionsCreated++;
    if (isOld) result.outOfOrder++;

    const becomesCurrent = !isOld && (!cur || p.rank >= cur.completeness_rank);
    const upd: Upd = recordUpdates.get(rec.id) ?? { current: rec.current_version_id };
    if (becomesCurrent) { upd.current = v.id; current.set(rec.id, v); }
    if (!isOld && (state !== "present" || (cur && cur.source_state !== "present" && becomesCurrent))) upd.state = { s: state, v: v.id };
    recordUpdates.set(rec.id, upd);
  }

  if (newVersions.length) {
    await tx.query(
      `insert into research.record_versions(id, tenant_id, record_id, version_no, completeness, completeness_rank, payload, payload_hash, payload_bytes, source_state,
         source_created_at, source_updated_at, source_version, api_version, changed_paths, previous_version_id, out_of_order, first_run_id, provenance)
       select x.id, $1, x.record_id, x.version_no, x.completeness, x.completeness_rank, x.payload::jsonb, x.payload_hash, x.payload_bytes, x.source_state,
         x.source_created_at, x.source_updated_at, x.source_version, x.api_version, x.changed_paths, x.previous_version_id, x.out_of_order, $2, x.provenance::jsonb
       from jsonb_to_recordset($3::jsonb) as x(id uuid, record_id uuid, version_no int, completeness text, completeness_rank smallint, payload text, payload_hash text,
         payload_bytes int, source_state text, source_created_at timestamptz, source_updated_at timestamptz, source_version text, api_version text, changed_paths text[],
         previous_version_id uuid, out_of_order boolean, provenance text)`,
      [scope.tenantId, scope.runId, JSON.stringify(newVersions)],
    );
  }
  await tx.query(
    `insert into research.record_observations(tenant_id, record_id, version_id, run_id, provenance, api_version, source_version, source_created_at, source_updated_at, metadata_hash, metadata_state)
     select $1, x.record_id, x.version_id, $2, x.provenance, x.api_version, x.source_version, x.source_created_at, x.source_updated_at, x.metadata_hash, x.metadata_state
       from jsonb_to_recordset($3::jsonb) as x(record_id uuid, version_id uuid, provenance jsonb, api_version text, source_version text, source_created_at timestamptz, source_updated_at timestamptz, metadata_hash text, metadata_state text)
     on conflict (version_id, run_id, metadata_hash) do nothing`,
    [scope.tenantId, scope.runId, canonicalJson(observations)],
  );
  // One update per page: provenance for every record seen, plus current/state pointers where they moved.
  const all = recs.map((r) => [r.id, recordUpdates.get(r.id)] as const);
  await tx.query(
    `update research.source_records s set last_seen_at = now(), last_seen_run_id = $2,
       current_version_id = coalesce(u.cur, s.current_version_id),
       source_state = coalesce(u.st, s.source_state), state_version_id = coalesce(u.sv, s.state_version_id)
     from unnest($3::uuid[], $4::uuid[], $5::text[], $6::uuid[]) as u(id, cur, st, sv)
     where s.id = u.id and s.id = any($3::uuid[]) and s.dataset_id = $1`,
    [scope.datasetId, scope.runId, all.map((u) => u[0]), all.map((u) => u[1]?.current ?? null), all.map((u) => u[1]?.state?.s ?? null), all.map((u) => u[1]?.state?.v ?? null)],
  );
  return result;
}

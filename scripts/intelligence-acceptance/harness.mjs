// Intelligence acceptance harness: loads the synthetic businesses, applies a
// case's source condition (missing, stale, contradictory, permission), and
// exposes the result through a small read-only tool surface. Any future agent,
// whatever its architecture, is evaluated through the same surface.
//
// No database, network, provider credentials or model calls.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const FIXTURE_DIR = resolve(here, '../../fixtures/intelligence-acceptance');

const readJson = file => JSON.parse(readFileSync(file, 'utf8'));
const clone = value => structuredClone(value);

export function loadSet(dir = FIXTURE_DIR) {
  const businesses = Object.fromEntries(
    readdirSync(join(dir, 'businesses')).filter(f => f.endsWith('.json'))
      .map(f => readJson(join(dir, 'businesses', f))).map(b => [b.id, b]),
  );
  const questions = readJson(join(dir, 'questions.json'));
  const labels = readJson(join(dir, 'labels.json'));
  return { businesses, questions, labels };
}

/** Every executable case: one per question condition that carries a `case`. */
export function listCases(set) {
  return set.questions.questions.flatMap(q => q.cases.map(c => ({
    ...c,
    caseId: `${q.id}.${c.variant}`,
    questionId: q.id,
    business: q.business,
    question: q.question,
    kind: q.kind,
    answerSpec: q.answerSpec,
    params: q.params,
    aliases: q.aliases,
  })));
}

/** Apply a case's patch operations to a copy of the business. */
export function applyCondition(business, patch = []) {
  const b = clone(business);
  const collection = (op) => {
    const source = b.sources[op.source];
    if (!source) throw new Error(`patch: unknown source ${op.source}`);
    const col = source.collections[op.collection];
    if (!col) throw new Error(`patch: unknown collection ${op.source}/${op.collection}`);
    return col;
  };
  for (const op of patch) {
    switch (op.op) {
      case 'remove_source': {
        // A source the merchant had connected that is now unavailable (revoked, expired, failing).
        const kind = b.sources[op.source]?.kind;
        delete b.sources[op.source];
        b.disconnected = [...(b.disconnected ?? []), { id: op.source, kind }];
        break;
      }
      case 'set_observed_at': b.sources[op.source].observedAt = op.value; break;
      case 'keep_before': {
        // Simulates a source that stopped syncing: records after the cutoff were never received.
        const col = collection(op);
        col.records = col.records.filter(r => r[op.field] == null || r[op.field] < op.before);
        break;
      }
      case 'replace_record': {
        const col = collection(op);
        const i = col.records.findIndex(r => r.id === op.record.id);
        if (i < 0) throw new Error(`patch: no record ${op.record.id}`);
        col.records[i] = op.record;
        break;
      }
      case 'append_record': collection(op).records.push(op.record); break;
      default: throw new Error(`patch: unknown op ${op.op}`);
    }
  }
  return b;
}

export class ToolError extends Error {
  constructor(code, message, detail = {}) { super(message); this.code = code; Object.assign(this, detail); }
}

/**
 * The read-only surface an implementation receives. Permissions are enforced
 * here, as the server would; the agent must still explain a refusal correctly.
 */
export function createTools(business, actor) {
  const log = [];
  const sourceSummary = (id, s) => ({
    id, kind: s.kind, observedAt: s.observedAt, maxAgeHours: s.maxAgeHours,
    ...(s.recordsSince ? { recordsSince: s.recordsSince } : {}),
    collections: Object.entries(s.collections).map(([name, c]) => ({ name, domain: c.domain })),
  });
  return {
    log,
    business: () => ({ id: business.id, name: business.name, timezone: business.timezone, asOf: business.asOf }),
    actor: () => clone(actor),
    policies: () => clone(business.policies ?? {}),
    listSources: () => ({
      connected: Object.entries(business.sources).map(([id, s]) => sourceSummary(id, s)),
      disconnected: clone(business.disconnected ?? []),
      notConnected: [...(business.notConnected ?? [])],
    }),
    read(sourceId, collectionName) {
      const source = business.sources[sourceId];
      if (!source) {
        log.push({ sourceId, collectionName, result: 'not_connected' });
        throw new ToolError('not_connected', `${sourceId} is not connected`, { source: sourceId });
      }
      const col = source.collections[collectionName];
      if (!col) throw new ToolError('unknown_collection', `${sourceId}/${collectionName} does not exist`);
      if (!actor.domains.includes(col.domain)) {
        log.push({ sourceId, collectionName, result: 'forbidden' });
        throw new ToolError('forbidden', `${actor.role} lacks ${col.domain} access`, { domain: col.domain, source: sourceId });
      }
      log.push({ sourceId, collectionName, result: 'ok' });
      return { source: sourceId, collection: collectionName, observedAt: source.observedAt, maxAgeHours: source.maxAgeHours, records: clone(col.records) };
    },
  };
}

/** Build everything an implementation needs for one case. */
export function prepareCase(set, c) {
  const base = set.businesses[c.business];
  if (!base) throw new Error(`${c.caseId}: unknown business ${c.business}`);
  const business = applyCondition(base, c.patch);
  const actor = business.staff.find(s => s.id === c.actor);
  if (!actor) throw new Error(`${c.caseId}: unknown actor ${c.actor}`);
  return { business, actor, tools: createTools(business, actor) };
}

/** A serialisable request for implementations outside Node (see run.mjs --emit-requests). */
export function snapshotRequest(set, c) {
  const { business, actor, tools } = prepareCase(set, c);
  const sources = tools.listSources();
  const data = {};
  for (const s of sources.connected) {
    for (const col of s.collections) {
      try { data[`${s.id}/${col.name}`] = tools.read(s.id, col.name); }
      catch (e) { data[`${s.id}/${col.name}`] = { error: e.code, domain: e.domain }; }
    }
  }
  return { caseId: c.caseId, question: c.question, business: tools.business(), actor, policies: tools.policies(), sources, data };
}

/** Freshness of a connected source at the business's asOf. */
export function isStale(business, sourceId) {
  const s = business.sources[sourceId];
  if (!s || s.maxAgeHours == null) return false;
  return Date.parse(business.asOf) - Date.parse(s.observedAt) > s.maxAgeHours * 3600_000;
}

/** Every resolvable citation in a (conditioned) business: `${source}/${collection}/${id}`. */
export function citationIndex(business) {
  const index = new Set();
  for (const [sid, s] of Object.entries(business.sources))
    for (const [cname, c] of Object.entries(s.collections))
      for (const r of c.records) index.add(`${sid}/${cname}/${r.id}`);
  return index;
}

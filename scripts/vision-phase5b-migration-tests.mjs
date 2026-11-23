import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { STUB_SCHEMA } from "./vision-motif-identity-fixture.mjs";

const names = (await readdir(new URL("../supabase/migrations/", import.meta.url))).filter(name => /^1(0[5-9]|1[0-2])_/.test(name)).sort();
assert.deepEqual(names, [
  "105_vision_capture_sessions.sql", "106_vision_region_observations.sql", "107_vision_region_specialist_evidence.sql",
  "108_vision_motif_reference_gallery.sql", "109_vision_motif_identities.sql", "110_vision_evaluation_learning.sql", "112_vision_verified_evaluation.sql",
]);
const business = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const entity = "00000000-0000-4000-8000-000000000020";
const actor = "00000000-0000-4000-8000-000000000010";
const reviewer = "00000000-0000-4000-8000-000000000011";

function checksum(families) {
  const body = Object.keys(families).sort().map(key => `${key}:${families[key]}`).join(",");
  return createHash("sha256").update(`threadflo.eval-registry.v1|1|${body}`).digest("hex");
}
function crop(id, family, asset, split) {
  return { id, designFamilyId: family, sourceAssetId: asset, observationId: id, referenceId: id, referenceRevision: 1, vectorSha256: "abc", labelSource: "confirmed-association", labelRevision: 1, sourceGroupId: family, split, condition: "colour", expectedId: "identity", novel: false, evidenceClass: "declared", cannotAssess: false };
}
function document(families, items) {
  return { schema: "threadflo.eval-dataset.v1", entityId: entity, gallerySnapshotId: "gallery-fixed", galleryChecksum: "a".repeat(64), threshold: null, registry: { version: 1, families }, registryChecksum: checksum(families), items };
}

const db = new PGlite({ extensions: { pgcrypto } });
await db.waitReady;
try {
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls; ${STUB_SCHEMA}`);
  for (const name of ["108_vision_motif_reference_gallery.sql", "109_vision_motif_identities.sql", "110_vision_evaluation_learning.sql", "112_vision_verified_evaluation.sql"]) {
    await db.exec(await readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8"));
  }
  await db.exec("set role service_role;");
  const families = { "family-a": "holdout", "family-b": "development" };
  const saved = (await db.query("select public.publish_verified_manifest($1,$2,$3,'manager',null,$4::jsonb) as row", [business, entity, actor, JSON.stringify(document(families, [crop("a1", "family-a", "photo-1", "holdout"), crop("b1", "family-b", "photo-2", "development")]))])).rows[0].row;
  const loaded = (await db.query("select public.load_verified_registry($1,$2) as row", [business, saved.id])).rows[0].row;
  assert.equal(loaded.document.registryChecksum, saved.document.registryChecksum);
  const grown = (await db.query("select public.publish_verified_manifest($1,$2,$3,'manager',$4,$5::jsonb) as row", [business, entity, actor, saved.id, JSON.stringify(document(families, [crop("a1", "family-a", "photo-1", "holdout"), crop("a2", "family-a", "photo-3", "holdout"), crop("b1", "family-b", "photo-2", "development")]))])).rows[0].row;
  assert.equal(grown.document.registry.families["family-a"], "holdout");
  assert.notEqual(grown.checksum, saved.checksum);
  await assert.rejects(db.query("select public.publish_verified_manifest($1,$2,$3,'manager',$4,$5::jsonb)", [business, entity, actor, saved.id, JSON.stringify(document({ "family-a": "development", "family-b": "development" }, [crop("a1", "family-a", "photo-1", "development"), crop("b1", "family-b", "photo-2", "development")]))]), /registry_refused/);
  const missing = document(families, [crop("a1", "family-a", "photo-1", "holdout")]);
  delete missing.registry;
  await assert.rejects(db.query("select public.publish_verified_manifest($1,$2,$3,'manager',$4,$5::jsonb)", [business, entity, actor, saved.id, JSON.stringify(missing)]), /registry_refused/);
  await assert.rejects(db.query("select public.publish_verified_manifest($1,$2,$3,'manager',null,$4::jsonb)", [business, entity, actor, JSON.stringify(document({ "family-c": "holdout" }, [crop("c1", "family-c", "photo-9", "holdout")]))]), /registry_required/);
  await assert.rejects(db.query("select public.load_verified_registry($1,$2)", [other, saved.id]), /registry_refused/);
  const connected = document({ "family-a": "holdout" }, [crop("a1", "family-a", "photo-1", "holdout"), crop("b2", "family-b", "photo-1", "excluded")]);
  const merged = (await db.query("select public.publish_verified_manifest($1,$2,$3,'manager',$4,$5::jsonb) as row", [business, entity, actor, saved.id, JSON.stringify(connected)])).rows[0].row;
  assert.equal(merged.document.registry.families["family-a"], "holdout");
  assert.equal(merged.document.registry.families["family-b"], undefined);
  const report = { sareeAccuracy: "NOT_EVALUATED — insufficient independently reviewed real-garment evidence", researchApproval: { decision: "refused" }, registryChecksum: saved.document.registryChecksum, manifestChecksum: saved.checksum };
  const recorded = (await db.query("select public.record_eval_report($1,$2,$3,$4,'manager',$5,$6::jsonb) as row", ["00000000-0000-4000-8000-0000000000e1", business, entity, reviewer, saved.id, JSON.stringify(report)])).rows[0].row;
  assert.equal(recorded.document.researchApproval.decision, "refused");
  await assert.rejects(db.query("select public.record_eval_report($1,$2,$3,$4,'manager',$5,$6::jsonb)", ["00000000-0000-4000-8000-0000000000e2", business, entity, reviewer, saved.id, JSON.stringify({ ...report, researchApproval: { decision: "research_approved" } })]), /research_refused/);
  await db.query("reset role");
  await assert.rejects(db.query("update vision_eval_reports set checksum='tampered' where id=$1", ["00000000-0000-4000-8000-0000000000e1"]), /eval_immutable/);
  console.log("PASS migration 112 keeps the published registry and refuses a rewritten holdout");
  console.log("NOTE migrations 105-107 are present but reference hosted business and auth tables, so this disposable run starts from the Phase 4 stub of those tables, then applies 108, 109, 110 and 112. Migration 111 is Phase 6 and is not in this branch.");
} catch (error) {
  console.error(error);
  process.exit(1);
}

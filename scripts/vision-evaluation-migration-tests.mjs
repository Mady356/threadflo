import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

const db = new PGlite({ extensions: { pgcrypto } });
await db.waitReady;
const business = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const actor = "00000000-0000-4000-8000-000000000010";
const reviewer = "00000000-0000-4000-8000-000000000011";
const baseline = "00000000-0000-4000-8000-0000000000b1";
const candidate = "00000000-0000-4000-8000-0000000000c1";

function canonical(evidence, items) {
  const body = items.slice().sort((a, b) => a.id < b.id ? -1 : 1).map(item => [item.id, item.observationId && item.referenceId && item.referenceRevision && item.vectorSha256 && item.evidenceClass !== "keyless" ? "declared" : "fixture", "self-declared", item.sourceAssetId || "", item.observationId || "", item.referenceId || "", item.referenceRevision ?? "", item.vectorSha256 || "", item.labelSource || "", item.labelRevision ?? "", item.designFamilyId || "", item.sourceGroupId || "", item.split || "", item.condition || "", item.cannotAssess ? "1" : "0", item.expectedId || "", item.novel ? "1" : "0"].join(":")).join(",");
  return `threadflo.eval-dataset.v1|${evidence}|threadflo.dinov2-vits14-384|1.0.0|b938bf1bc15cd2ec0feacfe3a1bb553fe8ea9ca46a7e1d8d00217f29aef60cd9|imagenet-resize-224-bicubic@1.0.0|bbox-crop-v1|384|gallery-fixed|${"a".repeat(64)}||${body}`;
}
function document(items) {
  return JSON.stringify({ schema: "threadflo.eval-dataset.v1", gallerySnapshotId: "gallery-fixed", galleryChecksum: "a".repeat(64), threshold: null, items });
}
const keyless = [{ id: "k1", designFamilyId: "family-k", sourceAssetId: "photo-k", observationId: "", referenceId: "", referenceRevision: "", vectorSha256: "", labelSource: "", labelRevision: "", sourceGroupId: "", split: "excluded", condition: "", expectedId: null, novel: false, evidenceClass: "keyless", cannotAssess: false }];
const declared = [{ id: "d1", designFamilyId: "family-d", sourceAssetId: "photo-d", observationId: "obs-1", referenceId: "ref-1", referenceRevision: 1, vectorSha256: "abc", labelSource: "self-declared", labelRevision: 1, sourceGroupId: "family-d", split: "holdout", condition: "colour", expectedId: "motif-a", novel: false, evidenceClass: "declared", cannotAssess: false }];

try {
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls;");
  await db.exec(await readFile(new URL("../supabase/migrations/110_vision_evaluation_learning.sql", import.meta.url), "utf8"));
  await db.exec("grant select, insert on public.vision_eval_manifests, public.vision_model_cards, public.vision_promotion_events to service_role; set role service_role;");
  const saved = (await db.query("select public.save_eval_manifest($1,$2,'manager',$3::jsonb) as row", [business, actor, document(keyless)])).rows[0].row;
  const copy = (await db.query("select public.save_eval_manifest($1,$2,'manager',$3::jsonb) as row", [other, actor, document(keyless)])).rows[0].row;
  assert.equal(saved.checksum, createHash("sha256").update(canonical("fixture", keyless)).digest("hex"));
  assert.equal(copy.checksum, saved.checksum);
  assert.notEqual(copy.id, saved.id);
  const changed = (await db.query("select public.save_eval_manifest($1,$2,'manager',$3::jsonb) as row", [business, actor, document([{ ...declared[0], labelRevision: 2 }])])).rows[0].row;
  const original = (await db.query("select public.save_eval_manifest($1,$2,'manager',$3::jsonb) as row", [business, actor, document(declared)])).rows[0].row;
  assert.equal(original.evidence_class, "declared");
  assert.notEqual(changed.checksum, original.checksum);
  await assert.rejects(db.query("select public.save_eval_manifest($1,$2,'manager',$3::jsonb)", [business, actor, document([{ ...keyless[0], split: "holdout" }, { ...keyless[0], id: "k2", split: "development" }])]), /leakage/);
  const card = JSON.stringify({ role: "baseline", modelId: "threadflo.dinov2-vits14-384", modelVersion: "1.0.0", checkpointSha256: "b".repeat(64), checkpointVerified: true, preprocessing: "imagenet-resize-224-bicubic@1.0.0", recipe: "bbox-crop-v1", dimension: 384, datasetChecksum: original.checksum, gallerySnapshotId: "gallery-fixed", galleryChecksum: "a".repeat(64), threshold: null });
  const registered = (await db.query("select public.register_model_card($1,$2,$3,'manager',$4::jsonb) as row", [baseline, business, reviewer, card])).rows[0].row;
  assert.equal(registered.checkpoint_verified, false);
  await db.query("select public.register_model_card($1,$2,$3,'manager',$4::jsonb) as row", [candidate, business, actor, card.replace('"role":"baseline"', '"role":"candidate"')]);
  const denied = (await db.query("select public.record_promotion($1,$2,$3,'manager',$4,$5,$6,$7,$8) as row", ["00000000-0000-4000-8000-0000000000e1", business, actor, original.id, candidate, baseline, "00000000-0000-4000-8000-000000000099", baseline])).rows[0].row;
  assert.equal(denied.decision, "refused");
  assert.equal(denied.reasons.includes("verification_unavailable"), true);
  assert.equal(denied.reasons.includes("approval_unverified"), true);
  assert.equal(denied.reasons.includes("checkpoint_unverified"), true);
  assert.equal(denied.activates_production, false);
  assert.equal(denied.attributes_accepted, false);
  assert.equal(denied.saree_accuracy, "NOT_EVALUATED — insufficient independently reviewed real-garment evidence");
  const foreign = (await db.query("select public.record_promotion($1,$2,$3,'manager',$4,$5,$6,$7,$8) as row", ["00000000-0000-4000-8000-0000000000e2", business, actor, saved.id, candidate, baseline, actor, "00000000-0000-4000-8000-0000000000ff"])).rows[0].row;
  assert.equal(foreign.reasons.includes("rollback_incompatible"), true);
  assert.equal(foreign.decision, "refused");
  function holdout(count, families, cannot = new Set()) {
    return Array.from({ length: count }, (_, index) => ({ id: `h-${count}-${families}-${index}`, designFamilyId: `family-${index % families}`, sourceAssetId: `photo-${count}-${families}-${index}`, observationId: `obs-${index}`, referenceId: `ref-${index}`, referenceRevision: 1, vectorSha256: "abc", labelSource: "self-declared", labelRevision: 1, sourceGroupId: `family-${index % families}`, split: "holdout", condition: "colour", expectedId: "motif-a", novel: false, evidenceClass: "declared", cannotAssess: cannot.has(index) }));
  }
  async function promote(id, items) {
    const manifest = (await db.query("select public.save_eval_manifest($1,$2,'manager',$3::jsonb) as row", [business, actor, document(items)])).rows[0].row;
    return (await db.query("select public.record_promotion($1,$2,$3,'manager',$4,$5,$6,$7,$8) as row", [id, business, reviewer, manifest.id, candidate, baseline, reviewer, baseline])).rows[0].row;
  }
  const belowCount = await promote("00000000-0000-4000-8000-0000000000e3", holdout(29, 5));
  const meetsFloor = await promote("00000000-0000-4000-8000-0000000000e4", holdout(30, 5));
  const belowFamilies = await promote("00000000-0000-4000-8000-0000000000e5", holdout(30, 4));
  const cannotAssess = await promote("00000000-0000-4000-8000-0000000000e6", holdout(30, 5, new Set([0])));
  const hiddenFamily = holdout(30, 4).concat([{ ...holdout(1, 1)[0], id: "hidden", designFamilyId: "family-hidden", sourceAssetId: "photo-hidden", cannotAssess: true }]);
  const excludedFamily = await promote("00000000-0000-4000-8000-0000000000e7", hiddenFamily);
  const spare = await promote("00000000-0000-4000-8000-0000000000e8", holdout(31, 5, new Set([0])));
  for (const row of [belowCount, meetsFloor, belowFamilies, cannotAssess, excludedFamily, spare]) {
    assert.equal(row.decision, "refused");
    assert.equal(row.reasons.includes("verification_unavailable"), true);
  }
  assert.equal(belowCount.reasons.includes("insufficient_evidence"), true);
  assert.equal(meetsFloor.reasons.includes("insufficient_evidence"), false);
  assert.equal(belowFamilies.reasons.includes("insufficient_evidence"), true);
  assert.equal(cannotAssess.reasons.includes("insufficient_evidence"), true);
  assert.equal(excludedFamily.reasons.includes("insufficient_evidence"), true);
  assert.equal(spare.reasons.includes("insufficient_evidence"), false);
  await db.query("reset role");
  await assert.rejects(db.query("update vision_model_cards set checkpoint_verified=true where id=$1", [baseline]), /eval_immutable/);
  console.log("PASS a self-declared manifest cannot be research-approved, and two businesses keep distinct ids");
} catch (error) {
  console.error(error);
  process.exit(1);
}

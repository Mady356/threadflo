import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

const db = new PGlite({ extensions: { pgcrypto } });
await db.waitReady;
const business = "00000000-0000-4000-8000-000000000001";
const actor = "00000000-0000-4000-8000-000000000010";
const baseline = "00000000-0000-4000-8000-0000000000b1";
const candidate = "00000000-0000-4000-8000-0000000000c1";
const baselineAuthorized = "00000000-0000-4000-8000-0000000000b2";
const candidateAuthorized = "00000000-0000-4000-8000-0000000000c2";

function canonical(evidence, items) {
  const body = items.slice().sort((a, b) => a.id < b.id ? -1 : 1).map(item => [item.id, item.designFamilyId, item.sourceAssetId, item.split, item.expectedId || "", item.novel ? "1" : "0"].join(":")).join(",");
  return `threadflo.eval-dataset.v1|${evidence}|threadflo.dinov2-vits14-384|1.0.0|b938bf1bc15cd2ec0feacfe3a1bb553fe8ea9ca46a7e1d8d00217f29aef60cd9|imagenet-resize-224-bicubic@1.0.0|bbox-crop-v1|384|gallery-fixed|${"a".repeat(64)}||${body}`;
}
function document(items) {
  return JSON.stringify({ schema: "threadflo.eval-dataset.v1", gallerySnapshotId: "gallery-fixed", galleryChecksum: "a".repeat(64), threshold: null, items });
}
function card(role, checksum, checkpoint) {
  return JSON.stringify({ role, modelId: "threadflo.dinov2-vits14-384", modelVersion: "1.0.0", checkpointSha256: checkpoint, checkpointVerified: true, preprocessing: "imagenet-resize-224-bicubic@1.0.0", recipe: "bbox-crop-v1", dimension: 384, datasetChecksum: checksum, gallerySnapshotId: "gallery-fixed", galleryChecksum: "a".repeat(64), threshold: null });
}

const keyless = [{ id: "k1", designFamilyId: "family-k", sourceAssetId: "photo-k", split: "excluded", expectedId: null, novel: false, evidenceClass: "keyless", authorized: false, humanReviewed: false, cannotAssess: false }];
const holdout = Array.from({ length: 30 }, (_, index) => ({ id: `h${String(index).padStart(2, "0")}`, designFamilyId: `family-${index % 5}`, sourceAssetId: `photo-${index}`, split: "holdout", expectedId: "motif-a", novel: false, evidenceClass: "authorized", authorized: true, humanReviewed: true, cannotAssess: false }));

try {
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls;");
  await db.exec(await readFile(new URL("../supabase/migrations/110_vision_evaluation_learning.sql", import.meta.url), "utf8"));
  await db.exec("grant select, insert on public.vision_eval_manifests, public.vision_model_cards, public.vision_promotion_events to service_role; set role service_role;");
  const saved = (await db.query("select public.save_eval_manifest($1,$2,'manager',$3::jsonb) as row", [business, actor, document(keyless)])).rows[0].row;
  assert.equal(saved.checksum, createHash("sha256").update(canonical("keyless", keyless)).digest("hex"));
  assert.equal(saved.document.sareeAccuracy, "NOT_EVALUATED — insufficient independently reviewed real-garment evidence");
  await assert.rejects(db.query("select public.save_eval_manifest($1,$2,'manager',$3::jsonb)", [business, actor, document([{ ...keyless[0], id: "k1", split: "holdout" }, { ...keyless[0], id: "k2", split: "development" }])]), /leakage/);
  await db.query("select public.register_model_card($1,$2,$3,'manager',$4::jsonb)", [baseline, business, actor, card("baseline", saved.checksum, "b".repeat(64))]);
  await db.query("select public.register_model_card($1,$2,$3,'manager',$4::jsonb)", [candidate, business, actor, card("candidate", saved.checksum, "c".repeat(64))]);
  const denied = (await db.query("select public.record_promotion($1,$2,$3,'manager',$4,$5,$6,$7,$8) as row", ["00000000-0000-4000-8000-0000000000e1", business, actor, saved.id, candidate, baseline, actor, baseline])).rows[0].row;
  assert.equal(denied.decision, "refused");
  assert.equal(denied.activates_production, false);
  assert.equal(denied.saree_accuracy, "NOT_EVALUATED — insufficient independently reviewed real-garment evidence");
  const authorized = (await db.query("select public.save_eval_manifest($1,$2,'manager',$3::jsonb) as row", [business, actor, document(holdout)])).rows[0].row;
  assert.equal(authorized.checksum, createHash("sha256").update(canonical("authorized", holdout)).digest("hex"));
  await db.query("select public.register_model_card($1,$2,$3,'manager',$4::jsonb)", [baselineAuthorized, business, actor, card("baseline", authorized.checksum, "b".repeat(64))]);
  await db.query("select public.register_model_card($1,$2,$3,'manager',$4::jsonb)", [candidateAuthorized, business, actor, card("candidate", authorized.checksum, "c".repeat(64))]);
  const opened = (await db.query("select public.record_promotion($1,$2,$3,'manager',$4,$5,$6,$7,$8) as row", ["00000000-0000-4000-8000-0000000000e2", business, actor, authorized.id, candidateAuthorized, baselineAuthorized, actor, baselineAuthorized])).rows[0].row;
  assert.equal(opened.decision, "research_approved");
  assert.equal(opened.research_only, true);
  assert.equal(opened.attributes_accepted, false);
  assert.equal(opened.motif_identity_accepted, false);
  assert.equal(opened.saree_accuracy, "NOT_EVALUATED — insufficient independently reviewed real-garment evidence");
  await assert.rejects(db.query("update vision_model_cards set threshold='0.9' where id=$1", [baseline]), /permission denied/);
  await db.query("reset role");
  await assert.rejects(db.query("update vision_model_cards set threshold='0.9' where id=$1", [baseline]), /eval_immutable/);
  await assert.rejects(db.query("delete from vision_promotion_events"), /eval_immutable/);
  console.log("PASS stored manifests stay immutable and a keyless set cannot be promoted");
} catch (error) {
  console.error(error);
  process.exit(1);
}

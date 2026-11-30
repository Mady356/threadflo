/**
 * Synthetic verification of category-independent vision. Fictional fixtures only: no merchant data,
 * no network, no model inference, no training. Results are engineering checks, not accuracy.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import sharp from "sharp";
import { CAPTURE_PROTOCOLS, TASK_EVIDENCE, missingRequiredViews as legacyMissing, type SessionAsset } from "../../lib/vision/capture-session";
import { REGION_KINDS } from "../../lib/vision/region-geometry";
import { proposeLink } from "../../lib/canonical/links";
import { CAP_V0, SAREE_V1, ProtocolRegistry, attributeApplicability, guardModelOutput, missingRequiredViews, protocolProblems, protocols, type VisualProtocol } from "../../lib/vision/category";
import { admitProductImage, assignView, coverageReport, IMAGE_PURPOSE, type DocumentResult, type ImageIndex, type ProductImageSource } from "../../lib/vision/category/product-images";
import { compareProducts, type EmbeddingSpace, type ProductVisual, type Threshold } from "../../lib/vision/category/similarity";
import { evaluateCategory, realWorldReadiness, NOT_EVALUATED, type CategoryEvalManifest, type CategoryPrediction } from "../../lib/vision/category/evaluation";

const root = new URL("../../", import.meta.url);
let passed = 0;
const pending: Promise<void>[] = [];
const check = (name: string, fn: () => void | Promise<void>) => {
  pending.push(Promise.resolve().then(fn).then(() => { passed += 1; console.log(`PASS ${name}`); }));
};
const results: Record<string, unknown> = {};

// ---------- protocol registry ----------
check("built-in protocols are internally consistent", () => {
  for (const p of protocols.list()) assert.deepEqual(protocolProblems(p), [], p.protocolId);
  assert.equal(protocols.get("saree-v1")?.version, "1.0.0");
  assert.equal(protocols.get("cap-v0")?.status, "provisional");
  assert.deepEqual(protocols.forSchema("headwear.cap.v1").map(p => p.protocolId), ["cap-v0"]);
  assert.deepEqual(protocols.forSchema("apparel.saree.v1").map(p => p.protocolId), ["saree-v1"]);
  assert.deepEqual(protocols.forSchema("headwear.cap"), []);
});

// Snapshot of Agent 3's lib/products/attribute-schemas.ts at product-ops 8855e7e2 (not yet on this branch).
// shortcut: restated, not imported, so #57 stays independent of #58 (user decision); switch to an import once #58 is merged.
const AGENT3_SCHEMAS: Record<string, { product: Record<string, { type: string; values?: readonly string[] }>; variant: Record<string, { type: string }> }> = {
  "apparel.saree.v1": { product: { fabric: { type: "text" }, work: { type: "text" }, occasion: { type: "text" }, length: { type: "number" } }, variant: { colour: { type: "text" } } },
  "headwear.cap.v1": { product: { material: { type: "text" }, brand: { type: "text" }, closure: { type: "enum", values: ["snapback", "strapback", "velcro", "buckle", "fitted", "elastic", "none"] }, panels: { type: "number" } }, variant: { size: { type: "text" }, colour: { type: "text" } } },
};

check("protocols key on Agent 3 schema ids and map only into fields that exist there", () => {
  for (const p of protocols.list()) {
    const schema = AGENT3_SCHEMAS[p.productAttributeSchemaId];
    assert.ok(schema, p.productAttributeSchemaId);
    for (const a of p.attributes.filter(x => x.productAttribute)) {
      const field = schema[a.productAttribute!.level][a.productAttribute!.key] as { type: string; values?: readonly string[] } | undefined;
      assert.ok(field, `${a.key} -> ${a.productAttribute!.level}.${a.productAttribute!.key}`);
      for (const target of Object.values(a.productAttribute!.valueMap ?? {})) {
        if (target === null) continue;
        if (field.type === "enum") assert.ok(field.values!.includes(target as string), `${a.key} -> ${target}`);
        if (field.type === "number") assert.equal(typeof target, "number");
      }
    }
  }
  assert.ok(protocolProblems({ ...CAP_V0, productAttributeSchemaId: "headwear.cap" }).includes("productAttributeSchemaId_invalid"));
  const closure = CAP_V0.attributes.find(a => a.key === "cap.closure")!;
  const partial = { ...closure, productAttribute: { ...closure.productAttribute!, valueMap: { snapback: "snapback" } } };
  assert.ok(protocolProblems({ ...CAP_V0, attributes: [partial] }).includes("attribute_cap.closure_unmapped_values"));
  const outside = { ...closure, productAttribute: { ...closure.productAttribute!, valueMap: { ...closure.productAttribute!.valueMap, beret: null } } };
  assert.ok(protocolProblems({ ...CAP_V0, attributes: [outside] }).includes("attribute_cap.closure_map_outside_vocabulary"));
});

check("registry refuses a duplicate version and keeps versions side by side", () => {
  const r = new ProtocolRegistry().register(CAP_V0);
  assert.throws(() => r.register(CAP_V0), /protocol_version_exists/);
  r.register({ ...CAP_V0, version: "0.2.0", views: [...CAP_V0.views, { id: "underside", required: false, purpose: "visor underside" }] });
  assert.equal(r.get("cap-v0")?.version, "0.2.0");
  assert.equal(r.get("cap-v0", "0.1.0")?.views.length, 6);
});

check("protocol validation refuses unsafe or inconsistent definitions", () => {
  const bad = (patch: Partial<VisualProtocol>) => protocolProblems({ ...CAP_V0, ...patch } as VisualProtocol);
  assert.ok(bad({ embedding: { ...CAP_V0.embedding, comparableAcrossCategories: true as never } }).includes("cross_category_embeddings"));
  assert.ok(bad({ verification: { ...CAP_V0.verification, attributesAcceptedAutomatically: true as never } }).includes("automatic_acceptance"));
  assert.ok(bad({ views: CAP_V0.views.map(v => ({ ...v, required: false })) }).includes("no_required_view"));
  assert.ok(bad({ tasks: { palette: ["pallu_detail"] } }).some(p => p.includes("unknown_view")));
  assert.ok(bad({ attributes: [{ ...CAP_V0.attributes[0], views: [] }] }).some(p => p.includes("image_views_mismatch")));
  assert.ok(bad({ attributes: [{ ...CAP_V0.attributes.find(a => a.key === "cap.material")!, views: ["front"] }] }).some(p => p.includes("image_views_mismatch")));
  assert.ok(bad({ excluded: [{ key: "cap.closure", reason: "x" }] }).some(p => p.startsWith("excluded_attribute_defined")));
  assert.throws(() => new ProtocolRegistry().register({ ...CAP_V0, version: "1" }), /version_invalid/);
});

// ---------- saree compatibility ----------
check("saree-v1 is derived from, and equal to, the live capture-session protocol", () => {
  assert.deepEqual(SAREE_V1.views.filter(v => v.required).map(v => v.id), [...CAPTURE_PROTOCOLS["saree-v1"].required]);
  assert.deepEqual(SAREE_V1.views.filter(v => !v.required).map(v => v.id), [...CAPTURE_PROTOCOLS["saree-v1"].optional]);
  assert.equal(SAREE_V1.tasks, TASK_EVIDENCE["saree-v1"]);
  assert.deepEqual(SAREE_V1.regions.map(r => r.id), [...REGION_KINDS]);
  assert.deepEqual(SAREE_V1.attributes.map(a => a.key), ["motif.family", "pattern.family"]);
});

check("saree-v1 matches the hardcoded database vocabulary in 105, 106 and 107", () => {
  const read = (f: string) => readFileSync(new URL(`supabase/migrations/${f}`, root), "utf8");
  const list = (text: string, column: string) => [...text.matchAll(new RegExp(`${column} text not null check \\(${column} in \\(([^)]*)\\)\\)`, "g"))].map(m => m[1].replace(/'/g, "").split(",").map(s => s.trim()));
  const m105 = read("105_vision_capture_sessions.sql");
  assert.match(m105, /protocol text not null default 'saree-v1' check \(protocol = 'saree-v1'\)/);
  assert.deepEqual(list(m105, "view_role")[0].sort(), SAREE_V1.views.map(v => v.id).sort());
  for (const f of ["106_vision_region_observations.sql", "107_vision_region_specialist_evidence.sql"]) assert.deepEqual(list(read(f), "region_type")[0].sort(), SAREE_V1.regions.map(r => r.id).sort());
});

check("draft SQL seeds exactly the TypeScript vocabulary for both protocols", () => {
  const sql = readFileSync(new URL("docs/architecture/category-independent-vision/sql/001_vision_protocols.draft.sql", root), "utf8");
  const rows = [...sql.matchAll(/\('([a-z0-9-]+)','(view|region)','([a-z_]+)',(true|false),'[0-9.]+'\)/g)].map(m => ({ p: m[1], kind: m[2], value: m[3], required: m[4] === "true" }));
  for (const p of [SAREE_V1, CAP_V0]) {
    assert.deepEqual(rows.filter(r => r.p === p.protocolId && r.kind === "view").map(r => [r.value, r.required]), p.views.map(v => [v.id, v.required]));
    assert.deepEqual(rows.filter(r => r.p === p.protocolId && r.kind === "region").map(r => r.value), p.regions.map(r => r.id));
  }
});

check("generic missing-view logic agrees with the saree pipeline", () => {
  const asset = (view: string, extra: Partial<SessionAsset> = {}): SessionAsset => ({ assetId: `a-${view}`, view: view as SessionAsset["view"], stored: true, active: true, originalSha256: `sha-${view}`, generation: 1, version: 1, ...extra });
  const cases: SessionAsset[][] = [[], [asset("overview")], ["overview", "body_detail", "border_detail", "pallu_detail"].map(v => asset(v)), [asset("overview"), asset("body_detail"), asset("border_detail"), asset("pallu_detail", { originalSha256: "" })], [asset("motif_detail")]];
  for (const assets of cases) {
    const generic = missingRequiredViews(SAREE_V1, assets.map(a => ({ view: a.view, sha256: a.originalSha256, viewVerified: true, usable: a.active && a.stored })));
    assert.deepEqual(generic, legacyMissing(assets));
  }
});

// ---------- cap protocol and evidence ----------
const front = { view: "front", sha256: "fx-front", viewVerified: true, usable: true };
check("front-only cap listing: supported, missing and metadata-only attributes are explicit", () => {
  const app = Object.fromEntries(attributeApplicability(CAP_V0, [front]).map(a => [a.key, a]));
  assert.equal(app["cap.silhouette"].standing, "image_supported");
  assert.equal(app["cap.closure"].standing, "insufficient_image_evidence");
  assert.deepEqual(app["cap.closure"].missingViews, ["rear"]);
  assert.equal(app["cap.visor.shape"].standing, "insufficient_image_evidence");
  assert.equal(app["cap.material"].standing, "requires_metadata");
  assert.equal(app["cap.size"].standing, "requires_metadata");
  assert.deepEqual(missingRequiredViews(CAP_V0, [front]), []);
  assert.deepEqual(missingRequiredViews(CAP_V0, [{ ...front, usable: false }]), ["front"]);
});

check("metadata supplies what photographs cannot, and only from allowed sources", () => {
  const app = Object.fromEntries(attributeApplicability(CAP_V0, [front], [
    { key: "cap.material", source: "supplier_metadata", value: "wool" },
    { key: "cap.visor.shape", source: "merchant_metadata", value: "flat" }, // not an allowed source for visor shape
  ]).map(a => [a.key, a]));
  assert.equal(app["cap.material"].standing, "metadata_provided");
  assert.equal(app["cap.material"].metadataSource, "supplier_metadata");
  assert.equal(app["cap.visor.shape"].standing, "insufficient_image_evidence");
});

check("guard turns invisible-attribute answers into abstentions with no value and no confidence", () => {
  const app = attributeApplicability(CAP_V0, [front]);
  const out = (key: string, value: unknown, citedViews = ["front"], confidence: number | null = 0.97) => guardModelOutput(CAP_V0, app, { key, value, confidence, citedViews, modelId: "fixture", modelVersion: "0" });
  const closure = out("cap.closure", "snapback");
  assert.deepEqual([closure.status, closure.value, closure.confidence, closure.reason], ["abstained", null, null, "insufficient_image_evidence"]);
  assert.equal(out("cap.material", "wool").reason, "not_observable_from_images");
  assert.equal(out("cap.silhouette", "baseball", ["rear"]).reason, "cited_view_not_applicable");
  assert.equal(out("cap.silhouette", "fedora").reason, "value_outside_vocabulary");
  assert.equal(out("cap.colour.primary", ["navy"]).reason, "value_outside_vocabulary");
  assert.equal(out("cap.logo.presence", "yes").reason, "value_outside_vocabulary");
  assert.equal(out("brand", "x").reason, "unknown_attribute");
  const ok = out("cap.silhouette", "baseball");
  assert.deepEqual([ok.status, ok.value, ok.confidence, ok.confidenceCalibrated, ok.attributeAccepted, ok.requiresHumanReview], ["proposed", "baseball", 0.97, false, false, true]);
  assert.equal(out("cap.silhouette", "baseball", ["front"], 7).confidence, null);
  const unverified = guardModelOutput(CAP_V0, attributeApplicability(CAP_V0, [{ ...front, viewVerified: false }]), { key: "cap.silhouette", value: "baseball", confidence: null, citedViews: ["front"], modelId: "f", modelVersion: "0" });
  assert.equal(unverified.reason, "view_classification_unverified");
});

check("saree attributes keep the Phase 6B vocabulary and never auto-accept", () => {
  const app = attributeApplicability(SAREE_V1, [{ view: "motif_detail", sha256: "s", viewVerified: true, usable: true }]);
  const g = guardModelOutput(SAREE_V1, app, { key: "motif.family", value: (SAREE_V1.attributes[0].values as string[])[0], confidence: 0.5, citedViews: ["motif_detail"], modelId: "f", modelVersion: "0" });
  assert.equal(g.status, "proposed");
  assert.equal(g.attributeAccepted, false);
  assert.ok(!(SAREE_V1.attributes[0].values as string[]).includes("other"));
});

// ---------- product image ingestion ----------
const png = (w: number, h: number, seed: number) => {
  const raw = Buffer.alloc(w * h * 3);
  let x = seed;
  for (let i = 0; i < raw.length; i += 1) { x = (x * 1103515245 + 12345) & 0x7fffffff; raw[i] = x & 0xff; }
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
};
const source = (over: Partial<ProductImageSource> = {}): ProductImageSource => ({
  businessId: "biz_fixture", connectionId: "conn_fixture", provider: "shopify", productExternalId: "gid://shopify/Product/1", variantExternalId: null,
  mediaExternalId: "gid://shopify/MediaImage/1", sourceHost: "cdn.shopify.com", position: 1, retrievedAt: "2026-11-30T00:00:00Z",
  consent: { consentId: "consent_1", purposes: [IMAGE_PURPOSE], revokedAt: null, retentionDays: 365, modelTraining: false, crossTenant: false }, ...over,
});
const HOSTS = ["cdn.shopify.com"];

check("image admission enforces consent, allowlist, type, size and checksum", async () => {
  const bytes = await png(700, 700, 1);
  const doc: DocumentResult = { filename: "f.png", mediaType: "image/png", bytes };
  const idx: ImageIndex = new Map();
  const refuse = async (s: ProductImageSource, d: DocumentResult, reason: string) => assert.deepEqual(await admitProductImage(s, d, idx, HOSTS), { ok: false, reason });
  await refuse(source({ consent: { ...source().consent, purposes: ["orders"] } }), doc, "consent_purpose_missing");
  await refuse(source({ consent: { ...source().consent, revokedAt: "2026-11-01T00:00:00Z" } }), doc, "consent_revoked");
  await refuse(source({ consent: { ...source().consent, retentionDays: 0 } }), doc, "retention_required");
  await refuse(source({ sourceHost: "evil.example" }), doc, "host_not_allowlisted");
  await refuse(source(), { ...doc, mediaType: "image/gif" }, "media_type");
  await refuse(source(), { ...doc, mediaType: "image/jpeg" }, "content_type_mismatch");
  await refuse(source(), { ...doc, checksum: { algorithm: "sha256", value: "0".repeat(64) } }, "checksum_mismatch");
  await refuse(source(), { ...doc, bytes: new Uint8Array(11 * 1024 * 1024) }, "size");
  await refuse(source(), { ...doc, bytes: Buffer.from("not an image") }, "undecodable");
  assert.equal(idx.size, 0);
});

check("admission preserves provenance, hashes originals and deduplicates within a tenant only", async () => {
  const bytes = await png(700, 700, 2);
  const sha = createHash("sha256").update(bytes).digest("hex");
  const idx: ImageIndex = new Map();
  const first = await admitProductImage(source(), { filename: "a.png", mediaType: "image/png", bytes, checksum: { algorithm: "sha256", value: sha } }, idx, HOSTS);
  assert.ok(first.ok);
  assert.equal(first.record.sha256, sha);
  assert.equal(first.record.originalPreserved, true);
  assert.deepEqual(first.record.view, { id: null, protocolId: null, verified: false });
  assert.equal(first.duplicateOf, null);
  const reused = await admitProductImage(source({ productExternalId: "gid://shopify/Product/2", mediaExternalId: "gid://shopify/MediaImage/9", consent: { ...source().consent, consentId: "consent_2" } }), { filename: "b.png", mediaType: "image/png", bytes }, idx, HOSTS);
  assert.ok(reused.ok);
  assert.equal(reused.duplicateOf, sha);
  assert.equal(reused.record.associations.length, 2);
  assert.deepEqual(reused.record.consentIds, ["consent_1", "consent_2"]);
  const again = await admitProductImage(source(), { filename: "a.png", mediaType: "image/png", bytes }, idx, HOSTS);
  assert.ok(again.ok && again.record.associations.length === 2);
  const other = await admitProductImage(source({ businessId: "biz_other" }), { filename: "a.png", mediaType: "image/png", bytes }, idx, HOSTS);
  assert.ok(other.ok && other.duplicateOf === null && other.record.associations.length === 1);
  assert.equal(idx.size, 2);
});

check("low-resolution photographs are admitted but marked unusable", async () => {
  const r = await admitProductImage(source(), { filename: "s.png", mediaType: "image/png", bytes: await png(200, 200, 3) }, new Map(), HOSTS);
  assert.ok(r.ok);
  assert.equal(r.record.quality.usable, false);
  assert.ok(r.record.quality.issues.includes("low_resolution"));
});

check("views: a classifier proposes, a person verifies, coverage reports gaps", async () => {
  const idx: ImageIndex = new Map();
  const a = await admitProductImage(source(), { filename: "a.png", mediaType: "image/png", bytes: await png(700, 700, 4) }, idx, HOSTS);
  assert.ok(a.ok);
  assert.equal(assignView(a.record, CAP_V0, "pallu_detail", "classifier"), null);
  const proposed = assignView(a.record, CAP_V0, "front", "classifier")!;
  assert.equal(proposed.view.verified, false);
  const verified = assignView(proposed, CAP_V0, "front", "person")!;
  assert.equal(assignView(verified, CAP_V0, "rear", "classifier"), null);
  const report = coverageReport(CAP_V0, "gid://shopify/Product/1", [verified]);
  assert.deepEqual(report.viewsPresent, ["front"]);
  assert.deepEqual(report.missingRequiredViews, []);
  // Side and rear each unlock three attributes; ties sort by name.
  assert.deepEqual(report.suggestedViews.slice(0, 2).map(s => [s.view, s.unlocks.length]), [["rear", 3], ["side", 3]]);
  assert.ok(report.suggestedViews.some(s => s.view === "rear" && s.unlocks.includes("cap.closure")));
  const none = coverageReport(CAP_V0, "gid://shopify/Product/1", [a.record]);
  assert.deepEqual([none.unclassifiedImages, none.missingRequiredViews], [1, ["front"]]);
  results.coverageExample = report;
});

// ---------- similarity ----------
const space = (over: Partial<EmbeddingSpace> = {}): EmbeddingSpace => ({ attributeSchemaId: "headwear.cap.v1", protocolId: "cap-v0", modelId: CAP_V0.embedding.modelId, modelVersion: CAP_V0.embedding.modelVersion, preprocessing: CAP_V0.embedding.preprocessing, dimension: 384, level: "image", region: null, ...over });
const vec = (seed: number, base?: number[], noise = 1) => {
  let x = seed;
  return Array.from({ length: 384 }, (_, i) => { x = (x * 1103515245 + 12345) & 0x7fffffff; return (base?.[i] ?? 0) + noise * ((x / 0x7fffffff) - 0.5); });
};
const navy = vec(11);
const visual = (productRef: string, vector: number[], over: Partial<ProductVisual> = {}): ProductVisual => ({ businessId: "biz_fixture", productRef, attributeSchemaId: "headwear.cap.v1", protocolId: "cap-v0", imageSha256: [`img-${productRef}`], embeddings: [{ space: space(), vector, imageSha256: `img-${productRef}` }], palette: null, attributes: [], ...over });

check("similarity respects tenant and category boundaries", () => {
  const a = visual("p1", navy);
  assert.deepEqual(compareProducts(a, visual("p2", navy, { businessId: "biz_other" }), CAP_V0, []), { ok: false, reason: "tenant_boundary" });
  assert.deepEqual(compareProducts(a, visual("p2", navy, { attributeSchemaId: "apparel.saree.v1", protocolId: "saree-v1" }), CAP_V0, []), { ok: false, reason: "category_boundary" });
  assert.deepEqual(compareProducts(a, visual("p2", navy), SAREE_V1, []), { ok: false, reason: "category_boundary" });
  assert.deepEqual(compareProducts(a, a, CAP_V0, []), { ok: false, reason: "self" });
});

check("vectors from another model version or preprocessing are never compared", () => {
  const r = compareProducts(visual("p1", navy), visual("p2", navy, { embeddings: [{ space: space({ modelVersion: "2.0.0" }), vector: navy, imageSha256: "x" }, { space: space({ preprocessing: "other" }), vector: navy, imageSha256: "y" }] }), CAP_V0, []);
  assert.ok(r.ok && r.findings.length === 0);
});

check("identical photographs and high cosine are not commercial identity", () => {
  const r = compareProducts(visual("p1", navy, { imageSha256: ["shared"] }), visual("p2", navy, { imageSha256: ["shared"] }), CAP_V0, []);
  assert.ok(r.ok);
  assert.deepEqual(r.findings.map(f => f.kind).sort(), ["same_image_bytes", "visually_similar"]);
  assert.equal(r.findings.find(f => f.kind === "visually_similar")!.status, "provisional_ranking");
  assert.deepEqual([r.commercialIdentity, r.mergesProducts, r.proposesLink], [false, false, false]);
  const refused = proposeLink({ businessId: "biz_fixture", left: { id: "p1", businessId: "biz_fixture", role: "canonical" }, right: { id: "p2", businessId: "biz_fixture", role: "canonical" }, relation: "same_as", method: "probabilistic", requestedStatus: "verified", rule: { id: "dinov2-cosine", version: "1", keys: ["embedding"], semanticsEstablished: false }, confidence: 0.99, evidenceRef: "fx", actorId: null, at: "2026-11-30T00:00:00Z" });
  assert.deepEqual(refused, { ok: false, reason: "probabilistic_not_verified" });
});

check("identical_product comes only from a verified canonical link", () => {
  const link = proposeLink({ businessId: "biz_fixture", left: { id: "p1", businessId: "biz_fixture", role: "canonical" }, right: { id: "p2", businessId: "biz_fixture", role: "canonical" }, relation: "same_as", method: "human_review", requestedStatus: "verified", rule: { id: "review", version: "1", keys: ["person"], semanticsEstablished: true }, confidence: null, evidenceRef: "fx", actorId: "reviewer", at: "2026-11-30T00:00:00Z" });
  assert.ok(link.ok);
  const r = compareProducts(visual("p1", navy), visual("p2", vec(99)), CAP_V0, [], [link.link]);
  assert.ok(r.ok && r.commercialIdentity && r.findings.some(f => f.kind === "identical_product" && f.status === "established"));
});

check("thresholds are explicit; only calibrated ones say so", () => {
  const near = visual("p2", vec(12, navy, 0.1), { palette: { L: 30, a: 2, b: -20 } });
  const a = visual("p1", navy, { palette: { L: 31, a: 2, b: -19 } });
  const th = (kind: Threshold["kind"], value: number, calibrated: boolean): Threshold => ({ id: `${kind}-t`, version: "1", kind, value, calibrated, evaluationManifestId: calibrated ? "m1" : null });
  const cal = compareProducts(a, near, CAP_V0, [th("visually_similar", 0.9, true), th("similar_colour", 5, false)]);
  assert.ok(cal.ok);
  assert.equal(cal.findings.find(f => f.kind === "visually_similar")!.status, "above_calibrated_threshold");
  assert.equal(cal.findings.find(f => f.kind === "similar_colour")!.status, "provisional_ranking");
  const far = compareProducts(a, visual("p3", vec(77)), CAP_V0, [th("visually_similar", 0.9, true)]);
  assert.ok(far.ok && far.findings.length === 0);
});

check("region embeddings separate shared decoration from similar shape", () => {
  const deco = space({ level: "region", region: "decoration" }), crown = space({ level: "region", region: "crown" });
  const v = vec(5);
  const r = compareProducts(visual("p1", navy, { embeddings: [{ space: deco, vector: v, imageSha256: "a" }, { space: crown, vector: v, imageSha256: "a" }] }), visual("p2", navy, { embeddings: [{ space: deco, vector: v, imageSha256: "b" }, { space: crown, vector: vec(6), imageSha256: "b" }] }), CAP_V0, []);
  assert.ok(r.ok);
  assert.ok(r.findings.some(f => f.kind === "shared_decoration" && (f.score ?? 0) > 0.99));
  assert.ok(r.findings.some(f => f.kind === "similar_shape"));
});

check("attribute similarity needs human acceptance on both sides", () => {
  const attr = (accepted: boolean) => [{ key: "cap.visor.shape", value: "flat", accepted }];
  const r1 = compareProducts(visual("p1", navy, { attributes: attr(true) }), visual("p2", vec(3), { attributes: attr(false) }), CAP_V0, []);
  const r2 = compareProducts(visual("p1", navy, { attributes: attr(true) }), visual("p2", vec(3), { attributes: attr(true) }), CAP_V0, []);
  assert.ok(r1.ok && !r1.findings.some(f => f.kind === "similar_region_attribute"));
  assert.ok(r2.ok && r2.findings.some(f => f.kind === "similar_region_attribute"));
});

// ---------- evaluation ----------
check("cap evaluation on synthetic scenarios: guard removes every unsupported answer", () => {
  const manifest = JSON.parse(readFileSync(new URL("lib/vision/category/fixtures/cap-eval-manifest.synthetic.json", root), "utf8")) as CategoryEvalManifest;
  const vectors: Record<string, number[]> = {};
  manifest.items.forEach((item, i) => { vectors[item.productRef] = item.productRef === "fx:cap:navy-6panel-red" ? vec(500, navy, 0.2) : item.productRef === "fx:cap:navy-6panel" ? navy : vec(1000 + i); });
  const visuals = manifest.items.map(i => visual(i.productRef, vectors[i.productRef]));
  // A deliberately over-confident fixture "model": it states the truth for every labelled attribute, visible or not,
  // and gets the trucker silhouette wrong. Real model behaviour is not measured here.
  const predictions: CategoryPrediction[] = manifest.items.map((item, i) => ({
    itemId: item.id,
    outputs: item.labels.map(l => ({ key: l.key, value: item.id === "s06-trucker-mesh" && l.key === "cap.silhouette" ? "snapback" : l.value, confidence: 0.95, citedViews: item.images.map(im => im.view), modelId: "fixture-oracle", modelVersion: "0" })),
    ranked: visuals.flatMap(other => { const r = compareProducts(visuals[i], other, CAP_V0, []); return r.ok ? [{ ref: other.productRef, s: r.findings.find(f => f.kind === "visually_similar")?.score ?? -1 }] : []; }).sort((a, b) => b.s - a.s).map(x => x.ref),
    latencyMs: null,
    computeSeconds: null,
  }));
  const report = evaluateCategory(CAP_V0, manifest, predictions);
  assert.equal(report.realWorldAccuracy, NOT_EVALUATED);
  assert.equal(report.engineeringOnly, true);
  assert.ok(report.falsePositives.rawUnsupportedAnswers > 0);
  assert.equal(report.falsePositives.guardedUnsupportedAnswers, 0);
  assert.equal(report.falsePositives.wrongProposals, 1);
  assert.equal(report.attributes["cap.closure"].abstained, 2); // front-only and front+side; items with a rear view may propose
  assert.equal(report.attributes["cap.closure"].proposed, 3);
  assert.equal(report.attributes["cap.material"].abstained, 1);
  assert.equal(report.imageCoverage.missingRequiredViews.count, 3); // rear-only, blurred front, unclassified
  assert.equal(report.retrieval.recallAt1.count, 2);
  assert.equal(report.retrieval.recallAt1.total, 2);
  assert.equal(report.segmentation.missingPredictions, 1);
  assert.equal(report.latency.p95Ms, null);
  const readiness = realWorldReadiness(CAP_V0, manifest);
  assert.equal(readiness.ready, false);
  assert.ok(readiness.gaps.some(g => g.startsWith("evidence_class")));
  results.capSyntheticEvaluation = report;
  results.capRealWorldReadiness = readiness;
});

check("evaluation refuses a manifest for another protocol version", () => {
  const manifest = JSON.parse(readFileSync(new URL("lib/vision/category/fixtures/cap-eval-manifest.synthetic.json", root), "utf8")) as CategoryEvalManifest;
  assert.throws(() => evaluateCategory(CAP_V0, { ...manifest, protocolVersion: "0.2.0" }, []), /manifest_protocol_mismatch/);
  assert.throws(() => evaluateCategory(SAREE_V1, manifest, []), /manifest_protocol_mismatch/);
});

Promise.all(pending).then(() => {
  const out = new URL("docs/architecture/category-independent-vision/evidence/", root);
  mkdirSync(out, { recursive: true });
  writeFileSync(new URL("synthetic-results.json", out), JSON.stringify({ note: "Synthetic fixtures only. Engineering checks, not real-world accuracy.", ...results }, null, 2) + "\n");
  console.log(`${passed} checks passed`);
}).catch(error => { console.error(error); process.exit(1); });

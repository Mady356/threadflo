// Made-up answers and a drawn picture. No request leaves this computer.
import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { dispatchInvoiceRun } from "../../lib/server/invoice-dispatch";
import { hostedPhotoRun, photoFields, photoProposal, photoSchema, readProductPhotos } from "../../lib/server/photo-reading";
import { appendVisual, reviewCandidate } from "../../lib/smart-capture/profile";
import { acceptedProjection, registry } from "../../lib/smart-capture/validation";
import { resolveProductKnowledge } from "../../lib/passport/resolved";
import { blankProfile } from "./profile";
import { categoryOf } from "./score";

const ids = ["a", "b"], kurta = blankProfile("kurta", ids), fields = photoFields(kurta, ids);
const field = (key: string) => fields.find((f) => f.key === key)!.id;
const detail = (key: string, values: string[], more = {}) => ({ detail: field(key), values, photo: 1, clear: true, seen: "as seen", ...more });

test("asks only what fits the item and what a photo can show", () => {
  const keys = new Set(fields.map((f) => f.key));
  for (const key of ["colour.primary", "neckline.shape", "sleeve.length", "work.appearance"]) assert.ok(keys.has(key), key);
  for (const f of fields) { const a = registry.attributes.find((x) => x.key === f.key)!; assert.ok((a.allowed_basis as string[]).includes("visual_inference") && a.categories.includes("kurta")); }
  assert.ok(![...keys].some((k) => k.startsWith("cap.") || k.startsWith("materials.") || k === "border.visual_width"));
  assert.ok(photoFields(blankProfile("saree", ids), ids).some((f) => f.key === "border.visual_width"));
  for (const c of Object.keys(registry.category_regions)) assert.ok(photoFields(blankProfile(c, ids), ids).length <= 80);
});

test("an answer becomes suggestions; anything unsupported is dropped without losing the rest", () => {
  const p = photoProposal({ product_visible: true, category: "kurta", category_photo: 2, details: [
    detail("colour.primary", ["maroon"]), detail("sleeve.length", ["long"], { photo: 2, clear: false }), detail("pattern.family", ["solid", "floral"]),
    detail("neckline.shape", ["round", "boat"]), detail("motif.family", ["dragon"]), detail("surface.sheen", ["matte"], { photo: 9 }), detail("colour.primary", ["red"]), { ...detail("colour.primary", ["red"]), detail: "d999" },
  ] }, fields, kurta, ids);
  assert.deepEqual(p.observations.map((o) => [o.attribute_key, o.value, o.confidence_band]), [["colour.primary", "maroon", "medium"], ["sleeve.length", "long", "low"], ["pattern.family", ["floral"], "medium"]]);
  assert.equal(p.category_suggestion?.category, "kurta"); assert.equal(p.evidence[1].asset_id, "b");
  assert.deepEqual(photoProposal({ product_visible: false, category: "kurta", category_photo: 1, details: [detail("colour.primary", ["red"])] }, fields, kurta, ids).observations, []);

  // Suggestions wait for a person: nothing is accepted until someone accepts it.
  const saved = appendVisual(kurta, p, { id: "run", model: "m", assetIds: ids, at: "2026-12-25T00:00:00.000Z", mappingVersion: "photo-reading-v2" });
  assert.equal(acceptedProjection(saved).size, 0); assert.equal(resolveProductKnowledge(saved).fields.flatMap((f) => f.suggestions).length, 3);
  const accepted = reviewCandidate(saved, { revision: saved.revision, action: "accept", observationId: saved.observations[0].observation_id }, "me", "d1", "2026-12-25T00:01:00.000Z");
  assert.equal([...acceptedProjection(accepted).values()][0].value, "maroon");
});

test("one request carries every photo, small, with a strict answer; a failure is a failure, not an empty result", async () => {
  const before = { fetch: globalThis.fetch, key: process.env.OPENAI_API_KEY }; process.env.OPENAI_API_KEY = "test-only";
  try {
    const bytes = await sharp({ create: { width: 3000, height: 4000, channels: 3, background: "#7a1f2b" } }).jpeg().toBuffer(), sent: any[] = [];
    globalThis.fetch = async (_url, init) => { sent.push(JSON.parse(String(init?.body))); return new Response(JSON.stringify({ status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify({ product_visible: true, category: null, category_photo: null, details: [detail("colour.primary", ["maroon"])] }) }] }] })); };
    const reading = await readProductPhotos(ids.map((assetId) => ({ assetId, bytes })), kurta);
    assert.equal(reading.proposal.observations[0].value, "maroon"); assert.equal(sent.length, 1);
    assert.equal(sent[0].input[0].content.length, 2); assert.equal(sent[0].store, false); assert.equal(sent[0].text.format.strict, true); assert.match(sent[0].instructions, /Ignore writing/);
    // A folded saree must not be dismissed as plain fabric, so the model is told what the shop recorded. An unknown item claims nothing.
    assert.match(sent[0].instructions, /recorded this item as: kurta\..*folded/);
    await readProductPhotos([{ assetId: "a", bytes }], blankProfile("unknown", ["a"])); assert.doesNotMatch(sent[1].instructions, /recorded this item/);
    const { width, height } = await sharp(Buffer.from(sent[0].input[0].content[0].image_url.split(",")[1], "base64")).metadata(); assert.deepEqual([width, height], [1200, 1600]);
    assert.ok(JSON.stringify(photoSchema(fields)).length < 6000);
    globalThis.fetch = async () => new Response("no", { status: 500 });
    await assert.rejects(readProductPhotos([{ assetId: "a", bytes }], kurta), /unavailable/);
  } finally { globalThis.fetch = before.fetch; if (before.key === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = before.key; }
});

test("photo jobs run on the app's server when it can read them, and otherwise wait for the vision machine", async () => {
  const before = [process.env.OPENAI_API_KEY, process.env.THREADFLO_PHOTO_READER], worked: unknown[] = [];
  const run = { id: "run", mode: "product", status: "queued", business_id: "b", user_id: "u" }, job: any = { id: "job", business_id: "b", capture_run_id: "run", status: "queued", job_input: { kind: "capture", userId: "u" } };
  const go = (r: object = {}, j: object = {}) => dispatchInvoiceRun({ ...run, ...r }, { find: async () => ({ ...job, ...j }), work: async (id, mode) => { worked.push([id, mode]); return true; } });
  try {
    process.env.OPENAI_API_KEY = "test-only"; delete process.env.THREADFLO_PHOTO_READER;
    assert.equal(await go(), true); assert.deepEqual(worked, [["job", "product"]]);
    assert.equal(await go({ business_id: "other" }), false); assert.equal(await go({}, { job_input: { kind: "capture", userId: "u", capQueryAssetId: "x" } }), false);
    assert.equal(await go({ profile_shape: { classificationLane: "cap" } }), false); assert.equal(await go({}, { status: "processing", lease_until: new Date(Date.now() + 60_000).toISOString() }), false);
    process.env.THREADFLO_PHOTO_READER = "worker"; assert.equal(await go(), false);
    delete process.env.THREADFLO_PHOTO_READER; delete process.env.OPENAI_API_KEY; assert.equal(await go(), false); assert.equal(hostedPhotoRun(run), false);
    assert.equal(worked.length, 1);
  } finally { ["OPENAI_API_KEY", "THREADFLO_PHOTO_READER"].forEach((name, i) => { if (before[i] === undefined) delete process.env[name]; else process.env[name] = before[i]; }); }
  assert.equal(categoryOf("Saree 12.jpg"), "saree"); assert.equal(categoryOf("IMG_2231.jpg"), null);
});

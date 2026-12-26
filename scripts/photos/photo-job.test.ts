// The real job code from claim to saved suggestions, against a stand-in database, storage and AI. All data is made up.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import sharp from "sharp";
import type { ClothingProfile } from "../../lib/smart-capture/validation";
import { blankProfile } from "./profile";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const BUSINESS = id(1), USER = id(2), ENTITY = id(3), PRODUCT = id(4), PROFILE = id(5), ASSET = id(6), RUN = id(7), JOB = id(8);

for (const shop of ["usual", "jev"] as const) test(`a queued photo job is read here${shop === "jev" ? " by Jev, in the shop's own colour words" : ""}, saves suggestions once, and a failed reading keeps the photo and can be retried`, async () => {
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:59999", SUPABASE_SERVICE_ROLE_KEY: "test-only", NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-only", OPENAI_API_KEY: "test-only" });
  delete process.env.THREADFLO_GARMENT_DATABASE_URL; delete process.env.THREADFLO_PHOTO_READER; delete process.env.TYPESAFE_API_KEY; delete process.env.THREADFLO_JEV_PHOTO_BUSINESS_ID;
  if (shop === "jev") Object.assign(process.env, { TYPESAFE_API_KEY: "test-only", THREADFLO_JEV_PHOTO_BUSINESS_ID: BUSINESS });
  const photo = await sharp({ create: { width: 800, height: 1000, channels: 3, background: "#7a1f2b" } }).jpeg().toBuffer(), sha256 = createHash("sha256").update(photo).digest("hex");
  const document: ClothingProfile = { ...blankProfile("kurta", [ASSET]), profile_id: PROFILE };
  const target = { entity_id: ENTITY, target_type: "product", target_id: PRODUCT, line_id: null, business_id: BUSINESS, user_id: USER };
  const tables: Record<string, any[]> = {
    user_profiles: [{ business_id: BUSINESS, role: "owner" }], business_groups: [{ id: BUSINESS, is_demo: false }], company_entities: [{ id: ENTITY }],
    products: [{ id: PRODUCT, current_entity_id: ENTITY }], clothing_profiles: [{ id: PROFILE, ...target, revision: document.revision, document }],
    inventory_units: Array.from({ length: 25 }, (_, n) => ({ item: `item ${n}`, colour: "RANI" })),
    capture_assets: [{ id: ASSET, ...target, mode: "product", status: "stored", original_path: "a/b.jpg", metadata: { original: { sha256 } } }],
    visual_pipeline_runs: [{ id: JOB, lease_protocol: 1, business_id: BUSINESS, capture_run_id: RUN, job_key: "k", status: "queued", stages: [], output: null, attempts: 0, error: null, lease_until: "", job_input: { kind: "capture", businessId: BUSINESS, userId: USER, captureId: RUN, profileId: PROFILE, assetIds: [ASSET] } }],
  };
  const job = tables.visual_pipeline_runs[0], unknown = new Set<string>(), json = (v: unknown) => new Response(JSON.stringify(v), { headers: { "content-type": "application/json" } });
  let failing = true, asked = 0;
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input)), body = () => JSON.parse(String(init?.body ?? "{}"));
    if (url.hostname === "api.openai.com") {
      asked++; if (failing) return new Response("busy", { status: 500 });
      const line = /^(d\d+): colour primary/m.exec(body().instructions)![1];
      return json({ status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify({ product_visible: true, category: "kurta", category_photo: 1, details: [{ detail: line, values: ["maroon"], photo: 1, clear: true, seen: "deep maroon body" }] }) }] }] });
    }
    if (url.hostname === "api.typesafe.ai") {
      asked++; if (failing) return new Response("busy", { status: 500 });
      const { model, questions } = body(); return json({ model, answers: Object.fromEntries(Object.entries(questions as Record<string, { criteria: object }>).map(([key, q]) => { const choice = "Rani" in q.criteria ? "Rani" : "cannot_tell"; return [key, { type: "choice", choice, confidence: 0.95, probabilities: { [choice]: 0.95 } }]; })) });
    }
    if (url.pathname.startsWith("/storage/")) return new Response(new Uint8Array(photo));
    const name = url.pathname.split("/").at(-1)!;
    if (url.pathname.includes("/rpc/")) {
      const p = body();
      if (name === "claim_garment_job") { if (job.status !== "queued") return json(null); Object.assign(job, { status: "processing", claim_token: "t", attempts: job.attempts + 1, lease_until: new Date(Date.now() + 60_000).toISOString() }); return json(job); }
      if (name === "publish_garment_job") {
        Object.assign(job, { status: p.p_status, stages: p.p_stages, error: p.p_error, ...(p.p_output ? { output: p.p_output } : {}) });
        if (p.p_profile_document) { assert.equal(p.p_profile_revision, tables.clothing_profiles[0].revision); Object.assign(tables.clothing_profiles[0], { revision: p.p_profile_document.revision, document: p.p_profile_document }); }
        return json(true);
      }
      return json(true);
    }
    if (!tables[name]) unknown.add(name);
    const rows = tables[name] ?? [];
    return json(String(new Headers(init?.headers).get("accept")).includes("pgrst.object") ? rows[0] : rows);
  };
  try {
    const { dispatchInvoiceRun } = await import("../../lib/server/invoice-dispatch"), run = { id: RUN, mode: "product", status: "queued", business_id: BUSINESS, user_id: USER, profile_shape: null };
    const saved = () => tables.clothing_profiles[0].document as ClothingProfile;
    assert.equal(await dispatchInvoiceRun(run), true);
    assert.deepEqual([job.status, job.error, saved().observations.length], ["failed", "provider_failure", 0], `tables not provided: ${[...unknown]}`);
    failing = false; job.status = "queued"; // what the retry button does
    assert.equal(await dispatchInvoiceRun(run), true);
    assert.deepEqual([job.status, job.error, job.stages.at(-1)], ["needs_review", null, { id: "photo_reading", status: "ready" }]);
    assert.deepEqual(saved().observations.map((o) => [o.attribute_key, o.value, o.basis, o.producer.kind]), [["colour.primary", shop === "jev" ? "pink" : "maroon", "visual_inference", "model"]]);
    assert.equal(saved().analysis_runs[0].prompt_version, "photo-reading-v2"); assert.equal(saved().review_events.length, 0);
    assert.equal(await dispatchInvoiceRun(run), false); assert.equal(asked, shop === "jev" ? 3 : 2); // Jev failed and so did the usual reader, then Jev answered. Finished work is not paid for again.
    assert.equal(saved().observations[0].raw_text, shop === "jev" ? "Looks like: Rani" : "deep maroon body");
  } finally { globalThis.fetch = original; }
});

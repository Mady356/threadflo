// The real path from a forwarded file to a saved draft, against a stand-in database, storage and AI. All data is made up.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import sharp from "sharp";
import { compactInvoice } from "../lib/vision/compact-invoice";
import { parseDraft } from "../lib/threadflo/durable-visual";
import { invoiceFixture } from "./fixtures/invoice";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, BUSINESS = id(1), USER = id(2), ENTITY = id(3), ASSET = id(4), GODOWN = id(5);
test("a forwarded photo is stored, saved as this person's draft and read; removed staff are refused", async () => {
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:59999", SUPABASE_SERVICE_ROLE_KEY: "test-only", NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-only", OPENAI_API_KEY: "test-only" });
  delete process.env.THREADFLO_GARMENT_DATABASE_URL;
  // Stripes, so the reader does not call it blurred.
  const bytes = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1400"><rect width="1000" height="1400" fill="#fff"/>${Array.from({ length: 60 }, (_, i) => `<rect x="60" y="${40 + i * 22}" width="${500 + (i % 7) * 50}" height="8"/>`).join("")}</svg>`)).jpeg().toBuffer();
  const t: Record<string, any[]> = { user_profiles: [{ business_id: BUSINESS, role: "purchase" }], business_groups: [{ id: BUSINESS, is_demo: false }], company_entities: [{ id: ENTITY, business_id: BUSINESS, business_group_id: BUSINESS, gstin: "27ABCDE1234F1Z5", default_godown_id: GODOWN, reporting_timezone: "Asia/Kolkata" }],
    entity_access: [{ permissions: { view: true } }], inventory_locations: [{ id: GODOWN, company_entity_id: ENTITY }], capture_assets: [], invoice_ingestions: [], vision_documents: [], capture_runs: [], capture_selections: [], ops_events: [], voucher_drafts: [], visual_pipeline_runs: [] };
  let uploads = 0, role = "purchase"; const seen = new Set<string>(), json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } }), original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input)), method = init?.method ?? "GET", body = () => JSON.parse(String(init?.body ?? "{}")), name = url.pathname.split("/").at(-1)!;
    if (url.hostname === "api.openai.com") return json({ status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify(compactInvoice(invoiceFixture)) }] }] });
    if (url.pathname.includes("/storage/v1/")) {
      if (url.pathname.includes("/upload/sign/")) return json({ url: "/object/upload/sign/x?token=t" });
      if (method === "POST") { uploads++; return json({ Key: "k", Id: "i" }); }
      return new Response(new Uint8Array(bytes));
    }
    if (url.pathname.includes("/rpc/")) {
      const p = body(), job = t.visual_pipeline_runs[0];
      if (name === "reserve_invoice_ingestion") { if (t.invoice_ingestions[0]) return json({ ...t.invoice_ingestions[0], replayed: true });
        t.capture_assets.push({ id: ASSET, business_id: p.p_business, user_id: p.p_user, entity_id: p.p_target.entity, mode: "invoice", target_type: "draft", target_id: p.p_target.targetId, line_id: null, page_id: ASSET, version: 1, capture_method: "upload", original_path: "x/original", expected_size: p.p_files[0].size, expected_mime: p.p_files[0].mime, status: "uploading", created_at: "2026-12-25T00:00:00.000Z", metadata: null });
        t.invoice_ingestions.push({ id: p.p_id, business_id: p.p_business, user_id: p.p_user, target: p.p_target, descriptors: p.p_files, asset_ids: [ASSET], upload_status: "reserved", created_at: "2026-12-25T00:00:00.000Z", queued_at: null }); return json(t.invoice_ingestions[0]); }
      if (name === "save_voucher_draft") { t.voucher_drafts.push({ business_id: p.p_business_id, user_id: p.p_user_id, draft_key: p.p_key, saved_at: p.p_saved_at, document: p.p_document }); return json(true); }
      if (name === "enqueue_garment_job") { if (!job) t.visual_pipeline_runs.push({ id: p.p_id, lease_protocol: 1, business_id: p.p_business, capture_run_id: p.p_capture, job_key: p.p_key, job_input: p.p_input, status: "queued", stages: [], output: null, attempts: 0, error: null, lease_until: "" }); return json(t.visual_pipeline_runs[0].id); }
      if (name === "claim_capture_job") { if (job.status !== "queued") return json(null); Object.assign(job, { status: "processing", claim_token: "t", attempts: 1, lease_until: new Date(Date.now() + 60_000).toISOString() }); return json(job); }
      if (name === "publish_garment_job") { Object.assign(job, { status: p.p_status, stages: p.p_stages, error: p.p_error, ...(p.p_output ? { output: p.p_output } : {}) }); return json(true); }
      if (name === "set_capture_selection") { t.capture_selections = [{ business_id: BUSINESS, user_id: USER, revision: 1, target_key: p.p_key ?? p.p_target_key, asset_ids: [ASSET], manifest: p.p_manifest }]; return json(1); }
      seen.add(`rpc:${name}`); return json(true);
    }
    if (name === "user_profiles") return json(role ? [{ business_id: BUSINESS, role }] : []);
    if (!t[name]) { seen.add(name); return json([]); }
    if (method === "PATCH") { for (const row of t[name]) Object.assign(row, body()); return new Response(null, { status: 204 }); }
    if (method === "POST") { const rows = [body()].flat(); if (!t[name].length || name !== "capture_runs") t[name].push(...rows); return json(rows, 201); }
    if (method === "HEAD") return new Response(null, { headers: { "content-range": `0-0/${t[name].length}` } });
    return json(String(new Headers(init?.headers).get("accept")).includes("pgrst.object") ? t[name][0] : t[name]);
  };
  try {
    const { draftFromBill } = await import("../lib/communications/bill-draft"), { idFor } = await import("../lib/communications/bill-inbox");
    const sender = { phone: "919800000001", business_id: BUSINESS, user_id: USER, entity_id: ENTITY }, item: any = { message_id: "wamid.1", attempts: 1 }, file = { bytes, mime: "image/jpeg", name: "WhatsApp bill.jpg" };
    const made = await draftFromBill(sender, item, file).catch((e) => { throw Error(`${e.message}; asked for: ${[...seen]}`, { cause: e }); });
    assert.deepEqual(made, { draftId: idFor("wamid.1", "draft"), read: true }, `job: ${JSON.stringify(t.visual_pipeline_runs[0]?.error)}; asked for: ${[...seen]}`);
    assert.equal(uploads, 1); const [draft] = t.voucher_drafts, doc = draft.document;
    assert.equal(draft.draft_key, `threadflo:draft:v1:${BUSINESS}:${USER}:${ENTITY}:pe:${made.draftId}`); assert.ok(parseDraft(JSON.stringify({ savedAt: draft.saved_at, doc })));
    assert.deepEqual([doc.id, doc.form, doc.h.company_entity_id, doc.h.godown, doc.h.capture_run, doc.lines.length, doc.confirmed], [made.draftId, "pe", ENTITY, GODOWN, idFor("wamid.1", "reading"), 0, undefined]);
    assert.equal(JSON.parse(doc.h.capture_pages)[0].id, ASSET); assert.equal(t.capture_assets[0].metadata.original.sha256, createHash("sha256").update(bytes).digest("hex"));
    // The same message again changes nothing.
    assert.deepEqual(await draftFromBill(sender, item, file), made); assert.equal(t.voucher_drafts.length, 1); assert.equal(uploads, 1);
    role = "sales"; await assert.rejects(draftFromBill(sender, { ...item, message_id: "wamid.2" }, file), /no_access/);
    role = ""; await assert.rejects(draftFromBill(sender, { ...item, message_id: "wamid.3" }, file), /no_access/);
  } finally { globalThis.fetch = original; }
});

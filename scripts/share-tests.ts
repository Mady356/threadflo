/**
 * Universal sharing — server and adapter tests against an isolated local
 * Postgres with the real Production service. Fictional data only.
 * Run: npm run test:share
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createDatabase } from "./comms-local-db.mjs";

const TOKEN = "share-test-token-not-real";
const A = { business: "00000000-0000-4000-8000-000000000002", group: "00000000-0000-4000-8000-000000000003", entity: "00000000-0000-4000-8000-000000000004", user: "00000000-0000-4000-8000-000000000001" };
const B = { business: "00000000-0000-4000-8000-0000000000b2", group: "00000000-0000-4000-8000-0000000000b3", entity: "00000000-0000-4000-8000-0000000000b4" };

async function pdfText(bytes: Uint8Array) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: bytes, useSystemFonts: true }).promise;
  let text = "";
  for (let i = 1; i <= doc.numPages; i++) text += (await (await doc.getPage(i)).getTextContent()).items.map((x: any) => x.str).join(" ") + "\n";
  return { text, pages: doc.numPages };
}

async function main() {
  const { url } = await createDatabase("threadflo_production_isolated_share_test");
  Object.assign(process.env, { THREADFLO_PRODUCTION_TEST_DATABASE_URL: url, THREADFLO_PRODUCTION_TEST_TOKEN: TOKEN });
  const { productionLocalDB, closeProductionDB, productionCommand } = await import("../lib/server/production-workspace");
  const { blankJob } = await import("../lib/production/workspace");
  const { canShare, canShareAny, canShareSellingPrice } = await import("../lib/share/policy");
  const { authorizeShare, auditShare } = await import("../lib/server/share/access");
  const { GET: slipGET } = await import("../app/api/share/production/jobs/[id]/slip/route");
  const { POST: authorizePOST } = await import("../app/api/share/authorize/route");
  const { reviewedFacts, productSummary, stockSummary } = await import("../lib/share/adapters/product");
  const { purchaseShareAdapter, invoicePages } = await import("../lib/share/adapters/purchase");
  const pg = productionLocalDB()!;
  const q = async (sql: string, p: unknown[] = []) => (await pg.query(sql, p)).rows;
  const one = async (sql: string, p: unknown[] = []) => (await q(sql, p))[0];
  const passed: string[] = [];
  const ok = (n: string) => { passed.push(n); console.log(`  ✓ ${n}`); };

  // ------------------------------------------------------------ fixtures
  for (const s of [{ ...A, name: "Palki Fashion" }, { ...B, name: "Other Boutique" }]) {
    await q("insert into businesses(id,name) values($1,$2)", [s.business, s.name]);
    await q("insert into business_groups(id,name,auth_business_id,is_demo) values($1,$2,$3,true)", [s.group, s.name, s.business]);
    await q("insert into company_entities(id,name,business_group_id) values($1,$2,$3)", [s.entity, `${s.name} · Main branch`, s.group]);
  }
  await q("insert into auth.users(id,email) values($1,'owner@example.invalid')", [A.user]);
  await q("insert into users(id,name,role) values($1,'Fixture owner','owner')", [A.user]);
  const location = randomUUID(), ramesh = randomUUID(), anwar = randomUUID();
  await q("insert into inventory_locations(id,name,company_entity_id,business_group_id) values($1,'Main Godown',$2,$3)", [location, A.entity, A.group]);
  await q("insert into external_parties(id,name,party_type,business_group_id) values($1,'Ramesh Kumar','karigar',$3),($2,'Anwar Ali','karigar',$3)", [ramesh, anwar, A.group]);
  const op = { userId: A.user, businessId: A.business, businessGroupId: A.group, role: "owner", isDemo: true } as any;
  async function issue(worker: string, rate: number | null) {
    const pid = randomUUID(), sid = randomUUID();
    await q("insert into products(id,sku,title,category,status,business_group_id) values($1,$3,'Maroon Anarkali kurta','Kurtas','active',$2)", [pid, A.group, `AK-MRN-${pid.slice(0, 6)}`]);
    await q("insert into inventory_units(id,product_id,sku,status,quantity,location_id,company_entity_id,metadata) values($1,$2,'AK-MRN','in_stock',100,$3,$4,$5)", [sid, pid, location, A.entity, { unit: "pcs", cost_price: 412 }]);
    let j: any = blankJob(randomUUID(), A.entity, new Date().toISOString());
    Object.assign(j, {
      worker, source: location, process: "Zari embroidery", due: "2026-10-16",
      instructions: "Gold zari on the yoke only. Keep sleeves plain.", notes: "INTERNAL: supplier cost 412, margin 38%",
      inputs: [{ id: randomUUID(), stockId: sid, productId: pid, name: "Maroon Anarkali kurta", code: "AK-MRN", unit: "pcs", quantity: 40, used: 0, unused: 0, scrap: 0, loss: 0 }],
      rate: rate === null ? j.rate : { status: "agreed", rate, basis: "accepted", due: "acceptance", approved: 0, version: 1 },
    });
    j = (await productionCommand(op, A.entity, { id: j.id, revision: 0, operationId: randomUUID(), action: "save", payload: {}, document: j })).job;
    return (await productionCommand(op, A.entity, { id: j.id, revision: j.revision, operationId: randomUUID(), action: "issue", payload: {} })).job;
  }
  const job = await issue(ramesh, 180);
  const unrated = await issue(anwar, null);
  const req = (path: string, init: RequestInit & { token?: string | null } = {}) =>
    new Request(`http://localhost${path}`, { ...init, headers: { ...(init.token === null ? {} : { "x-production-test-token": init.token ?? TOKEN }), ...(init.headers || {}) } });

  // ------------------------------------------------------------ policy
  assert.equal(canShare("owner", "purchase", "original"), true);
  assert.equal(canShare("viewer", "product", "photos"), false, "viewing is not exporting");
  assert.equal(canShareAny("viewer", "production_job"), false);
  assert.equal(canShare("sales", "product", "photos"), true);
  assert.equal(canShare("sales", "purchase", "original"), false, "sales can't export supplier invoices");
  assert.equal(canShare("production", "production_job", "document"), true);
  assert.equal(canShare("production", "sale", "document"), false);
  assert.equal(canShare("inventory", "stock_view", "summary"), true);
  assert.equal(canShare("owner", "production_job", "photos"), false, "intents not offered for a source are refused");
  assert.equal(canShareSellingPrice("production"), false);
  ok("policy: export needs the module's working permission; viewers can't export; unknown intents refused");

  // ------------------------------------------------------------ Production slip
  const movesBefore = Number((await one("select count(*)::int n from inventory_movements")).n);
  const eventsBefore = Number((await one("select count(*)::int n from production_job_events where production_job_id=$1", [job.id])).n);
  const issuesBefore = Number((await one("select count(*)::int n from job_issue_slips where job_id=$1", [job.id])).n);
  const res = await slipGET(req(`/api/share/production/jobs/${job.id}/slip?entity=${A.entity}`), { params: Promise.resolve({ id: job.id }) });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(res.headers.get("content-type"), "application/pdf");
  assert.match(res.headers.get("x-threadflo-filename") || "", new RegExp(`^Job-slip-JI-[A-Z0-9]+-r${job.revision}\\.pdf$`));
  const bytes = new Uint8Array(await res.arrayBuffer());
  const { text } = await pdfText(bytes);
  for (const expected of ["Palki Fashion", "JOB ISSUE SLIP", job.reference, "Ramesh Kumar", "Zari embroidery", "Maroon Anarkali kurta", "AK-MRN", "40 pcs", "Gold zari on the yoke only", "₹180 per accepted piece", "16 Oct 2026", "Received by (job worker)", `Revision ${job.revision}`]) {
    assert.ok(text.replace(/\s+/g, " ").includes(expected), `slip should contain "${expected}"\n${text}`);
  }
  for (const forbidden of ["INTERNAL", "412", "margin", "Anwar"]) assert.ok(!text.includes(forbidden), `slip must not contain ${forbidden}`);
  const unratedText = (await pdfText(new Uint8Array(await (await slipGET(req(`/api/share/production/jobs/${unrated.id}/slip?entity=${A.entity}`), { params: Promise.resolve({ id: unrated.id }) })).arrayBuffer()))).text;
  assert.ok(unratedText.includes("Rate to be agreed with the shop") && !unratedText.includes("per accepted piece"), "no invented rate");
  // Print (inline) and share (attachment) are separate requests for the same document.
  const download = await slipGET(req(`/api/share/production/jobs/${job.id}/slip?entity=${A.entity}&download=1`), { params: Promise.resolve({ id: job.id }) });
  assert.match(download.headers.get("content-disposition") || "", /^attachment;/);
  assert.match(res.headers.get("content-disposition") || "", /^inline;/);
  assert.equal(Number((await one("select count(*)::int n from inventory_movements")).n), movesBefore, "no stock movement");
  assert.equal(Number((await one("select count(*)::int n from production_job_events where production_job_id=$1", [job.id])).n), eventsBefore, "no Production event");
  assert.equal(Number((await one("select count(*)::int n from job_issue_slips where job_id=$1", [job.id])).n), issuesBefore, "no second issue record");
  ok("production: slip has worker, work, item/code, quantity, instructions, due date, agreed rate (or 'to be agreed'), signature line, revision; no internal notes, costs or other workers; print and share create no movement, event or issue");

  // ------------------------------------------------------------ security
  assert.equal((await slipGET(req(`/api/share/production/jobs/${job.id}/slip?entity=${A.entity}`, { token: null }), { params: Promise.resolve({ id: job.id }) })).status, 401, "no session → no slip");
  assert.equal((await slipGET(req(`/api/share/production/jobs/${job.id}/slip?entity=${A.entity}`, { token: "wrong-token-same-length-xxxxxxx" }), { params: Promise.resolve({ id: job.id }) })).status, 401);
  const draft = blankJob(randomUUID(), A.entity, new Date().toISOString());
  assert.equal((await slipGET(req(`/api/share/production/jobs/${draft.id}/slip?entity=${A.entity}`), { params: Promise.resolve({ id: draft.id }) })).status, 404, "unknown/unsaved job");
  const actorA = { userId: A.user, businessGroupId: A.group, role: "owner", deviceLocal: false, operational: op };
  const actorB = { userId: randomUUID(), businessGroupId: B.group, role: "owner", deviceLocal: false, operational: null };
  await assert.rejects(authorizeShare(actorB, "production_job", job.id, "document"), /not found/, "cross-tenant record");
  await assert.rejects(authorizeShare({ ...actorA, role: "viewer" }, "production_job", job.id, "document"), /can't share/);
  await assert.rejects(authorizeShare({ ...actorA, role: "sales" }, "production_job", job.id, "document"), /can't share/);
  await assert.rejects(authorizeShare(actorA, "production_job", "../../etc/passwd", "document"), /not found/);
  assert.equal((await authorizeShare(actorA, "production_job", job.id, "document")).verified, "record");
  const branchWorker = { ...actorA, userId: randomUUID(), role: "production" };
  await assert.rejects(authorizeShare(branchWorker, "production_job", job.id, "document"), /Branch is not authorised/);
  await q("insert into auth.users(id,email) values($1,'branch-share@example.invalid')", [branchWorker.userId]);
  await q("insert into users(id,name,role) values($1,'Branch worker','production_manager')", [branchWorker.userId]);
  await q("insert into entity_access(user_id,company_entity_id,permissions) values($1,$2,$3)", [branchWorker.userId,A.entity,{view:true,job_issue:true}]);
  assert.equal((await authorizeShare(branchWorker,"production_job",job.id,"document")).verified,"record");
  await q("update entity_access set permissions=$3 where user_id=$1 and company_entity_id=$2", [branchWorker.userId,A.entity,{view:true,job_issue:false}]);
  await assert.rejects(authorizeShare(branchWorker,"production_job",job.id,"document"), /Branch is not authorised/);
  // The HTTP endpoint: same checks, plus same-origin and audit.
  const post = (body: unknown, headers: Record<string, string> = {}) => authorizePOST(req("/api/share/authorize", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", ...headers } }));
  assert.equal((await post({ sourceType: "production_job", sourceId: job.id, intent: "document", phase: "prepared", format: "pdf", files: 1 })).status, 200);
  assert.equal((await post({ sourceType: "production_job", sourceId: job.id, intent: "document" }, { origin: "https://evil.example" })).status, 403);
  assert.equal((await post({ sourceType: "invoice_dump", sourceId: job.id, intent: "document" })).status, 400);
  const productB = randomUUID();
  await q("insert into products(id,sku,title,category,status,business_group_id) values($1,'X','Other shop item','X','active',$2)", [productB, B.group]);
  assert.equal((await post({ sourceType: "product", sourceId: productB, intent: "photos" })).status, 404, "other business's product");
  ok("security: no session or wrong token → 401; cross-tenant and unknown records → 404; viewer/sales can't export slips; foreign origins refused");

  // ------------------------------------------------------------ audit
  await auditShare(actorA, { source: "production_job", sourceId: job.id, intent: "document", format: "pdf", files: 1, phase: "handoff", outcome: "shared" });
  const audits = await q("select action, summary from activity_log where entity_id=$1 order by created_at", [job.id]);
  assert.ok(audits.some((a) => a.action === "share.prepared" && /document as pdf · 1 file/.test(a.summary)));
  assert.ok(audits.some((a) => a.action === "share.handoff" && /shared$/.test(a.summary)));
  assert.ok(audits.every((a) => !/deliver|recipient|whatsapp/i.test(a.summary)), "no invented recipient or delivery");
  ok("audit: export prepared and handoff recorded in activity_log, with no recipient or delivery claim");

  // ------------------------------------------------------------ product (customer-safe content)
  const data: any = {
    product: { id: randomUUID(), title: "Kanjivaram Saree", code: "KS-1023-MR", category: "saree", entity: A.entity, location: null, legacyColour: null },
    knowledge: { version: 1, scope: null, revision: 3, legacy: { status: "available", claims: [] }, fields: [
      { key: "a", target: { kind: "garment" }, attribute: "colour.primary", selected: { value: "maroon" }, suggestions: [], conflicts: [] },
      { key: "b", target: { kind: "garment" }, attribute: "border.style", selected: { value: "gold_border" }, suggestions: [], conflicts: [] },
      { key: "c", target: { kind: "garment" }, attribute: "fabric", selected: null, suggestions: [{ value: "silk_ai_guess" }], conflicts: [] },
      { key: "d", target: { kind: "garment" }, attribute: "supplier.cost", selected: { value: 4200 }, suggestions: [], conflicts: [] },
    ] },
  };
  assert.deepEqual(reviewedFacts(data), ["Maroon", "Gold border"], "reviewed only; suggestions and unsafe attributes excluded");
  const summary = productSummary(data, null);
  assert.equal(summary, "Kanjivaram Saree\nKS-1023-MR\nMaroon · Gold border");
  assert.ok(!/4200|silk_ai_guess|cost/i.test(summary));
  const stock = { at: "2026-10-10T05:00:00Z", locations: [{ id: "l1", name: "Main Store", here: true, onHand: 12, available: 10, reserved: 1, held: 1, overlap: 0, unavailable: 0, additive: true }], custody: [] };
  assert.match(stockSummary(data, stock as any), /^Kanjivaram Saree · KS-1023-MR\nAvailable: 10 at Main Store\nAs of /);
  ok("product: summary states only reviewed attributes (no AI guesses, costs or supplier data); stock summary counts available pieces only");

  // ------------------------------------------------------------ purchase originals vs generated record
  const stored = { h: { vchr: "PE/0418", bill_no: "SBT/2231", capture_pages: JSON.stringify([{ url: `/api/capture/assets/${randomUUID()}`, mime: "image/jpeg" }, { url: `/api/capture/assets/${randomUUID()}`, mime: "image/jpeg" }]), purchase_stage: "posted" }, lines: [], id: randomUUID(), recordId: randomUUID(), form: "pe", confirmed: true, conf: {}, history: [] } as any;
  const pending = { ...stored, h: { ...stored.h, capture_pages: JSON.stringify([{ url: "blob:http://localhost/abc", mime: "image/jpeg" }]) } };
  const optsStored = purchaseShareAdapter(stored, "Shree Balaji Textiles").options;
  const optsPending = purchaseShareAdapter(pending, "Shree Balaji Textiles").options;
  assert.equal(invoicePages(stored).length, 2);
  assert.equal(optsStored.find((o) => o.id === "original")!.detail, "2 pages as received");
  assert.equal(optsStored.find((o) => o.id === "original")!.unavailable, undefined);
  assert.match(optsPending.find((o) => o.id === "original")!.unavailable!, /still uploading/, "pending upload isn't claimed as stored");
  assert.match(optsStored.find((o) => o.id === "document")!.label, /Threadflo purchase record/);
  assert.notEqual(optsStored.find((o) => o.id === "document")!.label, optsStored.find((o) => o.id === "original")!.label);
  ok("purchase: original invoice offered only when every page is stored (2 pages, in order); generated record is labelled as Threadflo's, never the supplier's");

  console.log(`\n${passed.length} sharing checks passed`);
  await closeProductionDB();
}

main().catch(async (e) => {
  console.error(e);
  process.exitCode = 1;
  try { (await import("../lib/server/production-workspace")).closeProductionDB(); } catch {}
});

import assert from "node:assert/strict";
import type { OperationalActor } from "../lib/server/operational/authz";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { productionLocalDB, closeProductionDB } from "../lib/server/production-workspace";
import { readProductionSlip, savedSlipRead } from "../lib/server/production-slip";
import { extractJobSlip } from "../lib/server/vision-provider";
import { parseJobSlip, type JobSlip } from "../lib/production/slip";
const result: JobSlip = { kind: "job_order", reference: "PAPER-1", worker: "Fixture worker", work: "Stitch", dueDate: null, instructions: "Hem", expectedOutput: "Kurta", lines: [{ text: "Blue fabric", code: "FAB-1", unit: "m", quantity: 3, confidence: 0.6 }], warnings: ["Handwriting requires review"] };
async function main() {
  const db = productionLocalDB(); assert(db);
  assert.equal((await db.query("select current_database() name")).rows[0].name, "threadflo_production_isolated_complete_20261020");
  await db.query(await readFile("supabase/migrations/069_production_slip_extraction.sql", "utf8"));
  const job = (await db.query("select * from production_jobs where workspace is not null order by created_at desc limit 1")).rows[0]; assert(job);
  const actor: OperationalActor = { userId: "00000000-0000-4000-8000-000000000001", businessId: "00000000-0000-4000-8000-000000000002", businessGroupId: job.business_group_id, role: "owner", isDemo: true };
  const bytes = Buffer.from([137,80,78,71,13,10,26,10]);
  async function asset() {
    const id = randomUUID();
    await db!.query("insert into media_assets(id,business_group_id,media_type,storage_url,mime_type,file_size,purpose,metadata) values($1,$2,'image','fixture','image/png',8,'job_issue',$3)", [id, actor.businessGroupId, { job: job.id, entity: job.company_entity_id, localFixtureBytes: bytes.toString("base64") }]);
    return id;
  }
  const id = await asset();
  assert.equal((await savedSlipRead(actor, job.company_entity_id, job.id, id)).status, "not_read");
  await assert.rejects(readProductionSlip(actor, job.company_entity_id, job.id, id), /mocked extraction/);
  let release!: () => void, entered!: () => void, calls = 0;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const started = new Promise<void>(resolve => { entered = resolve; });
  const fake = async () => { calls++; entered(); await gate; return result; };
  const counts = async () => (await db!.query("select (select count(*) from inventory_units) stock,(select count(*) from inventory_movements) movements,(select count(*) from job_receive_records) receipts,(select count(*) from production_jobs) jobs")).rows[0];
  const before = await counts();
  const first = readProductionSlip(actor, job.company_entity_id, job.id, id, false, fake);
  await started;
  assert.equal((await readProductionSlip(actor, job.company_entity_id, job.id, id, false, fake)).status, "reading");
  release(); assert.equal((await first).status, "ready");
  assert.deepEqual((await readProductionSlip(actor, job.company_entity_id, job.id, id, true, fake)).result, result);
  assert.equal(calls, 1);
  assert.deepEqual((await savedSlipRead(actor, job.company_entity_id, job.id, id)).result, result);
  await assert.rejects(readProductionSlip(actor, job.company_entity_id, randomUUID(), id, false, fake), /not found/);
  const bad = await asset();
  const invalid = async () => ({ ...result, inventedStockId: randomUUID() }) as JobSlip;
  for (let i=0;i<3;i++) await assert.rejects(readProductionSlip(actor, job.company_entity_id, job.id, bad, i>0, invalid), /Could not read/);
  assert.equal((await readProductionSlip(actor, job.company_entity_id, job.id, bad, true, fake)).canRetry, false);
  assert.deepEqual(await counts(), before);
  assert.throws(() => parseJobSlip({ ...result, lines: [{ ...result.lines[0], quantity: -1 }] }));
  // Exercise the real provider serialization with fetch intercepted. Never send.
  const fetchBefore = globalThis.fetch, keyBefore = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "fixture-key-not-real";
  try {
    globalThis.fetch = async (url, init) => {
      assert.equal(url, "https://api.openai.com/v1/responses");
      const body = JSON.parse(String(init?.body));
      assert.equal(body.store, false); assert.match(body.instructions, /untrusted data/);
      assert.equal(body.text.format.name, "production_slip_v1");
      return Response.json({ status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify(result) }] }] });
    };
    assert.deepEqual(await extractJobSlip({ bytes, mime: "image/png", name: "fixture" }), result);
  } finally { globalThis.fetch = fetchBefore; if (keyBefore === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = keyBefore; }
  console.log("PASS private slip extraction: single concurrent call, persisted result/replay, malformed output rejected, retries capped, wrong-job denied, local provider guard, no stock/job/receipt effects, mocked OpenAI transport");
}
main().finally(closeProductionDB).catch(error => { console.error(error); process.exitCode=1; });

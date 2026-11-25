/** Actual loopback Next -> authorised immutable custody read -> PDF. Fictional
 * local records only. Does not install migrations or reset an existing fixture. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { Pool } from "pg";
import { PDFDocument } from "pdf-lib";

const connection = process.env.THREADFLO_SALES_TEST_DATABASE_URL || "";
const database = new URL(connection), base = process.env.SALES_API_TEST_BASE || "http://localhost:3201";
const token = process.env.THREADFLO_SALES_TEST_TOKEN;
assert(["127.0.0.1", "localhost"].includes(database.hostname) && database.port === "55498" &&
  /^\/threadflo_sales_v2_test_[a-z0-9_]+$/.test(database.pathname));
assert(token && ["localhost", "127.0.0.1"].includes(new URL(base).hostname));
const id = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
async function main() {
  const db = new Pool({ connectionString: connection });
  try {
    assert((await db.query("select to_regclass('public.sales_customer_custody_issue_receipts') t")).rows[0].t);
    const customer = randomUUID(), worker = randomUUID(), custody = randomUUID();
    await db.query("insert into customers(id,business_group_id,name,phone) values($1,$2,'Original fictional custody customer','0000006641')", [customer, id(3)]);
    await db.query("insert into external_parties(id,business_group_id,name,party_type) values($1,$2,'Original fictional custody tailor','tailor')", [worker, id(3)]);
    const headers = { "content-type": "application/json", "x-sales-test-token": token!, cookie: "satvaseekr_dev_auth=1" };
    const post = async (body: unknown) => {
      const r = await fetch(`${base}/api/sales/custody`, { method: "POST", headers, body: JSON.stringify(body) });
      return { status: r.status, body: await r.json() };
    };
    const intake = await post({ entity: id(4), id: custody, operation: randomUUID(), request: {
      action: "intake", revision: 0, customer, location: id(5), garment: "Original customer blue blouse",
      instructions: "Shorten sleeves", quote: 1200, received: true,
    } });
    assert.equal(intake.status, 200, JSON.stringify(intake));
    const missing = await fetch(`${base}/api/sales/custody/${custody}/worker-receipt?entity=${id(4)}&event=${randomUUID()}`, { headers });
    assert.equal(missing.status, 404, "Unissued intake has no fabricated printable receipt");
    const issue = { entity: id(4), id: custody, operation: randomUUID(), request: { action: "issue", revision: 1, karigar: worker, confirmed: true } };
    const sent = await post(issue);
    assert.equal(sent.status, 200, JSON.stringify(sent));
    assert.equal(sent.body.issueReceipt.id, issue.operation);
    await db.query("update external_parties set name='Changed current worker' where id=$1", [worker]);
    await db.query("update customers set name='Changed current customer' where id=$1", [customer]);
    const read = async () => (await db.query(`select jsonb_build_object(
      'custody',(select to_jsonb(c) from sales_customer_custody c where id=$1),
      'events',(select jsonb_agg(to_jsonb(e) order by id) from sales_customer_custody_events e where custody_id=$1),
      'receipt',(select to_jsonb(r) from sales_customer_custody_issue_receipts r where custody_id=$1),
      'serviceInvoices',(select count(*) from sales_customer_service_invoices where custody_id=$1),
      'stock',(select count(*) from inventory_units), 'movements',(select count(*) from inventory_movements),
      'jobs',(select count(*) from production_jobs), 'sales',(select count(*) from sale_entries),
      'payments',(select count(*) from sales_receipts), 'sequences',(select jsonb_agg(to_jsonb(s) order by company_entity_id,kind,fiscal_year) from sales_v2_document_sequences s)
    ) snapshot`, [custody])).rows[0].snapshot;
    const before = await read();
    const path = `/api/sales/custody/${custody}/worker-receipt?entity=${id(4)}&event=${issue.operation}`;
    const response = await fetch(base + path, { headers });
    assert.equal(response.status, 200, await response.clone().text());
    assert.equal(response.headers.get("content-type"), "application/pdf");
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    const bytes = new Uint8Array(await response.arrayBuffer()), pdf = await PDFDocument.load(bytes);
    assert.equal(pdf.getPageCount(), 1);
    assert.equal(pdf.getTitle(), `Customer-property worker receipt ${sent.body.issueReceipt.reference}`);
    const out = "/private/tmp/threadflo-sales-v2-qa/custody-worker-document";
    await mkdir(out, { recursive: true });
    await writeFile(`${out}/actual-api-worker-receipt.pdf`, bytes);
    const content = execFileSync("pdftotext", [`${out}/actual-api-worker-receipt.pdf`, "-"], { encoding: "utf8" });
    for (const value of ["Original fictional custody customer", "Original fictional custody tailor", "Original customer blue blouse", "Shorten sleeves", "Customer-owned property"])
      assert(content.includes(value), `Original committed fact retained: ${value}`);
    for (const value of ["Changed current", "1,200", "1200", "0000006641"])
      assert(!content.includes(value), `No mutable-master, quote, payment or unnecessary phone: ${value}`);
    const download = await fetch(base + path + "&download=1", { headers });
    assert.equal(download.status, 200);
    assert(download.headers.get("content-disposition")?.startsWith("attachment;"));
    const denied = await Promise.all([
      fetch(base + path),
      fetch(base + path.replace(`entity=${id(4)}`, `entity=${randomUUID()}`), { headers }),
      fetch(base + path.replace(`event=${issue.operation}`, `event=${randomUUID()}`), { headers }),
      fetch(base + path.replace(custody, randomUUID()), { headers }),
      fetch(base + path.replace(`event=${issue.operation}`, "event=invalid"), { headers }),
    ]);
    assert.deepEqual(denied.map(r => r.status), [401, 403, 404, 404, 400]);
    assert.deepEqual(await read(), before, "All PDF/denied reads preserve exact custody, issued snapshot, inventory, money and sequences");
    const replay = await post(issue);
    assert.equal(replay.status, 200);
    assert.deepEqual(replay.body, sent.body, "Printing does not replace the original operation acknowledgement");
    assert.deepEqual(await read(), before);
    console.log("PASS actual Next/PG immutable customer-property PDF, original facts after master rename, download/inline, missing/foreign/event/auth denial, replay and zero stock/custody/money/sequence effects.");
  } finally { await db.end(); }
}
void main().catch(e => { console.error(e); process.exit(1); });

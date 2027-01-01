/**
 * What was read from Zoho Books, on a throwaway Postgres cluster with every migration applied. Made-up records only.
 *
 *   PATH=/usr/lib/postgresql/16/bin:$PATH node --import tsx scripts/connection-agents-zoho-db-tests.mts
 */
import assert from "node:assert/strict";
import { PLATFORM, migrationFiles, migrationText, startCluster } from "./security-pg17-harness";

const cluster = await startCluster("threadflo_connection_agents_zoho");
if (typeof cluster === "string") { console.log("SKIP " + cluster); process.exit(2); }
const db = cluster.client;
const q = async <T = Record<string, any>>(sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows as T[];
const one = async <T = Record<string, any>>(sql: string, params: unknown[] = []) => (await q<T>(sql, params))[0];
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, A = uuid(1), B = uuid(2), C = uuid(50), ORG = "60000000001";
let passed = 0;
const check = async (name: string, run: () => Promise<void>) => { await run(); passed += 1; console.log("ok - " + name); };
const refused = (promise: Promise<unknown>, message: RegExp) => assert.rejects(promise, message);
const begin = (at: string, gap = 60, org = ORG) => one("select begin_books_reading($1,$2,$3,$4,$5,$6) as held", [A, C, org, at, at.slice(0, 10), gap]).then(row => row.held);
const documents = (at: string, rows: object[], kind = "invoice", org = ORG) => one("select record_books_documents($1,$2,$3,$4,$5,$6::jsonb) as n", [A, C, org, kind, at, JSON.stringify(rows)]);
const lines = (at: string, rows: object[]) => one("select replace_books_bank_lines($1,$2,$3,$4,$5::jsonb) as n", [A, C, ORG, at, JSON.stringify(rows)]);
const held = (kind: string) => q("select remote_id, normalized from accounting_financial_cache where business_id=$1 and remote_type=$2 order by remote_id", [A, kind]);
const invoice = (over: object = {}) => ({ id: "1", localId: uuid(61), tie: "link", number: "SI-2056", state: "overdue", total: 32000, due: 20000, paidOn: null, paidAmount: null, ...over });

try {
  await db.query(PLATFORM);
  for (const file of await migrationFiles(true)) await db.query(await migrationText(file));
  await q("insert into businesses(id,name) values ($1,'Synthetic caps'),($2,'Other shop')", [A, B]);
  await q("insert into accounting_connections(id,business_id,provider,status,provider_organization_id) values ($1,$2,'zoho_books','connected',$3)", [C, A, ORG]);

  await check("nothing is stored for books that are not connected, or are another set", async () => {
    await refused(documents("2026-12-20T05:00:00Z", [invoice()], "invoice", "other"), /books_not_connected/);
    await refused(begin("2026-12-20T05:00:00Z", 60, "other"), /books_not_connected/);
    await refused(documents("2026-12-20T05:00:00Z", [invoice()], "contact"), /books_documents_invalid/);
    await refused(lines("2026-12-20T05:00:00Z", { not: "a list" } as any), /books_bank_lines_invalid/);
    assert.equal((await one("select count(*)::int n from accounting_financial_cache")).n, 0);
  });

  await check("two readings do not run at once, and the day's calls are counted", async () => {
    assert.equal((await begin("2026-12-20T05:00:00Z")).calls, 0);
    assert.equal(await begin("2026-12-20T05:00:30Z"), null);
    const finish = (started: string, calls: number, progress: object, finished: string | null) => q("select finish_books_reading($1,$2,$3,$4::jsonb,$5)", [A, started, calls, JSON.stringify(progress), finished]);
    await finish("2026-12-20T05:00:00Z", 20, { invoices: { page: 6 } }, null);
    const next = await begin("2026-12-20T05:02:00Z");
    assert.deepEqual([next.calls, next.progress, next.finishedAt], [20, { invoices: { page: 6 } }, undefined]);
    await finish("2026-12-20T05:00:00Z", 3, { invoices: { page: 1 } }, "2026-12-20T05:00:00Z");
    await finish("2026-12-20T05:02:00Z", 5, { invoices: { until: "x" } }, "2026-12-20T05:02:00Z");
    const later = await begin("2026-12-20T06:00:00Z");
    assert.deepEqual([later.calls, later.progress], [28, { invoices: { until: "x" } }], "an overtaken reading only adds its calls");
    assert.equal((await begin("2026-12-21T05:00:00Z")).calls, 0, "a new day");
  });

  await check("a document keeps only its named fields, and an older reading never replaces a newer one", async () => {
    await documents("2026-12-20T05:00:00Z", [invoice({ customer_name: "Meera Exampleperson", email: "meera@example.test" }), invoice({ id: "abc" }), invoice({ id: "2", localId: null })]);
    assert.deepEqual((await held("books_invoice")).map(row => [row.remote_id, Object.keys(row.normalized).sort()]), [["1", ["due", "localId", "number", "paidAmount", "paidOn", "state", "tie", "total"]]]);
    await documents("2026-12-28T05:00:00Z", [invoice({ state: "paid", due: 0, paidOn: "2026-12-28", paidAmount: 20000 })]);
    await documents("2026-12-29T05:00:00Z", [invoice({ state: "paid", due: 0, paidOn: "2026-12-28" })]);
    await documents("2026-12-27T05:00:00Z", [invoice()]);
    const [row] = await held("books_invoice");
    assert.deepEqual([row.normalized.state, row.normalized.paidOn, row.normalized.paidAmount], ["paid", "2026-12-28", 20000], "the amount known for that day stays");
    await documents("2026-12-30T05:00:00Z", [invoice({ state: "paid", due: 0, paidOn: "2026-12-30" })]);
    assert.equal((await held("books_invoice"))[0].normalized.paidAmount, null, "another day's amount does not");
  });

  await check("a link whose Zoho record was never read is the one to ask for", async () => {
    const link = (type: string, local: string, remote: string, status = "synced") => q("insert into accounting_entity_links(business_id,connection_id,local_entity_type,local_entity_id,remote_entity_type,remote_entity_id,sync_status) values ($1,$2,$3,$4,'x',$5,$6)", [A, C, type, local, remote, status]);
    await link("sales_invoice", uuid(61), "1"); await link("sales_invoice", uuid(62), "2"); await link("sales_invoice", uuid(63), "3", "failed"); await link("purchase_entry", uuid(81), "7"); await link("customer", uuid(91), "9");
    const ask = (business: string, kind: string) => q("select * from books_documents_to_read($1,$2,$3,50)", [business, C, kind]);
    assert.deepEqual(await ask(A, "invoice"), [{ remote_id: "2", local_id: uuid(62) }]);
    assert.deepEqual(await ask(A, "bill"), [{ remote_id: "7", local_id: uuid(81) }]);
    assert.deepEqual(await ask(B, "invoice"), []);
  });

  await check("bank lines are replaced whole, and never with an account number in their words", async () => {
    const line = (id: string, over: object = {}) => ({ id, day: "2026-12-28", amount: 18412, way: null, words: "NEFT", reference: null, ...over });
    await lines("2026-12-29T05:00:00Z", [line("1"), line("2"), line("2"), line("3", { amount: 0 }), line("4", { payee: "Meera Exampleperson", way: "in" })]);
    assert.deepEqual((await held("books_bank_line")).map(row => row.remote_id), ["1", "2", "4"]);
    assert.doesNotMatch(JSON.stringify(await held("books_bank_line")), /Meera/);
    await refused(lines("2026-12-30T05:00:00Z", [line("5", { words: "NEFT 123456" })]), /books_bank_lines_invalid/);
    await refused(lines("2026-12-30T05:00:00Z", [line("5", { words: "x".repeat(121) })]), /books_bank_lines_invalid/);
    assert.equal((await lines("2026-12-28T05:00:00Z", [])).n, 0);
    assert.equal((await held("books_bank_line")).length, 3, "an older reading replaces nothing");
    await lines("2026-12-30T05:00:00Z", [line("2")]);
    assert.deepEqual((await held("books_bank_line")).map(row => row.remote_id), ["2"], "the ones matched in Zoho are gone");
  });

  await check("the reports' own rows in the same store are left alone", async () => {
    await q("insert into accounting_financial_cache(business_id,provider,remote_id,remote_type,normalized) values ($1,'zoho_books','pl','report_profit_and_loss','{}')", [A]);
    await lines("2026-12-31T05:00:00Z", []);
    assert.equal((await held("report_profit_and_loss")).length, 1);
  });

  await check("nobody but the server can read or write any of it, and nothing is saved after a disconnect", async () => {
    for (const role of ["anon", "authenticated"]) {
      await db.query(`set role ${role}`);
      try {
        await refused(db.query("select 1 from public.accounting_financial_cache limit 1"), /permission denied/);
        for (const call of [`begin_books_reading('${A}','${C}','${ORG}',now(),current_date,0)`, `finish_books_reading('${A}',now(),0,'{}',null)`, `record_books_documents('${A}','${C}','${ORG}','bill',now(),'[]')`, `replace_books_bank_lines('${A}','${C}','${ORG}',now(),'[]')`, `books_documents_to_read('${A}','${C}','bill',1)`, `books_still_connected('${A}','${C}','${ORG}')`])
          await refused(db.query("select public." + call), /permission denied/);
      } finally { await db.query("reset role"); }
    }
    await db.query("set role service_role");
    try { await documents("2026-12-31T05:00:00Z", [invoice({ id: "44" })]); } finally { await db.query("reset role"); }
    await q("update accounting_connections set status='disconnected' where id=$1", [C]);
    await refused(documents("2026-12-31T06:00:00Z", [invoice()]), /books_not_connected/);
    await refused(lines("2026-12-31T06:00:00Z", []), /books_not_connected/);
  });
  console.log(`\n${passed} checks passed`);
} finally {
  await cluster.stop();
}

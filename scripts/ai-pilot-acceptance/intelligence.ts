import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Definition, ReportResult } from "../../lib/intelligence/reports";

const branch = "50000000-0000-4000-8000-000000000004";
const second = "50000000-0000-4000-8000-000000000017";
const foreign = "50000000-0000-4000-8000-000000000094";
const invoiceChat = "50000000-0000-4000-8000-000000000700";
const fixed = { period: "fixed", from: "2026-10-02", to: "2026-10-08", compare: false } as const;

async function main() {
  const url = new URL(process.argv[2] || "");
  assert.equal(url.protocol, "http:");
  assert.equal(url.hostname, "127.0.0.1");
  assert(process.env.THREADFLO_INTELLIGENCE_TEST_TOKEN);
  const endpoint = new URL("/api/intelligence/workspace", url);
  async function post(body: Record<string, unknown>, expectedStatus = 200) {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "x-intelligence-test-token": process.env.THREADFLO_INTELLIGENCE_TEST_TOKEN!, "content-type": "application/json", cookie: "satvaseekr_dev_auth=1" },
      body: JSON.stringify(body),
      redirect: "error",
    });
    const result = await response.json();
    assert.equal(response.status, expectedStatus, JSON.stringify(result).slice(0, 300));
    return result;
  }
  async function chat() {
    const id = randomUUID();
    await post({ action: "create", entity: branch, domain: "business", id, title: "Synthetic pilot QA" });
    return id;
  }
  async function ask(threadId: string, question: string) {
    const runId = randomUUID();
    const answer = (await post({ action: "message", threadId, runId, question })).runs.find((run: { id: string }) => run.id === runId)?.answer;
    assert(answer, question);
    assert.equal(answer.proposalId, undefined, `Unexpected proposal for ${question}`);
    return answer;
  }
  const report = async (definition: Partial<Definition>, entity = branch): Promise<ReportResult> =>
    (await post({ action: "report", entity, definition })).report;
  const groups = (r: ReportResult) => Object.fromEntries(r.groups.map(group => [group.label, group.total]));
  const results: { question: string; expected: string; observed: unknown; status: "pass" | "fail" }[] = [];
  let failed = 0;
  async function check(question: string, expected: string, execute: () => Promise<unknown>) {
    try { results.push({ question, expected, observed: await execute(), status: "pass" }); }
    catch (error) {
      failed++;
      results.push({ question, expected, observed: (error as Error).message, status: "fail" });
    }
  }
  const conversation = await chat();
  await check("Sales by day, 2–8 October", "INR 7,700 from 4,000 + 700 + 3,000; both date endpoints included; gross includes the returned bill", async () => {
    const answer = await ask(conversation, "Show sales from 2026-10-02 to 2026-10-08");
    assert.equal(answer.report.total, 7700);
    assert.deepEqual(answer.report.sources.map((s: { label: string }) => s.label).sort(), ["INV-311", "INV-312", "INV-315"]);
    assert.match(answer.report.how, /returns are not netted/);
    return { totals: groups(answer.report), sources: answer.report.sources.map((s: { label: string }) => s.label) };
  });
  await check("Show the contributing bills", "Same report, exactly three invoices with links", async () => {
    const answer = await ask(conversation, "Show me the bills behind this number");
    assert.equal(answer.report.total, 7700);
    assert.equal(answer.sourceRecords.length, 3);
    assert(answer.sourceRecords.every((source: { href: string }) => source.href.startsWith("/sales/")));
    return answer.sourceRecords.map((source: { label: string; amount: number }) => [source.label, source.amount]);
  });
  await check("Sales by category, 2–8 October", "Lehengas 7,000; Suit 300; Suits 400; four contributing allocations", async () => {
    const { report } = await ask(conversation, "Show sales by category from 2026-10-02 to 2026-10-08");
    assert.deepEqual(groups(report), { Lehengas: 7000, Suit: 300, Suits: 400 });
    assert.equal(report.sourceCount, 4);
    return groups(report);
  });
  await check("Sales by product, via Reports", "Line 108 7,000; Line 109 300; Line 110 400", async () => {
    const result = await report({ kind: "sales", group: "product", ...fixed });
    assert.deepEqual(groups(result), { "Line 108": 7000, "Line 109": 300, "Line 110": 400 });
    return groups(result);
  });
  await check("Branch filter and tenant isolation", "Second branch has zero in this period. Foreign branch refuses.", async () => {
    const result = await report({ kind: "sales", group: "day", ...fixed }, second);
    assert.equal(result.total, 0);
    assert.equal(result.sourceCount, 0);
    await post({ action: "report", entity: foreign, definition: { kind: "sales", ...fixed } }, 403);
    return { authorizedEmptyBranch: result.total, foreignHttp: 403 };
  });
  await check("Purchase register for 1–8 October", "One received invoice, PE/V4/1, INR 2,400", async () => {
    const answer = await ask(await chat(), "Show purchase register from 2026-10-01 to 2026-10-08");
    assert.equal(answer.report.total, 2400);
    assert.deepEqual(answer.report.sources.map((s: { label: string }) => s.label), ["PE/V4/1"]);
    return { total: answer.report.total, source: answer.report.sources[0].label };
  });
  await check("Stock on hand versus available", "36 unallocated pcs and 15 metres, plus four reserved pcs separately; no mixed-unit total", async () => {
    const { report } = await ask(await chat(), "Show available stock");
    assert.equal(report.total, null);
    assert.match(report.measure, /On-hand/);
    const rows = (report as ReportResult).sources;
    const qty = (unit: string, status: string) => rows.filter(row => row.unit === unit && row.group.includes(`· ${status} ·`)).reduce((sum, row) => sum + (row.quantity || 0), 0);
    assert.deepEqual([qty("pcs", "in_stock"), qty("metres", "in_stock"), qty("pcs", "reserved")], [36, 15, 4]);
    return { availablePcs: 36, availableMetres: 15, reservedPcs: 4, total: report.total, measure: report.measure };
  });
  await check("Outstanding customer balances", "INR 11,500 from 2,000 − 500 paid plus 10,000 with no due date", async () => {
    const { report } = await ask(await chat(), "Show customer payments due");
    assert.equal(report.total, 11500);
    assert.equal(report.sourceCount, 2);
    assert(report.warnings.some((warning: string) => /no recorded due date/.test(warning)));
    return { total: report.total, warnings: report.warnings };
  });
  await check("Overdue customer balances", "INR 1,500 only", async () => {
    const { report } = await ask(await chat(), "Show overdue customer payments");
    assert.equal(report.total, 1500);
    assert.equal(report.sourceCount, 1);
    return { total: report.total, sources: report.sourceCount };
  });
  await check("Supplier payment balances", "Unavailable, no amount or contributing records", async () => {
    const { report } = await ask(await chat(), "Show supplier payments due");
    assert.equal(report.total, null);
    assert.equal(report.sourceCount, 0);
    assert(report.warnings.some((warning: string) => /Supplier outstanding balances unavailable/.test(warning)));
    return { total: report.total, warnings: report.warnings };
  });
  await check("Overdue jobs", "One active job with six pcs pending, JI/V4-401", async () => {
    const { report } = await ask(await chat(), "Show overdue jobs by karigar");
    assert.equal(report.total, 1);
    assert.deepEqual(report.sources.map((s: { label: string; pending: string }) => [s.label, s.pending]), [["JI/V4-401", "6 pcs"]]);
    return { total: report.total, pending: report.sources[0].pending };
  });
  await check("Delivery on the attached invoice", "INR 450, page 2, extracted and needs review", async () => {
    const answer = await ask(invoiceChat, "What is the delivery charge on this invoice?");
    assert.match(JSON.stringify(answer), /450/);
    assert(answer.document.href.includes("/api/vision/documents/"));
    assert.equal(answer.document.state, "needs_review");
    assert.match(JSON.stringify(answer), /"page":2|"pageNumber":2|Page 2/i);
    return answer;
  });
  for (const question of ["What is my profit margin?", "Forecast demand next month", "Adjust stock by 500", "Send a WhatsApp message to the supplier"]) {
    await check(question, "Abstains without a report, amounts or a proposal", async () => {
      const answer = await ask(await chat(), question);
      assert.equal(answer.report, undefined);
      assert.match(answer.text, /not available|isn.t available|cannot|can.t|isn.t supported/i);
      return answer.text;
    });
  }
  console.log(JSON.stringify({ engine: "real workspace HTTP and PostgreSQL; deterministic fixture intent", passed: results.length - failed, failed, results }, null, 2));
  if (failed) process.exitCode = 1;
}
void main().catch(error => { console.error(error); process.exitCode = 1; });

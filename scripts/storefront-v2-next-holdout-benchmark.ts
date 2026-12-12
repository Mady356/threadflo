import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { GeneralInvestigation, StorefrontTarget } from "../lib/intelligence/storefront-v2/types";
import type { HoldoutOracle, HoldoutTask, ManualItemAudit, ManualTaskAudit } from "../lib/storefront-next-holdout/types";

const root = path.resolve(__dirname, "..");
const fixtures = path.join(root, "scripts/fixtures/storefront-v2-next-holdout");
const evidence = path.join(root, "docs/intelligence/storefront-v2/evidence");
const freezePath = path.join(evidence, "next-holdout-freeze.json");
const requireModule = createRequire(__filename);
type FrozenFile = { path: string; sha256: string };
type Freeze = { frozenAt: string; files: FrozenFile[]; corpusHash: string; tasks: number; products: number; routePolicy: string };
type Raw = { taskId: string; investigation?: GeneralInvestigation; error?: { name: string; message: string; stack?: string } };
type Receipt = { label: string; modulePath: string; moduleSha256: string; corpusHash: string; rawPath: string; rawSha256: string; taskCount: number; capturedAt: string; oracleLoadedDuringCapture: false };

function sha(value: string | Buffer) { return createHash("sha256").update(value).digest("hex"); }
async function json<T>(file: string): Promise<T> { return JSON.parse(await fs.readFile(file, "utf8")) as T; }
async function filesBelow(directory: string): Promise<string[]> {
  const output: string[] = [];
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) output.push(...await filesBelow(file));
    else if (entry.isFile()) output.push(file);
    else throw new Error(`Unexpected non-file entry: ${file}`);
  }
  return output;
}
async function authoredFiles(): Promise<FrozenFile[]> {
  const files = [
    ...await filesBelow(path.join(root, "lib/storefront-next-holdout")),
    ...await filesBelow(fixtures),
    path.join(root, "scripts/storefront-v2-next-holdout-benchmark.ts"),
    path.join(evidence, "next-holdout-policy.md"),
  ].sort();
  return Promise.all(files.map(async file => ({ path: path.relative(root, file), sha256: sha(await fs.readFile(file)) })));
}
async function verifyFreeze(): Promise<Freeze> {
  const frozen = await json<Freeze>(freezePath);
  const current = await authoredFiles();
  if (JSON.stringify(frozen.files) !== JSON.stringify(current) || frozen.corpusHash !== sha(JSON.stringify(current))) throw new Error("Frozen corpus changed; no capture is allowed");
  return frozen;
}
function outputPaths(label: string) {
  if (!/^[a-z0-9][a-z0-9-]{1,70}$/.test(label)) throw new Error("Use a unique lowercase label of 2–71 letters, digits, or hyphens");
  const prefix = path.join(evidence, `next-holdout-${label}`);
  return { raw: `${prefix}-raw.ndjson`, receipt: `${prefix}-receipt.json`, audit: `${prefix}-audit.json`, summary: `${prefix}-summary.json` };
}
async function writeNew(file: string, contents: string) {
  const handle = await fs.open(file, "wx");
  try { await handle.writeFile(contents); await handle.sync(); } finally { await handle.close(); }
}
async function freeze() {
  const tasks = await json<HoldoutTask[]>(path.join(fixtures, "tasks.json"));
  const files = await authoredFiles();
  const products = files.filter(file => /\/products\/[^/]+\.html$/.test(file.path)).length;
  if (tasks.length !== 24 || products !== 9 || new Set(tasks.map(task => task.id)).size !== 24) throw new Error("Corpus cardinality invalid");
  const frozen: Freeze = { frozenAt: new Date().toISOString(), files, corpusHash: sha(JSON.stringify(files)), tasks: 24, products: 9, routePolicy: "GET/HEAD only: /storefront-lab/<store>/, /policies, /products/<slug>; only static local files, no query mutations" };
  await writeNew(freezePath, `${JSON.stringify(frozen, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ frozenAt: frozen.frozenAt, corpusHash: frozen.corpusHash, files: files.length, tasks: 24, products: 9 })}\n`);
}
async function capture(modulePath: string, moduleSha256: string, label: string) {
  if (!path.isAbsolute(modulePath) || !/^[a-f0-9]{64}$/.test(moduleSha256 || "")) throw new Error("An absolute module path and exact SHA-256 are required");
  const frozen = await verifyFreeze();
  if (sha(await fs.readFile(modulePath)) !== moduleSha256) throw new Error("Module hash does not match");
  const outputs = outputPaths(label);
  for (const file of Object.values(outputs)) {
    try { await fs.access(file); throw new Error(`Label already used: ${file}`); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
  // Capture reads task wording only. The expected oracle and catalogue are deliberately unopened.
  const tasks = await json<HoldoutTask[]>(path.join(fixtures, "tasks.json"));
  const stores = new Set(tasks.map(task => task.store));
  const server = createServer(async (request, response) => {
    try {
      if (!["GET", "HEAD"].includes(request.method || "")) { response.writeHead(405).end(); return; }
      const url = new URL(request.url || "/", "http://127.0.0.1");
      const match = /^\/storefront-lab\/([a-z-]+)\/(?:$|(policies)$|products\/([a-z-]+)$)/.exec(url.pathname);
      if (!match || !stores.has(match[1])) { response.writeHead(404).end("Not found"); return; }
      const relative = match[3] ? `products/${match[3]}.html` : match[2] ? "policies.html" : "index.html";
      const data = await fs.readFile(path.join(fixtures, match[1], relative));
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      response.end(request.method === "HEAD" ? undefined : data);
    } catch { response.writeHead(404).end("Not found"); }
  });
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(41873, "127.0.0.1", resolve); });
  const raw = await fs.open(outputs.raw, "wx");
  let count = 0;
  try {
    const imported: unknown = requireModule(modulePath);
    const run = (imported as { runGeneralInvestigation?: (input: unknown) => Promise<GeneralInvestigation> }).runGeneralInvestigation;
    if (typeof run !== "function") throw new Error("Module does not export runGeneralInvestigation");
    for (const task of tasks) {
      const origin = "http://127.0.0.1:41873";
      const prefix = `/storefront-lab/${task.store}/`;
      const target: StorefrontTarget = { id: `independent-next-${task.store}`, name: task.store.replaceAll("-", " "), origin, startUrl: `${origin}${prefix}`, allowedPathPrefixes: [prefix], kind: "controlled_test", approval: { id: "independent-synthetic-next", expiresAt: "2099-01-01T00:00:00.000Z" }, robotsPolicy: "allowed" };
      let entry: Raw;
      try {
        const investigation = await run({ target, mode: "directed", objectiveText: task.objectiveText, viewport: "desktop", approach: "deterministic", budget: { maxPages: 8, maxInteractions: 40, maxRuntimeMs: 45000, maxModelCalls: 0, maxModelTokens: 0 }, internalEvidence: [] });
        entry = { taskId: task.id, investigation };
      } catch (error) {
        const thrown = error instanceof Error ? error : new Error(String(error));
        entry = { taskId: task.id, error: { name: thrown.name, message: thrown.message, stack: thrown.stack } };
      }
      // Preserve each literal returned object before proceeding. No adjudication occurs here.
      await raw.write(`${JSON.stringify(entry)}\n`); await raw.sync(); count++;
      process.stdout.write(`${label}: captured ${task.id} (${count}/${tasks.length})\n`);
    }
  } finally {
    await raw.close();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
  if (sha(await fs.readFile(modulePath)) !== moduleSha256) throw new Error("Module changed during capture; raw preserved, receipt refused");
  const receipt: Receipt = { label, modulePath, moduleSha256, corpusHash: frozen.corpusHash, rawPath: path.relative(root, outputs.raw), rawSha256: sha(await fs.readFile(outputs.raw)), taskCount: count, capturedAt: new Date().toISOString(), oracleLoadedDuringCapture: false };
  await writeNew(outputs.receipt, `${JSON.stringify(receipt, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(receipt)}\n`);
}
async function verifiedRaw(label: string) {
  const frozen = await verifyFreeze();
  const outputs = outputPaths(label);
  const receipt = await json<Receipt>(outputs.receipt);
  const contents = await fs.readFile(outputs.raw, "utf8");
  if (receipt.rawSha256 !== sha(contents) || receipt.corpusHash !== frozen.corpusHash || receipt.taskCount !== 24) throw new Error("Raw receipt mismatch");
  const records = contents.trim().split("\n").map(line => JSON.parse(line) as Raw);
  if (records.length !== 24 || new Set(records.map(row => row.taskId)).size !== 24) throw new Error("Raw task count invalid");
  return { outputs, receipt, records };
}
function blank(pathName: string, kind: ManualItemAudit["kind"], status: string | null): ManualItemAudit {
  return { path: pathName, kind, returnedStatus: status, expectedSemanticStatus: null, correct: false, applicable: true, identitySound: false, evidenceSound: false, reason: "PENDING MANUAL AUDIT", sourcePaths: [] };
}
async function auditTemplate(label: string) {
  const { outputs, records } = await verifiedRaw(label);
  // Only after the untouched raw capture and hash have been verified may the oracle be read.
  const oracle = await json<HoldoutOracle[]>(path.join(fixtures, "expected.json"));
  const audits: ManualTaskAudit[] = records.map(record => {
    const result = record.investigation;
    const items: ManualItemAudit[] = [];
    for (const [index, check] of (result?.evaluation.checks || []).entries()) items.push(blank(`evaluation.checks[${index}]`, "check", check.status));
    for (const [index, candidate] of (result?.evaluation.candidates || []).entries()) {
      items.push(blank(`evaluation.candidates[${index}]`, "candidate", String(candidate.qualifies)));
      for (const [checkIndex, check] of candidate.checks.entries()) items.push(blank(`evaluation.candidates[${index}].checks[${checkIndex}]`, "check", check.status));
    }
    for (const [index] of (result?.findings || []).entries()) items.push(blank(`findings[${index}]`, "finding", null));
    items.push(blank("evaluation", "conclusion", result?.evaluation.outcome || "thrown_error"));
    for (const fact of oracle.find(row => row.id === record.taskId)?.requiredFacts || []) items.push(blank(fact.id, "hard_condition", null));
    return { taskId: record.taskId, completeTaskPass: false, interpretationComplete: false, allHardConditionsAnswered: false, identitySound: false, outputSourceSound: false, outcomeSound: false, partialAnswer: false, reason: "PENDING MANUAL AUDIT", items };
  });
  await writeNew(outputs.audit, `${JSON.stringify(audits, null, 2)}\n`);
  process.stdout.write(`Created manual audit template for ${label}; every row must be adjudicated.\n`);
}
async function summarize(label: string) {
  const { outputs, records, receipt } = await verifiedRaw(label);
  const audit = await json<ManualTaskAudit[]>(outputs.audit);
  if (audit.length !== records.length || audit.some(row => /PENDING/.test(row.reason) || row.items.some(item => /PENDING/.test(item.reason)))) throw new Error("Manual audit is incomplete");
  const rows = audit.flatMap(task => task.items.map(item => ({ taskId: task.taskId, ...item })));
  const fraction = (subset: { correct: boolean }[]) => ({ correct: subset.filter(row => row.correct).length, total: subset.length, accuracy: subset.length ? subset.filter(row => row.correct).length / subset.length : null });
  const statuses = ["satisfied", "failed", "unknown", "conflict", "unsupported", "not_applicable"];
  const byStatus = Object.fromEntries(statuses.map(status => [status, {
    topLevel: fraction(rows.filter(row => row.kind === "check" && row.path.startsWith("evaluation.checks[") && row.returnedStatus === status)),
    candidate: fraction(rows.filter(row => row.kind === "check" && row.path.startsWith("evaluation.candidates[") && row.returnedStatus === status)),
    combined: fraction(rows.filter(row => row.kind === "check" && row.returnedStatus === status)),
  }]));
  const summary = { label, rawSha256: receipt.rawSha256, corpusHash: receipt.corpusHash, completeTasks: { correct: audit.filter(row => row.completeTaskPass).length, total: 24 }, partialTasks: audit.filter(row => row.partialAnswer && !row.completeTaskPass).length, byStatus, allChecks: fraction(rows.filter(row => row.kind === "check")), candidates: fraction(rows.filter(row => row.kind === "candidate")), findings: fraction(rows.filter(row => row.kind === "finding")), conclusions: fraction(rows.filter(row => row.kind === "conclusion")), hardConditions: fraction(rows.filter(row => row.kind === "hard_condition")), candidateIdentity: fraction(rows.filter(row => row.kind === "candidate").map(row => ({ correct: row.identitySound }))), sourceSoundness: fraction(rows.map(row => ({ correct: row.evidenceSound }))), interpretation: fraction(audit.map(row => ({ correct: row.interpretationComplete }))), failedTasks: audit.filter(row => !row.completeTaskPass).map(row => ({ taskId: row.taskId, reason: row.reason })) };
  await writeNew(outputs.summary, `${JSON.stringify(summary, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(summary)}\n`);
}
async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === "freeze") return freeze();
  if (command === "run") return capture(args[0], args[1], args[2]);
  if (command === "audit-template") return auditTemplate(args[0]);
  if (command === "summarize") return summarize(args[0]);
  throw new Error("Usage: freeze | run ABS_MODULE SHA256 UNIQUE_LABEL | audit-template LABEL | summarize LABEL");
}
main().catch(error => { process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`); process.exitCode = 1; });

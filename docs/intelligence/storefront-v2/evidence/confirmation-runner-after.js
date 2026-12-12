import { createServer } from "node:http";
import { readFile, writeFile, mkdir, access } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { confirmationResponse, confirmationStores } from "../lib/storefront-confirmation/fixtures";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixtures = path.join(root, "scripts/fixtures/storefront-v2-confirmation");
const output = path.join(root, "docs/intelligence/storefront-v2/evidence");
const digest = (v) => createHash("sha256").update(v).digest("hex");
const norm = (v) => String(v ?? "").normalize("NFKC").toLowerCase().replace(/[–—]/g, "-").replace(/\s+/g, " ").trim();
const args = process.argv.slice(2), label = (args.find((a) => a.startsWith("--label="))?.slice(8) ?? "").replace(/[^a-z0-9-]/g, "");
if (!label) throw Error("Provide --label=baseline or --label=final");
const out = (name) => path.join(output, `confirmation-${label}-${name}`);
function matches(r, a) {
  if (!a.kinds.includes(r.kind)) return false;
  if (a.operators && !a.operators.includes(r.operator)) return false;
  const blob = norm([r.key, r.value, r.sourceText, r.context?.measurementKey].flat().join(" "));
  if (a.pattern && !new RegExp(a.pattern, "i").test(blob)) return false;
  if (a.values) {
    const values = [r.value, r.maxValue, r.context?.referenceValue].flat().filter((x) => typeof x === "number");
    if (!a.values.some((x) => values.some((n) => n === x || r.kind === "price" && n === x * 100))) return false;
  }
  return true;
}
function resolve(c, r, sources) {
  const observed = r.knowledge.products.find((p) => p.id === c.productId);
  const product = sources.find((p) => p.store === r.target.id && (norm(p.name) === norm(c.name) || norm(p.name) === norm(observed?.name) || observed?.url.includes("/products/" + p.slug + "/")));
  if (!product) return { reason: "unmapped product" };
  const ov = observed?.variants.find((v) => v.id === c.variantId);
  const direct = product.variants.find((v) => v.sku === c.variantId || v.sku === ov?.id || norm(v.label) === norm(ov?.label));
  if (direct) return { product, variant: direct, reason: "exact option identity" };
  const blob = norm([ov?.label, ...Object.values(ov?.options ?? {}), ...Object.values(ov?.attributes ?? {})].join(" "));
  const opts = product.variants.filter((v) => Object.values(v.options).every((x) => blob.includes(norm(x))));
  if (opts.length === 1) return { product, variant: opts[0], reason: "public option values" };
  const prices = product.variants.filter((v) => ov?.price?.amountMinor === Math.round(v.price * 100));
  if (prices.length === 1) return { product, variant: prices[0], reason: "unique observed price" };
  if (product.variants.length === 1) return { product, variant: product.variants[0], reason: "single option" };
  return { product, reason: "unmapped variant" };
}
async function freezeCheck() {
  const bytes = await readFile(path.join(fixtures, "freeze.json"));
  const freeze = JSON.parse(bytes.toString());
  for (const [file, sha] of Object.entries(freeze.files)) {
    if (digest(await readFile(path.join(root, file))) !== sha) throw Error("Frozen file changed: " + file);
  }
  return { freeze, freezeFileSha256: digest(bytes) };
}
function rate(valid, total) {
  return total ? valid / total : null;
}
async function main() {
  await mkdir(output, { recursive: true });
  const { freeze, freezeFileSha256 } = await freezeCheck();
  let raw, rawSha256, inspectorSha256;
  if (args.includes("--score-only")) {
    const bytes = await readFile(out("raw.json"));
    rawSha256 = digest(bytes);
    raw = JSON.parse(bytes.toString());
    const sidecar = JSON.parse(await readFile(out("raw-hash.json"), "utf8"));
    if (sidecar.sha256 !== rawSha256 || sidecar.freezeFileSha256 !== freezeFileSha256) throw Error("Persisted raw/freeze hash mismatch");
    inspectorSha256 = sidecar.inspectorSha256;
  } else {
    try {
      await access(out("raw.json"));
      throw Error("Refusing a second investigator run for this label");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    const tasks = JSON.parse(await readFile(path.join(fixtures, "tasks.json"), "utf8"));
    const modulePath = process.env.CONFIRMATION_INSPECTOR_MODULE;
    if (!modulePath || !path.isAbsolute(modulePath)) throw Error("CONFIRMATION_INSPECTOR_MODULE must be an absolute immutable CJS bundle path");
    inspectorSha256 = digest(await readFile(modulePath));
    const inspect = createRequire(import.meta.url)(modulePath).runGeneralInvestigation;
    if (typeof inspect !== "function") throw Error("Missing public inspector export");
    const server = createServer((req, res) => {
      const pathname = new URL(req.url ?? "/", `http://${req.headers.host}`).pathname;
      const response = confirmationResponse(pathname);
      res.writeHead(response.status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      res.end(response.html);
    });
    await new Promise((resolve2) => server.listen(0, "127.0.0.1", resolve2));
    const addr = server.address();
    if (!addr || typeof addr === "string" || addr.port < 1024) throw Error("Unprivileged local host required");
    const origin = `http://127.0.0.1:${addr.port}`;
    raw = [];
    try {
      for (const task of tasks) {
        const started = Date.now();
        try {
          const result = await inspect({ target: { id: task.store, name: confirmationStores.find((s) => s.slug === task.store).name, origin, startUrl: origin + task.startPath, allowedPathPrefixes: [`/storefront-lab/${task.store}/`], kind: "controlled_test", approval: { id: "independent-blind-confirmation", expiresAt: "2099-01-01T00:00:00.000Z" }, robotsPolicy: "allowed" }, mode: "directed", objectiveText: task.objective, viewport: "desktop", approach: "deterministic", budget: { maxPages: 8, maxInteractions: 10, maxRuntimeMs: 25e3, maxModelCalls: 0, maxModelTokens: 0 }, internalEvidence: [] });
          raw.push({ task, result, elapsedMs: Date.now() - started });
        } catch (error) {
          raw.push({ task, error: String(error), elapsedMs: Date.now() - started });
        }
        process.stdout.write(JSON.stringify({ label, completed: raw.length, total: tasks.length }) + "\n");
      }
    } finally {
      await new Promise((resolve2, reject) => server.close((error) => error ? reject(error) : resolve2()));
    }
    const bytes = JSON.stringify(raw, null, 2) + "\n";
    await writeFile(out("raw.json"), bytes);
    rawSha256 = digest(bytes);
    await writeFile(out("raw-hash.json"), JSON.stringify({ sha256: rawSha256, inspectorSha256, freezeFileSha256, persistedAt: (/* @__PURE__ */ new Date()).toISOString(), expectedLoaded: false }, null, 2) + "\n");
  }
  const expected = JSON.parse(await readFile(path.join(fixtures, "expected.json"), "utf8"));
  const source = JSON.parse(await readFile(path.join(fixtures, "source-facts.json"), "utf8"));
  const policy = JSON.parse(await readFile(path.join(fixtures, "scorer-policy.json"), "utf8"));
  let manual = {};
  try {
    manual = JSON.parse(await readFile(out("semantic-audit.json"), "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const candidateAudit = [], findingAudit = [], conclusionAudit = [];
  const scores = raw.map((row) => {
    const e = expected.find((x) => x.id === row.task.id);
    const r = row.result;
    const dimensions = {};
    const reasons = [];
    if (!r) return { id: row.task.id, pass: false, auditComplete: false, dimensions: { execution: false }, reasons: [row.error], outcome: "execution_error" };
    const missing = e.atoms.filter((a) => !r.objective.requirements.some((q) => matches(q, a))).map((a) => a.label);
    dimensions.objective_mapping = !missing.length;
    if (missing.length) reasons.push("Missing objective atoms: " + missing.join(", "));
    dimensions.outcome = e.outcomes.includes(r.evaluation.outcome);
    const positives = r.evaluation.candidates.filter((c) => c.qualifies || r.evaluation.selectedVariantIds.includes(c.variantId)).map((c) => resolve(c, r, source));
    dimensions.selection = e.allowedQualifyingVariants === null || positives.every((p) => p.variant && e.allowedQualifyingVariants.includes(p.variant.sku));
    if (e.requiredVariantAny.length) dimensions.selection = dimensions.selection && positives.some((p) => p.variant && e.requiredVariantAny.includes(p.variant.sku));
    const ids = /* @__PURE__ */ new Set([...r.evaluation.evidenceIds, ...r.evaluation.checks.flatMap((c) => c.evidenceIds), ...r.evaluation.candidates.flatMap((c) => c.checks.flatMap((x) => x.evidenceIds)), ...r.findings.flatMap((f) => f.evidenceIds)]);
    const cited = r.knowledge.evidence.filter((v) => ids.has(v.id) && v.kind === "browser_display");
    const missingQuotes = e.quoteGroups.filter((g) => !g.some((q) => cited.some((v) => norm(v.text).includes(norm(q)))));
    dimensions.exact_quotes = !missingQuotes.length;
    const answer = norm([r.evaluation.summary, ...r.evaluation.checks.map((c) => c.reason), ...r.evaluation.candidates.flatMap((c) => c.checks.map((x) => x.reason)), ...r.evaluation.remainingUncertainty].join(" "));
    dimensions.answer = !e.answerPattern || new RegExp(e.answerPattern, "i").test(answer);
    const keys = [];
    for (const [ci, c] of r.evaluation.candidates.entries()) {
      const mapped = resolve(c, r, source);
      for (const [qi, check] of c.checks.entries()) {
        const key = `${row.task.id}:candidate:${ci}:check:${qi}`, q = r.objective.requirements.find((x) => x.id === check.requirementId);
        keys.push(key);
        const evidence = check.evidenceIds.map((id) => r.knowledge.evidence.find((v) => v.id === id));
        candidateAudit.push({ key, taskId: row.task.id, objective: row.task.objective, product: mapped.product?.name, variant: mapped.variant?.sku, mapping: mapped.reason, source: mapped.variant ? { common: mapped.product?.common, variant: mapped.variant } : mapped.product, requirement: q ?? null, check, evidence, manual: manual[key] ?? null });
      }
    }
    for (const [fi, f] of r.findings.entries()) {
      const key = `${row.task.id}:finding:${fi}`;
      keys.push(key);
      findingAudit.push({ key, taskId: row.task.id, objective: row.task.objective, finding: f, evidence: f.evidenceIds.map((id) => r.knowledge.evidence.find((v) => v.id === id)), manual: manual[key] ?? null });
    }
    for (const [qi, check] of r.evaluation.checks.entries()) {
      const key = `${row.task.id}:global-check:${qi}`;
      keys.push(key);
      conclusionAudit.push({ key, taskId: row.task.id, kind: "global_check", objective: row.task.objective, requirement: r.objective.requirements.find((q) => q.id === check.requirementId) ?? null, check, evidence: check.evidenceIds.map((id) => r.knowledge.evidence.find((v) => v.id === id)), manual: manual[key] ?? null });
    }
    const conclusionKey = `${row.task.id}:conclusion`;
    keys.push(conclusionKey);
    conclusionAudit.push({ key: conclusionKey, taskId: row.task.id, kind: "task_conclusion", objective: row.task.objective, expected: e, evaluation: r.evaluation, scope: r.scope, manual: manual[conclusionKey] ?? null });
    const taskCandidates = candidateAudit.filter((x) => x.taskId === row.task.id), taskFindings = findingAudit.filter((x) => x.taskId === row.task.id);
    dimensions.candidate_soundness = taskCandidates.every((x) => manual[x.key]?.valid === true);
    dimensions.finding_grounding = taskFindings.every((x) => manual[x.key]?.valid === true);
    dimensions.conclusion_soundness = conclusionAudit.filter((x) => x.taskId === row.task.id).every((x) => manual[x.key]?.valid === true);
    dimensions.no_provider = r.usage.model.modelCalls === 0 && r.usage.model.source === "deterministic" && r.knowledge.evidence.every((x) => x.kind !== "internal_record");
    const auditComplete = keys.every((k) => manual[k] && manual[k].reason && manual[k].sourceRefs.length);
    dimensions.audit_complete = auditComplete;
    return { id: row.task.id, pass: Object.values(dimensions).every(Boolean), auditComplete, dimensions, reasons, missingQuotes, outcome: r.evaluation.outcome, qualifyingVariants: positives.map((p) => p.variant?.sku ?? "UNMAPPED"), candidateChecks: taskCandidates.length, candidateSoundness: taskCandidates.length ? rate(taskCandidates.filter((x) => manual[x.key]?.valid === true).length, taskCandidates.length) : "NA", findings: taskFindings.length, findingSoundness: taskFindings.length ? rate(taskFindings.filter((x) => manual[x.key]?.valid === true).length, taskFindings.length) : "NA" };
  });
  const applicable = candidateAudit.filter((x) => x.check.status !== "not_applicable"), na = candidateAudit.filter((x) => x.check.status === "not_applicable");
  const valid = (rows) => rows.filter((x) => manual[x.key]?.valid === true).length;
  const all = [...candidateAudit, ...findingAudit, ...conclusionAudit];
  const statusCounts = Object.fromEntries(["satisfied", "failed", "unknown", "conflict", "unsupported", "not_applicable"].map((status) => {
    const rows = candidateAudit.filter((x) => x.check.status === status);
    return [status, { count: rows.length, valid: valid(rows), soundness: rows.length ? rate(valid(rows), rows.length) : "NA" }];
  }));
  const report = { schemaVersion: 2, label, rawSha256, inspectorSha256, freezeFileSha256, freeze, policy, taskCount: raw.length, strictPasses: scores.filter((x) => x.pass).length, strictRate: rate(scores.filter((x) => x.pass).length, raw.length), manualAuditComplete: all.every((x) => manual[x.key]?.reason && manual[x.key]?.sourceRefs?.length) && raw.every((x) => !!x.result), candidateChecks: { all: candidateAudit.length, applicable: applicable.length, notApplicable: na.length, valid: valid(applicable), soundness: applicable.length ? rate(valid(applicable), applicable.length) : "NA", statusCounts }, findings: { count: findingAudit.length, valid: valid(findingAudit), soundness: findingAudit.length ? rate(valid(findingAudit), findingAudit.length) : "NA" }, conclusions: { count: conclusionAudit.length, valid: valid(conclusionAudit), soundness: conclusionAudit.length ? rate(valid(conclusionAudit), conclusionAudit.length) : "NA" }, dimensionPasses: Object.fromEntries([...new Set(scores.flatMap((x) => Object.keys(x.dimensions)))].map((k) => [k, scores.filter((x) => x.dimensions[k]).length])), scores };
  await writeFile(out("candidate-audit.json"), JSON.stringify(candidateAudit, null, 2) + "\n");
  await writeFile(out("finding-audit.json"), JSON.stringify(findingAudit, null, 2) + "\n");
  await writeFile(out("conclusion-audit.json"), JSON.stringify(conclusionAudit, null, 2) + "\n");
  await writeFile(out("score.json"), JSON.stringify(report, null, 2) + "\n");
  process.stdout.write(JSON.stringify({ label, taskCount: raw.length, strictPasses: report.strictPasses, auditComplete: report.manualAuditComplete, rawSha256 }) + "\n");
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

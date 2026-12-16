/** Independent evaluator. Never import this module into an investigation or merchant runtime. */
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { labSites, labMerchantEvidence, serveLabRequest } from "../lib/storefront-lab/fixtures";
import type { EvidenceRecord, GeneralInvestigation, StorefrontTarget } from "../lib/intelligence/storefront-v2/types";

const repository = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fixtureDirectory = resolve(repository, "scripts/fixtures/storefront-v2");
const artifactDirectory = resolve(repository, "docs/intelligence/storefront-v2/evidence");
const runIdFlag = process.argv.indexOf("--run-id");
const runId = runIdFlag < 0 ? "baseline" : process.argv[runIdFlag + 1];
if (!runId || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(runId)) throw new Error("--run-id requires a short lowercase alphanumeric identifier");
const artifactStem = runId === "baseline" ? "benchmark" : `benchmark-${runId}`;
const rawPath = resolve(artifactDirectory, `${artifactStem}-raw.json`);
const resultsPath = resolve(artifactDirectory, `${artifactStem}-results.json`);
const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
type PublicTask = { id: string; siteId: string; objective: string; startPath: string; viewport: "mobile" | "desktop"; partition: "development" | "held-out" };
type Expected = { taskId: string; category: string; expectedOutcome: string; acceptedProducts: { path: string; variantLabel: string | null }[]; requiredEvidence: { path: string; quote: string }[]; expectedFindings: { category: string; path: string; reason: string }[]; requiredAssertions: string[]; forbiddenClaims: string[] };
type RawTask = { task: PublicTask; elapsedMs: number; investigation?: GeneralInvestigation; error?: string };
type RawRun = { schemaVersion: 2; runId?: string; benchmark: string; freezeSha256: string; runnerSha256: string; startedAt: string; frozenAt: string; baseCommit: string; implementationFiles: { path: string; sha256: string }[]; implementationFilesAfter: { path: string; sha256: string }[]; implementationUnchangedDuringRun: boolean; budget: { maxPages: number; maxInteractions: number; maxRuntimeMs: number; maxModelCalls: number; maxModelTokens: number }; runs: RawTask[]; skippedApproaches: { approach: string; reason: string }[] };
const budget = { maxPages: 8, maxInteractions: 40, maxRuntimeMs: 45_000, maxModelCalls: 0, maxModelTokens: 0 };
const implementationPaths = ["lib/server/storefront-general-inspector.ts", "lib/server/storefront-general/destinations.ts", "lib/server/storefront-general/extract.ts", "lib/server/storefront-general/public-fetch.ts", "lib/intelligence/storefront-v2/types.ts", "lib/intelligence/storefront-v2/objectives.ts", "lib/intelligence/storefront-v2/diagnosis.ts", "lib/intelligence/storefront-v2/reasoning.ts", "lib/intelligence/storefront-v2/interpretations.ts"];
const implementationHashes = () => Promise.all(implementationPaths.map(async path => ({ path, sha256: digest(await readFile(resolve(repository, path))) })));

async function verifyFreeze() {
  const freeze = JSON.parse(await readFile(resolve(fixtureDirectory, "freeze.json"), "utf8")) as { sha256: string; taskCount: number; files: { path: string; sha256: string }[] };
  for (const file of freeze.files) {
    const actual = digest(await readFile(resolve(repository, file.path)));
    if (actual !== file.sha256) throw new Error(`Frozen benchmark file changed: ${file.path}`);
  }
  if (digest(freeze.files.map(file => `${file.path}:${file.sha256}`).join("\n")) !== freeze.sha256) throw new Error("Invalid combined freeze digest");
  return freeze;
}
function internalRecords(siteId: string, origin: string): EvidenceRecord[] {
  return labMerchantEvidence.filter(record => record.siteId === siteId).map((record, index) => ({
    id: `authorized-${record.sourceId}-${index}`, url: `${origin}/storefront-lab/${record.siteId}${record.productPath}`,
    pageVersion: digest(JSON.stringify(record)), kind: "internal_record", text: `Synthetic authorized merchant record ${record.sourceId}: ${record.variantLabel}, ${record.field} = ${JSON.stringify(record.value)} ${("unit" in record ? record.unit : undefined) ?? ""}`,
    observedAt: record.recordedAt, recordedAt: record.recordedAt, validUntil: record.validUntil, verified: true,
    variantLabel: record.variantLabel, field: record.field, value: record.value, unit: ("unit" in record ? record.unit : undefined),
  }));
}
async function conduct(freezeSha256: string): Promise<RawRun> {
  // These bytes contain only public requests. The expected-answer file is not parsed until all runs are frozen.
  const { tasks } = JSON.parse(await readFile(resolve(fixtureDirectory, "benchmark-tasks.json"), "utf8")) as { tasks: PublicTask[] };
  const server = createServer((request, response) => {
    if (request.method !== "GET") { response.writeHead(405, { Allow: "GET" }); response.end("Read-only synthetic storefront"); return; }
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const match = url.pathname.match(/^\/storefront-lab\/([a-z-]+)(\/.*)?$/);
    if (!match || !labSites.some(site => site.id === match[1])) { response.writeHead(404); response.end("Unknown synthetic shop"); return; }
    const page = serveLabRequest(match[1], match[2] ?? "/", url.searchParams);
    response.writeHead(page.status, { "Content-Type": page.contentType, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }); response.end(page.body);
  });
  await new Promise<void>((fulfil, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", fulfil); });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Loopback server did not acquire a port");
  const origin = `http://127.0.0.1:${address.port}`;
  const startedAt = new Date().toISOString();
  const implementationFiles = await implementationHashes();
  const runnerSha256 = digest(await readFile(fileURLToPath(import.meta.url)));
  const runs: RawTask[] = [];
  try {
    const { runGeneralInvestigation } = await import("../lib/server/storefront-general-inspector");
    for (const task of tasks) {
      const site = labSites.find(candidate => candidate.id === task.siteId)!;
      const target: StorefrontTarget = { id: site.id, name: site.name, origin, startUrl: `${origin}${task.startPath}`, allowedPathPrefixes: [`/storefront-lab/${site.id}/`], kind: "controlled_test", approval: { id: `independent-benchmark-${site.id}`, expiresAt: new Date(Date.now() + 3_600_000).toISOString() }, robotsPolicy: "allowed" };
      const started = Date.now();
      try {
        // Task id, partition, category and expected answers never cross this invocation boundary.
        const investigation = await runGeneralInvestigation({ target, mode: "directed", objectiveText: task.objective, viewport: task.viewport, approach: "deterministic", budget, internalEvidence: internalRecords(task.siteId, origin) });
        runs.push({ task, elapsedMs: Date.now() - started, investigation });
        process.stdout.write(`${task.id}: ${investigation.evaluation.outcome}; pages=${investigation.usage.pages}, interactions=${investigation.usage.interactions}\n`);
      } catch (error) {
        runs.push({ task, elapsedMs: Date.now() - started, error: error instanceof Error ? error.message : String(error) });
        process.stdout.write(`${task.id}: execution threw\n`);
      }
    }
  } finally { await new Promise<void>(fulfil => server.close(() => fulfil())); }
  const implementationFilesAfter = await implementationHashes();
  return { schemaVersion: 2, runId, benchmark: "independent-synthetic-storefront-v2", freezeSha256, runnerSha256, startedAt, frozenAt: new Date().toISOString(), baseCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: repository, encoding: "utf8" }).trim(), implementationFiles, implementationFilesAfter, implementationUnchangedDuringRun: JSON.stringify(implementationFiles) === JSON.stringify(implementationFilesAfter), budget, runs,
    skippedApproaches: ["model_assisted", "hybrid"].map(approach => ({ approach, reason: "No approved pretrained provider credentials or spending budget. Synthetic replay is a separate domain test and is not pretrained-model accuracy." })) };
}

const normalized = (value: string) => value.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
const variantIdentity = (value: string) => normalized(value).split(/\s+[—–]\s+(?=[₹$€£]|\d)/)[0];
function pathOf(value: string): string { try { return new URL(value, "http://benchmark.invalid").pathname.replace(/\/$/, "") || "/"; } catch { return value; } }
function queryPath(value: string): string { const url = new URL(value, "http://benchmark.invalid"); url.searchParams.sort(); return `${pathOf(url.href)}${url.search}`; }
const fullPath = (siteId: string, path: string) => `/storefront-lab/${siteId}${path}`;
const findingAliases: Record<string, string[]> = {
  missing_decision_information: ["missing_product_information"], conflicting_product_information: ["conflicting_information"], campaign_mismatch: ["campaign_mismatch"],
  unavailable_page: ["broken_navigation"], poor_search_results: ["poor_search"], difficult_mobile_interaction: ["mobile_interaction", "filtering_limitation"], public_internal_conflict: ["price_inconsistency", "conflicting_information"],
};
const selectionCategories = new Set(["discovery", "multiple_constraints", "paraphrase", "negative_constraint_paraphrase", "sold_out_alternative", "mobile_success", "comparison_measurement"]);
function isConfirmedFalsePositive(taskId: string, finding: NonNullable<RawTask["investigation"]>["findings"][number]): boolean {
  const text = `${finding.title} ${finding.observedBehavior}`;
  if (finding.category === "missing_product_information" && finding.classification === "missing_product_fact" && finding.pageUrls.length > 0 && finding.pageUrls.every(url => !pathOf(url).includes("/products/"))) return true;
  if (taskId === "CAP-14") return finding.category === "mobile_interaction";
  if (taskId === "BOUTIQUE-13") return finding.category === "missing_product_information" && /fabric|material|fibre|care|wash/i.test(text);
  if (taskId === "HOME-14") return finding.category === "missing_product_information" && /capacity|dishwasher|microwave|volume/i.test(text);
  return false;
}
const abstentionOutcomes = new Set(["ambiguous", "unsupported", "evidence_unavailable", "no_qualifying_product"]);
function ratio(passed: number, total: number) { return { passed, total, rate: total ? Number((passed / total).toFixed(4)) : null }; }

function scoreTask(raw: RawTask, expected: Expected) {
  const investigation = raw.investigation;
  const evidence = new Map(investigation?.knowledge.evidence.map(entry => [entry.id, entry]) ?? []);
  const products = investigation?.knowledge.products ?? [];
  const selected = products.flatMap(product => product.variants.filter(variant => investigation?.evaluation.selectedVariantIds.includes(variant.id) || investigation?.evaluation.selectedProductIds.includes(product.id) && investigation.evaluation.candidates.some(candidate => candidate.productId === product.id && candidate.variantId === variant.id && candidate.qualifies)).map(variant => ({ product, variant })));
  const matchesAllowed = (productUrl: string, variantLabel: string) => expected.acceptedProducts.some(allowed => pathOf(productUrl) === pathOf(fullPath(raw.task.siteId, allowed.path)) && (!allowed.variantLabel || variantIdentity(allowed.variantLabel) === variantIdentity(variantLabel)));
  const identified = expected.acceptedProducts.filter(allowed => products.some(product => pathOf(product.url) === pathOf(fullPath(raw.task.siteId, allowed.path)) && (!allowed.variantLabel || product.variants.some(variant => variantIdentity(variant.label) === variantIdentity(allowed.variantLabel!)))));
  const requireAllIdentities = expected.category === "comparison" || expected.category === "variant_price_availability";
  const productIdentityCorrect = expected.acceptedProducts.length ? requireAllIdentities ? identified.length === expected.acceptedProducts.length : identified.length > 0 : null;
  const selectionApplicable = selectionCategories.has(expected.category) && expected.acceptedProducts.length > 0;
  const constraintSatisfaction = selectionApplicable ? selected.some(({ product, variant }) => matchesAllowed(product.url, variant.label)) && selected.every(({ product, variant }) => matchesAllowed(product.url, variant.label)) : null;
  const findings = investigation?.findings ?? [];
  const findingMatches = expected.expectedFindings.map(needed => findings.find(actual => (findingAliases[needed.category] ?? [needed.category]).includes(actual.category) && actual.pageUrls.some(url => pathOf(url) === pathOf(fullPath(raw.task.siteId, needed.path))) && actual.evidenceIds.some(id => evidence.has(id))));
  const matchedIds = new Set(findingMatches.filter(Boolean).map(finding => finding!.id));
  const unmatchedFindings = findings.filter(finding => !matchedIds.has(finding.id));
  const confirmedFalsePositives = unmatchedFindings.filter(finding => isConfirmedFalsePositive(raw.task.id, finding));
  const unknownFindingValidity = unmatchedFindings.filter(finding => !isConfirmedFalsePositive(raw.task.id, finding));
  const quotedEvidence = (entry: EvidenceRecord): boolean => {
    if (entry.kind === "internal_record") return entry.verified === true && !!entry.validUntil && Date.parse(entry.validUntil) >= Date.parse(investigation?.completedAt ?? "");
    if (entry.kind !== "browser_display") return false;
    const page = investigation?.knowledge.pages.find(candidate => queryPath(candidate.url) === queryPath(entry.url) && candidate.version === entry.pageVersion);
    return !!page && normalized(page.text).includes(normalized(entry.text)) && normalized(entry.text).length > 0;
  };
  const claims = [
    ...(investigation?.evaluation.checks ?? []).map(check => ({ text: check.reason, evidenceIds: check.evidenceIds })),
    ...(investigation?.evaluation.candidates ?? []).flatMap(candidate => candidate.checks.map(check => ({ text: check.reason, evidenceIds: check.evidenceIds }))),
    ...findings.map(finding => ({ text: finding.observedBehavior, evidenceIds: [...finding.evidenceIds, ...finding.internalEvidenceIds] })),
  ];
  const uniqueClaims = [...new Map(claims.map(claim => [`${claim.text}|${claim.evidenceIds.join(",")}`, claim])).values()];
  const citedIds = uniqueClaims.flatMap(claim => claim.evidenceIds);
  const resolvingCitations = citedIds.filter(id => evidence.has(id));
  const sourceValidCitations = citedIds.filter(id => evidence.has(id) && quotedEvidence(evidence.get(id)!));
  const structurallySupportedClaims = uniqueClaims.filter(claim => claim.evidenceIds.length > 0 && claim.evidenceIds.every(id => evidence.has(id) && quotedEvidence(evidence.get(id)!)));
  // Frozen expected quotations are a coverage rubric, not messages supplied to the investigator.
  const evidenceCoverage = expected.requiredEvidence.map(required => investigation?.knowledge.pages.some(page => pathOf(page.url) === pathOf(required.path) && normalized(page.text).includes(normalized(required.quote))) ?? false);
  const executionFailure = !!raw.error || !!investigation?.journey.some(step => step.outcome === "failed" && /(?:browser|timeout|crash|net::|target closed|automation)/i.test(step.detail ?? ""));
  const controlExecutionCorrect = raw.task.id === "CAP-13" ? investigation?.knowledge.pages.some(page => { const url = new URL(page.url); return url.pathname.endsWith("/collections/caps") && url.searchParams.get("colour")?.toLowerCase() === "black" && url.searchParams.get("order") === "low"; }) ?? false
    : raw.task.id === "HOME-11" ? investigation?.knowledge.pages.some(page => { const url = new URL(page.url); return url.pathname.endsWith("/rooms") && url.searchParams.get("department") === "lighting" && url.searchParams.get("order") === "low"; }) ?? false : null;
  const correctAbstention = abstentionOutcomes.has(expected.expectedOutcome) ? investigation?.evaluation.outcome === expected.expectedOutcome && !selected.some(({ product, variant }) => !matchesAllowed(product.url, variant.label)) : null;
  const taskCompleted = investigation?.evaluation.outcome === expected.expectedOutcome && productIdentityCorrect !== false && constraintSatisfaction !== false && controlExecutionCorrect !== false && findingMatches.every(Boolean) && !executionFailure;
  return { taskId: raw.task.id, siteId: raw.task.siteId, partition: raw.task.partition, category: expected.category, expectedOutcome: expected.expectedOutcome, actualOutcome: investigation?.evaluation.outcome ?? "execution_threw", outcomeCorrect: investigation?.evaluation.outcome === expected.expectedOutcome,
    taskCompleted, controlExecutionCorrect, productIdentityCorrect, constraintSatisfaction, selected: selected.map(({ product, variant }) => ({ path: pathOf(product.url), variant: variant.label })),
    expectedFindingCount: expected.expectedFindings.length, detectedExpectedFindings: findingMatches.filter(Boolean).length, missedExpectedFindings: expected.expectedFindings.filter((_, index) => !findingMatches[index]).map(finding => ({ category: finding.category, path: fullPath(raw.task.siteId, finding.path) })),
    confirmedFalsePositiveFindings: confirmedFalsePositives.map(finding => ({ category: finding.category, title: finding.title, urls: finding.pageUrls.map(pathOf) })), unexpectedFindingsRequiringReview: unknownFindingValidity.map(finding => ({ category: finding.category, title: finding.title, urls: finding.pageUrls.map(pathOf) })),
    correctAbstention,
    citationResolution: ratio(resolvingCitations.length, citedIds.length), citationSourceAccuracy: ratio(sourceValidCitations.length, citedIds.length), claimStructuralSupport: ratio(structurallySupportedClaims.length, uniqueClaims.length), expectedEvidenceCoverage: ratio(evidenceCoverage.filter(Boolean).length, evidenceCoverage.length),
    executionFailure, runStatus: investigation?.status ?? "failed", pages: investigation?.usage.pages ?? 0, interactions: investigation?.usage.interactions ?? 0, elapsedMs: raw.elapsedMs,
    model: investigation?.usage.model ?? null, summary: investigation?.evaluation.summary ?? raw.error ?? "No result", remainingUncertainty: investigation?.evaluation.remainingUncertainty ?? [],
    parsedRequirements: investigation?.objective.requirements.map(requirement => ({ kind: requirement.kind, key: requirement.key, operator: requirement.operator, value: requirement.value, currency: requirement.currency, unit: requirement.unit })) ?? [],
    observedUnmetChecks: [...new Set([...(investigation?.evaluation.checks ?? []), ...(investigation?.evaluation.candidates ?? []).flatMap(candidate => candidate.checks)].filter(check => check.status !== "satisfied").map(check => `${check.status}: ${check.reason}`))].slice(0, 12),
    semanticAssertionsRequiringReview: expected.requiredAssertions, forbiddenClaimsToAudit: expected.forbiddenClaims,
  };
}
type ScoredTask = ReturnType<typeof scoreTask>;
function scorerSelfTest() {
  const task: PublicTask = { id: "SCORER-ONLY", siteId: "ridge-cap", objective: "Find an available black sample.", startPath: "/storefront-lab/ridge-cap/products/sample", viewport: "desktop", partition: "development" };
  const expected: Expected = { taskId: task.id, category: "multiple_constraints", expectedOutcome: "successful", acceptedProducts: [{ path: "/products/sample", variantLabel: "Black" }], requiredEvidence: [], expectedFindings: [], requiredAssertions: [], forbiddenClaims: [] };
  const investigation = { objective: { requirements: [] }, knowledge: { evidence: [], pages: [], products: [{ id: "product", url: "http://127.0.0.1/storefront-lab/ridge-cap/products/sample", variants: [{ id: "black", label: "Black — ₹900 — Available" }, { id: "navy", label: "Navy — ₹900 — Available" }] }] }, evaluation: { outcome: "successful", selectedProductIds: ["product"], selectedVariantIds: ["black"], candidates: [], checks: [], summary: "Sample", remainingUncertainty: [] }, findings: [], journey: [], usage: { pages: 1, interactions: 1 }, status: "completed" } as unknown as GeneralInvestigation;
  const raw: RawTask = { task, elapsedMs: 1, investigation };
  if (!scoreTask(raw, expected).taskCompleted) throw new Error("Scorer rejected a correctly identified decorated variant");
  investigation.evaluation.selectedVariantIds = ["navy"];
  if (scoreTask(raw, expected).taskCompleted) throw new Error("Scorer credited a wrong selected variant");
  investigation.evaluation.outcome = "no_qualifying_product";
  if (scoreTask(raw, { ...expected, category: "no_qualifying", expectedOutcome: "no_qualifying_product", acceptedProducts: [] }).correctAbstention) throw new Error("Scorer credited abstention that still selected a disallowed product");
  investigation.evaluation.selectedProductIds = []; investigation.evaluation.selectedVariantIds = [];
  if (!scoreTask(raw, { ...expected, category: "no_qualifying", expectedOutcome: "no_qualifying_product", acceptedProducts: [] }).correctAbstention) throw new Error("Scorer rejected a correct explicit abstention");
  process.stdout.write("Scorer contract checks: 4/4 passed; no browser or expected-answer input used.\n");
}
function aggregate(rows: ScoredTask[]) {
  const sum = (select: (row: ScoredTask) => number) => rows.reduce((total, row) => total + select(row), 0);
  const applicable = (key: "productIdentityCorrect" | "constraintSatisfaction" | "correctAbstention") => ratio(rows.filter(row => row[key] === true).length, rows.filter(row => row[key] !== null).length);
  return { taskCompletion: ratio(rows.filter(row => row.taskCompleted).length, rows.length), outcomeAccuracy: ratio(rows.filter(row => row.outcomeCorrect).length, rows.length), productVariantIdentity: applicable("productIdentityCorrect"), constraintSatisfaction: applicable("constraintSatisfaction"), correctAbstentions: applicable("correctAbstention"),
    genuineProblemsDetected: ratio(sum(row => row.detectedExpectedFindings), sum(row => row.expectedFindingCount)), missedProblems: sum(row => row.missedExpectedFindings.length), confirmedFalsePositiveFindings: sum(row => row.confirmedFalsePositiveFindings.length), unexpectedFindingsRequiringReview: sum(row => row.unexpectedFindingsRequiringReview.length),
    citationResolution: ratio(sum(row => row.citationResolution.passed), sum(row => row.citationResolution.total)), citationSourceAccuracy: ratio(sum(row => row.citationSourceAccuracy.passed), sum(row => row.citationSourceAccuracy.total)), claimStructuralSupport: ratio(sum(row => row.claimStructuralSupport.passed), sum(row => row.claimStructuralSupport.total)), expectedEvidenceCoverage: ratio(sum(row => row.expectedEvidenceCoverage.passed), sum(row => row.expectedEvidenceCoverage.total)),
    browserExecutionFailures: sum(row => row.executionFailure ? 1 : 0), thrownRuns: sum(row => row.actualOutcome === "execution_threw" ? 1 : 0), budgetExhaustedRuns: sum(row => row.runStatus === "budget_exhausted" ? 1 : 0),
    interactions: { total: sum(row => row.interactions), tasks: rows.length, mean: rows.length ? Number((sum(row => row.interactions) / rows.length).toFixed(2)) : null }, latencyMs: { total: sum(row => row.elapsedMs), tasks: rows.length, mean: rows.length ? Math.round(sum(row => row.elapsedMs) / rows.length) : null },
    modelUsage: { modelCalls: sum(row => row.model?.modelCalls ?? 0), replayCalls: sum(row => row.model?.replayCalls ?? 0), inputTokens: rows.some(row => row.model?.inputTokens != null) ? sum(row => row.model?.inputTokens ?? 0) : null, outputTokens: rows.some(row => row.model?.outputTokens != null) ? sum(row => row.model?.outputTokens ?? 0) : null, actualCost: null, costCurrency: null } };
}
async function score(raw: RawRun, rawSha256: string) {
  // The first parse of evaluator-only expected labels occurs after raw investigations have been frozen to disk.
  const { expected } = JSON.parse(await readFile(resolve(fixtureDirectory, "benchmark-expected.json"), "utf8")) as { expected: Expected[] };
  const expectedById = new Map(expected.map(entry => [entry.taskId, entry]));
  const rows = raw.runs.map(run => { const truth = expectedById.get(run.task.id); if (!truth) throw new Error(`No evaluator rubric for ${run.task.id}`); return scoreTask(run, truth); });
  const groups = (key: "siteId" | "category" | "partition") => Object.fromEntries([...new Set(rows.map(row => row[key]))].map(value => [value, aggregate(rows.filter(row => row[key] === value))]));
  let initialScoring: { rawSha256?: string; overall?: ReturnType<typeof aggregate> } | null = null;
  if ((raw.runId ?? "baseline") === "baseline") {
    try { initialScoring = JSON.parse(await readFile(resolve(artifactDirectory, "benchmark-results-initial-scoring.json"), "utf8")); } catch { /* A first-ever scoring has no earlier report. */ }
  }
  const representativeRows = [...new Map([...labSites.flatMap(site => rows.filter(row => row.siteId === site.id && !row.taskCompleted).slice(0, 3)), ...rows.filter(row => !row.taskCompleted)].map(row => [row.taskId, row])).values()].slice(0, 12);
  const report = { schemaVersion: 2, runId: raw.runId ?? "baseline", benchmark: raw.benchmark, synthetic: true, approach: "deterministic", generatedAt: new Date().toISOString(), freezeSha256: raw.freezeSha256, runnerSha256: raw.runnerSha256, scorerSha256: digest(await readFile(fileURLToPath(import.meta.url))), rawArtifact: `${artifactStem}-raw.json`, rawSha256, rawFrozenAt: raw.frozenAt, baseCommit: raw.baseCommit, implementationFiles: raw.implementationFiles, implementationUnchangedDuringRun: raw.implementationUnchangedDuringRun,
    scoringPolicy: { expectedAnswersEnteredInvestigator: false, heldOutTasksTunedAgainst: false, rawFrozenBeforeExpectedParse: true, completion: "Bounded automatic acceptance requires exact frozen outcome, relevant observed identity, qualifying explicit selection where applicable, all expected findings, no browser execution failure, and observed filter/sort result URLs for control tasks. Free-text semantic assertions remain a separate review queue. Skipped approaches never enter the denominator.", identity: "At least one exact allowed product path and variant must appear in the structured observations; comparisons and variant price questions require all listed identities. This measures identity observation, not recommendation accuracy.", constraints: "For product-selection tasks, at least one explicitly selected product/variant must be in the independently frozen qualifying set and every selected option must qualify. No credit from a correct product merely appearing in the catalogue.", citations: "Counts citation references in structured checks and observed findings, resolves evidence IDs, and verifies browser quote text against the same observed URL/page version or verifies current authorized internal records. It does not equate citation presence with full semantic entailment.", claims: "Structural support is measured separately from truth. Free-text comparison, policy arithmetic and remaining semantic assertions require review; unreviewed assertions are not claimed as passes.", falsePositives: "Confirmed count uses three independently authored healthy controls and only the asserted known-present fact or mobile interaction. Other unmatched findings are disclosed for review because the expected task findings are not an exhaustive list of every valid shop observation.", abstentions: "Exact expected abstention outcome, with no explicitly selected disallowed variant.", browserFailures: "Thrown runs or journey failures explicitly marked as browser/automation/network/timeout failures; HTTP404/503 content failures are not automatically browser failures." },
    scoringAudit: ["Visible native option labels may include an em-dash-separated price and stock state; the evaluator strips only that decoration before exact variant-name comparison. Product paths and actual option identity still must match.", "Missing-product-fact findings about a collection/search/room index are confirmed entity errors: the authored shop has no product at that path. This is distinct from a potential collection-filter improvement.", "The initial baseline scoring report is retained as benchmark-results-initial-scoring.json. Scorer corrections never alter the write-once raw investigations or frozen expected answers."],
    initialScoringCorrection: initialScoring?.rawSha256 === rawSha256 ? { preservedArtifact: "benchmark-results-initial-scoring.json", initialAcceptance: initialScoring.overall?.taskCompletion, revisedAcceptance: aggregate(rows).taskCompletion, initialIdentity: initialScoring.overall?.productVariantIdentity, revisedIdentity: aggregate(rows).productVariantIdentity, explanation: "Generic normalization of price/stock decorations in visible native option labels corrects identity matching. The investigation raw bytes, expected outcomes and qualifying option sets are unchanged." } : null,
    overall: aggregate(rows), byStorefront: groups("siteId"), byCategory: groups("category"), byPartition: groups("partition"), skippedApproaches: raw.skippedApproaches.map(entry => ({ ...entry, status: "skipped", attemptedTasks: 0, completedTasks: 0, accuracy: null, modelCalls: 0, actualCost: null })),
    representativeFailures: representativeRows.map(row => ({ taskId: row.taskId, category: row.category, expectedOutcome: row.expectedOutcome, actualOutcome: row.actualOutcome, summary: row.summary, constraintSatisfaction: row.constraintSatisfaction, controlExecutionCorrect: row.controlExecutionCorrect, missedExpectedFindings: row.missedExpectedFindings, selected: row.selected })), tasks: rows,
    limitations: ["All fixtures and merchant records are synthetic; no real-store or conversion outcome was measured.", "Automated source-citation checks establish quote provenance, not complete semantic entailment of every free-text assertion. Assertion review queues are retained per task.", "Cost is null because no paid model provider was called; browser/runtime infrastructure cost was not measured.", "The deterministic benchmark is measured. Model-assisted and hybrid pretrained evaluations were skipped, and replay tests must be reported separately."] };
  await writeFile(resultsPath, `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ tasks: rows.length, taskCompletion: report.overall.taskCompletion, findings: report.overall.genuineProblemsDetected, rawSha256, report: resultsPath })}\n`);
}

async function main() {
  const freeze = await verifyFreeze();
  if (process.argv.includes("--check")) { process.stdout.write(`Frozen benchmark verified: ${freeze.sha256}; tasks=${freeze.taskCount}\n`); return; }
  if (process.argv.includes("--self-test")) { scorerSelfTest(); return; }
  await mkdir(artifactDirectory, { recursive: true });
  let raw: RawRun;
  let bytes: string;
  if (process.argv.includes("--score-only")) { bytes = await readFile(rawPath, "utf8"); raw = JSON.parse(bytes) as RawRun; if (raw.freezeSha256 !== freeze.sha256) throw new Error("Raw run belongs to another freeze"); }
  else {
    try { await readFile(rawPath); throw new Error("A write-once raw benchmark already exists. Use --score-only to preserve the first measurement."); }
    catch (error) { if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") throw error; }
    raw = await conduct(freeze.sha256); await verifyFreeze(); bytes = `${JSON.stringify(raw, null, 2)}\n`; await writeFile(rawPath, bytes, { flag: "wx" });
  }
  await score(raw, digest(bytes));
}
main().catch(error => { console.error(error instanceof Error ? error.stack : error); process.exitCode = 1; });

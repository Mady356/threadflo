import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import path from 'node:path';
import type { GeneralInvestigation } from '../lib/intelligence/storefront-v2/types';

async function main() {
const root = process.cwd();
const evidenceDir = path.join(root, 'docs/intelligence/storefront-v2/evidence');
const fixtureDir = path.join(root, 'scripts/fixtures/storefront-v2-verification');
const inputDir = path.join(root, 'lib/storefront-verification');
const freezePath = path.join(evidenceDir, 'verification-holdout-freeze.json');
const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const json = async (file: string) => JSON.parse(await readFile(file, 'utf8'));
const save = async (file: string, value: unknown) => writeFile(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
const arg = (name: string) => { const i = process.argv.indexOf(name); return i < 0 ? undefined : process.argv[i + 1]; };
const phase = arg('--phase');
const label = arg('--label');
if (!['run', 'audit', 'score'].includes(phase || '') || !label || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,80}$/.test(label)) throw new Error('Use --phase run|audit|score --label DISTINCT_LABEL');
const runDir = path.join(evidenceDir, `verification-holdout-${label}`);
const budget = { maxPages: 8, maxInteractions: 40, maxRuntimeMs: 45_000, maxModelCalls: 0, maxModelTokens: 0 };
const freeze = await json(freezePath);
for (const file of freeze.files) {
  const digest = sha(await readFile(path.join(root, file.path)));
  if (digest !== file.sha256) throw new Error(`Frozen input changed: ${file.path}`);
}
const freezeSha256 = sha(await readFile(freezePath));
if (phase === 'run') {
  const modulePath = process.env.VERIFICATION_INSPECTOR_MODULE;
  const wantedSha = process.env.VERIFICATION_INSPECTOR_SHA256;
  if (!modulePath || !path.isAbsolute(modulePath) || !wantedSha || !/^[a-f0-9]{64}$/.test(wantedSha)) throw new Error('Absolute VERIFICATION_INSPECTOR_MODULE and VERIFICATION_INSPECTOR_SHA256 required');
  const moduleSha256 = sha(await readFile(modulePath));
  if (moduleSha256 !== wantedSha) throw new Error('Immutable inspector hash mismatch');
  await mkdir(runDir, { recursive: false }); // A label is never overwritten, including partial failures.
  await save(path.join(runDir, 'run-start.json'), { label, modulePath, moduleSha256, freezeSha256, budget, phase: 'RUN; expected answers not parsed', startedAt: new Date().toISOString() });
  const tasks = await json(path.join(inputDir, 'tasks.json'));
  const routes = await json(path.join(fixtureDir, 'routes.json'));
  const requests: { method: string; path: string }[] = [];
  const server = createServer(async (req, res) => {
    const pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
    requests.push({ method: req.method || '', path: pathname });
    if (!['GET', 'HEAD'].includes(req.method || '') || !Object.hasOwn(routes, pathname)) { res.writeHead(404); res.end('Not found'); return; }
    const resolved = path.resolve(fixtureDir, routes[pathname]);
    if (!resolved.startsWith(fixtureDir + path.sep)) { res.writeHead(403); res.end(); return; }
    const body = await readFile(resolved);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(req.method === 'HEAD' ? undefined : body);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing fixture address');
  const origin = `http://127.0.0.1:${address.port}`;
  const require = createRequire(path.join(root, 'scripts/storefront-v2-verification-benchmark.ts'));
  const { runGeneralInvestigation } = require(modulePath);
  if (typeof runGeneralInvestigation !== 'function') throw new Error('Inspector must export runGeneralInvestigation(options)');
  const records: unknown[] = [];
  const rawFiles: { taskId: string; path: string; sha256: string }[] = [];
  try {
    for (const task of tasks) {
      const startedAt = new Date().toISOString();
      let result: GeneralInvestigation | null = null;
      let error: string | null = null;
      try {
        result = await runGeneralInvestigation({ target: {
          id: task.storeId, name: task.storeId, origin, startUrl: origin + task.startPath,
          allowedPathPrefixes: [`/storefront-lab/${task.storeId}/`], kind: 'controlled_test',
          approval: { id: 'independent-synthetic-verification', expiresAt: '2099-01-01T00:00:00.000Z' }, robotsPolicy: 'allowed'
        }, mode: 'directed', objectiveText: task.objective, viewport: task.viewport, approach: 'deterministic', budget, internalEvidence: [] });
      } catch (e) { error = e instanceof Error ? `${e.name}: ${e.message}` : String(e); }
      const record = { taskId: task.id, label, startedAt, finishedAt: new Date().toISOString(), result, error };
      const rawPath = `${task.id}.raw.json`;
      await save(path.join(runDir, rawPath), record);
      const digest = sha(await readFile(path.join(runDir, rawPath)));
      rawFiles.push({ taskId: task.id, path: rawPath, sha256: digest });
      records.push(record);
      process.stdout.write(`${label} ${task.id}: raw saved (${records.length}/${tasks.length})\n`);
    }
    await save(path.join(runDir, 'raw-results.json'), records);
    await save(path.join(runDir, 'requests.json'), requests);
    await save(path.join(runDir, 'raw-freeze.json'), { label, modulePath, moduleSha256, freezeSha256, origin, budget, rawFiles, aggregateSha256: sha(await readFile(path.join(runDir, 'raw-results.json'))), requestsSha256: sha(await readFile(path.join(runDir, 'requests.json'))), completedAt: new Date().toISOString(), expectedAnswersParsed: false });
    process.stdout.write(`RAW FROZEN ${label}; aggregate SHA256 ${sha(await readFile(path.join(runDir, 'raw-results.json')))}\n`);
  } finally { await new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve())); }
} else {
  const rawFreeze = await json(path.join(runDir, 'raw-freeze.json'));
  if (rawFreeze.freezeSha256 !== freezeSha256) throw new Error('Input freeze mismatch');
  for (const file of rawFreeze.rawFiles) if (sha(await readFile(path.join(runDir, file.path))) !== file.sha256) throw new Error(`Raw changed: ${file.path}`);
  if (sha(await readFile(path.join(runDir, 'raw-results.json'))) !== rawFreeze.aggregateSha256) throw new Error('Raw aggregate changed');
  if (sha(await readFile(path.join(runDir, 'requests.json'))) !== rawFreeze.requestsSha256) throw new Error('Requests changed');
  // Only now, after raw results and their hash have been verified, parse oracle files.
  const expected = await json(path.join(inputDir, 'expectations.json'));
  const facts = await json(path.join(inputDir, 'source-facts.json'));
  const tasks = await json(path.join(inputDir, 'tasks.json'));
  const records = await json(path.join(runDir, 'raw-results.json'));
  const items: any[] = [];
  const reviewDimensions: Record<string, string[]> = { task: ['constraintCoverage','outcomeCorrect','identityCorrect','answerComplete'], objective_check: ['statusSound','reasonSound','applicabilitySound','bindingSound'], candidate_check: ['statusSound','reasonSound','applicabilitySound','bindingSound'], candidate_binding: ['productIdentityCorrect','variantIdentityCorrect','qualificationSound','evidenceBindingSound'], finding: ['observationSound','applicabilitySound','claimsSound'], conclusion: ['claimsSound','identitySound','uncertaintySound'] };
  const add = (id: string, type: string, taskId: string, payload: any) => items.push({ id, type, taskId, payload });
  for (const record of records) {
    const t = record.taskId;
    const r = record.result;
    add(`${t}:task`, 'task', t, { input: tasks.find((x: any) => x.id === t), expected: expected.tasks.find((x: any) => x.taskId === t), error: record.error, status: r?.status, outcome: r?.evaluation?.outcome, requirements: r?.objective?.requirements, scope: r?.scope });
    if (!r) continue;
    for (const [i, check] of (r.evaluation?.checks || []).entries()) add(`${t}:objective:${i}`, 'objective_check', t, { check, requirement: r.objective.requirements.find((x: any) => x.id === check.requirementId), evidence: (check.evidenceIds || []).map((id: string) => r.knowledge.evidence.find((x: any) => x.id === id)) });
    for (const [i, candidate] of (r.evaluation?.candidates || []).entries()) {
      add(`${t}:candidate:${i}`, 'candidate_binding', t, { candidate, product: r.knowledge.products.find((x: any) => x.id === candidate.productId), relevantEvidence: r.knowledge.evidence.filter((x: any) => x.productId === candidate.productId || x.variantId === candidate.variantId) });
      for (const [j, check] of (candidate.checks || []).entries()) add(`${t}:candidate:${i}:check:${j}`, 'candidate_check', t, { productId: candidate.productId, variantId: candidate.variantId, check, requirement: r.objective.requirements.find((x: any) => x.id === check.requirementId), evidence: (check.evidenceIds || []).map((id: string) => r.knowledge.evidence.find((x: any) => x.id === id)) });
    }
    for (const [i, finding] of (r.findings || []).entries()) add(`${t}:finding:${i}`, 'finding', t, { finding, evidence: (finding.evidenceIds || []).map((id: string) => r.knowledge.evidence.find((x: any) => x.id === id)) });
    add(`${t}:conclusion`, 'conclusion', t, { evaluation: r.evaluation, remainingUncertainty: r.remainingUncertainty, evidence: (r.evaluation.evidenceIds || []).map((id: string) => r.knowledge.evidence.find((x: any) => x.id === id)) });
  }
  const worksheet = { label, rawSha256: rawFreeze.aggregateSha256, oracleFacts: facts, items };
  if (phase === 'audit') {
    await save(path.join(runDir, 'audit-worksheet.json'), worksheet);
    await save(path.join(runDir, 'review-template.json'), { reviewer: 'independent holdout author; source-only semantic review', rawSha256: rawFreeze.aggregateSha256, reviews: items.map(({ id, type }) => ({ id, sound: null, reason: '', ...Object.fromEntries((reviewDimensions[type] || []).map(key => [key, null])) })) });
    process.stdout.write(`Audit worksheet created for ${items.length} items. Review every item, then --phase score.\n`);
  } else {
    const reviewPath = arg('--reviews');
    if (!reviewPath || !path.isAbsolute(reviewPath)) throw new Error('score requires absolute --reviews path');
    const review = await json(reviewPath);
    if (review.rawSha256 !== rawFreeze.aggregateSha256) throw new Error('Review/raw hash mismatch');
    const reviewed = new Map<string, any>();
    for (const entry of review.reviews) { if (reviewed.has(entry.id)) throw new Error(`Duplicate review ${entry.id}`); reviewed.set(entry.id, entry); }
    if (reviewed.size !== items.length) throw new Error('Missing or extra review entries');
    for (const item of items) {
      const entry = reviewed.get(item.id);
      if (!entry || typeof entry.sound !== 'boolean' || typeof entry.reason !== 'string' || !entry.reason.trim()) throw new Error(`Unreviewed item: ${item.id}`);
      for (const key of reviewDimensions[item.type] || []) if (typeof entry[key] !== 'boolean') throw new Error(`Unreviewed semantic dimension ${item.id}/${key}`);
      if (item.type !== 'task' && entry.sound !== (reviewDimensions[item.type] || []).every(key => entry[key])) throw new Error(`Inconsistent conjunctive soundness ${item.id}`);
    }
    const metric = (subset: any[]) => { const sound = subset.filter(i => reviewed.get(i.id).sound).length; return { sound, total: subset.length, rate: subset.length ? sound / subset.length : null, emptyDenominator: subset.length ? undefined : 'NA' }; };
    const statusNames = ['satisfied','failed','unknown','conflict','unsupported','not_applicable'];
    const checks = items.filter(x => ['objective_check','candidate_check'].includes(x.type));
    const checkDimensions = Object.fromEntries(['statusSound','reasonSound','applicabilitySound','bindingSound'].map(key => [key, { sound: checks.filter(x => reviewed.get(x.id)[key]).length, total: checks.length, rate: checks.length ? checks.filter(x => reviewed.get(x.id)[key]).length / checks.length : null }]));
    const byStatus = Object.fromEntries(statusNames.map(status => [status, metric(checks.filter(x => x.payload.check.status === status))]));
    const byCheckType = Object.fromEntries(['objective_check','candidate_check'].map(type => [type, { overall: metric(items.filter(x => x.type === type)), byStatus: Object.fromEntries(statusNames.map(status => [status, metric(items.filter(x => x.type === type && x.payload.check.status === status))])) }]));
    const taskRows = tasks.map((task: any) => {
      const item = items.find(x => x.id === `${task.id}:task`); const entry = reviewed.get(item.id);
      const all = items.filter(x => x.taskId === task.id);
      const sound = all.every(x => reviewed.get(x.id).sound);
      return { taskId: task.id, scenario: expected.tasks.find((x: any) => x.taskId === task.id).scenario, pass: sound && entry.constraintCoverage && entry.outcomeCorrect && entry.identityCorrect && entry.answerComplete, sound, constraintCoverage: entry.constraintCoverage, outcomeCorrect: entry.outcomeCorrect, identityCorrect: entry.identityCorrect, answerComplete: entry.answerComplete, outcome: item.payload.outcome || null, status: item.payload.status || null, error: item.payload.error, reason: entry.reason };
    });
    const ratio = (n: number, d: number) => ({ passed: n, total: d, rate: d ? n / d : null });
    const scenarioNames = [...new Set(taskRows.map((x: any) => x.scenario))];
    const findingCategories = ['missing_product_information','difficult_discovery','poor_search','filtering_limitation','unclear_variant_selection','availability_inconsistency','price_inconsistency','unavailable_discovery','missing_alternatives','conflicting_information','campaign_mismatch','mobile_interaction','unclear_purchasing_conditions','broken_navigation'];
    const summary = { schemaVersion: 1, label, createdAt: new Date().toISOString(), reviewer: review.reviewer, freezeSha256, rawSha256: rawFreeze.aggregateSha256, moduleSha256: rawFreeze.moduleSha256, budget,
      primaryTaskPass: ratio(taskRows.filter((x: any) => x.pass).length, taskRows.length), taskDimensions: Object.fromEntries(['constraintCoverage','outcomeCorrect','identityCorrect','answerComplete'].map(k => [k, ratio(taskRows.filter((x: any) => x[k]).length, taskRows.length)])),
      byScenario: Object.fromEntries(scenarioNames.map(scenario => { const rows = taskRows.filter((x: any) => x.scenario === scenario); return [scenario, ratio(rows.filter((x: any) => x.pass).length, rows.length)]; })),
      checkSoundness: { overall: metric(checks), byStatus, byCheckType, bySemanticDimension: checkDimensions }, candidateBindingSoundness: metric(items.filter(x => x.type === 'candidate_binding')),
      findingSoundness: { overall: metric(items.filter(x => x.type === 'finding')), byCategory: Object.fromEntries(findingCategories.map(category => [category, metric(items.filter(x => x.type === 'finding' && x.payload.finding.category === category))])) }, conclusionSoundness: metric(items.filter(x => x.type === 'conclusion')),
      reviewedItems: metric(items), rawExecutionErrors: records.filter((x: any) => x.error).length, budgetExhaustions: records.filter((x: any) => x.result?.status === 'budget_exhausted').length,
      modelCalls: records.reduce((sum: number, x: any) => sum + (x.result?.usage?.model?.modelCalls || 0),0), syntheticReplayCalls: records.reduce((sum: number, x: any) => sum + (x.result?.usage?.model?.replayCalls || 0),0),
      releaseCriterionMet: taskRows.every((x: any) => x.pass), taskRows, unsoundItems: items.filter(x => !reviewed.get(x.id).sound).map(x => ({id:x.id,type:x.type,taskId:x.taskId,reason:reviewed.get(x.id).reason})),
      limitations: ['Independent synthetic browser display only; no real merchant inventory authority or conversion impact.','No deployment approval; PR stays draft, unmerged and undeployed.','Comparison only against matched baseline in this holdout; no earlier-study pooling.'] };
    await save(path.join(runDir, 'semantic-audit.json'), { ...review, reviewFileSha256: sha(await readFile(reviewPath)), source: 'Independent semantic audit after raw freeze' });
    await save(path.join(runDir, 'summary.json'), summary);
    process.stdout.write(JSON.stringify({ label, primaryTaskPass: summary.primaryTaskPass, checkSoundness: summary.checkSoundness.overall, findings: summary.findingSoundness.overall, conclusions: summary.conclusionSoundness, releaseCriterionMet: summary.releaseCriterionMet }, null, 2) + '\n');
  }
}

}
main().catch(error => { process.stderr.write(String(error?.stack || error) + '\n'); process.exitCode = 1; });

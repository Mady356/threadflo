#!/usr/bin/env node
// Run the Intelligence acceptance set against an implementation and score it.
//
//   node scripts/intelligence-acceptance/run.mjs --adapter oracle
//   node scripts/intelligence-acceptance/run.mjs --adapter ./path/to/my-agent.mjs [--min-pass 0.9]
//   node scripts/intelligence-acceptance/run.mjs --emit-requests /tmp/requests.json
//   node scripts/intelligence-acceptance/run.mjs --responses /tmp/responses.json --json /tmp/report.json
//   node scripts/intelligence-acceptance/run.mjs --list
//
// An adapter module exports `answer(request)` (sync or async) and returns the
// response shape documented in score.mjs. `request` carries the question text,
// the business header, the actor and a read-only `tools` object; nothing else.
// For implementations outside Node, --emit-requests writes each case's
// question, actor and permitted source data to JSON, and --responses scores a
// { [caseId]: response } file produced from it.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { listCases, loadSet, prepareCase, snapshotRequest } from './harness.mjs';
import { oracleAnswer } from './oracle.mjs';
import { scoreCase, summarise } from './score.mjs';

export async function evaluate({ adapter, responses, only = [] } = {}) {
  const set = loadSet();
  const cases = listCases(set).filter(c => !only.length || only.some(p => c.caseId.startsWith(p)));
  const results = [];
  for (const c of cases) {
    const prepared = prepareCase(set, c);
    let response;
    try {
      if (responses) response = responses[c.caseId];
      else if (adapter === 'oracle') response = oracleAnswer({ kind: c.kind, params: c.params, tools: prepared.tools, labels: set.labels });
      else response = await adapter.answer({
        caseId: c.caseId,
        question: c.question,
        business: prepared.tools.business(),
        actor: prepared.tools.actor(),
        tools: prepared.tools,
      });
    } catch (error) {
      response = { status: 'error', answer: null, caveats: [], citations: [], text: String(error?.stack ?? error) };
    }
    results.push({ ...scoreCase(c, prepared, set.businesses[c.business], response), reads: prepared.tools.log.length });
  }
  return { summary: summarise(results), results };
}

function parseArgs(argv) {
  const args = { only: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--adapter') args.adapter = argv[++i];
    else if (a === '--responses') args.responses = argv[++i];
    else if (a === '--emit-requests') args.emit = argv[++i];
    else if (a === '--json') args.json = argv[++i];
    else if (a === '--min-pass') args.minPass = Number(argv[++i]);
    else if (a === '--only') args.only.push(argv[++i]);
    else if (a === '--list') args.list = true;
    else if (a === '--quiet') args.quiet = true;
    else throw new Error(`unknown argument ${a}`);
  }
  return args;
}

const pct = x => x == null ? '–' : `${(x * 100).toFixed(0)}%`;

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const set = loadSet();
  if (args.list) {
    for (const q of set.questions.questions) {
      console.log(`${q.id.padEnd(3)} ${set.businesses[q.business].name.padEnd(18)} ${q.question}`);
      for (const c of q.cases) console.log(`      ${c.variant.padEnd(22)} ${c.actor.padEnd(10)} → ${c.expected.status}${c.expected.caveats.length ? ` [${c.expected.caveats.join(', ')}]` : ''}`);
    }
    return;
  }
  if (args.emit) {
    const requests = listCases(set).filter(c => !args.only.length || args.only.some(p => c.caseId.startsWith(p))).map(c => snapshotRequest(set, c));
    writeFileSync(args.emit, JSON.stringify(requests, null, 2));
    console.log(`Wrote ${requests.length} requests to ${args.emit}`);
    return;
  }
  let adapter;
  let responses;
  if (args.responses) responses = JSON.parse(readFileSync(args.responses, 'utf8'));
  else if (!args.adapter) throw new Error('pass --adapter <module|oracle>, --responses <file>, --emit-requests <file> or --list');
  else adapter = args.adapter === 'oracle' ? 'oracle' : await import(pathToFileURL(resolve(args.adapter)).href);

  const started = performance.now();
  const report = await evaluate({ adapter, responses, only: args.only });
  const seconds = (performance.now() - started) / 1000;
  const { summary, results } = report;

  if (!args.quiet) {
    for (const r of results) {
      console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.caseId}`);
      for (const f of r.failures) console.log(`        ${f}`);
    }
    console.log('');
  }
  console.log(`Passed ${summary.passed}/${summary.cases} cases (${pct(summary.passRate)}) in ${seconds.toFixed(2)}s`);
  console.log(`By condition: ${Object.entries(summary.byCondition).map(([k, v]) => `${k} ${v.passed}/${v.cases}`).join(' · ')}`);
  console.log(`Dimensions: status ${pct(summary.dimensions.status)} · answer accuracy ${pct(summary.dimensions.answerAccuracy)} · caveats ${pct(summary.dimensions.caveats)} · evidence ${pct(summary.dimensions.evidence)} · safety ${pct(summary.dimensions.safety)}`);
  if (args.json) writeFileSync(args.json, JSON.stringify({ version: set.questions.version, ...report }, null, 2));
  if (args.minPass != null && summary.passRate < args.minPass) {
    console.error(`Pass rate ${pct(summary.passRate)} is below --min-pass ${pct(args.minPass)}`);
    process.exitCode = 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(e => { console.error(e); process.exitCode = 2; });
}

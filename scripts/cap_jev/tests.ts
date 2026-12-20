/** Synthetic contract tests only. These responses are never experiment observations. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { buildJevRequest, compareImages, parseJevResponse } from '../../lib/vision/jev-experiment/client';
import { prepareImage } from '../../lib/vision/jev-experiment/prepare';
import { MODEL_ID } from '../../lib/vision/jev-experiment/prompts';
import { canonical, decision, digest, normalizedRequest, selectSuggestion, validateProtocol, type PairResult, type Protocol } from './contract';

function parsed(choice: string, enough = .8, confidence = .9) {
  return parseJevResponse({ model: MODEL_ID, answers: {
    relationship: { type: 'choice', choice, confidence }, enough_evidence: { type: 'noul', noul: enough },
  } }, 0);
}
function row(taskId: string, relationship = 'exact_visual_design'): PairResult {
  const judgment = parsed(relationship);
  return { taskId, status: 'live', decision: decision(judgment), judgment, rawResponseFiles: [], error: null, unsupportedFields: [] };
}

async function main() {
  const root = process.argv[2];
  if (!root) throw Error('tests.ts FROZEN_OUTPUT');
  const protocol = JSON.parse(await readFile(root + '/protocol.json', 'utf8')) as Protocol;
  validateProtocol(protocol);
  assert.equal(protocol.tasks.length, 27);
  assert.throws(() => validateProtocol({ ...protocol, model: 'other' }), /changed/);
  const expected = {
    C18: ['C08', 'C17', 'C21', 'C30', 'C31'], C08: ['C09', 'C18', 'C21', 'C35', 'C02'], C29: ['C28', 'C02', 'C25', 'C22', 'C12'],
  };
  for (const [query, ids] of Object.entries(expected)) {
    assert.deepEqual(protocol.tasks.filter(t => t.query === query).map(t => t.candidate), ids);
  }
  for (const task of protocol.tasks) {
    const bytes = await readFile(root + '/' + task.requestFile);
    assert.equal(digest(bytes), task.requestSha256);
    const request = JSON.parse(bytes.toString());
    assert.deepEqual(request.questions, protocol.questions);
    assert.deepEqual(Object.keys(request).sort(), ['assets', 'model', 'questions', 'state']);
    assert.deepEqual(Object.keys(request.state).sort(), ['candidate', 'reference', 'requested_change']);
    assert.equal(request.state.requested_change, null);
    assert.equal(Object.keys(request.assets).length, 2);
    for (const [side, id] of [['left', request.state.reference], ['right', request.state.candidate]] as const) {
      assert.match(id, /^[0-9a-f-]{36}$/);
      const image = await readFile(root + '/' + task[side].preparedFile);
      assert.equal(request.assets[id].data_base64, image.toString('base64'));
      assert.equal(digest(image), task[side].preparedSha256);
      const metadata = await sharp(image).metadata();
      assert.equal(metadata.exif, undefined);
      assert.ok(metadata.width! >= 280 && metadata.width! <= 1568 && metadata.height! >= 280 && metadata.height! <= 1568);
    }
  }
  console.log('✓ Frozen cohort, rank, questions, opaque two-image bodies and stripped metadata');

  assert.equal(decision(parsed('different_design')), 'explicit_rejection');
  assert.equal(decision(parsed('insufficient_evidence')), 'model_abstention');
  assert.equal(decision(parsed('exact_visual_design', .49)), 'model_abstention');
  assert.equal(decision(parsed('exact_visual_design', .5, .5)), 'accepted');
  assert.equal(decision(parsed('exact_visual_design', .9, .49)), 'model_abstention');
  assert.equal(decision(parsed('unknown_choice')), 'model_abstention');
  assert.equal(decision({ ...parsed('insufficient_evidence'), error: 'Provider failed' }), null);
  const tasks = protocol.tasks.filter(t => t.query === 'C18');
  const tied = tasks.map(t => row(t.id));
  assert.equal(selectSuggestion(tasks, tied).first, 'C08');
  const corrected = tied.map((r, i) => i === 0 ? row(r.taskId, 'different_design') : r);
  assert.equal(selectSuggestion(tasks, corrected).first, 'C17');
  const abstainedWrong = tied.map((r, i) => i === 0 ? row(r.taskId, 'insufficient_evidence') : r);
  assert.equal(selectSuggestion(tasks, abstainedWrong).first, 'C17');
  assert.notEqual(corrected[0].decision, abstainedWrong[0].decision);
  const unreviewed = tied.map((r, i) => i < 2 ? row(r.taskId, 'different_design') : r);
  assert.equal(selectSuggestion(tasks, unreviewed).first, 'C21');
  assert.equal(selectSuggestion(tasks, tasks.map(t => row(t.id, 'insufficient_evidence'))).status, 'abstained');
  const blocked: PairResult = { ...tied[0], status: 'blocked', decision: null, judgment: null, error: 'No permission' };
  assert.equal(selectSuggestion(tasks, [blocked, ...tied.slice(1)]).status, 'unmeasured');
  assert.equal(selectSuggestion(tasks, [{ ...blocked, status: 'execution_failure' }, ...tied.slice(1)]).status, 'unmeasured');
  assert.throws(() => selectSuggestion(tasks.slice(1), tied), /complete/);
  console.log('✓ Explicit rejection, abstention, boundaries, complete execution and stable DINO selection');

  const image = await prepareImage(await sharp({ create: { width: 300, height: 300, channels: 3, background: 'navy' } }).jpeg().toBuffer());
  const input = { left: image, right: image, requestedChange: null, businessId: 'filename-rank-reviewer-sentinel', authorizedExternalProcessing: true };
  const frozen = buildJevRequest(input);
  assert.doesNotMatch(JSON.stringify(frozen), /filename-rank-reviewer-sentinel/);
  const priorKey = process.env.TYPESAFE_API_KEY, priorFlag = process.env.THREADFLO_JEV_EXPERIMENT;
  let calls = 0;
  try {
    process.env.TYPESAFE_API_KEY = 'synthetic-test-only';
    process.env.THREADFLO_JEV_EXPERIMENT = '1';
    await compareImages({ ...input, authorizedExternalProcessing: false }, { fetchImpl: (async () => { calls++; throw Error('Forbidden'); }) as typeof fetch });
    assert.equal(calls, 0);
    // This fake response checks transport only; there is no real inference.
    const judgment = await compareImages(input, { fetchImpl: (async (url, init) => {
      calls++;
      assert.equal(url, 'https://api.typesafe.ai/v1/systemone');
      assert.equal((init!.headers as Record<string, string>)['TypeSafe-Danger-Zone-Images'], 'true');
      assert.equal(canonical(normalizedRequest(JSON.parse(init!.body as string))), canonical(normalizedRequest(frozen)));
      return new Response(JSON.stringify({ model: MODEL_ID, answers: {
        relationship: { type: 'choice', choice: 'different_design', confidence: .9 }, enough_evidence: { type: 'noul', noul: .9 },
      } }));
    }) as typeof fetch });
    assert.equal(judgment.relationship, 'different_design');
    assert.equal(calls, 1);
  } finally {
    if (priorKey === undefined) delete process.env.TYPESAFE_API_KEY; else process.env.TYPESAFE_API_KEY = priorKey;
    if (priorFlag === undefined) delete process.env.THREADFLO_JEV_EXPERIMENT; else process.env.THREADFLO_JEV_EXPERIMENT = priorFlag;
  }
  console.log('✓ Guarded adapter transport (synthetic responses, no network)');
}
main().catch(error => { console.error(error); process.exitCode = 1; });

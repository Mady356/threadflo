import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { compareImages } from '../../lib/vision/jev-experiment/client';
import { canonical, decision, digest, normalizedRequest, selectSuggestion, validateProtocol, type PairResult, type Protocol } from './contract';
import { runJevModel } from './jevmodel';

async function main() {
  const output = process.argv[2];
  if (!output) throw Error('run.ts FROZEN_OUTPUT [--execute --authorize-external-public-images]');
  const protocol = JSON.parse(await readFile(path.join(output, 'protocol.json'), 'utf8')) as Protocol;
  validateProtocol(protocol);
  // Reuse only the exact adapter and parser frozen before any judgment.
  for (const [file, hash] of Object.entries(protocol.adapterFiles)) {
    if (digest(await readFile(path.join('lib/vision/jev-experiment', file))) !== hash) throw Error('Frozen adapter changed');
  }
  const providerIndex = process.argv.indexOf('--provider');
  if (providerIndex >= 0) {
    if (process.argv[providerIndex + 1] !== 'jevmodel') throw Error('Unknown provider; no fallback is allowed.');
    await runJevModel(output, protocol);
    return;
  }
  const execute = process.argv.includes('--execute');
  const authorized = process.argv.includes('--authorize-external-public-images');
  const blockers = [
    ...(!execute ? ['Live execution was not requested.'] : []),
    ...(!authorized ? ['No explicit external-image processing authorization supplied.'] : []),
    ...(process.env.THREADFLO_JEV_EXPERIMENT !== '1' ? ['THREADFLO_JEV_EXPERIMENT is not enabled.'] : []),
    ...(!process.env.TYPESAFE_API_KEY ? ['TYPESAFE_API_KEY is not configured.'] : []),
  ];
  const phase = blockers.length ? 'offline' : 'live';
  const runIndex = process.argv.indexOf('--run-name');
  const runName = runIndex < 0 ? phase : process.argv[runIndex + 1];
  if (!runName || !/^[a-zA-Z0-9_-]+$/.test(runName)) throw Error('Invalid run name');
  const directory = path.join(output, runName);
  await mkdir(directory, { recursive: true });
  const existing = await readdir(directory);
  if (existing.length) throw Error('Run output already exists. Preserve it and choose a new run directory.');
  const results: PairResult[] = [];
  let spentUsd = 0, calls = 0;
  for (const task of protocol.tasks) {
    const requestBytes = await readFile(path.join(output, task.requestFile));
    if (digest(requestBytes) !== task.requestSha256) throw Error('Frozen request changed');
    const frozenRequest = JSON.parse(requestBytes.toString());
    const left = await readFile(path.join(output, task.left.preparedFile));
    const right = await readFile(path.join(output, task.right.preparedFile));
    if (digest(left) !== task.left.preparedSha256 || digest(right) !== task.right.preparedSha256) throw Error('Prepared image changed');
    const result: PairResult = { taskId: task.id, status: 'blocked', decision: null, judgment: null,
      rawResponseFiles: [], error: blockers.join(' '), unsupportedFields: ['same_decoration_visible_in_both_photos'] };
    if (!blockers.length) {
      try {
        const judgment = await compareImages({
          left: { bytes: left, format: 'jpg' }, right: { bytes: right, format: 'jpg' },
          requestedChange: null, businessId: 'public-cap-development', authorizedExternalProcessing: true,
        }, {
          maxUsd: protocol.rule.maxUsd, spentUsd, timeoutMs: protocol.rule.timeoutMs,
          fetchImpl: (async (url, init) => {
            if (url !== 'https://api.typesafe.ai/v1/systemone') throw Error('Unapproved endpoint');
            const body = JSON.parse(init!.body as string);
            if (canonical(normalizedRequest(body)) !== canonical(normalizedRequest(frozenRequest))) throw Error('Frozen request semantics changed');
            const attempt = result.rawResponseFiles.length + 1;
            await writeFile(path.join(directory, task.id + '-request-' + attempt + '.json'), JSON.stringify(body), { flag: 'wx' });
            calls++;
            const response = await fetch(url, init);
            const raw = await response.clone().text();
            const file = runName + '/' + task.id + '-response-' + attempt + '.json';
            await writeFile(path.join(output, file), JSON.stringify({
              status: response.status, contentType: response.headers.get('content-type'), body: raw,
            }, null, 2), { flag: 'wx' });
            result.rawResponseFiles.push(file);
            return response;
          }) as typeof fetch,
        });
        spentUsd += judgment.costUsd;
        result.judgment = judgment;
        result.status = judgment.error || judgment.modelReported !== protocol.model ? 'execution_failure' : 'live';
        result.error = judgment.error ?? (judgment.modelReported !== protocol.model ? 'Provider model version mismatch or missing.' : null);
        result.decision = result.status === 'live' ? decision(judgment) : null;
      } catch (error) {
        result.status = 'execution_failure';
        result.error = error instanceof Error ? error.message : 'execution_failed';
      }
    }
    results.push(result);
    await writeFile(path.join(directory, 'results.json'), JSON.stringify({
      protocol: protocol.hash, externalCalls: calls, estimatedCostUsd: spentUsd, results,
    }, null, 2));
    console.log(task.id, result.status, result.decision ?? '');
  }
  const policyResults = ['C18', 'C08', 'C29'].map(query => ({
    query, ...selectSuggestion(protocol.tasks.filter(task => task.group === 'retrieval' && task.query === query), results),
  }));
  await writeFile(path.join(directory, 'suggestions.json'), JSON.stringify(policyResults, null, 2), { flag: 'wx' });
  await writeFile(path.join(directory, 'run.json'), JSON.stringify({
    protocol: protocol.hash, phase, tasks: results.length, externalCalls: calls, estimatedCostUsd: spentUsd,
    blockers, completedAt: new Date().toISOString(),
  }, null, 2), { flag: 'wx' });
}
main().catch(error => { console.error(error); process.exitCode = 1; });

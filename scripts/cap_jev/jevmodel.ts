/** JevModel transport only: the original frozen body and parser remain unchanged. */
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { parseJevResponse } from '../../lib/vision/jev-experiment/client';
import { canonical, decision, digest, selectSuggestion, type PairResult, type Protocol } from './contract';

export const JEVMODEL_ENDPOINT = 'https://jevmodel.org/v1/systemone';
export const FREE_ALLOWANCE_MAX = 100_000;
type FreeAccess = { provider: 'jevmodel.org'; availableFreeTokens: number; freeImageAccessVerified: true;
  outOfPocketLimitUsd: 0; evidence: string; verifiedAt: string };
type Transport = { status: number; contentType: string | null; remaining: number | null; body: string; elapsedMs: number };
const BATCH_PROPOSAL_SHA = 'b0674d514c280f23c0df7cd7b6ae35288847b01ae9b3c7ef025f4033c58296a5';

export function failureReason(raw: { status: number; body: string }) {
  let type: string | undefined;
  try { type = JSON.parse(raw.body).error?.type; } catch { /* Keep non-JSON errors in the raw record. */ }
  return raw.status === 402 && type === 'payment_required'
    ? 'JevModel requires paid Jev 1.14 image/Box access for this account despite the advertised free offer. The $0 limit prevents continuation.'
    : raw.status === 402 ? 'Provider rejected request for insufficient free balance.'
    : 'Provider execution failed; inspect raw response before any further transmission.';
}

export function validateQuestionBatches(original: Buffer, parts: Buffer[]) {
  const full = JSON.parse(original.toString()), merged: Record<string, unknown> = {};
  if (parts.length !== 2) throw Error('Expected approved 8+3 transport grouping.');
  for (const [index, bytes] of parts.entries()) {
    const part = JSON.parse(bytes.toString());
    if (Object.keys(part.questions).length !== (index ? 3 : 8) ||
        canonical({ ...part, questions: {} }) !== canonical({ ...full, questions: {} })) throw Error('Batch image, state, model or grouping changed.');
    for (const [id, question] of Object.entries(part.questions)) {
      if (id in merged) throw Error('Duplicate frozen question.');
      merged[id] = question;
    }
  }
  const first = JSON.parse(parts[0].toString());
  if (!first.questions.relationship || !first.questions.enough_evidence || canonical(merged) !== canonical(full.questions)) throw Error('Frozen questions or decision/evidence grouping changed.');
}

export function validateFreeAccess(access: FreeAccess) {
  if (access.provider !== 'jevmodel.org' || access.freeImageAccessVerified !== true || access.outOfPocketLimitUsd !== 0 ||
      !Number.isSafeInteger(access.availableFreeTokens) || access.availableFreeTokens <= 0 || access.availableFreeTokens > FREE_ALLOWANCE_MAX ||
      !access.evidence || !Number.isFinite(Date.parse(access.verifiedAt))) throw Error('Verified free-only balance is required before images are sent.');
}

export function validateFrozenBody(bytes: Buffer, hash: string, protocol: Protocol, leftHash: string, rightHash: string) {
  if (digest(bytes) !== hash) throw Error('Frozen request bytes changed.');
  const body = JSON.parse(bytes.toString());
  if (body.model !== protocol.model || canonical(body.questions) !== canonical(protocol.questions) ||
      canonical(Object.keys(body).sort()) !== canonical(['assets', 'model', 'questions', 'state']) ||
      canonical(Object.keys(body.state).sort()) !== canonical(['candidate', 'reference', 'requested_change']) ||
      body.state.requested_change !== null || Object.keys(body.assets).length !== 2) throw Error('Frozen blinded request contract changed.');
  for (const [id, expected] of [[body.state.reference, leftHash], [body.state.candidate, rightHash]]) {
    if (!/^[0-9a-f-]{36}$/.test(id) || body.assets[id]?.type !== 'image' ||
        digest(Buffer.from(body.assets[id].data_base64, 'base64')) !== expected) throw Error('Both frozen images must be present and unchanged.');
  }
  return { images: 2, questions: Object.keys(body.questions).length, body };
}

export async function sendFrozenRequest(bytes: Buffer, key: string, idempotency: string, timeoutMs: number, fetchImpl: typeof fetch = fetch): Promise<Transport> {
  const started = Date.now();
  const response = await fetchImpl(JEVMODEL_ENDPOINT, { method: 'POST', redirect: 'error',
    headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json', 'idempotency-key': idempotency },
    body: bytes.toString(), signal: AbortSignal.timeout(timeoutMs) });
  const remaining = response.headers.get('x-tokens-remaining');
  return { status: response.status, contentType: response.headers.get('content-type'),
    remaining: remaining !== null && /^\d+$/.test(remaining) ? Number(remaining) : null,
    body: await response.text(), elapsedMs: Date.now() - started };
}

export async function runJevModel(output: string, protocol: Protocol) {
  const arg = (name: string, fallback?: string) => { const i = process.argv.indexOf(name); return i < 0 ? fallback : process.argv[i + 1]; };
  const runName = arg('--run-name', 'jevmodel-free');
  if (!runName || !/^[a-zA-Z0-9_-]+$/.test(runName)) throw Error('Invalid run name.');
  const directory = path.join(output, runName);
  await mkdir(directory, { recursive: true });
  const proposalDirectory = arg('--question-batches');
  let proposal: any = null;
  if (proposalDirectory) {
    if (!process.argv.includes('--authorize-question-batches')) throw Error('Approved grouping authorization flag required.');
    const bytes = await readFile(path.join(proposalDirectory, 'proposal.json'));
    if (digest(bytes) !== BATCH_PROPOSAL_SHA) throw Error('Approved batch proposal changed.');
    proposal = JSON.parse(bytes.toString());
    if (proposal.originalProtocol !== protocol.hash) throw Error('Batch source protocol mismatch.');
  }
  const grouping = proposal ? BATCH_PROPOSAL_SHA : 'original';
  const accessFile = arg('--free-access', path.join(output, 'jevmodel-free-access.json'))!;
  let access: FreeAccess | null = null;
  let key = process.env.JEVMODEL_API_KEY || '';
  const keyFile = arg('--key-file', '/private/tmp/threadflo-jevmodel-access/api-key')!;
  if (!key) {
    try {
      if ((await stat(keyFile)).mode & 0o077) throw Error('Key file must be private (mode 600).');
      key = (await readFile(keyFile, 'utf8')).trim();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  const blockers: string[] = [];
  if (!process.argv.includes('--execute')) blockers.push('Live execution was not enabled.');
  if (!process.argv.includes('--authorize-external-public-images')) blockers.push('Explicit JevModel public-image authorization flag is required.');
  if (!key) blockers.push('JEVMODEL_API_KEY is not configured privately.');
  try { access = JSON.parse(await readFile(accessFile, 'utf8')); validateFreeAccess(access!); }
  catch { blockers.push('Account free balance and free image access have not been verified.'); }

  const stateFile = path.join(directory, 'state.json');
  let state: { protocol: string; provider: string; grouping?: string; results: PairResult[]; calls: number; inputTokens: number; outputTokens: number;
    initialFreeTokens: number; remainingFreeTokens: number; outOfPocketUsd: 0; accounting: unknown[]; stopReason: string | null };
  try {
    state = JSON.parse(await readFile(stateFile, 'utf8'));
    if (state.protocol !== protocol.hash || state.provider !== 'jevmodel.org' || (state.grouping ?? 'original') !== grouping) throw Error('Resume identity mismatch.');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    state = { protocol: protocol.hash, provider: 'jevmodel.org', grouping, results: [], calls: 0, inputTokens: 0, outputTokens: 0,
      initialFreeTokens: access?.availableFreeTokens ?? 0, remainingFreeTokens: access?.availableFreeTokens ?? 0,
      outOfPocketUsd: 0, accounting: [], stopReason: null };
  }
  // Validate every original input before the first transmission. R001 and R002 are already first.
  if (protocol.tasks[0].query !== 'C18' || protocol.tasks[0].candidate !== 'C08' ||
      protocol.tasks[1].query !== 'C18' || protocol.tasks[1].candidate !== 'C17') throw Error('Required first two slots changed.');
  const bodies = new Map<string, Buffer[]>();
  for (const task of protocol.tasks) {
    const bytes = await readFile(path.join(output, task.requestFile));
    validateFrozenBody(bytes, task.requestSha256, protocol, task.left.preparedSha256, task.right.preparedSha256);
    if (proposal) {
      const row = proposal.tasks.find((r: any) => r.taskId === task.id);
      if (row?.originalRequestSha256 !== task.requestSha256) throw Error('Batch source request changed.');
      const parts: Buffer[] = [];
      for (const batch of row.batches) {
        const content = await readFile(path.join(proposalDirectory!, batch.requestFile));
        if (digest(content) !== batch.sha256) throw Error('Approved batch bytes changed.');
        parts.push(content);
      }
      validateQuestionBatches(bytes, parts);
      bodies.set(task.id, parts);
    } else bodies.set(task.id, [bytes]);
  }
  let validationFailures = 0;
  for (const task of protocol.tasks) {
    if (state.results.some(r => r.taskId === task.id)) continue; // Never rebill a completed slot.
    if (blockers.length || state.stopReason) break;
    if (state.remainingFreeTokens <= 0) { state.stopReason = 'Verified free allowance exhausted.'; break; }
    const result: PairResult = { taskId: task.id, status: 'execution_failure', decision: null, judgment: null,
      rawResponseFiles: [], error: null, unsupportedFields: ['same_decoration_visible_in_both_photos'] };
    const combined: any = { model: protocol.model, answers: {}, usage: { input_tokens: 0, output_tokens: 0 } };
    let elapsedMs = 0;
    for (const [partIndex, bytes] of bodies.get(task.id)!.entries()) {
      if (state.stopReason) break;
      const suffix = proposal ? '-b' + (partIndex + 1) : '';
      const rawFile = runName + '/' + task.id + suffix + '-response.json';
      const sentFile = path.join(directory, task.id + suffix + '-sent.json');
      try { await stat(sentFile); throw Error('Unsettled earlier attempt; inspect saved records before retrying.'); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      const idempotency = 'tfcap-' + digest(protocol.hash + ':' + task.id + (proposal ? ':' + digest(bytes) : ''));
      await writeFile(sentFile, JSON.stringify({ endpoint: JEVMODEL_ENDPOINT, idempotencyKey: idempotency,
        requestSha256: digest(bytes), imageCount: 2, imageHashes: [task.left.preparedSha256, task.right.preparedSha256],
        modelRequested: protocol.model, questionCount: Object.keys(JSON.parse(bytes.toString()).questions).length }, null, 2), { flag: 'wx' });
      state.calls++;
      try {
        const raw = await sendFrozenRequest(bytes, key, idempotency, protocol.rule.timeoutMs);
      // Only selected non-secret response headers are retained. Auth headers are never logged.
      await writeFile(path.join(output, rawFile), JSON.stringify(raw, null, 2), { flag: 'wx' });
      result.rawResponseFiles.push(rawFile);
      if (raw.status >= 200 && raw.status < 300) {
        const payload = JSON.parse(raw.body);
        elapsedMs += raw.elapsedMs;
        const usageKnown = Number.isSafeInteger(payload.usage?.input_tokens) && payload.usage.input_tokens >= 0;
        const inputTokens = payload.usage?.input_tokens ?? 0, outputTokens = payload.usage?.output_tokens ?? 0;
        state.inputTokens += inputTokens;
        state.outputTokens += outputTokens;
        const remainingFromUsage = state.remainingFreeTokens - inputTokens;
        state.remainingFreeTokens = Math.min(remainingFromUsage, raw.remaining ?? remainingFromUsage);
        state.accounting.push({ taskId: task.id, batch: partIndex + 1, inputTokens, outputTokens,
          reportedRemaining: raw.remaining, remainingFreeTokens: state.remainingFreeTokens,
          actualOutOfPocketUsd: 0 });
        combined.usage.input_tokens += inputTokens;
        combined.usage.output_tokens += outputTokens;
        Object.assign(combined.answers, payload.answers ?? {});
        if (payload.model !== protocol.model) {
          result.error = 'Returned model does not match frozen jev-1.14.0 pin.';
          state.stopReason = result.error;
        }
        if (!usageKnown || raw.remaining === null) state.stopReason = 'Usage or remaining balance unavailable; no further free-budget calls can be verified.';
        if (state.remainingFreeTokens < 0) state.stopReason = 'Usage exceeded verified free allocation; stop immediately.';
      } else {
        result.error = 'JevModel HTTP ' + raw.status + '; see raw response.';
        if (raw.status === 422) validationFailures++;
        else state.stopReason = failureReason(raw);
      }
    } catch (error) {
      // Do not echo request objects or secrets from exceptions.
      result.error = error instanceof SyntaxError ? 'Provider response is not valid JSON.' : 'Transport failed; usage may be unsettled. Inspect the attempt journal.';
      state.stopReason = 'Execution failed or settlement is unknown; no automatic retry.';
      }
      await writeFile(stateFile, JSON.stringify(state, null, 2));
      if (result.error) break;
    }
    if (!result.error && !state.stopReason) {
      const missing = Object.keys(protocol.questions as object).filter(id => !combined.answers[id]);
      if (missing.length) result.error = 'Provider omitted frozen question fields: ' + missing.join(', ');
      else {
        result.judgment = parseJevResponse(combined, elapsedMs);
        result.judgment.costUsd = 0;
        result.status = 'live';
        result.decision = decision(result.judgment);
      }
    } else if (!result.error) result.error = state.stopReason;
    state.results.push(result);
    if (state.results.length >= 2 && validationFailures) state.stopReason = 'Frozen request validation failed. Preserve all questions; no trimming, splitting or paid fallback.';
    await writeFile(stateFile, JSON.stringify(state, null, 2));
    if (state.results.length === 2) {
      const measured = state.results.filter(r => r.judgment).map(r => r.judgment!.inputTokens);
      const worst = measured.length ? Math.max(...measured) : null;
      await writeFile(path.join(directory, 'first-two-budget.json'), JSON.stringify({
        comparisonSlots: state.results.map(r => r.taskId), observedInputTokens: state.inputTokens,
        remainingFreeTokens: state.remainingFreeTokens, highestObservedTokensPerPair: worst,
        projectedRestAtHighestObservedUsage: worst === null ? null : worst * 25,
        projectedWholeReplayFits: worst === null ? null : worst * 25 <= state.remainingFreeTokens,
        assessment: worst === null ? 'No successful usage observations; feasibility is unknown.' :
          'Estimate only: image sizes differ. Continue within verified free credits; a provider 402 stops the replay.',
        outOfPocketLimitUsd: 0,
      }, null, 2), { flag: 'wx' });
    }
    console.log(task.id, result.status, result.decision ?? '', 'remainingFreeTokens=' + state.remainingFreeTokens);
  }
  const results: PairResult[] = protocol.tasks.map(task => state.results.find(r => r.taskId === task.id) ?? {
    taskId: task.id, status: 'blocked', decision: null, judgment: null, rawResponseFiles: [],
    error: blockers.join(' ') || state.stopReason || 'Not yet executed.', unsupportedFields: ['same_decoration_visible_in_both_photos'],
  });
  await writeFile(path.join(directory, 'results.json'), JSON.stringify({ protocol: protocol.hash, externalCalls: state.calls,
    estimatedCostUsd: 0, actualOutOfPocketUsd: 0, inputTokens: state.inputTokens, outputTokens: state.outputTokens, results }, null, 2));
  await writeFile(path.join(directory, 'suggestions.json'), JSON.stringify(['C18', 'C08', 'C29'].map(query => ({ query,
    ...selectSuggestion(protocol.tasks.filter(t => t.query === query && t.group === 'retrieval'), results) })), null, 2));
  const measuredCount = state.results.filter(r => r.judgment).length;
  const observedPerCall = measuredCount ? state.inputTokens / measuredCount : null;
  await writeFile(path.join(directory, 'run.json'), JSON.stringify({ protocol: protocol.hash, provider: 'jevmodel.org',
    endpoint: JEVMODEL_ENDPOINT, groupingProtocol: grouping, phase: state.results.every(r => r.status === 'live') && state.results.length === 27 ? 'live' : 'partial',
    tasks: 27, completedCalls: state.calls, externalCalls: state.calls, liveJudgments: results.filter(r => r.status === 'live').length,
    inputTokens: state.inputTokens, outputTokens: state.outputTokens, actualOutOfPocketUsd: 0, estimatedCostUsd: 0,
    initialFreeTokens: state.initialFreeTokens, remainingFreeTokens: state.remainingFreeTokens,
    remainingComparisons: results.filter(r => r.status === 'blocked').map(r => r.taskId),
    incompleteComparisons: results.filter(r => r.status !== 'live').map(r => r.taskId),
    projectedRemainingInputTokens: Number.isFinite(observedPerCall) ? observedPerCall! * results.filter(r => r.status === 'blocked').length : null,
    blockers: [...blockers, ...(state.stopReason ? [state.stopReason] : [])], completedAt: new Date().toISOString(),
    noPurchases: true, noRecharge: true, noPaidFallback: true }, null, 2));
}

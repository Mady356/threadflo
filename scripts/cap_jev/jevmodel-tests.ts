/** Transport and accounting fixtures only; no real images or calls leave this process. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { failureReason, validateFreeAccess, validateFrozenBody, validateQuestionBatches, sendFrozenRequest, JEVMODEL_ENDPOINT } from './jevmodel';
import type { Protocol } from './contract';

async function main() {
  const root = process.argv[2];
  if (!root) throw Error('jevmodel-tests.ts FROZEN_OUTPUT');
  const protocol = JSON.parse(await readFile(root + '/protocol.json', 'utf8')) as Protocol;
  const task = protocol.tasks[0], bytes = await readFile(root + '/' + task.requestFile);
  const checked = validateFrozenBody(bytes, task.requestSha256, protocol, task.left.preparedSha256, task.right.preparedSha256);
  assert.equal(checked.images, 2);
  assert.equal(checked.questions, 11); // No silent trimming to the provider's documented eight-question maximum.
  const proposal = JSON.parse(await readFile(root + '/jevmodel-question-batches/proposal.json', 'utf8'));
  for (const item of protocol.tasks) {
    const full = await readFile(root + '/' + item.requestFile);
    const row = proposal.tasks.find((r: any) => r.taskId === item.id);
    const parts: Buffer[] = await Promise.all(row.batches.map((b: any) => readFile(root + '/jevmodel-question-batches/' + b.requestFile)));
    validateQuestionBatches(full, parts);
    assert.throws(() => validateQuestionBatches(full, [parts[0], parts[0]]), /changed|Duplicate/);
  }
  assert.throws(() => validateFrozenBody(Buffer.from('{}'), task.requestSha256, protocol, task.left.preparedSha256, task.right.preparedSha256), /changed/);
  const valid = { provider: 'jevmodel.org' as const, availableFreeTokens: 100000, freeImageAccessVerified: true as const,
    outOfPocketLimitUsd: 0 as const, evidence: 'synthetic verified account fixture', verifiedAt: '2026-12-07T00:00:00Z' };
  validateFreeAccess(valid);
  assert.throws(() => validateFreeAccess({ ...valid, availableFreeTokens: 100001 }), /free-only/);
  assert.throws(() => validateFreeAccess({ ...valid, availableFreeTokens: 0 }), /free-only/);
  let calls = 0;
  const result = await sendFrozenRequest(bytes, 'synthetic-key-only', 'synthetic-idempotency', 1000, (async (url, init) => {
    calls++;
    assert.equal(url, JEVMODEL_ENDPOINT);
    assert.equal(init!.redirect, 'error');
    assert.equal(init!.body, bytes.toString());
    assert.equal((init!.headers as Record<string, string>).authorization, 'Bearer synthetic-key-only');
    assert.equal((init!.headers as Record<string, string>)['idempotency-key'], 'synthetic-idempotency');
    return new Response('{"model":"jev-1.14.0","usage":{"input_tokens":42}}', { headers: { 'x-tokens-remaining': '99958' } });
  }) as typeof fetch);
  assert.equal(calls, 1);
  assert.equal(result.remaining, 99958);
  assert.doesNotMatch(JSON.stringify(result), /synthetic-key-only/);
  const missing = await sendFrozenRequest(bytes, 'synthetic-key-only', 'synthetic', 1000,
    (async () => new Response('rejected', { status: 422 })) as typeof fetch);
  assert.equal(missing.remaining, null);
  assert.equal(missing.status, 422);
  assert.match(failureReason({ status: 402, body: '{"error":{"type":"payment_required"}}' }), /paid Jev 1.14/);
  assert.match(failureReason({ status: 402, body: '{"error":{"type":"insufficient_credits"}}' }), /insufficient free balance/);
  console.log('✓ JevModel free-only preflight, exact eleven-question/two-image payload, endpoint, idempotency and secret exclusion (synthetic transport only)');
}
main().catch(error => { console.error(error); process.exitCode = 1; });

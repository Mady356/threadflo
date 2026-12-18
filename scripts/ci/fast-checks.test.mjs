import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { SUITES, selectSuites } from './fast-checks.mjs';

test('suites absent from a branch are skipped, not failed', () => {
  const plan = selectSuites(SUITES, { scripts: { 'test:inventory': 'x' }, exists: () => false });
  assert.equal(plan.find(s => s.name === 'inventory-integrity').skip, null);
  assert.match(plan.find(s => s.name === 'sales-v2').skip, /npm script test:sales:v2/);
  assert.match(plan.find(s => s.name === 'cash-reconciliation-v2').skip, /cash-reconciliation-v2/);
});

test('a name filter selects only matching suites', () => {
  const plan = selectSuites(SUITES, { scripts: {}, exists: () => true, filters: ['product-stock'] });
  assert.deepEqual(plan.filter(s => !s.skip).map(s => s.name), ['product-stock-forecast', 'product-stock-v2', 'product-stock-v3']);
});

test('no suite needs a database, browser, build or live provider', () => {
  for (const s of SUITES) assert.doesNotMatch(s.cmd.join(' '), /db|browser|playwright|e2e|next build|:live|:api/i, s.name);
});

test('the workflow runs on pull requests into every base branch', () => {
  const yml = readFileSync('.github/workflows/fast-pr-checks.yml', 'utf8');
  const pr = yml.split('pull_request:')[1].split(/\n\S/)[0];
  assert.doesNotMatch(pr, /branches:/);
  assert.match(yml, /fast-checks\.mjs/);
});

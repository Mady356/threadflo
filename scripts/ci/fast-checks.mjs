#!/usr/bin/env node
// Fast, credential-free regression checks for any branch in the release stacks.
//
// Every suite here runs in-process or against in-memory fixtures: no database,
// no browser, no build, no provider keys. A suite is skipped (not failed) when
// the branch does not contain it, so the same file works on main, the merchant
// candidate and the stacked Intelligence branches.
//
//   node scripts/ci/fast-checks.mjs            run everything present
//   node scripts/ci/fast-checks.mjs --list     show what would run on this branch
//   node scripts/ci/fast-checks.mjs inventory  run suites whose name contains "inventory"
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';

const tsx = file => ['node', '--import', 'tsx', file];
const nodeTest = file => ['node', '--import', 'tsx', '--test', file];
const npm = script => ['npm', 'run', '-s', script];

// area: what a failure means for the merchant pilot.
export const SUITES = [
  { name: 'typecheck', area: 'whole app', cmd: ['npx', '--no-install', 'tsc', '--noEmit', '--incremental', 'false'], requires: ['tsconfig.json'] },
  { name: 'inventory-integrity', area: 'stock ownership on transfer, sale, receive, return', cmd: npm('test:inventory'), script: 'test:inventory' },
  { name: 'production-contracts', area: 'production planning and transfers', cmd: npm('test:production:contracts'), script: 'test:production:contracts' },
  { name: 'sales-v2', area: 'Sales cart, finance, fulfilment, returns', cmd: npm('test:sales:v2'), script: 'test:sales:v2' },
  { name: 'sharing-v2', area: 'shared links and permissions', cmd: npm('test:sharing-v2'), script: 'test:sharing-v2' },
  { name: 'pwa-offline-notes', area: 'offline notes stay on the device, scoped to one business, never posted', cmd: tsx('scripts/pwa-offline-notes-tests.ts'), requires: ['scripts/pwa-offline-notes-tests.ts'] },
  { name: 'business-calendar', area: 'transaction dates on the business timezone on any device', cmd: tsx('scripts/business-calendar-device-tests.ts'), requires: ['scripts/business-calendar-device-tests.ts'] },
  { name: 'purchase-item-search', area: 'an item or piece code finds its original invoices, within one store', cmd: tsx('scripts/purchase-item-search-tests.ts'), requires: ['scripts/purchase-item-search-tests.ts'] },
  { name: 'provider-connections', area: 'read-only guards for Shopify and Razorpay sign-in', cmd: tsx('scripts/provider-connection-tests.ts'), requires: ['scripts/provider-connection-tests.ts'] },
  { name: 'delhivery-connection', area: 'one tracking read, token storage rules', cmd: tsx('scripts/delhivery-connection-tests.ts'), requires: ['scripts/delhivery-connection-tests.ts'] },
  { name: 'shiprocket-connection', area: 'password never stored, three requests only', cmd: tsx('scripts/shiprocket-connection-tests.ts'), requires: ['scripts/shiprocket-connection-tests.ts'] },
  { name: 'zoho-write-lock', area: 'Zoho Books stays read-only until unlocked', cmd: tsx('scripts/zoho-write-lock-tests.ts'), requires: ['scripts/zoho-write-lock-tests.ts'] },
  { name: 'merchant-recovery-messages', area: 'staff told whether a transaction happened; conflicts answer at once', cmd: tsx('scripts/merchant-recovery-message-tests.ts'), requires: ['scripts/merchant-recovery-message-tests.ts'] },
  { name: 'auth-onboarding', area: 'sign-in and staff invitations', cmd: tsx('scripts/auth-onboarding-tests.ts'), requires: ['scripts/auth-onboarding-tests.ts'] },
  { name: 'digital-invoice', area: 'PDF invoice output', cmd: tsx('scripts/product-ops/digital-invoice-tests.ts'), requires: ['scripts/product-ops/digital-invoice-tests.ts'] },
  { name: 'atlas', area: 'Living Map hierarchy, design evidence and scoped discussion', cmd: npm('test:atlas'), script: 'test:atlas' },
  { name: 'atlas-audit', area: 'Living Map route and evidence drift', cmd: npm('audit:atlas'), script: 'audit:atlas' },
  { name: 'living-map', area: 'Living Map metrics and access', cmd: npm('test:living-map'), script: 'test:living-map' },
  { name: 'living-map-metric-reads', area: 'Living Map metric reads', cmd: npm('test:living-map-metric-reads'), script: 'test:living-map-metric-reads' },
  { name: 'intelligence-v4', area: 'Intelligence answers (deterministic eval)', cmd: npm('test:intelligence:v4'), script: 'test:intelligence:v4' },
  // Intelligence stack (#85 onward). Skipped on branches that do not have them.
  { name: 'product-stock-forecast', area: 'Product & Stock agent', cmd: tsx('scripts/product-stock-forecast-tests.ts'), requires: ['scripts/product-stock-forecast-tests.ts'] },
  { name: 'product-stock-v2', area: 'Product & Stock agent', cmd: tsx('scripts/product-stock-v2-tests.ts'), requires: ['scripts/product-stock-v2-tests.ts'] },
  { name: 'product-stock-v3', area: 'Product & Stock agent posting safety', cmd: tsx('scripts/product-stock-v3-tests.ts'), requires: ['scripts/product-stock-v3-tests.ts'] },
  { name: 'cash-import-format', area: 'Cash agent courier/bank import', cmd: nodeTest('scripts/cash-import-format.test.mjs'), requires: ['scripts/cash-import-format.test.mjs'] },
  { name: 'cash-reconciliation-v2', area: 'Cash agent settlement matching', cmd: nodeTest('scripts/cash-reconciliation-v2.test.mjs'), requires: ['scripts/cash-reconciliation-v2.test.mjs'] },
  // HQ Control Room agents (read/propose only; synthetic fixtures).
  { name: 'release-steward', area: 'HQ release ledger: deployed SHA, pending migrations, gate evidence', cmd: npm('test:agents:release-steward'), script: 'test:agents:release-steward' },
  { name: 'stack-librarian', area: 'HQ pull request stacks and since-last-visit diff', cmd: npm('test:agents:stack-librarian'), script: 'test:agents:stack-librarian' },
  // HQ agents (read/propose only).
  { name: 'agents-evaluation-steward', area: 'HQ evaluation score history and regression diff', cmd: npm('test:agents:evaluation-steward'), script: 'test:agents:evaluation-steward' },
  { name: 'agents-findings-triage', area: 'HQ engineering findings re-check and priority proposals', cmd: npm('test:agents:findings-triage'), script: 'test:agents:findings-triage' },
  { name: 'festive-planner', area: 'Festive & season planner (build-for-review)', cmd: npm('test:agents:festive-planner'), script: 'test:agents:festive-planner' },
  { name: 'karigar-planner', area: 'Karigar & production planner (build-for-review)', cmd: npm('test:agents:karigar-planner'), script: 'test:agents:karigar-planner' },
  { name: 'fabric-yield', area: 'Fabric yield (build-for-review)', cmd: npm('test:agents:fabric-yield'), script: 'test:agents:fabric-yield' },
  { name: 'dye-lots', area: 'Dye-lot planning and shade tracking (build-for-review)', cmd: npm('test:agents:dye-lots'), script: 'test:agents:dye-lots' },
  { name: 'karigar-quality', area: 'Karigar quality record (build-for-review)', cmd: npm('test:agents:karigar-quality'), script: 'test:agents:karigar-quality' },
  { name: 'materials-plan', area: 'Materials plan (build-for-review)', cmd: npm('test:agents:materials-plan'), script: 'test:agents:materials-plan' },
  { name: 'ad-calendar', area: 'Stock-aware ad calendar (build-for-review)', cmd: npm('test:agents:ad-calendar'), script: 'test:agents:ad-calendar' },
  { name: 'karigar-khata', area: 'Karigar khata: running account per karigar (build-for-review)', cmd: npm('test:agents:karigar-khata'), script: 'test:agents:karigar-khata' },
  // CI selection policy itself.
  { name: 'ci-selection-policy', area: 'workflow selection', cmd: ['node', '--test', 'scripts/ci/fast-checks.test.mjs', 'scripts/ci/bridge-installer-inputs.test.mjs'], requires: ['scripts/ci/fast-checks.test.mjs', 'scripts/ci/bridge-installer-inputs.test.mjs'] },
];

export function selectSuites(suites, { scripts, exists, filters = [] }) {
  return suites.map(suite => {
    const missing = suite.script && !(suite.script in scripts)
      ? `npm script ${suite.script}`
      : (suite.requires ?? []).find(file => !exists(file));
    const filtered = filters.length > 0 && !filters.some(f => suite.name.includes(f));
    return { ...suite, skip: filtered ? 'not selected' : missing ? `branch has no ${missing}` : null };
  });
}

function run(suite) {
  return new Promise(resolve => {
    const started = performance.now();
    const child = spawn(suite.cmd[0], suite.cmd.slice(1), { env: { ...process.env, FORCE_COLOR: '0' } });
    let output = '';
    child.stdout.on('data', d => { output += d; });
    child.stderr.on('data', d => { output += d; });
    child.on('close', (code, signal) => resolve({ ...suite, code: code ?? signal, seconds: (performance.now() - started) / 1000, output }));
  });
}

async function main() {
  const args = process.argv.slice(2);
  const list = args.includes('--list');
  const filters = args.filter(a => !a.startsWith('--'));
  const scripts = JSON.parse(readFileSync('package.json', 'utf8')).scripts ?? {};
  const plan = selectSuites(SUITES, { scripts, exists: existsSync, filters });
  const runnable = plan.filter(s => !s.skip);
  if (list) {
    for (const s of plan) console.log(`${s.skip ? 'skip' : 'run '}  ${s.name.padEnd(26)} ${s.skip ?? s.cmd.join(' ')}`);
    return;
  }
  // Database-backed and live suites are out of scope by construction.
  process.env.RESEARCH_LIVE_MODE = 'disabled';
  process.env.INTELLIGENCE_TEST_PROVIDER ??= 'deterministic';
  process.env.SATVASEEKR_APP_ENV ??= 'development';
  process.env.NEXT_PUBLIC_SATVASEEKR_APP_ENV ??= 'development';
  process.env.NEXT_TELEMETRY_DISABLED = '1';

  const started = performance.now();
  const queue = [...runnable];
  const results = [];
  const workers = Array.from({ length: Math.max(1, Math.min(availableParallelism(), 4)) }, async () => {
    while (queue.length) {
      const result = await run(queue.shift());
      console.log(`${result.code === 0 ? 'PASS' : 'FAIL'}  ${result.name.padEnd(26)} ${result.seconds.toFixed(1)}s`);
      results.push(result);
    }
  });
  await Promise.all(workers);
  const failed = results.filter(r => r.code !== 0);
  for (const r of failed) {
    console.log(`\n::group::${r.name} output (last 60 lines)`);
    console.log(r.output.trimEnd().split('\n').slice(-60).join('\n'));
    console.log('::endgroup::');
    if (process.env.GITHUB_ACTIONS) console.log(`::error title=${r.name} failed::${r.area}. Re-run locally: node scripts/ci/fast-checks.mjs ${r.name}`);
  }
  const wall = (performance.now() - started) / 1000;
  const order = new Map(SUITES.map((s, i) => [s.name, i]));
  const rows = [...results, ...plan.filter(s => s.skip)].sort((a, b) => order.get(a.name) - order.get(b.name));
  const summary = [
    `### Fast PR checks: ${failed.length ? `${failed.length} failed` : 'all passed'} in ${wall.toFixed(0)}s`,
    '',
    '| Suite | Covers | Result | Time |',
    '|---|---|---|---|',
    ...rows.map(r => `| ${r.name} | ${r.area} | ${r.skip ? `skipped (${r.skip})` : r.code === 0 ? 'pass' : '**FAIL**'} | ${r.skip ? '' : `${r.seconds.toFixed(1)}s`} |`),
    '',
  ].join('\n');
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  console.log(`\n${runnable.length - failed.length}/${runnable.length} suites passed, ${plan.length - runnable.length} skipped, ${wall.toFixed(1)}s wall`);
  if (failed.length) process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) await main();

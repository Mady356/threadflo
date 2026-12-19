/**
 * One fixture-only research acceptance entry point for local development and CI.
 * Each database suite owns and destroys its PostgreSQL cluster. No hosted URL or
 * provider credential is inherited by child processes. No network setup/build.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const checks = process.argv.includes('--checks');
const env = { ...process.env, NODE_ENV: 'development' };
for (const key of Object.keys(env)) {
  if (/^(?:RESEARCH_(?:DATABASE_URL|WEB_DATABASE_URL|WORKER_DATABASE_URL|IDENTITY_.*|REFRESH_.*|RETENTION_DATABASE_URL|CREDENTIAL_.*|LIVE_.*|TALLY_BRIDGE_ORIGIN|BRIDGE_VERIFIER_DATABASE_URL|FIXTURE_TESTING|SIMULATORS|DEV_.*|EXPLORER_ENABLED)|BRIDGE_TALLY_RESEARCH_.*|DATABASE_URL|SUPABASE_DB_URL|SUPABASE_SERVICE_ROLE_KEY|NEXT_PUBLIC_SUPABASE_.*|ZOHO_RESEARCH_CLIENT_.*)$/.test(key)) delete env[key];
}
// The tests install their own synthetic app secrets and identity. Do not let a
// developer's real app secret leak into a fixture worker or its diagnostics.
for (const key of Object.keys(env)) if (/^(?:RESEARCH_[A-Z0-9_]*CLIENT_(?:ID|SECRET)(?:_[A-Z0-9_]+)?|ZOHO_CLIENT_(?:ID|SECRET)(?:_[A-Z0-9_]+)?)$/.test(key)) delete env[key];
env.RESEARCH_LIVE_MODE = 'disabled';
const output = resolve(process.env.RESEARCH_ACCEPTANCE_OUTPUT_DIR || '.research-ci');
mkdirSync(output, { recursive: true });
env.RESEARCH_ACCEPTANCE_OUTPUT_DIR = output;
env.POST_PHASE7_OPERATIONAL_RESULTS_PATH = join(output, "operational-regression-results.json");
const node = (script, args = []) => [process.execPath, ['--import', 'tsx', script, ...args]];
const suites = [
  ['registry-coverage', ...node('scripts/ci/research-registry.mts', ['--json'])],
  ['final-security-boundaries', ...node('scripts/research/final-security-tests.mts')],
  ['on-demand-collector', ...node('scripts/research/on-demand-worker-tests.mts')],
  ['pilot-admission', ...node('scripts/research/pilot-admission-tests.mts')],
  ['first-trial-authority', ...node('scripts/research/first-trial-authority-tests.mts')],
  ['provider-trial-authority', ...node('scripts/research/provider-trial-authority-tests.mts')],
  ['merchant-meta-hold', ...node('scripts/meta-ads-integration-tests.mts')],
  ['provider-test-data', ...node('scripts/research/provider-test-data/seed-tests.mts')],
  ['egress-isolation', ...node('scripts/research/egress-isolation-tests.mts')],
  ['tally-bridge-transport', ...node('scripts/research/tally-bridge-transport-tests.mts')],
  ['foundation-security', ...node('scripts/research/research-tests.mts')],
  ['connector-registration', ...node('scripts/research/connector-registration-tests.mts')],
  ['fixture-registration', ...node('scripts/research/fixture-registration-tests.mts')],
  ['collection-hardening', ...node('scripts/research/collection-hardening-tests.mts')],
  ['oauth-security', ...node('scripts/research/oauth-security-tests.mts')],
  ['observation-provenance', ...node('scripts/research/observation-provenance-tests.mts')],
  ['explorer-standard-worker', ...node('scripts/research/integrated-worker-tests.mts')],
];
if (checks) suites.push(
  ['typescript', process.execPath, ['node_modules/typescript/bin/tsc', '--noEmit', '--incremental', 'false', '--pretty', 'false']],
  ['lint', 'npm', ['run', 'lint']],
  ['operational-accounting', 'npm', ['run', 'test:accounting']],
  ['operational-zoho', 'npm', ['run', 'test:zoho']],
  ['operational-bridge', 'npm', ['run', 'test:bridge']],
  ['bridge-claim-postgres', 'npm', ['run', 'test:bridge:claim-postgres']],
  ['branch-facts-postgres', 'npm', ['run', 'test:branch-facts', '--', '--postgres']],
  ['operational-integration', 'npm', ['run', 'test:integration:operational']],
);
const results = [];
const providerSuites = {
  'tally-zoho': [
    ['tally-zoho', ...node('scripts/research/tally-zoho-tests.mts')],
    ['tally-consistency', ...node('scripts/research/tally-consistency-tests.mts')],
    ['accounting-evidence-pins', ...node('scripts/research/tally-zoho-experiment-tests.mts')],
  ],
  meta: [['meta-ads', ...node('scripts/research/meta-ads/tests.mts')]],
  commerce: [['shopify-razorpay', ...node('scripts/research/commerce-tests.ts')]],
  shiprocket: [['shiprocket', ...node('scripts/research/shiprocket-tests.ts')]],
  delhivery: [
    ['delhivery', ...node('scripts/research/delhivery-tests.ts')],
    ['logistics-reports', ...node('scripts/research/logistics-report-tests.ts')],
    ['logistics-source-faults', ...node('scripts/research/logistics-fixture-fault-tests.ts')],
    ['logistics-cohort-races', ...node('scripts/research/logistics-cohort-race-tests.mts')],
    ['logistics-worker-integration', ...node('scripts/research/logistics-integration.mts')],
    ['logistics-experiments', ...node('scripts/research/logistics-experiments.ts', ['--output', join(output, 'logistics-experiments.json')])],
  ],
};
for (let index = 0; index < suites.length; index++) {
  const [id, command, args] = suites[index];
  console.log(`\nResearch acceptance: ${id}`);
  const started = Date.now();
  const result = spawnSync(command, args, { cwd: process.cwd(), env, encoding: 'utf8', timeout: 10 * 60 * 1000, maxBuffer: 24 * 1024 * 1024 });
  const stdout = result.stdout || '', stderr = result.stderr || '';
  writeFileSync(join(output, `${id}.log`), stdout + stderr + (result.error ? `\n${result.error.message}\n` : ''));
  process.stdout.write(stdout); process.stderr.write(stderr);
  const pass = result.status === 0 && !result.error;
  results.push({ id, status: pass ? 'PASS' : 'FAIL', exitCode: result.status, signal: result.signal, durationMs: Date.now() - started, log: `${id}.log` });
  writeFileSync(join(output, 'results.json'), JSON.stringify({ synthetic: true, liveVerified: 0, checks, ranAt: new Date().toISOString(), results }, null, 2) + '\n');
  if (!pass) console.error(`Research acceptance failed: ${id}`);
  if (id === 'registry-coverage') {
    if (!pass) break; // An unowned provider cannot receive partial green acceptance.
    const registry = JSON.parse(stdout);
    writeFileSync(join(output, 'registered-providers.json'), JSON.stringify(registry, null, 2) + '\n');
    const groups = new Set(registry.map(({ suite }) => suite));
    const selected = Object.entries(providerSuites).filter(([group]) => groups.has(group)).flatMap(([, entries]) => entries);
    suites.splice(index + 1, 0, ...selected);
  }
}
console.log(`\nResearch suites: ${results.filter(result => result.status === 'PASS').length}/${results.length} passed. Evidence: ${join(output, 'results.json')}`);
process.exitCode = results.some(result => result.status === 'FAIL') ? 1 : 0;

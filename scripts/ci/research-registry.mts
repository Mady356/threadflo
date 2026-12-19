/** Fail closed when a registered adapter has no identified acceptance owner. */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
// Use one server-module graph: importing registry.ts through a separate ESM
// graph would inspect a second empty Map rather than the worker registrations.
const require = createRequire(import.meta.url);
require('../../lib/research/adapters/index.ts');
const { listAdapters } = require('../../lib/research/registry.ts') as typeof import('../../lib/research/registry');
const { fileUpload } = require('../../lib/research/adapters/file-upload.ts') as typeof import('../../lib/research/adapters/file-upload');
const { runAdapterContract } = require('../../lib/research/contract-kit.ts') as typeof import('../../lib/research/contract-kit');
const { validateAdapter } = require('../../lib/research/contract.ts') as typeof import('../../lib/research/contract');

const suites: Array<[RegExp, string]> = [
  [/^file\.upload$/, 'foundation'],
  [/^synthetic\.(?:storefront|ledger)$/, 'foundation'],
  [/^tally\.bridge$/, 'tally-zoho'],
  [/^zoho\.books\.(?:in|com|eu|au|jp|ca|sa|ae)$/, 'tally-zoho'],
  [/^(?:shopify|razorpay)\.research$/, 'commerce'],
  [/^(?:synthetic\.)?shiprocket$/, 'shiprocket'],
  [/^(?:synthetic\.)?delhivery(?:\.staging)?$/, 'delhivery'],
  [/^meta\.ads$/, 'meta'],
];
const adapters = listAdapters();
assert.ok(adapters.length >= 3, 'foundation registrations must be present');
const reports: Array<{ provider: string; suite: string }> = [];
for (const adapter of adapters) {
  assert.deepEqual(validateAdapter(adapter), [], `${adapter.manifest.id}: invalid manifest`);
  const owners = suites.filter(([pattern]) => pattern.test(adapter.manifest.id));
  assert.equal(owners.length, 1, `${adapter.manifest.id}: require exactly one provider contract-suite owner in scripts/ci/research-registry.mts`);
  reports.push({ provider: adapter.manifest.id, suite: owners[0][1] });
}

const fileReport = await runAdapterContract(fileUpload, { credentials: {}, transport: async () => { throw new Error("file intake has no network capability"); } });
assert.deepEqual(fileReport.failures, []);
if (process.argv.includes('--json')) console.log(JSON.stringify(reports));
else for (const report of reports) console.log(`PASS registered ${report.provider} → ${report.suite}`);

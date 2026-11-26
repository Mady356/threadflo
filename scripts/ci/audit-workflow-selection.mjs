// Offline replay only: reads Git objects/working files, never invokes a workflow or build.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { classify, dependencyGraph, gitTree, windowsWorkload } from './bridge-installer-inputs.mjs';

const MAIN = '8a84da0cf467e9940937805f78420a1aab0f3da0';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const base = gitTree(MAIN);
const files = new Set(git('ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0').filter(Boolean));
const working = { files, read: file => files.has(file) ? readFileSync(file, 'utf8') : null };
const workflow = '.github/workflows/bridge-windows.yml';
// The pinned original contains only positive literal/star filters. This is not
// a general GitHub glob implementation and is not used to make CI decisions.
const oldSection = base.read(workflow).split('  pull_request:\n')[1].split('\npermissions:')[0];
const oldPaths = [...oldSection.matchAll(/^      - '([^']+)'/gm)].map(match => match[1]);
const regex = glob => new RegExp('^' + glob.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\0').replace(/\*/g, '[^/]*').replace(/\0/g, '.*') + '$');
const oldSelected = changed => changed.some(file => oldPaths.some(pattern => regex(pattern).test(file)));

const paths = [
  'components/threadflo/purchase-entry/PurchaseEntry.tsx',
  'components/threadflo/purchase-entry/PurchaseListActions.tsx',
  'components/threadflo/sales/SalesWorkspace.tsx',
  'components/threadflo/sales/SalesReturns.tsx',
  'lib/server/operational/mutations.ts',
  'lib/server/sales-workspace.ts',
  'components/threadflo/purchase-entry/PurchaseTallyExport.tsx',
  'components/threadflo/purchase-entry/SupplierPayments.tsx',
  'components/threadflo/sales/TallyFinancialStatus.tsx',
  'components/threadflo/threadflo.css',
  'components/design-review/tokens.css',
  'lib/tax/gst.ts',
  'lib/bridge/security.ts',
  'bridge-agent/src-tauri/src/main.rs',
  'bridge-desktop/verify-windows-engine.cjs',
  'bridge-desktop/electron-builder.signed.cjs',
  'scripts/sales-workspace-tests.ts',
  'supabase/migrations/015_fix_stock_delta_move.sql',
  'supabase/migrations/046_purchase_return_safeguards.sql',
  'supabase/migrations/20261124064921_production_stock_security_remediation.sql',
  'package-lock.json',
  'rust-toolchain.toml',
  workflow,
];
const matrix = paths.map(file => ({ changed: [file], oldWindows: oldSelected([file]), ...classify({ before: base, after: working, changed: [file] }) }));
const history = [];
for (const [pr, target, head] of [
  [37, MAIN, '0859733c4f32a3e49ba71104039f45e561d1e4cf'],
  [21, MAIN, '6a85a1105e02bb4f9e7238085565b34e60b52ff1'],
  [14, 'b620d0fcb6971db0ded65dc2ee040ddb1882990b', '5ebfd36dc9b2611a495b343c0227406c228b926f'],
  [15, '92e45fb80ae5aeeb88ba11bee993c146b717b69c', '406899a0fec3ead2953e13282ce40eec1a18b27f'],
]) {
  const parent = git('merge-base', target, head).trim();
  const changed = git('diff', '--no-renames', '--name-only', '-z', parent, head, '--').split('\0').filter(Boolean);
  history.push({ pr, base: parent, head, changedPaths: changed.length, oldWindows: oldSelected(changed), ...classify({ before: gitTree(parent), after: gitTree(head), changed }) });
}
const changed = [...new Set([...git('diff', '--name-only', MAIN, '--').trim().split('\n'), ...git('ls-files', '--others', '--exclude-standard').trim().split('\n')].filter(Boolean))];
const ownBranch = classify({ before: base, after: working, changed });
const audited = JSON.parse(readFileSync('docs/ci/evidence/dependency-graph.json', 'utf8'));
const graph = dependencyGraph(working);
const missing = [...audited.shared_source_import_closure, ...audited.literal_migration_reads, ...audited.literal_fixture_source_reads].filter(file => !graph.inputs.has(file));
if (missing.length || ownBranch.windows || !history.find(result => result.pr === 37) || history.find(result => result.pr === 37).windows) throw new Error(`Unexpected selection or missing dependencies: ${JSON.stringify({ missing, ownBranch })}`);
const result = {
  verifiedAt: new Date().toISOString(), base: MAIN,
  method: 'Read-only full Git tree/diff replay; no GitHub dispatch or application/native builds. Historical PR files use their real merge base. Synthetic rows isolate one changed path.',
  classifierSha256: createHash('sha256').update(readFileSync('scripts/ci/bridge-installer-inputs.mjs')).digest('hex'),
  workflowSha256: createHash('sha256').update(readFileSync(workflow)).digest('hex'),
  dependencyInputs: graph.inputs.size, unresolved: graph.unresolved, auditedMissing: missing,
  windowsWorkloadUnchanged: windowsWorkload(base.read(workflow)) === windowsWorkload(working.read(workflow)),
  matrix, history, optimizationBranch: { changedPaths: changed.length, ...ownBranch },
};
writeFileSync('docs/ci/evidence/workflow-selection-validation.json', JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ dependencyInputs: result.dependencyInputs, auditedMissing: missing, windowsWorkloadUnchanged: result.windowsWorkloadUnchanged, optimizationWindows: ownBranch.windows, historical: history.map(({ pr, oldWindows, windows, types }) => ({ pr, oldWindows, windows, types })) }, null, 2));

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { classify, dependencyGraph, materialManifest, windowsWorkload } from './bridge-installer-inputs.mjs';

const workflow = `name: Bridge\non:\n  workflow_dispatch:\npermissions:\n  contents: read\njobs:\n  installer:\n    runs-on: windows-latest\n    timeout-minutes: 45\n    steps:\n      - run: rustup default stable-x86_64-pc-windows-msvc\n      - run: ./bridge-desktop/build-windows.ps1\n      - uses: actions/upload-artifact@v4\n        with:\n          retention-days: 14\n`;
const manifest = { name: 'fixture', dependencies: { react: '18' }, scripts: { 'test:bridge': 'node scripts/bridge-tests.ts', 'test:other': 'node scripts/unrelated.ts' } };
function tree(overrides = {}, removed = []) {
  const files = new Map(Object.entries({
    'package.json': JSON.stringify(manifest),
    '.github/workflows/bridge-windows.yml': workflow,
    'bridge-desktop/renderer.tsx': "import Shared from '@/lib/desktop-shared'; import './renderer.css';",
    'bridge-desktop/renderer.css': "@import '../components/design-review/tokens.css';",
    'components/design-review/tokens.css': ':root{}',
    'lib/desktop-shared.ts': "export {value} from './deep-shared';",
    'lib/deep-shared.ts': 'export const value=1;',
    'scripts/bridge-tests.ts': '// fixture test entry',
    'scripts/bridge-automation-tests.mjs': "import './bridge-financial-db-cases.mjs'; migration('015_fix_stock_delta_move.sql'); readFile('scripts/sales-workspace-tests.ts');",
    'scripts/bridge-financial-db-cases.mjs': "migration('046_purchase_return_safeguards.sql');",
    'scripts/sales-workspace-tests.ts': "import '@/lib/not-executed'; const schema='fixture';",
    'lib/not-executed.ts': 'export const irrelevant=1;',
    'supabase/migrations/015_fix_stock_delta_move.sql': '-- fixture',
    'supabase/migrations/046_purchase_return_safeguards.sql': '-- fixture',
    ...overrides,
  }));
  for (const name of removed) files.delete(name);
  return { files: new Set(files.keys()), read: name => files.get(name) ?? null };
}
const before = tree();
function selected(changed, after = before, extra = {}) { return classify({ before, after, changed, ...extra }); }

test('unrelated Purchase/Sales UI, security SQL and docs do not select Windows', () => {
  for (const file of ['components/threadflo/purchase-entry/PurchaseEntry.tsx', 'components/threadflo/purchase-entry/PurchaseListActions.tsx', 'components/threadflo/sales/SalesWorkspace.tsx', 'lib/server/sales-workspace.ts', 'supabase/migrations/20261124064921_production_stock_security_remediation.sql', 'docs/security/audit.md']) assert.equal(selected([file]).windows, false, file);
  assert.equal(selected(['components/threadflo/purchase-entry/PurchaseEntry.tsx']).types, true);
  assert.equal(selected(['docs/security/audit.md']).types, false);
});
test('native, desktop, server contract, root lock/config and Bridge checks remain selected', () => {
  for (const file of ['bridge-agent/src-tauri/src/main.rs', 'bridge-agent/src-tauri/icons/icon.ico', 'bridge-desktop/package.json', 'bridge-desktop/electron-builder.signed.cjs', 'bridge-desktop/verify-windows-engine.cjs', 'lib/bridge/security.ts', 'components/bridge/desktop/DesktopWorkspace.tsx', 'app/api/bridge/route.ts', 'app/more/settings/bridge/page.tsx', 'scripts/bridge-tests.ts', 'scripts/tsconfig.bridge-tests.json', 'package-lock.json', '.npmrc', '.cargo/config.toml', 'rust-toolchain.toml', 'Cargo.toml', 'next-env.d.ts', 'tsconfig.json']) assert.equal(selected([file]).windows, true, file);
});
test('transitive source, CSS and all literal fixture inputs remain selected', () => {
  for (const file of ['lib/desktop-shared.ts', 'lib/deep-shared.ts', 'components/design-review/tokens.css', 'scripts/sales-workspace-tests.ts', 'supabase/migrations/015_fix_stock_delta_move.sql', 'supabase/migrations/046_purchase_return_safeguards.sql']) assert.equal(selected([file]).windows, true, file);
  assert.equal(selected(['lib/not-executed.ts']).windows, false, 'read-as-text fixture imports are not executed');
});
test('new and removed dependency edges are evaluated in both revisions', () => {
  const after = tree({ 'bridge-desktop/renderer.tsx': "import '@/lib/new-shared';", 'lib/new-shared.ts': 'export const x=1;' });
  assert.equal(selected(['lib/new-shared.ts'], after).windows, true);
  assert.equal(selected(['lib/deep-shared.ts'], after).windows, true);
});
test('embedded browser fixture imports resolve from repository root', () => {
  const after = tree({ 'bridge-desktop/tests/browser.cjs': '`import Value from "./components/Fixture.tsx";`', 'components/Fixture.tsx': "export {value} from '@/lib/deep-shared';" });
  assert.equal(selected(['components/Fixture.tsx'], after).windows, true);
});
test('unresolved local imports fail conservatively; known generated outputs are excluded', () => {
  assert.equal(selected(['docs/a.md'], tree({ 'bridge-desktop/renderer.tsx': "import './missing-source';" })).windows, true);
  assert.equal(selected(['docs/a.md'], tree({ 'scripts/bridge-test-runner.cjs': "require('./.bridge-test-build/lib/bridge/tests');" })).windows, false);
});
test('unrelated npm script additions do not change the installed dependency graph', () => {
  const after = tree({ 'package.json': JSON.stringify({ ...manifest, scripts: { ...manifest.scripts, 'test:security:stock-db': 'node scripts/security-test.ts' } }) });
  assert.equal(selected(['package.json'], after).windows, false);
  assert.equal(selected(['package.json'], after).types, true);
});
test('all manifest fields, lifecycle hooks and invoked scripts remain material', () => {
  for (const patch of [{ dependencies: { react: '19' } }, { engines: { node: '24' } }, { overrides: { react: '19' } }, { unknownFutureSetting: true }, { scripts: { ...manifest.scripts, postinstall: 'node install.cjs' } }, { scripts: { ...manifest.scripts, 'pretest:bridge': 'node before.cjs' } }, { scripts: { ...manifest.scripts, 'test:bridge': 'node new.cjs' } }]) assert.equal(selected(['package.json'], tree({ 'package.json': JSON.stringify({ ...manifest, ...patch }) })).windows, true);
  assert.equal(selected(['package.json'], tree({ 'package.json': '{broken' })).windows, true);
});
test('nested scripts and hook dependencies are retained recursively', () => {
  const source = { ...manifest, scripts: { 'test:bridge': 'npm run child', child: 'npm run grandchild', grandchild: 'node old.cjs' } };
  const edited = { ...source, scripts: { ...source.scripts, grandchild: 'node new.cjs' } };
  assert.notEqual(materialManifest(JSON.stringify(source)), materialManifest(JSON.stringify(edited)));
  const hook = { ...manifest, scripts: { postinstall: 'npm run child', child: 'npm run grandchild', grandchild: 'node old.cjs' } };
  assert.notEqual(materialManifest(JSON.stringify(hook)), materialManifest(JSON.stringify({ ...hook, scripts: { ...hook.scripts, grandchild: 'node new.cjs' } })));
  const unknown = { ...manifest, scripts: { 'test:bridge': 'npm --silent run child', child: 'old' } };
  assert.notEqual(materialManifest(JSON.stringify(unknown)), materialManifest(JSON.stringify({ ...unknown, scripts: { ...unknown.scripts, child: 'new' } })));
});
test('invoked helper scripts and extended JSON configs add transitive roots', () => {
  const after = tree({
    'package.json': JSON.stringify({ ...manifest, scripts: { 'test:bridge': 'npm run core', core: 'node scripts/shared-helper.mjs' } }),
    'scripts/shared-helper.mjs': "import '../lib/deep-shared';",
    'scripts/tsconfig.bridge-tests.json': '{"extends":"../config/bridge.json"}',
    'config/bridge.json': '{"extends":"./nested.json"}',
    'config/nested.json': '{}',
  });
  for (const file of ['scripts/shared-helper.mjs', 'lib/deep-shared.ts', 'config/nested.json']) assert.equal(selected([file], after).windows, true, file);
});
test('computed or missing invoked helper script falls back to the full build', () => {
  const after = tree({ 'package.json': JSON.stringify({ ...manifest, scripts: { 'test:bridge': 'node scripts/$TARGET.mjs' } }) });
  assert.equal(selected(['docs/a.md'], after).windows, true);
});
test('policy-only workflow edits keep workload identical; execution changes select Windows', () => {
  const policy = workflow.replace('  installer:', "  changes:\n    runs-on: ubuntu-latest\n    steps:\n      - run: node policy.mjs\n  build-installer:\n    needs: changes\n    if: needs.changes.outputs.windows == 'true'").replace('retention-days: 14', 'retention-days: 7');
  assert.equal(windowsWorkload(workflow), windowsWorkload(policy));
  assert.equal(selected(['.github/workflows/bridge-windows.yml'], tree({ '.github/workflows/bridge-windows.yml': policy })).windows, false);
  for (const next of [policy.replace('windows-latest', 'windows-2025'), policy.replace('build-windows.ps1', 'other-build.ps1'), policy.replace('x86_64-pc', 'i686-pc'), policy.replace('contents: read', 'contents: write'), 'unknown: layout']) assert.equal(selected(['.github/workflows/bridge-windows.yml'], tree({ '.github/workflows/bridge-windows.yml': next })).windows, true);
});
test('manual, release and tag executions always retain all required Windows checks', () => {
  for (const extra of [{ event: 'workflow_dispatch' }, { event: 'release' }, { event: 'push', ref: 'refs/tags/v1.0.0' }, { event: 'workflow_dispatch', ref: 'refs/heads/release/1' }]) assert.equal(selected(['docs/a.md'], before, extra).windows, true);
});
test('repository workflow keeps stable failure-propagating status and all validation lanes', () => {
  const source = readFileSync(new URL('../../.github/workflows/bridge-windows.yml', import.meta.url), 'utf8');
  assert.match(source, /pull_request:\n    branches: \[main\]\npermissions:/);
  assert.match(source, /installer:\n    needs: \[changes, application-types, build-installer\]\n    if: always\(\)/);
  assert.match(source, /test "\$SELECTION_RESULT" = success/);
  assert.match(source, /test "\$WINDOWS_RESULT" = success/);
  assert.match(source, /test "\$TYPES_RESULT" = success/);
  assert.match(source, /run: npx tsc --noEmit/);
  assert.doesNotMatch(source, /continue-on-error/);
});

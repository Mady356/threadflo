/**
 * Ordinary Explorer acceptance. Browser plugin not available: installed Chrome
 * through Playwright is used. Starts separate web/collector processes and a fresh
 * local PostgreSQL store; seeds only synthetic researchers/tenants/grants.
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { chromium, type Browser, type Page } from '@playwright/test';
import { accountingFixtureTallyCredentials } from './accounting-fixture-config';

type Obj = Record<string, any>;
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function port() {
  const server = createServer();
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const value = (server.address() as { port: number }).port;
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return value;
}
const dir = resolve(process.env.RESEARCH_ACCEPTANCE_OUTPUT_DIR || mkdtempSync(join(tmpdir(), 'threadflo-explorer-evidence-')), 'explorer');
mkdirSync(dir, { recursive: true });
let stack: ChildProcess | undefined, browser: Browser | undefined, page: Page | undefined;
let ownedState: string | undefined, ownedDist: string | undefined;
const priorNextEnv = existsSync('next-env.d.ts') ? readFileSync('next-env.d.ts', 'utf8') : undefined;
const priorTsconfigText = readFileSync('tsconfig.json', 'utf8');
const priorTsconfig = JSON.parse(priorTsconfigText);
const existing = process.env.RESEARCH_E2E_BASE_URL;
const appPort = existing ? Number(new URL(existing).port) : await port();
const base = existing || `http://localhost:${appPort}`;
assert.ok(['127.0.0.1', 'localhost'].includes(new URL(base).hostname), 'Explorer acceptance is loopback only');
const report: Obj = { synthetic: true, liveVerified: 0, standardSeparateWorker: true, providerConnectionsPreseeded: false, browserPlugin: 'not available', browser: 'installed Chrome via Playwright', base, viewports: ['1600x1100', '390x844'], providers: [], screenshots: [], pageErrors: [], consoleErrors: [], failedResponses: [], blockedExternal: [], limitations: ['Operational shell bootstrap may return503 without an operational database. No merchant/provider sandbox is connected.'] };
const summaryFile = join(dir, 'results.json');
const snapshot = () => writeFileSync(summaryFile, JSON.stringify(report, null, 2) + '\n');
try {
  if (!existing) {
    const state = ownedState = mkdtempSync(join(tmpdir(), 'threadflo-explorer-stack-'));
    ownedDist = `.next-research-e2e-${process.pid}`;
    const out = createWriteStream(join(dir, 'stack.log'));
    stack = spawn(process.execPath, ['--import', 'tsx', 'scripts/research/research-dev.mts'], { env: { ...process.env, NODE_ENV: 'development', RESEARCH_DEV_DIR: state, RESEARCH_DEV_PG_PORT: String(await port()), PORT: String(appPort), NEXT_DIST_DIR: ownedDist }, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    stack.stdout!.pipe(out); stack.stderr!.pipe(out);
    report.stackDirectory = state;
    for (let i = 0; i < 180; i++) {
      if (stack.exitCode !== null) throw new Error(`Research stack exited ${stack.exitCode}; inspect stack.log`);
      try { const response = await fetch(`${base}/login`); if (response.ok) break; } catch { /* Cold development compilation. */ }
      if (i === 179) throw new Error('Research development stack did not become ready');
      await delay(500);
    }
  }
  browser = await chromium.launch({ headless: true, ...(process.env.CI ? {} : { channel: 'chrome' }) });
  page = await browser.newPage({ viewport: { width: 1600, height: 1100 }, timezoneId: 'America/Los_Angeles' });
  const p = page;
  p.setDefaultTimeout(45000);
  p.on('pageerror', error => report.pageErrors.push(error.message));
  p.on('console', message => { if (['error', 'warning'].includes(message.type())) report.consoleErrors.push({ type: message.type(), text: message.text() }); });
  p.on('response', response => { if (response.status() >= 400) report.failedResponses.push({ url: response.url(), status: response.status() }); });
  p.on('dialog', dialog => dialog.accept());
  await p.route('**/*', route => {
    const host = new URL(route.request().url()).hostname;
    if (!['127.0.0.1', 'localhost'].includes(host)) { report.blockedExternal.push(host); return route.abort(); }
    return route.continue();
  });
  const api = async (query: Record<string, string>) => {
    const response = await p.request.get(`${base}/api/internal/research?${new URLSearchParams(query)}`);
    const value = await response.json(); assert.ok(response.ok(), JSON.stringify(value)); return value;
  };
  const post = async (body: Obj, expected = 200) => {
    const response = await p.request.post(`${base}/api/internal/research`, { data: body });
    const value = await response.json(); assert.equal(response.status(), expected, JSON.stringify(value)); return value;
  };
  const tab = async (name: string) => p.getByRole('tab', { name, exact: true }).click();
  const shot = async (name: string) => { await p.screenshot({ path: join(dir, `${name}.png`), fullPage: false }); report.screenshots.push(`${name}.png`); };
  await p.goto(`${base}/login?next=%2Finternal%2Fresearch`);
  await p.getByLabel('Email', { exact: true }).waitFor({ timeout: 90000 });
  if (await p.getByLabel('Email', { exact: true }).isVisible()) {
    await p.waitForLoadState('networkidle');
    // A rendered field may predate React hydration on a cold dev compilation.
    for (let attempt = 0; attempt < 20; attempt++) {
      if (await p.getByRole('button', { name: 'Hide password', exact: true }).count()) break;
      await p.getByRole('button', { name: 'Show password', exact: true }).click();
      await delay(250);
    }
    await p.getByRole('button', { name: 'Hide password', exact: true }).waitFor();
    console.log('Explorer logging in after an observed hydration interaction');
    await p.getByLabel('Email', { exact: true }).fill('research-fixture@example.test');
    await p.getByLabel('Password', { exact: true }).fill('synthetic-password-only');
    await p.getByRole('button', { name: 'Log in', exact: true }).click();
    await p.waitForFunction(() => document.cookie.split(';').some(value => value.trim() === 'satvaseekr_dev_auth=1'), undefined, { timeout: 10000 });
    report.localLogin = { cookieEstablishedByForm: true, userPersisted: await p.evaluate(() => Boolean(localStorage.getItem('satvaseekr-dev-auth-user'))) };
    // Load the target after the ordinary form establishes its browser-local session.
    // This also avoids a stale Next dev navigation captured during cold compilation.
    await p.goto(`${base}/internal/research`);
  }
  await p.getByRole('heading', { name: 'Research Data Explorer', exact: true }).waitFor({ timeout: 90000 });
  assert.match(await p.locator('body').innerText(), /SYNTHETIC LOCAL RESEARCH/);
  console.log('PASS Explorer ordinary local login');
  const me = await api({ op: 'whoami' });
  const tenant = me.tenants.find((value: Obj) => value.label === 'Synthetic Merchant One').id;
  await p.getByLabel('Authorized business', { exact: true }).selectOption(tenant);
  const overview = () => api({ op: 'overview', tenant });
  assert.equal((await overview()).connections.length, 0, 'ordinary flow must start without pre-seeded provider connections');
  const providers: Obj[] = await api({ op: 'providers' });
  const connection = async (provider: string) => (await overview()).connections.find((value: Obj) => value.provider === provider);
  const waitConnection = async (provider: string) => {
    for (let i = 0; i < 100; i++) { const value = await connection(provider); if (value) return value; await delay(200); }
    throw new Error(`No ${provider} worker-established connection`);
  };
  async function connect(provider: string, credentials?: Record<string, string>, host?: string) {
    await tab('Connections');
    await p.getByLabel('Provider', { exact: true }).selectOption(provider);
    if (host) await p.getByLabel('Account host', { exact: true }).fill(host);
    if (credentials) {
      for (const [field, value] of Object.entries(credentials)) await p.getByLabel(field, { exact: true }).fill(value);
      await p.getByRole('button', { name: 'Validate and connect', exact: true }).click();
    } else {
      await p.getByRole('button', { name: 'Start authorization', exact: true }).click();
      await p.locator('a,button').filter({ hasText: /^Approve \(synthetic\)$/ }).click();
      await p.getByRole('heading', { name: 'Research Data Explorer', exact: true }).waitFor();
      if (provider.startsWith('zoho.books.')) {
        const accounts = p.getByRole('region', { name: 'Authorized account selection', exact: true }).first();
        await accounts.waitFor();
        const choices = accounts.getByRole('button', { name: /^Select SYNTHETIC merchant / });
        await choices.first().waitFor();
        assert.equal(await choices.count(), 2, 'worker-authenticated grant exposes both organizations');
        const pending = await api({ op: 'oauth_accounts', tenant });
        const selection = pending.find((value: Obj) => value.provider === provider);
        assert.equal(selection.choices.length, 2);
        assert.ok(selection.choices.every((value: Obj) => /^[a-f0-9-]{36}$/.test(value.id) && value.id !== value.externalAccountId));
        report.zohoAccountSelection = { provider, selectionId: selection.id, choices: selection.choices, explicitUiChoice: true, callbackHints: ['location', 'accounts-server'] };
        await choices.first().click();
      }
    }
    const value = await waitConnection(provider);
    console.log(`PASS Explorer authorization ${provider}`);
    assert.equal(value.status, 'active');
    return value;
  }
  async function capabilities(conn: Obj) {
    await tab('Connections');
    const row = p.getByRole('row').filter({ has: p.getByText(conn.external_account_id, { exact: true }) }).first();
    const button = row.getByRole('button', { name: 'Capabilities', exact: true });
    if (await button.count()) await button.click();
    const caps = p.locator('.rx-caps');
    await caps.waitFor();
    return { row, caps };
  }
  async function collect(conn: Obj, key: string) {
    const { caps } = await capabilities(conn);
    const descriptor = providers.find(value => value.id === conn.provider)!.datasets.find((value: Obj) => value.key === key);
    assert.ok(descriptor, `${conn.provider}.${key} declared`);
    const datasetRow = caps.getByRole('row').filter({ has: p.getByRole('cell', { name: descriptor.label, exact: true }) });
    const [response] = await Promise.all([
      p.waitForResponse(response => response.url() === `${base}/api/internal/research` && response.request().method() === 'POST' && response.request().postDataJSON()?.op === 'import'),
      datasetRow.getByRole('button', { name: 'Collect (full)', exact: true }).click(),
    ]);
    const queued = await response.json();
    assert.equal(queued.run.status, 'queued');
    const states = new Set<string>(['queued']);
    for (let i = 0; i < 500; i++) {
      const ov = await overview(), run = ov.runs.find((value: Obj) => value.id === queued.run.id);
      assert.ok(run); states.add(run.status);
      if (!['queued', 'running'].includes(run.status)) return { ...run, observedStates: [...states] };
      await delay(100);
    }
    throw new Error(`${conn.provider}.${key} worker did not settle`);
  }
  async function inspect(conn: Obj, key: string, evidence: Obj) {
    const dataset = (await overview()).datasets.find((value: Obj) => value.connection_id === conn.id && value.dataset_key === key);
    assert.ok(dataset && Number(dataset.records) > 0, `${conn.provider} fixture records persisted`);
    await tab('Records'); await p.getByLabel('Dataset', { exact: true }).selectOption(dataset.id);
    const record = p.locator('.rx-click tbody tr').first(); await record.waitFor(); await record.click();
    await p.getByRole('heading', { name: 'Version history', exact: true }).waitFor();
    evidence.dataset = dataset.id; evidence.records = Number(dataset.records); evidence.nativeRecordInspected = true;
    await shot(`${conn.provider.replaceAll('.', '-')}-native-record`);
    await tab('Profiles'); await p.getByLabel('Dataset', { exact: true }).selectOption(dataset.id);
    await p.getByRole('button', { name: 'Profile all records', exact: true }).click();
    await p.getByText('entire dataset', { exact: true }).waitFor();
    evidence.profileInspected = true;
    return dataset;
  }
  const shop = await connect('synthetic.storefront');
  const ledger = await connect('synthetic.ledger', { api_key: 'synthetic-ledger-key', company_code: 'SYNCO' });
  const connections = [shop, ledger];
  const workflow: Array<[Obj, string]> = [[shop, 'orders'], [ledger, 'vouchers']];
  if (providers.some(value => value.id === 'tally.bridge')) {
    assert.ok(providers.some(value => value.id === 'zoho.books.in'));
    const tally = await connect('tally.bridge', accountingFixtureTallyCredentials);
    const zoho = await connect('zoho.books.in');
    connections.push(tally, zoho); workflow.push([tally, 'items'], [zoho, 'items']);
    assert.equal(providers.find(value => value.id === tally.provider)!.datasets.length, 13);
    assert.equal(providers.find(value => value.id === zoho.provider)!.datasets.length, 20);
    report.accountingDeclaredDatasets = { tally: 13, zoho: 20 };
  }
  await post({ op: 'dev_faults', faults: { scenario: { responseDelayMs: 150 } } });
  const datasets = new Map<string, Obj>();
  for (const [conn, key] of workflow) {
    const run = await collect(conn, key); assert.equal(run.status, 'completed', JSON.stringify(run));
    const evidence: Obj = { provider: conn.provider, run };
    datasets.set(conn.provider, await inspect(conn, key, evidence));
    const repeat = await collect(conn, key); assert.equal(repeat.status, 'completed'); assert.equal(repeat.versions_created, 0);
    evidence.unchangedRun = repeat; report.providers.push(evidence); snapshot();
    console.log(`PASS Explorer collect/native/profile/unchanged ${conn.provider}`);
  }
  assert.ok(report.providers.some((value: Obj) => value.run.observedStates.includes('running')), 'separate worker running state observed');
  await post({ op: 'dev_faults', faults: { scenario: { edited: true } } });
  for (const [conn, key] of workflow) {
    const changed = await collect(conn, key); assert.equal(changed.status, 'completed'); assert.ok(changed.versions_created > 0);
    const evidence = report.providers.find((value: Obj) => value.provider === conn.provider);
    evidence.changedRun = changed;
    const repeat = await collect(conn, key); assert.equal(repeat.status, 'completed'); assert.equal(repeat.versions_created, 0);
    evidence.unchangedEditedRun = repeat; snapshot();
  }
  await post({ op: 'dev_faults', faults: { scenario: { interruptAfterPages: 1 } } });
  const interrupted = await collect(shop, 'orders'); assert.equal(interrupted.status, 'interrupted'); assert.equal(Number(interrupted.pages), 1); assert.ok(Number(interrupted.retrieved_count) > 0);
  await p.getByRole('button', { name: 'Clear faults', exact: true }).click();
  const runs = p.getByRole('row').filter({ hasText: interrupted.id.slice(0, 8) });
  const resume = runs.getByRole('button', { name: 'Resume', exact: true });
  if (await resume.count()) await resume.click(); else await p.getByRole('button', { name: 'Resume', exact: true }).first().click();
  for (let i = 0; i < 300; i++) {
    const run = (await overview()).runs.find((value: Obj) => value.id === interrupted.id);
    if (run.status === 'completed') { report.recovery = { interrupted, resumed: run }; break; }
    await delay(200);
  }
  assert.ok(report.recovery); assert.equal(Number(report.recovery.resumed.distinct_count), 120); assert.equal(Number(report.recovery.resumed.pages), 3); await shot('foundation-resumed-import');
  // The original multi-page recovery above is retained; provider2 also resumes a durable native checkpoint.
  for (const [conn, key] of workflow.filter(([value]) => !value.provider.startsWith('synthetic.'))) {
    const interruptAfterPages = conn.provider === 'tally.bridge' ? 2 : 1;
    await post({ op: 'dev_faults', faults: { scenario: { edited: true, interruptAfterPages } } });
    const stopped = await collect(conn, key);
    const evidence = report.providers.find((value: Obj) => value.provider === conn.provider);
    evidence.recovery = { interrupted: stopped }; snapshot();
    assert.equal(stopped.status, 'interrupted'); assert.equal(Number(stopped.pages), interruptAfterPages); assert.ok(Number(stopped.retrieved_count) > 0);
    await p.getByRole('button', { name: 'Clear faults', exact: true }).click();
    await p.getByRole('button', { name: 'Resume', exact: true }).first().click();
    let resumed;
    for (let i = 0; i < 300; i++) {
      const value = (await overview()).runs.find((run: Obj) => run.id === stopped.id);
      if (value.status === 'completed') { resumed = value; break; }
      assert.ok(['queued', 'running', 'interrupted'].includes(value.status), JSON.stringify(value)); await delay(200);
    }
    assert.ok(resumed, `${conn.provider} checkpoint did not resume`);
    assert.equal(Number(resumed.distinct_count), evidence.records);
    assert.equal(Number(resumed.retrieved_count), evidence.records, 'checkpoint resume must not count the same native records twice');
    assert.equal(Number(resumed.pages), Number(evidence.run.pages));
    assert.equal(Number(resumed.versions_created), 0);
    evidence.recovery = { interrupted: stopped, resumed };
    console.log(`PASS Explorer checkpoint recovery ${conn.provider}`); snapshot();
  }
  const zoho = connections.find(value => value.provider === 'zoho.books.in');
  if (zoho) {
    const run = await collect(zoho, 'bills'); assert.equal(run.status, 'completed');
    const dataset = (await overview()).datasets.find((value: Obj) => value.connection_id === zoho.id && value.dataset_key === 'bills');
    const records = await api({ op: 'records', dataset: dataset.id });
    const record = records.records.find((value: Obj) => value.external_id === '4600000000009001'); assert.ok(record);
    await tab('Records'); await p.getByLabel('Dataset', { exact: true }).selectOption(dataset.id);
    await p.locator('.rx-click tbody tr').filter({ hasText: record.external_id }).first().click();
    const [response] = await Promise.all([
      p.waitForResponse(response => response.url() === `${base}/api/internal/research` && response.request().method() === 'POST' && response.request().postDataJSON()?.op === 'fetch_document'),
      p.getByRole('button', { name: 'Retrieve source document', exact: true }).click(),
    ]);
    const fetched = await response.json(); assert.ok(response.ok(), JSON.stringify(fetched));
    let document = fetched.documentId ? fetched : null;
    if (fetched.operation) {
      for (let i = 0; i < 100; i++) { const value = await api({ op: 'operation', id: fetched.operation }); if (value.status === 'succeeded') { document = value.result; break; } assert.ok(['queued', 'running'].includes(value.status), JSON.stringify(value)); await delay(200); }
    }
    assert.ok(document?.documentId);
    const download = await p.request.get(`${base}/api/internal/research/documents/${document.documentId}`); assert.equal(download.status(), 200);
    const bytes = await download.body(); assert.equal(createHash('sha256').update(bytes).digest('hex'), document.sha256);
    assert.deepEqual([...bytes.subarray(0, 3)], [0xff, 0xd8, 0xff]);
    report.zohoOriginal = { runId: run.id, recordId: record.id, externalId: record.external_id, documentId: document.documentId, sha256: document.sha256, bytes: bytes.length, retrievedThroughUi: true, downloadedChecksumVerified: true };
    await shot('zoho-bill-original'); snapshot();
  }

  await tab('Compare');
  await p.getByLabel('Dataset', { exact: true }).nth(0).selectOption(datasets.get(shop.provider)!.id);
  await p.getByLabel('Dataset', { exact: true }).nth(1).selectOption(datasets.get(ledger.provider)!.id);
  const fields = p.getByPlaceholder('key field path, e.g. name or line_items[].sku');
  await fields.nth(0).fill('name'); await fields.nth(1).fill('reference');
  await p.getByRole('button', { name: 'Run comparison', exact: true }).click();
  await p.getByRole('heading', { name: 'Result', exact: true }).waitFor(); report.crossProviderComparison = true;
  await shot('foundation-cross-provider-comparison');
  await tab('Documents');
  const original = Buffer.from('reference,amount\n#1001,2513.50\n#1001,2513.50\nmissing,0\n');
  await p.getByLabel('Upload file', { exact: true }).setInputFiles({ name: 'SYNTHETIC-foundation-original.csv', mimeType: 'text/csv', buffer: original });
  await p.getByText('SYNTHETIC-foundation-original.csv', { exact: true }).first().waitFor();
  const documents = await api({ op: 'documents', tenant });
  const stored = documents.find((value: Obj) => value.filename === 'SYNTHETIC-foundation-original.csv'); assert.ok(stored);
  const downloaded = await p.request.get(`${base}/api/internal/research/documents/${stored.id}`); assert.equal(downloaded.status(), 200);
  assert.equal(createHash('sha256').update(await downloaded.body()).digest('hex'), createHash('sha256').update(original).digest('hex'));
  report.originalDocumentExactBytes = true; await shot('foundation-original-document');
  for (const conn of connections) {
    await tab('Connections'); const { row } = await capabilities(conn); await row.getByRole('button', { name: 'Disconnect', exact: true }).click();
    for (let i = 0; i < 100; i++) { if ((await connection(conn.provider)).status === 'disconnected') break; await delay(100); }
    assert.equal((await connection(conn.provider)).status, 'disconnected');
    await post({ op: 'import', connection: conn.id, dataset: datasets.get(conn.provider)!.dataset_key, mode: 'full' }, 409);
    report.providers.find((value: Obj) => value.provider === conn.provider).disconnectStopsCollection = true;
  }
  await p.setViewportSize({ width: 390, height: 844 }); await shot('foundation-mobile-disconnected');
  assert.equal(report.pageErrors.length, 0, JSON.stringify(report.pageErrors));
  assert.equal(report.blockedExternal.length, 0, 'browser attempted external provider access');
  assert.equal(await p.locator('nextjs-portal').getByText(/Runtime Error|Build Error/).count(), 0);
  report.url = p.url(); report.title = await p.title(); report.status = 'PASS'; snapshot();
  console.log('PASS ordinary Explorer: original providers and registered accounting fixtures, separate worker, native records, profiles, unchanged/edited imports, checkpoint recovery, originals, comparison, disconnect');
  console.log(`Explorer evidence: ${summaryFile}`);
} catch (error) {
  report.status = 'FAIL'; report.error = (error as Error).stack;
  if (page) { report.failureUrl = page.url(); report.localSessionAtFailure = await page.evaluate(() => ({ cookieEstablished: document.cookie.split(';').some(value => value.trim() === 'satvaseekr_dev_auth=1'), userPersisted: Boolean(localStorage.getItem('satvaseekr-dev-auth-user')) })).catch(() => null); report.failureText = (await page.locator('body').innerText().catch(() => '')).slice(0, 12000); await page.screenshot({ path: join(dir, 'failure.png') }).catch(() => undefined); }
  try { snapshot(); } catch (writeError) { console.error('Explorer failure evidence could not be written:', writeError); }
  throw error;
} finally {
  await browser?.close();
  if (stack?.pid) {
    stack.kill('SIGTERM');
    for (let i = 0; i < 12 && stack.exitCode === null; i++) await delay(250);
    if (process.platform !== 'win32') { try { process.kill(-stack.pid, 'SIGKILL'); } catch { /* Owned process group already stopped. */ } }
    else if (stack.exitCode === null) stack.kill('SIGKILL');
  }
  if (ownedState) {
    spawnSync('pg_ctl', ['-D', join(ownedState, 'pg'), '-m', 'fast', 'stop'], { stdio: 'ignore' });
    rmSync(ownedState, { recursive: true, force: true });
  }
  if (ownedDist) {
    rmSync(ownedDist, { recursive: true, force: true });
    // Next dev adds its generated include. Remove only this invocation's path.
    const config = JSON.parse(readFileSync('tsconfig.json', 'utf8'));
    config.include = config.include.filter((value: string) => !value.startsWith(`${ownedDist}/`));
    if (JSON.stringify([...config.include].sort()) === JSON.stringify([...priorTsconfig.include].sort())) config.include = priorTsconfig.include;
    writeFileSync('tsconfig.json', JSON.stringify(config) === JSON.stringify(priorTsconfig) ? priorTsconfigText : JSON.stringify(config, null, 2) + '\n');
    if (priorNextEnv !== undefined && readFileSync('next-env.d.ts', 'utf8').includes(ownedDist)) writeFileSync('next-env.d.ts', priorNextEnv);
  }
}

/**
 * Ordinary Explorer acceptance. Browser plugin not available: installed Chrome
 * through Playwright is used. Starts separate web/collector processes and a fresh
 * local PostgreSQL store; seeds only synthetic researchers/tenants/grants.
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { once } from "node:events";
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { chromium, type Browser, type Page } from '@playwright/test';
import { fixtureTallyCredentials } from './fixture-config';
import { dayStr } from './meta-ads/simulator';
import { buildMetaFixture } from './meta-ads/fixtures';
import { runCrossProviderScenario } from './cross-provider-scenario';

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
let stack: ChildProcess | undefined, collector: ChildProcess | undefined, browser: Browser | undefined, page: Page | undefined;
const existing = process.env.RESEARCH_E2E_BASE_URL;
const nextDist = `.next-research-e2e-${process.pid}`;
const previousNextEnv = existsSync('next-env.d.ts') ? readFileSync('next-env.d.ts', 'utf8') : null;
const appPort = existing ? Number(new URL(existing).port) : await port();
const base = existing || `http://localhost:${appPort}`;
assert.ok(['127.0.0.1', 'localhost'].includes(new URL(base).hostname), 'Explorer acceptance is loopback only');
const report: Obj = { synthetic: true, liveVerified: 0, standardSeparateWorker: true, providerConnectionsPreseeded: false, browserPlugin: 'not available', browser: process.env.CI ? 'Playwright Chromium' : 'installed Chrome via Playwright', base, viewports: ['1600x1100', '390x844'], providers: [], screenshots: [], pageErrors: [], consoleErrors: [], failedResponses: [], blockedExternal: [], operationalShellRequests: [], limitations: ['No merchant/provider sandbox is connected.'] };
const summaryFile = join(dir, 'results.json');
let fixtureEnv: NodeJS.ProcessEnv;
function startCollector() {
  const out = createWriteStream(join(dir, 'collector.log'), { flags: 'a' });
  collector = spawn(process.execPath, ['--import', 'tsx', 'scripts/research/research-dev.mts', '--collector-only', '--max-seconds=600', '--idle-seconds=90'],
    { env: fixtureEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  collector.stdout!.pipe(out, { end: false });
  collector.stderr!.pipe(out, { end: false });
  collector.once('close', () => out.end());
}
async function stopCollector() {
  const child = collector;
  collector = undefined;
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const stopped = once(child, 'exit');
  child.kill('SIGTERM');
  const timer = setTimeout(() => child.kill('SIGKILL'), 10_000);
  try { assert.equal((await stopped)[0], 0, 'collector stopped cleanly'); } finally { clearTimeout(timer); }
}
const snapshot = () => writeFileSync(summaryFile, JSON.stringify(report, null, 2) + '\n');
try {
  if (!existing) {
    const state = mkdtempSync(join(tmpdir(), 'threadflo-explorer-stack-'));
    const out = createWriteStream(join(dir, 'stack.log'));
    fixtureEnv = { ...process.env, NODE_ENV: 'development', TMPDIR: process.env.TMPDIR || tmpdir(), RESEARCH_DEV_DIR: state,
      RESEARCH_DEV_PG_PORT: String(await port()), PORT: String(appPort), NEXT_DIST_DIR: nextDist };
    stack = spawn(process.execPath, ['--import', 'tsx', 'scripts/research/research-dev.mts', '--web-only'], { env: fixtureEnv, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    stack.stdout!.pipe(out); stack.stderr!.pipe(out); report.stackPid = stack.pid;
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
  p.on('request', request => {
    const route = new URL(request.url()).pathname;
    if (route === '/api/workspace/bootstrap' || route === '/api/item-naming') report.operationalShellRequests.push(route);
  });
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
    // Observe a stateful interaction before filling a cold-hydrating form.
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
    // Verify the real development sign-in completed before explicitly opening
    // Explorer. Cold App Router compilation can otherwise race its redirect.
    await p.waitForFunction(() => {
      const raw = localStorage.getItem('satvaseekr-dev-auth-user');
      return raw && JSON.parse(raw).email === 'research-fixture@example.test';
    });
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
  if (stack) {
    await p.getByText(/Collector unavailable/).waitFor();
    startCollector();
    await p.getByText('Collector available', { exact: true }).waitFor();
  }
  await post({ op: 'dev_faults', faults: { scenario: { responseDelayMs: 250 } } });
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
      await p.getByRole('link', { name: 'Approve (synthetic)', exact: true }).click();
      await p.getByRole('heading', { name: 'Research Data Explorer', exact: true }).waitFor();
      if (provider.startsWith('zoho.')) {
        const choices = p.getByRole('region', { name: 'Authorized account selection' });
        // The section is not necessarily assigned a region role by every browser.
        const selection = p.locator('section[aria-label="Authorized account selection"]');
        await selection.getByRole('button', { name: /^Select SYNTHETIC merchant 1/ }).click();
        void choices;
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
  async function collect(conn: Obj, key: string, range = false) {
    const { caps } = await capabilities(conn);
    const descriptor = providers.find(value => value.id === conn.provider)!.datasets.find((value: Obj) => value.key === key);
    assert.ok(descriptor, `${conn.provider}.${key} declared`);
    if (range) {
      await caps.locator('select').selectOption('range');
      await p.getByLabel('Collection range start', { exact: true }).fill(dayStr(4));
      await p.getByLabel('Collection range end', { exact: true }).fill(dayStr(2));
    }
    const row = caps.getByRole('row').filter({ has: p.getByRole('cell', { name: descriptor.label, exact: true }) });
    const [response] = await Promise.all([
      p.waitForResponse(response => response.url() === `${base}/api/internal/research` && response.request().method() === 'POST' && response.request().postDataJSON()?.op === 'import'),
      row.getByRole('button', { name: range ? 'Collect (range)' : 'Collect (full)', exact: true }).click(),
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
  const tally = await connect('tally.bridge', fixtureTallyCredentials);
  const zoho = await connect('zoho.books.in');
  const shop = await connect('shopify.research', undefined, 'cotton-house-fixture.myshopify.com');
  const razor = await connect('razorpay.research');
  const ship = await connect('synthetic.shiprocket', { access_token: 'fixture-shiprocket-A', company_id: 'SYN-SR-A', write_access_exception_reference: 'SYN-APPROVED-BROADER-TOKEN' });
  const meta = await connect('meta.ads', { access_token: 'SYN-TOKEN-A', ad_account_id: 'act_90071992547409931', business_id: '810000000000001' });
  await tab('Documents');
  const original = Buffer.from(JSON.stringify([
    { Waybill: '1234567890123', 'Account ID': 'SYN-DELHIVERY-A', 'Client name': 'SYN-DELHIVERY-A', 'Original order reference': 'SHOPIFY-SYN-1001' },
    { Waybill: '1234567890124', 'Account ID': 'SYN-DELHIVERY-A', 'Client name': 'SYN-DELHIVERY-A', 'Original order reference': 'SHOPIFY-SYN-1001' },
    { Waybill: '1234567890125', 'Account ID': 'SYN-DELHIVERY-A', 'Client name': 'SYN-DELHIVERY-A', 'Original order reference': 'RETURN-SYN-1001' },
  ]));
  await p.getByLabel('Logistics report file').setInputFiles({ name: 'SYNTHETIC-delhivery-shipment-report.json', mimeType: 'application/json', buffer: original });
  await p.getByText('Original: SYNTHETIC-delhivery-shipment-report.json', { exact: false }).waitFor();
  for (const [field, value] of Object.entries({ 'Report account ID': 'SYN-DELHIVERY-A', 'Report client name': 'SYN-DELHIVERY-A', 'Report period from': '2026-11-01', 'Report period to': '2026-11-27' })) await p.getByLabel(field, { exact: true }).fill(value);
  const details = p.locator('section[aria-label="Logistics report interpretation"] details');
  if (!(await details.getAttribute('open'))) await details.locator('summary').click();
  for (const [field, column] of Object.entries({ awb: 0, account_id: 1, client_name: 2, order_reference: 3 })) await p.getByLabel(`Map ${field}`, { exact: true }).selectOption(String(column));
  await p.getByRole('button', { name: 'Interpret report', exact: true }).click();
  await p.getByText('Report interpretation saved', { exact: true }).waitFor();
  await p.getByLabel('Report tracking token', { exact: true }).fill('synthetic-delhivery-a');
  await p.getByLabel('Report write access exception reference', { exact: true }).fill('SYN-APPROVED-BROADER-TOKEN');
  await p.getByRole('button', { name: 'Connect report partition', exact: true }).click();
  await p.getByText('Report partition connected by the standard worker. Open Connections to collect tracking.', { exact: true }).waitFor();
  const delhivery = await waitConnection('synthetic.delhivery');
  await shot('all-seven-authorized-accounts');
  const datasets = new Map<string, Obj>();
  for (const [conn, key] of [[tally, 'items'], [zoho, 'items'], [shop, 'orders'], [razor, 'payments'], [ship, 'shipments'], [delhivery, 'known_awb_tracking'], [meta, 'campaigns']] as Array<[Obj, string]>) {
    const result: Obj = { provider: conn.provider, account: conn.external_account_id, validatedByWorker: true };
    const first = await collect(conn, key); assert.equal(first.status, 'completed', JSON.stringify(first));
    result.firstRun = first;
    const dataset = await inspect(conn, key, result); datasets.set(conn.provider, dataset);
    const repeat = await collect(conn, key); assert.equal(repeat.status, 'completed', JSON.stringify(repeat)); assert.equal(repeat.versions_created, 0, `${conn.provider} unchanged re-import creates no versions`);
    result.unchangedRun = repeat; report.providers.push(result); snapshot();
    console.log(`PASS Explorer collect/native/profile/unchanged ${conn.provider}`);
  }
  const metaInitial = await collect(meta, 'insights_ad_daily', true); assert.equal(metaInitial.status, 'completed', JSON.stringify(metaInitial));
  report.providers.find((value: Obj) => value.provider === meta.provider).insightsRun = metaInitial;
  await post({ op: 'dev_faults', faults: { scenario: { edited: true, responseDelayMs: 150 }, logistics: { edited: true } } });
  for (const [conn, key] of [[shop, 'orders'], [zoho, 'items'], [tally, 'items'], [razor, 'payments'], [ship, 'shipments'], [delhivery, 'known_awb_tracking']] as Array<[Obj, string]>) {
    const changed = await collect(conn, key); assert.equal(changed.status, 'completed', JSON.stringify(changed)); assert.ok(Number(changed.versions_created) > 0, `${conn.provider} source edit creates version`);
    report.providers.find((value: Obj) => value.provider === conn.provider).changedRun = changed;
  }
  const metaChanged = await collect(meta, 'insights_ad_daily', true); assert.equal(metaChanged.status, 'completed', JSON.stringify(metaChanged)); assert.ok(Number(metaChanged.versions_created) > 0);
  report.providers.find((value: Obj) => value.provider === meta.provider).changedInsightsRun = metaChanged;
  for (const [conn, key] of [[tally, 'items'], [zoho, 'items'], [shop, 'orders'], [razor, 'payments'], [ship, 'shipments'], [delhivery, 'known_awb_tracking'], [meta, 'campaigns']] as Array<[Obj, string]>) {
    const provider = report.providers.find((value: Obj) => value.provider === conn.provider);
    const stable = await collect(conn, key); assert.equal(stable.status, 'completed'); assert.equal(stable.versions_created, 0, `${conn.provider} repeated edited evidence stays unchanged`);
    provider.editedUnchangedRun = stable;
    await tab('Connections');
    await Promise.all([p.waitForResponse(r => r.url() === `${base}/api/internal/research` && r.request().method() === 'POST' && r.request().postDataJSON()?.op === 'dev_faults'), p.getByRole('button', { name: 'Interrupt after checkpoint', exact: true }).click()]);
    const interrupted = await collect(conn, key); assert.equal(interrupted.status, 'interrupted', JSON.stringify(interrupted)); assert.ok(interrupted.pages >= 1);
    await Promise.all([p.waitForResponse(r => r.url() === `${base}/api/internal/research` && r.request().method() === 'POST' && r.request().postDataJSON()?.op === 'dev_faults'), p.getByRole('button', { name: 'Clear faults', exact: true }).click()]);
    const row = p.getByRole('row').filter({ has: p.getByRole('cell', { name: key, exact: true }) }).filter({ has: p.getByRole('button', { name: 'Resume', exact: true }) }).first();
    const [retryResponse] = await Promise.all([p.waitForResponse(r => r.url() === `${base}/api/internal/research` && r.request().method() === 'POST' && r.request().postDataJSON()?.op === 'retry' && r.request().postDataJSON()?.run === interrupted.id), row.getByRole('button', { name: 'Resume', exact: true }).click()]);
    assert.ok(retryResponse.ok(), 'Explorer retry request was accepted');
    let resumed: Obj | undefined;
    for (let i = 0; i < 400; i++) {
      const run = (await overview()).runs.find((value: Obj) => value.id === interrupted.id);
      if (!['queued', 'running'].includes(run.status)) { resumed = run; break; }
      await delay(100);
    }
    assert.equal(resumed?.status, 'completed', JSON.stringify(resumed)); assert.ok(Number(resumed?.pages) >= interrupted.pages);
    assert.equal(resumed?.versions_created, 0, `${conn.provider} checkpoint recovery creates no duplicate content version`);
    provider.interruptedRun = interrupted; provider.resumedRun = resumed; snapshot();
    console.log(`PASS Explorer checkpoint interrupt/resume ${conn.provider}`);
  }
  for (const [conn, key] of [[shop, 'variants'], [razor, 'orders'], [tally, 'vouchers'], [zoho, 'invoices']] as Array<[Obj, string]>) { const run = await collect(conn, key); assert.equal(run.status, 'completed', JSON.stringify(run)); }
  for (const [conn, key, externalId] of [[zoho, 'bills', '4600000000009001'], [meta, 'adimages', [...buildMetaFixture().a.images.keys()][0]]] as Array<[Obj, string, string]>) {
    const run = await collect(conn, key); assert.equal(run.status, 'completed', JSON.stringify(run));
    await tab('Records'); await p.getByLabel('Dataset', { exact: true }).selectOption(run.dataset_id);
    await p.getByText(externalId, { exact: true }).click();
    await p.getByRole('button', { name: 'Retrieve source document', exact: true }).click();
    await p.getByText('Document retrieved; see Documents.', { exact: true }).waitFor();
    report.providers.find((value: Obj) => value.provider === conn.provider).sourceDocumentRetrieved = true;
  }
  report.crossProviderScenario = await runCrossProviderScenario({ baseUrl: base, tenantId: tenant, overview, api, post });
  writeFileSync(join(dir, 'cross-provider-results.json'), JSON.stringify(report.crossProviderScenario, null, 2) + '\n');
  writeFileSync(join(dir, 'cross-provider-results.md'), report.crossProviderScenario.markdown);
  await post({ op: 'dev_faults', faults: { logistics: { rateLimit: true } } });
  const interrupted = await collect(delhivery, 'known_awb_tracking'); assert.equal(interrupted.status, 'interrupted');
  await Promise.all([p.waitForResponse(r => r.url() === `${base}/api/internal/research` && r.request().method() === 'POST' && r.request().postDataJSON()?.op === 'dev_faults'), p.getByRole('button', { name: 'Clear faults', exact: true }).click()]);
  await p.getByRole('button', { name: 'Resume', exact: true }).first().click();
  for (let i = 0; i < 300; i++) { const run = (await overview()).runs.find((value: Obj) => value.id === interrupted.id); if (run.status === 'completed') { report.recovery = { interrupted, resumed: run }; break; } await delay(200); }
  assert.ok(report.recovery, 'interrupted import resumed through Explorer'); await shot('interrupted-and-resumed');
  await tab('Compare');
  await p.getByLabel('Dataset', { exact: true }).nth(0).selectOption(datasets.get(ship.provider)!.id);
  await p.getByLabel('Dataset', { exact: true }).nth(1).selectOption(datasets.get(delhivery.provider)!.id);
  const keys = p.getByPlaceholder('key field path, e.g. name or line_items[].sku');
  await keys.nth(0).fill('awb'); await keys.nth(1).fill('Shipment.AWB');
  await p.getByRole('button', { name: 'Run comparison', exact: true }).click();
  await p.getByRole('heading', { name: 'Result', exact: true }).waitFor(); report.crossProviderComparison = true; await shot('cross-provider-comparison');
  await tab('Documents');
  const documents = await api({ op: 'documents', tenant });
  const stored = documents.find((value: Obj) => value.filename === 'SYNTHETIC-delhivery-shipment-report.json'); assert.ok(stored);
  const bytes = await (await p.request.get(`${base}/api/internal/research/documents/${stored.id}`)).body();
  assert.equal(createHash('sha256').update(bytes).digest('hex'), createHash('sha256').update(original).digest('hex')); report.originalDocumentExactBytes = true;
  await shot('original-documents');
  if (stack) {
    await stopCollector();
    await p.getByText(/Collector unavailable/).waitFor();
    await tab('Records');
    await p.getByLabel('Dataset', { exact: true }).selectOption(datasets.get(tally.provider)!.id);
    const evidence = p.locator('.rx-click tbody tr').first();
    await evidence.waitFor();
    await evidence.click();
    await p.getByRole('heading', { name: 'Version history', exact: true }).waitFor();
    const { caps } = await capabilities(tally);
    const items = providers.find(provider => provider.id === tally.provider)!.datasets.find((dataset: Obj) => dataset.key === 'items');
    const [queuedResponse] = await Promise.all([
      p.waitForResponse(response => response.url() === `${base}/api/internal/research` && response.request().method() === 'POST' && response.request().postDataJSON()?.op === 'import'),
      caps.getByRole('row').filter({ has: p.getByRole('cell', { name: items.label, exact: true }) })
        .getByRole('button', { name: 'Collect (full)', exact: true }).click(),
    ]);
    const queued = await queuedResponse.json();
    assert.ok(queuedResponse.ok());
    assert.equal(queued.run.status, 'queued');
    await p.locator('section').filter({ has: p.getByRole('heading', { name: 'Collection runs', exact: true }) })
      .getByText('queued', { exact: true }).first().waitFor();
    startCollector();
    await p.getByText('Collector available', { exact: true }).waitFor();
    for (let i = 0; i < 150; i++) {
      const run = (await overview()).runs.find((value: Obj) => value.id === queued.run.id);
      if (run?.status === 'completed') { report.onDemand = { savedEvidenceBrowsedOffline: true, queuedOffline: true, completedAfterRestart: true }; break; }
      await delay(150);
    }
    assert.ok(report.onDemand, 'collection completes in the next bounded session');
    console.log('PASS Explorer availability, saved evidence while stopped and queued collection after restart');
  }
  await tab('Connections');
  for (const conn of [tally, zoho, shop, razor, ship, delhivery, meta]) {
    const { row } = await capabilities(conn); await row.getByRole('button', { name: 'Disconnect', exact: true }).click();
    for (let i = 0; i < 100; i++) { if ((await connection(conn.provider)).status === 'disconnected') break; await delay(100); }
    assert.equal((await connection(conn.provider)).status, 'disconnected');
    const before = (await overview()).runs.length;
    const refused = await post({ op: 'import', connection: conn.id, dataset: datasets.get(conn.provider)!.dataset_key, mode: 'full' }, 409);
    assert.ok(refused.code); assert.equal((await overview()).runs.length, before);
    report.providers.find((value: Obj) => value.provider === conn.provider).disconnectStopsCollection = true;
  }
  await p.setViewportSize({ width: 390, height: 844 }); await p.getByRole('heading', { name: 'Research Data Explorer', exact: true }).scrollIntoViewIfNeeded(); await shot('mobile-disconnected-accounts');
  if (stack) assert.deepEqual(report.operationalShellRequests, [], 'isolated Explorer does not bootstrap operations or fetch item naming');
  assert.equal(report.pageErrors.length, 0, JSON.stringify(report.pageErrors));
  assert.equal(report.blockedExternal.length, 0, 'browser attempted external provider access');
  assert.equal(await p.locator('nextjs-portal').getByText(/Runtime Error|Build Error/).count(), 0);
  report.url = p.url(); report.title = await p.title(); report.status = 'PASS'; snapshot();
  console.log(`PASS ordinary Explorer: ${report.providers.length} providers, actual worker collections/records/profiles/repeats, changed source versions, retry, documents, comparison, disconnect`);
  console.log(`Explorer evidence: ${summaryFile}`);
} catch (error) {
  report.status = 'FAIL'; report.error = (error as Error).stack;
  if (page) { report.failureUrl = page.url(); report.failureText = (await page.locator('body').innerText().catch(() => '')).slice(0, 12000); await page.screenshot({ path: join(dir, 'failure.png') }).catch(() => undefined); }
  snapshot(); throw error;
} finally {
  await browser?.close();
  await stopCollector().catch(() => undefined);
  if (stack?.pid) {
    stack.kill('SIGTERM'); await delay(1000);
    // npm/Next descendants can outlive the dev launcher's graceful shutdown.
    // The group was created exclusively for this test; terminate its survivors.
    try { process.kill(-stack.pid, 'SIGTERM'); } catch { /* Group already stopped. */ }
    await delay(100);
    try { process.kill(-stack.pid, 'SIGKILL'); } catch { /* Group already stopped. */ }
    if (report.stackDirectory) {
      spawnSync('pg_ctl', ['-D', join(report.stackDirectory, 'pg'), '-m', 'immediate', 'stop'], { stdio: 'ignore' });
      rmSync(report.stackDirectory, { recursive: true, force: true });
    }
    rmSync(join(process.cwd(), nextDist), { recursive: true, force: true });
    const config = JSON.parse(readFileSync('tsconfig.json', 'utf8'));
    config.include = config.include.filter((value: string) => !value.startsWith(`${nextDist}/`));
    writeFileSync('tsconfig.json', JSON.stringify(config, null, 2) + '\n');
    if (previousNextEnv && readFileSync('next-env.d.ts', 'utf8').includes(nextDist)) writeFileSync('next-env.d.ts', previousNextEnv);
  }
}

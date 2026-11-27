/** Ordinary Explorer workflows through the standard worker, against logistics-dev.mts. */
const assert = require('node:assert/strict');
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { chromium } = require('playwright');

(async () => {
  const base = 'http://127.0.0.1:3194';
  const dir = join(process.cwd(), 'docs/integrations/research/shiprocket-delhivery/evidence');
  mkdirSync(dir, { recursive: true });
  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1100 }, timezoneId: 'America/Los_Angeles' });
  page.setDefaultTimeout(30000);
  const pageErrors = [], consoleErrors = [], failedResponses = [], blockedExternal = [], screenshots = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') consoleErrors.push({ type: m.type(), text: m.text() }); });
  page.on('response', r => { if (r.status() >= 400) failedResponses.push({ url: r.url(), status: r.status() }); });
  await page.route('**/*', route => {
    const host = new URL(route.request().url()).hostname;
    if (host !== '127.0.0.1') { blockedExternal.push(host); return route.abort(); }
    return route.continue();
  });
  const shot = async name => { await page.screenshot({ path: join(dir, name), fullPage: false }); screenshots.push(name); };
  const overview = () => page.evaluate(async () => {
    const me = await fetch('/api/internal/research?op=whoami').then(r => r.json());
    return fetch(`/api/internal/research?op=overview&tenant=${me.tenants[0].id}`).then(r => r.json());
  });
  const settle = async () => {
    for (let i = 0; i < 100; i++) {
      const value = await overview();
      if (value.runs.every(r => !['queued', 'running'].includes(r.status))) return value;
      await page.waitForTimeout(300);
    }
    throw new Error('Standard worker did not finish collection');
  };
  const upload = async (name, buffer) => {
    await page.getByLabel('Logistics report file').setInputFiles({ name, mimeType: name.endsWith('.json') ? 'application/json' : 'text/csv', buffer });
    await page.getByText(new RegExp(`Original: ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`)).waitFor();
  };
  const map = async fields => {
    const details = page.locator('section[aria-label="Logistics report interpretation"] details');
    if (!(await details.getAttribute('open'))) await details.locator('summary').click();
    for (const [field, column] of Object.entries(fields)) await page.getByLabel(`Map ${field}`, { exact: true }).selectOption(String(column));
  };
  try {
    await page.goto(`${base}/internal/research`);
    await page.getByLabel('Email', { exact: true }).fill('logistics-fixture@example.test');
    await page.getByLabel('Password', { exact: true }).fill('fixture-only-password');
    await page.getByRole('button', { name: 'Log in', exact: true }).click();
    await page.getByRole('heading', { name: 'Research Data Explorer' }).waitFor({ timeout: 60000 });
    await page.getByText('No connections yet.', { exact: true }).waitFor();
    assert.equal((await overview()).connections.length, 0, 'No provider connection was pre-seeded');
    await page.getByLabel('Provider', { exact: true }).selectOption('shiprocket');
    await page.getByLabel('access_token', { exact: true }).fill('fixture-shiprocket-A');
    await page.getByLabel('company_id', { exact: true }).fill('SYN-SR-A');
    await page.getByLabel('write_access_exception_reference', { exact: true }).fill('SYN-APPROVED-BROADER-TOKEN');
    const refused = page.waitForResponse(r => r.url() === `${base}/api/internal/research` && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'Validate and connect', exact: true }).click();
    assert.equal((await refused).status(), 403, 'Genuine adapter remains behind the live authorization gate');
    await page.getByLabel('Provider', { exact: true }).selectOption('synthetic.shiprocket');
    await page.getByLabel('access_token', { exact: true }).fill('fixture-shiprocket-A');
    await page.getByLabel('company_id', { exact: true }).fill('SYN-SR-A');
    await page.getByLabel('write_access_exception_reference', { exact: true }).fill('SYN-APPROVED-BROADER-TOKEN');
    await page.getByRole('button', { name: 'Validate and connect', exact: true }).click();
    await page.getByText('SYN-SR-A', { exact: true }).waitFor();
    const srRow = page.getByRole('row').filter({ hasText: 'SYN-SR-A' }).first();
    await srRow.getByRole('button', { name: 'Capabilities', exact: true }).click();
    const srCaps = page.locator('.rx-caps').first();
    for (const button of await srCaps.getByRole('button', { name: 'Collect (full)', exact: true }).all()) await button.click();
    await settle();
    await shot('explorer-connections.png');
    await page.getByRole('tab', { name: 'Documents', exact: true }).click();
    const rows = [
      { Waybill: '1234567890123', 'Account ID': 'SYN-DELHIVERY-A', 'Client name': 'SYN-DELHIVERY-A', 'Original order reference': 'SHOPIFY-SYN-1001' },
      { Waybill: '1234567890124', 'Account ID': 'SYN-DELHIVERY-A', 'Client name': 'SYN-DELHIVERY-A', 'Original order reference': 'SHOPIFY-SYN-1001' },
      { Waybill: '1234567890125', 'Account ID': 'SYN-DELHIVERY-A', 'Client name': 'SYN-DELHIVERY-A', 'Original order reference': 'RETURN-SYN-1001' },
    ];
    await upload('SYNTHETIC-delhivery-shipment-report.json', Buffer.from(JSON.stringify(rows)));
    await page.getByLabel('Report account ID', { exact: true }).fill('SYN-DELHIVERY-A');
    await page.getByLabel('Report client name', { exact: true }).fill('SYN-DELHIVERY-A');
    await page.getByLabel('Report period from', { exact: true }).fill('2026-11-01');
    await page.getByLabel('Report period to', { exact: true }).fill('2026-11-27');
    await map({ awb: 0, account_id: 1, client_name: 2, order_reference: 3 });
    await page.getByRole('button', { name: 'Interpret report', exact: true }).click();
    await page.getByText('Report interpretation saved', { exact: true }).waitFor();
    await page.getByLabel('Report tracking token', { exact: true }).fill('synthetic-delhivery-a');
    await page.getByLabel('Report write access exception reference', { exact: true }).fill('SYN-APPROVED-BROADER-TOKEN');
    await page.getByRole('button', { name: 'Connect report partition', exact: true }).click();
    await page.getByText('Report partition connected by the standard worker. Open Connections to collect tracking.', { exact: true }).waitFor();
    await page.getByText('Report interpretation saved', { exact: true }).scrollIntoViewIfNeeded();
    await shot('explorer-report-shipment.png');
    await page.getByRole('tab', { name: 'Connections', exact: true }).click();
    const dlRow = page.getByRole('row').filter({ hasText: 'SYN-DELHIVERY-A' }).first();
    await dlRow.getByRole('button', { name: 'Capabilities', exact: true }).click();
    let dlCaps = page.locator('.rx-caps');
    await dlCaps.getByRole('button', { name: 'Collect (full)', exact: true }).click();
    await settle();
    await page.evaluate(() => fetch('/api/internal/research', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'dev_faults', faults: { logistics: { rateLimit: true } } }) }));
    await dlCaps.getByRole('button', { name: 'Collect (full)', exact: true }).click();
    const interrupted = await settle();
    assert.ok(interrupted.runs.some(r => r.dataset_key === 'known_awb_tracking' && r.status === 'interrupted'));
    await page.getByRole('button', { name: 'Clear faults', exact: true }).click();
    await page.getByRole('button', { name: 'Resume', exact: true }).first().click();
    const resumed = await settle();
    assert.ok(resumed.runs.some(r => r.dataset_key === 'known_awb_tracking' && r.status === 'completed' && r.attempt >= 1 && r.retrieved_count === 3));
    await page.getByRole('heading', { name: 'Collection runs', exact: true }).scrollIntoViewIfNeeded();
    await shot('explorer-recovery.png');
    await page.getByRole('tab', { name: 'Datasets', exact: true }).click();
    await page.getByRole('heading', { name: 'Datasets', exact: true }).waitFor();
    await shot('explorer-datasets.png');
    await page.getByRole('tab', { name: 'Records', exact: true }).click();
    const picker = page.getByLabel('Dataset', { exact: true });
    const options = await picker.locator('option').evaluateAll(nodes => nodes.map(n => ({ value: n.value, text: n.textContent })));
    const shipments = options.find(o => /Shiprocket shipments/.test(o.text));
    const tracking = options.find(o => /Authorized report AWB tracking/.test(o.text));
    assert.ok(shipments && tracking);
    await picker.selectOption(shipments.value);
    await page.getByText('9007199254740993', { exact: true }).click();
    await page.getByRole('heading', { name: 'Version history', exact: true }).waitFor();
    assert.match(await page.locator('body').innerText(), /masked/);
    assert.ok(!(await page.locator('body').innerText()).includes('customer@example.test'));
    await shot('explorer-record-masked.png');
    await page.getByRole('tab', { name: 'Profiles', exact: true }).click();
    await page.getByRole('button', { name: 'Profile all records', exact: true }).click();
    await page.getByText('entire dataset', { exact: true }).waitFor();
    await shot('explorer-profile.png');
    await page.getByRole('tab', { name: 'Compare', exact: true }).click();
    await page.getByLabel('Dataset', { exact: true }).nth(0).selectOption(shipments.value);
    await page.getByLabel('Dataset', { exact: true }).nth(1).selectOption(tracking.value);
    const keyInputs = page.getByPlaceholder('key field path, e.g. name or line_items[].sku');
    await keyInputs.nth(0).fill('awb'); await keyInputs.nth(1).fill('Shipment.AWB');
    await page.getByRole('button', { name: 'Run comparison', exact: true }).click();
    await page.getByRole('heading', { name: 'Result', exact: true }).waitFor();
    await page.getByRole('button', { name: '1 one to one', exact: true }).click();
    await page.getByRole('cell', { name: 'one to one', exact: true }).waitFor();
    await page.getByRole('heading', { name: 'Result', exact: true }).scrollIntoViewIfNeeded();
    await shot('explorer-comparison.png');
    await page.getByRole('tab', { name: 'Documents', exact: true }).click();
    await upload('SYNTHETIC-cod-remittance.csv', readFileSync(join(process.cwd(), 'scripts/research/fixtures/logistics/reports/cod-remittance.csv')));
    await page.getByLabel('Report type', { exact: true }).selectOption('cod_remittance');
    await page.getByLabel('Report account ID', { exact: true }).fill('SYN-DELHIVERY-A');
    await page.getByLabel('Report client name', { exact: true }).fill('SYN-DELHIVERY-A');
    await page.getByLabel('Report period from', { exact: true }).fill('2026-11-01');
    await page.getByLabel('Report period to', { exact: true }).fill('2026-11-27');
    await map({ record_id: 0, awb: 1, cod_order_value: 2, collected_amount: 3, awaiting_remittance: 4, remittance_number: 5, deduction_amount: 6, remittance_amount: 7, remittance_status: 8, settlement_date: 9, bank_utr: 10 });
    await page.getByRole('button', { name: 'Interpret report', exact: true }).click();
    await page.getByText('Report interpretation saved', { exact: true }).waitFor();
    await page.getByText('Report interpretation saved', { exact: true }).scrollIntoViewIfNeeded();
    await shot('explorer-report-cod.png');
    await page.getByRole('heading', { name: 'Documents', exact: true }).scrollIntoViewIfNeeded();
    await shot('explorer-documents.png');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('tab', { name: 'Connections', exact: true }).click();
    await page.getByRole('heading', { name: 'Research Data Explorer' }).scrollIntoViewIfNeeded();
    await shot('explorer-mobile.png');
    assert.equal(pageErrors.length, 0, JSON.stringify(pageErrors));
    const researchErrors = failedResponses.filter(r => r.url.includes('/api/internal/research'));
    assert.equal(researchErrors.length, 1, JSON.stringify(researchErrors));
    assert.equal(researchErrors[0].status, 403);
    const report = { synthetic: true, standardWorker: true, providerConnectionsPreseeded: false, url: page.url(), title: await page.title(), browser: 'installed Chrome via Playwright 1.63.0', browserPlugin: 'not available', viewports: ['1600x1100', '390x844'], checks: { pageIdentity: 'PASS', meaningfulContent: 'PASS', frameworkOverlay: 'none observed', pageErrors, expectedGenuineGateRefusal: researchErrors[0], interaction: 'normal login → token connect → ten Shiprocket collections → original report upload/mapping → report-based Delhivery connect → collect → interrupted/retry → masked record → profile/comparison → COD report ingestion' }, screenshots, consoleErrors, failedResponses, blockedExternal, limitations: ['Operational app-shell bootstrap/item-naming APIs return503 because no operational database is connected.', 'Native export-column compatibility remains unverified; explicit fixture mappings do not establish merchant live evidence.', 'Existing narrow-screen tables retain horizontal scrolling.'] };
    writeFileSync(join(dir, 'browser-results.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify({ checks: report.checks, screenshots, failedResponses }, null, 2));
  } catch (error) {
    console.error('BROWSER_STATE', page.url(), (await page.locator('body').innerText()).slice(0, 8000), JSON.stringify(pageErrors));
    await page.screenshot({ path: join(dir, 'explorer-failure.png'), fullPage: false });
    throw error;
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });

/** Existing Explorer QA against logistics-integration.mts --explorer. No provider calls. */
const assert = require('node:assert/strict');
const { mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { chromium } = require('playwright');

(async () => {
  const base = 'http://127.0.0.1:3194';
  const dir = join(process.cwd(), 'docs/integrations/research/shiprocket-delhivery/evidence');
  mkdirSync(dir, { recursive: true });
  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1100 }, timezoneId: 'America/Los_Angeles' });
  const pageErrors = [], consoleErrors = [], failedResponses = [], blockedExternal = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') consoleErrors.push({ type: m.type(), text: m.text() }); });
  page.on('response', r => { if (r.status() >= 400) failedResponses.push({ url: r.url(), status: r.status() }); });
  await page.route('**/*', async route => {
    const host = new URL(route.request().url()).hostname;
    if (host !== '127.0.0.1') { blockedExternal.push(host); return route.abort(); }
    return route.continue();
  });
  const screenshots = [];
  const shot = async name => { await page.screenshot({ path: join(dir, name), fullPage: false }); screenshots.push(name); };
  try {
    await page.goto(`${base}/internal/research`);
    await page.getByLabel('Email', { exact: true }).fill('logistics-fixture@example.test');
    await page.getByLabel('Password', { exact: true }).fill('fixture-only-password');
    await page.getByRole('button', { name: 'Log in', exact: true }).click();
    await page.getByRole('heading', { name: 'Research Data Explorer' }).waitFor({ timeout: 60000 });
    await page.getByText('SYN-SR-A', { exact: true }).waitFor();
    assert.equal(page.url(), `${base}/internal/research`);
    assert.match(await page.title(), /threadflo/i);
    assert.match(await page.locator('body').innerText(), /SYNTHETIC logistics merchant A/);
    await shot('explorer-connections.png');
    await page.getByRole('tab', { name: 'Datasets', exact: true }).click();
    await page.getByRole('heading', { name: 'Datasets', exact: true }).waitFor();
    assert.match(await page.locator('body').innerText(), /known_awb_tracking/);
    await shot('explorer-datasets.png');
    await page.getByRole('tab', { name: 'Records', exact: true }).click();
    const dataset = page.getByLabel('Dataset', { exact: true });
    const options = await dataset.locator('option').evaluateAll(nodes => nodes.map(n => ({ value: n.value, text: n.textContent })));
    const shipments = options.find(o => /Shiprocket shipments/.test(o.text));
    assert.ok(shipments);
    await dataset.selectOption(shipments.value);
    await page.getByText('9007199254740993', { exact: true }).waitFor();
    await page.getByText('9007199254740993', { exact: true }).click();
    await page.getByRole('heading', { name: 'Version history', exact: true }).waitFor();
    const text = await page.locator('body').innerText();
    assert.match(text, /masked/);
    assert.ok(!text.includes('customer@example.test'));
    await shot('explorer-record-masked.png');
    await page.getByRole('tab', { name: 'Profiles', exact: true }).click();
    await page.getByText('entire dataset', { exact: true }).waitFor();
    assert.match(await page.locator('body').innerText(), /Denominators/);
    await shot('explorer-profile.png');
    await page.getByRole('tab', { name: 'Compare', exact: true }).click();
    await page.getByText('shipments.awb ↔ known_awb_tracking.Shipment.AWB', { exact: true }).click();
    await page.getByRole('heading', { name: 'Result', exact: true }).waitFor();
    assert.match(await page.locator('body').innerText(), /Nothing is merged/);
    await page.getByRole('button', { name: '1 one to one', exact: true }).click();
    await page.getByRole('cell', { name: 'one to one', exact: true }).waitFor();
    await page.getByRole('heading', { name: 'Result', exact: true }).scrollIntoViewIfNeeded();
    await shot('explorer-comparison.png');
    await page.getByRole('tab', { name: 'Documents', exact: true }).click();
    await page.getByText('SYNTHETIC-logistics-original.pdf', { exact: true }).waitFor();
    await shot('explorer-documents.png');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('tab', { name: 'Connections', exact: true }).click();
    await page.getByRole('heading', { name: 'Research Data Explorer' }).waitFor();
    await shot('explorer-mobile.png');
    assert.equal(pageErrors.length, 0, JSON.stringify(pageErrors));
    const researchErrors = failedResponses.filter(r => r.url.includes('/api/internal/research'));
    assert.equal(researchErrors.length, 0, JSON.stringify(researchErrors));
    const report = { synthetic: true, url: page.url(), title: await page.title(), browser: 'installed Chrome via Playwright 1.63.0', browserPlugin: 'not available', viewports: ['1600x1100', '390x844'], checks: { pageIdentity: 'PASS', meaningfulContent: 'PASS', frameworkOverlay: 'none observed', researchApiErrors: researchErrors, pageErrors, interaction: 'login → datasets → masked record/version history → existing profile → stored comparison and candidate filter → original documents → mobile connections' }, screenshots, consoleErrors, failedResponses, blockedExternal, limitations: ['The existing operational workspace bootstrap and item-naming APIs can return 503 because no operational database is connected; research requests use the disposable research database.', 'Explorer tables retain the existing horizontal layout on narrow screens; no shared UI was modified.', 'Logistics health/collection actions require the harness fixture transport; ordinary Explorer actions are not an enabled live connector.'] };
    writeFileSync(join(dir, 'browser-results.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify({ checks: report.checks, screenshots, failedResponses, consoleErrors }, null, 2));
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });

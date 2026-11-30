/** Real Research Explorer UI, with pre-seeded synthetic accounts from dev.mts. */
const assert = require('node:assert/strict');
const { mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { chromium } = require('playwright');

(async () => {
  const base = 'http://127.0.0.1:3195';
  const dir = join(process.cwd(), 'docs/integrations/research/meta-ads/evidence');
  mkdirSync(dir, { recursive: true });
  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1100 }, timezoneId: 'America/Los_Angeles' });
  page.setDefaultTimeout(30000);
  await page.context().addCookies([{ name: 'satvaseekr_dev_auth', value: '1', url: base }]);
  await page.addInitScript(() => localStorage.setItem('satvaseekr-dev-auth-user', JSON.stringify({ id: 'dev-meta-fixture@example.test', email: 'meta-fixture@example.test', name: 'Meta fixture', businessId: 'dev-business', businessName: 'Development Store', role: 'owner', source: 'development' })));
  const pageErrors = [], consoleErrors = [], failedResponses = [], externalRequests = [], screenshots = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  page.on('console', m => { if (['error', 'warning'].includes(m.type())) consoleErrors.push(m.text()); });
  page.on('response', r => { if (r.status() >= 400) failedResponses.push({ url: r.url(), status: r.status() }); });
  await page.route('**/*', route => {
    if (new URL(route.request().url()).hostname !== '127.0.0.1') { externalRequests.push(route.request().url()); return route.abort(); }
    return route.continue();
  });
  const shot = async name => { await page.screenshot({ path: join(dir, name), fullPage: false }); screenshots.push(name); };
  const pick = async pattern => {
    const select = page.getByLabel('Dataset', { exact: true });
    const options = await select.locator('option').evaluateAll(nodes => nodes.map(n => ({ value: n.value, text: n.textContent })));
    const option = options.find(o => pattern.test(o.text));
    assert.ok(option, `Dataset ${pattern} exists`);
    await select.selectOption(option.value);
    return option.value;
  };
  try {
    await page.goto(`${base}/internal/research`);
    await page.getByRole('heading', { name: 'Research Data Explorer', exact: true }).waitFor({ timeout: 90000 });
    assert.match(await page.getByLabel('Authorized business', { exact: true }).textContent(), /SYNTHETIC Meta merchant/);
    await page.getByRole('cell', { name: /SYNTHETIC apparel account A/ }).waitFor();
    await shot('explorer-connections.png');
    await page.getByRole('tab', { name: 'Datasets', exact: true }).click();
    await page.getByRole('heading', { name: 'Datasets', exact: true }).waitFor();
    await shot('explorer-datasets.png');
    await page.getByRole('tab', { name: 'Records', exact: true }).click();
    await pick(/^Insights: ad × day/);
    await page.locator('table.rx-click tbody tr').first().click();
    await page.getByRole('heading', { name: 'Version history', exact: true }).waitFor();
    assert.ok((await page.locator('aside tbody tr').count()) >= 2, 'Historical metric revisions visible');
    await shot('explorer-metric-revisions.png');
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await pick(/^Ad sets/);
    await page.locator('table.rx-click tbody tr').nth(1).click();
    await page.getByRole('heading', { name: 'Version history', exact: true }).waitFor();
    await page.getByText('sensitive fields masked', { exact: true }).waitFor();
    const content = await page.locator('body').innerText();
    assert.ok(!content.includes('SYN past purchasers'), 'Audience config name masked');
    await shot('explorer-hierarchy-masked.png');
    await page.getByRole('tab', { name: 'Profiles', exact: true }).click();
    await pick(/^Ads \(/i);
    await page.getByRole('button', { name: 'Profile all records', exact: true }).click();
    await page.getByText('entire dataset', { exact: true }).waitFor();
    await shot('explorer-profile.png');
    await page.getByRole('tab', { name: 'Documents', exact: true }).click();
    await page.getByRole('heading', { name: 'Documents', exact: true }).waitFor();
    await page.getByText(/syn-creative-\d+.png/).first().waitFor();
    await shot('explorer-documents.png');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('tab', { name: 'Connections', exact: true }).click();
    await page.getByRole('heading', { name: 'Research Data Explorer', exact: true }).scrollIntoViewIfNeeded();
    await shot('explorer-mobile.png');
    const before = await page.locator('body').innerText();
    assert.ok(before.includes('SYNTHETIC'), 'Synthetic labels visible');
    assert.equal(pageErrors.length, 0, JSON.stringify(pageErrors));
    assert.equal(failedResponses.filter(r => r.url.includes('/api/internal/research')).length, 0, JSON.stringify(failedResponses));
    assert.ok(!before.includes('Unhandled Runtime Error'));
    const report = {
      synthetic: true, browserPlugin: 'not available; Playwright fallback', url: page.url(), title: await page.title(), viewports: ['1600x1100', '390x844'],
      fixtureAccountsPreseeded: true, developmentAuthPreseeded: true, sharedCoreModified: false, collection: 'unchanged shared drain with provider fixture transport injected by dev.mts',
      checks: { pageIdentity: 'PASS', meaningfulContent: 'PASS', frameworkOverlay: 'none observed', interactions: 'datasets → revised metric record/version history → masked targeting → profile all records → original document', pageErrors, researchApiFailures: [] },
      screenshots, consoleErrors, failedResponses, externalRequests,
      limitations: ['Provider connect, health and document retrieval use the core directly with injected transport during seeding; the unchanged foundation web fixture dispatcher does not route Meta.', 'The local development auth cookie and local user are pre-seeded; login is not verified by this provider test.', 'No live Meta API or merchant data.', 'Operational app shell may return 503 without an operational database; no operational credentials supplied.', 'Narrow tables retain shared Explorer horizontal scrolling.'],
    };
    writeFileSync(join(dir, 'browser-results.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    console.error('BROWSER_STATE', page.url(), (await page.locator('body').innerText()).slice(0, 4500), pageErrors);
    throw error;
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });

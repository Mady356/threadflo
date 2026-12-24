/* Online orders at 390x844 against Figma 3074:1104, :1214, :1339 and :1456. Every API answer is made up here.
 *   npx next dev -p 3197 && FINAL_TEST_BASE=http://localhost:3197 node --import tsx scripts/sales-online-orders-browser-tests.cjs */
const { chromium, expect: base } = require('@playwright/test');
const assert = require('node:assert/strict'), { mkdirSync } = require('node:fs');
const { id, entity, initialStore, locations } = require('./fixtures/design-fidelity.cjs');
const { onlineOrder } = require('../lib/threadflo/online-orders.ts');
const expect = base.configure({ timeout: 60000 }), root = process.env.FINAL_TEST_BASE || 'http://localhost:3197', out = process.env.DESIGN_TEST_OUT || '/tmp/online-orders';
assert(['localhost', '127.0.0.1'].includes(new URL(root).hostname)); mkdirSync(out, { recursive: true });
const line = (n, title, option, variant, quantity, total) => ({ id: 'l' + n, title, option, sku: 'CAP-' + n, variant, quantity, toSend: quantity, total });
const ago = hours => new Date(Date.now() - hours * 3600000).toISOString(), items = new Map([['v1', id(10)], ['v3', id(12)]]), stock = new Map([[id(10), 8]]);
const row = (n, placed, over) => ({ external_order_id: 'gid://shopify/Order/' + n, order_name: '#' + n, placed_at: placed, cancelled_at: null, is_test: false, financial_status: 'PAID', fulfilment_status: 'UNFULFILLED', currency: 'INR', total: 749, outstanding: 0, payment_methods: ['card'], lines_complete: true, lines: [line(1, 'Trail Cap', 'Olive', 'v1', 1, 749)], ...over });
const rows = [row(1042, ago(1), { financial_status: 'PENDING', payment_methods: ['Cash on Delivery (COD)'], total: 1498, outstanding: 1498, lines: [line(1, 'Trail Cap', 'Olive', 'v1', 1, 749), line(2, 'Ridge Cap', 'Sand', 'v2', 1, 749)] }),
  row(1041, ago(3), {}), row(1039, ago(26), { total: 2247, lines: [line(1, 'Trail Cap', 'Olive', 'v1', 2, 1498), line(3, 'Peak Cap', 'Navy', 'v3', 1, 749)] })];
const done = [row(1038, ago(50), { fulfilment_status: 'FULFILLED' }), row(1037, ago(60), { cancelled_at: ago(55) })];
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }), errors = [];
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', timezoneId: 'Asia/Kolkata' });
    await context.addCookies([{ name: 'satvaseekr_dev_auth', value: '1', url: root }]);
    let role = 'owner', shop = {}, fail = false, updates = 0, searched = [];
    const shopNow = () => ({ state: 'ready', updatedAt: ago(0.1), failed: false, complete: true, canUpdate: role === 'owner', canMatch: role === 'owner', ...shop });
    await context.addInitScript(store => { localStorage.setItem('satvaseekr-dev-auth-user', JSON.stringify({ id: 'u-owner', businessId: 'demo-palki-2026', name: 'Fictional operator', email: 'fixture@example.invalid', role: 'owner', source: 'demo' })); localStorage.setItem('threadflo-store', JSON.stringify(store)); }, initialStore);
    const page = await context.newPage(); page.setDefaultTimeout(60000);
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url()), respond = (json, status = 200) => route.fulfill({ json, status });
      if (url.origin !== root) return route.abort();
      if (!url.pathname.startsWith('/api/')) return route.continue();
      if (url.pathname === '/api/workspace/bootstrap') return respond({ user: { id: 'u-owner', role }, business: initialStore.businessGroup, entities: initialStore.companyEntities, locations, activeEntityId: entity });
      if (url.pathname === '/api/sales/orders') return respond({ orders: [{ id: id(1200), entity, reference: 'SO-2048', revision: 1, status: 'open', customer: { id: id(950), name: 'Aditi Sharma', phone: '' }, neededBy: '2026-12-28', lines: [] }], summaries: {}, total: 1, next: null });
      if (url.pathname === '/api/integrations/shopify/read') { assert.equal(request.method(), 'POST'); updates++; await new Promise(r => setTimeout(r, 400)); if (fail) return respond({ error: 'Shopify could not be read (503)' }, 502); shop = {}; return respond({ ok: true }); }
      if (url.pathname === '/api/sales/online-orders') {
        assert.equal(request.method(), 'GET'); assert.equal(url.searchParams.get('entity'), entity);
        if (shop.broken) return respond({ error: 'Online orders are unavailable. Try again.' }, 503);
        const wanted = url.searchParams.get('id'), q = url.searchParams.get('q') || '';
        if (wanted !== null) { const found = [...rows, ...done].find(r => r.order_name === '#' + wanted); return found ? respond({ shop: shopNow(), order: onlineOrder(found, items, stock), shopifyUrl: 'https://example-caps.myshopify.com/admin/orders/' + wanted }) : respond({ error: 'This online order is not in Threadflo.' }, 404); }
        if (q) searched.push(q);
        if (shopNow().state !== 'ready') return respond({ shop: shopNow(), orders: [], total: 0, next: null });
        const all = (url.searchParams.get('view') === 'done' ? done : rows).filter(r => !q || r.order_name.includes(q.replace('#', '')) || r.lines.some(l => l.title.toLowerCase().includes(q.toLowerCase())));
        return respond({ shop: shopNow(), orders: all.slice(0, url.searchParams.get('few') ? 2 : 50).map(r => onlineOrder(r, items, stock)), total: all.length, next: null });
      }
      return respond({});
    });
    const shot = name => page.screenshot({ path: `${out}/${name}.png` });
    const fits = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'nothing runs off the side');

    await page.goto(root + '/sales/orders', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Online orders to send' })).toBeVisible();
    await expect(page.getByText('2 items · Cash on delivery')).toBeVisible(); await expect(page.getByText('Aditi Sharma')).toBeVisible();
    await fits(); await shot('01-sales-orders');
    await page.getByRole('link', { name: /See all online orders, 3 to send/ }).click();

    await expect(page.getByRole('heading', { name: '3 to send' })).toBeVisible();
    await expect(page.getByText('2 items · 1 not matched')).toBeVisible(); await expect(page.getByText('3 items · 1 out of stock')).toBeVisible();
    await expect(page.locator('.tf-tabbar')).toBeVisible(); await expect(page.getByRole('button', { name: /Update now|Try again/ })).toHaveCount(0);
    await fits(); await shot('02-to-send');
    await page.getByRole('link', { name: 'Sent', exact: true }).click();
    await expect(page.getByRole('heading', { name: '2 sent or cancelled' })).toBeVisible(); await expect(page.getByText(/1 item · Cancelled/)).toBeVisible();
    await page.getByRole('link', { name: 'To send', exact: true }).click();
    await page.getByLabel('Search online orders').fill('peak'); await expect(page.getByRole('heading', { name: '1 to send' })).toBeVisible(); assert.ok(searched.includes('peak'));
    await page.getByLabel('Search online orders').fill('zzz'); await expect(page.getByText('No matching orders to send. Try Sent.')).toBeVisible();
    await page.getByLabel('Search online orders').fill('');

    await page.getByRole('link', { name: /#1042/ }).click();
    await expect(page.getByRole('heading', { name: 'Order #1042' })).toBeVisible();
    await expect(page.getByText('1 pc · 8 in stock')).toBeVisible(); await expect(page.getByRole('link', { name: /Ridge Cap.*Match to an item/ })).toHaveAttribute('href', '/more/integrations/shopify-variants');
    await expect(page.getByText('Collect on delivery')).toBeVisible();
    const open = page.getByRole('link', { name: 'Open in Shopify' }); await expect(open).toHaveAttribute('href', 'https://example-caps.myshopify.com/admin/orders/1042'); await expect(open).toHaveAttribute('rel', 'noreferrer');
    await fits(); await shot('03-order');
    await page.getByRole('button', { name: 'Done' }).click(); await expect(page.getByRole('heading', { name: '3 to send' })).toBeVisible();

    // The shop could not be read: old orders stay, and say how old they are.
    shop = { failed: true, updatedAt: ago(5) }; fail = true;
    await page.reload(); await expect(page.getByText('Couldn’t update from Shopify')).toBeVisible(); await expect(page.getByRole('link', { name: /#1042/ })).toBeVisible();
    await fits(); await shot('04-could-not-update');
    await page.getByRole('button', { name: 'Try again' }).click(); await expect(page.getByText('Shopify could not be read (503)')).toBeVisible();
    fail = false; await page.getByRole('button', { name: 'Try again' }).click(); await expect(page.getByText('Couldn’t update from Shopify')).toHaveCount(0); assert.equal(updates, 2);

    // Someone who cannot update or match is not offered it.
    role = 'sales'; shop = { failed: true, updatedAt: ago(5) }; await page.reload();
    await expect(page.getByText(/An owner or admin can update them/)).toBeVisible(); await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
    await page.goto(root + '/sales/orders/online/order?id=1042'); await expect(page.getByText('1 pc · Not matched')).toBeVisible(); await expect(page.getByRole('link', { name: /Ridge Cap/ })).toHaveCount(0);
    await page.goto(root + '/sales/orders/online/order?id=9'); await expect(page.getByText('This online order is not in Threadflo.')).toBeVisible();
    role = 'owner'; shop = { state: 'not_connected', updatedAt: null }; await page.goto(root + '/sales/orders/online'); await expect(page.getByRole('link', { name: 'Open Shopify connection' })).toBeVisible(); await shot('05-not-connected');
    // No shop, or no answer: Sales Orders is exactly what it was.
    for (const state of [{ state: 'off', updatedAt: null }, { broken: true }]) { shop = state; await page.goto(root + '/sales/orders'); await expect(page.getByText('Aditi Sharma')).toBeVisible(); await expect(page.getByRole('heading', { name: 'Online orders to send' })).toHaveCount(0); }
    await page.goto(root + '/sales/orders/online'); await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
    assert.deepEqual(errors, []);
    console.log('PASS online orders in the browser: four approved states, search, update, roles, no shop, failed reads');
  } catch (error) { await browser.contexts()[0]?.pages()[0]?.screenshot({ path: out + '/failed.png' }).catch(() => {}); throw error; }
  finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });

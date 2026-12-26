/* Online orders, stock differences, Shopify connected and checking a day at 390x844 against Figma 3074:1104, :1214, :1339, :1456, :1577 and :1686. Every API answer is made up here.
 *   THREADFLO_SHOPIFY_COMMERCE=1 THREADFLO_SHOPIFY_VARIANT_REVIEW=1 npx next dev -p 3197
 *   FINAL_TEST_BASE=http://localhost:3197 node --import tsx scripts/sales-online-orders-browser-tests.cjs */
const { chromium, expect: base } = require('@playwright/test');
const assert = require('node:assert/strict'), { mkdirSync } = require('node:fs');
const { id, entity, initialStore, locations } = require('./fixtures/design-fidelity.cjs');
const { onlineOrder } = require('../lib/threadflo/online-orders.ts');
const { compareStock } = require('../lib/threadflo/stock-differences.ts');
const { checkDay } = require('../lib/threadflo/order-check.ts');
const expect = base.configure({ timeout: 60000 }), root = process.env.FINAL_TEST_BASE || 'http://localhost:3197', out = process.env.DESIGN_TEST_OUT || '/tmp/online-orders';
assert(['localhost', '127.0.0.1'].includes(new URL(root).hostname)); mkdirSync(out, { recursive: true });
const line = (n, title, option, variant, quantity, total) => ({ id: 'l' + n, title, option, sku: 'CAP-' + n, variant, quantity, toSend: quantity, total });
const ago = hours => new Date(Date.now() - hours * 3600000).toISOString(), items = new Map([['v1', { item: id(10), onSale: true }], ['v2', { item: null, onSale: true }], ['v3', { item: id(12), onSale: true }]]), stock = new Map([[id(10), { pieces: 8, unsure: 0 }], [id(12), { pieces: 0, unsure: 0 }]]);
const row = (n, placed, over) => ({ external_order_id: 'gid://shopify/Order/' + n, order_name: '#' + n, placed_at: placed, cancelled_at: null, gone_at: null, is_test: false, financial_status: 'PAID', fulfilment_status: 'UNFULFILLED', currency: 'INR', total: 749, outstanding: 0, payment_methods: ['card'], lines_complete: true, lines: [line(1, 'Trail Cap', 'Olive', 'v1', 1, 749)], ...over });
const rows = [row(1042, ago(1), { financial_status: 'PENDING', payment_methods: ['Cash on Delivery (COD)'], total: 1498, outstanding: 1498, lines: [line(1, 'Trail Cap', 'Olive', 'v1', 1, 749), line(2, 'Ridge Cap', 'Sand', 'v2', 1, 749)] }),
  row(1041, ago(3), {}), row(1039, ago(26), { total: 2247, lines: [line(1, 'Trail Cap', 'Olive', 'v1', 2, 1498), line(3, 'Peak Cap', 'Navy', 'v3', 1, 749)] })];
const pair = (n, name, threadflo, shopify, waiting = 0) => ({ item: id(n), name, threadflo, unsure: 0, shopify, waiting });
const pairs = [pair(10, 'Trail Cap · Olive', 8, 10), pair(11, 'Trail Cap · Rust', 6, 5), pair(12, 'Ridge Cap · Slate', 0, 3), ...Array.from({ length: 42 }, (_, n) => pair(100 + n, 'Cap ' + n, 4, 3, 1))];
const done = [row(1038, ago(50), { fulfilment_status: 'FULFILLED' }), row(1037, ago(60), { cancelled_at: ago(55) })];
// What Shopify answers for a day: the same orders, but #1042 was paid and one came in after Threadflo last read.
const heldAt = (rows, at) => rows.map(r => ({ ...r, source_updated_at: at })), ours = heldAt(rows.slice(0, 2), ago(3)), news = [{ ...ours[0], source_updated_at: ago(0.05), financial_status: 'PAID', outstanding: 0 }, ours[1], { ...row(1043, ago(0.05), {}), source_updated_at: ago(0.05) }];
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }), errors = [];
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', timezoneId: 'Asia/Kolkata' });
    await context.addCookies([{ name: 'satvaseekr_dev_auth', value: '1', url: root }]);
    let role = 'owner', shop = {}, fail = false, updates = 0, searched = [], connected = {}, matched = pairs, unmatched = 12, theirs = news, copy = ours, days = [], checkFails = null;
    const shopNow = () => ({ state: 'ready', updatedAt: ago(0.1), failed: false, signedOut: false, complete: true, canUpdate: role === 'owner', canMatch: role === 'owner', ...shop });
    await context.addInitScript(store => { localStorage.setItem('satvaseekr-dev-auth-user', JSON.stringify({ id: 'u-owner', businessId: 'demo-palki-2026', name: 'Fictional operator', email: 'fixture@example.invalid', role: 'owner', source: 'demo' })); localStorage.setItem('threadflo-store', JSON.stringify(store)); }, initialStore);
    const page = await context.newPage(); page.setDefaultTimeout(60000);
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url()), respond = (json, status = 200) => route.fulfill({ json, status });
      if (url.origin !== root) return route.abort();
      if (!url.pathname.startsWith('/api/')) return route.continue();
      if (url.pathname === '/api/workspace/bootstrap') return respond({ user: { id: 'u-owner', role }, business: initialStore.businessGroup, entities: initialStore.companyEntities, locations, activeEntityId: entity, flags: { shopOrders: shop.state !== 'off' } });
      if (url.pathname === '/api/sales/orders') return respond({ orders: [{ id: id(1200), entity, reference: 'SO-2048', revision: 1, status: 'open', customer: { id: id(950), name: 'Aditi Sharma', phone: '' }, neededBy: '2026-12-28', lines: [] }], summaries: {}, total: 1, next: null });
      if (url.pathname === '/api/integrations/shopify/read') { assert.equal(request.method(), 'POST'); assert.equal(url.searchParams.get('only'), page.url().includes('/shopify/stock') || page.url().endsWith('/shopify') ? null : 'orders'); updates++; copy = theirs; await new Promise(r => setTimeout(r, 400)); if (fail) return respond({ error: 'Shopify could not be read (503)' }, 502); shop = {}; return respond({ ok: true }); }
      if (url.pathname === '/api/integrations/shopify/status') return respond({ configured: true, connection: connected && { accountId: 'example-caps.myshopify.com', accountName: 'Example Caps', connectedAt: ago(100), connectedByYou: true, lastReadAt: ago(0.1), lastError: null, needsSignIn: false,
        scopes: ['read_products', 'read_orders', 'read_locations', 'read_inventory'], lastRead: { ordersReadAt: ago(0.1), ordersComplete: true, catalogueComplete: true }, ...connected } });
      if (url.pathname === '/api/integrations/shopify/stock') {
        assert.equal(request.method(), 'GET'); const found = compareStock(matched), offset = Number(url.searchParams.get('offset') || 0);
        if (url.searchParams.get('next')) return respond({ toSend: 3, toReview: unmatched, toCheck: found.differences.length, matched: matched.length });
        return respond({ shop: shopNow(), stores: 1, shopifyCounts: false, ...found, differences: found.differences.slice(offset, offset + 25), total: found.differences.length, next: offset + 25 < found.differences.length ? offset + 25 : null, unmatched });
      }
      if (url.pathname === '/api/integrations/shopify/check') {
        const day = url.searchParams.get('day'); days.push(day);
        if (checkFails) return respond(checkFails, 502);
        const today = day === new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()); return respond({ day, shop: shopNow(), checkedAt: ago(0), complete: !shop.half, ...checkDay(today ? copy : [], today ? theirs : [], shopNow().updatedAt) });
      }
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

    // An old answer must not sound like today's on Sales Orders either.
    shop = { updatedAt: ago(30) }; await page.goto(root + '/sales/orders'); await expect(page.getByText(/^Last read (yesterday|\d+ \w+), .* New ones may be missing\.$/)).toBeVisible(); await expect(page.getByRole('link', { name: /#1042/ })).toBeVisible();

    // Someone who cannot update or match is not offered it.
    role = 'sales'; shop = { failed: true, updatedAt: ago(5) }; await page.goto(root + '/sales/orders/online');
    await expect(page.getByText(/An owner or admin can update them/)).toBeVisible(); await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
    await page.goto(root + '/sales/orders/online/order?id=1042'); await expect(page.getByText('1 pc · Not matched')).toBeVisible(); await expect(page.getByRole('link', { name: /Ridge Cap/ })).toHaveCount(0);
    await page.goto(root + '/sales/orders/online/order?id=9'); await expect(page.getByText('This online order is not in Threadflo.')).toBeVisible();
    role = 'owner'; shop = { state: 'not_connected', updatedAt: null }; await page.goto(root + '/sales/orders/online'); await expect(page.getByRole('link', { name: 'Open Shopify connection' })).toBeVisible(); await shot('05-not-connected');
    // No shop, or no answer: Sales Orders is exactly what it was.
    for (const state of [{ state: 'off', updatedAt: null }, { broken: true }]) { shop = state; await page.goto(root + '/sales/orders'); await expect(page.getByText('Aditi Sharma')).toBeVisible(); await expect(page.getByRole('heading', { name: 'Online orders to send' })).toHaveCount(0); }
    await page.goto(root + '/sales/orders/online'); await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();

    // The Shopify page says what is waiting, and leads to each of the three.
    shop = {}; role = 'owner'; await page.goto(root + '/more/integrations/shopify');
    await expect(page.getByText('Read access only. Last read today,')).toBeVisible(); await expect(page.getByText('example-caps.myshopify.com', { exact: true })).toBeVisible();
    for (const [name, waiting, href] of [['Online orders', '3 to send', '/sales/orders/online'], ['Match products to items', '12 to review', '/more/integrations/shopify-variants'], ['Stock differences', '3 to check', '/more/integrations/shopify/stock']])
      await expect(page.getByRole('link', { name: name + ' ' + waiting })).toHaveAttribute('href', href);
    await fits(); await shot('06-shopify-connected');
    await page.getByRole('button', { name: 'Disconnect' }).click(); await expect(page.getByText(/The orders and stock it read are removed from Threadflo/)).toBeVisible(); await page.getByRole('button', { name: 'Keep connected' }).click();
    await page.getByRole('link', { name: /Stock differences/ }).click();
    // Forty-two items with an order waiting agree; the three that matter are listed, the costly one first.
    await expect(page.getByRole('heading', { name: '3 to check' })).toBeVisible(); await expect(page.getByText('Threadflo counts stock. Check these items, then correct whichever side is wrong.')).toBeVisible();
    const list = page.locator('.tf-directory-row'); await expect(list).toHaveText(['Ridge Cap · SlateThreadflo 0 · Shopify 3Can oversell', 'Trail Cap · OliveThreadflo 8 · Shopify 102 more online', 'Trail Cap · RustThreadflo 6 · Shopify 51 fewer online']);
    await expect(page.getByText('42 matched items agree. 12 Shopify items are not matched, so they are not compared.')).toBeVisible(); await expect(list.first()).toHaveAttribute('href', new RegExp('^/more/products/' + id(12) + '\\?section=stock&return='));
    await fits(); await shot('07-stock-differences');
    matched = Array.from({ length: 30 }, (_, n) => pair(200 + n, 'Cap ' + n, 1, 40 - n)); unmatched = 0; await page.reload(); await expect(list).toHaveCount(25); await expect(page.getByRole('link', { name: 'Match products' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Show more items' }).click(); await expect(list).toHaveCount(30); await expect(page.getByRole('button', { name: 'Show more items' })).toHaveCount(0);
    matched = [pair(10, 'Trail Cap · Olive', 8, 8)]; await page.reload(); await expect(page.getByRole('heading', { name: 'Nothing to check' })).toBeVisible(); await expect(page.getByText('1 matched item agrees.')).toBeVisible();
    // Shopify ended the sign-in: reading again is not offered anywhere, signing in is.
    shop = { failed: true, signedOut: true, updatedAt: ago(5) }; connected = { needsSignIn: true, lastError: 'Shopify no longer accepts this connection. Connect again.' };
    await page.reload(); await expect(page.getByRole('link', { name: 'Sign in to Shopify again' })).toBeVisible(); await expect(page.getByRole('button', { name: /Try again|Update now/ })).toHaveCount(0);
    await page.goto(root + '/sales/orders/online'); await expect(page.getByRole('link', { name: 'Sign in to Shopify again' })).toHaveAttribute('href', '/more/integrations/shopify');
    await page.goto(root + '/more/integrations/shopify'); await expect(page.getByRole('link', { name: 'Sign in to Shopify again' })).toHaveAttribute('href', '/api/integrations/shopify/connect?shop=example-caps.myshopify.com'); await expect(page.getByRole('button', { name: /^Read/ })).toHaveCount(0);
    // One day beside Shopify's own orders: what differs first, and an update that settles it.
    shop = {}; connected = {}; copy = ours; await page.goto(root + '/more/integrations/shopify'); await page.getByRole('link', { name: 'Check a day’s orders' }).click();
    await expect(page.getByText('2 of 3 orders are not the same')).toBeVisible(); await expect(page.getByText('Shopify changed them after Threadflo last read. Update, and this checks again.')).toBeVisible();
    await expect(list).toHaveText([/^#1043Not in Threadflo · 1 item · Paid₹749$/, /^#1042 · Still to payThreadflo: ₹1,498 · Shopify: ₹0$/, /^#1042 · PaymentThreadflo: Payment pending · Shopify: Paid$/, /^#1041\d+:\d\d [ap]m · 1 item · Paid₹749$/]);
    await expect(list.nth(1)).toHaveAttribute('href', '/sales/orders/online/order?id=1042'); await fits(); await shot('09-check-a-day');
    await page.getByRole('button', { name: 'Update now' }).click(); await expect(page.getByText('All 3 orders match')).toBeVisible(); await expect(page.getByRole('button', { name: 'Update now' })).toHaveCount(0); await expect(list).toHaveCount(3); await fits(); await shot('10-day-matches');
    // A copy that is wrong and not merely old is ours to look into, and half a day is never an all-clear.
    copy = [{ ...news[0], total: 1499 }, news[1], news[2]]; await page.reload(); await expect(page.getByText('1 of 3 orders is not the same')).toBeVisible(); await expect(page.getByText('If it still differs, please tell us.')).toBeVisible();
    copy = news; shop = { half: true }; await page.reload(); await expect(page.getByText('Not the whole day')).toBeVisible(); await expect(page.getByRole('button', { name: 'Check again' })).toBeVisible(); await expect(page.getByText('3 orders that match')).toBeVisible(); await expect(page.getByText(/^All .* match$/)).toHaveCount(0); shop = {};
    const before = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10); await page.getByLabel('Orders placed on').fill(before); await expect(page.getByText('No orders that day')).toBeVisible(); assert.equal(days.at(-1), before);
    checkFails = { error: 'Shopify did not answer. Try again in a few minutes.', code: 'read_failed' }; await page.reload(); await expect(page.getByText('Shopify did not answer. Try again in a few minutes.')).toBeVisible();
    checkFails = { error: 'Shopify no longer accepts this connection. Connect again.', code: 'reauthorise' }; await page.getByRole('button', { name: 'Check again' }).click(); await expect(page.getByRole('link', { name: 'Open Shopify connection' })).toBeVisible(); checkFails = null;
    // Before connecting, it lists exactly what will be read.
    connected = null; await page.goto(root + '/more/integrations/shopify'); await expect(page.getByText('Last 60 days, no customer details')).toBeVisible(); await expect(page.getByText('Pieces available to sell')).toBeVisible(); await fits(); await shot('08-connect');
    assert.deepEqual(errors, []);
    console.log('PASS online orders, stock differences, Shopify connected and checking a day in the browser: six approved states, search, update, roles, no shop, failed reads, an ended sign-in, a day that differs and then matches');
  } catch (error) { await browser.contexts()[0]?.pages()[0]?.screenshot({ path: out + '/failed.png' }).catch(() => {}); throw error; }
  finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });

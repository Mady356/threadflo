/* Agents 2, 3 and 5 on the real screens at 390x844, and the sale of an online order opened in Sell. Every API answer is made up here.
 *   npx next dev -p 3198
 *   FINAL_TEST_BASE=http://localhost:3198 node --import tsx scripts/connection-agents-shopify-orders-browser-tests.cjs */
const { chromium, expect: base } = require('@playwright/test');
const assert = require('node:assert/strict'), { mkdirSync } = require('node:fs');
const { id, entity, initialStore, locations } = require('./fixtures/design-fidelity.cjs');
const { onlineOrder } = require('../lib/threadflo/online-orders.ts');
const expect = base.configure({ timeout: 60000 }), root = process.env.FINAL_TEST_BASE || 'http://localhost:3198', out = process.env.DESIGN_TEST_OUT || '/tmp/online-order-sale';
assert(['localhost', '127.0.0.1'].includes(new URL(root).hostname)); mkdirSync(out, { recursive: true });
const ago = days => new Date(Date.now() - days * 86400000).toISOString();
const line = (n, title, option, variant) => ({ id: 'l' + n, title, option, sku: null, variant, quantity: 1, toSend: 1, total: '749' });
const row = (n, over = {}) => ({ external_order_id: 'gid://shopify/Order/' + n, order_name: '#' + n, placed_at: ago(3), cancelled_at: null, gone_at: null, is_test: false, financial_status: 'PAID', fulfilment_status: 'UNFULFILLED', currency: 'INR', total: 749, outstanding: 0, payment_methods: [], lines_complete: true, lines: [line(1, 'Trail Cap', 'Olive', 'v1')], ...over });
const known = new Map([['v1', { item: id(10), onSale: true }]]), stock = new Map([[id(10), { pieces: 2, unsure: 0 }]]), toSend = [row(1042), row(1041), row(1039)], sent = [row(1036, { fulfilment_status: 'FULFILLED' }), row(1030, { fulfilment_status: 'FULFILLED' })];
const sale = (over = {}) => ({ order: { id: '1036', gid: 'gid://shopify/Order/1036', name: '#1036', payment: 'Paid', sentAt: ago(1), total: 1498, currency: 'INR', moreLines: false }, recorded: null, draft: null, canMatch: true,
  items: [{ id: 'l1', name: 'Trail Cap · Olive', quantity: 1, total: 749, item: id(10), options: {}, here: 2, unsure: 0 }], unmatched: [{ id: 'l2', name: 'Ridge Cap · Sand', quantity: 1, total: 749, matchable: true }], ...over });
const found = { product: { id: id(10) }, variants: [], stock: { here: 2, elsewhere: 0, reserved: 0, label: '2 here' }, line: { name: 'Trail Cap', code: 'TC', unit: 'pcs', rate: 749, priceKnown: true, hsn: '', taxReviewRequired: true, variant: '', priceOrigin: 'Preset' } };
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }), errors = [];
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', timezoneId: 'Asia/Kolkata' });
    await context.addCookies([{ name: 'satvaseekr_dev_auth', value: '1', url: root }]);
    await context.addInitScript(store => { localStorage.setItem('satvaseekr-dev-auth-user', JSON.stringify({ id: 'u-owner', businessId: 'demo-palki-2026', name: 'Fictional operator', email: 'fixture@example.invalid', role: 'owner', source: 'demo' })); localStorage.setItem('satvaseekr_os_local_data_v1', JSON.stringify(store)); }, initialStore);
    let on = ['can-go-today', 'sale-not-recorded', 'stock-reasons'], asked = [], saved = [], lost = true, now = sale();
    const visits = new Map(), page = await context.newPage(); page.setDefaultTimeout(90000);
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url()), params = url.searchParams, respond = (json, status = 200) => route.fulfill({ json, status });
      if (url.origin !== root) return route.abort();
      if (!url.pathname.startsWith('/api/')) return route.continue();
      if (url.pathname.startsWith('/api/connection-agents')) asked.push(url.pathname);
      if (url.pathname === '/api/workspace/bootstrap') return respond({ user: { id: 'u-owner', role: 'owner' }, business: initialStore.businessGroup, entities: initialStore.companyEntities, locations, activeEntityId: entity, flags: { shopOrders: true }, ...(on.length && { agents: { on, lists: [] } }) });
      if (url.pathname === '/api/sales/online-orders') {
        const shop = { state: 'ready', updatedAt: ago(0), failed: false, signedOut: false, complete: true, canUpdate: true, canMatch: true }, wanted = params.get('id'), all = params.get('view') === 'done' ? sent : toSend, show = one => onlineOrder(one, known, stock);
        return wanted ? respond({ shop, order: show([...sent, ...toSend].find(one => one.order_name === '#' + wanted)), shopifyUrl: 'https://example-caps.myshopify.com/admin/orders/' + wanted }) : respond({ shop, orders: all.map(show), total: all.length, next: null });
      }
      if (url.pathname === '/api/connection-agents/lines') {
        const slot = params.get('slot');
        return respond({ lines: (slot === 'online_orders' ? params.get('view') === 'done'
          ? [{ kind: 'group', view: 'done', heading: '1 with no sale recorded', rows: [{ title: '#1036', detail: 'Sent 29 Dec · no sale recorded', value: 'Record', href: '/sales/orders/online/record?id=1036' }] }, { kind: 'flag', order: '1036', text: 'Sent 29 Dec · no sale recorded' }, { kind: 'flag', order: '1030', text: 'Sent 26 Dec · sale recorded' }]
          : [{ kind: 'flag', order: '1042', text: 'Can go today' }, { kind: 'flag', order: '1041', text: 'Waits for Ramesh · 1 pc due Thursday' }, { kind: 'flag', order: '1039', text: 'No piece anywhere for 1' }]
          : slot === 'online_order' ? params.get('id') === '1041' ? [{ kind: 'line_note', line: 'l1', text: 'with Ramesh · due Thursday' }] : [{ kind: 'notice', title: 'No sale recorded', text: 'Sent 29 Dec.' }, { kind: 'action', label: 'Record the sale', href: '/sales/orders/online/record?id=1036' }] : []).map(one => ({ ...one, agent: 'x' })) });
      }
      if (url.pathname === '/api/connection-agents/online-sale') return respond(now);
      if (url.pathname === '/api/sales/catalogue') return respond({ items: params.get('ids') ? [found] : [], total: 0, catalogueSize: 0, next: null, categories: [] });
      if (url.pathname === '/api/sales/visits') {
        if (request.method() === 'GET') { const one = visits.get(params.get('id')); return one ? respond(one) : respond({ error: 'Visit not found' }, 404); }
        const body = request.postDataJSON(); saved.push(body);
        const record = { id: body.id, revision: body.revision + 1, status: 'active', document: body.document, company_entity_id: entity, location_id: body.document.document.h.godown, updated_at: new Date().toISOString(), created_at: new Date().toISOString(), total: 0, paid: 0, returned: 0, fulfilled: false, receipts: [], collections: [], lines: [], events: [{ id: body.eventId, kind: body.action }], credits: [] };
        visits.set(body.id, record);
        if (lost) { lost = false; return respond({ error: 'The answer was lost. Try again.' }, 503); }
        return respond(record);
      }
      return respond({});
    });
    const shot = name => page.screenshot({ path: `${out}/${name}.png` }), fits = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'nothing runs off the side');

    await page.goto(root + '/sales/orders/online', { waitUntil: 'domcontentloaded' });
    for (const words of ['Can go today · 1 item', 'Waits for Ramesh · 1 pc due Thursday · 1 item', 'No piece anywhere for 1 · 1 item']) await expect(page.getByText(words)).toBeVisible();
    await fits(); await shot('01-to-send');
    await page.goto(root + '/sales/orders/online/order?id=1041'); await expect(page.getByText('1 pc · with Ramesh · due Thursday')).toBeVisible(); await shot('02-where-the-piece-is');
    await page.goto(root + '/sales/orders/online?view=done'); await expect(page.getByRole('heading', { name: '1 with no sale recorded' })).toBeVisible(); await expect(page.getByText('Sent 26 Dec · sale recorded · 1 item')).toBeVisible();
    await fits(); await shot('03-sent');
    await page.goto(root + '/sales/orders/online/order?id=1036'); await page.getByRole('link', { name: 'Record the sale' }).click();

    await expect(page.getByText('From order #1036')).toBeVisible(); await expect(page.getByText('1 pc · takes 1 from the shop')).toBeVisible(); await expect(page.getByText(/Ridge Cap · Sand: not matched to an item\./)).toBeVisible();
    await expect(page.locator('.tf-tabbar')).toBeHidden(); await fits(); await shot('04-record-sale');
    assert.equal(saved.length, 0, 'looking saves nothing');
    await page.getByRole('button', { name: 'Open the sale' }).click(); await expect(page.getByText('The answer was lost. Try again.')).toBeVisible();
    await page.getByRole('button', { name: 'Open the sale' }).click();
    await page.waitForURL(url => url.pathname === '/sales');
    await expect(page.getByText('Trail Cap').first()).toBeVisible();
    assert.deepEqual([saved[0].id, saved[0].eventId, saved[0].action], [saved[1].id, saved[1].eventId, 'save'], 'a second press is the same draft');
    const made = saved[0].document; assert.equal(new URL(page.url()).searchParams.get('visit'), made.id);
    assert.deepEqual([made.document.h.online_order_id, made.document.h.party, made.payments, made.document.lines.map(one => [one.pid, one.qty, one.rate])], ['gid://shopify/Order/1036', '', [], [[id(10), 1, 749]]]);
    await fits(); await shot('05-in-sell');
    await page.waitForTimeout(1500); const later = saved.filter(one => one.id === made.id).at(-1).document.document.h;
    assert.deepEqual([later.online_order_id, later.online_order_items], ['gid://shopify/Order/1036', id(10)], 'Sell keeps the order on the draft as it saves it again');
    assert.ok(saved.every(one => one.action === 'save'), 'nothing was confirmed');

    // That cart is still open. Another order's sale asks before it puts it aside.
    now = sale({ order: { ...sale().order, id: '1033', gid: 'gid://shopify/Order/1033', name: '#1033' }, unmatched: [] });
    await page.goto(root + '/sales/orders/online/record?id=1033'); await page.getByRole('button', { name: 'Open the sale' }).click();
    await page.waitForURL(url => url.searchParams.has('resumeDraft')); await expect(page.getByText(/online order #1033/).first()).toBeVisible(); await shot('06-cart-already-open');

    now = sale({ recorded: { visit: id(77), at: ago(1) } }); await page.goto(root + '/sales/orders/online/record?id=1036'); await expect(page.getByText('Sale already recorded')).toBeVisible(); await expect(page.getByRole('button', { name: 'Open the sale' })).toHaveCount(0);
    now = sale({ items: [] }); await page.reload(); await expect(page.getByText('Nothing to put in the sale yet')).toBeVisible(); await expect(page.getByRole('link', { name: 'Match products' })).toBeVisible();

    // All off: the same screens as before, and nothing asked.
    on = []; asked = []; await page.goto(root + '/sales/orders/online?view=done'); await expect(page.getByRole('heading', { name: '2 sent or cancelled' })).toBeVisible(); await expect(page.getByText(/no sale recorded|sale recorded/)).toHaveCount(0);
    await page.goto(root + '/sales/orders/online/order?id=1036'); await expect(page.getByRole('button', { name: 'Done' })).toBeVisible(); await expect(page.getByRole('link', { name: 'Record the sale' })).toHaveCount(0);
    assert.deepEqual(asked, []); assert.deepEqual(errors, []);
    console.log('connection-agents shopify orders browser: all checks passed');
  } catch (error) { for (const page of browser.contexts().flatMap(one => one.pages())) await page.screenshot({ path: `${out}/failed.png` }).catch(() => {}); console.error(errors); throw error; }
  finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });

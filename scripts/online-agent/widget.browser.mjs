// The storefront chat in a real browser, on a made-up store: node scripts/online-agent/widget.browser.mjs [folder for pictures]
// Shopify's own addresses (products/….js, cart/add.js) and Threadflo's are answered here, so nothing leaves this machine.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module"; // Shopify's own theme, Dawn, hides every empty box on the page, so the made-up store does too.
const { chromium, devices } = createRequire(import.meta.url)("playwright");

const script = readFileSync("shopify/extensions/online-agent/assets/agent.js", "utf8"), folder = process.argv[2];
const NOTES = { 11: { kind: "ready", by: "2026-12-27" }, 12: { kind: "made", by: "2027-01-12" }, 13: { kind: "ready", by: "2026-12-27" } };
const lehenga = { id: "gid://shopify/Product/1", handle: "maroon-lehenga", title: "Maroon Silk Lehenga Set", image: null, price: "₹12,500", notes: NOTES };
const product = { id: 1, title: lehenga.title, options: [{ name: "Size" }], variants: [{ id: 11, title: "S", price: 1250000, available: true }, { id: 12, title: "M", price: 1299950, available: true }, { id: 13, title: "L", price: 1250000, available: false }] };
const facts = (o) => JSON.stringify({ shop: "kesar-lane.myshopify.com", root: "/", product: null, language: "en", country: "IN", currency: "INR", colour: "#7A1F2B", side: "right", lift: 0, ...o });
const page = (o, extra = "") => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font-family:Georgia,serif;margin:0;padding:24px}*{color:#070!important;font-size:30px}button{background:#0f0!important}a:empty,ul:empty,dl:empty,div:empty,section:empty{display:none}</style></head><body><h1>Kesar Lane</h1><p>A made-up store.</p>${extra}<script type="application/json" id="threadflo-agent">${facts(o)}</script><script>${script}</script></body></html>`;

const browser = await chromium.launch(), seen = []; let passed = 0;
async function visit({ on = true, options = {}, device = {}, answers = [], extra, item = product } = {}) {
  const context = await browser.newContext({ viewport: { width: 1100, height: 760 }, ...device }), tab = await context.newPage(), log = { posts: [], bag: [], errors: [] }; let n = 0;
  tab.on("pageerror", (e) => log.errors.push(String(e))); tab.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) log.errors.push(m.text()); });
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url()), json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
    if (url.host === "app.threadflo.in") {
      if (route.request().method() === "GET") return json(on ? { on: true, name: "Kesar Lane assistant", whatsapp: "https://wa.me/919800000001?text=Hi" } : { on: false });
      assert.equal(route.request().method(), "POST"); const body = JSON.parse(route.request().postData()); log.posts.push({ body, headers: route.request().headers() }); if (body.added) return json({ ok: true });
      const a = answers[Math.min(n++, answers.length - 1)]; if (a === "cut") return route.abort(); return a.error ? json(a, a.status ?? 429) : json({ chat: "k".repeat(32), ref: "abcdefgh2345", pieces: [], choices: [], whatsapp: null, ...a });
    }
    if (url.pathname === "/products/maroon-lehenga.js") return json(item);
    if (url.pathname === "/cart/add.js") { log.bag.push(JSON.parse(route.request().postData())); return json(log.bag.length > 1 ? { status: 422 } : { items: [] }, log.bag.length > 1 ? 422 : 200); }
    if (url.pathname.endsWith(".js")) return json({}, 404);
    return route.fulfill({ contentType: "text/html", body: page(options, extra) });
  });
  await tab.goto("https://kesarlane.example/"); return { tab, log, context, chat: tab.locator("#threadflo-agent-root") };
}
const check = async (name, run) => { await run(); passed += 1; console.log(`ok ${name}`); };
const picture = async (tab, name) => { if (folder) { await tab.waitForTimeout(150); await tab.screenshot({ path: `${folder}/${name}.png` }); } };

await check("nothing appears, and nothing is sent, while the shop has it off", async () => { const { tab, log, chat, context } = await visit({ on: false }); await tab.waitForTimeout(400); assert.equal(await chat.count(), 0); assert.equal(log.posts.length, 0); await context.close(); });
await check("asking, choosing a size and putting it in the bag carries the chat's code, and nothing is sent before the shopper writes", async () => {
  const { tab, log, chat, context } = await visit({ answers: [{ say: "This one suits what you asked for.", pieces: [lehenga], choices: ["Which size for me?"] }] });
  await chat.getByRole("button", { name: "Ask us" }).click(); assert.equal(log.posts.length, 0); assert.equal(await chat.getByRole("textbox").evaluate((e) => e === e.getRootNode().activeElement), true);
  await chat.getByRole("textbox").fill("a red lehenga"); await tab.keyboard.press("Enter"); const add = chat.locator(".add"); await chat.getByRole("button", { name: "S", exact: true }).waitFor(); assert.equal(await add.innerText(), "Choose a size"); assert.ok(await add.isDisabled()); assert.ok(await chat.getByRole("button", { name: "L", exact: true }).isDisabled());
  assert.match(await chat.locator(".piece").innerText(), /L is sold out online, but the shop has one/); await chat.getByRole("button", { name: "M", exact: true }).click(); assert.match(await chat.locator(".piece").innerText(), /₹12,999\.50[\s\S]*Made after you order\. Leaves the shop by 12 January\./); await chat.getByRole("button", { name: "S", exact: true }).click(); assert.match(await chat.locator(".piece").innerText(), /₹12,500[\s\S]*Leaves by 27 December/);
  await picture(tab, "desktop-piece"); await add.click(); await chat.getByRole("link", { name: "View bag" }).waitFor(); assert.deepEqual(log.bag[0], { items: [{ id: 11, quantity: 1, properties: { _threadflo_chat: "abcdefgh2345" } }] });
  const [ask, added] = log.posts; assert.equal(ask.headers["content-type"], "text/plain"); assert.equal(ask.headers.cookie, undefined); assert.deepEqual(ask.body, { shop: "kesar-lane.myshopify.com", say: "a red lehenga", country: "IN", currency: "INR", language: "en" }); assert.deepEqual(added.body, { shop: "kesar-lane.myshopify.com", chat: "k".repeat(32), added: true });
  await tab.reload(); await chat.getByRole("button", { name: "Ask us" }).click(); assert.match(await chat.locator(".talk").innerText(), /a red lehenga[\s\S]*This one suits/); await tab.keyboard.press("Escape"); assert.ok(await chat.getByRole("button", { name: "Ask us" }).isVisible()); assert.deepEqual(log.errors, []); await context.close();
});
await check("words from the network are never read as a page, links go only to WhatsApp, and the store's own styles stay out", async () => {
  const nasty = '<img src=x onerror="window.hit=1"><script>window.hit=1</script>', { tab, log, chat, context } = await visit({ answers: [{ say: nasty, pieces: [{ ...lehenga, title: nasty, handle: "../../evil", image: "javascript:window.hit=1" }], choices: [nasty], whatsapp: "https://evil.example/wa.me/" }] });
  await chat.getByRole("button", { name: "Ask us" }).click(); await chat.getByRole("textbox").fill("hi"); await tab.keyboard.press("Enter"); await chat.getByRole("link", { name: "See this piece" }).waitFor(); assert.equal(await tab.evaluate(() => window.hit), undefined); assert.match(await chat.locator(".talk").innerText(), /<img src=x/);
  assert.equal(await chat.locator(".wa").count(), 0); assert.equal(await chat.locator(".piece img").count(), 0); assert.equal(await chat.getByRole("link", { name: "See this piece" }).getAttribute("href"), "/products/..%2F..%2Fevil"); assert.equal(await chat.locator(".say").first().evaluate((e) => getComputedStyle(e).fontSize), "15px"); assert.deepEqual(log.errors, []); await context.close();
});
await check("no internet, a limit and an agent switched off are each said plainly, and trying again works", async () => {
  const { tab, chat, log, context } = await visit({ answers: ["cut", { say: "Hello." }, { error: "That is a lot of messages for one day. The shop can still help you.", code: "slow" }, { error: "This assistant is not available right now.", code: "off", status: 404 }] }), write = async (w) => { await chat.getByRole("textbox").fill(w); await tab.keyboard.press("Enter"); };
  await chat.getByRole("button", { name: "Ask us" }).click(); await write("hi"); await chat.getByText("Check your internet").waitFor(); await chat.getByRole("button", { name: "Try again" }).click(); await chat.getByText("Hello.", { exact: true }).waitFor(); assert.equal(await chat.locator(".me").count(), 1); assert.equal(log.posts.length, 2);
  await write("more"); await chat.getByText("a lot of messages").waitFor(); await write("more"); await chat.getByText("not available right now").waitFor(); assert.equal(await chat.getByRole("button", { name: "Try again" }).count(), 0); await context.close();
});
await check("a piece with more colours and sizes than fit says where the rest are, and the shopper is told who reads the chat", async () => {
  const many = { ...product, variants: Array.from({ length: 30 }, (_, i) => ({ id: 100 + i, title: `Colour ${i + 1}`, price: 1250000, available: true })) }, { tab, chat, log, context } = await visit({ answers: [{ say: "Here.", pieces: [lehenga] }], item: many });
  await chat.getByRole("button", { name: "Ask us" }).click(); assert.match(await chat.locator(".foot").innerText(), /The shop can read this chat for 30 days/); await chat.getByRole("textbox").fill("hi"); await tab.keyboard.press("Enter");
  assert.equal(await chat.getByRole("link", { name: "More on its page" }).getAttribute("href"), "/products/maroon-lehenga"); assert.equal(await chat.locator(".sizes button").count(), 24); assert.deepEqual(log.errors, []); await context.close();
});
await check("a phone, in Hindi, on a product page", async () => {
  const { tab, chat, log, context } = await visit({ device: devices["Pixel 7"], options: { language: "hi", product: 9001, side: "left", lift: 64, colour: "#F2D7A0" }, answers: [{ say: "यह देखिए।", pieces: [{ ...lehenga, pick: "M" }], whatsapp: "https://wa.me/919800000001?text=x" }] });
  const button = chat.getByRole("button", { name: "पूछिए" }); await button.waitFor(); await picture(tab, "phone-button"); const at = await button.boundingBox(), size = tab.viewportSize(); assert.ok(at.x < 30 && size.height - at.y - at.height >= 78 && at.height >= 48); assert.equal(await button.evaluate((e) => getComputedStyle(e).color), "rgb(29, 29, 31)");
  await button.tap(); assert.equal(await chat.getByRole("textbox").evaluate((e) => e === e.getRootNode().activeElement), false); await chat.getByRole("button", { name: "मेरा साइज़ कौन सा है?" }).tap(); await chat.locator("[aria-pressed=true]", { hasText: "M" }).waitFor(); assert.ok(await chat.locator(".add").isEnabled()); await chat.getByRole("button", { name: "S", exact: true }).tap(); assert.match(await chat.locator(".piece").innerText(), /दुकान में है। 27 दिसंबर तक निकलेगा।/); assert.equal(log.posts[0].body.product, "9001");
  assert.ok(await chat.getByRole("link", { name: "दुकान से बात करें" }).first().isVisible()); assert.equal(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true); for (const b of await chat.locator("button:visible, a.wa:visible").all()) { const x = await b.boundingBox(); assert.ok(x.height >= 40, `${await b.innerText()} is ${x.height}px`); } await picture(tab, "phone-hindi"); assert.deepEqual(log.errors, []); await context.close();
});
await browser.close(); console.log(`${passed} passed`);

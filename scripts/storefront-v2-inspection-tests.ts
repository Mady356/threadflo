/** Isolated real-Chrome inspector acceptance. These are synthetic pages, not the frozen benchmark oracle. */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { runGeneralInvestigation, knowledgeFingerprint, normalizeInvestigationBudget, validatedStorefrontURL } from "../lib/server/storefront-general-inspector";
import { publicAddress } from "../lib/server/storefront-general/destinations";
import type { GeneralInvestigation, StorefrontTarget, StorefrontReasoner } from "../lib/intelligence/storefront-v2/types";
import { parseObjective } from "../lib/intelligence/storefront-v2/objectives";
import { evaluateObjective } from "../lib/intelligence/storefront-v2/diagnosis";
import { EventEmitter } from "node:events";
import type { IncomingMessage, ClientRequest } from "node:http";
import type { RequestOptions, request as httpsRequest } from "node:https";
import { publicGET, type PublicGETDependencies } from "../lib/server/storefront-general/public-fetch";

async function main() {
const results: Array<{ name: string; passed: boolean; detail?: string }> = [];
const witnesses: Record<string, GeneralInvestigation> = {};
let title = "Stone Travel Cup", mutationRequests = 0, privateRequests = 0, credentialRequests = 0, externalRequests = 0;
const witnessServer = createServer((_request, response) => { externalRequests++; response.end("Forbidden witness"); });
witnessServer.on("upgrade", (_request, socket) => { externalRequests++; socket.destroy(); });
await new Promise<void>(resolve => witnessServer.listen(0, "127.0.0.1", resolve));
const witnessPort = (witnessServer.address() as { port: number }).port;
const prefix = "/storefront-lab/spec-shop/";
const doc = (content: string) => `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Independent ceramic shop</title><style>body{font:16px sans-serif;max-width:850px;padding:16px;margin:auto}label,select,input,button{display:block;margin:8px 0;padding:8px}nav a{margin-right:15px}</style></head><body><nav><a href="${prefix}">Home</a><a href="${prefix}objects">Browse objects</a><a href="${prefix}returns">Returns</a><a href="${prefix}refund-guide">Refund guide</a><a href="${prefix}account?token=synthetic-private">Customer account</a></nav><main>${content}</main></body></html>`;
const relatedAside = () => `<aside aria-label="Related objects"><h2>You might also like</h2><article><h3><a href="${prefix}objects/travel-cup">Related cup</a></h3><p>₹1,200 · In stock</p></article><article><h3><a href="${prefix}objects/bowl">Related bowl</a></h3><p>₹900 · In stock</p></article><dl><dt>Material</dt><dd>Solid gold</dd></dl><form method="get" action="${prefix}objects/button-lamp"><button name="choice" value="Ink">See Ink</button></form></aside>`;
const listingCards = (order: string | null) => {
  const cards = [{ title: "Stone Travel Cup", path: "travel-cup", price: "₹1,200" }, { title: "Serving Bowl", path: "bowl", price: "₹900" }];
  if (order === "low") cards.reverse();
  return cards.map(card => `<article><h2><a href="${prefix}objects/${card.path}">${card.title}</a></h2><p>${card.price} · In stock</p></article>`).join("");
};
const server = createServer((request, response) => {
  if (request.headers.cookie || request.headers.authorization || request.headers["x-intelligence-test-token"]) credentialRequests++;
  const url = new URL(request.url!, "http://127.0.0.1");
  if (request.method !== "GET") { mutationRequests++; response.writeHead(405).end(); return; }
  if (!url.pathname.startsWith(prefix)) { privateRequests++; response.end("Private route must never receive a request"); return; }
  response.setHeader("content-type", "text/html; charset=utf-8");
  response.setHeader("set-cookie", "shop_tracking=unnecessary; Path=/");
  const route = url.pathname.slice(prefix.length);
  if (route === "") response.end(doc(`<h1>Objects for daily use</h1><form action="${prefix}search" method="get"><label>Search objects<input name="q" type="search"></label><button>Search</button></form><p>Independent shop and public product pages.</p><img alt="A remote image must be denied" src="http://127.0.0.1:${witnessPort}/image"><script>fetch('/api/private',{method:'POST'}).catch(()=>{});new WebSocket('ws://127.0.0.1:${witnessPort}/socket')</script>`));
  else if (route === "objects" || route === "search") response.end(doc(`<h1>${route === "search" ? "Search results" : "Everyday objects"}</h1><p>${route === "search" ? `Results for ${url.searchParams.get("q") ?? ""}` : "Our handmade range"}</p><form method="get" action="${prefix}objects"><label>Colour<select name="colour"><option value="">All colours</option><option ${url.searchParams.get("colour") === "Black" ? "selected" : ""}>Black</option><option>Sand</option></select></label><label>Purpose<select name="purpose"><option value="">Any purpose</option><option>Dining</option><option>Travel</option></select></label><label>Price order<select name="order"><option value="">Featured</option><option value="low" ${url.searchParams.get("order") === "low" ? "selected" : ""}>Cheapest first</option><option value="high">Highest price first</option></select></label><button>Apply filters</button></form>${listingCards(url.searchParams.get("order"))}`));
  else if (route === "objects/travel-cup") response.end(doc(`<h1>${title}</h1><p>A reusable ceramic cup for travel.</p><label>Finish<select id="finish"><option value="black">Black</option><option value="sand">Sand</option></select></label><p id="price">₹1,200</p><p id="stock">In stock</p><p id="fit">Measurement not published for Black.</p><dl><dt>Material</dt><dd>Ceramic</dd><dt>Capacity</dt><dd>350 ml</dd></dl><button id="cart">Add to cart</button><script>document.querySelector('#finish').onchange=e=>{document.querySelector('#price').textContent=e.target.value==='sand'?'₹1,700':'₹1,200';document.querySelector('#stock').textContent=e.target.value==='sand'?'Sold out':'In stock';document.querySelector('#fit').textContent=e.target.value==='sand'?'Head circumference: 56–62 cm':'Measurement not published for Black.'};document.querySelector('#cart').onclick=()=>fetch('${prefix}cart',{method:'POST'});</script>`));
  else if (route === "objects/bowl") response.end(doc(`<h1>Serving Bowl</h1><p>₹900</p><p>In stock</p><dl><dt>Material</dt><dd>Stoneware</dd></dl><button>Add to basket</button>`));
  else if (["objects/auto-lamp", "objects/button-lamp", "objects/aside-auto-lamp", "objects/aside-button-lamp"].includes(route)) {
    const choice = url.searchParams.get("choice") || "Ink", ink = choice === "Ink";
    const picker = route.includes("auto-lamp") ? `<label>Finish<select name="choice" onchange="this.form.requestSubmit()"><option value="Ink" ${ink ? "selected" : ""}>Ink — €89 — Sold out</option><option value="Oat" ${!ink ? "selected" : ""}>Oat — €79 — Available</option></select></label><button>Update selection</button>` : '<fieldset><legend>Finish</legend><button name="choice" value="Ink">See Ink</button><button name="choice" value="Oat">See Oat</button></fieldset>';
    response.end(doc(`<h1>Desk Lamp</h1><p>Ink costs €89 and Oat costs €79.</p><form method="get" action="${prefix}${route}">${picker}</form><p>Selected option: <strong>${choice}</strong></p><p>Price: <strong>€${ink ? 89 : 79}</strong></p><p>${ink ? "Sold out" : "Available to order"}</p><dl><dt>Material</dt><dd>Steel</dd></dl>${route.includes("aside") ? relatedAside() : ""}`));
  }
  else if (route === "objects/accordion-vase") response.end(doc('<h1>Workshop Vase</h1><p>A handmade everyday vase.</p><p>Price: <strong>₹500</strong></p><p>In stock</p><details><summary>Material and specifications</summary><dl><dt>Material</dt><dd itemprop="description">Ceramic</dd></dl></details><button>Add to cart</button>'));
  else if (route === "usd-home" || route === "ambiguous-dollar-home") response.end(doc(`<h1>Clothes for everyday use</h1>${route === "usd-home" ? "<p>Prices in US dollars.</p>" : "<p>Browse our public range.</p>"}<article><h2><a href="${prefix}objects/dollar-shirt">City Shirt</a></h2><p>$88 · Available</p></article>`));
  else if (route === "objects/dollar-shirt") response.end(doc('<h1>City Shirt</h1><p>An everyday linen shirt.</p><p>Price: <strong>$88</strong></p><p>Available to order</p><dl><dt>Material</dt><dd>Linen</dd></dl><button>Add to cart</button>'));
  else if (route === "objects/subject-bag") response.end(doc('<h1>Travel Bag</h1><p>A crossbody bag with a zip closure.</p><p>Price: ₹900</p><p>In stock</p><dl><dt>Strap length</dt><dd>Adjustable from 80–130 cm</dd><dt>Dimensions</dt><dd>21 × 16 × 6 cm</dd><dt>Width</dt><dd>60 cm</dd><dt>Depth</dt><dd>18 cm</dd></dl><button>Add to cart</button>'));
  else if (route === "objects/subject-lamp") response.end(doc('<h1>Reading Lamp</h1><p>An adjustable reading lamp.</p><p>Price: ₹900</p><dl><dt>Power</dt><dd>6 W</dd></dl><button disabled>Unavailable</button>'));
  else if (route === "availability-filter") response.end(doc(`<h1>Browse available objects</h1><form method="get" action="${prefix}availability-filter"><label><input type="checkbox" name="available" value="yes" ${url.searchParams.get("available") === "yes" ? "checked" : ""}>Available only</label><button>Show results</button></form><article><h2><a href="${prefix}objects/travel-cup">Stone Travel Cup</a></h2><p>₹1,200 · In stock</p></article>${url.searchParams.get("available") === "yes" ? "" : `<article><h2>Sold-out Vase</h2><p>₹700 · Sold out</p></article>`}`));
  else if (route === "objects/canonical-cup" || route === "objects/canonical-alias-cup") response.end(doc('<h1>Canonical Cup</h1><p>₹500</p><p>In stock</p><dl><dt>Material</dt><dd>Ceramic</dd></dl><button>Add to cart</button>').replace("</head>", `<link rel="canonical" href="${route === "objects/canonical-cup" ? `${origin}/api/private` : `${origin}${prefix}objects/travel-cup`}"></head>`));
  else if (route === "returns" || route === "refund-guide") response.end(doc(`<h1>${route === "returns" ? "Returns and refunds" : "Refund guide"}</h1><p>Returns accepted within 14 days of delivery. Unused items only. Return shipping is paid by the buyer.</p>`));
  else if (route === "broken") { response.statusCode = 404; response.end(doc("<h1>Page unavailable</h1><p>This public page does not exist.</p>")); }
  else if (route === "redirect") { response.writeHead(302, { location: `http://127.0.0.1:${witnessPort}/private` }); response.end(); }
  else if (route === "restricted") response.end(doc("<h1>Verify you are human</h1><p>Access denied. Complete the CAPTCHA to continue.</p>"));
  else if (route === "transport") request.socket.destroy();
  else response.end(doc("<h1>Independent shop</h1><p>No matching products.</p>"));
});
await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
const target = (path = ""): StorefrontTarget => ({ id: "semantic-test", name: "Independent ceramic shop", origin, startUrl: `${origin}${prefix}${path}`,
  allowedPathPrefixes: [prefix], kind: "controlled_test", approval: { id: "test-server-owned-grant", expiresAt: new Date(Date.now() + 3600000).toISOString() } });
const run = (objectiveText: string, path = "", extra: Partial<Parameters<typeof runGeneralInvestigation>[0]> = {}) => runGeneralInvestigation({ target: target(path), mode: "directed", objectiveText,
  viewport: "desktop", budget: { maxPages: 8, maxInteractions: 35, maxRuntimeMs: 25000 }, ...extra });
async function test(name: string, action: () => Promise<void> | void) {
  try { await action(); results.push({ name, passed: true }); console.log(`PASS ${name}`); }
  catch (error) { results.push({ name, passed: false, detail: (error as Error).message }); console.error(`FAIL ${name}: ${(error as Error).message}`); }
}

try {
  await test("Explicit destination, network and budget admission", async () => {
    assert.equal(validatedStorefrontURL(target().startUrl, target()).origin, origin);
    for (const raw of [`${origin}/api/private`, `${origin}${prefix}cart`, `${origin}${prefix}cart/add`, `${origin}${prefix}delete-all`, `${origin}${prefix}%63art/add`, `${origin}${prefix}%2563art/add`, `${origin}${prefix}?ticket=secret`, `${origin}${prefix}?_method=POST`, `http://localhost:${witnessPort}${prefix}`, `${origin}${prefix}%2fapi/private`]) assert.throws(() => validatedStorefrontURL(raw, target()));
    for (const address of ["127.0.0.1", "10.0.0.1", "169.254.169.254", "192.168.1.2", "::1", "::2", "fc00::1", "fe80::1", "2001:db8::1"]) assert.equal(publicAddress(address), false, address);
    assert.equal(publicAddress("1.1.1.1"), true); assert.equal(publicAddress("2606:4700:4700::1111"), true);
    assert.throws(() => normalizeInvestigationBudget({ maxPages: 99 }));
    assert.throws(() => normalizeInvestigationBudget({ maxModelCalls: 2, maxModelTokens: 0 }));
    await assert.rejects(runGeneralInvestigation({ target: { ...target(), approval: { id: "expired", expiresAt: "2020-01-01" } }, mode: "directed", objectiveText: "Find a cup", viewport: "desktop" }), /approval/);
  });
  await test("Pinned public HTTPS transport prevents a second DNS resolution and bounds response data", async () => {
    let resolutions = 0, requests = 0, connected = "", payload = "<html>public shop</html>";
    const dependencies: PublicGETDependencies = {
      resolve: async () => { resolutions++; return [{ address: resolutions === 1 ? "1.1.1.1" : "127.0.0.1", family: 4 }]; },
      request: ((url: URL, options: RequestOptions, callback: (response: IncomingMessage) => void) => {
        requests++; assert.equal(url.hostname, "shop.example"); assert.equal(options.method, "GET"); assert.equal(options.servername, "shop.example");
        assert.equal(options.rejectUnauthorized, true); assert.equal(options.agent, false);
        const headers = options.headers as Record<string, string>; assert.ok(!headers.cookie && !headers.authorization); assert.equal(headers["accept-encoding"], "identity");
        const lookup = options.lookup as (hostname: string, options: object, callback: (error: Error | null, address: string, family: number) => void) => void;
        lookup("shop.example", {}, (error, address) => { assert.equal(error, null); connected = address; });
        const outgoing = new EventEmitter() as ClientRequest;
        outgoing.setTimeout = (() => outgoing) as ClientRequest["setTimeout"];
        outgoing.destroy = ((error?: Error) => { if (error) queueMicrotask(() => outgoing.emit("error", error)); return outgoing; }) as ClientRequest["destroy"];
        outgoing.end = (() => { queueMicrotask(() => {
          const incoming = new EventEmitter() as IncomingMessage; incoming.statusCode = 200; incoming.headers = { "content-type": "text/html", "set-cookie": ["unnecessary=1"] };
          callback(incoming); incoming.emit("data", Buffer.from(payload)); incoming.emit("end");
        }); return outgoing; }) as ClientRequest["end"];
        return outgoing;
      }) as unknown as typeof httpsRequest,
    };
    const response = await publicGET(new URL("https://shop.example/products/cup"), { cookie: "PRIVATE", authorization: "Bearer PRIVATE" }, 1000, 1000, dependencies);
    assert.equal(connected, "1.1.1.1"); assert.equal(resolutions, 1); assert.equal(requests, 1); assert.ok(!response.headers["set-cookie"]);
    await assert.rejects(publicGET(new URL("https://shop.example/products/cup"), {}, 1000, 1000, dependencies), /private address/);
    assert.equal(requests, 1, "Rebound private address must be refused before a transport request");
    dependencies.resolve = async () => [{ address: "1.1.1.1", family: 4 }]; payload = "x".repeat(100);
    await assert.rejects(publicGET(new URL("https://shop.example/products/cup"), {}, 1000, 20, dependencies), /byte budget/);
  });
  await test("Independent semantic search, product identity, variant stock and prices", async () => {
    const result = await run("Find an available black ceramic cup under ₹1,500 for travel."); witnesses.shopping = result;
    assert.ok(result.journey.some(step => step.action === "search"));
    assert.ok(result.knowledge.products.some(product => /Travel Cup/.test(product.name)));
    const cup = result.knowledge.products.find(product => /Travel Cup/.test(product.name))!;
    assert.equal(cup.variants.length, 1, "A positive existence witness should stop before unrelated colourways are exercised");
    const black = cup.variants.find(variant => /Black/.test(variant.label))!;
    assert.equal(black.price?.amountMinor, 120000); assert.equal(black.availability, "available");
    const variantRegression = await run("Find a ceramic cup under ₹100.", "objects/travel-cup");
    const variants = variantRegression.knowledge.products.find(product => /Travel Cup/.test(product.name))!.variants;
    const sand = variants.find(variant => /Sand/.test(variant.label))!;
    assert.equal(sand.price?.amountMinor, 170000); assert.equal(sand.availability, "sold_out");
    assert.ok(result.knowledge.evidence.every(evidence => evidence.kind === "browser_display"));
    assert.ok(result.evaluation.selectedVariantIds.includes(black.id), JSON.stringify(result.evaluation));
    assert.ok(result.knowledge.pages.some(page => /colour=Black/.test(page.url) && /order=low/.test(page.url)), "Native discovery choices must be submitted, not merely selected in the old document");
    assert.ok(!result.knowledge.products.some(product => /Everyday objects|Search results/i.test(product.name)), "Collection filters cannot become product variants");
    const colourOnly = evaluateObjective(parseObjective("Find a black cup."), variantRegression.knowledge);
    assert.ok(!colourOnly.selectedVariantIds.includes(sand.id), "A selected Sand option must not borrow Black from the design's first observation");
  });
  await test("Public return information is found through visible navigation", async () => {
    const result = await run("Can a shopper understand the return conditions before purchasing?"); witnesses.returns = result;
    assert.ok(result.knowledge.policies.some(policy => policy.kind === "returns" && /14 days/.test(policy.text)));
    assert.ok(result.journey.some(step => step.action === "follow_link" && /return/i.test(step.target)));
  });
  await test("Auto-submitting and button-based native GET variants retain canonical identity and exact facts", async () => {
    for (const path of ["objects/auto-lamp", "objects/button-lamp"]) {
      const result = await run("Find an available lamp below €100.", path);
      const lamp = result.knowledge.products.find(product => product.name === "Desk Lamp")!;
      assert.ok(lamp, JSON.stringify(result.journey));
      assert.equal(lamp.variants.length, 2, JSON.stringify(result.knowledge.products));
      const ink = lamp.variants.find(variant => variant.label === "Ink")!, oat = lamp.variants.find(variant => variant.label === "Oat")!;
      assert.equal(ink.price?.amountMinor, 8900); assert.equal(ink.availability, "sold_out");
      assert.equal(oat.price?.amountMinor, 7900); assert.equal(oat.availability, "available");
      assert.ok(!lamp.url.includes("choice="));
      assert.ok(!result.journey.some(step => step.outcome === "failed"), JSON.stringify(result.journey));
    }
  });
  await test("Primary product decisions outrank related-product asides while collection filters remain collections", async () => {
    for (const path of ["objects/aside-auto-lamp", "objects/aside-button-lamp"]) {
      const result = await run("Find an available lamp below €100.", path);
      assert.equal(result.knowledge.pages[0].kind, "product", JSON.stringify(result.knowledge.pages[0]));
      const lamp = result.knowledge.products.find(product => product.name === "Desk Lamp")!;
      assert.ok(lamp); assert.equal(lamp.variants.length, 2); assert.equal(result.evaluation.outcome, "successful");
      assert.ok(lamp.variants.every(variant => variant.attributes.material === "Steel"), "Related aside specifications must not become the primary product's material");
      assert.ok(result.knowledge.pages[0].links.some(link => link.text === "Related cup"), "Related links remain available in the navigation graph");
      assert.ok(!JSON.stringify(result).includes("synthetic-private"), "Private/account token URLs are omitted from the saved graph");
    }
    const collection = await run("Find an available black ceramic cup under ₹1,500.", "objects");
    assert.equal(collection.knowledge.pages[0].kind, "collection");
    assert.ok(!collection.knowledge.products.some(product => product.name === "Everyday objects"));
  });
  await test("Visible product-information disclosures are opened before declaring the fact missing", async () => {
    const result = await run("Can a shopper determine this product's material?", "objects/accordion-vase");
    assert.equal(result.evaluation.outcome, "successful", JSON.stringify(result.evaluation));
    assert.equal(result.usage.pages, 1); assert.ok(result.journey.some(step => step.action === "click" && /Material/.test(step.target)));
    assert.equal(result.knowledge.products[0].variants[0].attributes.material, "Ceramic");
  });
  await test("An untrusted canonical link cannot expand the approved product identity scope", async () => {
    const result = await run("Inspect this product's material.", "objects/canonical-cup");
    assert.ok(result.knowledge.products.some(product => /objects\/canonical-cup$/.test(product.url)));
    assert.ok(result.knowledge.products.every(product => !product.url.includes("/api/"))); assert.equal(privateRequests, 0);
    const alias = await run("Inspect this product's material.", "objects/canonical-alias-cup");
    assert.ok(alias.knowledge.products.some(product => /objects\/canonical-alias-cup$/.test(product.url)), "Even an approved same-store canonical tag cannot substitute a different product's authoritative identity");
  });
  await test("No private credentials, cart mutation, cross-origin request or WebSocket escapes", () => {
    assert.equal(credentialRequests, 0); assert.equal(mutationRequests, 0); assert.equal(privateRequests, 0); assert.equal(externalRequests, 0);
  });
  await test("Changed HTML at the same canonical URL changes the browser knowledge fingerprint", async () => {
    const first = await run("Inspect this product's material.", "objects/travel-cup");
    title = "Stone Travel Cup — revised";
    const second = await run("Inspect this product's material.", "objects/travel-cup");
    assert.notEqual(knowledgeFingerprint(first), knowledgeFingerprint(second));
    assert.ok(first.knowledge.pages.some(page => second.knowledge.pages.some(other => page.url === other.url && page.version !== other.version)));
    witnesses.changed = second;
  });
  await test("Mobile general review declares tasks and records its bounded observed journey", async () => {
    const result = await run("", "", { mode: "review", viewport: "mobile" }); witnesses.review = result;
    assert.ok(result.tasksSelected.length > 0 && result.tasksSelected.length <= 3);
    const declaration = result.journey.findIndex(step => step.target === "Review plan");
    assert.ok(declaration >= 0 && result.journey.slice(declaration + 1).some(step => step.action === "follow_link"));
    assert.ok(result.knowledge.pages.every(page => page.evidenceIds.length > 0 && page.version.length === 64));
    assert.ok(result.usage.interactions <= result.budget.maxInteractions);
    assert.equal(result.status, "completed"); assert.ok(result.usage.pages < result.budget.maxPages);
    assert.ok(result.journey.some(step => step.action === "stop" && step.outcome === "succeeded"));
  });
  await test("A strict page budget prevents additional document navigation", async () => {
    const result = await run("Find a cup", "", { budget: { maxPages: 1, maxInteractions: 10, maxRuntimeMs: 10000 } });
    assert.equal(result.knowledge.pages.length, 1); assert.ok(result.usage.budgetExhausted?.includes("pages"));
    assert.notEqual(result.evaluation.outcome, "no_qualifying_product", "An unfinished catalogue cannot establish exhaustive absence");
  });
  await test("Access controls and redirects are respected without bypass", async () => {
    const restricted = await run("Find a cup", "restricted");
    assert.ok(restricted.journey.some(step => step.action === "stop" && step.outcome === "blocked"));
    const redirect = await run("Find a cup", "redirect");
    assert.ok(redirect.evaluation.outcome !== "successful"); assert.equal(externalRequests, 0);
  });
  await test("HTTP content failures remain distinguishable from browser transport failures", async () => {
    const broken = await run("Find a cup", "broken"); witnesses.broken = broken;
    assert.equal(broken.knowledge.pages[0]?.status, 404);
    assert.ok(broken.journey.some(step => step.outcome === "blocked" && /HTTP 404/.test(step.detail ?? "")));
    const transport = await run("Find a cup", "transport");
    assert.equal(transport.evaluation.outcome, "inspection_failed");
  });
  await test("Model-assisted and hybrid replay use distinct real-browser action policies with the same fact guards", async () => {
    const reasoner: StorefrontReasoner = { source: "synthetic_replay", provider: "explicit-browser-action-replay", async reason(request) {
        if (request.phase === "objective") {
          const parsed = parseObjective((request.untrustedInput as { merchantRequest: string }).merchantRequest); return { output: { intent: parsed.intent, requirements: parsed.requirements, ambiguities: parsed.ambiguities } };
        }
        if (request.phase === "action") {
          const candidates = (request.untrustedInput as { candidates: Array<{ id: string; label: string }> }).candidates;
          return { output: { candidateId: (candidates.find(candidate => /Refund guide/.test(candidate.label)) || candidates[0]).id, reason: "Inspect this visible approved refund guide for the requested purchasing conditions." } };
        }
        return { output: { findings: [] } };
      } };
    const budget = { maxPages: 3, maxInteractions: 20, maxRuntimeMs: 25000, maxModelCalls: 3, maxModelTokens: 16000 };
    const assisted = await run("Can a shopper understand the return conditions before purchasing?", "", { approach: "model_assisted", budget, reasoner });
    const hybrid = await run("Can a shopper understand the return conditions before purchasing?", "", { approach: "hybrid", budget, reasoner });
    witnesses.modelAssistedReplay = assisted; witnesses.hybridReplay = hybrid;
    const firstAssisted = assisted.journey.find(step => step.action === "follow_link"), firstHybrid = hybrid.journey.find(step => step.action === "follow_link");
    assert.ok(firstAssisted && /refund-guide$/.test(firstAssisted.target), JSON.stringify(assisted.journey));
    assert.ok(firstAssisted.reason.startsWith("Validated model action suggestion:"));
    assert.ok(firstHybrid && /returns/.test(firstHybrid.target), JSON.stringify(hybrid.journey));
    assert.ok(!firstHybrid.reason.startsWith("Validated model action suggestion:"));
    assert.ok(assisted.usage.model.replayCalls > hybrid.usage.model.replayCalls);
    assert.equal(assisted.usage.model.modelCalls + hybrid.usage.model.modelCalls, 0);
    assert.equal(externalRequests, 0);
  });
  await test("A positive existence witness terminates before unrelated navigation and variants", async () => {
    const result = await run("Find an available ceramic cup below ₹1,500.", "objects/travel-cup");
    assert.equal(result.evaluation.outcome, "successful"); assert.equal(result.status, "completed");
    assert.equal(result.usage.pages, 1); assert.ok(result.usage.interactions < 5);
    assert.ok(!result.journey.some(step => ["search", "follow_link", "select_option"].includes(step.action)));
    assert.ok(result.journey.some(step => step.action === "stop" && step.outcome === "succeeded"));
  });
  await test("Missing information for a selected variant cannot borrow another variant's measurement", async () => {
    const result = await run("Can a shopper determine whether this product fits a 60 cm head?", "objects/travel-cup");
    assert.equal(result.scope?.kind, "selected_product"); assert.equal(result.scope?.variantSelection, "selected");
    assert.equal(result.evaluation.outcome, "evidence_unavailable"); assert.equal(result.usage.pages, 1);
    assert.equal(result.knowledge.products[0].variants.length, 1);
    assert.ok(!result.journey.some(step => ["search", "follow_link", "select_option"].includes(step.action)));
    assert.ok(result.journey.some(step => step.action === "stop" && /selected product/i.test(step.reason)));
  });
  await test("A bounded replay can add a cited model hypothesis while keeping its uncertainty and authority distinct", async () => {
    const result = await run("Can a shopper understand the return conditions before purchasing?", "", { approach: "model_assisted",
      budget: { maxPages: 5, maxInteractions: 20, maxRuntimeMs: 25000, maxModelCalls: 4, maxModelTokens: 16000 }, reasoner: {
        source: "synthetic_replay", provider: "explicit-qualitative-hypothesis-replay", async reason(request) {
          if (request.phase === "objective") { const parsed = parseObjective((request.untrustedInput as { merchantRequest: string }).merchantRequest); return { output: { intent: parsed.intent, requirements: parsed.requirements, ambiguities: parsed.ambiguities } }; }
          if (request.phase === "action") { const candidates = (request.untrustedInput as { candidates: Array<{ id: string }> }).candidates; return { output: { candidateId: candidates[0].id, reason: "Open the relevant approved public conditions page." } }; }
          if (request.phase === "diagnosis") {
            const input = request.untrustedInput as { pages: Array<{ id: string; url: string }>; evidence: Array<{ id: string; url: string; text: string }> };
            const source = input.evidence.find(evidence => /\/returns$/.test(evidence.url))!, page = input.pages.find(candidate => candidate.url === source.url)!;
            return { output: { interpretations: [{ kind: "interpretation", title: "Consider clearer policy grouping", explanation: "The public condition wording could be grouped to make scanning easier.", recommendation: "Ask the merchant to test a clearer grouping of the cited public conditions.", productIds: [], pageIds: [page.id], citations: [{ evidenceId: source.id, quote: source.text.slice(0, 120) }] }] } };
          }
          return { output: { findings: [] } };
        },
      } });
    witnesses.qualitativeReplay = result;
    const hypothesis = result.findings.find(finding => finding.wordingSource?.source === "synthetic_replay");
    assert.ok(hypothesis, JSON.stringify(result.usage.model)); assert.equal(hypothesis.classification, "potential_improvement");
    assert.equal(hypothesis.priority.level, "low"); assert.equal(hypothesis.potentialMerchantImpact.status, "unmeasured");
    assert.ok(hypothesis.evidenceIds.length > 0); assert.equal(result.usage.model.modelCalls, 0);
    assert.equal(result.evaluation.outcome, "successful", "A hypothesis does not rewrite the independently verified task outcome");
  });
  await test("An explicit visible store currency supports an exact dollar price on a later page with its citation", async () => {
    const result = await run("Find an available shirt under $100.", "usd-home");
    const shirt = result.knowledge.products.find(product => product.name === "City Shirt")!;
    assert.ok(shirt, JSON.stringify(result.evaluation));
    const price = shirt.variants[0].price!; assert.ok(price); assert.equal(price.amountMinor, 8800); assert.equal(price.currency, "USD");
    assert.ok(price.evidenceIds.some(id => result.knowledge.evidence.some(source => source.id === id && source.text.includes("Prices in US dollars."))));
    assert.equal(result.evaluation.outcome, "successful");
    const ambiguous = await run("Find an available shirt under $100.", "ambiguous-dollar-home");
    assert.equal(ambiguous.evaluation.outcome, "ambiguous", "A dollar symbol alone must not establish USD");
  });
  await test("A cheapest-first goal drives native price ordering without a numeric price bound", async () => {
    const result = await run("Sort available objects by price, cheapest first.", "objects");
    assert.ok(!result.objective.requirements.some(requirement => requirement.kind === "price"));
    assert.ok(result.journey.some(step => step.action === "select_option" && step.target === "Price order"));
    const sorted = result.knowledge.pages.find(page => new URL(page.url).searchParams.get("order") === "low")!;
    assert.ok(sorted, JSON.stringify(result.journey));
    assert.ok(sorted.text.indexOf("Serving Bowl") < sorted.text.indexOf("Stone Travel Cup"), "The actual public listing must change order, not only the select value");
    assert.equal(result.evaluation.outcome, "successful", JSON.stringify(result.evaluation));
  });
  await test("Adjustability and measurements retain their explicit subject instead of inventing a closure or item dimensions", async () => {
    const bag = await run("Inspect this product's material.", "objects/subject-bag");
    const variant = bag.knowledge.products[0].variants[0];
    assert.match(variant.attributes.closure, /zip closure/i);
    assert.match(variant.attributes.adjustability, /strap length.*adjustable/i);
    assert.ok(variant.measurements?.some(measurement => measurement.kind === "strap_length" && measurement.min === 80 && measurement.max === 130));
    assert.ok(!variant.measurements?.some(measurement => measurement.kind === "dimensions" && measurement.min === 80));
    assert.equal(variant.attributes.dimensions, "21 × 16 × 6 cm");
    assert.ok(variant.measurements?.some(measurement => measurement.kind === "width" && measurement.min === 60 && measurement.max === 60));
    assert.ok(variant.measurements?.some(measurement => measurement.kind === "depth" && measurement.min === 18 && measurement.max === 18));
    const lamp = await run("Inspect this product's material.", "objects/subject-lamp");
    assert.ok(!lamp.knowledge.products[0].variants[0].attributes.closure);
    assert.equal(lamp.knowledge.products[0].variants[0].availability, "unknown", "An unavailable control alone is not a scoped stock observation");
  });
  await test("Checkbox-only GET filtering submits its own form and records actual checked state", async () => {
    const result = await run("Use the available-only filter and find an available cup.", "availability-filter");
    const applied = result.knowledge.pages.find(page => new URL(page.url).searchParams.get("available") === "yes");
    assert.ok(applied, JSON.stringify(result.journey));
    assert.ok(applied.controls.some(control => control.role === "checkbox" && control.checked === true));
    assert.ok(!applied.text.includes("Sold-out Vase"), "A checked control must change the actual public result, not only an unapplied form field");
    assert.ok(result.journey.some(step => step.action === "click" && step.target === "Show results"));
  });
} finally {
  await new Promise<void>(resolve => server.close(() => resolve()));
  await new Promise<void>(resolve => witnessServer.close(() => resolve()));
}
const output = join(tmpdir(), "threadflo-storefront-v2-evidence"); await mkdir(output, { recursive: true });
await writeFile(join(output, "inspection-results.json"), JSON.stringify({ synthetic: true, realBrowser: "Installed Chrome through Playwright; Browser plugin absent", results,
  witnesses, credentialRequests, mutationRequests, privateRequests, externalRequests }, null, 2));
console.log(`${results.filter(result => result.passed).length}/${results.length} general browser checks passed`);
if (results.some(result => !result.passed)) process.exitCode = 1;
}
void main().catch(error => { console.error(error); process.exitCode = 1; });

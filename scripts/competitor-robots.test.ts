/**
 * robots.txt parsing and enforcement for competitor collection. No network.
 *   node --import tsx --test scripts/competitor-robots.test.ts
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseRobots, politeEnv, robotsDecision, RobotsDisallowed } from "../lib/intelligence/competitor/robots";
import { catalogueRead, type SourceEnv } from "../lib/intelligence/competitor/shopify-source";
import { takeSnapshot } from "../lib/intelligence/competitor/watch";

// Shaped like a real Shopify storefront robots.txt: private paths, duplicate
// query parameters and one fully blocked crawler.
const ROBOTS = `
# comments are ignored
User-agent: *
Allow: /
Disallow: /checkout
Disallow: /account
Disallow: /search
Disallow: /*?*page=*
Disallow: /products/*-remote
Disallow: /collections/*+*
Disallow: /*.atom$

User-agent: AhrefsBot
Crawl-delay: 10
Disallow: /collections/

User-agent: Nutch
Disallow: /
`;

const product = (i: number) => ({ id: i, handle: `tee-${i}`, title: `Tee ${i}`, vendor: "", product_type: "", tags: [], body_html: "", options: [], variants: [{ id: i, title: "", price: "999", compare_at_price: null, available: true }], images: [], published_at: "2026-01-01T00:00:00Z" });

function stubEnv(robots: string | Error, productsPerPage = 250) {
  const requested: string[] = [];
  const env: SourceEnv = {
    fetchText: async (url) => {
      requested.push(url);
      if (new URL(url).pathname === "/robots.txt") {
        if (robots instanceof Error) throw robots;
        return robots;
      }
      return "<html><body><p>Returns within 7 days</p></body></html>";
    },
    fetchJSON: async (url) => {
      requested.push(url);
      const page = Number(new URL(url).searchParams.get("page") ?? 1);
      return { products: Array.from({ length: productsPerPage }, (_, i) => product(page * 1000 + i)) };
    },
    parseHTML: () => ({ querySelectorAll: () => [], querySelector: () => null, body: { textContent: "" } }) as unknown as Document,
    now: () => "2026-12-18T10:00:00.000Z",
  };
  return { env, requested };
}

test("the * group applies; the longest matching rule wins and Allow wins a tie", () => {
  const r = parseRobots(ROBOTS);
  assert.equal(r.group, "*");
  assert.equal(r.crawl_delay_s, null);
  const d = (path: string) => robotsDecision(r, `https://shop.test${path}`);
  assert.equal(d("/products/classic-cap").allowed, true);
  assert.equal(d("/products/classic-cap.js").allowed, true);
  assert.equal(d("/products.json?limit=250").allowed, true);
  assert.equal(d("/meta.json").allowed, true);
  assert.equal(d("/policies/refund-policy").allowed, true);
  assert.deepEqual(d("/products.json?limit=250&page=2"), { allowed: false, rule: "Disallow: /*?*page=*" });
  assert.equal(d("/products/classic-cap-remote").allowed, false);
  assert.equal(d("/checkout/step").allowed, false);
  assert.equal(d("/blogs/news.atom").allowed, false);
  assert.equal(d("/blogs/news.atom.html").allowed, true, "$ anchors the end of the path");
  assert.equal(d("/robots.txt").allowed, true);
});

test("a named group replaces the * group for that crawler, with its crawl delay", () => {
  const ahrefs = parseRobots(ROBOTS, "AhrefsBot/7.0");
  assert.equal(ahrefs.group, "ahrefsbot");
  assert.equal(ahrefs.crawl_delay_s, 10);
  assert.equal(robotsDecision(ahrefs, "https://shop.test/collections/caps").allowed, false);
  assert.equal(robotsDecision(ahrefs, "https://shop.test/checkout").allowed, true, "the * rules do not carry over");
  assert.equal(robotsDecision(parseRobots(ROBOTS, "Nutch"), "https://shop.test/products/x").allowed, false);
});

test("an empty Disallow allows everything; grouped user-agent lines share rules", () => {
  assert.equal(robotsDecision(parseRobots("User-agent: *\nDisallow:\n"), "https://shop.test/anything").allowed, true);
  const shared = parseRobots("User-agent: a\nUser-agent: threadfloresearch\nDisallow: /private\n\nUser-agent: *\nDisallow: /\n");
  assert.equal(robotsDecision(shared, "https://shop.test/products/x").allowed, true);
  assert.equal(robotsDecision(shared, "https://shop.test/private/x").allowed, false);
});

test("a disallowed URL is never requested and is recorded with its rule", async () => {
  const { env, requested } = stubEnv(ROBOTS);
  const polite = politeEnv(env);
  await polite.fetchJSON("https://shop.test/products.json?limit=250");
  await assert.rejects(polite.fetchJSON("https://shop.test/products.json?limit=250&page=2"), (e: unknown) => e instanceof RobotsDisallowed && /page=/.test(e.rule));
  await assert.rejects(polite.fetchText("https://shop.test/search?q=cap"), RobotsDisallowed);
  assert.deepEqual(requested, ["https://shop.test/robots.txt", "https://shop.test/products.json?limit=250"], "robots.txt is read once; blocked URLs are not fetched");
  assert.deepEqual(polite.robots.skipped.map((s) => s.url), ["https://shop.test/products.json?limit=250&page=2", "https://shop.test/search?q=cap"]);
  assert.deepEqual(polite.robots.hosts["shop.test"], { status: "rules", group: "*", crawl_delay_s: null, rules: 8 });
});

test("a missing robots.txt means unrestricted; an unreadable one blocks the host", async () => {
  const missing = stubEnv(new Error("404 https://shop.test/robots.txt"));
  const a = politeEnv(missing.env);
  await a.fetchJSON("https://shop.test/products.json?limit=250&page=2");
  assert.equal(a.robots.hosts["shop.test"].status, "none");

  const broken = stubEnv(new Error("503 https://shop.test/robots.txt"));
  const b = politeEnv(broken.env);
  await assert.rejects(b.fetchJSON("https://shop.test/products.json?limit=250"), /could not be read/);
  assert.equal(b.robots.hosts["shop.test"].status, "unreadable");
  assert.deepEqual(broken.requested, ["https://shop.test/robots.txt"]);
});

test("catalogue reading asks for page one without a page parameter and stops where robots.txt says", async () => {
  const { env, requested } = stubEnv(ROBOTS);
  const read = await catalogueRead(politeEnv(env), "shop.test", 3);
  assert.equal(read.products.length, 250);
  assert.equal(read.complete, false);
  assert.match(read.stopped ?? "", /robots\.txt disallows/);
  assert.deepEqual(requested, ["https://shop.test/robots.txt", "https://shop.test/products.json?limit=250"]);

  const small = stubEnv(ROBOTS, 40);
  assert.deepEqual(await catalogueRead(politeEnv(small.env), "shop.test", 3).then((r) => [r.products.length, r.complete]), [40, true]);
});

test("a snapshot cut short by robots.txt is marked incomplete, not failed", async () => {
  const { env } = stubEnv(ROBOTS);
  const snap = await takeSnapshot(politeEnv(env), "shop.test", { pages: 2 });
  assert.equal(snap.products.length, 250);
  assert.equal(snap.catalogue_complete, false);
  assert.ok(snap.failures.some((f) => f.startsWith("robots:")));
  assert.ok(!snap.failures.some((f) => f.startsWith("catalogue")), "product comparisons stay enabled");
});

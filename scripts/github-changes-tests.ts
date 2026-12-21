import test from "node:test";
import assert from "node:assert/strict";
import { componentReviews, reviewRows, snapshot, trackedNumbers, changesFor, projectReviews, possibleLinks,
  itemPossibleLinks, matchKey, pathOwners, SHARED_PATH_LIMIT } from "../lib/living-map/github-changes";
import { GRAPH_NODES } from "../lib/living-map/graph";
import { JOURNEYS, journeyByComponent } from "../lib/living-map/journeys";
import { journeyPullRequests } from "../lib/living-map/journey-links";
import { createGitHubReader, type GitHubResult, type GitHubPull } from "../lib/living-map/github-read";
const entries = Object.values(JOURNEYS).filter(j => j.componentId);
const visible = new Set(entries.map(j => j.componentId));
const known = (number: number): GitHubPull => {
  const pin = snapshot.requests.find(p => p.number === number)!;
  return { number, head: pin.head, updatedAt: pin.updatedAt, state: pin.state };
};
const newHead = "a".repeat(40);
const checked: GitHubResult = {
  source: "github", checkedAt: "2026-12-14T00:00:00Z", tracked: trackedNumbers.map(known), recent: [],
};

test("the saved review and curated map agree, including direct and inherited references", () => {
  const links = entries.flatMap(j => journeyPullRequests(j));
  assert.deepEqual(new Set(links.map(p => p.number)), new Set(trackedNumbers));
  assert.equal(new Set(snapshot.requests.map(p => p.number)).size, snapshot.requests.length);
  for (const p of links) {
    assert.equal(known(p.number).state, p.state);
    assert.match(known(p.number).head, /^[0-9a-f]{40}$/);
    assert.ok(Date.parse(snapshot.checkedAt) >= Date.parse(known(p.number).updatedAt));
  }
  assert.equal(reviewRows(snapshot, visible).some(row => row.changes.length), false);
  // #120 is now a curated Storefront link, so it is no longer only a possible one.
  assert.ok(journeyPullRequests(JOURNEYS.storefront).some(p => p.number === 120));
  assert.ok(!possibleLinks(JOURNEYS.storefront, snapshot).some(p => p.number === 120));
  assert.ok(componentReviews(JOURNEYS.purchase, snapshot).some(p => p.number === 117 && p.state === "Merged"));
  // Every open pull request is either curated or found by its files in the saved review.
  for (const n of [137, 142, 143, 144, 145, 146, 147, 148, 151, 152, 153, 154, 155, 156, 157, 158, 159, 161]) assert.ok(trackedNumbers.includes(n), "#" + n);
  assert.equal(snapshot.scanned, 100);
});

test("new revisions and state transitions rank first without changing ratings, pinned links or inherited evidence", () => {
  const before = JSON.stringify(snapshot);
  const current = projectReviews({ ...checked, tracked: checked.tracked.map(p => p.number === 152 ?
    { ...p, head: newHead, state: "Merged" } : p) });
  const [row] = reviewRows(current, visible);
  assert.equal(row.number, 152);
  assert.deepEqual(row.changes, ["New revision", "Draft → Merged"]);
  const direct = componentReviews(JOURNEYS.listing, current).find(p => p.number === 152)!;
  assert.deepEqual(direct.changes, row.changes);
  const purchase = projectReviews({ ...checked, tracked: checked.tracked.map(p => p.number === 100 ? { ...p, head: newHead } : p) });
  const inherited = componentReviews(JOURNEYS.newpurchase, purchase).find(p => p.number === 100)!;
  assert.equal(inherited.inherited, true);
  assert.equal(inherited.absorbedBy, 136);
  assert.deepEqual(inherited.changes, []);
  assert.equal(JSON.stringify(snapshot), before);
  assert.equal(journeyPullRequests(JOURNEYS.listing).find(p => p.number === 152)?.state, "Draft");
  assert.deepEqual(changesFor({ ...known(21), matches: [], updatedAt: checked.checkedAt! }), []);
  assert.ok(!Object.hasOwn(current, "assessments"));
});

test("discover matches from every declared path, without returning private paths or assigning the new PR", () => {
  const candidate = { ...known(75), number: 9876, truncated: true, paths: [
    // A journey's source file, and a file under a directory an item declares as code.
    JOURNEYS.receive.source, JOURNEYS.receive.source, "lib/intelligence/competitor/new-capture.ts",
    // A planned path on an open pull request, a migration and a test file.
    "lib/intelligence/listing-studio/studio.ts", "supabase/migrations/20261220100000_provider_connections.sql",
    "scripts/hq-agents/release-steward.test.ts",
    // Unrelated files, a lookalike prefix and shared plumbing claimed by many items.
    "other/" + JOURNEYS.purchase.source, "lib/intelligence/competitorish.ts", "lib/server/operational/mutations.ts", "private/data.txt",
  ] };
  const projected = projectReviews({ ...checked, recent: [candidate, { ...candidate, number: 9877, paths: ["private/other.ts"] }] });
  assert.equal(projected.scanned, 2);
  assert.equal(projected.limited, 2);
  assert.equal(projected.requests.at(-1)?.number, 9876);
  assert.deepEqual(new Set(projected.requests.at(-1)?.matches), new Set([
    "receive", "step:purchase.partial-receipt", "competitors", "listing", "shopify", "razorpay", "releasesteward"]));
  assert.equal(possibleLinks(JOURNEYS.receive, projected)[0].number, 9876);
  assert.ok(!componentReviews(JOURNEYS.receive, projected).some(p => p.number === 9876));
  assert.ok(!JSON.stringify(projected).includes("private/"));
  assert.ok(!JSON.stringify(projected).includes("lib/"));
  assert.ok(!reviewRows(projected, new Set([JOURNEYS.purchase.componentId])).some(r => r.number === 9876));
  assert.equal(reviewRows(projected, new Set()).length, 0);
  // An item without a journey receives the link under its own id.
  assert.deepEqual(itemPossibleLinks("step:purchase.partial-receipt", projected).map(p => p.number), [9876]);
  assert.deepEqual(itemPossibleLinks("workflow:purchase.inward", projected).map(p => p.number),
    possibleLinks(JOURNEYS.receive, projected).map(p => p.number));
});

test("path ownership prefers the most specific declared path and ignores shared plumbing", () => {
  assert.deepEqual(pathOwners("lib/intelligence/decisions/questions.ts").sort(), ["assortment", "reorder"]);
  assert.deepEqual(pathOwners("lib/intelligence/decisions/guard.ts"), ["decisions"]);
  assert.ok(pathOwners("lib/server/operational/mutations.ts").length === 0);
  assert.deepEqual(pathOwners("lib/intelligence/ask.ts"), ["ask"]);
  assert.deepEqual(pathOwners("lib/intelligence/unrelated.ts"), []);
  assert.deepEqual(pathOwners("lib/intelligence/competitorish.ts"), []);
  assert.ok(pathOwners("lib/server/order-operations.ts").includes("ops"));
  // Every journey-less item can receive a link through at least one declared path.
  const keys = new Set(Object.values(JOURNEYS).map(j => j.id));
  const journeyless = GRAPH_NODES.filter(node => !journeyByComponent[node.id]);
  assert.ok(journeyless.length > 0);
  const unreachable = journeyless.filter(node => {
    assert.equal(matchKey(node.id), node.id);
    assert.ok(!keys.has(node.id));
    return ![...Object.values(node.evidence).flat(), ...(node.planned ?? []).flatMap(p => p.paths)]
      .some(path => pathOwners(path).includes(node.id));
  }).map(node => node.id);
  // Supplier orders have no code yet. The six insight rules share one file, so a
  // change to it is shared plumbing; their Insight evaluation parent still matches.
  assert.deepEqual(unreachable, ["workflow:purchase.orders", "step:purchase.order-create", "step:purchase.order-match",
    "capability:insight.jobs-overdue", "capability:insight.unsold-stock", "capability:insight.slow-movers",
    "capability:insight.customer-balances", "capability:insight.supplier-quality", "capability:insight.return-rate"]);
  assert.equal(SHARED_PATH_LIMIT, 3);
});

test("stacked PR clues require one same-repository branch and one specific component", async () => {
  const branch = "private-branch";
  const node = { number: 119, state: "OPEN", headRefOid: newHead, updatedAt: checked.checkedAt,
    isDraft: true, headRefName: branch, isCrossRepository: false };
  async function followUp(fork = false, duplicate = false, parent = 119) {
    const child = { ...node, number: 8888, baseRefName: branch, isCrossRepository: fork,
      files: { nodes: [], pageInfo: { hasNextPage: false } } };
    const reader = createGitHubReader(duplicate ? [parent, 107] : [parent], { token: () => "test",
      fetch: async () => Response.json({ data: { repository: { nameWithOwner: "Mady356/threadflo",
        ["p" + parent]: { ...node, number: parent }, p107: { ...node, number: 107 }, recent: { nodes: [child] } } } }) });
    const feed = projectReviews(await reader());
    assert.equal(feed.source, "github");
    assert.ok(!JSON.stringify(feed).includes(branch));
    return feed.requests.find(p => p.number === 8888);
  }
  assert.deepEqual((await followUp())?.matches, ["storefront"]);
  assert.equal(await followUp(true), undefined);
  assert.equal(await followUp(false, true), undefined);
  assert.equal(await followUp(false, false, 106), undefined);
  assert.equal(await followUp(false, false, 100), undefined);
});

test("absence, outages and stale responses preserve truthful sources and last successful timestamps", () => {
  for (const source of ["snapshot", "unavailable"] as const) {
    const result = projectReviews({ source, checkedAt: null, tracked: [], recent: [] });
    assert.deepEqual(result, { ...snapshot, source });
  }
  const stale = projectReviews({ ...checked, source: "stale" });
  assert.equal(stale.source, "stale");
  assert.equal(stale.checkedAt, checked.checkedAt);
});

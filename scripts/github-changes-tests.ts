import test from "node:test";
import assert from "node:assert/strict";
import { componentReviews, reviewRows, snapshot, trackedNumbers, changesFor, projectReviews, possibleLinks } from "../lib/living-map/github-changes";
import { JOURNEYS } from "../lib/living-map/journeys";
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
  const candidate = possibleLinks(JOURNEYS.storefront, snapshot).find(p => p.number === 120);
  assert.equal(candidate?.basedOn, 119);
  assert.ok(!journeyPullRequests(JOURNEYS.storefront).some(p => p.number === 120));
  assert.ok(componentReviews(JOURNEYS.purchase, snapshot).some(p => p.number === 117 && p.state === "Merged"));
});

test("new revisions and state transitions rank first without changing ratings, pinned links or inherited evidence", () => {
  const before = JSON.stringify(snapshot);
  const current = projectReviews({ ...checked, tracked: checked.tracked.map(p => p.number === 100 ?
    { ...p, head: newHead, state: "Merged" } : p) });
  const [row] = reviewRows(current, visible);
  assert.equal(row.number, 100);
  assert.deepEqual(row.changes, ["New revision", "Draft → Merged"]);
  const direct = componentReviews(JOURNEYS.purchase, current).find(p => p.number === 100)!;
  assert.deepEqual(direct.changes, row.changes);
  const inherited = componentReviews(JOURNEYS.newpurchase, current).find(p => p.number === 100)!;
  assert.equal(inherited.inherited, true);
  assert.equal(inherited.state, "Merged");
  assert.deepEqual(inherited.changes, []);
  assert.equal(JSON.stringify(snapshot), before);
  assert.equal(journeyPullRequests(JOURNEYS.purchase).find(p => p.number === 100)?.state, "Draft");
  assert.deepEqual(changesFor({ ...known(21), matches: [], updatedAt: checked.checkedAt! }), []);
  assert.ok(!Object.hasOwn(current, "assessments"));
});

test("discover unique code matches only, without returning private paths or assigning the new PR", () => {
  const candidate = { ...known(75), number: 9876, truncated: true, paths: [
    JOURNEYS.receive.source, JOURNEYS.receive.source, JOURNEYS.transfers.source,
    "other/" + JOURNEYS.purchase.source, JOURNEYS.whatsapp.source, "private/data.txt",
  ] };
  const projected = projectReviews({ ...checked, recent: [candidate, { ...candidate, number: 9877, paths: ["private/other.ts"] }] });
  assert.equal(projected.scanned, 2);
  assert.equal(projected.limited, 2);
  assert.equal(projected.requests.at(-1)?.number, 9876);
  assert.deepEqual(projected.requests.at(-1)?.matches, ["receive"]);
  assert.equal(possibleLinks(JOURNEYS.receive, projected)[0].number, 9876);
  assert.ok(!componentReviews(JOURNEYS.receive, projected).some(p => p.number === 9876));
  assert.ok(!JSON.stringify(projected).includes("private/"));
  assert.ok(!reviewRows(projected, new Set([JOURNEYS.purchase.componentId])).some(r => r.number === 9876));
  assert.equal(reviewRows(projected, new Set()).length, 0);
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

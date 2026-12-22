import assert from "node:assert/strict";
import test from "node:test";
import { createGitHubReader, RECENT_LIMIT, RECENT_PAGE } from "../lib/living-map/github-read";

const start = Date.parse("2026-12-12T00:00:00Z");
const secret = "synthetic-test-value";
const p21 = { number: 21, state: "MERGED", isDraft: false, headRefOid: "a".repeat(40),
  updatedAt: new Date(start).toISOString() };
const p75 = { ...p21, number: 75, state: "OPEN", isDraft: true };
const files = { nodes: [{ path: "app/purchase/page.tsx" }], pageInfo: { hasNextPage: true } };
const recent = { nodes: [{ ...p21, files }, { ...p75, files },
  { ...p21, number: 76, state: "OPEN", files }, { ...p21, number: 77, state: "CLOSED", isDraft: true, files }] };
const repo = { nameWithOwner: "Mady356/threadflo", p21, p75, recent };
const data = { repository: repo };
const ok = () => Response.json({ data });
const token = () => secret;

test("read-only fixed query returns a narrow projection and ignores duplicates", async () => {
  let request: Request | undefined;
  const read = createGitHubReader([21, 75, 21], { token, now: () => start, fetch: async (url, init) => {
    request = new Request(url, init);
    return Response.json({ data: { repository: { ...repo, p21: { ...p21, body: secret } } } });
  } });
  const result = await read();
  assert.ok(request);
  assert.equal(request.url, "https://api.github.com/graphql");
  assert.equal(request.method, "POST");
  assert.equal(request.redirect, "error");
  assert.equal(request.cache, "no-store");
  assert.equal(request.headers.get("authorization"), "Bearer " + secret);
  const { query } = await request.json();
  assert.match(query, /repository\(owner: "Mady356", name: "threadflo"\)/);
  assert.equal(query.match(/p21:/g).length, 1);
  assert.match(query, /p75: pullRequest\(number: 75\)/);
  assert.match(query, /pullRequests\(first: 50, orderBy: \{ field: UPDATED_AT, direction: DESC/);
  assert.match(query, /pageInfo \{ hasNextPage endCursor \}/);
  assert.match(query, /files\(first: 100\)/);
  assert.doesNotMatch(query, /mutation|title|author|body|synthetic/i);
  assert.equal(result.source, "github");
  assert.equal(result.checkedAt, p21.updatedAt);
  assert.deepEqual(result.tracked.map(p => p.number), [21, 75]);
  assert.deepEqual(result.recent.map(p => p.state), ["Merged", "Draft", "Open", "Closed"]);
  assert.equal(result.recent[0].truncated, true);
  assert.deepEqual(result.recent[0].paths, ["app/purchase/page.tsx"]);
  assert.ok(!JSON.stringify(result).includes(secret));
  for (const invalid of [0, -1, 1.5, Infinity, 2 ** 31]) assert.throws(() => createGitHubReader([invalid]));
});

test("coalesces requests, honors expiry and forced cooldown, isolates cached objects", async () => {
  let calls = 0, time = start;
  const read = createGitHubReader([21, 75], { token, now: () => time, fetch: async () => {
    calls++;
    if (calls === 3) throw Error(secret);
    return ok();
  } });
  const [a, b] = await Promise.all([read(), read(true)]);
  assert.equal(calls, 1);
  a.recent[0].paths.length = 0;
  assert.equal(b.recent[0].paths.length, 1);
  time += 59_999;
  assert.equal((await read(true)).recent[0].paths.length, 1);
  assert.equal(calls, 1);
  time++;
  const refreshed = await read(true);
  assert.equal(calls, 2);
  time += 299_999;
  await read();
  assert.equal(calls, 2);
  time++;
  assert.deepEqual(await read(), { ...refreshed, source: "stale" });
  time += 59_999;
  assert.equal((await read(true)).source, "stale");
  assert.equal(calls, 3);
  time++;
  assert.equal((await read()).source, "github");
  assert.equal(calls, 4);
});

test("no token means no calls, and a new credential cannot see an old success", async () => {
  let value: string | undefined, calls = 0;
  const read = createGitHubReader([21], { token: () => value, fetch: async () => {
    calls++;
    return calls === 1 ? ok() : new Response(secret, { status: 401 });
  } });
  assert.equal((await read()).source, "snapshot");
  assert.equal(calls, 0);
  value = secret;
  assert.equal((await read()).source, "github");
  value += "-rotated";
  assert.deepEqual(await read(), { source: "unavailable", checkedAt: null, recent: [], tracked: [] });
  value = " ";
  assert.deepEqual(await read(true), { source: "snapshot", checkedAt: null, recent: [], tracked: [] });
  assert.equal(calls, 2);
});

test("secondary and primary limits both suppress retries even when forced", async () => {
  let calls = 0, time = start;
  const read = createGitHubReader([21], { token, now: () => time, fetch: async () => {
    if (++calls === 1) return new Response(secret, { status: 429, headers: { "Retry-After": "120" } });
    return Response.json({ data }, { headers: { "X-RateLimit-Remaining": "0",
      "X-RateLimit-Reset": String((start + 900_000) / 1000) } });
  } });
  assert.equal((await read()).source, "unavailable");
  time += 119_999;
  await read(true);
  assert.equal(calls, 1);
  time++;
  assert.equal((await read()).source, "github");
  time = start + 899_999;
  await read(true);
  assert.equal(calls, 2);
  time++;
  await read();
  assert.equal(calls, 3);
});

test("rejects incomplete, mismatched, malformed and oversized responses without partial changes", async () => {
  const rows = (fields: object) => Response.json({ data: { repository: { ...repo, ...fields } } });
  for (const invalid of [
    () => Response.json({ data, errors: [{ message: secret }] }),
    () => rows({ nameWithOwner: "different/repository" }), () => rows({ p75: null }),
    () => rows({ p21: p75 }), () => rows({ p21: { ...p21, headRefOid: "bogus" } }),
    () => rows({ p75: { ...p75, state: "CLOSED" } }),
    () => rows({ recent: { nodes: Array(51).fill(recent.nodes[0]) } }),
    () => rows({ recent: { nodes: [recent.nodes[0], recent.nodes[0]] } }),
    () => rows({ recent: { ...recent, pageInfo: { hasNextPage: true, endCursor: 7 } } }),
    () => rows({ recent: { nodes: [{ ...p21, files: { ...files, nodes: [{ path: "../private" }] } }] } }),
    () => new Response("{malformed"),
    () => new Response(" ".repeat(2 * 1024 * 1024) + JSON.stringify({ data })),
  ]) {
    let time = start;
    const read = createGitHubReader([21, 75], { token, now: () => time,
      fetch: async () => time === start ? ok() : invalid() });
    const initial = await read();
    time += 300_000;
    assert.deepEqual(await read(), { ...initial, source: "stale" });
  }
});

test("pages through recent pull requests with a cursor variable, up to a fixed bound", async () => {
  const row = (number: number) => ({ ...p21, number, state: "OPEN", isDraft: false, files });
  const page = (from: number, next: string | null) => ({ nodes: Array.from({ length: RECENT_PAGE }, (_, i) => row(from + i)),
    pageInfo: { hasNextPage: next !== null, endCursor: next } });
  const bodies: { query: string; variables?: { after?: string } }[] = [];
  const read = createGitHubReader([21, 75], { token, now: () => start, fetch: async (url, init) => {
    const body = JSON.parse(String(init?.body));
    bodies.push(body);
    if (bodies.length === 1) return Response.json({ data: { repository: { ...repo, recent: page(1000, "cursor-1") } } });
    // A tracked pull request on a later page is dropped: the tracked reading represents it.
    const later = page(2000, "cursor-" + bodies.length);
    later.nodes[0] = { ...p21, files, updatedAt: new Date(start + 1000).toISOString() };
    return Response.json({ data: { repository: { nameWithOwner: "Mady356/threadflo", recent: later } } });
  } });
  const result = await read();
  assert.equal(result.source, "github");
  // Two reads reach the bound, and the cursor travels as a variable, never inside the query.
  assert.equal(bodies.length, 2);
  assert.equal(bodies[1].variables?.after, "cursor-1");
  assert.match(bodies[1].query, /after: \$after/);
  assert.doesNotMatch(bodies[1].query, /cursor-1|pullRequest\(number/);
  assert.equal(result.recent.length, RECENT_LIMIT - 1);
  assert.ok(!result.recent.some(p => p.number === 21));
  assert.equal(new Set(result.recent.map(p => p.number)).size, result.recent.length);
});

test("a failed later page keeps the last successful result instead of a partial scan", async () => {
  let time = start, calls = 0;
  const read = createGitHubReader([21, 75], { token, now: () => time, fetch: async () => {
    calls++;
    if (calls === 1) return ok();
    if (calls === 2) return Response.json({ data: { repository: { ...repo, recent: { ...recent, pageInfo: { hasNextPage: true, endCursor: "next" } } } } });
    return new Response("unavailable", { status: 502 });
  } });
  const initial = await read();
  time += 300_000;
  assert.deepEqual(await read(), { ...initial, source: "stale" });
  assert.equal(calls, 3);
});

import test from "node:test";
import assert from "node:assert/strict";
import { inspectSocialSearch, sampleSocialSearch } from "../lib/intelligence/monid-social-sample.mjs";

const endpoint = "/free/reddit/search";
const catalog = { provider: "sft", endpoint, price: { type: "PER_CALL", amount: { value: 0, currency: "USD" } } };
const key = "test-only";

test("catalog can be inspected without a workspace credential", async () => {
  const result = await inspectSocialSearch("reddit", async (url, init) => {
    assert.equal(init.headers, undefined);
    assert.equal(url, "https://api.monid.ai/public/v1/providers/sft/endpoints/%2Ffree%2Freddit%2Fsearch");
    return Response.json(catalog);
  });
  assert.equal(result.endpoint, endpoint);
});

test("only the fixed public search is sent; preserve empty results and missing metrics", async () => {
  for (const data of [{ posts: [] }, { posts: [{ likes: null, title: "Cap" }] }]) {
    const result = await sampleSocialSearch("reddit", key, async (url, init) => {
      if (!init.body) return Response.json(catalog);
      assert.equal(url, "https://api.monid.ai/v1/run");
      assert.equal(init.headers.Authorization, "Bearer " + key);
      assert.deepEqual(JSON.parse(init.body), { provider: "sft", endpoint, input: { body: { query: "baseball caps" } } });
      return Response.json({ status: "COMPLETED", runId: "one", providerResponse: { httpStatus: 200, data } });
    });
    assert.deepEqual(result.data, data);
  }
});

test("pending run reads the same run ID and never submits a second search", async () => {
  let calls = 0;
  const result = await sampleSocialSearch("reddit", key, async (url) => {
    calls++;
    if (calls === 1) return Response.json(catalog);
    if (calls === 2) return Response.json({ status: "READY", runId: "sample" });
    assert.equal(url, "https://api.monid.ai/v1/runs/sample");
    return Response.json({ status: "COMPLETED", output: { posts: [] } });
  });
  assert.equal(calls, 3);
  assert.deepEqual(result.data, { posts: [] });
});

test("reject unsupported platforms, missing credentials and changed prices before running", async () => {
  const unexpected = () => assert.fail("unexpected network request");
  await assert.rejects(inspectSocialSearch("other", unexpected), /Unsupported/);
  await assert.rejects(sampleSocialSearch("youtube", "", unexpected), /KEY is missing/);
  let calls = 0;
  await assert.rejects(sampleSocialSearch("reddit", key, async () => {
    calls++;
    return Response.json({ ...catalog, price: { ...catalog.price, amount: { value: 0.001 } } });
  }), /free search/);
  assert.equal(calls, 1);
});

test("auth, quota and upstream failures remain visible", async () => {
  for (const status of [401, 429]) {
    await assert.rejects(sampleSocialSearch("reddit", key, async (_, init) => init.body
      ? new Response(null, { status }) : Response.json(catalog)), new RegExp(String(status)));
  }
  await assert.rejects(sampleSocialSearch("reddit", key, async (_, init) => Response.json(init.body
    ? { runId: "failed", status: "COMPLETED", providerResponse: { httpStatus: 503 } } : catalog)), /503/);
});

test("an upstream no-match is empty; an unrelated 404 is a failure", async () => {
  const noMatch = { runId: "empty", status: "COMPLETED", providerResponse: { httpStatus: 404 } };
  const reply = body => async (_, init) => init.body ? Response.json(body, { status: 404 }) : Response.json(catalog);
  const result = await sampleSocialSearch("reddit", key, reply(noMatch));
  assert.equal(result.noMatches, true);
  assert.deepEqual(result.data, []);
  await assert.rejects(sampleSocialSearch("reddit", key, reply({})), /HTTP 404/);
});

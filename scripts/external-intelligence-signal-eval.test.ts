/**
 * Signal-versus-noise evaluation for Monid results, plus the signed-in
 * inspection route with a stubbed provider. No credentials, no network.
 *   npm run test:external-intelligence:signal
 */
import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { pathToFileURL } from "node:url";
import { parseWhen, triage, toRunFileEvidence } from "../lib/intelligence/external-research/signal-triage.mjs";
import { loadFixture, referencePredictions, score } from "./external-intelligence-signal-eval.mjs";
import { contentSha, parseRunFile } from "../lib/intelligence/external-research/import";
import { analyse } from "../lib/intelligence/external-research/rules";

const fixture = loadFixture();

test("reference triage separates signal from noise on the labelled set", () => {
  const ref = referencePredictions(fixture);
  const report = score(fixture, ref.predictions, { reasons: ref.reasons });
  assert.equal(report.errors.critical, 0);
  assert.equal(report.errors.major, 0);
  assert.ok(report.pass, report.failures.join("; "));
  assert.equal(ref.reasons["tt-cleveland"], "false_positive");
  assert.equal(ref.reasons["rd-cleveland-q"], "false_positive", "a buyer-shaped question about the Cleveland team is still a false positive");
  assert.equal(ref.reasons["yt-cricket-cap-c1"], "buyer_voice", "an India team cap is not mistaken for the Cleveland case");
  assert.equal(ref.reasons["rd-undated"], "undated");
  assert.equal(ref.reasons["tt-repost"], "duplicate");
  assert.equal(ref.reasons["rd-quote"], "duplicate");
  assert.equal(ref.reasons["yt-meera-again-c1"], "repeated_voice");
});

test("the scorer catches a keyword-match triage that counts noise as signal", () => {
  // Treat every row that matched the query as a buyer signal.
  const naive = Object.fromEntries(Object.keys(fixture.labels).map((id) => [id, "support"]));
  const report = score(fixture, naive);
  assert.equal(report.pass, false);
  assert.equal(report.errors.critical, 8, "every discard item would add a voice");
});

test("the scorer catches a seconds-only timestamp parser", () => {
  const ref = referencePredictions(fixture);
  // TikTok createTime in milliseconds read as seconds lands tens of thousands of years ahead.
  assert.equal(parseWhen(1761976800000), "2025-11-01T06:00:00.000Z");
  assert.equal(parseWhen(1761976800), "2025-11-01T06:00:00.000Z");
  const broken = { ...ref.predictions, "tt-ms-epoch": "needs_more_evidence" };
  const report = score(fixture, broken);
  assert.equal(report.errors.minor, 1);
  assert.equal(report.rows.find((r) => r.id === "tt-ms-epoch")!.severity, "minor");
});

test("missing predictions and wrong retrieval statuses fail the run", () => {
  const ref = referencePredictions(fixture);
  const { ["rd-hinglish"]: _dropped, ...partial } = ref.predictions;
  assert.equal(score(fixture, partial).pass, false);
  const changed = structuredClone(fixture);
  changed.runs.find((r: { id: string }) => r.id === "rd-baseball-caps-india").expected_status = "failed";
  assert.equal(score(changed, ref.predictions).pass, false, "a confirmed empty search is not a failure");
});

test("triage drafts import into the External Intelligence run file and its rules agree", () => {
  const decisions = triage(fixture.runs.map((r: { result: unknown }) => r.result), { collectedAt: fixture.collected_at });
  const evidence = toRunFileEvidence(decisions, { collectedAt: fixture.collected_at });
  const run = parseRunFile({
    schema: "threadflo.external-intelligence.run/v1",
    evidence_class: "synthetic_demo",
    run: { id: "signal-eval-draft", collected_at: fixture.collected_at, method: "signal triage draft over synthetic Monid rows", researcher: "fixture", notes: null },
    catalogue_baseline: [{ product: "Classic cotton cap", url: "https://example.com/synthetic/shop/classic-cotton-cap", checked_at: fixture.collected_at, verified: true, answers: { fit: "not_stated" } }],
    retrievals: [],
    evidence,
  });
  const a = analyse("synthetic_demo", [{ ...run, run_key: run.run.id, content_sha: contentSha(run), imported_at: "2026-12-11T00:00:00Z" }]);
  const fit = a.themes.find((t) => t.theme === "fit")!;
  assert.equal(a.falsePositives.length, 4, "two Cleveland results, the market-cap post and the removed video");
  // Undated buyer items do not count (founder decision, 11 Dec 2026), and since 12 Dec buyer
  // items older than 24 months are history (founder decision), so the stale 2019 post that the
  // triage keeps as needs_more_evidence no longer counts either: the rules and triage now agree.
  const supports = evidence.filter((e, i) => decisions[i].label === "support" && e.stance !== "contradicts").length;
  assert.equal(supports, 5);
  assert.equal(fit.buyerVoices.length, supports);
  assert.equal(fit.historicalVoices.length, 1, "rd-stale is kept as history");
  assert.equal(fit.contraryVoices.length, 1);
  assert.equal(fit.outcome, "supports_test");
});

// ---- Signed-in inspection route, stubbed provider -------------------------------------------

const OPERATOR = "30000000-0000-4000-8000-0000000000a1";
const MERCHANT = "30000000-0000-4000-8000-0000000000b1";
const root = pathToFileURL(process.cwd() + "/").href;
let signedIn: { id: string; role: string } | null = null;
mock.module(new URL("lib/server/auth.ts", root).href, { namedExports: { getCurrentUser: async () => signedIn } });

const stubRows = fixture.runs.find((r: { id: string }) => r.id === "rd-baseball-caps").result.data;
const catalog = (endpoint: string) => ({ provider: "sft", endpoint, summary: "stub", price: { type: "PER_CALL", amount: { value: 0, currency: "USD" } } });
type Call = { url: string; method: string; auth: string | null };
async function withStubbedProvider<T>(fn: (calls: Call[]) => Promise<T>) {
  const calls: Call[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url, method: init?.method ?? "GET", auth: headers.Authorization ?? null });
    if (!url.startsWith("https://api.monid.ai/")) throw new Error(`unexpected network call ${url}`);
    if (url.includes("/public/v1/providers/sft/endpoints/")) return Response.json(catalog(decodeURIComponent(url.split("/endpoints/")[1])));
    if (url.endsWith("/v1/run")) return Response.json({ runId: "stub-run", status: "COMPLETED", providerResponse: { httpStatus: 200, data: stubRows } });
    throw new Error(`unstubbed ${url}`);
  }) as typeof fetch;
  try {
    return await fn(calls);
  } finally {
    globalThis.fetch = real;
  }
}
const route = () => import(new URL("app/api/internal/intelligence/social-sample/route.ts", root).href);
const at = (q: string) => `http://localhost:3000/api/internal/intelligence/social-sample${q}`;
const post = (q: string, headers: Record<string, string> = { "content-type": "application/json", origin: "http://localhost:3000" }) => new Request(at(q), { method: "POST", headers, body: "{}" });

test("inspection route: operator, ordinary merchant and signed-out caller", async (t) => {
  process.env.THREADFLO_OPERATOR_USER_IDS = OPERATOR;
  const { GET, POST } = await route();
  const savedKey = process.env.MONID_API_KEY;
  t.after(() => { signedIn = null; if (savedKey === undefined) delete process.env.MONID_API_KEY; else process.env.MONID_API_KEY = savedKey; });

  await t.test("signed out and ordinary merchant get not found and reach no provider", async () => {
    process.env.MONID_API_KEY = "stub-only";
    for (const user of [null, { id: MERCHANT, role: "owner" }]) {
      signedIn = user;
      await withStubbedProvider(async (calls) => {
        assert.equal((await GET(new Request(at("?platform=reddit")))).status, 404);
        assert.equal((await GET(new Request(at("?platform=other")))).status, 404, "no hint that the platform list exists");
        const res = await POST(post("?platform=reddit"));
        assert.equal(res.status, 404);
        assert.deepEqual(await res.json(), { error: "Not found" });
        assert.equal(calls.length, 0);
      });
    }
  });

  await t.test("operator inspects the free catalogue entry without a credential", async () => {
    signedIn = { id: OPERATOR, role: "owner" };
    delete process.env.MONID_API_KEY;
    await withStubbedProvider(async (calls) => {
      const res = await GET(new Request(at("?platform=reddit")));
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("cache-control"), "private, no-store");
      assert.equal((await res.json()).endpoint, "/free/reddit/search");
      assert.equal(calls.length, 1);
      assert.equal(calls[0].auth, null, "the catalogue is read without a key");
      assert.equal((await GET(new Request(at("?platform=other")))).status, 400);
      assert.equal((await POST(post("?platform=reddit"))).status, 503, "no key: refuse before any search");
      assert.equal(calls.length, 1);
    });
  });

  await t.test("operator search returns stubbed rows that the triage can label", async () => {
    signedIn = { id: OPERATOR, role: "owner" };
    process.env.MONID_API_KEY = "stub-only";
    await withStubbedProvider(async (calls) => {
      const res = await POST(post("?platform=reddit"));
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.query, "baseball caps");
      assert.equal(calls.filter((c) => c.method === "POST").length, 1, "exactly one search");
      assert.equal(calls.find((c) => c.method === "POST")!.auth, "Bearer stub-only");
      const labels = Object.fromEntries(triage([body], { collectedAt: fixture.collected_at }).map((d) => [d.id, d.label]));
      // Alone, the Reddit quote has no original in the batch, so it looks like a fresh voice.
      // Copies are only caught when every run of an experiment is triaged together.
      assert.equal(labels["rd-quote"], "support");
      for (const id of Object.keys(labels).filter((x) => x !== "rd-quote")) assert.equal(labels[id], fixture.labels[id].label, id);
    });
  });

  await t.test("cross-origin and form posts are refused for everyone", async () => {
    signedIn = { id: OPERATOR, role: "owner" };
    await withStubbedProvider(async (calls) => {
      assert.equal((await POST(post("?platform=reddit", { "content-type": "application/json", origin: "https://evil.example" }))).status, 403);
      assert.equal((await POST(post("?platform=reddit", { "content-type": "application/x-www-form-urlencoded", origin: "http://localhost:3000" }))).status, 415);
      assert.equal(calls.length, 0);
    });
  });
});

/**
 * External Intelligence evidence rules and run-file import (no database, no provider).
 *   node --import tsx --test scripts/external-intelligence-rules.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { contentSha, parseRunFile, RunFileError } from "../lib/intelligence/external-research/import";
import { analyse, compareSources } from "../lib/intelligence/external-research/rules";
import type { StoredRun } from "../lib/intelligence/external-research/contracts";

const load = (name: string) => JSON.parse(readFileSync(`fixtures/external-intelligence/${name}.json`, "utf8"));
const stored = (raw: unknown): StoredRun => {
  const f = parseRunFile(raw);
  return { ...f, run_key: f.run.id, content_sha: contentSha(f), imported_at: "2026-12-11T00:00:00Z" };
};

test("fit question: two dated independent buyers plus a verified gap support a test", () => {
  const a = analyse("synthetic_demo", [stored(load("fit-question-worth-testing"))]);
  const fit = a.themes.find((t) => t.theme === "fit")!;
  assert.equal(fit.outcome, "supports_test");
  assert.equal(fit.rawBuyerMentions, 4, "question, its repost, the undated Reddit post and the dated YouTube return");
  assert.equal(fit.buyerVoices.length, 2, "the repost counts once");
  assert.deepEqual(fit.undatedVoices.map((v) => v.clusters[0].representative.item.id), ["rd-tight-1"], "undated buyer post is shown, not counted");
  assert.equal(fit.creatorClaims.length, 1, "creator advice is separate evidence");
  assert.equal(fit.sellerPromotions.length, 1);
  assert.equal(fit.contraryVoices.length, 1);
  assert.equal(fit.page.status, "gap_verified");
  assert.equal(a.overall.outcome, "supports_test");
  assert.equal(a.overall.theme, "fit");
  assert.equal(a.coverage.status, "complete", "a confirmed empty result is not a failure");
  assert.equal(a.falsePositives.length, 1);
  assert.match(a.falsePositives[0].item.relevance_note!, /Cleveland/);
  assert.ok(a.limitations.some((l) => /Synthetic/.test(l)));
  assert.ok(a.limitations.some((l) => /no publication date/.test(l)), "undated Reddit post is flagged");
  assert.ok(a.limitations.some((l) => /impact is unmeasured/.test(l)));
});

test("undated buyer posts never count toward the threshold (founder decision)", () => {
  const f = load("fit-question-worth-testing");
  f.evidence = f.evidence.filter((e: { id: string }) => e.id !== "yt-fit-c12");
  const fit = analyse("synthetic_demo", [stored(f)]).themes.find((t) => t.theme === "fit")!;
  assert.equal(fit.buyerVoices.length, 1);
  assert.equal(fit.undatedVoices.length, 1);
  assert.equal(fit.outcome, "lead", "one dated voice plus one undated voice is still only a lead");
  assert.ok(fit.reasons.some((r) => /no publication date and does not count/.test(r)));
  // Dating the same post makes it count.
  f.evidence.find((e: { id: string }) => e.id === "rd-tight-1").published_at = "2026-11-01";
  assert.equal(analyse("synthetic_demo", [stored(f)]).themes.find((t) => t.theme === "fit")!.outcome, "supports_test");
});

test("promising-looking finding collapses to one voice after deduplication", () => {
  const a = analyse("synthetic_demo", [stored(load("dismissed-after-dedup"))]);
  const t = a.themes.find((x) => x.theme === "colour_fastness")!;
  assert.equal(t.rawBuyerMentions, 4);
  assert.equal(t.buyerVoices.length, 1, "repost, quote of the original and the same author again are one voice");
  assert.equal(t.outcome, "lead");
  assert.equal(a.overall.outcome, "lead");
});

test("thin run: failed retrieval means coverage unknown and no decision", () => {
  const a = analyse("synthetic_demo", [stored(load("too-little-evidence"))]);
  assert.equal(a.overall.outcome, "insufficient");
  assert.match(a.overall.headline, /coverage is unknown/);
  assert.equal(a.coverage.status, "unknown");
  assert.equal(a.coverage.failed.length, 1);
  assert.equal(a.themes.find((t) => t.theme === "fit")!.page.status, "unverified");
  assert.equal(a.totals.buyerVoices, 0, "an undated creator guide is not buyer evidence");
});

test("re-collecting the same hits in a second run does not inflate counts", () => {
  const first = load("fit-question-worth-testing");
  const second = { ...first, run: { ...first.run, id: "demo-fit-rerun" } };
  const once = analyse("synthetic_demo", [stored(first)]);
  const twice = analyse("synthetic_demo", [stored(first), stored(second)]);
  assert.equal(twice.totals.buyerVoices, once.totals.buyerVoices);
  assert.equal(twice.themes[0].buyerVoices.length, 2);
  assert.equal(twice.themes[0].outcome, "supports_test");
});

test("a verified page that already answers the theme does not support a test", () => {
  const f = load("fit-question-worth-testing");
  for (const c of f.catalogue_baseline) c.answers.fit = "answered";
  assert.equal(analyse("synthetic_demo", [stored(f)]).themes.find((t) => t.theme === "fit")!.outcome, "already_answered");
});

test("an unverified catalogue check keeps two voices a lead", () => {
  const f = load("fit-question-worth-testing");
  for (const c of f.catalogue_baseline) c.verified = false;
  assert.equal(analyse("synthetic_demo", [stored(f)]).themes.find((t) => t.theme === "fit")!.outcome, "lead");
});

test("contrary voices that match the support block a proposal", () => {
  const f = load("fit-question-worth-testing");
  f.evidence.push({ ...f.evidence.find((e: { id: string }) => e.id === "yt-fit-c9"), id: "yt-fit-c10", url: "https://example.com/synthetic/youtube/how-a-cap-should-fit#c10", author: "another_buyer", excerpt: "Strap means one size really does fit me." });
  assert.equal(analyse("synthetic_demo", [stored(f)]).themes.find((t) => t.theme === "fit")!.outcome, "lead");
});

test("source comparison reports denominators, unique voices and missing fields", () => {
  const rows = compareSources([stored(load("fit-question-worth-testing"))]);
  const yt = rows.find((r) => r.source === "youtube")!;
  const rd = rows.find((r) => r.source === "reddit")!;
  const tt = rows.find((r) => r.source === "tiktok")!;
  assert.deepEqual([yt.hitsReviewed, yt.hitsReturned, yt.commentsReviewed, yt.commentsAvailable, yt.calls], [10, 20, 30, 78, 5]);
  assert.equal(yt.buyerVoices, 2, "rahul_k and ankit_d; the TikTok repost is rahul_k's voice");
  assert.equal(tt.buyerVoices, 1);
  assert.equal(tt.uniqueVoices, 0, "TikTok only reposted YouTube");
  assert.equal(rd.buyerVoices, 0, "Reddit's only buyer post is undated");
  assert.equal(tt.falsePositives, 1);
  assert.deepEqual(rd.missingFields, ["body", "comment_count", "published_at", "score"]);
});

test("import rejects malformed files with every problem listed", () => {
  const bad = load("fit-question-worth-testing");
  bad.schema = "v0";
  bad.evidence[0].url = "javascript:alert(1)";
  bad.evidence[1].id = bad.evidence[0].id;
  bad.evidence[2].evidence_type = "buyer";
  bad.retrievals[0].hits_reviewed = 99;
  try {
    parseRunFile(bad);
    assert.fail("should reject");
  } catch (e) {
    assert.ok(e instanceof RunFileError);
    const all = e.problems.join("\n");
    for (const p of [/schema/, /public http/, /repeated/, /evidence_type/, /exceeds hits_returned/]) assert.match(all, p);
  }
});

test("content hash ignores key order and changes with content", () => {
  const f = load("fit-question-worth-testing");
  const reordered = structuredClone(Object.fromEntries(Object.entries(f).reverse()));
  assert.equal(contentSha(parseRunFile(f)), contentSha(parseRunFile(reordered)));
  f.evidence[0].paraphrase += " (edited)";
  assert.notEqual(contentSha(parseRunFile(f)), contentSha(parseRunFile(reordered)));
});

// ---- Founder decisions of 12 Dec 2026 ------------------------------------------------------

const buyer = (id: string, author: string, published_at: string | null, theme = "fit") => ({
  id, source: "reddit", url: `https://reddit.example/${id}`, author, published_at, evidence_type: "buyer_question",
  theme, stance: "supports", relevance: "relevant", paraphrase: `${author} asks about ${theme}`,
});
const seller = (id: string, author: string, theme = "fit", source = "competitor_listing") => ({
  id, source, url: `https://${author}.example/p#${theme}`, author, evidence_type: "seller_promotion",
  theme, stance: "supports", relevance: "relevant", paraphrase: `${author} states ${theme}`,
});
const runWith = (evidence: unknown[], answers: Record<string, string> = { fit: "not_stated" }) => ({
  schema: "threadflo.external-intelligence.run/v1", evidence_class: "synthetic_demo",
  run: { id: `r-${evidence.length}-${Object.values(answers).join("")}`, collected_at: "2026-12-12T00:00:00Z", method: "unit" },
  catalogue_baseline: [{ product: "Cap", checked_at: "2026-12-12", verified: true, answers }],
  retrievals: [{ source: "reddit", query: "q", status: "ok" }],
  evidence,
});

test("buyer evidence older than 24 months is history and does not count (founder decision)", () => {
  const a = analyse("synthetic_demo", [stored(runWith([buyer("a", "u1", "2024-12-11"), buyer("b", "u2", "2024-12-13"), buyer("c", "u3", "2026-11-01")]))]);
  const fit = a.themes.find((t) => t.theme === "fit")!;
  assert.equal(a.asOf, "2026-12-12T00:00:00Z");
  assert.equal(fit.buyerVoices.length, 2, "13 Dec 2024 is inside the window; 11 Dec 2024 is not");
  assert.equal(fit.historicalVoices.length, 1);
  assert.equal(fit.outcome, "supports_test");
  assert.ok(fit.reasons.some((r) => /older than 24 months/.test(r)));
  const old = analyse("synthetic_demo", [stored(runWith([buyer("a", "u1", "2023-01-01"), buyer("b", "u2", "2022-06-01")]))]).themes.find((t) => t.theme === "fit")!;
  assert.equal(old.outcome, "insufficient");
  assert.equal(old.historicalVoices.length, 2);
});

test("two verified competitor gaps suggest a low-risk experiment, labelled as competitive observation (founder decision)", () => {
  const a = analyse("synthetic_demo", [stored(runWith([seller("s1", "brand-a"), seller("s2", "brand-b"), seller("s3", "brand-b", "fit")].map((e, i) => ({ ...e, id: `s${i}` }))))]);
  const fit = a.themes.find((t) => t.theme === "fit")!;
  assert.equal(fit.outcome, "competitor_gap_experiment");
  assert.equal(fit.basis, "competitive_observation");
  assert.deepEqual(fit.competitorGap.sellers, ["brand-a", "brand-b"]);
  assert.equal(a.totals.buyerVoices, 0);
  assert.ok(a.limitations.some((l) => /not on customer demand/.test(l)));
});

test("competitor gaps need two independent competitors, a verified gap, and real competitor pages", () => {
  const one = analyse("synthetic_demo", [stored(runWith([seller("s1", "brand-a")]))]).themes.find((t) => t.theme === "fit")!;
  assert.equal(one.outcome, "insufficient");
  const answered = analyse("synthetic_demo", [stored(runWith([seller("s1", "brand-a"), seller("s2", "brand-b")], { fit: "answered" }))]).themes.find((t) => t.theme === "fit")!;
  assert.notEqual(answered.outcome, "competitor_gap_experiment");
  const promos = analyse("synthetic_demo", [stored(runWith([seller("s1", "brand-a", "fit", "instagram"), seller("s2", "brand-b", "fit", "instagram")]))]).themes.find((t) => t.theme === "fit")!;
  assert.equal(promos.outcome, "insufficient", "seller posts on social media are not verified competitor pages");
  const demand = analyse("synthetic_demo", [stored(runWith([seller("s1", "brand-a"), seller("s2", "brand-b"), buyer("a", "u1", "2026-10-01"), buyer("b", "u2", "2026-10-02")]))]).themes.find((t) => t.theme === "fit")!;
  assert.equal(demand.outcome, "supports_test", "customer demand outranks a competitive gap");
  assert.equal(demand.basis, "customer_demand");
});

/** Phase 7 review over the real Next API with fresh local Auth accounts. Engineering fixtures only. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type pg from "pg";

type Actor = { id: string; token: string; tag: string; role: string };
type Response = { status: number; json: any };
type Input = {
  api: (token: string | null, path: string, body?: unknown) => Promise<Response>;
  db: pg.Client;
  pass: (id: string, actor: string, scope: string, entry: string, expected: string, observed: string, trace?: unknown) => void;
  base: string; businessId: string; entityId: string; referenceId: string; identityId: string; identityName: string; productId: string;
  reviewerOne: Actor; reviewerTwo: Actor; adjudicator: Actor; denied: Actor; run: string;
};

export async function phase7AuthenticatedReview(i: Input) {
  const path = "/api/vision/motif-identities/reviews";
  const post = async (actor: Actor, body: object) => i.api(actor.token, path, { entityId: i.entityId, ...body });
  const ok = async (actor: Actor, body: object) => {
    const response = await post(actor, body);
    assert.equal(response.status, 200, `Phase7 review expected 200: ${JSON.stringify(response.json)}`);
    return response.json.saved;
  };
  const status = async () => {
    const response = await i.api(i.adjudicator.token, `${path}?entity=${i.entityId}&reference=${i.referenceId}`);
    assert.equal(response.status, 200); return response.json;
  };
  const key = (suffix: string) => `phase7-auth-${i.run}-${suffix}`;
  const snapshots = async () => (await i.db.query(`select
    (select count(*)::int from clothing_profiles where business_id=$1) profiles,
    (select count(*)::int from vision_attribute_promotions where business_id=$1) promotions,
    (select to_jsonb(p) from products p where id=$2) product`, [i.businessId, i.productId])).rows[0];
  const before = await snapshots();
  const source = (await i.db.query("select public.motif_review_source_pin($1,$2,$3) pin", [i.businessId, i.entityId, i.referenceId])).rows[0].pin;
  assert.equal(before.profiles, 0, "fixture starts without an auto-created Passport");
  assert.notEqual(i.reviewerOne.id, i.reviewerTwo.id);
  assert.ok(![i.reviewerOne.id, i.reviewerTwo.id].includes(i.adjudicator.id));
  const prior = (await i.db.query("select count(*)::int n from vision_motif_suggestion_exposures where reviewer_id=any($1::uuid[])", [[i.reviewerOne.id, i.reviewerTwo.id]])).rows[0];
  assert.equal(prior.n, 0, "fresh reviewer accounts have no recorded suggestion or label exposure");
  for (const actor of [i.reviewerOne, i.reviewerTwo]) {
    const listed = await i.api(actor.token, `${path}?entity=${i.entityId}`);
    assert.equal(listed.status, 200);
    assert.ok(Array.isArray(listed.json), "blinded roster is an array");
    assert.ok(listed.json.some((row: any) => row.referenceId === i.referenceId), "current reference appears in blinded roster");
    for (const row of listed.json) assert.deepEqual(Object.keys(row).sort(), ["referenceId", "revision"], "roster has only explicit allowed fields");
    for (const forbidden of [i.identityId, i.identityName, i.productId]) assert.equal(JSON.stringify(listed.json).includes(forbidden), false, "blinded roster reveals no known identity or product");
  }
  const beginOne = await ok(i.reviewerOne, { action: "begin", referenceId: i.referenceId, idempotencyKey: key("one") });
  const beginTwo = await ok(i.reviewerTwo, { action: "begin", referenceId: i.referenceId, idempotencyKey: key("two") });
  for (const opened of [beginOne, beginTwo]) {
    assert.deepEqual(Object.keys(opened).sort(), ["assetId", "geometry", "priorExposure", "referenceId", "revision", "sessionId", "startedAt"].sort());
    assert.equal(opened.priorExposure, false);
    for (const forbidden of [i.identityId, i.identityName, i.productId]) assert.equal(JSON.stringify(opened).includes(forbidden), false);
    assert.deepEqual([opened.referenceId, opened.revision, opened.assetId, opened.geometry], [i.referenceId, source.referenceRevision, source.assetId, source.geometry]);
  }
  for (const [actor, opened] of [[i.reviewerOne, beginOne], [i.reviewerTwo, beginTwo]] as const) {
    const image = await fetch(`${i.base}/api/capture/assets/${opened.assetId}`, { headers: { authorization: `Bearer ${actor.token}` } });
    assert.equal(image.status, 200, "fresh reviewer can retrieve the actual private photograph through authorized Next API");
    assert.match(image.headers.get("cache-control") || "", /private/);
    assert.equal(createHash("sha256").update(Buffer.from(await image.arrayBuffer())).digest("hex"), source.photographSha256, "blinded source photograph hash is exact");
  }
  const denied = await post(i.denied, { action: "begin", referenceId: i.referenceId, idempotencyKey: key("sales-denied") });
  assert.equal(denied.status, 403);
  i.pass("P7-1", "two fresh manager Auth JWTs; sales JWT", "A/Shop", "GET/POST /api/vision/motif-identities/reviews; authorized private photo GET", "real unexposed accounts receive an allowlisted blinded roster/session and exact private photograph without identity/product/model answers; sales refused", "both priorExposure=false; no prior exposure rows; exact photograph hashes; sales 403", { reference: i.referenceId, sessions: [beginOne.sessionId, beginTwo.sessionId] });

  // The two typed judgments deliberately conflict. These are scripted fixture judgments, not empirical human labels.
  const decisionOneBody = { action: "decide", sessionId: beginOne.sessionId, decision: "identity", identityName: i.identityName, description: "Scripted engineering fixture judgment entered without reading model suggestions or prior labels", independent: true, modelSuggestionsVisible: false };
  const decisionOne = await ok(i.reviewerOne, decisionOneBody);
  const replay = await ok(i.reviewerOne, decisionOneBody);
  assert.equal(replay.id, decisionOne.id, "same committed decision replays without another decision");
  const decisionTwo = await ok(i.reviewerTwo, { action: "decide", sessionId: beginTwo.sessionId, decision: "novel", description: "Deliberately conflicting scripted fixture judgment to exercise independent adjudication", independent: true, modelSuggestionsVisible: false });
  for (const decision of [decisionOne, decisionTwo]) {
    assert.equal(decision.label_independence, "independent");
    assert.equal(decision.model_suggestions_visible, false);
    assert.equal(decision.prior_label_visible, false);
  }
  assert.deepEqual((await i.db.query("select public.motif_review_source_pin($1,$2,$3) pin", [i.businessId, i.entityId, i.referenceId])).rows[0].pin, source, "reference source pins remained current through commitment");
  const identity = (await i.db.query("select revision from vision_motif_identities where id=$1", [i.identityId])).rows[0];
  assert.deepEqual(decisionOne.source_pin, source);
  assert.deepEqual(decisionTwo.source_pin, source);
  assert.deepEqual([decisionOne.identity_id, decisionOne.identity_revision], [i.identityId, identity.revision]);
  const conflict = await status();
  assert.deepEqual([conflict.disagreement, conflict.eligible, conflict.reason], [true, false, "review_disagreement"]);
  assert.deepEqual(new Set(conflict.decisionIds), new Set([decisionOne.id, decisionTwo.id]));
  i.pass("P7-2", "fresh reviewer one → identity; fresh reviewer two → novel", "A/Shop", "POST review decide; trusted DB read for pins", "both decisions independent with exact current reference/photo/region/vector pins; current identity revision; replay stable; disagreement prevents eligibility", "independent/independent; exact source pins; review_disagreement; eligible=false", { decisions: conflict.decisionIds, referenceRevision: source.referenceRevision, vectorSha256: source.vectorSha256, identityRevision: identity.revision });

  const adjudicationBody = { action: "adjudicate", referenceId: i.referenceId, selectedDecisionId: decisionOne.id, decisionIds: conflict.decisionIds, rationale: "A different authorized fixture actor resolves the deliberately scripted disagreement", idempotencyKey: key("adjudicate") };
  assert.equal((await post(i.reviewerOne, adjudicationBody)).status, 403, "a decision author cannot adjudicate");
  assert.equal((await post(i.adjudicator, { ...adjudicationBody, decisionIds: [decisionOne.id], idempotencyKey: key("incomplete-roster") })).status, 409, "the full exact roster is required");
  const adjudication = await ok(i.adjudicator, adjudicationBody);
  const final = await status();
  assert.deepEqual([final.eligible, final.disagreement, final.identityId, final.identityRevision, final.adjudicationId], [true, true, i.identityId, identity.revision, adjudication.id]);
  assert.deepEqual([final.referenceId, final.referenceRevision, final.vectorSha256], [i.referenceId, source.referenceRevision, source.vectorSha256]);
  assert.equal(final.acceptedSuggestion, false);
  assert.equal(final.labelIndependence, "independent");
  assert.deepEqual(await snapshots(), before, "blind decisions and adjudication do not auto-promote a Passport or write product fields");
  i.pass("P7-3", `fresh reviewers → different ${i.adjudicator.role} Auth JWT`, "A/Shop", "POST review adjudicate", "author adjudication 403; incomplete roster 409; different governor resolves exact roster; provenance eligible with current pins and no automatic promotion/product write", "403; 409; separate adjudication 200; Passport/promotion/product state unchanged", { adjudication: adjudication.id, adjudicator: i.adjudicator.id, eligible: final.eligible, engineeringFixtureJudgmentsOnly: true });
}

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { STUB_GRANTS, STUB_SCHEMA, id, migrationSql, seedReference } from "./vision-motif-identity-fixture.mjs";

const db = new PGlite({ extensions: { pgcrypto } });
await db.waitReady;
const business = id(1);
const otherBusiness = id(2);
const manager = id(10);
const purchaser = id(11);
const secondManager = id(12);
const entity = id(20);
const otherEntity = id(21);
const refs = { A: id(70), B: id(71), C: id(72), D: id(73), unreviewed: id(74), draft: id(75), foreign: id(76), split: id(77), E: id(78), F: id(79), G: id(80), H: id(81), I: id(82), J: id(83), K: id(84), L: id(85) };
const sources = {};
let keyCounter = 0;

async function decide(action, input, { actor = manager, role = "manager", key = `phase4-key-${++keyCounter}`, ent = entity, biz = business } = {}) {
  const result = await db.query("select public.decide_motif_identity($1,$2,$3,$4,$5,$6,$7::jsonb) as row", [biz, actor, role, ent, key, action, JSON.stringify(input)]);
  return result.rows[0].row;
}
async function catalogue(actor = manager, role = "manager", ent = entity) {
  return (await db.query("select public.read_motif_identities($1,$2,$3,$4) as c", [business, actor, role, ent])).rows[0].c;
}
async function identity(identityId) {
  return (await db.query("select * from vision_motif_identities where id=$1", [identityId])).rows[0];
}
async function current(identityId, referenceId) {
  return (await db.query("select * from vision_motif_identity_associations where identity_id=$1 and reference_id=$2 and superseded_at is null", [identityId, referenceId])).rows[0];
}
async function asSuper(fn) {
  await db.query("reset role");
  try { return await fn(); } finally { await db.query("set role service_role"); }
}

try {
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls; ${STUB_SCHEMA}
    insert into public.products values ('${id(900)}','${business}','Peacock saree','{"attributesAccepted":false,"motifIdentityAccepted":false}');
    insert into public.purchases values ('${id(901)}','${business}',1200);`);
  for (const sql of await migrationSql()) await db.exec(sql);
  const operationalBefore = (await db.query("select (select jsonb_agg(to_jsonb(p)) from products p) as p, (select jsonb_agg(to_jsonb(x)) from purchases x) as x")).rows[0];

  let base = 1000;
  for (const [name, ref] of Object.entries(refs)) {
    sources[name] = await seedReference((sql, params) => db.query(sql, params), {
      ref, base, business, owner: purchaser, entity: name === "foreign" ? otherEntity : entity, targetType: name === "draft" ? "draft" : "product", reviewed: name !== "unreviewed",
    });
    base += 10;
  }
  await db.exec(`${STUB_GRANTS} set role service_role;`);

  // 1. Reviewed reference A -> proposed identity X, confirmed by a manager.
  const proposed = await decide("propose", { referenceId: refs.A, name: "Peacock drawing 1" }, { actor: purchaser, role: "purchase", key: "phase4-propose-x" });
  const X = proposed.identity.id;
  assert.equal(proposed.identity.status, "proposed");
  assert.equal(proposed.kind, "identity_proposed");
  assert.notEqual(X, refs.A);
  assert.equal((await current(X, refs.A)).state, "proposed");
  const replay = await decide("propose", { referenceId: refs.A, name: "Peacock drawing 1" }, { actor: purchaser, role: "purchase", key: "phase4-propose-x" });
  assert.equal(replay.identity.id, X);
  assert.equal(replay.replayed, true);
  await assert.rejects(decide("propose", { referenceId: refs.A, name: "Different name" }, { actor: purchaser, role: "purchase", key: "phase4-propose-x" }), /idempotency_conflict/);
  assert.equal((await db.query("select count(*)::int as c from vision_motif_identities")).rows[0].c, 1);
  await assert.rejects(decide("confirm", { identityId: X, expectedRevision: 1 }, { actor: purchaser, role: "purchase" }), /identity_denied/);
  await assert.rejects(decide("associate", { identityId: X, referenceId: refs.A, state: "accepted", expectedAssociationId: (await current(X, refs.A)).id }), /identity_state/);
  const confirmed = await decide("confirm", { identityId: X, expectedRevision: 1 });
  assert.equal(confirmed.identity.status, "confirmed");
  assert.equal(confirmed.identity.confirmed_by, manager);
  await assert.rejects(decide("confirm", { identityId: X, expectedRevision: 1 }), /revision_conflict/);
  await decide("associate", { identityId: X, referenceId: refs.A, state: "accepted", expectedAssociationId: (await current(X, refs.A)).id });
  console.log("PASS reviewed reference proposes an identity, a manager confirms it, and replays are idempotent");

  // 2. Invalid evidence is refused.
  await assert.rejects(decide("propose", { referenceId: refs.unreviewed, name: "Unreviewed" }), /evidence_ineligible/);
  await assert.rejects(decide("propose", { referenceId: refs.draft, name: "Draft" }), /evidence_ineligible/);
  await assert.rejects(decide("propose", { referenceId: refs.foreign, name: "Other branch" }), /evidence_ineligible/);
  await assert.rejects(decide("associate", { identityId: X, referenceId: refs.draft, state: "proposed" }), /evidence_ineligible/);
  await assert.rejects(decide("associate", { identityId: X, referenceId: refs.foreign, state: "proposed" }), /evidence_ineligible/);
  await assert.rejects(decide("associate", { identityId: X, referenceId: refs.B, state: "proposed" }, { biz: otherBusiness }), /identity_not_found/);
  await assert.rejects(decide("associate", { identityId: X, referenceId: refs.B, state: "proposed" }, { ent: otherEntity }), /identity_not_found/);
  await assert.rejects(decide("associate", { identityId: X, referenceId: refs.B, state: "proposed" }, { role: "sales" }), /identity_denied/);
  await assert.rejects(decide("associate", { identityId: X, referenceId: refs.B, state: "accepted" }, { actor: purchaser, role: "purchase" }), /identity_denied/);
  // A disputed inclusion makes the crop ineligible again.
  await db.query("insert into vision_motif_review_events(id,business_id,actor_id,reference_id,kind,decision) values($1,$2,$3,$4,'inclusion','reject_inclusion')", [id(500), business, secondManager, refs.D]);
  await assert.rejects(decide("associate", { identityId: X, referenceId: refs.D, state: "proposed" }), /evidence_ineligible/);
  console.log("PASS unreviewed, disputed, draft, cross-branch, cross-business, and unauthorized evidence is refused");

  // 3. Associate B to X by mistake, then correct it to a second identity Y.
  await decide("associate", { identityId: X, referenceId: refs.B, state: "accepted" });
  const Y = (await decide("propose", { referenceId: refs.C, name: "Peacock drawing 2" })).identity.id;
  await decide("confirm", { identityId: Y, expectedRevision: 1 });
  await decide("associate", { identityId: Y, referenceId: refs.C, state: "accepted", expectedAssociationId: (await current(Y, refs.C)).id });
  await assert.rejects(decide("associate", { identityId: Y, referenceId: refs.B, state: "accepted" }), /association_contradiction/);
  const mistaken = await current(X, refs.B);
  await assert.rejects(decide("associate", { identityId: X, referenceId: refs.B, state: "removed", expectedAssociationId: mistaken.id }), /rationale_required/);
  // A second reviewer acting on a stale view is refused instead of silently overwriting.
  await decide("associate", { identityId: X, referenceId: refs.B, state: "removed", expectedAssociationId: mistaken.id, rationale: "Different feather count" });
  await assert.rejects(decide("associate", { identityId: X, referenceId: refs.B, state: "uncertain", expectedAssociationId: mistaken.id }, { actor: secondManager }), /association_conflict/);
  await decide("associate", { identityId: Y, referenceId: refs.B, state: "accepted" });
  await decide("associate", { identityId: X, referenceId: refs.C, state: "rejected", rationale: "Tail drawn differently" }, { actor: purchaser, role: "purchase" });
  const history = (await db.query("select state, superseded_at is not null as closed from vision_motif_identity_associations where identity_id=$1 and reference_id=$2 order by decided_at, id", [X, refs.B])).rows;
  assert.deepEqual(history.map(row => [row.state, row.closed]), [["accepted", true], ["removed", false]]);
  console.log("PASS a mistaken association is corrected with history and stale edits are refused");

  // 4. Rename keeps the UUID; aliases never imply equal identity.
  const renamed = await decide("rename", { identityId: X, expectedRevision: (await identity(X)).revision, name: "Peacock, raised tail" });
  assert.equal(renamed.identity.id, X);
  assert.equal(renamed.identity.working_name, "Peacock, raised tail");
  await decide("alias", { identityId: X, alias: "Mor" }, { actor: purchaser, role: "purchase" });
  await decide("alias", { identityId: Y, alias: "Mor" }, { actor: purchaser, role: "purchase" });
  await assert.rejects(decide("alias", { identityId: X, alias: "mor" }), /alias_exists/);
  console.log("PASS rename keeps the identity UUID and a shared alias does not join identities");

  // 5. Merge X into Y, reverse it, and check that distinct-confirmed identities cannot merge.
  const xRevision = (await identity(X)).revision;
  const yRevision = (await identity(Y)).revision;
  await assert.rejects(decide("merge", { identityId: X, targetIdentityId: Y, expectedRevision: xRevision, targetExpectedRevision: yRevision }), /rationale_required/);
  await assert.rejects(decide("merge", { identityId: X, targetIdentityId: Y, expectedRevision: xRevision, targetExpectedRevision: yRevision - 1, rationale: "Same drawing" }), /revision_conflict/);
  const merged = await decide("merge", { identityId: X, targetIdentityId: Y, expectedRevision: xRevision, targetExpectedRevision: yRevision, rationale: "Same drawing in a different colour" });
  assert.equal(merged.identity.status, "merged");
  assert.equal(merged.identity.canonical_id, Y);
  await assert.rejects(decide("merge", { identityId: Y, targetIdentityId: X, expectedRevision: (await identity(Y)).revision, targetExpectedRevision: (await identity(X)).revision, rationale: "cycle" }), /identity_state/);
  await assert.rejects(decide("associate", { identityId: X, referenceId: refs.split, state: "proposed" }), /identity_state/);
  assert.equal((await current(X, refs.A)).state, "accepted");
  const unmerged = await decide("unmerge", { identityId: X, expectedRevision: (await identity(X)).revision, rationale: "The tails differ after all" });
  assert.equal(unmerged.identity.status, "confirmed");
  assert.equal(unmerged.identity.canonical_id, null);
  assert.equal(unmerged.kind, "merge_reversed");
  await decide("relate", { identityId: X, otherIdentityId: Y, relation: "confirmed_distinct" });
  await assert.rejects(decide("merge", { identityId: X, targetIdentityId: Y, expectedRevision: (await identity(X)).revision, targetExpectedRevision: (await identity(Y)).revision, rationale: "again" }), /relation_conflict/);
  console.log("PASS merge keeps both UUIDs, refuses cycles and stale revisions, and reverses cleanly");

  // 6. Split part of Y into a new identity Z, then reverse the split.
  await decide("associate", { identityId: Y, referenceId: refs.split, state: "accepted" });
  const yBefore = await identity(Y);
  const moving = [(await current(Y, refs.split)).id];
  const split = await decide("split", { identityId: Y, expectedRevision: yBefore.revision, associationIds: moving, name: "Peacock with lotus", rationale: "Two drawings were combined" });
  const Z = split.relatedIdentity.id;
  assert.equal(split.targetCreated, true);
  assert.equal(split.relatedIdentity.origin, "split");
  assert.equal((await current(Z, refs.split)).state, "accepted");
  assert.equal(await current(Y, refs.split), undefined);
  assert.equal((await current(Y, refs.B)).state, "accepted");
  assert.equal((await current(Y, refs.C)).state, "accepted");
  await assert.rejects(decide("split", { identityId: Y, expectedRevision: (await identity(Y)).revision, associationIds: moving, name: "again", rationale: "stale" }), /split_conflict/);
  const reversed = await decide("unsplit", { identityId: Y, splitEventId: split.eventId, expectedRevision: (await identity(Y)).revision, rationale: "Split was mistaken" });
  assert.equal(reversed.targetArchived, true);
  assert.equal((await current(Y, refs.split)).state, "accepted");
  assert.equal((await identity(Z)).status, "archived");
  await assert.rejects(decide("unsplit", { identityId: Y, splitEventId: split.eventId, expectedRevision: (await identity(Y)).revision, rationale: "twice" }), /split_conflict/);
  console.log("PASS split moves only the chosen crops and reverses without touching the others");

  // 7. Revoking a crop closes live identity links with an explicit event.
  await db.query("select public.revoke_motif_reference($1,$2,'manager',$3)", [business, manager, refs.split]);
  const revoked = await current(Y, refs.split);
  assert.equal(revoked.state, "removed");
  assert.equal(revoked.rationale, "evidence_revoked");
  assert.equal((await db.query("select count(*)::int as c from vision_motif_identity_events where kind='evidence_revoked' and reference_id=$1", [refs.split])).rows[0].c, 1);
  await assert.rejects(decide("associate", { identityId: Y, referenceId: refs.split, state: "accepted", expectedAssociationId: revoked.id }), /evidence_ineligible/);
  console.log("PASS revoked evidence does not silently remain an accepted association");

  // 8. History is append-only; historical UUIDs stay resolvable.
  await assert.rejects(db.query("update vision_motif_identity_events set rationale='rewritten'"), /permission denied|history_immutable/);
  await assert.rejects(db.query("delete from vision_motif_identities where id=$1", [X]), /permission denied|identity_immutable/);
  await asSuper(async () => {
    await assert.rejects(db.query("update vision_motif_identity_events set rationale='rewritten'"), /history_immutable/);
    await assert.rejects(db.query("delete from vision_motif_identity_associations"), /history_immutable/);
    await assert.rejects(db.query("update vision_motif_identity_associations set state='accepted' where superseded_at is not null"), /history_immutable/);
    await assert.rejects(db.query("update vision_motif_identities set working_name='x' where id=$1", [X]), /identity_immutable/);
    await assert.rejects(db.query("update vision_motif_references set geometry='{}'::jsonb where id=$1", [refs.A]), /reference_immutable/);
  });
  const view = await catalogue();
  assert.equal(view.identities.length, 3);
  assert.ok(view.identities.some(row => row.id === Z && row.status === "archived"));
  assert.ok(view.events.some(event => event.kind === "identity_merged") && view.events.some(event => event.kind === "merge_reversed"));
  assert.ok(view.events.some(event => event.kind === "identity_split") && view.events.some(event => event.kind === "split_reversed"));
  assert.equal(view.events.some(event => "request_sha256" in event || "idempotency_key" in event), false);
  assert.equal(view.references.some(row => row.id === refs.draft), false);
  assert.equal(JSON.stringify(view).includes(refs.foreign), false);
  assert.equal(JSON.stringify(view).includes("vector\":"), false);
  assert.equal((await catalogue(manager, "manager", otherEntity)).identities.length, 0);
  await assert.rejects(catalogue(manager, "viewer"), /identity_denied/);
  console.log("PASS history is append-only, catalogue reads stay in branch, and drafts stay private");

  // 9. Gallery stays independent and operational records are untouched.
  const snapshot = (await db.query("select public.publish_motif_gallery_snapshot($1,$2,'manager',$3) as d", [business, manager, entity])).rows[0].d;
  assert.ok(snapshot.references.some(item => item.id === refs.A));
  const operationalAfter = (await db.query("select (select jsonb_agg(to_jsonb(p)) from products p) as p, (select jsonb_agg(to_jsonb(x)) from purchases x) as x")).rows[0];
  assert.deepEqual(operationalAfter, operationalBefore);
  const sql = await readFile(new URL("../supabase/migrations/109_vision_motif_identities.sql", import.meta.url), "utf8");
  assert.equal(/\b(products|purchases|sales|stock|inventory|tally)\b|attributesAccepted|motifIdentityAccepted|cosine/i.test(sql.replace(/^--.*$/gm, "")), false);
  console.log("PASS no product, purchase, stock, or accepted-attribute writes, and no score in any identity decision");

  // 10. Function and table grants.
  await asSuper(async () => {
    const grants = (await db.query(`select p.proname, has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('authenticated', p.oid, 'execute') as auth from pg_proc p where p.proname in ('decide_motif_identity','read_motif_identities','motif_identity_write_association','motif_identity_evidence_eligible')`)).rows;
    assert.equal(grants.length, 4);
    assert.ok(grants.every(row => !row.anon && !row.auth));
    const tables = (await db.query(`select has_table_privilege('authenticated','public.vision_motif_identities','select') as a, has_table_privilege('anon','public.vision_motif_identity_events','select') as b`)).rows[0];
    assert.deepEqual(tables, { a: false, b: false });
  });
  console.log("PASS anon and authenticated roles cannot call identity functions or read identity tables");

  // 11. Stale source evidence blocks new decisions without being revoked, and leaves earlier decisions intact.
  const staleCases = [
    ["region re-annotated", `update vision_region_observations set review_status='superseded' where id='${sources.G.observation}'`, `update vision_region_observations set review_status='saved' where id='${sources.G.observation}'`],
    ["region revision moved", `update vision_region_observations set revision=2 where id='${sources.G.observation}'`, `update vision_region_observations set revision=1 where id='${sources.G.observation}'`],
    ["photograph removal requested", `update capture_assets set removal_requested_at=now() where id='${sources.G.asset}'`, `update capture_assets set removal_requested_at=null where id='${sources.G.asset}'`],
    ["photograph replaced", `update capture_assets set version=2 where id='${sources.G.asset}'`, `update capture_assets set version=1 where id='${sources.G.asset}'`],
    ["authoritative hash changed", `update capture_assets set metadata='{"original":{"sha256":"other"}}' where id='${sources.G.asset}'`, `update capture_assets set metadata='{"original":{"sha256":"synthetic-${refs.G}"}}' where id='${sources.G.asset}'`],
    ["session link inactive", `update vision_capture_session_assets set active=false where id='${sources.G.link}'`, `update vision_capture_session_assets set active=true where id='${sources.G.link}'`],
    ["source generation moved", `update vision_capture_session_assets set generation=2 where id='${sources.G.link}'`, `update vision_capture_session_assets set generation=1 where id='${sources.G.link}'`],
    ["session abandoned", `update vision_capture_sessions set workflow='abandoned' where id='${sources.G.session}'`, `update vision_capture_sessions set workflow='capturing' where id='${sources.G.session}'`],
  ];
  for (const [label, breakSql, restoreSql] of staleCases) {
    await db.query(breakSql);
    await assert.rejects(decide("propose", { referenceId: refs.G, name: `Stale ${label}` }), /evidence_ineligible/, label);
    await db.query(restoreSql);
  }
  const P = (await decide("propose", { referenceId: refs.G, name: "Synthetic jaal" })).identity.id;
  await decide("confirm", { identityId: P, expectedRevision: 1 });
  await decide("associate", { identityId: P, referenceId: refs.G, state: "accepted", expectedAssociationId: (await current(P, refs.G)).id });
  await decide("associate", { identityId: P, referenceId: refs.H, state: "accepted" });
  await db.query(`update vision_region_observations set review_status='superseded' where id='${sources.H.observation}'`);
  assert.equal((await current(P, refs.H)).state, "accepted");
  assert.equal((await catalogue()).associations.find(row => row.identity_id === P && row.reference_id === refs.H && !row.superseded_at).evidence_eligible, false);
  await assert.rejects(decide("split", { identityId: P, expectedRevision: (await identity(P)).revision, associationIds: [(await current(P, refs.H)).id], name: "stale", rationale: "stale source" }), /evidence_ineligible/);
  console.log("PASS a re-annotated region, replaced or removed photograph, inactive link, moved generation or abandoned session blocks new decisions and keeps history");

  // 12. A merge cannot be reversed after the survivor changed.
  const Q = (await decide("propose", { referenceId: refs.E, name: "Synthetic buta" })).identity.id;
  await decide("confirm", { identityId: Q, expectedRevision: 1 });
  const R = (await decide("propose", { referenceId: refs.F, name: "Synthetic buta, larger" })).identity.id;
  await decide("confirm", { identityId: R, expectedRevision: 1 });
  await decide("merge", { identityId: R, targetIdentityId: Q, expectedRevision: (await identity(R)).revision, targetExpectedRevision: (await identity(Q)).revision, rationale: "Same buta at another scale" });
  await decide("rename", { identityId: Q, expectedRevision: (await identity(Q)).revision, name: "Synthetic buta, any scale" });
  await assert.rejects(decide("unmerge", { identityId: R, expectedRevision: (await identity(R)).revision, rationale: "undo" }), /reversal_conflict/);
  const stillMerged = await identity(R);
  assert.equal(stillMerged.status, "merged");
  assert.equal(stillMerged.canonical_id, Q);
  console.log("PASS merge reversal is refused after the survivor changed and both UUIDs stay intact");

  // 13. A split cannot be reversed after the target changed, including by a new association.
  const pPrior = await identity(P);
  const pSplit = await decide("split", { identityId: P, expectedRevision: pPrior.revision, associationIds: [(await current(P, refs.G)).id], name: "Synthetic jaal, dense", rationale: "Two drawings" });
  const T = pSplit.relatedIdentity.id;
  await db.query(`update vision_region_observations set review_status='saved' where id='${sources.H.observation}'`);
  await decide("associate", { identityId: P, referenceId: refs.H, state: "removed", expectedAssociationId: (await current(P, refs.H)).id, rationale: "Move to the dense jaal" });
  await decide("associate", { identityId: T, referenceId: refs.H, state: "accepted" });
  await assert.rejects(decide("unsplit", { identityId: P, splitEventId: pSplit.eventId, expectedRevision: (await identity(P)).revision, rationale: "undo" }), /reversal_conflict/);
  assert.equal((await current(T, refs.G)).state, "accepted");
  assert.equal((await current(T, refs.H)).state, "accepted");
  // A source-side change also blocks it.
  await decide("associate", { identityId: Q, referenceId: refs.E, state: "accepted", expectedAssociationId: (await current(Q, refs.E)).id });
  const qSplit = await decide("split", { identityId: Q, expectedRevision: (await identity(Q)).revision, associationIds: [(await current(Q, refs.E)).id], name: "Synthetic buta, outline", rationale: "Outline variant" });
  await decide("rename", { identityId: Q, expectedRevision: (await identity(Q)).revision, name: "Synthetic buta, filled" });
  await assert.rejects(decide("unsplit", { identityId: Q, splitEventId: qSplit.eventId, expectedRevision: (await identity(Q)).revision, rationale: "undo" }), /reversal_conflict/);
  assert.equal((await db.query("select count(*)::int as c from vision_motif_identity_events where kind in ('merge_reversed','split_reversed') and identity_id = any($1)", [[P, Q, R]])).rows[0].c, 0);
  console.log("PASS split reversal is refused after the target or source changed, with no partial reversal");

  // 14. A system-driven revocation is an identity change too, so automatic reversal must refuse afterwards.
  const confirmedFrom = async (referenceId, name) => {
    const made = (await decide("propose", { referenceId, name })).identity.id;
    await decide("confirm", { identityId: made, expectedRevision: 1 });
    await decide("associate", { identityId: made, referenceId, state: "accepted", expectedAssociationId: (await current(made, referenceId)).id });
    return made;
  };
  const M1 = await confirmedFrom(refs.I, "Synthetic kalka source");
  const M2 = await confirmedFrom(refs.J, "Synthetic kalka survivor");
  await decide("merge", { identityId: M1, targetIdentityId: M2, expectedRevision: (await identity(M1)).revision, targetExpectedRevision: (await identity(M2)).revision, rationale: "Same kalka" });
  const m1Merged = (await identity(M1)).revision;
  await db.query("select public.revoke_motif_reference($1,$2,'manager',$3)", [business, manager, refs.I]);
  assert.equal((await identity(M1)).revision, m1Merged + 1);
  const revokedEvent = (await db.query("select after from vision_motif_identity_events where kind='evidence_revoked' and reference_id=$1", [refs.I])).rows[0].after;
  assert.equal(revokedEvent.identityRevision, m1Merged + 1);
  await assert.rejects(decide("unmerge", { identityId: M1, expectedRevision: (await identity(M1)).revision, rationale: "undo" }), /reversal_conflict/);
  assert.equal((await identity(M1)).status, "merged");

  const S1 = await confirmedFrom(refs.K, "Synthetic chakra");
  await decide("associate", { identityId: S1, referenceId: refs.L, state: "accepted" });
  const sSplit = await decide("split", { identityId: S1, expectedRevision: (await identity(S1)).revision, associationIds: [(await current(S1, refs.L)).id], name: "Synthetic chakra, open", rationale: "Open variant" });
  const S2 = sSplit.relatedIdentity.id;
  await db.query("select public.revoke_motif_reference($1,$2,'manager',$3)", [business, manager, refs.L]);
  assert.equal((await identity(S2)).revision, sSplit.relatedIdentity.revision + 1);
  assert.equal((await current(S2, refs.L)).rationale, "evidence_revoked");
  await assert.rejects(decide("unsplit", { identityId: S1, splitEventId: sSplit.eventId, expectedRevision: (await identity(S1)).revision, rationale: "undo" }), /reversal_conflict/);
  assert.equal((await identity(S2)).status, "confirmed");
  console.log("PASS revoking a crop after a merge or split raises the identity revision and blocks automatic reversal");
} catch (error) {
  console.error(error);
  process.exit(1);
}

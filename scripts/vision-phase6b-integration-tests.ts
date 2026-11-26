import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { STUB_GRANTS, STUB_SCHEMA, id, migrationSql, seedReference } from "./vision-motif-identity-fixture.mjs";
import { passportFixture } from "./passport-tests";

// Phase 6B end to end on a throwaway PostgreSQL cluster: the real server functions (Passport access, profile validation, applyPassportReview)
// through the existing local Passport adapter, and migrations 108, 109, 111 and 113 with the unmodified save_clothing_profile from 030.
// Synthetic records only; nothing here is a business product or photograph.
if (spawnSync("initdb", ["--version"]).status !== 0) {
  console.log("BLOCKED Phase 6B integration test: initdb is not on PATH");
  process.exit(2);
}
const dir = mkdtempSync(join(tmpdir(), "threadflo-phase6b-pg-"));
const port = 55000 + Math.floor(Math.random() * 900);
const env = { ...process.env, LC_ALL: "C" };
try {
  execFileSync("initdb", ["-D", join(dir, "data"), "-U", "postgres", "-A", "trust", "--no-sync"], { stdio: "ignore", env });
  execFileSync("pg_ctl", ["-D", join(dir, "data"), "-o", `-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories=''`, "-l", join(dir, "log"), "-w", "start"], { stdio: "ignore", env });
} catch (error) {
  rmSync(dir, { recursive: true, force: true });
  console.log(`BLOCKED Phase 6B integration test: a throwaway Postgres cluster could not start (${(error as Error).message.split("\n")[0]})`);
  process.exit(2);
}
const DATABASE = "threadflo_passport_test_phase6b";
process.env.THREADFLO_PASSPORT_TEST_DATABASE_URL = `postgres://postgres@127.0.0.1:${port}/${DATABASE}`;
process.env.THREADFLO_MOTIF_ATTRIBUTE_PROMOTION = "1";
process.env.THREADFLO_MOTIF_COMMERCE = "1";
process.env.THREADFLO_MOTIF_IDENTITIES = "1";

const business = id(1), group = id(3), otherGroup = id(4), entity = id(20), otherEntity = id(21);
const linkApprover = id(10), reviewer = id(12), secondReviewer = id(13), requester = id(11), sales = id(14), deniedManager = id(15);
const P1 = id(301), P2 = id(302), P3 = id(303);
const PROFILE_A = id(401), PROFILE_B = id(402), PROFILE_P3 = id(403), PROFILE_OTHER = id(404);
const refs = { A1: id(70), B1: id(72), K1: id(76), K2: id(77) };
const actor = (userId: string, role: string, businessGroupId = group) => ({ userId, businessId: business, businessGroupId, role, isDemo: true }) as never;
const BODY = { componentId: "saree", regionId: "body" };
let keyCounter = 0;
const key = (prefix: string) => `${prefix}-${++keyCounter}-key`;

async function main() {
  const root = new pg.Client({ host: "127.0.0.1", port, user: "postgres", database: "postgres" });
  await root.connect();
  await root.query(`create database ${DATABASE}`);
  await root.end();
  const db = new pg.Client({ host: "127.0.0.1", port, user: "postgres", database: DATABASE });
  await db.connect();
  const q = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows as Record<string, any>[];
  const source030 = await readFile(new URL("../supabase/migrations/030_smart_capture_v2.sql", import.meta.url), "utf8");
  const saveProfile = source030.slice(source030.indexOf("create or replace function public.save_clothing_profile"), source030.indexOf("-- Serialise tenant claims"));
  await db.query(`create extension pgcrypto; create role anon; create role authenticated; create role service_role bypassrls;
    ${STUB_SCHEMA.replace(/create table public\.products\([^;]*\);/, "create table public.products(id uuid primary key,business_group_id uuid,title text,internal_code text,barcode text,category text,current_entity_id uuid,current_location_id uuid,metadata jsonb default '{}'::jsonb,parent_product_id uuid);")}
    create table public.company_entities(id uuid primary key,business_group_id uuid);
    create table public.entity_access(user_id uuid,company_entity_id uuid,permissions jsonb);
    create table public.clothing_profiles(id uuid primary key,business_id uuid not null,user_id uuid,entity_id uuid not null,target_type text not null,target_id text not null,line_id text not null,revision integer not null default 1,document jsonb not null,updated_at timestamptz not null default now());
    create table public.sale_entries(id uuid primary key,business_group_id uuid,company_entity_id uuid,status text,total numeric);
    create table public.inventory_units(id uuid primary key,product_id uuid,company_entity_id uuid,status text,quantity numeric,metadata jsonb);
    create table public.tally_sync_jobs(id uuid primary key,business_id uuid,payload jsonb);
    ${saveProfile}`);
  for (const sql of await migrationSql()) await db.query(sql);
  await db.query(await readFile(new URL("../supabase/migrations/111_vision_product_motif_links.sql", import.meta.url), "utf8"));
  await db.query(await readFile(new URL("../supabase/migrations/113_vision_attribute_promotions.sql", import.meta.url), "utf8"));
  await db.query(`${STUB_GRANTS} grant select on public.clothing_profiles to service_role;`);

  await db.query(`insert into company_entities values ('${entity}','${group}'),('${otherEntity}','${group}');
    insert into products values ('${P1}','${group}','Synthetic saree one','SYN-1','890000000001','saree','${entity}',null,'{"business_product_code":"SYN-1"}'),
     ('${P2}','${group}','Synthetic saree two','SYN-2',null,'saree','${entity}',null,'{}'),('${P3}','${group}','Synthetic saree three','SYN-3',null,'saree','${entity}',null,'{}');
    insert into entity_access values ('${requester}','${entity}','{"view":true}'),('${sales}','${entity}','{"view":true}'),('${deniedManager}','${entity}','{"item_master_edit":false}');
    insert into sale_entries values ('${id(501)}','${group}','${entity}','confirmed',5000);
    insert into inventory_units values ('${id(601)}','${P1}','${entity}','in_stock',3,'{"unit":"pcs"}');
    insert into tally_sync_jobs values ('${id(701)}','${business}','{}');`);
  const profileDoc = (variant: string, profileId: string, productId: string) => { const doc = passportFixture(); Object.assign(doc, { profile_id: profileId }); Object.assign(doc.subject, { variant_id: variant, item_id: productId }); return doc; };
  for (const [profile, product, line, variant] of [[PROFILE_A, P1, "variant-a", "variant-a"], [PROFILE_B, P1, "variant-b", "variant-b"], [PROFILE_P3, P3, "main", "variant-c"], [PROFILE_OTHER, P2, "main", "variant-d"]])
    await q("insert into clothing_profiles(id,business_id,user_id,entity_id,target_type,target_id,line_id,revision,document) values ($1,$2,$3,$4,'product',$5,$6,1,$7)", [profile, business, requester, entity, product, line, profileDoc(variant, profile, product)]);
  const targets: Record<string, string> = { A1: P1, B1: P2, K1: P3, K2: P3 };
  let base = 2000;
  for (const [name, ref] of Object.entries(refs)) { await seedReference((sql: string, params: unknown[]) => db.query(sql, params), { ref, base, business, entity, owner: requester, targetId: targets[name] }); base += 10; }

  // Phase 4 and 6A records, created through their own functions.
  const identity = async (action: string, input: Record<string, unknown>) => (await q("select public.decide_motif_identity($1,$2,'manager',$3,$4,$5,$6::jsonb) as r", [business, linkApprover, entity, key("p4"), action, JSON.stringify(input)]))[0].r;
  const association = async (identityId: string, referenceId: string) => (await q("select id from vision_motif_identity_associations where identity_id=$1 and reference_id=$2 and superseded_at is null", [identityId, referenceId]))[0].id as string;
  const revision = async (identityId: string) => (await q("select revision from vision_motif_identities where id=$1", [identityId]))[0].revision as number;
  const confirmed = async (referenceId: string, name: string) => {
    const made = (await identity("propose", { referenceId, name })).identity.id as string;
    await identity("confirm", { identityId: made, expectedRevision: 1 });
    await identity("associate", { identityId: made, referenceId, state: "accepted", expectedAssociationId: await association(made, referenceId) });
    return made;
  };
  const link = async (input: Record<string, unknown>, role = "manager", by = linkApprover) => (await q("select public.decide_product_motif_link($1,$2,$3,$4,$5,$6,$7::jsonb) as r", [business, group, by, role, entity, key("p6a"), JSON.stringify(input)]))[0].r;
  const Y = await confirmed(refs.A1, "Synthetic peacock");
  await identity("associate", { identityId: Y, referenceId: refs.B1, state: "accepted" });
  const D1 = (await link({ state: "approved", productId: P1, identityId: Y, associationId: await association(Y, refs.A1) })).id as string;
  const D2 = (await link({ state: "proposed", productId: P2, identityId: Y, associationId: await association(Y, refs.B1) }, "purchase", requester)).id as string;

  const OPERATIONAL = ["products", "sale_entries", "inventory_units", "tally_sync_jobs", "purchases", "vision_product_motif_decisions"];
  const snapshot = async () => JSON.stringify(await Promise.all(OPERATIONAL.map(table => q(`select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) as rows from ${table} t`))));
  const profileRow = async (profileId: string) => (await q("select revision, document from clothing_profiles where id=$1", [profileId]))[0];

  const { readMotifPromotions, requestMotifPromotion, decideMotifPromotion } = await import("../lib/server/motif-promotions");
  const { reviewSharedPassport } = await import("../lib/server/shared-passport");
  const { acceptedProjection, targetKey } = await import("../lib/smart-capture/validation");
  const status = async (code: number, promise: Promise<unknown>) => assert.rejects(promise, (error: { status?: number; message?: string }) => { assert.equal(error.status, code, error.message); return true; });
  const request = (who: never, patch: Record<string, unknown> = {}) => requestMotifPromotion(who, { entityId: entity, decisionId: D1, productId: P1, profileId: PROFILE_A, target: BODY, attribute: "motif.family", value: ["bird"], rationale: "Same peacock drawing on the body", idempotencyKey: key("request"), ...patch });
  const decide = (who: never, promotion: { id: string; events: { id: string }[] }, action: string, patch: Record<string, unknown> = {}) =>
    decideMotifPromotion(who, { entityId: entity, promotionId: promotion.id, expectedEventId: promotion.events.at(-1)!.id, action, rationale: `${action}: checked the crop and the Passport`, idempotencyKey: key(action), ...patch }) as Promise<any>;
  const accepted = async (profileId: string, attribute = "motif.family", target = { component_id: "saree", region_id: "body" }) => acceptedProjection((await profileRow(profileId)).document).get(targetKey(target, attribute));

  // 1. Eligibility comes only from authoritative records.
  await status(409, request(actor(requester, "purchase"), { decisionId: D2, productId: P2, profileId: PROFILE_OTHER }));
  await status(409, request(actor(requester, "purchase"), { productId: P3, profileId: PROFILE_P3 }));
  await status(404, request(actor(requester, "purchase"), { profileId: PROFILE_OTHER }), );
  await status(400, request(actor(requester, "purchase"), { profileId: undefined }));
  await status(404, request(actor(requester, "purchase", otherGroup)));
  await status(409, request(actor(requester, "purchase"), { entityId: otherEntity }));
  await status(409, request(actor(requester, "purchase"), { effective: true, decisionId: D2, productId: P2, profileId: PROFILE_OTHER }));
  const K = await confirmed(refs.K1, "Synthetic paisley");
  const L = await confirmed(refs.K2, "Synthetic paisley, second");
  const DK = (await link({ state: "approved", productId: P3, identityId: K, associationId: await association(K, refs.K1) })).id as string;
  await link({ state: "rejected", productId: P3, identityId: L, associationId: await association(L, refs.K2), rationale: "Different" }, "purchase", requester);
  await identity("merge", { identityId: L, targetIdentityId: K, expectedRevision: await revision(L), targetExpectedRevision: await revision(K), rationale: "Same" });
  // Every Phase 4/6A record this test needs now exists; from here on only Phase 6B and the Passport may change.
  const before = await snapshot();
  await assert.rejects(request(actor(requester, "purchase"), { decisionId: DK, productId: P3, profileId: PROFILE_P3 }), /link needs review/);
  console.log("PASS only an effective, unconflicted Phase 6A approval for this exact product, branch, business and explicit profile can start a promotion");

  // 2. Authority: item-master editing in this branch to request; an independent governor to approve.
  await status(403, request(actor(sales, "sales")));
  await status(403, request(actor(deniedManager, "manager")));
  await status(400, request(actor(requester, "purchase"), { attribute: "colour.primary", value: ["red"] }));
  await status(400, request(actor(requester, "purchase"), { attribute: "motif.layout", value: ["grid"] }));
  await status(400, request(actor(requester, "purchase"), { value: [Y] }), );
  await status(400, request(actor(requester, "purchase"), { value: ["Synthetic peacock"] }));
  await status(400, request(actor(requester, "purchase"), { value: ["other"] }));
  await status(400, request(actor(requester, "purchase"), { target: { componentId: "saree", regionId: "sleeve_1" } }));
  await status(400, request(actor(requester, "purchase"), { target: { componentId: "blouse", regionId: null } }));
  await status(400, request(actor(requester, "purchase"), { target: undefined }));
  await status(400, request(actor(requester, "purchase"), { attribute: "pattern.family", value: ["solid", "floral"] }));
  const requestKey = key("request");
  const first = await request(actor(requester, "purchase"), { idempotencyKey: requestKey }) as any;
  assert.equal(first.events[0].state, "requested");
  assert.deepEqual([first.prior_observation_id, first.profile_revision, first.identity_id, first.attribute_key], [null, 1, Y, "motif.family"]);
  assert.equal(((await request(actor(requester, "purchase"), { idempotencyKey: requestKey })) as any).replayed, true);
  await status(409, request(actor(requester, "purchase"), { idempotencyKey: requestKey, value: ["leaf"] }));
  await status(409, request(actor(requester, "purchase")), );
  await status(403, decide(actor(requester, "purchase"), first, "approve"));
  await status(403, decide(actor(deniedManager, "manager"), first, "approve"));
  await status(403, decide(actor(linkApprover, "manager"), first, "approve"));
  const selfRequested = await request(actor(reviewer, "manager"), { profileId: PROFILE_B, value: ["vine"] }) as any;
  await status(403, decide(actor(reviewer, "manager"), selfRequested, "approve"));
  await status(400, decide(actor(reviewer, "manager"), first, "approve", { rationale: "" }));
  console.log("PASS requests need item-master editing in the branch; approval needs an owner, admin or manager other than the requester and the link approver");

  // 3. Independent approval writes through the Passport review path, once, atomically, with full provenance.
  const sibling = JSON.stringify(await profileRow(PROFILE_B));
  await db.query(`create function test_interrupt() returns trigger language plpgsql as $$ begin if new.state='applied' then raise exception 'simulated interruption'; end if; return new; end $$;
    create trigger test_interrupt before insert on vision_attribute_promotion_events for each row execute function test_interrupt();`);
  await status(503, decide(actor(reviewer, "manager"), first, "approve"));
  assert.equal((await profileRow(PROFILE_A)).revision, 1, "an interruption after the Passport write rolls the write back");
  assert.deepEqual((await q("select state from vision_attribute_promotion_events where promotion_id=$1 order by sequence", [first.id])).map(row => row.state), ["requested"]);
  await db.query("drop trigger test_interrupt on vision_attribute_promotion_events; drop function test_interrupt();");
  const approveKey = key("approve");
  const [one, two] = await Promise.allSettled([decide(actor(reviewer, "manager"), first, "approve", { idempotencyKey: approveKey }), decide(actor(secondReviewer, "admin"), first, "approve")]);
  assert.deepEqual([one.status, two.status].sort(), ["fulfilled", "rejected"], "two concurrent reviewers: exactly one applies");
  const winner = (one.status === "fulfilled" ? one.value : (two as PromiseFulfilledResult<any>).value);
  const loser = (one.status === "rejected" ? one : two) as PromiseRejectedResult;
  assert.equal(loser.reason.status, 409);
  assert.deepEqual(winner.events.map((event: { state: string }) => event.state), ["requested", "approved", "applied"]);
  const after = await profileRow(PROFILE_A);
  assert.equal(after.revision, 2);
  const promoted = acceptedProjection(after.document).get(targetKey({ component_id: "saree", region_id: "body" }, "motif.family"))!;
  assert.deepEqual(promoted.value, ["bird"]);
  assert.deepEqual([promoted.basis, promoted.producer.kind, promoted.producer.actor_id, promoted.observation_id], ["staff_observed", "user", winner.events[1].actor_id, winner.events[2].observation_id]);
  assert.ok(after.document.review_events.at(-1).decision_id.startsWith(`passport:${first.id}:`));
  assert.ok(after.document.observations.at(-1).raw_text.includes(`Promotion ${first.id}`) && after.document.observations.at(-1).raw_text.includes(D1));
  assert.equal(JSON.stringify(await profileRow(PROFILE_B)), sibling, "another variant's profile is untouched");
  if (one.status === "fulfilled") assert.equal((await decide(actor(reviewer, "manager"), first, "approve", { idempotencyKey: approveKey })).replayed, true, "a retry after commit replays");
  assert.equal((await profileRow(PROFILE_A)).revision, 2);
  console.log("PASS approval is one transaction: interruption leaves nothing, concurrent reviewers yield one write, retries replay, and the value carries its provenance");

  // 4. Conflicts: a changed Passport or changed evidence makes a pending request stale; nothing newer is replaced.
  const second = await request(actor(requester, "purchase"), { attribute: "pattern.family", value: ["figurative"], target: { componentId: "saree", regionId: "pallu" } }) as any;
  const human = (await profileRow(PROFILE_A)).document;
  await reviewSharedPassport(actor(reviewer, "manager"), P1, PROFILE_A, { operationId: randomUUID(), revision: human.revision, edits: [{ action: "accept", target: { component_id: "saree", region_id: "pallu" }, attribute: "pattern.family", observationId: "obs_pallu" }] });
  const staleView = await readMotifPromotions(actor(reviewer, "manager"), { entityId: entity, productId: P1 });
  assert.deepEqual(staleView.promotions.find(item => item.id === second.id)!.derived, { status: "stale", reason: "passport_changed" });
  assert.equal(staleView.promotions.find(item => item.id === first.id)!.derived.status, "applied", "an unrelated pallu change keeps the body promotion applied");
  const recorded = await decide(actor(reviewer, "manager"), second, "approve");
  assert.deepEqual([recorded.events.at(-1).state, recorded.events.at(-1).reason], ["stale", "passport_changed"]);
  assert.equal((await accepted(PROFILE_A, "pattern.family", { component_id: "saree", region_id: "pallu" }))!.observation_id, "obs_pallu", "the newer human value is kept");
  const third = await request(actor(requester, "purchase"), { attribute: "pattern.family", value: ["figurative"], target: { componentId: "saree", regionId: "border_1" } }) as any;
  await db.query("update capture_assets set removal_requested_at=now() where id=$1", [id(2001)]);
  const evidenceStale = await decide(actor(reviewer, "manager"), third, "approve");
  assert.deepEqual([evidenceStale.events.at(-1).state, evidenceStale.events.at(-1).reason], ["stale", "evidence_ineligible"]);
  await db.query("update capture_assets set removal_requested_at=null where id=$1", [id(2001)]);
  const rejected = await request(actor(requester, "purchase"), { attribute: "pattern.family", value: ["figurative"], target: { componentId: "saree", regionId: "border_1" } }) as any;
  await status(409, decide(actor(secondReviewer, "admin"), first, "reject"));
  const declined = await decide(actor(secondReviewer, "admin"), rejected, "reject");
  assert.equal(declined.events.at(-1).state, "rejected");
  await status(409, decide(actor(reviewer, "manager"), rejected, "approve", { expectedEventId: rejected.events[0].id }));
  // A caller with database access still cannot slip a different value, a model observation or extra changes past the promotion.
  const { promotionReview } = await import("../lib/vision/motif-promotion-review");
  const guarded = await request(actor(requester, "purchase"), { target: { componentId: "saree", regionId: "pallu" }, value: ["bird"] }) as any;
  const guardedView = (await readMotifPromotions(actor(reviewer, "manager"), { entityId: entity, productId: P1 })).promotions.find(item => item.id === guarded.id)!;
  const honest = promotionReview((await profileRow(PROFILE_A)).document, guardedView, reviewer, new Date().toISOString()).document;
  const forge = (mutate: (doc: any) => void) => { const doc = structuredClone(honest) as any; mutate(doc); return doc; };
  const forgeries = [
    forge(doc => { doc.observations.at(-1).value = ["leaf"]; }),
    forge(doc => { doc.observations.at(-1).producer = { kind: "model", actor_id: "some-model" }; }),
    forge(doc => { doc.observations.push({ ...doc.observations.at(-1), observation_id: "smuggled", attribute_key: "colour.primary", value: "red" }); }),
    forge(doc => { doc.subject.item_id = P2; }),
    forge(doc => { doc.review_events.at(-1).actor_user_id = requester; }),
    // Same observation, review and evidence counts, but an unrelated section changed: the whole document must match.
    forge(doc => { doc.evidence[0] = { ...doc.evidence[0], tampered: true }; }),
    forge(doc => { doc.analysis_runs[0].status = "failed"; }),
    forge(doc => { doc.catalogue_kind = "lehenga_set"; }),
    forge(doc => { doc.vocabulary_version = "tampered"; }),
    forge(doc => { doc.photo_selection = { active_ids: [], main_id: null }; }),
    forge(doc => { doc.assets[0].component_ids = []; }),
    forge(doc => { doc.observations[0].value = "tampered"; }),
    forge(doc => { doc.review_events[0].actor_user_id = requester; }),
    forge(doc => { doc.evidence.at(-1).kind = "record_field"; }),
  ];
  const untouched = JSON.stringify([await profileRow(PROFILE_A), await q("select count(*)::int as n from vision_attribute_promotion_events")]);
  for (const document of forgeries)
    await assert.rejects(q("select public.decide_motif_attribute_promotion($1,$2,$3,'manager',$4,$5,$6::jsonb)", [business, group, reviewer, entity, key("forged"), JSON.stringify({ promotionId: guarded.id, action: "approve", expectedEventId: guarded.events[0].id, rationale: "forged", document })]), /promotion_document/);
  await assert.rejects(q("select public.decide_motif_attribute_promotion($1,$2,$3,'manager',$4,$5,$6::jsonb)", [business, group, reviewer, entity, key("forged"), JSON.stringify({ promotionId: guarded.id, action: "approve", expectedEventId: guarded.events[0].id, rationale: "no document" })]), /promotion_document/);
  assert.equal(JSON.stringify([await profileRow(PROFILE_A), await q("select count(*)::int as n from vision_attribute_promotion_events")]), untouched, "refused forgeries change neither the Passport nor the promotion ledger");
  await decide(actor(secondReviewer, "admin"), guarded, "reject");
  console.log("PASS a changed Passport, a removed photograph or a completed review stops approval, records why, and never replaces a newer value");
  console.log("PASS the database refuses any approval document other than exactly this promotion's human-accepted value");

  // 5. Correction: a compensating Passport review restores the prior value only while the promoted value is still current.
  const human2 = (await profileRow(PROFILE_B)).document;
  await reviewSharedPassport(actor(reviewer, "manager"), P1, PROFILE_B, { operationId: randomUUID(), revision: human2.revision, edits: [{ action: "accept", target: { component_id: "saree", region_id: "body" }, attribute: "motif.family", observationId: "obs_motif" }] });
  await decide(actor(secondReviewer, "admin"), selfRequested, "reject");
  const withPrior = await request(actor(requester, "purchase"), { profileId: PROFILE_B, value: ["bird", "floral"] }) as any;
  assert.equal(withPrior.prior_observation_id, "obs_motif");
  const appliedB = await decide(actor(reviewer, "manager"), withPrior, "approve");
  assert.deepEqual((await accepted(PROFILE_B))!.value, ["bird", "floral"]);
  await status(400, decide(actor(reviewer, "manager"), appliedB, "reverse", { rationale: " " }));
  // Reversal documents must also equal the stored Passport except for one correcting review event.
  const { reversalReview } = await import("../lib/vision/motif-promotion-review");
  const appliedBView = (await readMotifPromotions(actor(reviewer, "manager"), { entityId: entity, productId: P1 })).promotions.find(item => item.id === withPrior.id)!;
  const storedB = await profileRow(PROFILE_B);
  const reversalOp = randomUUID();
  const honestReversal = reversalReview(storedB.document, appliedBView, appliedB.events.at(-1).observation_id, secondReviewer, new Date().toISOString(), reversalOp).document as any;
  const untouchedB = JSON.stringify([storedB, await q("select count(*)::int as n from vision_attribute_promotion_events")]);
  const reversalForgeries: ((doc: any) => void)[] = [
    doc => { doc.observations[0].value = "tampered"; },
    doc => { doc.observations.push({ ...doc.observations.at(-1), observation_id: "smuggled" }); },
    doc => { doc.evidence.push({ ...doc.evidence[0], evidence_id: "smuggled" }); },
    doc => { doc.assets[0].component_ids = []; },
    doc => { doc.analysis_runs[0].status = "failed"; },
    doc => { doc.catalogue_kind = "lehenga_set"; },
    doc => { doc.review_events.at(-1).observation_id = appliedB.events.at(-1).observation_id; },
  ];
  for (const mutate of reversalForgeries) {
    const document = structuredClone(honestReversal);
    mutate(document);
    await assert.rejects(q("select public.decide_motif_attribute_promotion($1,$2,$3,'admin',$4,$5,$6::jsonb)", [business, group, secondReviewer, entity, key("forged-reversal"),
      JSON.stringify({ promotionId: withPrior.id, action: "reverse", expectedEventId: appliedB.events.at(-1).id, rationale: "forged", document, operationId: reversalOp, documentRevision: storedB.revision })]), /promotion_document/);
  }
  assert.equal(JSON.stringify([await profileRow(PROFILE_B), await q("select count(*)::int as n from vision_attribute_promotion_events")]), untouchedB, "refused reversal forgeries change nothing");
  const reversed = await decide(actor(secondReviewer, "admin"), appliedB, "reverse", { rationale: "Floral was not in the crop" });
  assert.equal(reversed.events.at(-1).state, "reversed");
  assert.equal((await accepted(PROFILE_B))!.observation_id, "obs_motif", "the earlier accepted value is restored through a Passport review");
  const reversedDoc = (await profileRow(PROFILE_B)).document;
  assert.ok(reversedDoc.observations.some((item: { observation_id: string }) => item.observation_id === appliedB.events.at(-1).observation_id), "the promoted observation stays in history");
  const appliedA = (await readMotifPromotions(actor(reviewer, "manager"), { entityId: entity, productId: P1 })).promotions.find(item => item.id === first.id)!;
  const human3 = (await profileRow(PROFILE_A)).document;
  await reviewSharedPassport(actor(reviewer, "manager"), P1, PROFILE_A, { operationId: randomUUID(), revision: human3.revision, edits: [{ action: "accept", target: { component_id: "saree", region_id: "body" }, attribute: "motif.family", observationId: "obs_motif" }] });
  await assert.rejects(decide(actor(secondReviewer, "admin"), appliedA, "reverse"), /Reconcile it in the Passport/);
  assert.equal((await accepted(PROFILE_A))!.observation_id, "obs_motif", "a later human change is never blindly undone");
  console.log("PASS reversal is an authorized compensating Passport review that restores the prior value, and is refused once the field has changed");

  // 6. After application: a person clearing the field supersedes the promotion; a revoked photograph flags a still-accepted value for
  // review. Nothing is restored or removed automatically, history stays readable, and a permitted correction still works.
  const applied4 = await request(actor(requester, "purchase"), { attribute: "pattern.family", value: ["figurative"], target: { componentId: "saree", regionId: "border_1" } }) as any;
  const done4 = await decide(actor(reviewer, "manager"), applied4, "approve");
  assert.equal(done4.events.at(-1).state, "applied");
  const applied5 = await request(actor(requester, "purchase"), { profileId: PROFILE_B, attribute: "pattern.family", value: ["figurative"], target: { componentId: "saree", regionId: "pallu" } }) as any;
  assert.equal((await decide(actor(reviewer, "manager"), applied5, "approve")).events.at(-1).state, "applied");
  const humanB = (await profileRow(PROFILE_B)).document;
  await reviewSharedPassport(actor(reviewer, "manager"), P1, PROFILE_B, { operationId: randomUUID(), revision: humanB.revision, edits: [{ action: "clear", target: { component_id: "saree", region_id: "pallu" }, attribute: "pattern.family" }] });
  let promotions = (await readMotifPromotions(actor(reviewer, "manager"), { entityId: entity, productId: P1 })).promotions;
  const cleared5 = promotions.find(item => item.id === applied5.id)!;
  assert.deepEqual(cleared5.derived, { status: "superseded", reason: "cleared_since_promotion" });
  assert.deepEqual(promotions.find(item => item.id === first.id)!.derived, { status: "superseded", reason: "changed_since_promotion" }, "the body value a person replaced in section 5");
  await assert.rejects(decide(actor(secondReviewer, "admin"), cleared5, "reverse"), /Reconcile it in the Passport/);
  assert.equal(await accepted(PROFILE_B, "pattern.family", { component_id: "saree", region_id: "pallu" }), undefined, "the cleared field stays cleared");

  await q("select public.revoke_motif_reference($1,$2,'manager',$3)", [business, linkApprover, refs.A1]);
  promotions = (await readMotifPromotions(actor(reviewer, "manager"), { entityId: entity, productId: P1 })).promotions;
  const flagged = promotions.find(item => item.id === applied4.id)!;
  assert.deepEqual(flagged.derived, { status: "needs_review", reason: "evidence_changed" });
  assert.equal(promotions.find(item => item.id === applied5.id)!.derived.status, "superseded", "a value people already changed is not re-flagged by the revocation");
  assert.deepEqual(flagged.events.map(item => item.state), ["requested", "approved", "applied"], "the original approval history is still readable");
  assert.deepEqual((await accepted(PROFILE_A, "pattern.family", { component_id: "saree", region_id: "border_1" }))!.value, ["figurative"], "no automatic rollback");
  await status(409, request(actor(requester, "purchase"), { profileId: PROFILE_B, value: ["leaf"] }));
  const productHistory = await readMotifPromotions(actor(reviewer, "manager"), { entityId: "", productId: P1 });
  assert.deepEqual([productHistory.entityId, productHistory.promotions.length], [entity, promotions.length], "the Passport's product-scoped path shows the same history without a motif");
  const corrected = await decide(actor(secondReviewer, "admin"), flagged, "reverse", { rationale: "Photograph withdrawn; removing the promoted pattern" });
  assert.equal(corrected.events.at(-1).state, "reversed");
  assert.equal(await accepted(PROFILE_A, "pattern.family", { component_id: "saree", region_id: "border_1" }), undefined, "the reviewer's correction clears the field, since nothing was accepted before");
  console.log("PASS after application, clearing supersedes and a revoked photograph flags review; history stays visible, nothing changes automatically, and a reviewer can still correct it");

  // 7. History, grants and noninterference.
  const states = await q("select p.attribute_key, array_agg(e.state order by e.sequence) as states from vision_attribute_promotions p join vision_attribute_promotion_events e on e.promotion_id=p.id where p.id=$1 group by p.id", [first.id]);
  assert.deepEqual(states[0].states, ["requested", "approved", "applied"]);
  await assert.rejects(db.query("update vision_attribute_promotion_events set state='rejected'"), /history_immutable/);
  await assert.rejects(db.query("delete from vision_attribute_promotions"), /history_immutable/);
  const grants = (await q(`select has_function_privilege('authenticated','public.decide_motif_attribute_promotion(uuid,uuid,uuid,text,uuid,text,jsonb)','execute') a,
    has_function_privilege('anon','public.request_motif_attribute_promotion(uuid,uuid,uuid,text,uuid,text,jsonb)','execute') b,
    has_table_privilege('authenticated','public.vision_attribute_promotions','select') c, has_table_privilege('service_role','public.vision_attribute_promotion_events','update') d`))[0];
  assert.deepEqual(grants, { a: false, b: false, c: false, d: false });
  assert.equal(await snapshot(), before, "no product, SKU, sale, stock, purchase, Tally or Phase 6A row changed");
  const view = await readMotifPromotions(actor(requester, "purchase"), { entityId: entity, productId: P1 });
  assert.deepEqual([view.viewer.canRequest, view.viewer.canReview, view.profiles.length], [true, false, 2]);
  await status(403, readMotifPromotions(actor(sales, "sales"), { entityId: entity, productId: P1 }));
  console.log("PASS the ledger is append-only and service-only, and no operational, financial or identity record changed");
  await db.end();
}

main()
  .then(() => { stop(); process.exit(0); })
  .catch(error => { console.error(error); stop(); process.exit(1); });

function stop() {
  spawnSync("pg_ctl", ["-D", join(dir, "data"), "-m", "immediate", "stop"], { stdio: "ignore", env });
  rmSync(dir, { recursive: true, force: true });
}

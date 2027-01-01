/**
 * Pilot Pulse: run every snapshot statement against the real migration chain on
 * a throwaway local Postgres. Nothing here touches a hosted database. It also
 * runs Pilot health's function (public.pilot_pulse_rows), which wraps the same
 * statements for the app, as the server's own login.
 *
 * It needs `initdb` and `pg_ctl` on PATH and a non-root user, so it is not part
 * of the fast checks. Without them it reports BLOCKED and skips.
 *
 *   npm run -s test:agents:pilot-pulse:db
 */
import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import { test } from "node:test";
import {
  combinedQuery,
  PULSE_STATEMENTS,
} from "../../lib/intelligence/pilot-pulse/snapshot.sql";
import {
  assembleSnapshot,
  validateSnapshot,
} from "../../lib/intelligence/pilot-pulse/snapshot";
import { runPilotPulse } from "../../lib/intelligence/pilot-pulse/pulse";
import { linkOf, pilotsView, receive } from "../../lib/hq-pilots/rules";
import { PILOT_SIGNALS } from "../../lib/pilot-health/signals";
import {
  PLATFORM,
  migrationText,
  startCluster,
} from "../vision-real-schema-harness";

const DIR = new URL("../../supabase/migrations/", import.meta.url);
const FROM = "2026-10-01T00:00:00Z";
const TO = "2026-12-25T00:00:00Z";
// Pilot health reads 35 days at most (its own run asks for seven).
const NEAR = "2026-11-20T00:00:00Z";

// Invented values. None of them may appear in any statement's output.
const SECRETS = [
  "Zari Test Traders",
  "Meera Invented",
  "9876500000",
  "invented@example.test",
  "Bill 4471 from the wholesaler",
  "The label printer ate my labels",
  "ECONNREFUSED",
  "Second Invented",
];
const SEED = `
  with b as (insert into businesses(id, name, created_at) values ($1, 'Zari Test Traders', $4) returning id),
  u as (insert into auth.users(id, email, last_sign_in_at) values ($2, 'invented@example.test', $4) returning id),
  m as (insert into business_memberships(business_id, user_id, role, created_at) select b.id, u.id, 'owner', $4 from b, u),
  e as (insert into company_entities(id, name) values ($3, 'Zari Test Traders') returning id),
  ev as (insert into ops_events(business_id, name, workflow, status, actor_user_id, occurred_at, metadata)
    select b.id, 'inventory.search_completed', 'inventory', 'success', $2, $4::timestamptz, x.meta
    from b, (values ('{"resultCount":0,"queryLength":4}'::jsonb), ('{"resultCount":3,"queryLength":5}'::jsonb)) x(meta)),
  er as (insert into ops_errors(business_id, fingerprint, classification, message, stack, source, occurred_at)
    select b.id, 'fp1', 'client_error', 'Meera Invented 9876500000', 'ECONNREFUSED at x', 'frontend', $4 from b),
  si as (insert into support_issues(business_id, reporter_user_id, description, module, client_submission_id, created_at)
    select b.id, $2, 'The label printer ate my labels', 'purchase', 'sub-1', $4 from b),
  sj as (insert into sync_jobs(business_id, category, operation, direction, title, status, error_code, error_message, error_detail, created_at)
    select b.id, 'erp', 'create_purchase', 'push', 'Bill 4471 from the wholesaler', 'failed', x.code, 'Meera Invented', 'ECONNREFUSED', $4
    from b, (values ('tally_not_running'), ('tally_not_running'), ('Bill 4471 from the wholesaler')) x(code)),
  cr as (insert into capture_runs(id, business_id, user_id, entity_id, mode, asset_ids, input_key, status, error, created_at)
    select gen_random_uuid(), b.id, $2, $3, 'product', array[gen_random_uuid()], 'k1', 'failed', 'Meera Invented 9876500000', $4 from b),
  vd as (insert into voucher_drafts(business_id, user_id, draft_key, saved_at, document, updated_at)
    select b.id, $2, x.key, 1, jsonb_build_object('form', 'pe', 'id', x.key, 'supplier', 'Meera Invented', 'lines', '[]'::jsonb), $4
    from b, (values ('draft-open'), ('draft-gone')) x(key))
  select 1`;
// A second business, to show that Pilot health's function keeps to the businesses it is given.
const SEED_SECOND = `
  with b as (insert into businesses(id, name, created_at) values ($1, 'Second Invented Shop', $3) returning id),
  ev as (insert into ops_events(business_id, name, workflow, status, actor_user_id, occurred_at, metadata)
    select b.id, 'inventory.search_completed', 'inventory', 'success', $2, $3::timestamptz, '{"resultCount":0,"queryLength":4}'::jsonb from b)
  insert into sync_jobs(business_id, category, operation, direction, title, status, error_code, error_message, error_detail, created_at)
    select b.id, 'erp', 'create_purchase', 'push', 'Second Invented Shop bill', 'failed', 'tally_not_running', 'Second Invented', 'ECONNREFUSED', $3 from b`;
// Separate, as the app does it: a draft exists first and is discarded afterwards.
const SEED_DISCARD = `
  insert into purchase_draft_discards(business_id, draft_id, user_id, draft_key, document, discarded_at)
  values ($1, 'draft-gone', $2, 'draft-gone', '{"supplier":"Meera Invented"}'::jsonb, $3)`;

test("every statement runs read-only on the real schema, empty and with invented records", async (t) => {
  const cluster = await startCluster("pilot_pulse_sql");
  if (typeof cluster === "string") {
    t.skip(`BLOCKED: ${cluster}`);
    return;
  }
  try {
    const db = cluster.client;
    await db.query(PLATFORM);
    // Hosted Supabase has this column; the local stand-in for auth.users does not.
    await db.query(
      "alter table auth.users add column last_sign_in_at timestamptz",
    );
    const files = (await readdir(DIR))
      .filter((name) => /^\d+_.*\.sql$/.test(name))
      .sort();
    for (const name of files)
      await db.query(await migrationText({ name, url: new URL(name, DIR) }));

    // A read-only session: any write inside a statement would fail here.
    await db.query(
      "set session characteristics as transaction read only; set statement_timeout = '30s'",
    );
    const rows: Record<string, unknown[]> = {};
    for (const entry of PULSE_STATEMENTS) {
      const result = await db
        .query(entry.sql, [FROM, TO])
        .catch((error: Error) => {
          throw new Error(`${entry.name}: ${error.message}`);
        });
      const columns = result.fields.map((field) => field.name).sort();
      assert.deepEqual(
        columns,
        ["business_id", "day", ...entry.dims, ...entry.measures].sort(),
        `${entry.name} returns exactly its declared columns`,
      );
      rows[entry.name] = result.rows;
    }
    // Empty tables: only the statements that count without grouping return rows, all zero.
    for (const [name, list] of Object.entries(rows))
      for (const row of list as Record<string, unknown>[])
        for (const measure of PULSE_STATEMENTS.find((s) => s.name === name)!
          .measures)
          assert.ok(
            row[measure] === null || Number(row[measure]) === 0,
            `${name}.${measure} is zero or null on an empty database`,
          );

    const empty = await db.query(combinedQuery({ from: FROM, to: TO }));
    const emptySnapshot = assembleSnapshot({
      generatedAt: TO,
      window: { from: FROM, to: TO },
      rows: empty.rows[0].pilot_pulse_rows,
      organisations: {},
      synthetic: true,
    });
    assert.equal(emptySnapshot.snapshot.organisations.length, 0);
    for (const entry of PULSE_STATEMENTS)
      assert.equal(emptySnapshot.snapshot.signals[entry.name]?.status, "ok");

    // A few invented records, including free text in columns that should hold codes.
    await db.query("set session characteristics as transaction read write");
    const B = "11111111-1111-4111-8111-111111111111";
    const U = "22222222-2222-4222-8222-222222222222";
    const E = "33333333-3333-4333-8333-333333333333";
    const at = "2026-11-26T06:00:00Z";
    await db.query(SEED, [B, U, E, at]);
    await db.query(SEED_DISCARD, [B, U, at]);
    await db.query("set session characteristics as transaction read only");

    const combined = await db.query(combinedQuery({ from: FROM, to: TO }));
    const object = combined.rows[0].pilot_pulse_rows as Record<
      string,
      Record<string, unknown>[]
    >;
    const text = JSON.stringify(object);
    for (const secret of SECRETS)
      assert.ok(
        !text.includes(secret),
        `"${secret}" never leaves the database`,
      );
    const find = (name: string, where: Record<string, unknown>) =>
      object[name].filter((row) =>
        Object.entries(where).every(([key, value]) => row[key] === value),
      );
    assert.equal(object.organisations.length, 1);
    assert.equal(object.organisations[0].business_id, B);
    assert.equal(object.organisations[0].members, 1);
    assert.equal(
      find("sync_jobs", { status: "failed", reason: "tally_not_running" })[0]
        .jobs,
      2,
    );
    assert.equal(
      find("sync_jobs", { status: "failed", reason: "other" })[0].jobs,
      1,
      "a free-text failure code is reported as other",
    );
    assert.equal(find("capture_runs", { reason: "other" })[0].runs, 1);
    assert.equal(find("saved_drafts", { form: "pe" })[0].drafts, 2);
    assert.equal(
      find("open_drafts", { form: "pe" })[0].open,
      1,
      "a discarded draft is not open",
    );
    assert.equal(object.purchase_discards[0].discards, 1);
    assert.equal(object.search_results[0].searches, 2);
    assert.equal(object.search_results[0].zero_results, 1);
    assert.equal(find("ops_errors", { source: "frontend" })[0].errors, 1);
    assert.equal(find("support_reports", { module: "purchase" })[0].reports, 1);
    assert.equal(find("people_active", { span: "window" })[0].people, 1);
    assert.equal(
      find("people_active", { span: "window" })[0].day,
      "2026-11-26",
    );
    assert.equal(find("sign_ins", {})[0].signed_in, 1);

    const { snapshot, caveats } = assembleSnapshot({
      generatedAt: TO,
      window: { from: FROM, to: TO },
      rows: object,
      organisations: { [B]: { label: "Shop A", kind: "test" } },
      synthetic: true,
    });
    assert.deepEqual(caveats, []);
    const checked = validateSnapshot(JSON.parse(JSON.stringify(snapshot)));
    assert.ok(checked.ok, JSON.stringify(checked));
    const report = runPilotPulse(snapshot);
    assert.deepEqual(report.authorizedActions, []);
    for (const secret of SECRETS)
      assert.ok(!JSON.stringify(report).includes(secret));

    // Pilot health (docs/architecture/hq-pilots.md): the function the app counts the pilot's shops with, called as the
    // server's own login. It must return what the statements return, for the listed businesses and for nobody else.
    const B2 = "44444444-4444-4444-8444-444444444444";
    await db.query("set session characteristics as transaction read write");
    await db.query(SEED_SECOND, [B2, U, at]);
    await db.query("set session characteristics as transaction read only");
    const call = (signal: string, businesses: string[] | null, from: string | null = NEAR, to: string | null = TO) =>
      db.query("select public.pilot_pulse_rows($1, $2, $3, $4::uuid[]) as rows", [signal, from, to, businesses]);
    const refused = async (run: Promise<unknown>, code: string, what: string) =>
      assert.equal(await run.then(() => "ran", (error: { code?: string }) => error.code), code, what);
    type Row = Record<string, unknown>;
    const direct: Record<string, Row[]> = {}, one: Record<string, Row[]> = {}, two: Record<string, Row[]> = {};
    for (const name of PILOT_SIGNALS)
      direct[name] = (await db.query(PULSE_STATEMENTS.find((s) => s.name === name)!.sql, [NEAR, TO])).rows;
    await db.query("set role service_role");
    for (const name of PILOT_SIGNALS) {
      one[name] = (await call(name, [B]).catch((error: Error) => { throw new Error(`${name}: ${error.message}`); })).rows[0].rows;
      two[name] = (await call(name, [B2, B])).rows[0].rows;
    }
    await db.query("reset role");
    // Compared as the app sends them: a number reads the same whether it came as a number or as text.
    const sent = (rows: Record<string, Row[]>, only: string[]) => {
      const kept = Object.fromEntries(Object.entries(rows).map(([name, list]) => [name, list.filter((row) => only.includes(String(row.business_id)))]));
      const { snapshot } = assembleSnapshot({ generatedAt: TO, window: { from: NEAR, to: TO }, rows: kept, organisations: {} });
      return Object.fromEntries(PILOT_SIGNALS.map((name) => [name, snapshot.signals[name]!.rows.map((row) => JSON.stringify(row)).sort()]));
    };
    assert.deepEqual(sent(one, [B]), sent(direct, [B]), "for one business, the function returns what the statements return");
    assert.deepEqual(sent(two, [B, B2]), sent(direct, [B, B2]), "and for two");
    for (const name of PILOT_SIGNALS) {
      assert.ok(one[name].every((row) => row.business_id === B), `${name}: only the business that was asked for`);
      assert.ok(two[name].every((row) => row.business_id === B || row.business_id === B2), name);
    }
    for (const name of ["organisations", "people_active", "ops_events", "search_results", "sync_jobs"])
      for (const business of [B, B2])
        assert.ok(two[name].some((row) => row.business_id === business), `${name} has rows for ${business}`);
    for (const name of ["ops_errors", "support_reports", "capture_runs", "saved_drafts", "open_drafts", "purchase_discards"])
      assert.ok(one[name].length > 0, `${name} has the invented records`);
    for (const secret of SECRETS)
      assert.ok(!JSON.stringify([one, two]).includes(secret), `"${secret}" is not in what the function returns`);

    // Anything but a listed kind of record, a short window and a short list is refused before a table is read.
    await db.query("set role service_role");
    const many = Array.from({ length: 41 }, (_, index) => `55555555-5555-4555-8555-${String(index).padStart(12, "0")}`);
    for (const [what, run] of [
      ["a kind of record that does not exist", () => call("nothing", [B])],
      ["sign-ins", () => call("sign_ins", [B])],
      ["records of no business", () => call("health_unattributed", [B])],
      ["text that is not a name", () => call("organisations'; drop table businesses; --", [B])],
      ["no business", () => call("organisations", [])],
      ["no list", () => call("organisations", null)],
      ["41 businesses", () => call("organisations", many)],
      ["85 days", () => call("organisations", [B], FROM, TO)],
      ["a window that ends before it starts", () => call("organisations", [B], TO, NEAR)],
      ["no start", () => call("organisations", [B], null, TO)],
      ["no end", () => call("organisations", [B], NEAR, null)],
    ] as [string, () => Promise<unknown>][]) await refused(run(), "22023", what);
    assert.equal((await call("organisations", many.slice(0, 40))).rows[0].rows.length, 0, "40 businesses, none of them real, is an empty answer");
    await db.query("reset role");
    // Only the server's own login may call it, and it runs with that login's rights.
    for (const role of ["anon", "authenticated"]) {
      await db.query(`set role ${role}`);
      await refused(call("organisations", [B]), "42501", `${role} may not call it`);
      await db.query("reset role");
    }
    const made = (await db.query(
      "select prosecdef, provolatile, proacl::text as acl from pg_proc where oid = 'public.pilot_pulse_rows(text, timestamptz, timestamptz, uuid[])'::regprocedure",
    )).rows[0];
    assert.equal(made.prosecdef, false);
    assert.equal(made.provolatile, "s");
    assert.ok(/service_role=X\//.test(made.acl) && !/[{,]=X\//.test(made.acl) && !/anon=|authenticated=/.test(made.acl), made.acl);

    // What HQ makes of it: only the shop on HQ's list is kept, and the page says what failed without a name in it.
    const both = assembleSnapshot({ generatedAt: TO, window: { from: NEAR, to: TO }, rows: two, organisations: { [B]: {}, [B2]: {} } }).snapshot;
    const checkedBoth = validateSnapshot(JSON.parse(JSON.stringify(both)));
    assert.ok(checkedBoth.ok, JSON.stringify(checkedBoth));
    const kept = receive(JSON.parse(JSON.stringify(both)), {}, [B], TO);
    assert.deepEqual(kept.snapshot.organisations.map((org) => org.id), [B]);
    assert.ok(!JSON.stringify(kept).includes(B2));
    const view = pilotsView({
      shops: [{ id: "66666666-6666-4666-8666-666666666666", version: 1, name: "Shop A", business: B, kind: "real", startedOn: "2026-11-20", agreedOn: "2026-11-19", lastActiveOn: null }],
      counts: kept, seen: {}, now: TO,
      link: linkOf({ keyMadeAt: NEAR, askedAt: TO, reportedAt: TO, failedAt: null, failedCode: null }, TO),
    });
    const tile = view.tiles[0];
    assert.equal(tile.state, "ready");
    assert.deepEqual(tile.failing.map((item) => [item.topic, item.text]), [["books:none", "1 of 3 failed"]], "the entry that failed for a reason of its own");
    assert.ok(tile.expected?.startsWith("2 tries found Tally closed"), "Tally being closed is not a failure");
    assert.ok(tile.hard.some((item) => item.topic === "help") && tile.hard.some((item) => item.topic === "unfinished:pe"));
    assert.deepEqual(tile.working.map((item) => item.key), ["search"]);
    for (const secret of SECRETS)
      assert.ok(!JSON.stringify(view).includes(secret));
    t.diagnostic(
      `${files.length} migrations applied; ${PULSE_STATEMENTS.length} statements ran read-only on PostgreSQL ${(await db.query("show server_version")).rows[0].server_version}; pilot_pulse_rows matched ${PILOT_SIGNALS.length} statements as service_role`,
    );
  } finally {
    await cluster.stop();
  }
});

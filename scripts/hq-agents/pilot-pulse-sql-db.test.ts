/**
 * Pilot Pulse: run every snapshot statement against the real migration chain on
 * a throwaway local Postgres. Nothing here touches a hosted database.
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
import {
  PLATFORM,
  migrationText,
  startCluster,
} from "../vision-real-schema-harness";

const DIR = new URL("../../supabase/migrations/", import.meta.url);
const FROM = "2026-10-01T00:00:00Z";
const TO = "2026-12-25T00:00:00Z";

// Invented values. None of them may appear in any statement's output.
const SECRETS = [
  "Zari Test Traders",
  "Meera Invented",
  "9876500000",
  "invented@example.test",
  "Bill 4471 from the wholesaler",
  "The label printer ate my labels",
  "ECONNREFUSED",
];
const SEED = `
  with b as (insert into businesses(id, name) values ($1, 'Zari Test Traders') returning id),
  u as (insert into auth.users(id, email, last_sign_in_at) values ($2, 'invented@example.test', $4) returning id),
  m as (insert into business_memberships(business_id, user_id, role) select b.id, u.id, 'owner' from b, u),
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
    t.diagnostic(
      `${files.length} migrations applied; ${PULSE_STATEMENTS.length} statements ran read-only on PostgreSQL ${(await db.query("show server_version")).rows[0].server_version}`,
    );
  } finally {
    await cluster.stop();
  }
});

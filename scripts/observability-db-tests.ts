import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const businessA = "11111111-1111-4111-8111-111111111111";
const businessB = "22222222-2222-4222-8222-222222222222";
const userA = "33333333-3333-4333-8333-333333333333";
const userB = "44444444-4444-4444-8444-444444444444";
const fingerprint = "abcdef0123456789abcd";
const otherFingerprint = "1234567890abcdef1234";

function sqlFile(name: string) {
  return readFileSync(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8")
    .replace(/notify pgrst, 'reload schema';/g, "");
}

async function main() {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon nologin;
      create role authenticated nologin;
      create role service_role nologin;
      grant authenticated to current_user;
      grant service_role to current_user;
      create table public.businesses (id uuid primary key);
      create table public.activity_log (id integer primary key, business_id uuid, action text);
      insert into public.businesses values ('${businessA}'), ('${businessB}');
      insert into public.activity_log values (1, '${businessA}', 'sale_posted');
      create or replace function public.current_auth_business_ids()
      returns setof uuid language sql stable as $$
        select nullif(current_setting('threadflo.business_id', true), '')::uuid
      $$;
    `);
    await db.exec(sqlFile("072_observability_foundation.sql"));
    await db.exec(sqlFile("073_observability_retention.sql"));

    await db.exec(`
      insert into public.support_issues
        (business_id, reporter_user_id, description, module, client_submission_id, error_fingerprint, status)
      values
        ('${businessA}', '${userA}', 'Store A report about a stuck purchase.', 'purchase', '55555555-5555-4555-8555-555555555555', '${fingerprint}', 'open'),
        ('${businessB}', '${userB}', 'Store B report about a stuck sale.', 'sales', '66666666-6666-4666-8666-666666666666', null, 'open');
    `);

    await db.exec(`select set_config('threadflo.business_id', '${businessA}', false)`);
    await db.exec("set role authenticated");
    const seenByA = await db.query<{ business_id: string }>("select business_id::text from public.support_issues");
    assert.deepEqual(seenByA.rows.map((row) => row.business_id), [businessA]);
    await assert.rejects(db.query("select id from public.ops_events"), /permission denied/i);
    await assert.rejects(db.query("select fingerprint from public.ops_issue_signals"), /permission denied/i);
    await assert.rejects(db.query("select id from public.ops_agent_records"), /permission denied/i);
    await assert.rejects(db.query("update public.support_issues set status = 'closed', severity = 'high'"), /permission denied/i);
    await assert.rejects(db.query("select public.ops_prune_telemetry(90, 45)"), /permission denied/i);
    await assert.rejects(db.query("select public.ops_note_signal('abcdef0123456789abcd', 'timeout', 'x', 'invoice', null)"), /permission denied/i);
    await db.exec("reset role");

    await db.exec(`select set_config('threadflo.business_id', '${businessB}', false)`);
    await db.exec("set role authenticated");
    const seenByB = await db.query<{ description: string }>("select description from public.support_issues");
    assert.equal(seenByB.rows.length, 1);
    assert.equal(seenByB.rows[0]?.description.includes("Store B"), true);
    assert.equal(seenByB.rows.some((row) => row.description.includes("Store A")), false);
    await db.exec("reset role");

    await db.query("select public.ops_note_signal($1, 'timeout', 'read failed', 'invoice', $2)", [fingerprint, businessA]);
    await db.query("select public.ops_note_signal($1, 'timeout', 'read failed', 'invoice', $2)", [fingerprint, businessB]);
    const grouped = await db.query<{ sharing: string; business_count: number; occurrence_count: number }>(
      "select sharing, business_count, occurrence_count from public.ops_issue_signals where fingerprint = $1",
      [fingerprint],
    );
    assert.equal(grouped.rows[0]?.sharing, "suspected_shared");
    assert.equal(grouped.rows[0]?.business_count, 2);
    assert.equal(grouped.rows[0]?.occurrence_count, 2);
    await db.query("update public.ops_issue_signals set sharing = 'confirmed_shared', sharing_lock = true where fingerprint = $1", [fingerprint]);
    await db.query("select public.ops_note_signal($1, 'timeout', 'read failed again', 'invoice', $2)", [fingerprint, businessA]);
    const locked = await db.query<{ sharing: string; occurrence_count: number }>(
      "select sharing, occurrence_count from public.ops_issue_signals where fingerprint = $1",
      [fingerprint],
    );
    assert.equal(locked.rows[0]?.sharing, "confirmed_shared");
    assert.equal(locked.rows[0]?.occurrence_count, 3);

    const old = "now() - interval '120 days'";
    await db.exec(`
      insert into public.ops_events (business_id, name, workflow, status, error_fingerprint, occurred_at, idempotency_key)
      values
        ('${businessA}', 'purchase.failed', 'purchase', 'failure', '${fingerprint}', ${old}, 'keep-open'),
        ('${businessA}', 'purchase.failed', 'purchase', 'failure', '${otherFingerprint}', ${old}, 'drop-old'),
        ('${businessA}', 'purchase.created', 'purchase', 'success', null, now(), 'keep-recent');
      insert into public.ops_errors (business_id, fingerprint, classification, message, source, occurred_at)
      values
        ('${businessA}', '${fingerprint}', 'timeout', 'read failed', 'api', ${old}),
        ('${businessA}', '${otherFingerprint}', 'unexpected', 'other', 'api', ${old});
    `);
    const linked = await db.query<{ id: string }>(
      `insert into public.ops_events (business_id, name, workflow, status, occurred_at, idempotency_key)
       values ('${businessA}', 'support.report_submitted', 'purchase', 'success', ${old}, 'linked-open')
       returning id::text`,
    );
    const issue = await db.query<{ id: string }>(
      `select id::text from public.support_issues where business_id = '${businessA}' limit 1`,
    );
    await db.query(
      `insert into public.support_issue_occurrences (issue_id, business_id, kind, event_id)
       values ($1, $2, 'user_report', $3)`,
      [issue.rows[0]?.id, businessA, linked.rows[0]?.id],
    );

    const tooShort = await db.query<{ result: { ok: boolean; error: string } }>("select public.ops_prune_telemetry(1, 45) result");
    assert.equal(tooShort.rows[0]?.result.ok, false);
    assert.equal(tooShort.rows[0]?.result.error, "retention_too_short");
    assert.equal(Number((await db.query<{ n: number }>("select count(*)::int as n from public.ops_events where idempotency_key = 'drop-old'")).rows[0]?.n), 1);

    const pruned = await db.query<{ result: { ok: boolean; events_deleted: number; errors_deleted: number } }>("select public.ops_prune_telemetry(90, 45) result");
    assert.equal(pruned.rows[0]?.result.ok, true);
    assert.equal(pruned.rows[0]?.result.events_deleted, 1);
    const remaining = await db.query<{ idempotency_key: string }>("select idempotency_key from public.ops_events order by idempotency_key");
    assert.deepEqual(remaining.rows.map((row) => row.idempotency_key), ["keep-open", "keep-recent", "linked-open"]);
    const errors = await db.query<{ fingerprint: string }>("select fingerprint from public.ops_errors");
    assert.deepEqual(errors.rows.map((row) => row.fingerprint), [fingerprint]);
    assert.equal(Number((await db.query<{ n: number }>("select count(*)::int as n from public.activity_log")).rows[0]?.n), 1);
    assert.equal(Number((await db.query<{ n: number }>("select count(*)::int as n from public.support_issues")).rows[0]?.n), 2);
    // Both calls can share one now(); compare the full run log instead of the "latest" row.
    const runs = await db.query<{ outcome: string; reason: string | null }>("select outcome, detail->>'reason' reason from public.ops_maintenance_runs where job = 'ops_prune_telemetry' order by outcome");
    assert.deepEqual(runs.rows, [{ outcome: "failed", reason: "retention_too_short" }, { outcome: "success", reason: null }]);

    await db.exec("set role authenticated");
    await assert.rejects(db.query("select id from public.ops_maintenance_runs"), /permission denied/i);
    await db.exec("reset role");

    console.log("PASS observability database: tenant select, denied internal tables, denied status changes, suspected_shared without auto confirm, lock preserved, unresolved evidence kept, audit log kept.");
  } finally {
    await db.close();
  }
}

void main();

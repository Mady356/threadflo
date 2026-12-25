/**
 * Pilot Pulse: the read-only statements that build a snapshot.
 *
 * Rules every statement here keeps (scripts/hq-agents/pilot-pulse.test.ts checks them):
 *   - one SELECT (or WITH ... SELECT); no write or schema keyword; no second statement
 *   - bounded by the window: $1 = from, $2 = to (timestamptz), and by a LIMIT
 *   - aggregates only: counts, sums, averages, percentiles, first/last day
 *   - no free-text column is selected. A code column is passed through CODE(),
 *     which turns anything that is not a short token into 'other' inside the
 *     database, so free text cannot leave it even if a column holds some.
 *   - safe on empty tables: no division, no cast of text that could fail
 *
 * Nothing in this file connects to a database. `combinedQuery` returns text for
 * a person to run in a read-only session; see docs/agents/pilot-pulse.md.
 */
import { PULSE_TIMEZONE, type SignalName } from "./types";

export type PulseStatement = {
  name: SignalName;
  /** What the rows mean, in one line. */
  purpose: string;
  tables: string[];
  /** Code columns in the result. */
  dims: string[];
  /** Number columns in the result. */
  measures: string[];
  /** window: rows are events inside the window. as_of: state at the end of the window. */
  scope: "window" | "as_of";
  limit: number;
  sql: string;
};

const TZ = PULSE_TIMEZONE;
/** India-time calendar day of a timestamp, as text. */
const DAY = (column: string) =>
  `to_char((${column} at time zone '${TZ}')::date, 'YYYY-MM-DD')`;
const IN_WINDOW = (column: string) =>
  `${column} >= $1::timestamptz and ${column} < $2::timestamptz`;
const BEFORE_END = (column: string) => `${column} < $2::timestamptz`;
/** A short token stays (lower-cased). Null becomes 'none'. Anything else becomes 'other'. */
const CODE = (expression: string) =>
  `case when ${expression} is null then 'none' when (${expression})::text ~ '^[A-Za-z0-9_.:-]{1,48}$' then lower((${expression})::text) else 'other' end`;
/** Tables keyed by business group map to the signed-in business like this. */
const GROUP_BUSINESS = "coalesce(g.auth_business_id, g.id)";
const SECONDS = (later: string, earlier: string) =>
  `extract(epoch from (${later} - ${earlier}))`;

const ROSTER_LIMIT = 500;
const ROW_LIMIT = 5000;

function statement(
  input: Omit<PulseStatement, "sql" | "limit"> & {
    sql: string;
    limit?: number;
  },
): PulseStatement {
  const limit = input.limit ?? ROW_LIMIT;
  return {
    ...input,
    limit,
    sql: `${input.sql.replace(/\s+/g, " ").trim()} limit ${limit}`,
  };
}

export const PULSE_STATEMENTS: PulseStatement[] = [
  statement({
    name: "organisations",
    purpose:
      "One row per organisation: id, day created, demo flag, number of members. No name is read.",
    tables: [
      "businesses",
      "business_groups",
      "demo_seed_installations",
      "business_memberships",
    ],
    dims: [],
    measures: ["created_in_window", "is_demo", "members"],
    scope: "as_of",
    limit: ROSTER_LIMIT,
    sql: `
      select b.id as business_id,
        ${DAY("b.created_at")} as day,
        (b.created_at >= $1::timestamptz)::int as created_in_window,
        (exists (select 1 from business_groups g where (g.auth_business_id = b.id or g.id = b.id) and g.is_demo)
          or exists (select 1 from demo_seed_installations d where d.business_id = b.id))::int as is_demo,
        (select count(*) from business_memberships m where m.business_id = b.id)::int as members
      from businesses b
      where ${BEFORE_END("b.created_at")}
      order by b.created_at`,
  }),
  statement({
    name: "sign_ins",
    purpose:
      "Members per organisation who signed in during the window, and the last sign-in day.",
    tables: ["business_memberships", "auth.users"],
    dims: [],
    measures: ["members", "signed_in", "never_signed_in"],
    scope: "as_of",
    limit: ROSTER_LIMIT,
    sql: `
      select m.business_id,
        ${DAY(`(max(u.last_sign_in_at) filter (where ${BEFORE_END("u.last_sign_in_at")}))`)} as day,
        count(*)::int as members,
        count(*) filter (where ${IN_WINDOW("u.last_sign_in_at")})::int as signed_in,
        count(*) filter (where u.last_sign_in_at is null)::int as never_signed_in
      from business_memberships m
      join auth.users u on u.id = m.user_id
      where ${BEFORE_END("m.created_at")}
      group by 1
      order by 1`,
  }),
  statement({
    name: "people_active",
    purpose:
      "Distinct people and active days per organisation, per week and for the whole window, from who wrote records.",
    tables: [
      "ops_events",
      "voucher_drafts",
      "purchase_invoice_receipts",
      "purchase_draft_discards",
      "invoice_ingestions",
      "capture_runs",
      "sales_visits",
      "sales_visit_events",
      "sales_orders",
      "production_orders",
      "godown_transfers",
      "print_jobs",
    ],
    dims: ["span"],
    measures: ["people", "active_days"],
    scope: "window",
    sql: `
      with acts as (
        select business_id, actor_user_id as actor, occurred_at as at from ops_events where ${IN_WINDOW("occurred_at")}
        union all select business_id, user_id, updated_at from voucher_drafts where ${IN_WINDOW("updated_at")}
        union all select business_id, received_by, received_at from purchase_invoice_receipts where ${IN_WINDOW("received_at")}
        union all select business_id, user_id, discarded_at from purchase_draft_discards where ${IN_WINDOW("discarded_at")}
        union all select business_id, user_id, created_at from invoice_ingestions where ${IN_WINDOW("created_at")}
        union all select business_id, user_id, created_at from capture_runs where ${IN_WINDOW("created_at")}
        union all select business_id, created_by, created_at from sales_visits where ${IN_WINDOW("created_at")}
        union all select business_id, actor_id, created_at from sales_visit_events where ${IN_WINDOW("created_at")}
        union all select business_id, created_by, created_at from sales_orders where ${IN_WINDOW("created_at")}
        union all select business_id, created_by, created_at from production_orders where ${IN_WINDOW("created_at")}
        union all select business_id, created_by, created_at from godown_transfers where ${IN_WINDOW("created_at")}
        union all select business_id, requested_by, created_at from print_jobs where ${IN_WINDOW("created_at")}
      ), keyed as (
        select business_id, actor,
          to_char(date_trunc('week', at at time zone '${TZ}')::date, 'YYYY-MM-DD') as wk,
          ${DAY("at")} as d
        from acts
      )
      select k.business_id,
        coalesce(k.wk, max(k.d)) as day,
        case when grouping(k.wk) = 0 then 'week' else 'window' end as span,
        count(distinct k.actor)::int as people,
        count(distinct k.d)::int as active_days
      from keyed k
      group by grouping sets ((k.business_id), (k.business_id, k.wk))
      order by 1, 3, 2`,
  }),
  statement({
    name: "ops_events",
    purpose:
      "Diagnostic events per organisation per day, by event name and outcome.",
    tables: ["ops_events"],
    dims: ["event", "status", "device"],
    measures: ["events"],
    scope: "window",
    sql: `
      select e.business_id,
        ${DAY("e.occurred_at")} as day,
        ${CODE("e.name")} as event,
        ${CODE("e.status")} as status,
        ${CODE("e.device_category")} as device,
        count(*)::int as events
      from ops_events e
      where ${IN_WINDOW("e.occurred_at")}
      group by 1, 2, 3, 4, 5
      order by 1, 2`,
  }),
  statement({
    name: "search_results",
    purpose:
      "Product searches per organisation per day and how many found nothing. The search words are not stored.",
    tables: ["ops_events"],
    dims: [],
    measures: ["searches", "zero_results"],
    scope: "window",
    sql: `
      select e.business_id,
        ${DAY("e.occurred_at")} as day,
        count(*)::int as searches,
        count(*) filter (where e.metadata->>'resultCount' = '0')::int as zero_results
      from ops_events e
      where e.name = 'inventory.search_completed' and ${IN_WINDOW("e.occurred_at")}
      group by 1, 2
      order by 1, 2`,
  }),
  statement({
    name: "ops_errors",
    purpose:
      "Logged errors per organisation per day by where they happened and their class. Messages and stacks are not read.",
    tables: ["ops_errors"],
    dims: ["source", "class"],
    measures: ["errors", "retries_exhausted"],
    scope: "window",
    sql: `
      select e.business_id,
        ${DAY("e.occurred_at")} as day,
        ${CODE("e.source")} as source,
        ${CODE("e.classification")} as class,
        count(*)::int as errors,
        count(*) filter (where e.retry_exhausted)::int as retries_exhausted
      from ops_errors e
      where ${IN_WINDOW("e.occurred_at")}
      group by 1, 2, 3, 4
      order by 1, 2`,
  }),
  statement({
    name: "support_reports",
    purpose:
      "Need help? reports per organisation per day by module, status and severity. What the person wrote is not read.",
    tables: ["support_issues"],
    dims: ["module", "status", "severity"],
    measures: ["reports"],
    scope: "window",
    sql: `
      select s.business_id,
        ${DAY("s.created_at")} as day,
        ${CODE("s.module")} as module,
        ${CODE("s.status")} as status,
        ${CODE("s.severity")} as severity,
        count(*)::int as reports
      from support_issues s
      where ${IN_WINDOW("s.created_at")}
      group by 1, 2, 3, 4, 5
      order by 1, 2`,
  }),
  statement({
    name: "saved_drafts",
    purpose:
      "Saved form drafts touched in the window, by form (pe purchase, si sale, ji job issue, jr job receive, ...).",
    tables: ["voucher_drafts"],
    dims: ["form"],
    measures: ["drafts"],
    scope: "window",
    sql: `
      select d.business_id,
        ${DAY("d.updated_at")} as day,
        ${CODE("d.document->>'form'")} as form,
        count(*)::int as drafts
      from voucher_drafts d
      where ${IN_WINDOW("d.updated_at")}
      group by 1, 2, 3
      order by 1, 2`,
  }),
  statement({
    name: "open_drafts",
    purpose:
      "Drafts still open at the end of the window (not discarded, not confirmed), with how many have sat untouched.",
    tables: ["voucher_drafts", "purchase_draft_discards"],
    dims: ["form"],
    measures: ["open", "idle_over_7d", "idle_over_30d", "touched_in_window"],
    scope: "as_of",
    sql: `
      select d.business_id,
        ${DAY("min(d.updated_at)")} as day,
        ${CODE("d.document->>'form'")} as form,
        count(*)::int as open,
        count(*) filter (where d.updated_at < $2::timestamptz - interval '7 days')::int as idle_over_7d,
        count(*) filter (where d.updated_at < $2::timestamptz - interval '30 days')::int as idle_over_30d,
        count(*) filter (where d.updated_at >= $1::timestamptz)::int as touched_in_window
      from voucher_drafts d
      where ${BEFORE_END("d.updated_at")}
        and coalesce(d.document->>'confirmed', 'false') <> 'true'
        and nullif(d.document->>'recordId', '') is null
        and not exists (select 1 from purchase_draft_discards x where x.business_id = d.business_id and x.draft_id = d.document->>'id')
      group by 1, 3
      order by 1, 3`,
  }),
  statement({
    name: "invoice_review_drafts",
    purpose: "Scanned-invoice review drafts created in the window, by status.",
    tables: ["draft_purchases"],
    dims: ["status"],
    measures: ["drafts"],
    scope: "window",
    sql: `
      select d.business_id,
        ${DAY("d.created_at")} as day,
        ${CODE("d.status")} as status,
        count(*)::int as drafts
      from draft_purchases d
      where ${IN_WINDOW("d.created_at")}
      group by 1, 2, 3
      order by 1, 2`,
  }),
  statement({
    name: "purchase_discards",
    purpose: "Purchase drafts discarded per organisation per day.",
    tables: ["purchase_draft_discards"],
    dims: [],
    measures: ["discards"],
    scope: "window",
    sql: `
      select d.business_id,
        ${DAY("d.discarded_at")} as day,
        count(*)::int as discards
      from purchase_draft_discards d
      where ${IN_WINDOW("d.discarded_at")}
      group by 1, 2
      order by 1, 2`,
  }),
  statement({
    name: "purchase_receipts",
    purpose:
      "Purchases received and purchases posted per organisation per day.",
    tables: ["purchase_invoice_receipts"],
    dims: ["step"],
    measures: ["purchases"],
    scope: "window",
    sql: `
      select r.business_id, ${DAY("r.received_at")} as day, 'received' as step, count(*)::int as purchases
      from purchase_invoice_receipts r
      where ${IN_WINDOW("r.received_at")}
      group by 1, 2
      union all
      select r.business_id, ${DAY("r.posted_at")} as day, 'posted' as step, count(*)::int as purchases
      from purchase_invoice_receipts r
      where r.stage = 'posted' and ${IN_WINDOW("r.posted_at")}
      group by 1, 2
      order by 1, 2`,
  }),
  statement({
    name: "invoice_uploads",
    purpose:
      "Invoice uploads started per organisation per day by upload state, with pages and seconds until the file was ready.",
    tables: ["invoice_ingestions"],
    dims: ["status"],
    measures: ["uploads", "pages", "timed", "ready_seconds_avg"],
    scope: "window",
    sql: `
      select i.business_id,
        ${DAY("i.created_at")} as day,
        ${CODE("i.upload_status")} as status,
        count(*)::int as uploads,
        coalesce(sum(cardinality(i.asset_ids)), 0)::int as pages,
        count(i.source_ready_at)::int as timed,
        round(avg(${SECONDS("i.source_ready_at", "i.created_at")})::numeric, 1) as ready_seconds_avg
      from invoice_ingestions i
      where ${IN_WINDOW("i.created_at")}
      group by 1, 2, 3
      order by 1, 2`,
  }),
  statement({
    name: "invoice_extractions",
    purpose:
      "Invoice readings per organisation per day by outcome, with attempts and seconds taken.",
    tables: ["document_extractions"],
    dims: ["status"],
    measures: [
      "extractions",
      "attempts",
      "timed",
      "seconds_avg",
      "seconds_p50",
      "seconds_p90",
    ],
    scope: "window",
    sql: `
      select x.business_id,
        ${DAY("x.created_at")} as day,
        ${CODE("x.status")} as status,
        count(*)::int as extractions,
        coalesce(sum(x.attempts), 0)::int as attempts,
        count(*) filter (where x.started_at is not null and x.completed_at is not null)::int as timed,
        round(avg(${SECONDS("x.completed_at", "x.started_at")})::numeric, 1) as seconds_avg,
        round((percentile_cont(0.5) within group (order by ${SECONDS("x.completed_at", "x.started_at")}))::numeric, 1) as seconds_p50,
        round((percentile_cont(0.9) within group (order by ${SECONDS("x.completed_at", "x.started_at")}))::numeric, 1) as seconds_p90
      from document_extractions x
      where ${IN_WINDOW("x.created_at")}
      group by 1, 2, 3
      order by 1, 2`,
  }),
  statement({
    name: "capture_runs",
    purpose:
      "Smart-capture runs (invoice or product photo) per organisation per day by outcome and failure code, with seconds taken.",
    tables: ["capture_runs"],
    dims: ["mode", "status", "reason"],
    measures: ["runs", "retried", "timed", "seconds_avg", "seconds_p50"],
    scope: "window",
    sql: `
      select c.business_id,
        ${DAY("c.created_at")} as day,
        ${CODE("c.mode")} as mode,
        ${CODE("c.status")} as status,
        ${CODE("c.error")} as reason,
        count(*)::int as runs,
        count(*) filter (where c.attempts > 1)::int as retried,
        count(*) filter (where c.started_at is not null and c.completed_at is not null)::int as timed,
        round(avg(${SECONDS("c.completed_at", "c.started_at")})::numeric, 1) as seconds_avg,
        round((percentile_cont(0.5) within group (order by ${SECONDS("c.completed_at", "c.started_at")}))::numeric, 1) as seconds_p50
      from capture_runs c
      where ${IN_WINDOW("c.created_at")}
      group by 1, 2, 3, 4, 5
      order by 1, 2`,
  }),
  statement({
    name: "sales_visits",
    purpose:
      "Sales started per organisation per day by how they ended, and how many were paid.",
    tables: ["sales_visits"],
    dims: ["status"],
    measures: [
      "visits",
      "with_invoice",
      "paid_in_full",
      "part_paid",
      "unpaid",
      "fulfilled",
    ],
    scope: "window",
    sql: `
      select v.business_id,
        ${DAY("v.created_at")} as day,
        ${CODE("v.status")} as status,
        count(*)::int as visits,
        count(v.sale_id)::int as with_invoice,
        count(*) filter (where v.total > 0 and v.paid >= v.total)::int as paid_in_full,
        count(*) filter (where v.paid > 0 and v.paid < v.total)::int as part_paid,
        count(*) filter (where v.total > 0 and v.paid = 0)::int as unpaid,
        count(*) filter (where v.fulfilled)::int as fulfilled
      from sales_visits v
      where ${IN_WINDOW("v.created_at")}
      group by 1, 2, 3
      order by 1, 2`,
  }),
  statement({
    name: "sales_receipts",
    purpose:
      "Payments recorded per organisation per day by mode. No amount is read.",
    tables: ["sales_receipts", "sales_visits"],
    dims: ["mode"],
    measures: ["receipts"],
    scope: "window",
    sql: `
      select v.business_id,
        ${DAY("r.created_at")} as day,
        ${CODE("replace(r.mode, ' ', '_')")} as mode,
        count(*)::int as receipts
      from sales_receipts r
      join sales_visits v on v.id = r.visit_id
      where ${IN_WINDOW("r.created_at")}
      group by 1, 2, 3
      order by 1, 2`,
  }),
  statement({
    name: "sales_orders",
    purpose: "Customer orders taken per organisation per day by status.",
    tables: ["sales_orders"],
    dims: ["status"],
    measures: ["orders"],
    scope: "window",
    sql: `
      select o.business_id,
        ${DAY("o.created_at")} as day,
        ${CODE("o.status")} as status,
        count(*)::int as orders
      from sales_orders o
      where ${IN_WINDOW("o.created_at")}
      group by 1, 2, 3
      order by 1, 2`,
  }),
  statement({
    name: "sales_returns",
    purpose:
      "Sales returns per organisation per day by outcome, and refunds paid.",
    tables: ["sales_return_documents", "sales_refund_documents"],
    dims: ["outcome"],
    measures: ["documents"],
    scope: "window",
    sql: `
      select d.business_id, ${DAY("d.created_at")} as day,
        ${CODE("replace(d.outcome, ' ', '_')")} as outcome, count(*)::int as documents
      from sales_return_documents d
      where ${IN_WINDOW("d.created_at")}
      group by 1, 2, 3
      union all
      select f.business_id, ${DAY("f.created_at")} as day, 'refund_paid' as outcome, count(*)::int as documents
      from sales_refund_documents f
      where ${IN_WINDOW("f.created_at")}
      group by 1, 2
      order by 1, 2`,
  }),
  statement({
    name: "job_work",
    purpose:
      "Production steps per organisation per day: orders created, jobs created, issued to a job worker, received back, completed.",
    tables: [
      "production_orders",
      "production_jobs",
      "job_issue_slips",
      "job_receive_records",
      "business_groups",
    ],
    dims: ["step"],
    measures: ["records"],
    scope: "window",
    sql: `
      select o.business_id, ${DAY("o.created_at")} as day, 'order_created' as step, count(*)::int as records
      from production_orders o
      where ${IN_WINDOW("o.created_at")}
      group by 1, 2
      union all
      select ${GROUP_BUSINESS}, ${DAY("j.created_at")}, 'job_created', count(*)::int
      from production_jobs j left join business_groups g on g.id = j.business_group_id
      where ${IN_WINDOW("j.created_at")}
      group by 1, 2
      union all
      select ${GROUP_BUSINESS}, ${DAY("s.created_at")}, 'issued', count(*)::int
      from job_issue_slips s join production_jobs j on j.id = s.job_id left join business_groups g on g.id = j.business_group_id
      where ${IN_WINDOW("s.created_at")}
      group by 1, 2
      union all
      select ${GROUP_BUSINESS}, ${DAY("r.created_at")}, 'received', count(*)::int
      from job_receive_records r
        left join job_issue_slips s on s.id = r.issue_slip_id
        left join production_jobs j on j.id = coalesce(r.job_id, s.job_id)
        left join business_groups g on g.id = j.business_group_id
      where ${IN_WINDOW("r.created_at")}
      group by 1, 2
      union all
      select ${GROUP_BUSINESS}, ${DAY("j.completed_at")}, 'job_completed', count(*)::int
      from production_jobs j left join business_groups g on g.id = j.business_group_id
      where ${IN_WINDOW("j.completed_at")}
      group by 1, 2
      order by 1, 2`,
  }),
  statement({
    name: "stock_movements",
    purpose: "Stock movements per organisation per day by type.",
    tables: ["inventory_movements", "business_groups"],
    dims: ["type"],
    measures: ["movements"],
    scope: "window",
    sql: `
      select ${GROUP_BUSINESS} as business_id,
        ${DAY("m.created_at")} as day,
        ${CODE("m.movement_type")} as type,
        count(*)::int as movements
      from inventory_movements m
      left join business_groups g on g.id = m.business_group_id
      where ${IN_WINDOW("m.created_at")}
      group by 1, 2, 3
      order by 1, 2`,
  }),
  statement({
    name: "sync_jobs",
    purpose:
      "Bridge sync jobs per organisation per day by provider, direction, outcome and failure code.",
    tables: ["sync_jobs", "erp_connections"],
    dims: ["provider", "category", "direction", "status", "reason"],
    measures: ["jobs", "attempts"],
    scope: "window",
    sql: `
      select j.business_id,
        ${DAY("j.created_at")} as day,
        ${CODE("c.provider")} as provider,
        ${CODE("j.category")} as category,
        ${CODE("j.direction")} as direction,
        ${CODE("j.status")} as status,
        ${CODE("j.error_code")} as reason,
        count(*)::int as jobs,
        coalesce(sum(j.attempt_count), 0)::int as attempts
      from sync_jobs j
      left join erp_connections c on c.id = j.connection_id
      where ${IN_WINDOW("j.created_at")}
      group by 1, 2, 3, 4, 5, 6, 7
      order by 1, 2`,
  }),
  statement({
    name: "sync_outboxes",
    purpose:
      "Entries waiting to reach the books at the end of the window, by outbox and state, with how many have waited over a day.",
    tables: [
      "bridge_purchase_outbox",
      "bridge_sale_outbox",
      "bridge_financial_outbox",
      "bridge_cloud_outbox",
    ],
    dims: ["outbox", "status"],
    measures: ["entries", "created_in_window", "waiting_over_1d"],
    scope: "as_of",
    sql: `
      with entries as (
        select business_id, 'purchase' as outbox, status, created_at from bridge_purchase_outbox where ${BEFORE_END("created_at")}
        union all select business_id, 'sale', status, created_at from bridge_sale_outbox where ${BEFORE_END("created_at")}
        union all select business_id, 'financial', status, created_at from bridge_financial_outbox where ${BEFORE_END("created_at")}
        union all select business_id, 'cloud', status, created_at from bridge_cloud_outbox where ${BEFORE_END("created_at")}
      )
      select e.business_id,
        ${DAY("min(e.created_at)")} as day,
        e.outbox,
        ${CODE("e.status")} as status,
        count(*)::int as entries,
        count(*) filter (where e.created_at >= $1::timestamptz)::int as created_in_window,
        count(*) filter (where e.created_at < $2::timestamptz - interval '1 day')::int as waiting_over_1d
      from entries e
      group by 1, 3, 4
      order by 1, 3, 4`,
  }),
  statement({
    name: "accounting_events",
    purpose:
      "Cloud accounting sync events per organisation per day by outcome.",
    tables: ["accounting_sync_events"],
    dims: ["status"],
    measures: ["events", "attempts"],
    scope: "window",
    sql: `
      select a.business_id,
        ${DAY("a.created_at")} as day,
        ${CODE("a.status")} as status,
        count(*)::int as events,
        coalesce(sum(a.attempt_count), 0)::int as attempts
      from accounting_sync_events a
      where ${IN_WINDOW("a.created_at")}
      group by 1, 2, 3
      order by 1, 2`,
  }),
  statement({
    name: "print_jobs",
    purpose:
      "Print jobs per organisation per day by kind, outcome, failure code and what the operator said happened.",
    tables: ["print_jobs"],
    dims: ["kind", "status", "reason", "outcome"],
    measures: ["jobs", "labels_asked", "labels_printed"],
    scope: "window",
    sql: `
      select p.business_id,
        ${DAY("p.created_at")} as day,
        ${CODE("p.kind")} as kind,
        ${CODE("p.status")} as status,
        ${CODE("p.error_code")} as reason,
        ${CODE("p.operator_outcome")} as outcome,
        count(*)::int as jobs,
        coalesce(sum(p.quantity), 0)::int as labels_asked,
        coalesce(sum(p.labels_printed), 0)::int as labels_printed
      from print_jobs p
      where ${IN_WINDOW("p.created_at")}
      group by 1, 2, 3, 4, 5, 6
      order by 1, 2`,
  }),
  statement({
    name: "connections",
    purpose:
      "Connections per organisation at the end of the window by kind, provider and state, with the last day each worked.",
    tables: [
      "erp_connections",
      "accounting_connections",
      "provider_connections",
      "bridge_devices",
      "comms_connections",
      "meta_ads_connections",
      "business_groups",
    ],
    dims: ["source", "provider", "status", "reason"],
    measures: ["connections", "created_in_window", "quiet_over_7d"],
    scope: "as_of",
    sql: `
      with conns as (
        select c.business_id, 'books_bridge' as source, c.provider, c.status, c.last_error_code as reason, c.last_sync_at as last_ok, c.created_at
        from erp_connections c where ${BEFORE_END("c.created_at")}
        union all
        select a.business_id, 'books_cloud', a.provider, a.status, null, a.last_successful_sync_at, a.created_at
        from accounting_connections a where ${BEFORE_END("a.created_at")}
        union all
        select p.business_id, 'shop_or_payments', p.provider, case when p.last_error is not null then 'error' else 'connected' end, null, p.last_read_at, p.created_at
        from provider_connections p where ${BEFORE_END("p.created_at")}
        union all
        select d.business_id, 'bridge_device', d.os, case when d.revoked_at is not null then 'revoked' else 'paired' end, null, d.last_seen_at, d.created_at
        from bridge_devices d where ${BEFORE_END("d.created_at")}
        union all
        select ${GROUP_BUSINESS}, 'whatsapp', w.provider, w.status, null, w.last_checked_at, w.created_at
        from comms_connections w left join business_groups g on g.id = w.business_group_id where ${BEFORE_END("w.created_at")}
        union all
        select m.business_id, 'ads', 'meta_ads', 'connected', null, m.updated_at, m.created_at
        from meta_ads_connections m where ${BEFORE_END("m.created_at")}
      )
      select c.business_id,
        ${DAY("max(c.last_ok)")} as day,
        c.source,
        ${CODE("c.provider")} as provider,
        ${CODE("c.status")} as status,
        ${CODE("c.reason")} as reason,
        count(*)::int as connections,
        count(*) filter (where c.created_at >= $1::timestamptz)::int as created_in_window,
        count(*) filter (where c.last_ok is null or c.last_ok < $2::timestamptz - interval '7 days')::int as quiet_over_7d
      from conns c
      group by 1, 3, 4, 5, 6
      order by 1, 3, 4`,
  }),
  statement({
    name: "master_imports",
    purpose:
      "Item, supplier and customer file imports started per organisation per day, and whether each was confirmed.",
    tables: ["merchant_csv_imports"],
    dims: ["kind", "state"],
    measures: ["imports"],
    scope: "window",
    sql: `
      select i.business_id,
        ${DAY("i.created_at")} as day,
        ${CODE("i.kind")} as kind,
        case when i.confirmed then 'confirmed' else 'open' end as state,
        count(*)::int as imports
      from merchant_csv_imports i
      where ${IN_WINDOW("i.created_at")}
      group by 1, 2, 3, 4
      order by 1, 2`,
  }),
  statement({
    name: "master_import_rows",
    purpose:
      "Rows inside those imports by what happened to them (pending, created, already there, needs correction).",
    tables: ["merchant_csv_import_rows", "merchant_csv_imports"],
    dims: ["kind", "state"],
    measures: ["import_rows"],
    scope: "window",
    sql: `
      select i.business_id,
        ${DAY("min(i.created_at)")} as day,
        ${CODE("i.kind")} as kind,
        ${CODE("r.state")} as state,
        count(*)::int as import_rows
      from merchant_csv_import_rows r
      join merchant_csv_imports i on i.business_id = r.business_id and i.actor_id = r.actor_id and i.id = r.import_id
      where ${IN_WINDOW("i.created_at")}
      group by 1, 3, 4
      order by 1, 3, 4`,
  }),
  statement({
    name: "staff_invitations",
    purpose:
      "Staff invitations sent per organisation per day by what became of them.",
    tables: ["business_invitations"],
    dims: ["status"],
    measures: ["invitations"],
    scope: "window",
    sql: `
      select i.business_id,
        ${DAY("i.created_at")} as day,
        ${CODE("i.status")} as status,
        count(*)::int as invitations
      from business_invitations i
      where ${IN_WINDOW("i.created_at")}
      group by 1, 2, 3
      order by 1, 2`,
  }),
  statement({
    name: "milestones",
    purpose:
      "The first day each organisation ever reached a milestone (up to the end of the window).",
    tables: [
      "document_extractions",
      "purchase_invoice_receipts",
      "sales_visits",
      "job_issue_slips",
      "production_jobs",
      "business_groups",
      "sync_jobs",
      "print_jobs",
    ],
    dims: ["milestone"],
    measures: ["reached_in_window"],
    scope: "as_of",
    sql: `
      with firsts as (
        select x.business_id, 'first_invoice_read' as milestone, min(x.completed_at) as at
        from document_extractions x where x.status in ('ready', 'needs_review') and ${BEFORE_END("x.completed_at")} group by 1
        union all
        select r.business_id, 'first_purchase_posted', min(r.posted_at)
        from purchase_invoice_receipts r where r.stage = 'posted' and ${BEFORE_END("r.posted_at")} group by 1
        union all
        select v.business_id, 'first_sale', min(v.created_at)
        from sales_visits v where v.status = 'confirmed' and ${BEFORE_END("v.created_at")} group by 1
        union all
        select ${GROUP_BUSINESS}, 'first_job_issued', min(s.created_at)
        from job_issue_slips s join production_jobs j on j.id = s.job_id left join business_groups g on g.id = j.business_group_id
        where ${BEFORE_END("s.created_at")} group by 1
        union all
        select j.business_id, 'first_books_sync', min(j.completed_at)
        from sync_jobs j where j.status = 'completed' and j.direction = 'push' and ${BEFORE_END("j.completed_at")} group by 1
        union all
        select p.business_id, 'first_label_printed', min(p.completed_at)
        from print_jobs p where p.status = 'completed' and p.kind = 'labels' and ${BEFORE_END("p.completed_at")} group by 1
      )
      select f.business_id,
        ${DAY("f.at")} as day,
        f.milestone,
        (f.at >= $1::timestamptz)::int as reached_in_window
      from firsts f
      where f.at is not null
      order by 1, 3`,
  }),
  statement({
    name: "health_purchase_stock",
    purpose:
      "Purchases posted in the window, and how many of them have no stock-in movement linked to them.",
    tables: ["purchase_invoice_receipts", "inventory_movements"],
    dims: [],
    measures: ["posted", "without_stock_movement"],
    scope: "window",
    sql: `
      select r.business_id,
        ${DAY("max(r.posted_at)")} as day,
        count(*)::int as posted,
        count(*) filter (where not exists (
          select 1 from inventory_movements m
          where m.related_entity_type = 'purchase_entry' and m.related_entity_id = r.purchase_id
        ))::int as without_stock_movement
      from purchase_invoice_receipts r
      where r.stage = 'posted' and ${IN_WINDOW("r.posted_at")}
      group by 1
      order by 1`,
  }),
  statement({
    name: "health_sales_money",
    purpose:
      "Sales started in the window whose money or invoice does not add up.",
    tables: ["sales_visits", "sales_receipts"],
    dims: [],
    measures: [
      "visits",
      "confirmed_without_invoice",
      "paid_more_than_total",
      "returned_more_than_total",
      "payment_without_sale",
    ],
    scope: "window",
    sql: `
      select v.business_id,
        ${DAY("max(v.created_at)")} as day,
        count(*)::int as visits,
        count(*) filter (where v.status = 'confirmed' and v.sale_id is null)::int as confirmed_without_invoice,
        count(*) filter (where v.paid > v.total)::int as paid_more_than_total,
        count(*) filter (where v.returned > v.total)::int as returned_more_than_total,
        count(*) filter (where v.status in ('discarded', 'no_purchase')
          and exists (select 1 from sales_receipts r where r.visit_id = v.id))::int as payment_without_sale
      from sales_visits v
      where ${IN_WINDOW("v.created_at")}
      group by 1
      order by 1`,
  }),
  statement({
    name: "health_negative_stock",
    purpose:
      "Stock records per organisation and how many show a quantity below zero.",
    tables: ["inventory_units", "company_entities", "business_groups"],
    dims: [],
    measures: ["stock_records", "below_zero", "changed_in_window"],
    scope: "as_of",
    limit: ROSTER_LIMIT,
    sql: `
      select ${GROUP_BUSINESS} as business_id,
        ${DAY("max(u.updated_at)")} as day,
        count(*)::int as stock_records,
        count(*) filter (where u.quantity < 0)::int as below_zero,
        count(*) filter (where u.updated_at >= $1::timestamptz)::int as changed_in_window
      from inventory_units u
      left join company_entities e on e.id = u.company_entity_id
      left join business_groups g on g.id = e.business_group_id
      where ${BEFORE_END("u.updated_at")}
      group by 1
      order by 1`,
  }),
  statement({
    name: "health_duplicate_purchases",
    purpose:
      "Sets of purchases that share one supplier and one bill number, counted per organisation. The bill number itself is not returned.",
    tables: ["purchase_entries", "business_groups"],
    dims: [],
    measures: ["duplicate_sets", "extra_records", "sets_touched_in_window"],
    scope: "as_of",
    limit: ROSTER_LIMIT,
    sql: `
      with sets as (
        select e.business_group_id, count(*) as copies, max(e.created_at) as latest
        from purchase_entries e
        where ${BEFORE_END("e.created_at")}
          and e.supplier_id is not null
          and coalesce(e.status, '') <> 'cancelled'
        group by e.business_group_id, e.supplier_id, e.invoice_number
        having count(*) > 1 and count(e.invoice_number) > 1
      )
      select ${GROUP_BUSINESS} as business_id,
        ${DAY("max(s.latest)")} as day,
        count(*)::int as duplicate_sets,
        coalesce(sum(s.copies - 1), 0)::int as extra_records,
        count(*) filter (where s.latest >= $1::timestamptz)::int as sets_touched_in_window
      from sets s
      left join business_groups g on g.id = s.business_group_id
      group by 1
      order by 1`,
  }),
  statement({
    name: "health_unattributed",
    purpose:
      "Records created in the window that belong to no organisation, and job receipts linked to no job.",
    tables: [
      "purchase_entries",
      "sale_entries",
      "production_jobs",
      "inventory_movements",
      "job_receive_records",
    ],
    dims: ["record"],
    measures: ["records"],
    scope: "window",
    limit: ROSTER_LIMIT,
    sql: `
      select null::uuid as business_id, ${DAY("max(e.created_at)")} as day, 'purchase' as record, count(*)::int as records
      from purchase_entries e where e.business_group_id is null and ${IN_WINDOW("e.created_at")}
      union all
      select null::uuid, ${DAY("max(s.created_at)")}, 'sale', count(*)::int
      from sale_entries s where s.business_group_id is null and ${IN_WINDOW("s.created_at")}
      union all
      select null::uuid, ${DAY("max(j.created_at)")}, 'production_job', count(*)::int
      from production_jobs j where j.business_group_id is null and ${IN_WINDOW("j.created_at")}
      union all
      select null::uuid, ${DAY("max(m.created_at)")}, 'stock_movement', count(*)::int
      from inventory_movements m where m.business_group_id is null and ${IN_WINDOW("m.created_at")}
      union all
      select null::uuid, ${DAY("max(r.created_at)")}, 'job_receipt_without_job', count(*)::int
      from job_receive_records r where r.job_id is null and r.issue_slip_id is null and ${IN_WINDOW("r.created_at")}
      order by 3`,
  }),
  statement({
    name: "stuck_work",
    purpose:
      "Work that started and has not finished by the end of the window: uploads, readings, print jobs, sync jobs, photo clean-up.",
    tables: [
      "invoice_ingestions",
      "document_extractions",
      "capture_runs",
      "print_jobs",
      "sync_jobs",
      "purchase_photo_cleanup",
    ],
    dims: ["work", "status", "reason"],
    measures: ["items", "started_in_window"],
    scope: "as_of",
    sql: `
      with waiting as (
        select business_id, 'invoice_upload' as work, upload_status as status, null::text as reason, created_at
        from invoice_ingestions where upload_status in ('reserved', 'uploading') and created_at < $2::timestamptz - interval '1 hour'
        union all
        select business_id, 'invoice_reading', status, null, created_at
        from document_extractions where status in ('waiting_for_source', 'queued', 'processing') and created_at < $2::timestamptz - interval '1 hour'
        union all
        select business_id, 'capture_run', status, null, created_at
        from capture_runs where status in ('queued', 'processing', 'partial') and created_at < $2::timestamptz - interval '1 hour'
        union all
        select business_id, 'print_job', status, null, created_at
        from print_jobs where status in ('held', 'queued', 'claimed', 'printing') and created_at < $2::timestamptz - interval '1 day'
        union all
        select business_id, 'sync_job', status, error_code, created_at
        from sync_jobs where status in ('queued', 'running', 'paused') and created_at < $2::timestamptz - interval '1 day'
        union all
        select business_id, 'photo_cleanup', status, null, created_at
        from purchase_photo_cleanup where status in ('pending', 'processing', 'failed') and created_at < $2::timestamptz - interval '1 day'
      )
      select w.business_id,
        ${DAY("min(w.created_at)")} as day,
        w.work,
        ${CODE("w.status")} as status,
        ${CODE("w.reason")} as reason,
        count(*)::int as items,
        count(*) filter (where w.created_at >= $1::timestamptz)::int as started_in_window
      from waiting w
      group by 1, 3, 4, 5
      order by 1, 3, 4`,
  }),
];

export const STATEMENT_BY_NAME: Record<string, PulseStatement> =
  Object.fromEntries(PULSE_STATEMENTS.map((entry) => [entry.name, entry]));

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

function instantLiteral(value: string, label: string): string {
  if (
    typeof value !== "string" ||
    !ISO_INSTANT.test(value) ||
    Number.isNaN(Date.parse(value))
  )
    throw new Error(`${label} must be a UTC time such as 2026-12-01T00:00:00Z`);
  return `'${value}'`;
}

/**
 * One read-only query that returns a single JSON object, one key per statement.
 * It is text for a person to run. The window values are checked and written in
 * as literals so the result works where bind parameters are not available
 * (for example a SQL editor). Run it in a read-only transaction.
 */
export function combinedQuery(window: { from: string; to: string }): string {
  const from = instantLiteral(window.from, "from");
  const to = instantLiteral(window.to, "to");
  if (Date.parse(window.from) >= Date.parse(window.to))
    throw new Error("from must be before to");
  const parts = PULSE_STATEMENTS.map((entry) => {
    const sql = entry.sql.replace(/\$1\b/g, from).replace(/\$2\b/g, to);
    return `'${entry.name}', (select coalesce(json_agg(t), '[]'::json) from (${sql}) t)`;
  });
  return `select json_build_object(\n  ${parts.join(",\n  ")}\n) as pilot_pulse_rows`;
}

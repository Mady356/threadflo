/**
 * Meta Marketing API research adapter (INT-RESEARCH-07). READ ONLY, fixture-verified only.
 *
 * One connection = one ad account (act_<id>) inside one business portfolio. A token that can see several
 * ad accounts is connected once per ad account, so each account's evidence is isolated by the core's
 * (tenant, provider, external account) identity.
 *
 * Insights are period aggregates, not objects. Each report definition below is its own dataset, and each row's
 * externalId encodes the full report scope (account, level, object, date interval, breakdown values, attribution
 * windows, definition hash). Re-collecting the same window produces new versions of the same records (metric
 * revisions); a different attribution or breakdown configuration can never overwrite it.
 *
 * Asynchronous Insights jobs (POST /act_<id>/insights → report_run_id) are deliberately NOT declared:
 * they create a report job through POST outside this adapter's reviewed read-only allowlist. See docs/integrations/research/meta-ads/05-insights-and-attribution.md.
 */
import {
  AuthorizationRequired, InvalidProviderResponse, MutationBlocked, RateLimited, RESEARCH_CONTRACT_VERSION, ResearchError, TransientProviderError,
  type AdapterContext, type DatasetDescriptor, type HttpResponse, type PageResult, type ResearchAdapter, type SourceRecordInput,
} from "../contract";
import { canonicalJson, isPlainObject, parseLossless, RawNumber, type JsonValue } from "../json";
import { createHash } from "node:crypto";

export const META_API_VERSION = "v27.0"; // released 2026-11-04; v25.0 expires 2027-02-23 (Marketing API changelog)
export const META_GRAPH_HOST = "graph.facebook.com";
/** shortcut: one CDN host and one path shape; real signed image URLs vary by host and path. Needs a contract item before live use. */
export const META_CDN_HOST = "scontent.xx.fbcdn.net";
const BASE = `https://${META_GRAPH_HOST}/${META_API_VERSION}`;

/** Permissions a research token may carry. Anything else (write, messaging, lead or audience access) refuses the connection. */
export const META_ALLOWED_PERMISSIONS = ["ads_read", "public_profile"];
export const META_FORBIDDEN_PERMISSIONS = [
  "ads_management", "business_management", "catalog_management", "pages_manage_ads", "pages_manage_posts", "pages_manage_metadata", "pages_manage_engagement",
  "pages_messaging", "instagram_manage_messages", "instagram_content_publish", "instagram_manage_comments", "whatsapp_business_messaging", "whatsapp_business_management",
  "leads_retrieval", "manage_pages", "publish_pages", "ads_management_standard_access",
];

const DAY = 86_400_000;
export const MAX_WINDOW_DAYS = 93;        // bounded per run; longer histories are several range runs
export const MAX_HISTORY_MONTHS = 37;     // date_preset=maximum returns at most 37 months
export const BREAKDOWN_REACH_MONTHS = 13; // reach/frequency omitted for breakdown queries older than 13 months (since 2025-06-10)
export const REVISION_WINDOW_DAYS = 28;   // recommended local overlapping re-fetch policy; not a guarantee of permanent finality
const RATE_LIMIT_CODES = new Set([4, 17, 32, 613, 80000, 80001, 80002, 80003, 80004, 80005, 80006, 80008, 80009, 80014]);

// ---------- report definitions ----------
export type Level = "account" | "campaign" | "adset" | "ad";
export interface ReportDefinition {
  key: string; label: string; level: Level; breakdowns: string[]; windows: string[]; timeIncrement: "1" | "all_days"; fields: string[]; note: string;
}
const DELIVERY = ["spend", "impressions", "reach", "frequency", "clicks", "inline_link_clicks", "outbound_clicks", "cpc", "cpm", "ctr", "account_currency"];
const FUNNEL = ["actions", "action_values", "cost_per_action_type", "purchase_roas", "attribution_setting"];
const VIDEO = ["video_play_actions", "video_p25_watched_actions", "video_p50_watched_actions", "video_p75_watched_actions", "video_p100_watched_actions", "video_thruplay_watched_actions"];
const IDS: Record<Level, string[]> = { account: ["account_id"], campaign: ["account_id", "campaign_id", "campaign_name", "objective"], adset: ["account_id", "campaign_id", "adset_id", "adset_name"], ad: ["account_id", "campaign_id", "adset_id", "ad_id", "ad_name"] };
const DEFAULT_WINDOWS = ["7d_click", "1d_view"]; // Meta "default"
/** Breakdown combinations this adapter requests. Only Meta-documented permutations; see assertBreakdownCombination. */
export const SUPPORTED_BREAKDOWNS: string[][] = [
  [], ["age"], ["gender"], ["age", "gender"], ["country"], ["region"], ["publisher_platform"], ["publisher_platform", "platform_position"],
  ["publisher_platform", "platform_position", "impression_device"], ["device_platform"], ["hourly_stats_aggregated_by_advertiser_time_zone"], ["product_id"],
];
const HOURLY = "hourly_stats_aggregated_by_advertiser_time_zone";
/** Unique metrics Meta returns as 0 with hourly breakdowns (a placeholder, not a zero), so hourly reports never request them. */
const UNIQUE_METRICS = ["reach", "frequency"];
/** Metrics Meta labels as estimates (sampled/modelled de-duplication). */
const ESTIMATED_METRICS = ["reach", "frequency"];

const def = (key: string, label: string, level: Level, breakdowns: string[], extra: Partial<ReportDefinition> = {}): ReportDefinition => {
  const hourly = breakdowns.includes(HOURLY);
  const fields = [...IDS[level], ...DELIVERY.filter((f) => !(hourly && UNIQUE_METRICS.includes(f))), ...FUNNEL, ...(hourly || breakdowns.includes("region") ? [] : VIDEO)];
  return { key, label, level, breakdowns, windows: DEFAULT_WINDOWS, timeIncrement: "1", fields, note: "", ...extra };
};
export const META_REPORTS: ReportDefinition[] = [
  def("insights_account_daily", "Insights: account × day", "account", [], { note: "Daily spend evidence (account currency)." }),
  def("insights_campaign_daily", "Insights: campaign × day", "campaign", []),
  def("insights_adset_daily", "Insights: ad set × day", "adset", []),
  def("insights_ad_daily", "Insights: ad × day (7d click + 1d view columns)", "ad", []),
  def("insights_ad_daily_1d_click", "Insights: ad × day (1d click column)", "ad", [], { windows: ["1d_click"], note: "Same scope as insights_ad_daily with a different attribution configuration: a separate report identity." }),
  def("insights_ad_daily_by_window", "Insights: ad × day, per attribution window", "ad", [], { windows: ["1d_click", "7d_click", "28d_click", "1d_view"], note: "Per-window action values; windows overlap and must not be summed." }),
  def("insights_ad_age_gender", "Insights: ad × day × age × gender", "ad", ["age", "gender"], { note: "Aggregate only; Meta may omit small cells." }),
  def("insights_ad_country", "Insights: ad × day × country", "ad", ["country"]),
  def("insights_ad_region", "Insights: ad × day × region", "ad", ["region"], { note: "Region is a Type-1 breakdown: off-Meta (pixel) actions are not returned with it." }),
  def("insights_ad_placement", "Insights: ad × day × platform × position × device", "ad", ["publisher_platform", "platform_position", "impression_device"]),
  def("insights_ad_device_platform", "Insights: ad × day × device platform", "ad", ["device_platform"]),
  def("insights_ad_hourly", "Insights: ad × day × hour (advertiser time zone)", "ad", [HOURLY], { note: "No unique metrics (reach/frequency) or video fields with hourly breakdowns; 13-month limit." }),
  def("insights_ad_product", "Insights: ad × day × catalogue product", "ad", ["product_id"], { note: "Dynamic catalogue ads. Type-2 breakdown: off-Meta web actions come back without the product value." }),
];

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
export const definitionHash = (d: ReportDefinition) => sha(canonicalJson({ v: META_API_VERSION, level: d.level, breakdowns: d.breakdowns, windows: d.windows, ti: d.timeIncrement, fields: d.fields, actionReportTime: "provider_mixed", unifiedAttribution: "provider_ignored", semantics: 1 }));

export function assertBreakdownCombination(breakdowns: string[]) {
  const ok = SUPPORTED_BREAKDOWNS.some((c) => c.length === breakdowns.length && c.every((b, i) => b === breakdowns[i]));
  if (!ok) throw new ResearchError(`Breakdown combination [${breakdowns.join(", ")}] is not a supported Meta permutation`, "unsupported_breakdown", 422);
}

/** Stable identity of one Insights row. Every part is needed so that different scopes never collide (see 04-reporting-identity.md). */
export function insightsRowId(account: string, d: ReportDefinition, row: Record<string, JsonValue>, requestedWindow?: { since: string; until: string }, reportingContext?: { timezone: string; currency: string }) {
  const object = d.level === "account" ? `account:${account}` : `${d.level}:${text(row[`${d.level}_id`])}`;
  const scope = { account, level: d.level, object, interval: { since: text(row.date_start), until: text(row.date_stop) },
    requestedWindow: requestedWindow ?? null, breakdowns: d.breakdowns.map((b) => [b, row[b] ?? null]),
    attribution: d.windows, appliedAttribution: row.attribution_setting ?? null, currency: row.account_currency ?? reportingContext?.currency ?? null, timezone: reportingContext?.timezone ?? null, definition: definitionHash(d) };
  return `${account}|${object}|${text(row.date_start)}..${text(row.date_stop)}|scope=${sha(canonicalJson(scope))}`;
}

// ---------- HTTP ----------
const text = (v: JsonValue | undefined) => (v instanceof RawNumber ? v.source : v === null || v === undefined ? "" : String(v));
/** Only bounded decimal codes may enter diagnostics; provider text can contain credentials or PII. */
function diagnosticCode(value: JsonValue | undefined): number | null {
  const raw = value instanceof RawNumber ? value.source : typeof value === "number" || typeof value === "string" ? String(value) : "";
  return /^[0-9]{1,10}$/.test(raw) ? Number(raw) : null;
}
function regainMs(headers: Record<string, string>) {
  try {
    const buc = JSON.parse(headers["x-business-use-case-usage"] ?? "{}");
    const mins = Math.max(0, ...Object.values(buc).flat().map((u: any) => Number(u?.estimated_time_to_regain_access ?? 0)));
    if (Number.isFinite(mins) && mins > 0) return Math.min(mins * 60_000, DAY);
  } catch { /* header is advisory */ }
  const seconds = Number(headers["retry-after"]);
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1000, DAY) : 60_000;
}
function check(res: HttpResponse): Record<string, JsonValue> {
  let body: JsonValue;
  try { body = res.bytes.length ? parseLossless(res.text) : {}; }
  catch {
    if (res.status === 401 || res.status === 403) throw new AuthorizationRequired("Meta rejected authorization");
    if (res.status === 429) throw new RateLimited(regainMs(res.headers));
    if (res.status >= 500) throw new TransientProviderError(`Meta ${res.status}`);
    throw new InvalidProviderResponse("Meta returned malformed JSON");
  }
  if (res.status === 200 && isPlainObject(body) && !("error" in body)) return body as Record<string, JsonValue>;
  const err = (isPlainObject(body) && isPlainObject(body.error) ? body.error : {}) as Record<string, JsonValue>;
  const code = diagnosticCode(err.code), sub = diagnosticCode(err.error_subcode);
  const status = Number.isInteger(res.status) && res.status >= 100 && res.status <= 599 ? res.status : "unknown";
  const diagnostic = `Meta request failed (status ${status}, code ${code ?? "unknown"}, subcode ${sub ?? "unknown"})`;
  if (code === 190 || code === 102 || res.status === 401) throw new AuthorizationRequired(`Meta token rejected (code ${code ?? "unknown"}${sub === null ? "" : `/${sub}`}): expired, revoked or deauthorized`);
  if ((code !== null && RATE_LIMIT_CODES.has(code)) || res.status === 429) throw new RateLimited(regainMs(res.headers));
  if (code === 10 || code === 200 || (code !== null && code >= 200 && code < 300) || res.status === 403) throw new AuthorizationRequired(`Meta permission error (code ${code ?? "unknown"}): the token cannot read this object`);
  if (code === 1 || code === 2 || res.status >= 500) throw new TransientProviderError(diagnostic);
  if (code === 100 && sub === 1487534) throw new InvalidProviderResponse("Meta: too much data for one synchronous request; narrow the window or breakdowns");
  throw new InvalidProviderResponse(diagnostic);
}
const get = (ctx: AdapterContext, path: string, q: Record<string, string> = {}) =>
  ctx.http({ url: `${BASE}${path}${Object.keys(q).length ? `?${new URLSearchParams(q)}` : ""}`, headers: { authorization: `Bearer ${ctx.credentials.access_token}`, accept: "application/json" } }).then(check);

function account(ctx: AdapterContext) {
  const a = ctx.credentials.ad_account_id ?? "";
  if (!/^act_[0-9]{1,20}$/.test(a)) throw new AuthorizationRequired("ad_account_id must look like act_<digits>");
  const bound = ctx.connection.externalAccountId;
  if (bound.startsWith("act_") && bound !== a) throw new ResearchError("Credentials belong to a different connected ad account", "account_mismatch", 409);
  return a;
}

// ---------- configuration datasets ----------
interface EdgeSpec { key: string; label: string; objectType: string; edge: string; fields: string[]; idField?: string; statusFilter?: boolean; note: string; incrementalNote?: string; list?: Partial<DatasetDescriptor> }
const CAMPAIGN_STATUSES = ["ACTIVE", "PAUSED", "DELETED", "ARCHIVED", "IN_PROCESS", "WITH_ISSUES"];
const STATUSES: Record<string, string[]> = {
  campaigns: CAMPAIGN_STATUSES,
  adsets: [...CAMPAIGN_STATUSES, "CAMPAIGN_PAUSED"],
  ads: [...CAMPAIGN_STATUSES, "CAMPAIGN_PAUSED", "ADSET_PAUSED", "PENDING_REVIEW", "DISAPPROVED", "PREAPPROVED", "PENDING_BILLING_INFO"],
};
export const META_EDGES: EdgeSpec[] = [
  { key: "promote_pages", label: "Connected Facebook Pages", objectType: "page", edge: "promote_pages", fields: ["id", "name", "category", "link"], note: "Pages this ad account can promote." },
  { key: "pixels", label: "Pixels / datasets (configuration only)", objectType: "pixel", edge: "adspixels", fields: ["id", "name", "creation_time", "last_fired_time", "is_unavailable", "data_use_setting"], note: "Configuration only. No events, no stats, no customer data." },
  { key: "campaigns", label: "Campaigns", objectType: "campaign", edge: "campaigns", statusFilter: true, note: "Objective, status, budgets, bidding, schedule.",
    fields: ["id", "account_id", "name", "objective", "status", "configured_status", "effective_status", "buying_type", "bid_strategy", "daily_budget", "lifetime_budget", "budget_remaining", "spend_cap", "special_ad_categories", "start_time", "stop_time", "created_time", "updated_time", "smart_promotion_type"] },
  { key: "adsets", label: "Ad sets", objectType: "adset", edge: "adsets", statusFilter: true, note: "Targeting configuration (not membership), placements, optimisation, promoted object (catalogue / product set / pixel).",
    fields: ["id", "account_id", "campaign_id", "name", "status", "effective_status", "daily_budget", "lifetime_budget", "bid_strategy", "bid_amount", "billing_event", "optimization_goal", "destination_type", "promoted_object", "targeting", "attribution_spec", "start_time", "end_time", "created_time", "updated_time"] },
  { key: "ads", label: "Ads", objectType: "ad", edge: "ads", statusFilter: true, note: "Ad → creative link and tracking specs.",
    fields: ["id", "account_id", "campaign_id", "adset_id", "name", "status", "effective_status", "creative", "tracking_specs", "conversion_specs", "created_time", "updated_time"] },
  { key: "adcreatives", label: "Ad creatives (definitions)", objectType: "adcreative", edge: "adcreatives", note: "Creative definitions. Delivered combinations of dynamic creative appear only as Insights asset breakdowns.",
    fields: ["id", "account_id", "name", "status", "title", "body", "call_to_action_type", "image_hash", "image_url", "video_id", "thumbnail_url", "link_url", "url_tags", "object_story_spec", "asset_feed_spec", "product_set_id", "template_url_spec", "instagram_user_id", "effective_object_story_id"] },
  { key: "adimages", label: "Ad images", objectType: "adimage", edge: "adimages", idField: "hash", note: "Image library. Original bytes are fetched as documents.", fields: ["hash", "id", "name", "url", "width", "height", "created_time", "updated_time", "status"], list: { documents: true } },
  { key: "advideos", label: "Ad videos (metadata)", objectType: "advideo", edge: "advideos", note: "Metadata only; video bytes are not collected.", fields: ["id", "title", "length", "created_time", "updated_time", "picture"] },
];

const edgeDataset = (e: EdgeSpec): DatasetDescriptor => ({
  key: e.key, label: e.label, objectTypes: [e.objectType],
  identity: { field: e.idField ?? "id", semantics: e.idField === "hash" ? "image hash, unique within the ad account" : "Meta object id (numeric text, may exceed 2^53)", scope: "account" },
  pagination: { kind: "cursor", maxPageSize: 100, reportsTotal: false },
  history: { available: true, note: e.statusFilter ? "Current configuration only; the activities dataset may expose some prior changes, never a complete historical snapshot. DELETED objects may stop being listed after Meta's retention." : "Current state only." },
  incremental: { supported: false, note: "Not declared: updated_time filtering is not verified for every edge. Re-collect in full; unchanged objects add observations, not versions." },
  deletion: e.statusFilter ? { semantics: "status_field", note: "status/effective_status DELETED is recorded as state=deleted; ARCHIVED stays present." } : { semantics: "unknown", note: "Removal from the edge is not evidence of deletion." },
  listCompleteness: "summary", consistency: "none", ...e.list,
});

const reportDataset = (d: ReportDefinition): DatasetDescriptor => ({
  key: d.key, label: d.label, objectTypes: ["insights_row"],
  identity: { field: "account|level:object|date_start..date_stop|scope=sha256", semantics: "Canonical complete report scope (including requested window, timezone, currency, requested/applied attribution, breakdown values and API semantic definition). Repeat observations version the same row.", scope: "dataset" },
  pagination: { kind: "cursor", maxPageSize: 500, reportsTotal: false },
  history: { available: true, note: `≤${MAX_HISTORY_MONTHS} months of totals; breakdown reach/frequency ≤${BREAKDOWN_REACH_MONTHS} months; hourly ≤13 months. Re-fetch the last ${REVISION_WINDOW_DAYS} days by local policy; earlier observations are not assumed permanently final.${d.note ? ` ${d.note}` : ""}` },
  incremental: { supported: false, note: "Use range runs (since/until, ≤93 days). A full run collects the last 28 completed days (the revision window)." },
  deletion: { semantics: "invisible", note: "Rows for deleted ads remain reportable; an absent row means no delivery or a suppressed cell, never zero." },
  listCompleteness: "detail", consistency: "none",
});

export const META_DATASETS: DatasetDescriptor[] = [
  { key: "ad_account", label: "Ad account and business identity", objectTypes: ["ad_account"], identity: { field: "id", semantics: "act_<id>", scope: "account" }, pagination: { kind: "none", maxPageSize: 1, reportsTotal: false },
    history: { available: false, note: "Current state only." }, incremental: { supported: false, note: "Single object." }, deletion: { semantics: "status_field", note: "account_status 101 = closed." }, listCompleteness: "detail", consistency: "none" },
  ...META_EDGES.map(edgeDataset),
  { key: "activities", label: "Account change history (activities)", objectTypes: ["activity"], identity: { field: "event_time|event_type|object_id|sha256(actor,app,type,extra)", semantics: "Meta exposes no event id here; composite distinguishes available event fields. Indistinguishable duplicate native events cannot be separated.", scope: "dataset" },
    pagination: { kind: "cursor", maxPageSize: 100, reportsTotal: false }, history: { available: true, note: "Last 28 completed days by local full-run policy; bounded range runs pass since/until. Provider maximum depth not documented, local request cap is 37 months." },
    incremental: { supported: false, note: "Use range runs." }, deletion: { semantics: "invisible", note: "Append-only log." }, listCompleteness: "detail", consistency: "none" },
  ...META_REPORTS.map(reportDataset),
];

/** Fields Meta returns only to business_management tokens; never requested under the sandbox waiver. */
const BUSINESS_FIELDS = ["business", "owner"];
/** The owner-approved sandbox waiver for exactly this account (checked against the trial approval at connect). */
export const sandboxWaived = (ctx: AdapterContext, act: string) => ctx.credentials.business_check_exception === `meta-sandbox:${act}`;
const accountFields = (ctx: AdapterContext, act: string) => (sandboxWaived(ctx, act) ? ACCOUNT_FIELDS.filter((f) => !BUSINESS_FIELDS.includes(f)) : ACCOUNT_FIELDS).join(",");
const ACCOUNT_FIELDS = ["id", "account_id", "name", "account_status", "disable_reason", "currency", "timezone_name", "timezone_offset_hours_utc", "business", "owner", "amount_spent", "spend_cap", "balance", "is_prepay_account", "funding_source_details", "created_time", "attribution_spec"];

function dateOnly(value: string, label: string) {
  const date = value.slice(0, 10), millis = Date.parse(value);
  if (!/^\d{4}-\d{2}-\d{2}(?:$|T)/.test(value) || !Number.isFinite(millis)
      || new Date(Date.parse(`${date}T00:00:00Z`)).toISOString().slice(0, 10) !== date)
    throw new ResearchError(`${label} must be a valid ISO date`, "invalid_window", 422);
  return date;
}

function windowFor(req: { mode: string; since?: string; until?: string }, now = Date.now()) {
  const day = (t: number) => new Date(t).toISOString().slice(0, 10);
  if (req.mode === "incremental") throw new ResearchError("Meta datasets require full or bounded range runs", "invalid_window", 422);
  if (req.mode === "range" && (!req.since || !req.until)) throw new ResearchError("A range run requires both since and until", "invalid_window", 422);
  const since = req.mode === "full" ? day(now - REVISION_WINDOW_DAYS * DAY) : dateOnly(req.since!, "since");
  const until = req.mode === "full" ? day(now - DAY) : dateOnly(req.until!, "until");
  const s = Date.parse(`${since}T00:00:00Z`), u = Date.parse(`${until}T00:00:00Z`);
  if (!(s <= u)) throw new ResearchError("Insights window: since must be on or before until", "invalid_window", 422);
  if (until > day(now)) throw new ResearchError("Reporting windows cannot extend into future dates", "invalid_window", 422);
  if ((u - s) / DAY + 1 > MAX_WINDOW_DAYS) throw new ResearchError(`Insights window exceeds ${MAX_WINDOW_DAYS} days; split it into several range runs`, "invalid_window", 422);
  const earliest = new Date(now); earliest.setUTCMonth(earliest.getUTCMonth() - MAX_HISTORY_MONTHS);
  if (since < day(earliest.getTime())) throw new ResearchError(`Insights are retained for ${MAX_HISTORY_MONTHS} months; ${since} is older`, "invalid_window", 422);
  const reachCut = new Date(now); reachCut.setUTCMonth(reachCut.getUTCMonth() - BREAKDOWN_REACH_MONTHS);
  return { since, until, beyondBreakdownReach: since < day(reachCut.getTime()) };
}

type Cursor = { after: string; account: string; dataset: string; since?: string; until?: string; tz?: string; currency?: string; definition?: string } | null;
function cursorFor(value: JsonValue | null, act: string, dataset: string): Cursor {
  if (value === null) return null;
  if (!isPlainObject(value) || typeof value.after !== "string" || !value.after || value.after.length > 8192
      || value.account !== act || value.dataset !== dataset)
    throw new ResearchError("Cursor does not belong to this account and dataset", "invalid_cursor", 422);
  for (const key of ["since", "until", "tz", "currency", "definition"]) {
    if (value[key] !== undefined && typeof value[key] !== "string") throw new ResearchError("Malformed report cursor", "invalid_cursor", 422);
  }
  return value as Cursor;
}
const pageOf = (body: Record<string, JsonValue>) => {
  if (!Array.isArray(body.data) || body.data.some((r) => !isPlainObject(r))) throw new InvalidProviderResponse("data[] must contain objects");
  if (body.paging !== undefined && !isPlainObject(body.paging)) throw new InvalidProviderResponse("paging must be an object");
  const paging = isPlainObject(body.paging) ? body.paging : {};
  const after = isPlainObject(paging.cursors) && typeof paging.cursors.after === "string" ? paging.cursors.after : "";
  if (after.length > 8192) throw new InvalidProviderResponse("Provider cursor exceeds the local bound");
  if (paging.next !== undefined && (typeof paging.next !== "string" || !paging.next || !after)) throw new InvalidProviderResponse("Continuation has no resumable cursor");
  return { data: body.data as Record<string, JsonValue>[], after: typeof paging.next === "string" ? after : null };
};

async function fetchReport(ctx: AdapterContext, d: ReportDefinition, req: { mode: string; since?: string; until?: string; pageSize: number }, cursor: Cursor): Promise<PageResult> {
  assertBreakdownCombination(d.breakdowns);
  const act = account(ctx);
  // Account metadata is re-read for each page; untrusted cursor metadata cannot relabel evidence.
  const accountInfo = await get(ctx, `/${act}`, { fields: "id,account_id,timezone_name,currency" });
  if (text(accountInfo.id) !== act || text(accountInfo.account_id) !== act.slice(4)) throw new InvalidProviderResponse("Report metadata belongs to a different account");
  const tz = text(accountInfo.timezone_name), currency = text(accountInfo.currency);
  let calendarNow = Date.now();
  if (tz) {
    try {
      const parts = new Intl.DateTimeFormat("en", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
      const part = (type: string) => parts.find((p) => p.type === type)?.value;
      calendarNow = Date.parse(`${part("year")}-${part("month")}-${part("day")}T12:00:00Z`);
    } catch { throw new InvalidProviderResponse("Account timezone is invalid"); }
  }
  const w = cursor && req.mode === "full" ? windowFor({ mode: "range", since: cursor.since, until: cursor.until }, calendarNow) : windowFor(req, calendarNow);
  if (cursor && (cursor.since !== w.since || cursor.until !== w.until || cursor.definition !== definitionHash(d)))
    throw new ResearchError("Cursor does not belong to this report definition or date window", "invalid_cursor", 422);
  if (d.breakdowns.includes(HOURLY) && w.beyondBreakdownReach) throw new ResearchError("Hourly reports are limited to 13 months", "invalid_window", 422);
  const requestedFields = d.fields.filter((f) => !(d.breakdowns.length && w.beyondBreakdownReach && UNIQUE_METRICS.includes(f)));
  const q: Record<string, string> = {
    level: d.level, fields: requestedFields.join(","), time_range: JSON.stringify({ since: w.since, until: w.until }), time_increment: d.timeIncrement,
    action_attribution_windows: JSON.stringify(d.windows), limit: String(req.pageSize),
  };
  if (d.breakdowns.length) q.breakdowns = d.breakdowns.join(",");
  if (cursor?.after) q.after = cursor.after;
  const body = await get(ctx, `/${act}/insights`, q);
  const { data, after } = pageOf(body);
  if (after && after === cursor?.after) throw new InvalidProviderResponse("Meta repeated a continuation cursor");
  const retrievedAt = new Date().toISOString();
  const numericAccount = act.slice(4);
  const records: SourceRecordInput[] = data.map((row) => {
    if (text(row.account_id) !== numericAccount) throw new InvalidProviderResponse("Insights row belongs to a different ad account");
    let rowStart: string, rowStop: string;
    try { rowStart = dateOnly(text(row.date_start), "row date_start"); rowStop = dateOnly(text(row.date_stop), "row date_stop"); }
    catch { throw new InvalidProviderResponse("Insights row has an invalid date interval"); }
    if (rowStart < w.since || rowStop > w.until || rowStart > rowStop || (d.timeIncrement === "1" && rowStart !== rowStop))
      throw new InvalidProviderResponse("Insights row date interval is outside the requested report");
    if (d.level !== "account" && !/^[0-9]+$/.test(text(row[`${d.level}_id`]))) throw new InvalidProviderResponse("Insights row is missing its level object id");
    const unavailable = d.fields.filter((f) => row[f] === undefined);
    const stop = Date.parse(`${text(row.date_stop)}T00:00:00Z`);
    return {
      objectType: "insights_row", externalId: insightsRowId(act, d, row, { since: w.since, until: w.until }, { timezone: tz, currency }), payload: row, completeness: "detail",
      provenance: {
        report: d.key, definition_hash: definitionHash(d), api_version: META_API_VERSION, level: d.level, breakdowns: d.breakdowns, time_increment: d.timeIncrement,
        requested_window: { since: w.since, until: w.until }, row_interval: { start: text(row.date_start), stop: text(row.date_stop) },
        account_timezone: tz || null, default_calendar: tz ? "account_timezone" : "UTC (account timezone unavailable)", account_currency: text(row.account_currency) || currency || null,
        attribution_requested: d.windows, attribution_applied: row.attribution_setting === undefined ? null : text(row.attribution_setting),
        action_report_time: "mixed (Meta ignores action_report_time since 2025-06-10)",
        unavailable_metrics: unavailable, absent_action_types: "not reported (Meta omits zero-valued action types; absence is not a verified zero)",
        estimated_metrics: ESTIMATED_METRICS.filter((m) => row[m] !== undefined),
        estimated_breakdown_values: d.breakdowns,
        modelled_conversion_status: "Not exposed per row; Meta-attributed actions may include modeled conversions.",
        suppression: "No threshold or missing-cell reason is supplied; omitted rows remain unknown, never reconstructed.",
        breakdown_reach_beyond_limit: d.breakdowns.length > 0 && w.beyondBreakdownReach,
        revision_window_open: Date.now() - stop < REVISION_WINDOW_DAYS * DAY,
        revision_policy: "Local 28-day overlapping re-fetch window; later corrections are not ruled out.",
        non_additive: ["reach", "frequency", "cpc", "cpm", "ctr", "cost_per_action_type", "purchase_roas"],
        retrieved_at: retrievedAt,
      },
    };
  });
  return { records, nextCursor: after ? { after, account: act, dataset: d.key, since: w.since, until: w.until, definition: definitionHash(d), tz, currency } : null, apiVersion: META_API_VERSION };
}

const activityId = (r: Record<string, JsonValue>) => `${text(r.event_time)}|${text(r.event_type)}|${text(r.object_id)}|${sha(canonicalJson({ actor: r.actor_id ?? null, app: r.application_id ?? null, type: r.object_type ?? null, extra: r.extra_data ?? null }))}`;

export const metaAds: ResearchAdapter = {
  manifest: {
    id: "meta.ads", displayName: "Meta Ads (Marketing API, read only)", adapterVersion: "0.1.0", contractVersion: RESEARCH_CONTRACT_VERSION, synthetic: false, kind: "api",
    auth: {
      method: "token", requiredPermissions: ["ads_read"], forbiddenPermissions: META_FORBIDDEN_PERMISSIONS, readOnlyCredentials: "unknown",
      credentialFields: ["access_token", "ad_account_id", "business_id", "business_check_exception"],
      notes: "A business-integration system-user token issued through Facebook Login for Business with ads_read only, assigned the ad account's analyst (view performance) task. One connection per ad account; business_id is checked against the account's owning business. ads_read is not assumed intrinsically unable to write: endpoint allowlists are the enforcement boundary.",
    },
    endpoints: [
      { host: META_GRAPH_HOST, method: "GET", path: `/${META_API_VERSION}/me/permissions`, query: ["limit", "after"] },
      { host: META_GRAPH_HOST, method: "GET", path: `/${META_API_VERSION}/act_{account}`, query: ["fields"] },
      ...META_EDGES.map((e) => ({ host: META_GRAPH_HOST, method: "GET" as const, path: `/${META_API_VERSION}/act_{account}/${e.edge}`, query: ["fields", "limit", "after", ...(e.statusFilter ? ["effective_status"] : []), ...(e.key === "adimages" ? ["hashes"] : [])] })),
      { host: META_GRAPH_HOST, method: "GET", path: `/${META_API_VERSION}/act_{account}/activities`, query: ["fields", "limit", "after", "since", "until"] },
      { host: META_GRAPH_HOST, method: "GET", path: `/${META_API_VERSION}/act_{account}/insights`, query: ["level", "fields", "time_range", "time_increment", "breakdowns", "action_attribution_windows", "limit", "after"] },
      { host: META_CDN_HOST, method: "GET", path: "/v/{bucket}/{file}", purpose: "document", maxBytes: 25 * 1024 * 1024, query: ["stp", "_nc_cat", "_nc_sid", "_nc_ohc", "_nc_ht", "oh", "oe"] },
    ],
    rateLimit: { requestsPerSecond: 2, maxRetries: 4, baseBackoffMs: 2000 },
    capabilities: { oauth: false, fetchRecord: false, documents: true, health: true, revoke: false, discoverDatasets: false },
    datasets: META_DATASETS,
    // Exact numeric source paths approved by the provider owner; sensitive declarations still take precedence.
    identifierSemantics: ["id", "account_id", "campaign_id", "adset_id", "ad_id", "business.id", "creative.id", "video_id", "product_set_id", "promoted_object.product_catalog_id", "promoted_object.product_set_id", "promoted_object.pixel_id", "promoted_object.page_id", "object_story_spec.page_id", "tracking_specs[].fb_pixel[]"].map((path) => ({ path, kind: "provider_id" as const, pattern: "^[0-9]{1,32}$" })),
    sensitivePaths: ["actor_id", "actor_name", "owner", "funding_source_details", "targeting.custom_audiences", "targeting.excluded_custom_audiences", "data_use_setting"],
    limitations: [
      "Fixture-verified only; no live Meta account has been read. Do not supply live credentials before the shared worker-only credential gate and explicit authorization.",
      "The only accepted permissions are ads_read and incidental public_profile. ads_read may permit other Meta capabilities, so only the declared GET endpoint/query allowlists enforce this adapter's read boundary.",
      "Breakdown responses are estimates; omission is not zero. Since August 2026 some accounts require Ads Manager opt-in for impression_device and other affected breakdowns; an empty response is not proof of zero delivery.",
      "Asynchronous Insights report runs need POST /act_<id>/insights, which is outside this adapter's reviewed endpoint allowlist and not declared; large reports must be split into smaller synchronous windows.",
      "Full catalogue/product-set membership is unimplemented; investigated Catalog/Business routes need broader authority; only ad-side product references are collected.",
      "Business invoices need business_management (write-capable) and a monthly-invoicing billing arrangement; not collected. Use the file-upload adapter for invoice exports.",
      "Attribution: 7d_view and 28d_view windows were removed on 2026-01-12 and return empty data; use_unified_attribution_setting and action_report_time are ignored by Meta since 2025-06-10.",
      "Requested attribution windows select per-window action columns; the generic value follows the ad-set attribution setting and is not a total of requested windows.",
      "Reach, frequency and ratios are not additive across days, breakdowns or attribution windows.",
      "Image CDN URLs vary by host and path; only one CDN host shape is declared.",
      "Meta OAuth and account selection are not implemented by this adapter; live onboarding requires its own reviewed worker-only app/token lifecycle.",
    ],
  },

  async validate(ctx) {
    const act = account(ctx);
    const granted: string[] = [];
    let after: string | null = null;
    const seen = new Set<string>();
    for (let page = 0; page < 10; page++) {
      const perms = pageOf(await get(ctx, "/me/permissions", { limit: "100", ...(after ? { after } : {}) }));
      granted.push(...perms.data.filter((p) => text(p.status) === "granted").map((p) => text(p.permission)));
      after = perms.after;
      if (!after) break;
      if (seen.has(after)) throw new InvalidProviderResponse("Permissions cursor repeated");
      seen.add(after);
      if (page === 9) throw new InvalidProviderResponse("Permission enumeration exceeded its local bound; complete permissions could not be verified");
    }
    const unexpected = granted.filter((p) => !META_ALLOWED_PERMISSIONS.includes(p) && !META_FORBIDDEN_PERMISSIONS.includes(p));
    if (granted.some((p) => META_FORBIDDEN_PERMISSIONS.includes(p))) throw new ResearchError("Token grants write-capable or private-data permissions", "write_permission_refused", 403);
    if (unexpected.length) throw new ResearchError("Token carries permissions outside the research allowlist", "write_permission_refused", 403);
    if (!granted.includes("ads_read")) throw new AuthorizationRequired("Token lacks ads_read");
    const waived = sandboxWaived(ctx, act);
    const a = await get(ctx, `/${act}`, { fields: accountFields(ctx, act) });
    if (text(a.id) !== act || text(a.account_id) !== act.slice(4)) throw new InvalidProviderResponse("Meta returned a different ad account");
    const business = isPlainObject(a.business) ? text(a.business.id) : "";
    if (waived) {
      // A sandbox never delivers; any recorded spend means this is not the approved sandbox account.
      if (text(a.amount_spent) !== "0") throw new ResearchError("The sandbox business waiver applies only to an ad account with no spend", "business_mismatch", 409);
    } else if (!ctx.credentials.business_id || business !== ctx.credentials.business_id) throw new ResearchError("The ad account does not belong to the declared business portfolio", "business_mismatch", 409);
    return {
      externalAccountId: act, displayName: `${text(a.name)} (${act})`, grantedPermissions: granted,
      metadata: { business_id: business, business_name: isPlainObject(a.business) ? text(a.business.name) : "", ...(waived ? { business_check: `waived:${ctx.credentials.business_check_exception}` } : {}), currency: text(a.currency), timezone_name: text(a.timezone_name), account_status: text(a.account_status), api_version: META_API_VERSION },
    };
  },

  async health(ctx) {
    const id = await metaAds.validate(ctx);
    const status = diagnosticCode(id.metadata?.account_status);
    return { ok: status === 1, detail: `account_status ${status ?? "unknown"}` };
  },

  async fetchPage(ctx, req): Promise<PageResult> {
    const act = account(ctx);
    const cursor = cursorFor(req.cursor, act, req.dataset);
    const descriptor = META_DATASETS.find((d) => d.key === req.dataset);
    if (!descriptor) throw new ResearchError(`unknown dataset ${req.dataset}`, "invalid", 422);
    if (!Number.isInteger(req.pageSize) || req.pageSize < 1 || req.pageSize > descriptor.pagination.maxPageSize)
      throw new ResearchError("Page size exceeds the declared dataset bound", "invalid_page_size", 422);
    if (req.mode === "incremental") throw new ResearchError("Incremental collection is not supported", "invalid", 422);
    const report = META_REPORTS.find((r) => r.key === req.dataset);
    if (report) return fetchReport(ctx, report, req, cursor);
    if (req.dataset === "ad_account") {
      const a = await get(ctx, `/${act}`, { fields: accountFields(ctx, act) });
      if (text(a.id) !== act || text(a.account_id) !== act.slice(4)) throw new InvalidProviderResponse("Account response is outside the connected account");
      return { records: [{ objectType: "ad_account", externalId: act, payload: a, completeness: "detail", sourceCreatedAt: typeof a.created_time === "string" ? a.created_time : undefined, state: text(a.account_status) === "101" ? "cancelled" : "present" }], nextCursor: null, apiVersion: META_API_VERSION };
    }
    if (req.dataset === "activities") {
      const w = cursor && req.mode === "full" ? windowFor({ mode: "range", since: cursor.since, until: cursor.until }) : windowFor(req);
      if (cursor && (cursor.since !== w.since || cursor.until !== w.until)) throw new ResearchError("Activity cursor date window changed", "invalid_cursor", 422);
      const q: Record<string, string> = { fields: "event_time,event_type,translated_event_type,object_id,object_name,object_type,extra_data,actor_id,actor_name,application_id,application_name,date_time_in_timezone", limit: String(req.pageSize), since: w.since, until: w.until };
      if (cursor?.after) q.after = cursor.after;
      const { data, after } = pageOf(await get(ctx, `/${act}/activities`, q));
      if (after && after === cursor?.after) throw new InvalidProviderResponse("Meta repeated a continuation cursor");
      return { records: data.map((r) => ({ objectType: "activity", externalId: activityId(r), payload: r, completeness: "detail" as const, sourceCreatedAt: typeof r.event_time === "string" ? r.event_time : undefined })), nextCursor: after ? { after, account: act, dataset: req.dataset, since: w.since, until: w.until } : null, apiVersion: META_API_VERSION };
    }
    const e = META_EDGES.find((x) => x.key === req.dataset);
    if (!e) throw new ResearchError(`unknown dataset ${req.dataset}`, "invalid", 422);
    const q: Record<string, string> = { fields: e.fields.join(","), limit: String(req.pageSize) };
    if (e.statusFilter) q.effective_status = JSON.stringify(STATUSES[e.key]);
    if (cursor?.after) q.after = cursor.after;
    const { data, after } = pageOf(await get(ctx, `/${act}/${e.edge}`, q));
    if (after && after === cursor?.after) throw new InvalidProviderResponse("Meta repeated a continuation cursor");
    return {
      records: data.map((r) => {
        if (r.account_id !== undefined && text(r.account_id) !== act.slice(4)) throw new InvalidProviderResponse(`${e.key} object belongs to a different ad account`);
        const nativeId = text(r[e.idField ?? "id"]);
        if (!(e.idField === "hash" ? /^[a-f0-9]{32}$/i : /^[0-9]+$/).test(nativeId)) throw new InvalidProviderResponse(`${e.key} object is missing a valid native identity`);
        return {
          objectType: e.objectType, externalId: text(r[e.idField ?? "id"]), payload: r, completeness: "summary" as const,
          state: text(r.status) === "DELETED" || text(r.effective_status) === "DELETED" ? ("deleted" as const) : ("present" as const),
          sourceCreatedAt: typeof r.created_time === "string" ? r.created_time : undefined, sourceUpdatedAt: typeof r.updated_time === "string" ? r.updated_time : undefined,
        };
      }),
      nextCursor: after ? { after, account: act, dataset: req.dataset } : null, apiVersion: META_API_VERSION,
    };
  },

  async fetchDocument(ctx, rec) {
    if (rec.dataset !== "adimages") return null;
    if (!/^[a-f0-9]{32}$/i.test(rec.externalId)) throw new ResearchError("Invalid ad image hash", "invalid", 422);
    const body = await get(ctx, `/${account(ctx)}/adimages`, { hashes: JSON.stringify([rec.externalId]), fields: "hash,name,url" });
    const img = pageOf(body).data.find((i) => text(i.hash) === rec.externalId);
    if (!img || typeof img.url !== "string") return null;
    let res: HttpResponse;
    try {
      res = await ctx.http({ url: img.url, headers: {} }); // guard: exact CDN host and path shape, no token sent
    } catch (error) {
      // Guard errors can echo the provider-controlled URL, host or query name. Keep diagnostics source-free.
      if (typeof error === "object" && error !== null && "code" in error && error.code === "mutation_blocked")
        throw new MutationBlocked("Meta creative document URL is outside the approved read policy");
      throw new TransientProviderError("Meta creative document request failed");
    }
    if (res.status !== 200) throw new TransientProviderError(`image CDN returned ${res.status}`);
    const mediaType = (res.headers["content-type"] ?? "application/octet-stream").split(";")[0];
    return { filename: `${text(img.name) || rec.externalId}`, mediaType, bytes: res.bytes };
  },
};

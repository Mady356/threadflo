import { AREAS, runPilotPulse, type AreaId } from "@/lib/intelligence/pilot-pulse/pulse";
import { cleanLabel, fallbackLabel, MAX_LABEL, UUID_RE, validateSnapshot } from "@/lib/intelligence/pilot-pulse/snapshot";
import { SIGNAL_NAMES, type Finding, type OrganisationPulse, type PulseReport, type PulseRow, type PulseSignal, type PulseSnapshot, type SignalName } from "@/lib/intelligence/pilot-pulse/types";
import { MAX_BUSINESSES, NOT_READ } from "@/lib/pilot-health/signals";
import { daysBetween, dayWords, improveTopic, indiaDay, linkProblem, PilotsError, plural, shopKinds, shortDay,
  type Improvement, type Line, type Link, type LinkState, type NotRecorded, type PilotsView, type Problem, type Shop, type ShopFields, type ShopKind, type Tile, type WorkingItem } from "./view";

/**
 * HQ Pilots: the rules (docs/architecture/hq-pilots.md). Pure: it is given the shops a founder listed and the counts
 * the app sent, and returns what the page shows. It reads no database and no clock.
 *
 * The counting itself is Pilot Pulse (lib/intelligence/pilot-pulse). This file only decides where each of its findings
 * goes on a shop's tile (working, not working, people find hard) and says it in a few plain words.
 */

/** A shop with nothing recorded for this many days is "Gone quiet". This page's own choice, not calibrated. */
export const QUIET_DAYS = 3;
/** Counts older than this are shown as late: the app sends every hour. */
export const LATE_HOURS = 3;
export const MAX_SHOPS = MAX_BUSINESSES;
/** A problem that was gone for longer than this and comes back counts as new. */
export const GONE_DAYS = 2;

// ------------------------------------------------------------------ The shop form

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const realDay = (value: unknown): value is string => typeof value === "string" && DAY.test(value) && !Number.isNaN(Date.parse(value + "T00:00:00Z"))
  && new Date(value + "T00:00:00Z").toISOString().slice(0, 10) === value;

/** What a founder typed for a shop, checked. `today` is the India day. */
export function readShop(input: Record<string, unknown>, today: string): ShopFields {
  const name = typeof input.name === "string" ? input.name.replace(/\s+/g, " ").trim() : "";
  // The name is the one piece of free text that reaches a tile. Pilot Pulse's own rule for a label keeps it to one short line.
  if (!name || name.length > MAX_LABEL || cleanLabel(name, "") !== name) throw new PilotsError("invalid_name");
  const business = typeof input.business === "string" ? input.business.trim().toLowerCase() : "";
  if (!UUID_RE.test(business)) throw new PilotsError("invalid_business");
  const kind = shopKinds.find(item => item === input.kind);
  if (!kind) throw new PilotsError("invalid_command");
  if (!realDay(input.startedOn) || input.startedOn < "2026-01-01" || daysBetween(today, input.startedOn) > 92) throw new PilotsError("invalid_started");
  const agreed = input.agreedOn === "" || input.agreedOn === undefined ? null : input.agreedOn;
  if (kind === "test") return { name, business, kind, startedOn: input.startedOn, agreedOn: null };
  if (agreed === null) throw new PilotsError("agreement_needed");
  if (!realDay(agreed) || agreed < "2026-01-01" || agreed > today) throw new PilotsError("invalid_agreed");
  return { name, business, kind, startedOn: input.startedOn, agreedOn: agreed };
}

// ------------------------------------------------------------------ What the app sends

const CODE = /^[a-z0-9][a-z0-9_.:-]{0,47}$/;
/** Kinds of record the app does not read for the pilot. HQ drops them even if they are sent. */
export const NOT_SENT = NOT_READ;
export type Counts = { snapshot: PulseSnapshot; unread: Record<string, string> };

/**
 * Checks what the app sent and keeps only what is about a listed shop. Pilot Pulse's own check refuses anything that is
 * not an organisation id, a day, a short code or a number. On top of it: no business that is not listed, no row that
 * belongs to none, no label and no note from the app, and a window that is recent and short.
 */
export function receive(value: unknown, unread: unknown, allowed: string[], now: string): Counts {
  const checked = validateSnapshot(value);
  if (!checked.ok) throw new PilotsError("snapshot_refused");
  const given = checked.snapshot, at = Date.parse(now), ids = new Set(allowed);
  const from = Date.parse(given.window.from), to = Date.parse(given.window.to), made = Date.parse(given.generatedAt);
  if (given.synthetic || to > at + 600_000 || to < at - 86_400_000 || to - from > 35 * 86_400_000 || Math.abs(made - at) > 86_400_000) throw new PilotsError("snapshot_refused");
  const signals: Partial<Record<SignalName, PulseSignal>> = {};
  for (const name of SIGNAL_NAMES) {
    const signal = given.signals[name];
    signals[name] = !signal || NOT_SENT.includes(name) ? { status: "missing", rows: [] }
      : { status: signal.status, rows: signal.rows.filter(row => row.org !== null && ids.has(row.org)) };
  }
  const problems: Record<string, string> = {};
  if (unread !== undefined && unread !== null) {
    if (typeof unread !== "object" || Array.isArray(unread)) throw new PilotsError("snapshot_refused");
    for (const [name, code] of Object.entries(unread as Record<string, unknown>)) {
      if (!(SIGNAL_NAMES as readonly string[]).includes(name) || typeof code !== "string" || !CODE.test(code)) throw new PilotsError("snapshot_refused");
      problems[name] = code;
    }
  }
  return { unread: problems, snapshot: { schemaVersion: given.schemaVersion, synthetic: false, generatedAt: given.generatedAt, window: given.window,
    organisations: given.organisations.filter(org => ids.has(org.id)).map(org => ({ id: org.id, label: fallbackLabel(org.id), kind: "unknown" as const })), signals } };
}

/** The stored counts, for the listed shops only and under the names the founders gave them. */
export function scoped(snapshot: PulseSnapshot, shops: Shop[]): PulseSnapshot {
  const covered = new Set(snapshot.organisations.map(org => org.id));
  const listed = shops.filter(shop => covered.has(shop.business)), ids = new Set(listed.map(shop => shop.business));
  const signals: Partial<Record<SignalName, PulseSignal>> = {};
  for (const name of SIGNAL_NAMES) {
    const signal = snapshot.signals[name];
    signals[name] = signal ? { status: signal.status, rows: signal.rows.filter(row => row.org !== null && ids.has(row.org)) } : { status: "missing", rows: [] };
  }
  // Every listed shop is read as a real one. Pilot Pulse lowers what it finds in a test business, and this page shows our
  // own test business the way it will show a shop. "Worth improving" leaves the test business out by the shop's own kind.
  return { ...snapshot, organisations: listed.map(shop => ({ id: shop.business, label: shop.name, kind: "real" as const })), signals };
}

/** The counts without one business, for when a founder takes a shop off the page. */
export function without(snapshot: PulseSnapshot, business: string): PulseSnapshot {
  const signals: Partial<Record<SignalName, PulseSignal>> = {};
  for (const [name, signal] of Object.entries(snapshot.signals) as [SignalName, PulseSignal][]) signals[name] = { status: signal.status, rows: signal.rows.filter(row => row.org !== business) };
  return { ...snapshot, organisations: snapshot.organisations.filter(org => org.id !== business), signals };
}

export const pulseOf = (snapshot: PulseSnapshot, shops: Shop[], seen: Record<string, string> = {}) => runPilotPulse(scoped(snapshot, shops), { firstSeen: seen });

/** Each problem Pilot Pulse found in a listed shop, by its fingerprint, and the last day each shop recorded anything. */
export function noted(snapshot: PulseSnapshot, shops: Shop[]) {
  const report = pulseOf(snapshot, shops);
  return {
    problems: report.findings.filter(finding => finding.org !== null && finding.group !== "adoption").map(finding => ({ fingerprint: finding.fingerprint, business: finding.org! })),
    active: report.organisations.filter(org => org.lastActiveDay).map(org => ({ business: org.org, day: org.lastActiveDay! })),
  };
}

// ------------------------------------------------------------------ Words

const sentence = (code: string) => { const text = code.replace(/[_.:-]+/g, " ").trim(); return text ? text[0].toUpperCase() + text.slice(1) : "Other"; };
const PROVIDERS: Record<string, string> = { tally: "Tally", tally_prime: "Tally", zoho_books: "Zoho Books", shopify: "Shopify", razorpay: "Razorpay", delhivery: "Delhivery", shiprocket: "Shiprocket",
  meta_ads: "Meta Ads", whatsapp_cloud: "WhatsApp" };
const provider = (code: string) => PROVIDERS[code] ?? sentence(code);
const REASONS: Record<string, string> = {
  none: "No reason recorded", other: "Another reason", printer_offline: "The printer was off or not connected", interrupted: "Printing stopped part way",
  not_supported: "The printer cannot print this label", offline: "The shop computer was offline", tally_unexpected: "Tally gave an answer the app did not expect",
  tally_company_mismatch: "A different company was open in Tally", unauthorized: "The connection was no longer allowed", device_revoked: "The shop computer was unlinked",
  bridge_backend_unavailable: "The app could not be reached from the shop computer", timeout: "It took too long",
};
const reason = (code: string) => REASONS[code] ?? sentence(code);
const FORMS: Record<string, { title: string; tag: string }> = {
  pe: { title: "Finishing a purchase", tag: "Purchase" }, pr: { title: "Finishing a purchase return", tag: "Purchase" }, si: { title: "Finishing a sale", tag: "Sales" },
  sr: { title: "Finishing a sales return", tag: "Sales" }, ji: { title: "Finishing a job issue", tag: "Production" }, jr: { title: "Finishing a job receive", tag: "Production" },
  gt: { title: "Finishing a stock transfer", tag: "Stock" },
};
const STEPS: Record<string, { title: string; tag: string }> = {
  "purchase.failed": { title: "Saving a purchase", tag: "Purchase" }, "sale.failed": { title: "Saving a sale", tag: "Sales" },
  "production.job_failed": { title: "Issuing a job", tag: "Production" }, "production.receipt_failed": { title: "Receiving a job", tag: "Production" },
  "inventory.operation_failed": { title: "Moving stock", tag: "Stock" }, "system.integration_failed": { title: "Sending a saved record to the books", tag: "Books" },
  "invoice.upload_failed": { title: "Uploading a bill", tag: "Purchase" },
};
const SIGNALS: Partial<Record<SignalName, string>> = {
  organisations: "the list of businesses", sign_ins: "sign-ins", people_active: "who was active", ops_events: "failed saves", search_results: "product searches", ops_errors: "app errors",
  support_reports: "Need help? reports", saved_drafts: "saved drafts", open_drafts: "unfinished drafts", invoice_review_drafts: "bill review drafts", purchase_discards: "discarded purchases",
  purchase_receipts: "purchases", invoice_uploads: "bill uploads", invoice_extractions: "bill reading", capture_runs: "photo capture", sales_visits: "sales", sales_receipts: "payments",
  sales_orders: "orders", sales_returns: "sales returns", job_work: "job work", stock_movements: "stock movements", sync_jobs: "entries to the books", sync_outboxes: "entries waiting for the books",
  accounting_events: "online accounting", print_jobs: "print jobs", connections: "connections", master_imports: "file imports", master_import_rows: "imported rows",
  staff_invitations: "staff invitations", milestones: "first times", health_purchase_stock: "purchases against stock", health_sales_money: "sales against money",
  health_negative_stock: "stock below zero", health_duplicate_purchases: "bills entered twice", stuck_work: "work that never finished",
};
const WHAT = {
  printing: "Prints item labels at the shop, through the shop computer.",
  books: "Sends saved purchases and sales to the shop’s accounting.",
  reading: "Reads a supplier’s bill from a photo, so staff do not type it.",
  upload: "Takes the photo or file of a supplier’s bill into the app.",
  capture: "Reads a bill or a product from a photo taken in the app.",
  step: "A step staff take in the app. The app answered that it could not be done.",
  errors: "Errors the app logged while this shop was using it.",
  connection: "A link between the app and another service the shop uses.",
  records: "A check that the shop’s records still add up.",
  drafts: "A form that was saved part way and never finished.",
  discards: "Purchase drafts that staff threw away instead of saving.",
  search: "Looking up a product by its name or code.",
  help: "The Need help? button in the app. What the person wrote is not sent to HQ.",
  staff: "Inviting the shop’s staff and their first sign-in.",
  imports: "Bringing items, suppliers or customers in from the shop’s own file.",
  first: "How far the shop has got since it started.",
  cleanup: "Removing the photos of a draft that was discarded.",
};

// ------------------------------------------------------------------ One shop

type Where = (row: PulseRow) => boolean;
type Ctx = {
  org: OrganisationPulse; today: string;
  all: (kind: string, reasonOf?: (value: string | null) => boolean) => Finding[];
  rows: (name: SignalName, where?: Where) => PulseRow[];
  read: (name: SignalName) => boolean;
};
type Seed = Pick<Problem, "topic" | "column" | "title" | "text" | "tag" | "what"> & {
  from: Finding[]; area?: AreaId | null; improve?: string; amount: number; unit?: [string, string];
  lastFailed?: string | null; lastWorked?: string | null; breakdownTitle?: string; breakdown?: Line[]; rank?: number;
};
type Ranked = Problem & { rank: number };

const number = (finding: Finding | undefined, key: string) => finding?.numbers[key] ?? 0;
const total = (rows: PulseRow[], measure: string) => rows.reduce((sum, row) => sum + (row.n[measure] ?? 0), 0);
const latest = (rows: PulseRow[], measure: string) => rows.filter(row => row.day && (row.n[measure] ?? 0) > 0).map(row => row.day!).sort().pop() ?? null;
const times = (count: number) => count === 1 ? "once" : count === 2 ? "twice" : count + " times";
const joined = (parts: (string | false | 0 | null | undefined)[]) => parts.filter((part): part is string => Boolean(part)).join(", ");
const SEVERITY = ["urgent", "watch", "info", "expected"];

/** Rows grouped by one code: how many, and the last day. Most first. */
function grouped(ctx: Ctx, rows: PulseRow[], dim: string, measure: string, label: (code: string) => string): Line[] {
  const groups = new Map<string, PulseRow[]>();
  for (const row of rows) if ((row.n[measure] ?? 0) > 0) groups.set(row.dims[dim] ?? "none", [...(groups.get(row.dims[dim] ?? "none") ?? []), row]);
  return [...groups].map(([code, list]) => ({ code, count: total(list, measure), last: latest(list, measure) }))
    .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code)).slice(0, 6)
    .map(group => ({ label: label(group.code), value: times(group.count) + (group.last ? " · last " + dayWords(group.last, ctx.today) : "") }));
}

function problem(ctx: Ctx, seed: Seed): Ranked {
  const area = seed.area === undefined ? (seed.from[0]?.area as AreaId | undefined) ?? null : seed.area;
  const first = seed.from.map(finding => finding.firstSeen).sort()[0];
  const rows: Line[] = [{ label: "This week", value: seed.text }];
  if (first) rows.push({ label: "First seen", value: dayWords(indiaDay(first), ctx.today) });
  if (seed.lastFailed) rows.push({ label: "Last failed", value: dayWords(seed.lastFailed, ctx.today) });
  if (seed.lastWorked !== undefined) rows.push({ label: "Last worked", value: seed.lastWorked ? dayWords(seed.lastWorked, ctx.today) : "Not in the last 7 days" });
  const worst = Math.min(...seed.from.map(finding => SEVERITY.indexOf(finding.severity)).filter(index => index >= 0), 2);
  return { topic: seed.topic, column: seed.column, title: seed.title, text: seed.text, improve: seed.improve ?? null, area, areaName: area ? AREAS[area] : null, tag: seed.tag, what: seed.what,
    rows, breakdownTitle: seed.breakdown?.length ? seed.breakdownTitle ?? "What failed" : null, breakdown: seed.breakdown ?? [], amount: seed.amount, unit: seed.unit ?? null, rank: seed.rank ?? worst };
}

const stuck = (ctx: Ctx, work: string) => ctx.all("started_not_finished", value => value === work).filter(finding => finding.severity !== "expected");
const stuckCount = (findings: Finding[]) => findings.reduce((sum, finding) => sum + number(finding, "waiting") - number(finding, "waiting_for_tally"), 0);

function failing(ctx: Ctx): Ranked[] {
  const out: Ranked[] = [];

  // Label printing.
  {
    const failed = ctx.all("print_failures"), missing = ctx.all("print_did_not_come_out"), held = stuck(ctx, "print_job");
    if (failed.length || missing.length || held.length) {
      const rows = ctx.rows("print_jobs"), bad = rows.filter(row => row.dims.status === "failed"), good = rows.filter(row => row.dims.status === "completed");
      const f = number(failed[0], "failed"), printed = total(good, "jobs"), m = number(missing[0], "missing"), s = stuckCount(held);
      out.push(problem(ctx, { topic: "printing", column: "failing", title: "Label printing", tag: "Printing", what: WHAT.printing, from: [...failed, ...missing, ...held], area: "workflow:bridge.printing",
        text: joined([f && `${f} of ${f + printed} print jobs failed`, m && `${m} did not come out of the printer`, s && `${s} stuck for over a day`]),
        amount: f + m + s, unit: ["print job failed", "print jobs failed"], lastFailed: latest(bad, "jobs"), lastWorked: latest(good, "jobs"), breakdown: grouped(ctx, bad, "reason", "jobs", reason) }));
    }
  }

  // Entries to the books, one line per accounting program. A try that found Tally closed is expected and is not here.
  {
    const byProgram = new Map<string, Finding[]>();
    for (const finding of ctx.all("sync_failures")) {
      if (finding.severity === "expected") continue;
      const code = (finding.reason ?? "none|none").split("|")[0], program = code.startsWith("tally") ? "tally" : code;
      byProgram.set(program, [...(byProgram.get(program) ?? []), finding]);
    }
    for (const [program, from] of [...byProgram].sort()) {
      const mine = (row: PulseRow) => { const code = row.dims.provider ?? "none"; return (code.startsWith("tally") ? "tally" : code) === program; };
      const rows = ctx.rows("sync_jobs", mine), reasons = new Set(from.map(finding => (finding.reason ?? "|none").split("|")[1]));
      const bad = rows.filter(row => row.dims.status === "failed" && reasons.has(row.dims.reason ?? "none")), good = rows.filter(row => row.dims.status === "completed");
      const failed = from.reduce((sum, finding) => sum + number(finding, "failed"), 0);
      out.push(problem(ctx, { topic: "books:" + program, column: "failing", title: program === "none" ? "Entries to the books" : "Entries to " + provider(program), tag: "Books", what: WHAT.books, from,
        text: `${failed} of ${total(rows, "jobs")} failed`, amount: failed, unit: ["entry failed", "entries failed"], lastFailed: latest(bad, "jobs"), lastWorked: latest(good, "jobs"),
        breakdown: grouped(ctx, bad, "reason", "jobs", reason) }));
    }
  }
  {
    const blocked = ctx.all("queue_blocked"), held = stuck(ctx, "sync_job"), b = number(blocked[0], "blocked"), s = stuckCount(held);
    if (b + s > 0) out.push(problem(ctx, { topic: "books-queue", column: "failing", title: "Entries waiting for the books", tag: "Books", what: WHAT.books, from: [...blocked, ...held], area: "workflow:bridge.erp-sync",
      text: joined([b && `${b} blocked until a person looks`, s && `${s} stuck for over a day`]), amount: b + s, unit: ["entry held up", "entries held up"] }));
  }
  {
    const cloud = ctx.all("cloud_sync_failures"), f = number(cloud[0], "failed"), r = number(cloud[0], "requires_review");
    if (cloud.length) out.push(problem(ctx, { topic: "books:online", column: "failing", title: "Entries to online accounting", tag: "Books", what: WHAT.books, from: cloud,
      text: joined([f && `${f} failed`, r && `${plural(r, "needs", "need")} a person to review`]), amount: f + r, unit: ["entry held up", "entries held up"],
      lastWorked: latest(ctx.rows("accounting_events", row => row.dims.status === "synced" || row.dims.status === "completed" || row.dims.status === "success"), "events") }));
  }

  // Bill reading, uploads and photos.
  {
    const failed = ctx.all("extraction_failures"), slow = ctx.all("slow_extraction").filter(finding => finding.severity !== "info"), held = stuck(ctx, "invoice_reading");
    // Counted from the readings themselves when they are there. The app's own "reading failed" event says the same thing again.
    const again = failed.length ? [] : ctx.all("repeated_failure", value => value === "invoice.processing_failed");
    if (failed.length || slow.length || held.length || again.length) {
      const rows = ctx.rows("invoice_extractions"), f = number(failed[0], "failed"), s = stuckCount(held), a = number(again[0], "failures");
      out.push(problem(ctx, { topic: "bill-reading", column: "failing", title: "Bill reading", tag: "Purchase", what: WHAT.reading, from: [...failed, ...again, ...slow, ...held], area: "step:invoice.processing",
        text: joined([f && `${f} of ${number(failed[0], "finished")} readings failed`, a && `Failed ${times(a)}`, slow.length && `about ${number(slow[0], "seconds_avg")} seconds a bill`, s && `${s} never finished`]),
        amount: f + a + s || 1, unit: f + a + s ? ["reading failed", "readings failed"] : undefined, lastFailed: latest(rows.filter(row => row.dims.status === "failed"), "extractions"),
        lastWorked: latest(rows.filter(row => row.dims.status === "ready" || row.dims.status === "needs_review"), "extractions") }));
    }
  }
  {
    const failed = ctx.all("repeated_failure", value => value === "invoice.upload_failed"), held = stuck(ctx, "invoice_upload"), f = number(failed[0], "failures"), s = stuckCount(held);
    if (f + s > 0) out.push(problem(ctx, { topic: "bill-upload", column: "failing", title: "Uploading a bill", tag: "Purchase", what: WHAT.upload, from: [...failed, ...held], area: "step:invoice.upload",
      text: joined([f && `Failed ${times(f)}`, s && `${plural(s, "upload")} never finished`]), amount: f + s, unit: ["upload failed", "uploads failed"] }));
  }
  {
    const failed = ctx.all("repeated_capture_failure"), held = stuck(ctx, "capture_run"), f = failed.reduce((sum, finding) => sum + number(finding, "failures"), 0), s = stuckCount(held);
    const bad = ctx.rows("capture_runs", row => row.dims.status === "failed" && row.dims.reason !== "cancelled_by_user");
    if (f + s > 0) out.push(problem(ctx, { topic: "photo-capture", column: "failing", title: "Photo capture", tag: "Purchase", what: WHAT.capture, from: [...failed, ...held], area: "workflow:purchase.invoice-capture",
      text: joined([f && `Failed ${times(f)}`, s && `${s} never finished`]), amount: f + s, unit: ["capture failed", "captures failed"], lastFailed: latest(bad, "runs"),
      lastWorked: latest(ctx.rows("capture_runs", row => row.dims.status === "completed" || row.dims.status === "ready"), "runs"), breakdown: grouped(ctx, bad, "reason", "runs", reason) }));
  }

  // A step of the app that kept refusing.
  for (const finding of ctx.all("repeated_failure", value => !String(value).startsWith("invoice."))) {
    const event = finding.reason ?? "other", known = STEPS[event], count = number(finding, "failures");
    out.push(problem(ctx, { topic: "step:" + event, column: "failing", title: known?.title ?? sentence(event.replace(/[._]failed$/, "")), tag: known?.tag ?? "App", what: WHAT.step, from: [finding],
      text: `Failed ${times(count)}`, amount: count, unit: ["failed try", "failed tries"], lastFailed: latest(ctx.rows("ops_events", row => row.dims.event === event && row.dims.status === "failure"), "events") }));
  }
  {
    const errors = ctx.all("repeated_error"), count = errors.reduce((sum, finding) => sum + number(finding, "errors"), 0), kinds = new Set(errors.map(finding => finding.reason));
    const rows = ctx.rows("ops_errors", row => kinds.has(row.dims.class ?? "none"));
    if (errors.length) out.push(problem(ctx, { topic: "app-errors", column: "failing", title: "App errors", tag: "App", what: WHAT.errors, from: errors,
      text: errors.length === 1 ? `The same error ${times(count)}` : `${count} errors of ${errors.length} kinds`, amount: count, unit: ["error", "errors"], lastFailed: latest(rows, "errors"),
      breakdownTitle: "Kinds of error", breakdown: grouped(ctx, rows, "class", "errors", sentence) }));
  }
  {
    const held = stuck(ctx, "photo_cleanup"), s = stuckCount(held);
    if (s > 0) out.push(problem(ctx, { topic: "photo-cleanup", column: "failing", title: "Clearing discarded photos", tag: "App", what: WHAT.cleanup, from: held, text: `${s} never finished`, amount: s, unit: ["clean-up stuck", "clean-ups stuck"] }));
  }

  // Connections to other services.
  {
    const byName = new Map<string, Finding[]>();
    for (const finding of [...ctx.all("connection_needs_attention"), ...ctx.all("connection_stale")]) byName.set(finding.reason ?? "other|none", [...(byName.get(finding.reason ?? "other|none") ?? []), finding]);
    for (const [name, from] of [...byName].sort()) {
      const [source, code] = name.split("|"), fault = from.some(finding => finding.kind === "connection_needs_attention");
      const title = source === "bridge_device" ? "Shop computer" : code === "none" ? sentence(source) : provider(code);
      const rows = ctx.rows("connections", row => `${row.dims.source ?? "other"}|${row.dims.provider ?? "none"}` === name), worked = rows.map(row => row.day).filter((day): day is string => Boolean(day)).sort().pop() ?? null;
      out.push(problem(ctx, { topic: "connection:" + name, column: "failing", title, tag: "Connections", what: WHAT.connection, from,
        text: fault ? source === "shop_or_payments" ? "The last read failed" : "Reports a fault and needs a check" : "Connected, but silent for over 7 days", amount: 1, lastWorked: worked }));
    }
  }

  // Records that do not add up.
  const health: [kind: string, topic: string, title: string, key: string, text: (n: number) => string, unit: [string, string], tag: string][] = [
    ["negative_stock", "stock-below-zero", "Stock below zero", "below_zero", n => `${plural(n, "stock record")} below zero`, ["record below zero", "records below zero"], "Stock"],
    ["payment_without_sale", "payment-without-sale", "Payments without a sale", "payment_without_sale", n => `${plural(n, "payment sits", "payments sit")} on a sale that was closed`, ["payment", "payments"], "Sales"],
    ["posted_purchase_without_stock", "purchase-without-stock", "Purchases without stock", "without_stock_movement", n => `${plural(n, "saved purchase")} brought no stock in`, ["purchase", "purchases"], "Purchase"],
    ["sale_without_invoice", "sale-without-invoice", "Sales without an invoice", "confirmed_without_invoice", n => `${plural(n, "confirmed sale has", "confirmed sales have")} no invoice`, ["sale", "sales"], "Sales"],
    ["sale_overpaid", "sale-overpaid", "Sales paid over the bill", "paid_more_than_total", n => `${plural(n, "sale shows", "sales show")} more money than the bill`, ["sale", "sales"], "Sales"],
    ["sale_over_returned", "sale-over-returned", "Returns over the bill", "returned_more_than_total", n => `${plural(n, "sale shows", "sales show")} more returned than billed`, ["sale", "sales"], "Sales"],
    ["duplicate_purchase_bills", "bills-twice", "Bills entered twice", "duplicate_sets", n => `${plural(n, "bill number")} on more than one purchase`, ["bill number", "bill numbers"], "Purchase"],
  ];
  for (const [kind, topic, title, key, text, unit, tag] of health) {
    const from = ctx.all(kind), count = number(from[0], key);
    if (count > 0) out.push(problem(ctx, { topic, column: "failing", title, tag, what: WHAT.records, from, text: text(count), amount: count, unit }));
  }
  return out.filter(item => item.text).sort((a, b) => a.rank - b.rank || b.amount - a.amount || a.title.localeCompare(b.title));
}

function hard(ctx: Ctx, shop: Shop): Ranked[] {
  const out: Ranked[] = [];
  {
    const help = ctx.all("help_reports_open"), open = number(help[0], "open");
    const rows = ctx.rows("support_reports", row => row.dims.status === "open" || row.dims.status === "investigating");
    if (open > 0) out.push(problem(ctx, { topic: "help", column: "hard", title: "Asked for help", tag: "Help", what: WHAT.help, from: help, rank: -1,
      text: `${plural(open, "Need help? report")} still open`, amount: open, unit: ["open report", "open reports"], breakdownTitle: "Where they asked", breakdown: grouped(ctx, rows, "module", "reports", sentence) }));
  }
  // Forms saved part way and left. A sale can also be started and left open without a draft.
  {
    const drafts = ctx.all("drafts_never_posted"), open = ctx.all("sales_left_open"), forms = new Set(drafts.map(finding => finding.reason ?? "other"));
    if (open.length) forms.add("si");
    for (const form of [...forms].sort()) {
      const mine = drafts.filter(finding => (finding.reason ?? "other") === form), idle = number(mine[0], "idle_over_7d"), month = number(mine[0], "idle_over_30d"), left = form === "si" ? number(open[0], "open") : 0;
      const known = FORMS[form];
      out.push(problem(ctx, { topic: "unfinished:" + form, column: "hard", title: known?.title ?? "Finishing a draft", tag: known?.tag ?? "App", what: WHAT.drafts, from: [...mine, ...(form === "si" ? open : [])],
        text: joined([idle && `${plural(idle, "draft")} left for over 7 days${month ? ` (${month} for over 30)` : ""}`, left && `${left} started and left open`]), amount: idle + left, unit: idle ? ["draft left", "drafts left"] : ["sale left open", "sales left open"] }));
    }
  }
  {
    const discard = ctx.all("high_discard_rate"), thrown = number(discard[0], "discarded"), saved = number(discard[0], "posted");
    // Pilot Pulse gives a rate from 20 drafts up. Below that this page still shows it when more were thrown away than saved.
    if (discard.length && (discard[0].severity !== "info" || (thrown >= 3 && thrown >= saved))) out.push(problem(ctx, { topic: "discarded-purchases", column: "hard", title: "Entering a purchase", tag: "Purchase", what: WHAT.discards,
      from: discard, text: `${thrown} of ${thrown + saved} drafts thrown away`, amount: thrown, unit: ["draft thrown away", "drafts thrown away"], lastFailed: latest(ctx.rows("purchase_discards"), "discards") }));
  }
  {
    const search = ctx.all("search_misses"), misses = number(search[0], "zero_results");
    if (search.length) out.push(problem(ctx, { topic: "search", column: "hard", title: "Finding a product", tag: "Product search", what: WHAT.search, from: search,
      text: `${misses} of ${number(search[0], "searches")} searches found nothing`, amount: misses, unit: ["empty search", "empty searches"] }));
  }
  {
    const never = ctx.all("members_never_signed_in"), invited = ctx.all("invitations_not_accepted"), n = number(never[0], "never_signed_in"), w = number(invited[0], "waiting");
    if (n + w > 0) out.push(problem(ctx, { topic: "staff", column: "hard", title: "Getting staff signed in", tag: "Staff", what: WHAT.staff, from: [...never, ...invited],
      text: joined([n && `${n} of ${plural(number(never[0], "members"), "member")} never signed in`, w && `${plural(w, "invitation")} not accepted`]), amount: n + w, unit: ["person not in yet", "people not in yet"] }));
  }
  {
    const open = ctx.all("imports_not_confirmed"), fix = ctx.all("import_rows_need_correction"), o = number(open[0], "open"), r = number(fix[0], "rows");
    if (o + r > 0) out.push(problem(ctx, { topic: "imports", column: "hard", title: "Bringing in a file", tag: "Setting up", what: WHAT.imports, from: [...open, ...fix],
      text: joined([o && `${plural(o, "import")} started and not confirmed`, r && `${plural(r, "row needs", "rows need")} a correction`]), amount: o + r, unit: ["import held up", "imports held up"] }));
  }
  // The first days: a shop that started some days ago and has saved nothing, or only purchases.
  if (ctx.read("milestones") && daysBetween(shop.startedOn, ctx.today) + 1 >= QUIET_DAYS) {
    const reached = new Set(ctx.org.milestones.filter(item => item.reached).map(item => item.key));
    const bought = reached.has("first_invoice_read") || reached.has("first_purchase_posted"), further = reached.has("first_sale") || reached.has("first_job_issued");
    if (!further && (bought || reached.size === 0)) out.push(problem(ctx, { topic: bought ? "first-days:purchases" : "first-days:nothing", column: "hard", title: bought ? "Getting past the first purchase" : "Getting started",
      improve: "The first days in the app", tag: "Getting started", what: WHAT.first, from: [], area: null, text: bought ? "No sale or job recorded yet" : "Nothing saved yet", amount: 1, rank: 3 }));
  }
  return out.filter(item => item.text).sort((a, b) => a.rank - b.rank || b.amount - a.amount || a.title.localeCompare(b.title));
}

function working(ctx: Ctx, broken: Set<string>): WorkingItem[] {
  const n = ctx.org.numbers, out: WorkingItem[] = [], add = (key: string, title: string, text: string | false | 0 | null | undefined) => { if (text) out.push({ key, title, text }); };
  const sum = (name: SignalName, measure: string, where?: Where) => ctx.read(name) ? total(ctx.rows(name, where), measure) : 0;
  add("purchases", "Purchases", (n.purchases_posted ?? 0) > 0 && `${n.purchases_posted} saved this week`);
  if (!broken.has("bill-reading") && (n.invoices_read ?? 0) > 0) {
    const finished = sum("invoice_extractions", "extractions", row => ["ready", "needs_review", "failed"].includes(row.dims.status ?? ""));
    add("bill-reading", "Bill reading", `${n.invoices_read} of ${finished} read` + (n.invoice_read_seconds_avg ? `, about ${n.invoice_read_seconds_avg} seconds each` : ""));
  }
  add("sales", "Sales", (n.sales_confirmed ?? 0) > 0 && `${n.sales_confirmed} confirmed this week`);
  const orders = sum("sales_orders", "orders"), returns = sum("sales_returns", "documents"), moved = sum("stock_movements", "movements", row => row.dims.type === "transfer");
  add("orders", "Orders", orders > 0 && `${orders} taken this week`);
  add("sales-returns", "Sales returns", returns > 0 && `${returns} recorded this week`);
  add("job-work", "Job work", ((n.jobs_issued ?? 0) > 0 || (n.jobs_received ?? 0) > 0) && `${n.jobs_issued ?? 0} issued, ${n.jobs_received ?? 0} received`);
  add("stock-transfers", "Stock transfers", moved > 0 && `${moved} moved this week`);
  if (!broken.has("printing")) add("printing", "Label printing", (n.print_jobs_printed ?? 0) > 0 && `${plural(n.print_jobs_printed ?? 0, "print job")} came out`);
  if (![...broken].some(topic => topic.startsWith("books"))) {
    const sent = sum("sync_jobs", "jobs", row => row.dims.status === "completed" && row.dims.direction === "push");
    add("books", "Entries to the books", sent > 0 && `${sent} sent this week`);
  }
  if (!broken.has("search")) add("search", "Product search", (n.searches ?? 0) > 0 && `${plural(n.searches ?? 0, "search", "searches")} this week`);
  return out.slice(0, 6);
}

/** "Not used yet" comes from the first times, which look back over the whole life of the business and not only this week. */
const UNUSED: [label: string, milestone: string][] = [
  ["Purchases", "first_purchase_posted"], ["Bill reading", "first_invoice_read"], ["Sales", "first_sale"], ["Production", "first_job_issued"], ["Label printing", "first_label_printed"],
];

/** Entries that wait for Tally to be opened. Expected, so a quiet line and never "not working" (decision INT-W01). */
function expected(ctx: Ctx) {
  const waiting = number(ctx.all("queue_not_drained")[0], "waiting_over_1d");
  const closed = ctx.all("sync_failures").filter(finding => finding.severity === "expected").reduce((sum, finding) => sum + number(finding, "failed"), 0);
  const paused = ctx.all("started_not_finished").reduce((sum, finding) => sum + number(finding, "waiting_for_tally"), 0);
  const text = joined([waiting && `${plural(waiting, "entry has", "entries have")} waited over a day to reach the books`, closed && `${plural(closed, "try", "tries")} found Tally closed`, paused && `${plural(paused, "entry is", "entries are")} paused for Tally`]);
  return text ? text + ". Not counted as a failure: entries wait until Tally is open." : null;
}

function waitingTile(shop: Shop, today: string, link: Link, state: "waiting" | "unknown"): Tile {
  return { shop, day: dayOf(shop, today), lastActive: lastActive(shop.lastActiveOn, today), state, working: [], failing: [], hard: [], notRecorded: [], unused: [], expected: null,
    tag: state === "unknown" ? { text: "ID not found", tone: "warn" } : { text: link.state === "live" || link.state === "asked" ? "Counts arrive within the hour" : "Waiting for counts", tone: "muted" } };
}
const dayOf = (shop: Shop, today: string) => { const day = daysBetween(shop.startedOn, today) + 1; return day >= 1 ? "Day " + day : "Starts " + shortDay(shop.startedOn, today); };
function lastActive(day: string | null, today: string) {
  if (!day) return "nothing recorded yet";
  const ago = Math.max(0, daysBetween(day, today));
  return "last active " + (ago === 0 ? "today" : ago === 1 ? "yesterday" : ago + " days ago");
}

function tile(shop: Shop, report: PulseReport, snapshot: PulseSnapshot, today: string): Tile {
  const org = report.organisations.find(item => item.org === shop.business)!;
  const findings = report.findings.filter(finding => finding.org === shop.business);
  const ctx: Ctx = { org, today,
    all: (kind, reasonOf) => findings.filter(finding => finding.kind === kind && (!reasonOf || reasonOf(finding.reason))),
    rows: (name, where) => snapshot.signals[name]?.rows.filter(row => row.org === shop.business && (!where || where(row))) ?? [],
    read: name => Boolean(snapshot.signals[name]) && snapshot.signals[name]!.status !== "missing" };
  const broken = failing(ctx), difficult = hard(ctx, shop), strip = ({ rank: _rank, ...rest }: Ranked): Problem => rest;
  const last = [org.lastActiveDay, shop.lastActiveOn].filter((day): day is string => Boolean(day)).sort().pop() ?? null;
  const day = daysBetween(shop.startedOn, today) + 1, quiet = last ? daysBetween(last, today) >= QUIET_DAYS : day >= QUIET_DAYS;
  const notRecorded: NotRecorded[] = (org.numbers.invoices_read ?? 0) > 0 ? [{ key: "bill-corrections", title: "Correcting a read bill", why: "Which boxes staff change after a bill is read is not stored yet." }] : [];
  return { shop, day: dayOf(shop, today), lastActive: lastActive(last, today), state: "ready",
    tag: quiet ? { text: last ? "Gone quiet" : "Not started", tone: "warn" } : broken.length ? { text: broken.length + " not working", tone: "warn" } : { text: "Nothing failed", tone: "ok" },
    working: working(ctx, new Set([...broken, ...difficult].map(item => item.topic))), failing: broken.map(strip), hard: difficult.map(strip), notRecorded,
    unused: UNUSED.filter(([, key]) => org.milestones.find(item => item.key === key)?.reached === false).map(([label]) => label),
    expected: expected(ctx) };
}

// ------------------------------------------------------------------ The page

/** "Worth improving": the same problem counted across the shops in the pilot. Most shops first; our own test business is not counted. */
export function improvements(tiles: Tile[]): Improvement[] {
  const byTopic = new Map<string, { shops: string[]; problems: Problem[] }>();
  for (const item of tiles) {
    if (item.shop.kind !== "real") continue;
    for (const entry of [...item.failing, ...item.hard]) {
      const topic = improveTopic(entry.topic), group = byTopic.get(topic) ?? { shops: [], problems: [] };
      group.shops.push(item.shop.id); group.problems.push(entry);
      byTopic.set(topic, group);
    }
  }
  return [...byTopic].map(([topic, { shops, problems }]) => {
    const [first] = problems, amount = problems.reduce((sum, item) => sum + item.amount, 0);
    const same = problems.every(item => item.text === first.text);
    const unit = first.unit && problems.every(item => item.unit?.[1] === first.unit![1]) ? first.unit : null;
    const detail = unit ? plural(amount, unit[0], unit[1]) : same ? first.text[0].toLowerCase() + first.text.slice(1) : null;
    return { topic, title: first.improve ?? first.title, column: first.column, shops, tag: first.tag, amount, summary: plural(shops.length, "shop") + (detail ? " · " + detail : "") };
  }).sort((a, b) => b.shops.length - a.shops.length || Number(b.column === "failing") - Number(a.column === "failing") || b.amount - a.amount || a.title.localeCompare(b.title))
    .slice(0, 12).map(({ amount: _amount, ...rest }) => rest);
}

/** Why the app could not read one kind of record, from the code it sent. */
function unreadWords(code: string | undefined) {
  if (!code) return "Not read";
  if (code === "rows_function_missing") return "The app’s database does not have the counting function yet";
  if (code === "db_57014") return "The read took too long and was stopped";
  if (code === "db_42501") return "The app’s server login may not read it";
  if (code === "db_42p01" || code === "db_42703") return "The app’s database is missing a table or column it needs";
  return "Could not be read (" + code.replace(/^db_/, "database code ") + ")";
}

/** How the link to the app stands, from the times HQ kept. */
export function linkOf(row: { keyMadeAt: string | null; askedAt: string | null; reportedAt: string | null; failedAt: string | null; failedCode: string | null } | null, now: string): Link {
  if (!row?.keyMadeAt) return { state: "no_key", keyMadeAt: null, askedAt: null, reportedAt: null, failedAt: null, problem: null };
  const failing = Boolean(row.failedAt && (!row.reportedAt || row.failedAt > row.reportedAt));
  const state: LinkState = failing ? "failing" : row.reportedAt ? Date.parse(now) - Date.parse(row.reportedAt) <= LATE_HOURS * 3_600_000 ? "live" : "late" : row.askedAt ? "asked" : "never";
  return { state, keyMadeAt: row.keyMadeAt, askedAt: row.askedAt, reportedAt: row.reportedAt, failedAt: row.failedAt, problem: failing ? linkProblem(row.failedCode ?? "unknown") : null };
}

export type PageInput = { shops: Shop[]; counts: Counts | null; seen: Record<string, string>; link: Link; now: string; sample?: boolean };

/** Everything the page shows. */
export function pilotsView({ shops, counts, seen, link, now, sample = false }: PageInput): PilotsView {
  const today = indiaDay(now);
  const base = { state: "ready" as const, sample, link, readAt: counts?.snapshot.generatedAt ?? null,
    window: counts ? { from: indiaDay(counts.snapshot.window.from), to: indiaDay(Date.parse(counts.snapshot.window.to) - 1) } : null };
  if (!counts) return { ...base, unread: [], tiles: shops.map(shop => waitingTile(shop, today, link, "waiting")), improve: [] };
  const snapshot = scoped(counts.snapshot, shops), report = runPilotPulse(snapshot, { firstSeen: seen });
  const known = snapshot.signals.organisations?.status === "ok" ? new Set(snapshot.signals.organisations.rows.map(row => row.org)) : null;
  const unread = SIGNAL_NAMES.filter(name => !NOT_SENT.includes(name) && snapshot.signals[name]?.status !== "ok").map(name => ({ label: SIGNALS[name] ?? sentence(name).toLowerCase(),
    value: snapshot.signals[name]?.status === "truncated" ? "Too many rows, so its counts are a lower bound" : unreadWords(counts.unread[name]) }));
  const tiles = shops.map(shop => !report.organisations.some(org => org.org === shop.business) ? waitingTile(shop, today, link, "waiting")
    : known && !known.has(shop.business) ? waitingTile(shop, today, link, "unknown") : tile(shop, report, snapshot, today));
  return { ...base, unread, tiles, improve: improvements(tiles) };
}

export type { ShopKind };

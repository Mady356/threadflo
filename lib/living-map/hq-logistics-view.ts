/**
 * Pure helpers for Logistics (docs/architecture/hq-logistics.md). Safe for the browser: no Node module, no secret.
 *
 * HQ never stores a secret. Every free-text field a founder types is screened here, in the page before it is sent and
 * again on the server before it is written, with the same function. Status tags and money totals are computed by HQ
 * from what the founders entered; nobody marks a status by hand.
 */

export const secretMessage = "This looks like a password. Put it in the vault and link it here.";

// ------------------------------------------------------------------ The secret screen

// `containsPrivateMaterial` (scripts/engineering-control-plane/phase2/profiles.mjs) and the extra token shapes of
// `looksPrivate` (lib/living-map/hq-slack-notes.ts), copied here because those modules are not browser-safe. The tests
// check that everything they refuse is refused here too.
const privateMaterial = /(?:\/Users\/|\/private\/|\/home\/|\/var\/folders\/|\/tmp\/|sk-[A-Za-z0-9_-]{24,}|eyJ[A-Za-z0-9_-]{12,}\.)/;
const tokenShapes = /(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AKIA[0-9A-Z]{16}|xox[abposre]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/;
// More key shapes: Stripe-style live and test keys, Google API keys, GitLab, npm and Hugging Face tokens, Supabase
// secret keys, a short `sk-` key, and a labelled password ("password: …").
const moreShapes = new RegExp([
  "\\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{12,}", "\\bAIza[0-9A-Za-z_-]{30,}", "\\bglpat-[A-Za-z0-9_-]{16,}", "\\bnpm_[A-Za-z0-9]{30,}",
  "\\bhf_[A-Za-z0-9]{30,}", "\\bsb_secret_[A-Za-z0-9_-]{10,}", "\\bsk-[A-Za-z0-9_-]{16,}", "\\bASIA[0-9A-Z]{16}",
  "\\b(?:password|passwd|pwd|passcode|secret|api[ _-]?key|access[ _-]?key|token)\\s*[:=]\\s*\\S{6,}", "\\b(?:pin|otp)\\s*[:=]\\s*\\d{4,8}\\b",
].join("|"), "i");

/** Bits per character of a string's own letters. Random keys sit near log2 of their alphabet; words sit well below. */
export function entropy(text: string) {
  const counts = new Map<string, number>();
  for (const char of text) counts.set(char, (counts.get(char) ?? 0) + 1);
  let bits = 0;
  for (const count of counts.values()) { const p = count / text.length; bits -= p * Math.log2(p); }
  return bits;
}

const knownWords = /^(?:1password|2fa)$/i;
/**
 * One word that reads like a password or a key: upper case, lower case and digits mixed (with a symbol from 8
 * characters, without one from 10), or a long string of letters and digits with high entropy. Prices, dates, names and
 * e-mail addresses do not mix all three or are not random enough.
 */
export function secretWord(raw: string) {
  const word = raw.replace(/^[("'“‘[]+|[)"'”’\],.;:!?]+$/g, "");
  if (word.length < 8 || knownWords.test(word) || /^https?:\/\//i.test(word)) return false;
  const lower = /[a-z]/.test(word), upper = /[A-Z]/.test(word), digit = /[0-9]/.test(word), symbol = /[^A-Za-z0-9]/.test(word);
  if (lower && upper && digit && (symbol || word.length >= 10)) return true;
  // 32 or more hexadecimal characters in one run are a key or a hash. About one random one in thirty scores too low below.
  if (/^[0-9a-f]{32,}$/i.test(word) && digit && (lower || upper)) return true;
  // Letters and digits only, or with - _ / + = (base64, hex): long and random.
  const core = word.replace(/[-_/+=.]/g, "");
  return core.length >= 20 && /^[A-Za-z0-9]+$/.test(core) && /[0-9]/.test(core) && /[A-Za-z]/.test(core) && entropy(core) >= 3.3;
}

/** A link that carries a secret: a login in the address, a key or token as a query value, or a share key after the #. */
function secretLink(text: string) {
  let url: URL;
  try { url = new URL(text); } catch { return false; }
  if (url.username || url.password) return true;
  for (const [name, value] of url.searchParams) {
    if (/token|key|secret|pass|pwd|sig|auth|code|otp|session|credential/i.test(name) && value) return true;
  }
  return /^#[A-Za-z0-9_-]{20,}$/.test(url.hash);
}

/** True when any part of the text looks like a password, a key, a token or a private path. */
export function looksSecret(text: string) {
  if (privateMaterial.test(text) || tokenShapes.test(text) || moreShapes.test(text)) return true;
  return text.split(/\s+/).some(word => /^https?:\/\//i.test(word) ? secretLink(word) : secretWord(word));
}

// ------------------------------------------------------------------ Shapes

export const logisticsKinds = ["account", "cost", "contact", "document", "rule"] as const;
export type LogisticsKind = (typeof logisticsKinds)[number];
export const isLogisticsKind = (value: unknown): value is LogisticsKind =>
  typeof value === "string" && (logisticsKinds as readonly string[]).includes(value);
export type Currency = "INR" | "USD";
export type Cadence = "month" | "year";

type Edited = { id: string; updatedAt: string; updatedBy: string };
export type AccountFields = {
  service: string; purpose: string | null; owner: string; sharedWith: string[]; loginWhere: string | null; twoFactor: string | null;
  plan: string | null; costAmount: string | null; costCurrency: Currency | null; costCadence: Cadence | null; payer: string | null;
  renewsOn: string | null; notes: string | null;
};
export type CostFields = { name: string; amount: string; currency: Currency; cadence: Cadence; payer: string; renewsOn: string | null; note: string | null };
export type ContactFields = { name: string; role: string | null; detail: string | null };
export type DocumentFields = { title: string; detail: string | null; url: string };
export type RuleFields = { text: string; position: number };
export type AccountView = AccountFields & Edited;
export type CostView = CostFields & Edited;
export type ContactView = ContactFields & Edited;
export type DocumentView = DocumentFields & Edited;
export type RuleView = RuleFields & Edited;
export type FieldsOf = { account: AccountFields; cost: CostFields; contact: ContactFields; document: DocumentFields; rule: RuleFields };

export type SettingStatus = "set" | "missing" | "optional";
export type SettingView = { name: string; group: string; status: SettingStatus; malformed: boolean; purpose: string };

export type LogisticsView = {
  /** ready: tables exist. unstored: migration 007 is not applied. unavailable: the database could not be read. */
  state: "ready" | "unstored" | "unavailable";
  /** The founders' labels: owners, people with access and payers. */
  people: string[];
  today: string;
  accounts: AccountView[]; costs: CostView[]; contacts: ContactView[]; documents: DocumentView[]; rules: RuleView[];
  settings: SettingView[];
};

export const limits = {
  service: 80, purpose: 160, loginWhere: 300, twoFactor: 60, plan: 60, notes: 400, name: 80, note: 160, role: 80,
  detail: 240, title: 120, documentDetail: 160, url: 500, rule: 240, people: 10,
} as const;

export class LogisticsError extends Error {
  constructor(public code: "logistics_unstored" | "invalid_command" | "private_text" | "unknown_entry" | "entry_changed") { super(code); }
}

type Json = Record<string, unknown>;
const controls = /[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g;
const label = /^[a-z][a-z0-9_-]{0,29}$/;
export const isDate = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(value + "T00:00:00Z")) && new Date(value + "T00:00:00Z").toISOString().startsWith(value);

/** One line of founder text: bounded, without control characters, screened. Empty is null unless required. */
export function text(value: unknown, limit: number, { required = false, multiline = false } = {}): string | null {
  if (value === null || value === undefined || value === "") {
    if (required) throw new LogisticsError("invalid_command");
    return null;
  }
  if (typeof value !== "string") throw new LogisticsError("invalid_command");
  const clean = multiline ? value.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, " ").trim()
    : value.replace(controls, " ").replace(/\s+/g, " ").trim();
  if (!clean) { if (required) throw new LogisticsError("invalid_command"); return null; }
  if (clean.length > limit) throw new LogisticsError("invalid_command");
  if (looksSecret(clean)) throw new LogisticsError("private_text");
  return clean;
}

/** "Where the login lives": an https link, or the vault item's name. Never the password itself. */
export function loginWhere(value: unknown) {
  const where = text(value, limits.loginWhere);
  if (!where) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(where)) {
    let url: URL;
    try { url = new URL(where); } catch { throw new LogisticsError("invalid_command"); }
    if (url.protocol !== "https:" || /\s/.test(where)) throw new LogisticsError("invalid_command");
  }
  return where;
}
export const loginIsLink = (where: string | null) => Boolean(where && /^https:\/\//i.test(where));

/** A document's address: https only. */
export function link(value: unknown) {
  const url = text(value, limits.url, { required: true })!;
  let parsed: URL;
  try { parsed = new URL(url); } catch { throw new LogisticsError("invalid_command"); }
  if (parsed.protocol !== "https:" || /\s/.test(url)) throw new LogisticsError("invalid_command");
  return url;
}

/** An amount as a founder typed it ("1,099" or "20.5"): two decimals at most, below ten million. */
export function amount(value: unknown, { required = false } = {}): string | null {
  if (value === null || value === undefined || value === "") { if (required) throw new LogisticsError("invalid_command"); return null; }
  const raw = typeof value === "number" ? String(value) : typeof value === "string" ? value.replace(/[,\s]/g, "") : null;
  if (!raw || !/^\d{1,7}(?:\.\d{1,2})?$/.test(raw)) throw new LogisticsError("invalid_command");
  return (Math.round(Number(raw) * 100) / 100).toFixed(2);
}

const oneOf = <T extends string>(value: unknown, options: readonly T[]): T => {
  if (typeof value !== "string" || !(options as readonly string[]).includes(value)) throw new LogisticsError("invalid_command");
  return value as T;
};
const person = (value: unknown, people: readonly string[]) => {
  if (typeof value !== "string" || !label.test(value) || !people.includes(value)) throw new LogisticsError("invalid_command");
  return value;
};
const date = (value: unknown) => {
  if (value === null || value === undefined || value === "") return null;
  if (!isDate(value)) throw new LogisticsError("invalid_command");
  return value;
};
const payerOf = (value: unknown, people: readonly string[]) => value === "shared" ? "shared" : person(value, people);

/** Every field of one entry, checked. Throws `invalid_command` or `private_text` (the secret screen). */
export function readFields<K extends LogisticsKind>(kind: K, input: unknown, people: readonly string[]): FieldsOf[K] {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new LogisticsError("invalid_command");
  const value = input as Json;
  if (kind === "account") {
    const owner = person(value.owner, people);
    if (!Array.isArray(value.sharedWith) || value.sharedWith.length > limits.people) throw new LogisticsError("invalid_command");
    const sharedWith = [...new Set(value.sharedWith.map(item => person(item, people)))].filter(item => item !== owner);
    const costAmount = amount(value.costAmount);
    const fields: AccountFields = {
      service: text(value.service, limits.service, { required: true })!, purpose: text(value.purpose, limits.purpose), owner, sharedWith,
      loginWhere: loginWhere(value.loginWhere), twoFactor: text(value.twoFactor, limits.twoFactor), plan: text(value.plan, limits.plan),
      costAmount, costCurrency: costAmount ? oneOf(value.costCurrency, ["INR", "USD"] as const) : null,
      costCadence: costAmount ? oneOf(value.costCadence, ["month", "year"] as const) : null,
      payer: costAmount ? payerOf(value.payer ?? "shared", people) : null,
      renewsOn: date(value.renewsOn), notes: text(value.notes, limits.notes, { multiline: true }),
    };
    return fields as FieldsOf[K];
  }
  if (kind === "cost") {
    const fields: CostFields = { name: text(value.name, limits.name, { required: true })!, amount: amount(value.amount, { required: true })!,
      currency: oneOf(value.currency, ["INR", "USD"] as const), cadence: oneOf(value.cadence, ["month", "year"] as const),
      payer: payerOf(value.payer, people), renewsOn: date(value.renewsOn), note: text(value.note, limits.note) };
    return fields as FieldsOf[K];
  }
  if (kind === "contact") {
    return { name: text(value.name, limits.name, { required: true })!, role: text(value.role, limits.role),
      detail: text(value.detail, limits.detail) } satisfies ContactFields as FieldsOf[K];
  }
  if (kind === "document") {
    return { title: text(value.title, limits.title, { required: true })!, detail: text(value.detail, limits.documentDetail),
      url: link(value.url) } satisfies DocumentFields as FieldsOf[K];
  }
  if (!Number.isInteger(value.position) || (value.position as number) < 0 || (value.position as number) > 1000) throw new LogisticsError("invalid_command");
  return { text: text(value.text, limits.rule, { required: true })!, position: value.position as number } satisfies RuleFields as FieldsOf[K];
}

/** The founder's message for a refused field, or null when the value is fine. Used by the page as they type. */
export function fieldProblem(value: string) {
  return value.trim() && looksSecret(value) ? secretMessage : null;
}

// ------------------------------------------------------------------ Status, worked out by HQ

export const renewalWindowDays = 30;
export type AccountFlag = "missing_from_vault" | "owner_only" | "renewal_soon";
export const flagLabel: Record<AccountFlag | "ok", string> = {
  missing_from_vault: "Missing from vault", owner_only: "Owner only", renewal_soon: "Renewal soon", ok: "OK",
};
export const flagTone: Record<AccountFlag | "ok", "warn" | "accent" | "ok"> = {
  missing_from_vault: "warn", owner_only: "warn", renewal_soon: "accent", ok: "ok",
};

/** Days from `today` to `day` (both YYYY-MM-DD). Negative when it has passed. */
export const daysUntil = (day: string, today: string) => Math.round((Date.parse(day + "T00:00:00Z") - Date.parse(today + "T00:00:00Z")) / 86_400_000);
export const renewsSoon = (day: string | null, today: string) => Boolean(day && daysUntil(day, today) <= renewalWindowDays);

/** What needs a look, most serious first. Empty means OK. */
export function accountFlags(account: Pick<AccountFields, "loginWhere" | "sharedWith" | "renewsOn">, today: string): AccountFlag[] {
  const flags: AccountFlag[] = [];
  if (!account.loginWhere) flags.push("missing_from_vault");
  if (!account.sharedWith.length) flags.push("owner_only");
  if (renewsSoon(account.renewsOn, today)) flags.push("renewal_soon");
  return flags;
}
export const accountStatus = (account: Pick<AccountFields, "loginWhere" | "sharedWith" | "renewsOn">, today: string) =>
  accountFlags(account, today)[0] ?? "ok";

export const personName = (label: string) => label === "shared" ? "Shared" : label.charAt(0).toUpperCase() + label.slice(1);
const listNames = (labels: string[]) => labels.length <= 1 ? labels.map(personName).join("")
  : labels.slice(0, -1).map(personName).join(", ") + " and " + personName(labels[labels.length - 1]);

/** "Two people can sign in · the login is in the vault · renewal is more than 30 days away". */
export function statusReasons(account: Pick<AccountFields, "owner" | "loginWhere" | "sharedWith" | "renewsOn">, today: string) {
  const people = 1 + account.sharedWith.length;
  const words = ["One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven"];
  const days = account.renewsOn ? daysUntil(account.renewsOn, today) : null;
  return [
    people === 1 ? "Only " + personName(account.owner) + " can sign in" : words[people - 1] + " people can sign in",
    account.loginWhere ? "the login is in the vault" : "no vault link is recorded",
    days === null ? "no renewal date" : days < 0 ? "the renewal date has passed" : days === 0 ? "renews today"
      : days <= renewalWindowDays ? "renews in " + days + (days === 1 ? " day" : " days") : "renewal is more than " + renewalWindowDays + " days away",
  ].join(" · ");
}

/** A short reason for the "Needs a look" card. */
export function flagReason(flag: AccountFlag, account: Pick<AccountFields, "owner" | "plan" | "renewsOn">) {
  if (flag === "owner_only") return "Only " + personName(account.owner) + " can sign in";
  if (flag === "missing_from_vault") return "Login is not in the vault";
  return (account.plan ? account.plan + " renews " : "Renews ") + shortDay(account.renewsOn!);
}

export const shortDay = (day: string) => new Date(day + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
export const longDay = (day: string) => new Date(day + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

// ------------------------------------------------------------------ Money, worked out by HQ

/** "20.00" → 2000. Amounts are kept as text so no float ever touches them. */
export function minor(value: string) {
  const [whole, fraction = ""] = value.split(".");
  return Number(whole) * 100 + Number((fraction + "00").slice(0, 2));
}
/** What one entry costs a month, in paise or cents: a yearly amount is divided by twelve and rounded to a whole rupee or dollar. */
export const monthlyMinor = (value: string, cadence: Cadence) => cadence === "month" ? minor(value) : Math.round(minor(value) / 1200) * 100;

export type MoneyLine = { id: string; name: string; currency: Currency; monthly: number; cadence: Cadence };
export type MoneyGroup = { payer: string; lines: MoneyLine[]; total: Record<Currency, number> };
export type Money = { groups: MoneyGroup[]; total: Record<Currency, number> };

/** Monthly costs by who pays: shared first, then each founder, then anyone else. Accounts with a cost and other costs. */
export function monthlyCosts(accounts: AccountView[], costs: CostView[], people: readonly string[]): Money {
  const lines = new Map<string, MoneyLine[]>();
  const add = (payer: string, line: MoneyLine) => lines.set(payer, [...(lines.get(payer) ?? []), line]);
  for (const account of accounts) {
    if (!account.costAmount || !account.costCurrency || !account.costCadence) continue;
    add(account.payer ?? "shared", { id: account.id, name: account.service + (account.plan ? " " + account.plan : ""), currency: account.costCurrency,
      monthly: monthlyMinor(account.costAmount, account.costCadence), cadence: account.costCadence });
  }
  for (const cost of costs) add(cost.payer, { id: cost.id, name: cost.name, currency: cost.currency, monthly: monthlyMinor(cost.amount, cost.cadence), cadence: cost.cadence });
  const order = ["shared", ...people, ...[...lines.keys()].filter(payer => payer !== "shared" && !people.includes(payer)).sort()];
  const sum = (items: MoneyLine[]) => ({ INR: items.filter(line => line.currency === "INR").reduce((total, line) => total + line.monthly, 0),
    USD: items.filter(line => line.currency === "USD").reduce((total, line) => total + line.monthly, 0) });
  const groups = order.filter(payer => lines.has(payer)).map(payer => ({ payer, lines: lines.get(payer)!, total: sum(lines.get(payer)!) }));
  return { groups, total: sum(groups.flatMap(group => group.lines)) };
}

/** 2000 USD → "$20", 109900 INR → "₹1,099", 1050 USD → "$10.50". */
export function formatMoney(value: number, currency: Currency) {
  const whole = value % 100 === 0;
  const number = (value / 100).toLocaleString(currency === "INR" ? "en-IN" : "en-US",
    { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 });
  return (currency === "INR" ? "₹" : "$") + number;
}
/** "$256 + ₹364", "$20", or "—" when nothing is entered. USD first, as in the design. */
export function formatTotal(total: Record<Currency, number>) {
  const parts = (["USD", "INR"] as const).filter(currency => total[currency] > 0).map(currency => formatMoney(total[currency], currency));
  return parts.length ? parts.join(" + ") : "—";
}
export const cadenceText = (value: string, currency: Currency, cadence: Cadence) =>
  formatMoney(minor(value), currency) + (cadence === "month" ? " a month" : " a year");

export type Renewal = { id: string; kind: "account" | "cost"; name: string; renewsOn: string; amount: string | null; currency: Currency | null;
  payer: string | null; note: string | null; soon: boolean };
/** Renewals in the next 60 days (and any whose date has passed), soonest first. */
export function upcomingRenewals(accounts: AccountView[], costs: CostView[], today: string, days = 60): Renewal[] {
  const rows: Renewal[] = [
    ...accounts.filter(account => account.renewsOn).map(account => ({ id: account.id, kind: "account" as const,
      name: account.service + (account.plan ? " · " + account.plan : ""), renewsOn: account.renewsOn!, amount: account.costAmount,
      currency: account.costCurrency, payer: account.payer, note: null })),
    ...costs.filter(cost => cost.renewsOn).map(cost => ({ id: cost.id, kind: "cost" as const, name: cost.name, renewsOn: cost.renewsOn!,
      amount: cost.amount, currency: cost.currency, payer: cost.payer, note: cost.note })),
  ].filter(row => daysUntil(row.renewsOn, today) <= days).map(row => ({ ...row, soon: renewsSoon(row.renewsOn, today) }));
  return rows.sort((a, b) => a.renewsOn.localeCompare(b.renewsOn) || a.name.localeCompare(b.name));
}

export type Subscription = { id: string; kind: "account" | "cost"; name: string; plan: string | null; amount: string | null; currency: Currency | null;
  cadence: Cadence | null; payer: string | null; renewsOn: string | null; soon: boolean };
/**
 * Everything Threadflo pays for, one row each: an account with a cost or a renewal date, and every separate cost.
 * The next to renew comes first; those with no date follow, by name.
 */
export function subscriptions(accounts: AccountView[], costs: CostView[], today: string): Subscription[] {
  const rows: Subscription[] = [
    ...accounts.filter(account => account.costAmount || account.renewsOn).map(account => ({ id: account.id, kind: "account" as const, name: account.service, plan: account.plan,
      amount: account.costAmount, currency: account.costCurrency, cadence: account.costCadence, payer: account.payer, renewsOn: account.renewsOn, soon: false })),
    ...costs.map(cost => ({ id: cost.id, kind: "cost" as const, name: cost.name, plan: cost.note, amount: cost.amount, currency: cost.currency, cadence: cost.cadence,
      payer: cost.payer, renewsOn: cost.renewsOn, soon: false })),
  ].map(row => ({ ...row, soon: Boolean(row.renewsOn && renewsSoon(row.renewsOn, today)) }));
  return rows.sort((a, b) => Number(!a.renewsOn) - Number(!b.renewsOn) || (a.renewsOn ?? "").localeCompare(b.renewsOn ?? "") || a.name.localeCompare(b.name));
}

/** Everything the "Needs a look" card lists: flagged accounts, then required settings that are missing. */
export function needsALook(view: Pick<LogisticsView, "accounts" | "settings" | "today">) {
  const rows: { key: string; title: string; reason: string; account?: string }[] = [];
  for (const account of view.accounts) for (const flag of accountFlags(account, view.today)) {
    rows.push({ key: account.id + ":" + flag, title: account.service, reason: flagReason(flag, account), account: account.id });
  }
  for (const setting of view.settings) if (setting.status === "missing") {
    rows.push({ key: "setting:" + setting.name, title: setting.name, reason: setting.malformed ? "Set, but not in the shape HQ expects" : "Missing on this HQ" });
  }
  return rows;
}

export type LogisticsTab = "logins" | "expenses" | "setup" | "people";
/** Links from Today and elsewhere name a section of Logistics ("#logistics-money"). Each section lives on one tab. */
export const tabOf = (hash: string): LogisticsTab => /money|cost|renew/.test(hash) ? "expenses" : /settings|devices|connections/.test(hash) ? "setup"
  : /contacts|rules|docs/.test(hash) ? "people" : "logins";

/** Which Lucide icon a service gets: a few known names, else a key. */
export function serviceIcon(service: string) {
  const name = service.toLowerCase();
  const known: [RegExp, string][] = [[/vercel/, "monitor"], [/supabase.*merchant|merchant/, "boxes"], [/supabase|database|postgres/, "layers"],
    [/github|gitlab/, "git-pull-request"], [/domain|godaddy|dns|namecheap/, "link"], [/slack/, "hash"], [/figma/, "layout-grid"],
    [/openrouter|openai|anthropic|claude|model/, "bot"], [/gateway/, "network"], [/google|gmail|workspace|mail/, "inbox"],
    [/shopify|store/, "shopping-bag"], [/razorpay|stripe|bank|card|pay/, "credit-card"]];
  return known.find(([pattern]) => pattern.test(name))?.[1] ?? "key-round";
}

/** "Google Drive" for a Drive or Docs link, else the host name. */
export function linkHost(url: string) {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    return /(?:^|\.)(?:drive|docs)\.google\.com$/.test(host) ? "Google Drive" : host;
  } catch { return "Link"; }
}

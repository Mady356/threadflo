/**
 * The business calendar.
 *
 * Every business transaction (purchase, sale, production issue and receipt, return,
 * payment, transfer, report period and accounting entry) is dated in the business's
 * configured timezone, never the device's or the server's. A branch configures it in
 * `company_entities.reporting_timezone`; when it is not set, Indian merchants use
 * Asia/Kolkata. A phone set to London, UTC or California therefore records the same
 * invoice date as a phone in Jaipur.
 *
 * Dates explicitly chosen by an authorised person (backdated accounting dates) and
 * dates already stored on transactions are never recomputed here.
 */
export const DEFAULT_BUSINESS_TIMEZONE = "Asia/Kolkata";

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string) {
  let format = formatters.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
    formatters.set(timeZone, format);
  }
  return format;
}

/** True when the runtime recognises the IANA zone name. */
export function isValidTimezone(value: unknown): value is string {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    formatter(value.trim());
    return true;
  } catch {
    return false;
  }
}

/** The configured business timezone, or Asia/Kolkata when none (or an invalid one) is configured. */
export function businessTimezone(configured?: string | null): string {
  return isValidTimezone(configured) ? configured.trim() : DEFAULT_BUSINESS_TIMEZONE;
}

/** The business timezone of a branch record that may carry `reporting_timezone`. */
export function branchTimezone(branch?: { reporting_timezone?: string | null } | null): string {
  return businessTimezone(branch?.reporting_timezone);
}

/** The calendar date (YYYY-MM-DD) of an instant in the business timezone. */
export function businessDateAt(instant: Date | string | number, timeZone?: string | null): string {
  const date = instant instanceof Date ? instant : new Date(instant);
  if (Number.isNaN(date.getTime())) throw new RangeError("Invalid instant");
  return formatter(businessTimezone(timeZone)).format(date);
}

/** Today's business date (YYYY-MM-DD). `now` is injectable for tests. */
export function businessToday(timeZone?: string | null, now: Date = new Date()): string {
  return businessDateAt(now, timeZone);
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a real calendar date in YYYY-MM-DD form. */
export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = ISO_DATE.exec(value);
  if (!match) return false;
  const date = new Date(Date.UTC(+match[1], +match[2] - 1, +match[3]));
  return date.getUTCFullYear() === +match[1] && date.getUTCMonth() === +match[2] - 1 && date.getUTCDate() === +match[3];
}

/** Pure calendar arithmetic: no timezone or daylight-saving shift can move the result. */
export function addCalendarDays(date: string, days: number): string {
  if (!isCalendarDate(date)) throw new RangeError("Invalid calendar date");
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** A business date `days` from today, for due dates and expected returns. */
export function businessDaysFromToday(days: number, timeZone?: string | null, now: Date = new Date()): string {
  return addCalendarDays(businessToday(timeZone, now), days);
}

/** First and last date of the calendar month containing `date`. */
export function calendarMonth(date: string): { from: string; to: string } {
  if (!isCalendarDate(date)) throw new RangeError("Invalid calendar date");
  const [y, m] = date.split("-").map(Number);
  return {
    from: new Date(Date.UTC(y, m - 1, 1)).toISOString().slice(0, 10),
    to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10),
  };
}

/** Indian financial year (1 April to 31 March) containing `date`, labelled like "2026-27". */
export function indianFinancialYear(date: string): { label: string; from: string; to: string } {
  if (!isCalendarDate(date)) throw new RangeError("Invalid calendar date");
  const [y, m] = date.split("-").map(Number);
  const start = m >= 4 ? y : y - 1;
  return { label: `${start}-${String((start + 1) % 100).padStart(2, "0")}`, from: `${start}-04-01`, to: `${start + 1}-03-31` };
}

/**
 * The business date of a stored value: a YYYY-MM-DD date is kept as recorded, a
 * timestamp is converted to the business timezone, and anything else falls back to
 * its first ten characters so a malformed legacy row still displays.
 */
export function businessDateOf(value?: string | null, timeZone?: string | null): string {
  if (!value) return "";
  if (isCalendarDate(value)) return value;
  const instant = new Date(value);
  return Number.isNaN(instant.getTime()) ? String(value).slice(0, 10) : businessDateAt(instant, timeZone);
}

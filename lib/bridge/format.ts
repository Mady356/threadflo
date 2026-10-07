/** Formatting for Bridge views. Clock times use India time so server and browser agree. */

const TZ = "Asia/Kolkata";

export function timeAgo(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "Never";
  const diff = Math.max(0, now - new Date(iso).getTime());
  const s = Math.round(diff / 1000);
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hr ago`;
  const d = Math.round(h / 24);
  if (d < 7) return `${d} day${d === 1 ? "" : "s"} ago`;
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: TZ }).format(new Date(iso));
}

export function clock(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ }).format(new Date(iso));
}

function dayKey(d: Date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(d);
}

/** "Today, 10:24 AM", "Yesterday, 6:02 PM" or "4 Oct, 9:15 AM". */
export function dayTime(iso: string | null | undefined, now = new Date()): string {
  if (!iso) return "Never";
  const d = new Date(iso);
  const today = dayKey(now);
  const yesterday = dayKey(new Date(now.getTime() - 86400_000));
  const key = dayKey(d);
  const prefix = key === today ? "Today" : key === yesterday ? "Yesterday" : new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: TZ }).format(d);
  return `${prefix}, ${clock(iso)}`;
}

export function plural(n: number, word: string, many = `${word}s`) {
  return `${n.toLocaleString("en-IN")} ${n === 1 ? word : many}`;
}

export function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || "T";
}

/** Shared invoice parsing utilities (no classification dependencies). */

export function toOcrNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const numeric = value.replace(/[^\d.-]/g, "");
    if (!/\d/.test(numeric)) return null;
    const parsed = Number(numeric);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function normalizeGstin(value: unknown): string | null {
  const raw = String(value || "").trim().toUpperCase().replace(/\s+/g, "");
  return raw || null;
}

/** Parse Indian invoice dates (DD/MM/YYYY, DD-MM-YYYY) to ISO YYYY-MM-DD. */
export function normalizeInvoiceDate(value: unknown): string | null {
  const raw = String(value || "").trim();
  if (!raw) return null;

  const isoMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) return raw;

  const dmy = raw.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (dmy) {
    const day = dmy[1].padStart(2, "0");
    const month = dmy[2].padStart(2, "0");
    const year = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    return `${year}-${month}-${day}`;
  }

  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
  return raw;
}

export function normalizeUnit(value: unknown): string {
  const unit = String(value || "pcs").trim().toLowerCase();
  if (unit === "pc" || unit === "piece" || unit === "pieces") return "pcs";
  return unit || "pcs";
}

export function normalizeText(value: unknown) {
  return String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
}

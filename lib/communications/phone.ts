/**
 * Phone numbers in Communications are stored as international digits without
 * "+" (WhatsApp's wa_id form, e.g. 919812345678). Threadflo masters store
 * whatever was typed; the app's convention (lib/vision/matching.ts) is to
 * compare digits only and treat a bare 10-digit number as Indian.
 */

export function normalisePhone(input: string | null | undefined, defaultCountry = "91"): string | null {
  const raw = String(input || "").trim();
  if (!raw) return null;
  let digits = raw.replace(/\D/g, "");
  if (raw.startsWith("00")) digits = digits.slice(2);
  else if (!raw.startsWith("+") && digits.length === 11 && digits.startsWith("0")) digits = defaultCountry + digits.slice(1);
  else if (!raw.startsWith("+") && digits.length === 10) digits = defaultCountry + digits;
  if (!/^[1-9]\d{7,14}$/.test(digits)) return null;
  // Indian mobiles: country code + 10 digits starting 6–9.
  if (digits.startsWith("91") && digits.length === 12 && !/^91[6-9]/.test(digits)) return null;
  return digits;
}

/** For display. Never log full numbers. */
export function maskPhone(digits: string | null | undefined) {
  if (!digits) return "Number hidden";
  const cc = digits.startsWith("91") && digits.length === 12 ? "91" : digits.slice(0, Math.max(1, digits.length - 10));
  const local = digits.slice(cc.length);
  return `+${cc} ${local.slice(0, 2)}•••••${local.slice(-3)}`;
}

export function formatPhone(digits: string | null | undefined) {
  if (!digits) return "";
  if (digits.startsWith("91") && digits.length === 12) return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  return `+${digits}`;
}

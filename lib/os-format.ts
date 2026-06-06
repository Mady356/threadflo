export function formatStatusLabel(value?: string | null) {
  return formatHumanLabel(value);
}

export function formatHumanLabel(value?: string | null) {
  if (!value) return "Not Set";
  const lower = value.replaceAll("_", " ").replaceAll("-", " ").trim().toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

export function statusTone(value?: string | null) {
  const v = value ?? "";
  if (/overdue|rejected|cancelled|write_off|damaged|critical|open/.test(v)) return "danger";
  if (/pending|draft|review|sent|returned|partial|alternative|transit/.test(v)) return "warning";
  if (/active|progress|production|karigar|tailor|dyer|finishing|qc/.test(v)) return "active";
  if (/confirmed|completed|accepted|received|sold|resolved|approved|in_stock/.test(v)) return "success";
  return "neutral";
}

export function daysSince(value?: string | null) {
  if (!value) return 0;
  return Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 86400000));
}

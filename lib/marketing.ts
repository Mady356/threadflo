const DEFAULT_APP_ORIGIN = "https://app.threadflo.in";

export function normalizedHost(host: string | null | undefined) {
  return (host || "").split(":")[0].trim().toLowerCase();
}

export function isMarketingHost(host: string | null | undefined) {
  const value = normalizedHost(host);
  if (value === "threadflo.in" || value === "www.threadflo.in") return true;
  const configured = (process.env.THREADFLO_MARKETING_HOSTS || "")
    .split(",")
    .map((entry) => normalizedHost(entry))
    .filter(Boolean);
  return configured.includes(value);
}

export function appOrigin() {
  const configured = process.env.NEXT_PUBLIC_THREADFLO_APP_URL?.trim();
  if (!configured) return DEFAULT_APP_ORIGIN;
  try {
    const url = new URL(configured);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : DEFAULT_APP_ORIGIN;
  } catch {
    return DEFAULT_APP_ORIGIN;
  }
}

export function appUrl(pathname = "/") {
  return new URL(pathname, appOrigin()).toString();
}


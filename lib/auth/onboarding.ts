/**
 * Email-verified organization signup.
 * Supabase Auth sends the verification and password-reset mail through its SMTP
 * settings. This module does not talk to an email provider.
 */

export const AUTH_CALLBACK_PATH = "/auth/callback";
export const FOUNDER_INVITE_PATH = "/auth/founder-invite";
export const PASSWORD_RESET_PATH = "/auth/reset-password";
export const ORGANIZATION_RECOVERY_PATH = "/auth/recovery";
export const PRODUCTION_SITE_URL = "https://app.threadflo.in";

export const VERIFICATION_PENDING_MESSAGE =
  "Check your email to verify your address and finish creating your organization.";

export const VERIFICATION_RESEND_LIMIT = 1;
export const VERIFICATION_RESEND_WINDOW_MS = 60_000;

/** A staff invitation link: 32 random bytes, base64url. */
const JOIN_PATH = /^\/join\/[A-Za-z0-9_-]{43}$/;

export const PUBLIC_AUTH_PAGES = [
  "/login",
  "/welcome",
  "/signup",
  "/logout",
  AUTH_CALLBACK_PATH,
  FOUNDER_INVITE_PATH,
  PASSWORD_RESET_PATH,
  ORGANIZATION_RECOVERY_PATH,
] as const;

export const PUBLIC_AUTH_API_PATHS = [
  "/api/auth/register",
  "/api/auth/resend",
  "/api/auth/activate",
] as const;

const AUTO_CONFIRM_WINDOW_MS = 1000;

export function isPublicAuthPath(pathname: string) {
  return (PUBLIC_AUTH_PAGES as readonly string[]).includes(pathname)
    || (PUBLIC_AUTH_API_PATHS as readonly string[]).includes(pathname)
    || JOIN_PATH.test(pathname)
    || /^\/api\/onboarding\/invitations\/[A-Za-z0-9_-]{43}(?:\/(?:otp|accept))?$/.test(pathname);
}

export function admittedStaffPhone(phone: unknown, appMetadata: unknown) {
  const bound = (appMetadata as { threadflo_invited_phone?: unknown } | null)?.threadflo_invited_phone;
  return typeof phone === "string" && typeof bound === "string" && /^\+?\d{7,15}$/.test(phone)
    && phone.replace(/^\+/, "") === bound;
}

export function authCallbackUrl(origin: string) {
  return new URL(AUTH_CALLBACK_PATH, assertHttpOrigin(origin)).toString();
}

export function passwordResetRedirectUrl(origin: string) {
  const url = new URL(AUTH_CALLBACK_PATH, assertHttpOrigin(origin));
  url.searchParams.set("next", PASSWORD_RESET_PATH);
  return url.toString();
}

export function productionAuthCallbackUrl() {
  return authCallbackUrl(PRODUCTION_SITE_URL);
}

export function productionPasswordResetRedirectUrl() {
  return passwordResetRedirectUrl(PRODUCTION_SITE_URL);
}

export function isJoinPath(path: string | null | undefined): path is string {
  return Boolean(path && JOIN_PATH.test(path));
}

/** Only the in-app reset page and a staff invitation are accepted. Organization ids in the query are ignored. */
export function safeAuthNextPath(next: string | null | undefined): string {
  return next === PASSWORD_RESET_PATH || isJoinPath(next) ? next : "/";
}

export function originFromRequestHeaders(headers: {
  host: string | null;
  forwardedHost: string | null;
  forwardedProto: string | null;
}) {
  const host = (headers.forwardedHost || headers.host || "").split(",")[0].trim();
  if (!host || host.includes("@") || host.includes("/") || host.includes("\\") || /\s/.test(host)) {
    throw new Error("Invalid host");
  }
  const fallback = host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http" : "https";
  const proto = (headers.forwardedProto || fallback).split(",")[0].trim();
  return assertHttpOrigin(`${proto}://${host}`);
}

export function readPendingOrganization(metadata: Record<string, unknown> | null | undefined) {
  const fullName = cleanName(metadata?.full_name);
  const businessName = cleanName(metadata?.business_name);
  const role = metadata?.role;
  if (!fullName || !businessName) return null;
  if (typeof role === "string" && role !== "owner") return null;
  return { fullName, businessName };
}

export type SignUpClassification = "pending" | "existing" | "confirmation_disabled" | "error";

export function classifySignUpResponse(input: {
  errorMessage?: string | null;
  identities?: unknown[] | null;
  hasSession: boolean;
  emailConfirmed: boolean;
}): SignUpClassification {
  const message = input.errorMessage || "";
  if (/rate limit/i.test(message)) return "error";
  if (/already|registered|exists/i.test(message)) return "existing";
  if (Array.isArray(input.identities) && input.identities.length === 0) return "existing";
  if (input.hasSession && input.emailConfirmed) return "confirmation_disabled";
  if (message) return "error";
  return "pending";
}

export type ExistingAccountStatus = "confirmed" | "pending" | "absent";

export function existingAccountAction(status: ExistingAccountStatus): "login" | "resend" | "signup" {
  if (status === "confirmed") return "login";
  if (status === "pending") return "resend";
  return "signup";
}

export type AppEntryBlock = "unverified" | "confirmation_disabled";

/**
 * Blocks an application session until Supabase has confirmed the email.
 * A brand-new signup that Supabase marks confirmed in the same second has not
 * been verified by the owner; Confirm email is off in that project.
 */
export function appEntryBlock(input: {
  emailConfirmedAt: string | null;
  createdAt: string | null;
  metadata: Record<string, unknown> | null;
  verifiedStaffPhone?: boolean;
}): AppEntryBlock | null {
  if (!input.emailConfirmedAt) return input.verifiedStaffPhone ? null : "unverified";
  const pending = input.metadata?.pending_organization === true;
  const marked = input.metadata?.organization_email_verified === true;
  if (pending && !marked && confirmationLooksAutomatic(input.createdAt, input.emailConfirmedAt)) {
    return "confirmation_disabled";
  }
  return null;
}

export type ProvisionBlock = AppEntryBlock | "missing_metadata";

export function provisioningBlock(input: {
  emailConfirmedAt: string | null;
  createdAt: string | null;
  metadata: Record<string, unknown> | null;
  viaConfirmationCallback: boolean;
}): ProvisionBlock | null {
  if (!readPendingOrganization(input.metadata)) return "missing_metadata";
  if (input.viaConfirmationCallback) {
    return input.emailConfirmedAt ? null : "unverified";
  }
  return appEntryBlock(input);
}

export function canAccessOrganization(input: { emailConfirmed: boolean; businessId: string | null }) {
  return input.emailConfirmed && Boolean(input.businessId);
}

export class RateLimiter {
  private hits = new Map<string, number[]>();

  allow(key: string, limit: number, windowMs: number, now: number) {
    const previous = (this.hits.get(key) ?? []).filter((stamp) => now - stamp < windowMs);
    if (previous.length >= limit) {
      this.hits.set(key, previous);
      const retryAfterSeconds = Math.max(1, Math.ceil((windowMs - (now - previous[0])) / 1000));
      return { ok: false as const, retryAfterSeconds };
    }
    previous.push(now);
    this.hits.set(key, previous);
    return { ok: true as const };
  }
}

function confirmationLooksAutomatic(createdAt: string | null, confirmedAt: string) {
  const created = Date.parse(createdAt || "");
  const confirmed = Date.parse(confirmedAt);
  if (!Number.isFinite(created) || !Number.isFinite(confirmed)) return true;
  return confirmed - created < AUTO_CONFIRM_WINDOW_MS;
}

function assertHttpOrigin(value: string) {
  const url = new URL(value);
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Invalid origin");
  if (url.username || url.password) throw new Error("Invalid origin");
  return url.origin;
}

function cleanName(value: unknown) {
  if (typeof value !== "string") return "";
  return value.trim().replace(/\s+/g, " ").slice(0, 160);
}

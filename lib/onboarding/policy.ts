import type { AppRole } from "@/lib/auth-types";

export const INVITE_ROLES = ["admin", "purchase", "production", "sales"] as const;
export type InviteRole = (typeof INVITE_ROLES)[number];

export const BUSINESS_TYPES = ["manufacturer", "retailer", "wholesaler", "exporter"] as const;
export type BusinessType = (typeof BUSINESS_TYPES)[number];

export const ONBOARDING_LANGUAGES = [
  { code: "en", label: "English (English)" },
  { code: "hi", label: "हिन्दी (Hindi)" },
] as const;

export const OTP_COOLDOWN_MS = 30_000;
export const OTP_HOURLY_LIMIT = 5;
export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function isInviteRole(value: string): value is InviteRole {
  return (INVITE_ROLES as readonly string[]).includes(value);
}

export function isBusinessType(value: string): value is BusinessType {
  return (BUSINESS_TYPES as readonly string[]).includes(value);
}

export function invitationExpiry(from = Date.now()) {
  return new Date(from + INVITATION_TTL_MS).toISOString();
}

export function invitationIsOpen(status: string, expiresAt: string, now = Date.now()) {
  return status === "pending" && Date.parse(expiresAt) > now;
}

export function resendAllowed(lastSentAt: string | null, sentThisHour: number, now = Date.now()) {
  if (sentThisHour >= OTP_HOURLY_LIMIT) {
    return { ok: false as const, retryAfterSeconds: 3600, reason: "hourly_limit" as const };
  }
  if (!lastSentAt) return { ok: true as const, retryAfterSeconds: 0 };
  const elapsed = now - Date.parse(lastSentAt);
  if (elapsed >= OTP_COOLDOWN_MS) return { ok: true as const, retryAfterSeconds: 0 };
  return { ok: false as const, retryAfterSeconds: Math.ceil((OTP_COOLDOWN_MS - elapsed) / 1000), reason: "cooldown" as const };
}

export function assertRoleChange(input: {
  actorRole: AppRole;
  targetRole: AppRole;
  nextRole: AppRole;
  ownerCount: number;
  targetIsSelf: boolean;
}): { ok: true } | { ok: false; error: string } {
  if (input.actorRole !== "owner" && input.actorRole !== "admin") {
    return { ok: false, error: "Only an owner or admin can change roles." };
  }
  if (input.nextRole === "owner") {
    return { ok: false, error: "Ownership transfer is a separate owner-only action." };
  }
  if (input.targetRole === "owner" && input.actorRole !== "owner") {
    return { ok: false, error: "An admin cannot change the owner." };
  }
  if (input.targetIsSelf && input.actorRole !== "owner") {
    return { ok: false, error: "You cannot change your own role." };
  }
  if (input.targetRole === "owner" && input.ownerCount <= 1) {
    return { ok: false, error: "The business must keep an owner." };
  }
  return { ok: true };
}

export function assertMemberRemoval(input: {
  actorRole: AppRole;
  targetRole: AppRole;
  ownerCount: number;
  targetIsSelf: boolean;
}): { ok: true } | { ok: false; error: string } {
  if (input.actorRole !== "owner" && input.actorRole !== "admin") {
    return { ok: false, error: "Only an owner or admin can remove a member." };
  }
  if (input.targetRole === "owner" && input.actorRole !== "owner") {
    return { ok: false, error: "An admin cannot remove the owner." };
  }
  if (input.targetRole === "owner" && input.ownerCount <= 1) {
    return { ok: false, error: "The last owner cannot leave the business without an owner." };
  }
  if (input.targetIsSelf && input.targetRole === "owner" && input.ownerCount <= 1) {
    return { ok: false, error: "The last owner cannot remove themselves." };
  }
  return { ok: true };
}

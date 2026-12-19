import { createHash, randomBytes } from "crypto";
import { AuthError } from "@/lib/server/auth";
import { createSupabaseAdminClient, hasSupabaseAdminClient } from "@/lib/supabase/admin";
import type { AppRole } from "@/lib/auth-types";
import {
  assertMemberRemoval,
  assertRoleChange,
  invitationExpiry,
  invitationIsOpen,
  isBusinessType,
  isInviteRole,
  resendAllowed,
  type InviteRole,
} from "@/lib/onboarding/policy";
import { isAppRole } from "@/lib/auth-access";
import { phonesMatch } from "@/lib/onboarding/phone";

export function hashSecret(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export function newInvitationToken() {
  return randomBytes(32).toString("base64url");
}

function missingSchema(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  return error.code === "42P01" || error.code === "PGRST202" || error.code === "42883" || /create_owner_workspace|business_invitations|does not exist/i.test(error.message || "");
}

export async function createOwnerWorkspace(input: {
  userId: string;
  fullName: string;
  businessName: string;
  businessTypes: string[];
  city: string;
  language: string;
}) {
  if (!hasSupabaseAdminClient()) {
    throw new AuthError("Account provisioning is not configured.", 503);
  }
  const types = input.businessTypes.filter(isBusinessType);
  if (!types.length) throw new AuthError("Choose a business type.", 400);
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.rpc("create_owner_workspace", {
    p_user_id: input.userId,
    p_full_name: input.fullName.trim(),
    p_business_name: input.businessName.trim(),
    p_business_types: types,
    p_city: input.city.trim(),
    p_language: input.language,
  });
  if (missingSchema(error)) {
    throw new AuthError("Apply supabase/migrations/018_business_onboarding.sql on the staging project before creating a business.", 503);
  }
  if (error || !data) throw new AuthError(error?.message || "Could not create the business.", 500);
  const row = data as { created: boolean; business_id: string; role: string };
  await admin.auth.admin.updateUserById(input.userId, {
    user_metadata: {
      full_name: input.fullName.trim(),
      business_name: input.businessName.trim(),
      business_id: row.business_id,
      role: row.role,
    },
  });
  return row;
}

export async function assertOtpSendAllowed(phoneE164: string) {
  if (!hasSupabaseAdminClient()) throw new AuthError("Phone authentication is not configured.", 503);
  const admin = createSupabaseAdminClient();
  const phoneHash = hashSecret(phoneE164);
  const now = new Date();
  const hourBucket = new Date(now);
  hourBucket.setMinutes(0, 0, 0);
  const { data, error } = await admin.from("phone_auth_attempts").select("*").eq("phone_hash", phoneHash).maybeSingle();
  if (missingSchema(error)) {
    throw new AuthError("Apply supabase/migrations/018_business_onboarding.sql before sending a phone code.", 503);
  }
  if (error) throw new AuthError(error.message, 500);
  const sameHour = data && data.hour_bucket && new Date(data.hour_bucket).getTime() === hourBucket.getTime();
  const sends = sameHour ? Number(data.sends_this_hour || 0) : 0;
  const decision = resendAllowed(data?.last_sent_at || null, sends, now.getTime());
  if (!decision.ok) {
    throw new AuthError(
      decision.reason === "hourly_limit" ? "Too many codes were requested. Try again later." : "Wait before requesting another code.",
      429,
    );
  }
  return { phoneHash, hourBucket: hourBucket.toISOString(), sends };
}

export async function recordOtpSend(phoneHash: string, hourBucket: string, previousSends: number) {
  const admin = createSupabaseAdminClient();
  await admin.from("phone_auth_attempts").upsert({
    phone_hash: phoneHash,
    last_sent_at: new Date().toISOString(),
    hour_bucket: hourBucket,
    sends_this_hour: previousSends + 1,
  });
}

export async function sendPhoneOtp(phoneE164: string) {
  const gate = await assertOtpSendAllowed(phoneE164);
  const admin = createSupabaseAdminClient();
  const { error } = await admin.auth.signInWithOtp({ phone: phoneE164 });
  if (error) {
    const unconfigured = /provider|sms|not enabled|phone/i.test(error.message);
    return {
      sent: false as const,
      code: unconfigured ? "sms_provider_unconfigured" : "otp_rejected",
      error: error.message,
    };
  }
  await recordOtpSend(gate.phoneHash, gate.hourBucket, gate.sends);
  return { sent: true as const, cooldownSeconds: 30 };
}

type InvitationRow = {
  id: string;
  business_id: string;
  phone_e164: string;
  full_name: string;
  role: InviteRole;
  status: string;
  expires_at: string;
  sms_status: string;
  token_hash: string;
  invited_by: string;
  accepted_by: string | null;
};

export async function createInvitations(input: {
  businessId: string;
  invitedBy: string;
  members: Array<{ fullName: string; phoneE164: string; role: string }>;
}) {
  if (!hasSupabaseAdminClient()) throw new AuthError("Invitations are not configured.", 503);
  const admin = createSupabaseAdminClient();
  const created: Array<{ id: string; fullName: string; phoneE164: string; role: string; token: string; smsStatus: string }> = [];
  for (const member of input.members) {
    if (!isInviteRole(member.role)) throw new AuthError("Choose a valid role.", 400);
    if (member.fullName.trim().length < 2) throw new AuthError("Enter each person's name.", 400);
    const { data: existing } = await admin
      .from("business_invitations")
      .select("id, full_name, phone_e164, role, sms_status")
      .eq("business_id", input.businessId)
      .eq("phone_e164", member.phoneE164)
      .eq("status", "pending")
      .maybeSingle();
    if (existing) {
      created.push({
        id: existing.id,
        fullName: existing.full_name,
        phoneE164: existing.phone_e164,
        role: existing.role,
        token: "",
        smsStatus: existing.sms_status,
      });
      continue;
    }
    const token = newInvitationToken();
    const { data, error } = await admin
      .from("business_invitations")
      .insert({
        business_id: input.businessId,
        phone_e164: member.phoneE164,
        full_name: member.fullName.trim(),
        role: member.role,
        invited_by: input.invitedBy,
        token_hash: hashSecret(token),
        status: "pending",
        expires_at: invitationExpiry(),
        sms_status: "not_configured",
      })
      .select("id")
      .single();
    if (missingSchema(error)) {
      throw new AuthError("Apply supabase/migrations/018_business_onboarding.sql before inviting a team.", 503);
    }
    if (error || !data) throw new AuthError(error?.message || "Could not save the invitation.", 500);
    created.push({
      id: data.id,
      fullName: member.fullName.trim(),
      phoneE164: member.phoneE164,
      role: member.role,
      token,
      smsStatus: "not_configured",
    });
  }
  return {
    invitations: created,
    smsDelivered: false,
    message: "Invitations are saved. No SMS was sent because an invitation SMS provider is not configured.",
  };
}

async function invitationByToken(token: string) {
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("business_invitations")
    .select("*")
    .eq("token_hash", hashSecret(token))
    .maybeSingle();
  if (missingSchema(error)) throw new AuthError("Apply supabase/migrations/018_business_onboarding.sql.", 503);
  if (error) throw new AuthError(error.message, 500);
  return (data as InvitationRow | null) || null;
}

export async function previewInvitation(token: string, viewer?: { id: string; businessId: string | null } | null) {
  const row = await invitationByToken(token);
  if (!row) throw new AuthError("This invitation is not valid.", 404);
  const admin = createSupabaseAdminClient();
  if (row.status === "pending" && !invitationIsOpen(row.status, row.expires_at)) {
    await admin.from("business_invitations").update({ status: "expired" }).eq("id", row.id);
    row.status = "expired";
  }
  const { data: business } = await admin.from("businesses").select("name").eq("id", row.business_id).maybeSingle();
  const membership = viewer && row.status === "accepted" && row.accepted_by === viewer.id
    ? await admin.from("business_memberships").select("role")
      .eq("user_id", viewer.id).eq("business_id", row.business_id).maybeSingle()
    : null;
  if (membership?.error) throw new AuthError("Could not check this invitation. Try again.", 503);
  return {
    businessName: business?.name || "Threadflo business",
    acceptedForViewer: Boolean(membership?.data),
    needsSwitch: Boolean(membership?.data && viewer?.businessId !== row.business_id),
    role: membership?.data?.role || row.role,
    inviteeName: row.full_name,
    status: row.status,
    expiresAt: row.expires_at,
    smsStatus: row.sms_status,
  };
}

export async function assertInvitationPhone(token: string, phone: string) {
  const row = await invitationByToken(token);
  if (!row) throw new AuthError("This invitation is not valid.", 404);
  if (!phonesMatch(phone, row.phone_e164)) throw new AuthError("Verify the phone number on the invitation.", 403);
  if (row.status === "accepted" && row.accepted_by) {
    const { data, error } = await createSupabaseAdminClient().from("business_memberships")
      .select("id").eq("business_id", row.business_id).eq("user_id", row.accepted_by).maybeSingle();
    if (error) throw new AuthError("Could not check this invitation. Try again.", 503);
    if (data) return;
  }
  if (!invitationIsOpen(row.status, row.expires_at)) throw new AuthError("This invitation is no longer open.", 410);
}

export async function acceptInvitation(input: { token: string; userId: string; phone: string; markPhoneAdmission: boolean }) {
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.rpc("accept_staff_phone_invitation", {
    p_token_hash: hashSecret(input.token), p_actor: input.userId, p_phone: input.phone,
  });
  if (error) {
    if (error.code === "42501") throw new AuthError("Verify the phone number on the invitation.", 403);
    if (error.message.includes("staff_invite_missing")) throw new AuthError("This invitation is not valid.", 404);
    if (error.message.includes("staff_invite_used")) throw new AuthError("This invitation belongs to another account.", 409);
    if (error.message.includes("staff_invite_closed")) throw new AuthError("This invitation is no longer open.", 410);
    throw new AuthError("Could not confirm this invitation. Verify the original link again.", 503);
  }
  if (input.markPhoneAdmission) {
    const { error: admissionError } = await admin.auth.admin.updateUserById(input.userId, {
      app_metadata: { threadflo_invited_phone: input.phone.replace(/^\+/, "") },
    });
    if (admissionError) throw new AuthError("Could not activate this session. Verify the original link again.", 503);
  }
  return data;
}

export async function listTeam(businessId: string) {
  const admin = createSupabaseAdminClient();
  const { data: members, error } = await admin
    .from("user_profiles")
    .select("user_id, full_name, role, business_id")
    .eq("business_id", businessId);
  if (error) throw new AuthError(error.message, 500);
  const { data: invitations, error: inviteError } = await admin
    .from("business_invitations")
    .select("id, full_name, phone_e164, role, status, expires_at, sms_status, created_at")
    .eq("business_id", businessId)
    .order("created_at", { ascending: false });
  if (missingSchema(inviteError)) {
    throw new AuthError("Apply supabase/migrations/018_business_onboarding.sql to manage invitations.", 503);
  }
  if (inviteError) throw new AuthError(inviteError.message, 500);
  return { members: members || [], invitations: invitations || [] };
}

export async function listMemberships(userId: string) {
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("business_memberships")
    .select("business_id, role, businesses(name)")
    .eq("user_id", userId);
  if (missingSchema(error)) return [];
  if (error) throw new AuthError(error.message, 500);
  return (data || []).map((row) => {
    const business = row.businesses as { name?: string } | { name?: string }[] | null;
    const name = Array.isArray(business) ? business[0]?.name : business?.name;
    return { businessId: row.business_id as string, role: row.role as AppRole, name: name || "Business" };
  });
}

export async function switchActiveBusiness(userId: string, businessId: string) {
  const admin = createSupabaseAdminClient();
  const { data: membership, error } = await admin
    .from("business_memberships")
    .select("role")
    .eq("user_id", userId)
    .eq("business_id", businessId)
    .maybeSingle();
  if (error || !membership) throw new AuthError("You are not a member of that business.", 403);
  const { error: updateError } = await admin
    .from("user_profiles")
    .update({ business_id: businessId, role: membership.role, updated_at: new Date().toISOString() })
    .eq("user_id", userId);
  if (updateError) throw new AuthError(updateError.message, 500);
  return { businessId, role: membership.role as AppRole };
}

async function ownerCount(businessId: string) {
  const admin = createSupabaseAdminClient();
  const { count } = await admin
    .from("user_profiles")
    .select("*", { count: "exact", head: true })
    .eq("business_id", businessId)
    .eq("role", "owner");
  return count || 0;
}

export async function changeMemberRole(input: {
  actorId: string;
  actorRole: AppRole;
  businessId: string;
  targetUserId: string;
  nextRole: string;
}) {
  if (!isAppRole(input.nextRole)) throw new AuthError("Choose a valid role.", 400);
  const admin = createSupabaseAdminClient();
  const { data: target } = await admin
    .from("user_profiles")
    .select("role")
    .eq("user_id", input.targetUserId)
    .eq("business_id", input.businessId)
    .maybeSingle();
  if (!target || !isAppRole(target.role)) throw new AuthError("That person is not in this business.", 404);
  const decision = assertRoleChange({
    actorRole: input.actorRole,
    targetRole: target.role,
    nextRole: input.nextRole,
    ownerCount: await ownerCount(input.businessId),
    targetIsSelf: input.actorId === input.targetUserId,
  });
  if (!decision.ok) throw new AuthError(decision.error, 403);
  const { error } = await admin
    .from("user_profiles")
    .update({ role: input.nextRole, updated_at: new Date().toISOString() })
    .eq("user_id", input.targetUserId)
    .eq("business_id", input.businessId);
  if (error) throw new AuthError(error.message, 500);
  await admin.from("business_memberships").update({ role: input.nextRole }).eq("user_id", input.targetUserId).eq("business_id", input.businessId);
  return { role: input.nextRole };
}

export async function removeMember(input: {
  actorId: string;
  actorRole: AppRole;
  businessId: string;
  targetUserId: string;
}) {
  const admin = createSupabaseAdminClient();
  const { data: target } = await admin
    .from("user_profiles")
    .select("role")
    .eq("user_id", input.targetUserId)
    .eq("business_id", input.businessId)
    .maybeSingle();
  if (!target || !isAppRole(target.role)) throw new AuthError("That person is not in this business.", 404);
  const decision = assertMemberRemoval({
    actorRole: input.actorRole,
    targetRole: target.role,
    ownerCount: await ownerCount(input.businessId),
    targetIsSelf: input.actorId === input.targetUserId,
  });
  if (!decision.ok) throw new AuthError(decision.error, 403);
  await admin.from("business_memberships").delete().eq("user_id", input.targetUserId).eq("business_id", input.businessId);
  const { data: other } = await admin
    .from("business_memberships")
    .select("business_id, role")
    .eq("user_id", input.targetUserId)
    .neq("business_id", input.businessId)
    .limit(1)
    .maybeSingle();
  if (other) {
    await admin.from("user_profiles").update({
      business_id: other.business_id,
      role: other.role,
      updated_at: new Date().toISOString(),
    }).eq("user_id", input.targetUserId);
  } else {
    await admin.from("user_profiles").delete().eq("user_id", input.targetUserId).eq("business_id", input.businessId);
  }
}

export async function revokeInvitation(businessId: string, invitationId: string) {
  const admin = createSupabaseAdminClient();
  const { error } = await admin
    .from("business_invitations")
    .update({ status: "revoked" })
    .eq("id", invitationId)
    .eq("business_id", businessId)
    .eq("status", "pending");
  if (error) throw new AuthError(error.message, 500);
}

export async function resendInvitation(businessId: string, invitationId: string) {
  const admin = createSupabaseAdminClient();
  const token = newInvitationToken();
  const { data, error } = await admin
    .from("business_invitations")
    .update({
      token_hash: hashSecret(token),
      expires_at: invitationExpiry(),
      sms_status: "not_configured",
    })
    .eq("id", invitationId)
    .eq("business_id", businessId)
    .eq("status", "pending")
    .select("id")
    .maybeSingle();
  if (error) throw new AuthError(error.message, 500);
  if (!data) throw new AuthError("That invitation is no longer pending.", 404);
  return {
    token,
    smsDelivered: false,
    message: "A new joining link is ready. No SMS was sent.",
  };
}

import { createHash, randomBytes } from "crypto";
import { AuthError } from "@/lib/server/auth";
import { createSupabaseAdminClient, hasSupabaseAdminClient } from "@/lib/supabase/admin";
import type { AppRole } from "@/lib/auth-types";
import {
  assertMemberRemoval,
  assertRoleChange,
  branchToGive,
  invitationExpiry,
  invitationIsOpen,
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
  return error.code === "42P01" || error.code === "PGRST202" || error.code === "42883" || /business_invitations|does not exist/i.test(error.message || "");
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
  phone_e164: string | null;
  full_name: string;
  role: InviteRole;
  status: string;
  expires_at: string;
  sms_status: string;
  token_hash: string;
  invited_by: string;
  accepted_by: string | null;
  requested_by?: string | null;
};

/**
 * With a phone number, the link needs a code sent to that phone. Without one, whoever opens it signs in with
 * Google and asks to join, and an owner or admin lets them in.
 */
export async function createInvitations(input: {
  businessId: string;
  invitedBy: string;
  members: Array<{ fullName: string; phoneE164: string | null; role: string }>;
}) {
  if (!hasSupabaseAdminClient()) throw new AuthError("Invitations are not configured.", 503);
  const admin = createSupabaseAdminClient();
  const created: Array<{ id: string; fullName: string; phoneE164: string | null; role: string; token: string; smsStatus: string; expiresAt: string | null }> = [];
  for (const member of input.members) {
    if (!isInviteRole(member.role)) throw new AuthError("Choose what they can work on.", 400);
    if (member.fullName.trim().length < 2) throw new AuthError("Enter each person's name.", 400);
    const { data: existing } = member.phoneE164 ? await admin
      .from("business_invitations")
      .select("id, full_name, phone_e164, role, sms_status, expires_at")
      .eq("business_id", input.businessId)
      .eq("phone_e164", member.phoneE164)
      .eq("status", "pending")
      .maybeSingle() : { data: null };
    if (existing) {
      created.push({
        id: existing.id,
        fullName: existing.full_name,
        phoneE164: existing.phone_e164,
        role: existing.role,
        token: "",
        smsStatus: existing.sms_status,
        expiresAt: existing.expires_at,
      });
      continue;
    }
    const token = newInvitationToken(), expiresAt = invitationExpiry();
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
        expires_at: expiresAt,
        sms_status: "not_configured",
      })
      .select("id")
      .single();
    if (missingSchema(error)) {
      throw new AuthError("Apply supabase/migrations/018_business_onboarding.sql before inviting a team.", 503);
    }
    if (error || !data) throw new AuthError("Could not save the invitation. Try again.", 500);
    created.push({
      id: data.id,
      fullName: member.fullName.trim(),
      phoneE164: member.phoneE164,
      role: member.role,
      token,
      smsStatus: "not_configured",
      expiresAt,
    });
  }
  return {
    invitations: created,
    smsDelivered: false,
    message: "Invitations are saved. Nothing was sent: share each link yourself.",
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
  if (error) throw new AuthError("Could not open this invitation. Try again.", 500);
  return (data as InvitationRow | null) || null;
}

/** Names for people in one business. The caller has already been allowed to see that business. */
async function namesOf(admin: ReturnType<typeof createSupabaseAdminClient>, userIds: Array<string | null | undefined>) {
  const ids = Array.from(new Set(userIds.filter((id): id is string => Boolean(id))));
  if (!ids.length) return new Map<string, string>();
  const { data } = await admin.from("user_profiles").select("user_id, full_name").in("user_id", ids);
  return new Map((data || []).map((row) => [row.user_id as string, row.full_name as string]));
}

export async function previewInvitation(token: string, viewer?: { id: string; businessId: string | null; email?: string } | null) {
  const row = await invitationByToken(token);
  if (!row) throw new AuthError("This invitation is not valid.", 404);
  const admin = createSupabaseAdminClient();
  if (row.status === "pending" && !invitationIsOpen(row.status, row.expires_at)) {
    await admin.from("business_invitations").update({ status: "expired" }).eq("id", row.id).eq("status", "pending");
    row.status = "expired";
  }
  const [{ data: business }, names] = await Promise.all([
    admin.from("businesses").select("name").eq("id", row.business_id).maybeSingle(),
    namesOf(admin, [row.invited_by]),
  ]);
  const membership = viewer && row.status === "accepted" && row.accepted_by === viewer.id
    ? await admin.from("business_memberships").select("role")
      .eq("user_id", viewer.id).eq("business_id", row.business_id).maybeSingle()
    : null;
  if (membership?.error) throw new AuthError("Could not check this invitation. Try again.", 503);
  const mine = Boolean(viewer && row.requested_by && row.requested_by === viewer.id);
  return {
    businessName: business?.name || "Threadflo business",
    acceptedForViewer: Boolean(membership?.data),
    needsSwitch: Boolean(membership?.data && viewer?.businessId !== row.business_id),
    role: membership?.data?.role || row.role,
    inviteeName: row.full_name,
    inviterName: names.get(row.invited_by) || null,
    // A link someone else has already asked with is simply used, to everyone but them.
    status: ["requested", "declined"].includes(row.status) && !mine ? "used" : row.status,
    expiresAt: row.expires_at,
    smsStatus: row.sms_status,
    verify: row.phone_e164 ? "phone" as const : "google" as const,
    viewer: viewer ? { email: viewer.email || null } : null,
  };
}

/** Asks to join with the signed-in account. No access until an owner or admin lets them in. */
export async function requestToJoin(input: { token: string; account: { id: string; email: string; name: string }; phone: string }) {
  const { data, error } = await createSupabaseAdminClient().rpc("request_staff_invitation", {
    p_token_hash: hashSecret(input.token), p_actor: input.account.id, p_email: input.account.email,
    p_name: input.account.name, p_phone: input.phone,
  });
  if (error) {
    if (error.message.includes("staff_request_phone")) throw new AuthError("Enter your mobile number.", 400);
    if (error.message.includes("staff_invite_missing")) throw new AuthError("This invitation is not valid.", 404);
    if (error.message.includes("staff_invite_used")) throw new AuthError("This link has already been used by another account.", 409);
    if (error.message.includes("staff_invite_closed")) throw new AuthError("This link no longer works. Ask for a new one.", 410);
    if (error.message.includes("staff_invite_phone")) throw new AuthError("This link needs a code sent to a phone.", 403);
    throw new AuthError("Could not send your request. Try again.", 503);
  }
  return data as { status: "requested" | "accepted" | "member" };
}

/** The signed-in person's latest request to join any business, for someone who has no business open yet. */
export async function latestJoinRequest(userId: string) {
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.from("business_invitations")
    .select("business_id, invited_by, status, businesses(name)")
    .eq("requested_by", userId).in("status", ["requested", "declined"])
    .order("requested_at", { ascending: false }).limit(1).maybeSingle();
  // Before the migration there can be no request.
  if (error?.code === "42703") return null;
  if (error) throw new AuthError("Could not check your request. Try again.", 503);
  if (!data) return null;
  const business = data.businesses as { name?: string } | { name?: string }[] | null;
  const names = await namesOf(admin, [data.invited_by]);
  return {
    status: data.status as "requested" | "declined",
    businessName: (Array.isArray(business) ? business[0]?.name : business?.name) || "the business",
    inviterName: names.get(data.invited_by) || null,
  };
}

export async function decideJoinRequest(input: { businessId: string; invitationId: string; requesterId: string; actorId: string; letIn: boolean }) {
  const { data, error } = await createSupabaseAdminClient().rpc("decide_staff_request", {
    p_business: input.businessId, p_invitation: input.invitationId, p_requester: input.requesterId,
    p_actor: input.actorId, p_let_in: input.letIn,
  });
  if (error) {
    if (error.code === "42501") throw new AuthError("Only an owner or someone with full access can let people in.", 403);
    if (error.message.includes("staff_invite_missing")) throw new AuthError("That request was not found.", 404);
    if (/staff_request_(changed|closed)/.test(error.message)) throw new AuthError("This request has changed. Check it again.", 409);
    throw new AuthError("Could not save that. Try again.", 503);
  }
  return data as { status: "accepted" | "declined" };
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
  const [profiles, memberships, invited] = await Promise.all([
    admin.from("user_profiles").select("user_id, full_name, role, business_id").eq("business_id", businessId),
    // Includes people who have another of their businesses open now.
    admin.from("business_memberships").select("*").eq("business_id", businessId).order("created_at"),
    admin.from("business_invitations").select("*").eq("business_id", businessId).order("created_at", { ascending: false }),
  ]);
  if (missingSchema(invited.error) || missingSchema(memberships.error)) {
    throw new AuthError("Apply supabase/migrations/018_business_onboarding.sql to manage invitations.", 503);
  }
  if (profiles.error || memberships.error || invited.error) throw new AuthError("Could not load the team. Try again.", 500);
  const invitations = invited.data || [];
  const roles = new Map<string, { role: string; mobile: string | null }>();
  for (const row of memberships.data || []) roles.set(row.user_id, { role: row.role, mobile: row.mobile_number || null });
  // The open business decides the role in use, and email sign-ups before 26 Dec 2026 have no membership row.
  for (const row of profiles.data || []) roles.set(row.user_id, { role: row.role, mobile: roles.get(row.user_id)?.mobile || null });
  const names = await namesOf(admin, [...Array.from(roles.keys()), ...invitations.map((row) => row.invited_by)]);
  return {
    members: Array.from(roles, ([userId, member]) => {
      const joined = invitations.find((row) => row.accepted_by === userId);
      return {
        userId, role: member.role, mobile: member.mobile, name: names.get(userId) || joined?.full_name || "No name",
        email: (joined?.requested_email as string | undefined) || null, joinedAt: (joined?.accepted_at as string | undefined) || null,
        addedBy: joined ? names.get(joined.invited_by) || null : null,
      };
    }).sort((a, b) => Number(b.role === "owner") - Number(a.role === "owner") || a.name.localeCompare(b.name)),
    invitations: invitations.filter((row) => !["accepted", "revoked"].includes(row.status)).map((row) => ({
      id: row.id as string, name: row.full_name as string, role: row.role as string, phone: (row.phone_e164 as string | null) || null,
      status: row.status === "pending" && !invitationIsOpen(row.status, row.expires_at) ? "expired" : row.status as string,
      expiresAt: row.expires_at as string,
      request: row.status === "requested" && row.requested_by ? {
        userId: row.requested_by as string, name: (row.requested_name as string | null) || null,
        email: row.requested_email as string, mobile: row.requested_phone as string,
      } : null,
    })),
  };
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

/** A person's role in this business, whether or not it is the one they have open. */
async function roleInBusiness(businessId: string, userId: string): Promise<AppRole | null> {
  const admin = createSupabaseAdminClient();
  const [profile, membership] = await Promise.all([
    admin.from("user_profiles").select("role").eq("user_id", userId).eq("business_id", businessId).maybeSingle(),
    admin.from("business_memberships").select("role").eq("user_id", userId).eq("business_id", businessId).maybeSingle(),
  ]);
  if (profile.error || membership.error) throw new AuthError("Could not check that person. Try again.", 503);
  const role = profile.data?.role || membership.data?.role;
  return isAppRole(role) ? role : null;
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

async function keepABranch(businessId: string, userId: string, nextRole: AppRole) {
  const admin = createSupabaseAdminClient(), failed = () => new AuthError("Could not change access. Try again.", 503);
  const group = await admin.from("business_groups").select("id").or(`id.eq.${businessId},auth_business_id.eq.${businessId}`).maybeSingle();
  if (group.error || !group.data) throw failed();
  const branches = await admin.from("company_entities").select("id,is_active").eq("business_group_id", group.data.id).order("created_at").order("id");
  if (branches.error) throw failed();
  const given = await admin.from("entity_access").select("company_entity_id").eq("user_id", userId).in("company_entity_id", branches.data.map((branch) => branch.id));
  if (given.error) throw failed();
  const branch = branchToGive(nextRole, branches.data, given.data.map((row) => row.company_entity_id));
  if (branch && (await admin.from("entity_access").insert({ user_id: userId, company_entity_id: branch, permissions: { view: true } })).error) throw failed();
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
  const targetRole = await roleInBusiness(input.businessId, input.targetUserId);
  if (!targetRole) throw new AuthError("That person is not in this business.", 404);
  const decision = assertRoleChange({
    actorRole: input.actorRole,
    targetRole,
    nextRole: input.nextRole,
    ownerCount: await ownerCount(input.businessId),
    targetIsSelf: input.actorId === input.targetUserId,
  });
  if (!decision.ok) throw new AuthError(decision.error, 403);
  // Before the change, so a failure here leaves the person as they were.
  await keepABranch(input.businessId, input.targetUserId, input.nextRole);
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
  const targetRole = await roleInBusiness(input.businessId, input.targetUserId);
  if (!targetRole) throw new AuthError("That person is not in this business.", 404);
  const decision = assertMemberRemoval({
    actorRole: input.actorRole,
    targetRole,
    ownerCount: await ownerCount(input.businessId),
    targetIsSelf: input.actorId === input.targetUserId,
  });
  if (!decision.ok) throw new AuthError(decision.error, 403);
  const removed = await admin.from("business_memberships").delete().eq("user_id", input.targetUserId).eq("business_id", input.businessId);
  if (removed.error) throw new AuthError("Could not remove this person. Try again.", 500);
  const { data: other } = await admin
    .from("business_memberships")
    .select("business_id, role")
    .eq("user_id", input.targetUserId)
    .neq("business_id", input.businessId)
    .limit(1)
    .maybeSingle();
  // Only when this business is the one they have open. Their other business is not touched.
  const profile = admin.from("user_profiles");
  const closed = other
    ? await profile.update({ business_id: other.business_id, role: other.role, updated_at: new Date().toISOString() })
      .eq("user_id", input.targetUserId).eq("business_id", input.businessId)
    : await profile.delete().eq("user_id", input.targetUserId).eq("business_id", input.businessId);
  if (closed.error) throw new AuthError("Could not remove this person. Try again.", 500);
}

export async function revokeInvitation(businessId: string, invitationId: string) {
  const admin = createSupabaseAdminClient();
  const { error } = await admin
    .from("business_invitations")
    .update({ status: "revoked" })
    .eq("id", invitationId)
    .eq("business_id", businessId)
    .in("status", ["pending", "expired", "declined"]);
  if (error) throw new AuthError("Could not cancel that. Try again.", 500);
}

/** A new link for the same person. The old one stops working, and any earlier request is cleared. */
export async function resendInvitation(businessId: string, invitationId: string) {
  const admin = createSupabaseAdminClient();
  const token = newInvitationToken(), expiresAt = invitationExpiry();
  const current = await admin.from("business_invitations").select("phone_e164").eq("id", invitationId).eq("business_id", businessId).maybeSingle();
  if (current.error) throw new AuthError("Could not make a new link. Try again.", 500);
  const { data, error } = await admin
    .from("business_invitations")
    .update({
      token_hash: hashSecret(token), status: "pending", expires_at: expiresAt, sms_status: "not_configured",
      ...(current.data?.phone_e164 ? {} : { requested_by: null, requested_email: null, requested_name: null, requested_phone: null, requested_at: null, decided_by: null, decided_at: null }),
    })
    .eq("id", invitationId)
    .eq("business_id", businessId)
    .in("status", ["pending", "expired", "declined"])
    .select("id")
    .maybeSingle();
  if (error?.code === "23505") throw new AuthError("That phone already has an open invitation.", 409);
  if (error) throw new AuthError("Could not make a new link. Try again.", 500);
  if (!data) throw new AuthError("That invitation is no longer open.", 404);
  return { token, expiresAt, smsDelivered: false, message: "A new joining link is ready. Nothing was sent." };
}
